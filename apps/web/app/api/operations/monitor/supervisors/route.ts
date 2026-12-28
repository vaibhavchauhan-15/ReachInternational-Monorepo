import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUserAuthMeta } from "@/lib/dal";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { noCacheJson, safeApiErrorResponse } from "@/lib/security/http";
import {
  checkRateLimitAsync,
  getClientIp,
  RATE_LIMIT_PROFILES,
} from "@/lib/security/rate-limiter";
import { MACHINE_CAPABILITIES, hasMachineCapability } from "@reachinternational/permissions";

export const dynamic = "force-dynamic";

const MAX_LOOKUP_IDS = 100;
const uuidSchema = z.string().uuid();

function parseUuidList(raw: string | null): { ids: string[]; valid: boolean } {
  if (!raw || !raw.trim()) return { ids: [], valid: true };
  const parts = Array.from(
    new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
  if (parts.length > MAX_LOOKUP_IDS) {
    return { ids: [], valid: false };
  }
  const ids: string[] = [];
  for (const part of parts) {
    const parsed = uuidSchema.safeParse(part);
    if (!parsed.success) {
      return { ids: [], valid: false };
    }
    ids.push(parsed.data);
  }
  return { ids, valid: true };
}

function isAuthRedirect(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as { digest?: unknown; message?: unknown; name?: unknown };
  const digest = typeof candidate.digest === "string" ? candidate.digest : "";
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return (
    digest.startsWith("NEXT_REDIRECT") ||
    message.includes("NEXT_REDIRECT") ||
    candidate.name === "NEXT_REDIRECT"
  );
}

/**
 * Resolves active supervisor full names (strictly zero PII) for the clients
 * and fallback machines shown in Today's Shift Monitor PDF export signature.
 *
 * Resolution order per client:
 *   1. Direct `client_supervisors` assignments.
 *   2. Fallback to `machines.current_supervisor_id` / `machines.supervisor_ids`
 *      for the exported rows of any client that has no `client_supervisors` row.
 *
 * Supervisor callers are strictly intersected with their own authorized
 * clients/machines so they can never probe unrelated clients.
 */
export async function GET(request: NextRequest) {
  try {
    let user: Awaited<ReturnType<typeof getCurrentUserAuthMeta>>;
    try {
      user = await getCurrentUserAuthMeta();
    } catch (authErr) {
      if (isAuthRedirect(authErr)) {
        return noCacheJson({ error: "Unauthorized" }, { status: 401 });
      }
      throw authErr;
    }
    if (!user || user.status !== "active") {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }

    const allowed =
      user.role !== "operator" &&
      hasMachineCapability(user.role, MACHINE_CAPABILITIES.VIEW);
    if (!allowed) {
      return noCacheJson({ error: "Forbidden" }, { status: 403 });
    }

    const ip = getClientIp(request);
    const rl = await checkRateLimitAsync(
      `${ip}:monitor-supervisors:${user.id}`,
      RATE_LIMIT_PROFILES.AUTHENTICATED_USER
    );
    if (!rl.success) {
      return noCacheJson(
        { error: "Too many requests. Please pause briefly." },
        { status: 429 }
      );
    }

    const sp = request.nextUrl.searchParams;
    const clientParam = parseUuidList(sp.get("clientIds"));
    const machineParam = parseUuidList(sp.get("machineIds"));

    if (!clientParam.valid || !machineParam.valid) {
      return noCacheJson(
        { error: "Invalid client or machine ID parameter." },
        { status: 400 }
      );
    }

    if (clientParam.ids.length === 0 && machineParam.ids.length === 0) {
      return noCacheJson({ supervisorsByClient: {}, supervisorNames: [] }, { status: 200 });
    }

    const admin = createSupabaseAdminClient();
    const isPrivileged = ["super_admin", "admin", "manager"].includes(user.role);

    let allowedClientIds = new Set(clientParam.ids);
    let allowedMachineIds = new Set(machineParam.ids);

    if (!isPrivileged) {
      const [{ data: ownClients }, { data: ownMachines }] = await Promise.all([
        admin
          .from("client_supervisors")
          .select("client_id")
          .eq("supervisor_id", user.id),
        admin
          .from("machines")
          .select("id, client_id")
          .or(`current_supervisor_id.eq.${user.id},supervisor_ids.cs.{${user.id}}`),
      ]);

      const scopedClients = new Set<string>(
        (ownClients || []).map((c) => c.client_id).filter(Boolean)
      );
      const scopedMachines = new Set<string>();
      for (const m of ownMachines || []) {
        if (m.id) scopedMachines.add(m.id);
        if (m.client_id) scopedClients.add(m.client_id);
      }

      allowedClientIds = new Set(
        clientParam.ids.filter((id) => scopedClients.has(id))
      );
      allowedMachineIds = new Set(
        machineParam.ids.filter((id) => scopedMachines.has(id))
      );

      if (allowedClientIds.size === 0 && allowedMachineIds.size === 0) {
        return noCacheJson({ supervisorsByClient: {}, supervisorNames: [] }, { status: 200 });
      }
    }

    const clientIdsArr = Array.from(allowedClientIds);
    const machineIdsArr = Array.from(allowedMachineIds);

    const [
      { data: clientSupRows, error: clientSupError },
      { data: machineRows, error: machineError },
    ] = await Promise.all([
      clientIdsArr.length > 0
        ? admin
            .from("client_supervisors")
            .select(
              "client_id, supervisor_id, supervisor:users!client_supervisors_supervisor_id_fkey(id, full_name, status)"
            )
            .in("client_id", clientIdsArr)
        : Promise.resolve({ data: [], error: null }),
      machineIdsArr.length > 0
        ? admin
            .from("machines")
            .select("id, client_id, current_supervisor_id, supervisor_ids")
            .in("id", machineIdsArr)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (clientSupError) throw clientSupError;
    if (machineError) throw machineError;

    const byClient = new Map<string, Set<string>>();
    const addName = (clientKey: string, name?: string | null) => {
      const clean = name?.trim();
      if (!clean) return;
      let bucket = byClient.get(clientKey);
      if (!bucket) {
        bucket = new Set<string>();
        byClient.set(clientKey, bucket);
      }
      bucket.add(clean);
    };

    for (const row of clientSupRows || []) {
      const rawSup = (row as { supervisor?: unknown }).supervisor;
      const sup = (Array.isArray(rawSup) ? rawSup[0] : rawSup) as
        | { full_name?: string | null; status?: string | null }
        | null
        | undefined;
      if (sup && (!sup.status || sup.status === "active")) {
        addName(row.client_id, sup.full_name);
      }
    }

    const fallbackUserIds = new Set<string>();
    const fallbackEntries: Array<{ clientKey: string; userIds: string[] }> = [];

    for (const m of machineRows || []) {
      const clientKey = m.client_id || "__unassigned__";
      if (
        m.client_id &&
        byClient.has(m.client_id) &&
        (byClient.get(m.client_id)?.size ?? 0) > 0
      ) {
        continue;
      }
      const ids: string[] = [];
      if (m.current_supervisor_id) ids.push(m.current_supervisor_id);
      if (Array.isArray(m.supervisor_ids)) {
        for (const sid of m.supervisor_ids) {
          if (sid && !ids.includes(sid)) ids.push(sid);
        }
      }
      if (ids.length > 0) {
        ids.forEach((id) => fallbackUserIds.add(id));
        fallbackEntries.push({ clientKey, userIds: ids });
      }
    }

    if (fallbackUserIds.size > 0) {
      const { data: fallbackUsers, error: fallbackUsersError } = await admin
        .from("users")
        .select("id, full_name, status")
        .in("id", Array.from(fallbackUserIds));

      if (fallbackUsersError) throw fallbackUsersError;

      const nameById = new Map<string, string>();
      for (const u of fallbackUsers || []) {
        if ((!u.status || u.status === "active") && u.full_name?.trim()) {
          nameById.set(u.id, u.full_name.trim());
        }
      }

      for (const entry of fallbackEntries) {
        for (const uid of entry.userIds) {
          const name = nameById.get(uid);
          if (name) addName(entry.clientKey, name);
        }
      }
    }

    const supervisorsByClient: Record<string, string[]> = {};
    const allNames = new Set<string>();
    for (const [key, names] of byClient.entries()) {
      const sorted = Array.from(names).sort((a, b) => a.localeCompare(b));
      if (key !== "__unassigned__") {
        supervisorsByClient[key] = sorted;
      }
      sorted.forEach((n) => allNames.add(n));
    }

    return noCacheJson(
      {
        supervisorsByClient,
        supervisorNames: Array.from(allNames).sort((a, b) => a.localeCompare(b)),
      },
      { status: 200 }
    );
  } catch (err) {
    return safeApiErrorResponse(
      "GET /api/operations/monitor/supervisors",
      err,
      "Failed to load supervisor names."
    );
  }
}

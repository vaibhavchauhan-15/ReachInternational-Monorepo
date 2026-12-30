import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserAuthMeta } from "@/lib/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  NO_CACHE_HEADERS,
  hasRequestAuthCredentials,
  isValidUuid,
  noCacheJson,
  safeApiErrorResponse,
} from "@/lib/security/http";
import {
  checkRateLimitAsync,
  getClientIp,
  RATE_LIMIT_PROFILES,
} from "@/lib/security/rate-limiter";
import {
  normalizeClientShiftConfig,
  type ShiftEntryFleetMachine,
} from "@/lib/operations/shift-entry-context";
import {
  MACHINE_CAPABILITIES,
  hasMachineCapability,
} from "@reachinternational/permissions";

export const dynamic = "force-dynamic";

const PRIVATE_SHIFT_CACHE_HEADERS = {
  "Cache-Control": "private, max-age=20, stale-while-revalidate=40",
  Vary: "Cookie",
} as const;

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
 * High-speed read-only endpoint for Operations shift-entry & edit modals:
 * - Without `client_id` (Supervisor+): returns scoped fleet machines + deduplicated
 *   per-client `shiftType` & active `client_shift_codes` in a single Postgres RPC round-trip.
 * - With `?client_id=<uuid>` (Operator+ within scope): returns that client's `shiftType`
 *   and active shift slots using the covering index-only RPC.
 */
export async function GET(request: NextRequest) {
  try {
    if (!hasRequestAuthCredentials(request)) {
      return noCacheJson({ error: "Unauthorized" }, { status: 401 });
    }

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

    const canViewOperations = hasMachineCapability(
      user.role,
      MACHINE_CAPABILITIES.VIEW
    );
    if (!canViewOperations) {
      return noCacheJson({ error: "Forbidden" }, { status: 403 });
    }

    const ip = getClientIp(request);
    const rl = await checkRateLimitAsync(
      `${ip}:shift-entry-context:${user.id}`,
      RATE_LIMIT_PROFILES.AUTHENTICATED_USER
    );
    if (!rl.success) {
      return noCacheJson(
        { error: "Too many requests. Please try again briefly." },
        { status: 429 }
      );
    }

    const sp = request.nextUrl.searchParams;
    const rawClientId = sp.get("client_id");
    const forceFresh = sp.get("fresh") === "1";
    const responseHeaders = forceFresh
      ? NO_CACHE_HEADERS
      : PRIVATE_SHIFT_CACHE_HEADERS;

    const supabase = await createSupabaseServerClient();

    if (rawClientId !== null && rawClientId.trim() !== "") {
      if (!isValidUuid(rawClientId)) {
        return noCacheJson({ error: "Invalid client ID." }, { status: 400 });
      }

      const clientId = rawClientId.trim();
      const { data, error } = await supabase.rpc("get_client_shift_config", {
        p_client_id: clientId,
      });

      if (error) {
        if (error.code === "42501") {
          return noCacheJson({ error: "Forbidden" }, { status: 403 });
        }
        return safeApiErrorResponse(
          "GET /api/operations/shift-entry-context?client_id",
          error,
          "Failed to load client shift settings.",
          500
        );
      }

      const payload = data as Record<string, unknown> | null;
      if (!payload || payload.success === false) {
        return noCacheJson({ error: "Client not found." }, { status: 404 });
      }

      const config = normalizeClientShiftConfig(payload, clientId);
      return NextResponse.json(
        {
          success: true,
          config,
          shiftType: config.shiftType,
          data: config.shiftCodes,
        },
        { status: 200, headers: responseHeaders }
      );
    }

    // Fleet + all client shifts mode is supervisor+ only (operators use client_id mode).
    if (user.role === "operator") {
      return noCacheJson({ error: "Forbidden" }, { status: 403 });
    }

    const { data, error } = await supabase.rpc("get_shift_entry_fleet_context");

    if (error) {
      if (error.code === "42501") {
        return noCacheJson({ error: "Forbidden" }, { status: 403 });
      }
      return safeApiErrorResponse(
        "GET /api/operations/shift-entry-context",
        error,
        "Failed to load fleet shift context.",
        500
      );
    }

    const payload = (data || {}) as {
      machines?: unknown[];
      clientShifts?: Record<string, Record<string, unknown>>;
    };

    const rawMachines = Array.isArray(payload.machines) ? payload.machines : [];
    const machines: ShiftEntryFleetMachine[] = rawMachines
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
      .map((m) => {
        const shiftType: "fixed" | "variable" =
          m.client_shift_type === "variable" ? "variable" : "fixed";
        const machineType: "fixed" | "variable" =
          m.client_machine_type === "variable" ? "variable" : "fixed";
        return {
          id: String(m.id || ""),
          machine_id: String(m.machine_id || ""),
          model: typeof m.model === "string" ? m.model : "",
          serial_number:
            typeof m.serial_number === "string" ? m.serial_number : null,
          status: typeof m.status === "string" ? m.status : "available",
          health_status:
            typeof m.health_status === "string" ? m.health_status : "active",
          client_id: typeof m.client_id === "string" ? m.client_id : null,
          client_name: typeof m.client_name === "string" ? m.client_name : null,
          client_shift_type: shiftType,
          client_machine_type: machineType,
          current_supervisor_id:
            typeof m.current_supervisor_id === "string"
              ? m.current_supervisor_id
              : null,
          supervisor_ids: Array.isArray(m.supervisor_ids)
            ? (m.supervisor_ids as string[])
            : [],
          client:
            m.client && typeof m.client === "object"
              ? {
                  id: String((m.client as Record<string, unknown>).id || m.client_id || ""),
                  company_name:
                    typeof (m.client as Record<string, unknown>).company_name === "string"
                      ? ((m.client as Record<string, unknown>).company_name as string)
                      : typeof m.client_name === "string"
                      ? m.client_name
                      : null,
                  shift_type: shiftType,
                  machine_type: machineType,
                }
              : null,
        };
      });

    const rawClientShifts =
      payload.clientShifts && typeof payload.clientShifts === "object"
        ? payload.clientShifts
        : {};
    const clientShifts: Record<string, ReturnType<typeof normalizeClientShiftConfig>> = {};
    for (const [cid, rawCfg] of Object.entries(rawClientShifts)) {
      if (!cid || !rawCfg || typeof rawCfg !== "object") continue;
      clientShifts[cid] = normalizeClientShiftConfig(rawCfg, cid);
    }

    return NextResponse.json(
      {
        success: true,
        machines,
        clientShifts,
      },
      { status: 200, headers: responseHeaders }
    );
  } catch (err) {
    return safeApiErrorResponse(
      "GET /api/operations/shift-entry-context",
      err,
      "Internal server error."
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  MACHINE_CAPABILITIES,
  isMachineForbiddenError,
  requireMachineCapability,
} from "@/lib/machines/authorization";

export const dynamic = "force-dynamic";

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

const PRIVATE_REF_CACHE_HEADERS = {
  "Cache-Control": "private, max-age=20, stale-while-revalidate=40",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  Vary: "Cookie",
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
 * GET /api/machines/assignable
 * Lazy on-demand endpoint for the Equipment dropdown in AssignOperatorDrawer.
 * Supports `?summary_only=1` (1 default machine + exact count, ~2ms), or slim
 * server-scoped fleet list (`?q=&limit=&client_id=`) when the user clicks Equipment.
 */
export async function GET(req: NextRequest) {
  try {
    const { user } = await requireMachineCapability(MACHINE_CAPABILITIES.ASSIGN_OPERATOR, {
      readOnly: true,
    });
    const supabase = createSupabaseAdminClient();
    const summaryOnly = req.nextUrl.searchParams.get("summary_only") === "1";
    const nocache = req.nextUrl.searchParams.get("nocache") === "1";
    const searchQuery = req.nextUrl.searchParams.get("q")?.trim() || null;
    const rawLimit = Number(req.nextUrl.searchParams.get("limit"));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(2000, Math.floor(rawLimit)) : 500;
    const rawClientId = req.nextUrl.searchParams.get("client_id");
    const filterClientId = rawClientId && UUID_REGEX.test(rawClientId.trim()) ? rawClientId.trim() : null;
    const responseHeaders = nocache || summaryOnly ? NO_CACHE_HEADERS : PRIVATE_REF_CACHE_HEADERS;

    // ⚡ Single-roundtrip RPC path
    if (!summaryOnly) {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc(
        "get_assignable_machines_slim",
        {
          p_actor_id: user.id,
          p_search: searchQuery,
          p_limit: limit,
          p_client_id: filterClientId,
        }
      );

      if (!rpcErr && rpcRes && typeof rpcRes === "object") {
        return NextResponse.json(
          {
            success: true,
            totalCount: typeof rpcRes.totalCount === "number" ? rpcRes.totalCount : 0,
            machines: Array.isArray(rpcRes.machines) ? rpcRes.machines : [],
          },
          { status: 200, headers: responseHeaders }
        );
      }

      if (rpcErr?.code === "42501") {
        return NextResponse.json(
          { error: rpcErr.message || "Forbidden.", code: "FORBIDDEN" },
          { status: 403, headers: NO_CACHE_HEADERS }
        );
      }
    }

    let supervisedClientIds: string[] = [];
    if (user.role === "supervisor") {
      const { data: csRows } = await supabase
        .from("client_supervisors")
        .select("client_id")
        .eq("supervisor_id", user.id);
      supervisedClientIds = (csRows || []).map((cs: any) => cs.client_id).filter(Boolean);
    }

    const applyScope = (q: any) => {
      let scoped = q.not("status", "in", '("decommissioned","scrapped")');
      if (filterClientId) {
        scoped = scoped.eq("client_id", filterClientId);
      }
      if (user.role === "supervisor") {
        scoped =
          supervisedClientIds.length > 0
            ? scoped.or(
                `client_id.in.(${supervisedClientIds.join(",")}),supervisor_ids.cs.{${user.id}},current_supervisor_id.eq.${user.id}`
              )
            : scoped.or(`supervisor_ids.cs.{${user.id}},current_supervisor_id.eq.${user.id}`);
      }
      return scoped;
    };

    const selectCols = `
      id,
      machine_id,
      model,
      serial_number,
      status,
      health_status,
      client_id,
      current_supervisor_id,
      supervisor_ids,
      client:clients(id, company_name, shift_type, machine_type)
    `;

    let rows: any[] = [];
    let totalCount = 0;

    if (summaryOnly) {
      const [firstRes, countRes] = await Promise.all([
        applyScope(
          supabase
            .from("machines")
            .select(selectCols)
            .order("machine_id", { ascending: true })
            .limit(1)
        ),
        applyScope(
          supabase.from("machines").select("id", { count: "exact", head: true })
        ),
      ]);
      if (firstRes.error) {
        return NextResponse.json(
          { error: firstRes.error.message || "Failed to load equipment." },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
      rows = firstRes.data || [];
      totalCount = typeof countRes.count === "number" ? countRes.count : rows.length;
    } else {
      const { data, error } = await applyScope(
        supabase
          .from("machines")
          .select(selectCols)
          .order("machine_id", { ascending: true })
          .limit(limit)
      );
      if (error) {
        return NextResponse.json(
          { error: error.message || "Failed to load equipment." },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
      rows = data || [];
      if (searchQuery) {
        const tokens = searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
        rows = rows.filter((m: any) => {
          const cl = Array.isArray(m.client) ? m.client[0] : m.client;
          const hay = [m.machine_id, m.model, m.serial_number, cl?.company_name]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return tokens.every((t) => hay.includes(t));
        });
      }
      totalCount = rows.length;
    }

    const machines = rows.map((m: any) => {
      const cl = Array.isArray(m.client) ? m.client[0] : m.client;
      return {
        id: m.id,
        machine_id: m.machine_id,
        model: m.model || "",
        serial_number: m.serial_number || null,
        status: m.status || "available",
        health_status: m.health_status || "active",
        client_id: m.client_id || null,
        current_supervisor_id: m.current_supervisor_id || null,
        client_name: cl?.company_name || null,
        client_shift_type: cl?.shift_type === "variable" ? ("variable" as const) : ("fixed" as const),
        client_machine_type: cl?.machine_type === "variable" ? ("variable" as const) : ("fixed" as const),
        client: cl || null,
        supervisor_ids: Array.isArray(m.supervisor_ids) ? m.supervisor_ids : [],
      };
    });

    return NextResponse.json(
      {
        success: true,
        totalCount,
        machines,
      },
      { status: 200, headers: responseHeaders }
    );
  } catch (err: unknown) {
    if (isAuthRedirect(err)) {
      return NextResponse.json(
        { error: "Unauthorized. Authentication required." },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }
    if (isMachineForbiddenError(err)) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }
    const msg = err instanceof Error ? err.message : "Failed to load equipment list.";
    return NextResponse.json(
      { error: msg },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

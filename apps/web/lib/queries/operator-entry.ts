import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { CACHE_TAGS } from "@/lib/cache";
import type { OperatorEntryContext } from "@reachinternational/types";

/**
 * Low-level RPC fetcher for operator entry context.
 * Returns only the minimal data required for initial entry form rendering:
 * - Current authenticated operator (identity & shift)
 * - Assigned machine (id, code, model, serial)
 * - Client (id, company_name, site)
 * - Last valid HMR
 */
async function fetchOperatorEntryContextFromDb(
  operatorId: string,
  targetDate?: string,
  machineId?: string
): Promise<OperatorEntryContext> {
  const supabase = createSupabaseAdminClient();

  try {
    const { data, error } = await supabase.rpc("get_operator_entry_context", {
      p_operator_id: operatorId,
      p_target_date: targetDate || null,
      p_machine_id: machineId || null,
    });

    if (error) {
      console.error(
        "[operator-entry] Error calling get_operator_entry_context RPC:",
        error.message || error
      );
      return {
        operator: null,
        machine: null,
        assigned_machine: null,
        client: null,
        site_machines: [],
        last_hmr: 0,
        last_log: null,
      };
    }

    const res = data as Record<string, unknown> | null;
    const shiftType: "fixed" | "variable" =
      res?.client_shift_type === "variable" || (res?.client as any)?.shift_type === "variable"
        ? "variable"
        : "fixed";
    const machineType: "fixed" | "variable" =
      res?.client_machine_type === "variable" || (res?.client as any)?.machine_type === "variable"
        ? "variable"
        : "fixed";
    const rawClient = (res?.client as OperatorEntryContext["client"]) || null;
    return {
      assignment_id: (res?.assignment_id as string | null) || null,
      operator: (res?.operator as OperatorEntryContext["operator"]) || null,
      machine: (res?.machine as OperatorEntryContext["machine"]) || null,
      assigned_machine: (res?.assigned_machine as OperatorEntryContext["assigned_machine"]) || null,
      client: rawClient
        ? {
            ...rawClient,
            shift_type: rawClient.shift_type === "variable" ? "variable" : shiftType,
            machine_type: rawClient.machine_type === "variable" ? "variable" : machineType,
          }
        : null,
      client_shift_type: shiftType,
      client_machine_type: machineType,
      site_machines: Array.isArray(res?.site_machines)
        ? (res.site_machines as OperatorEntryContext["site_machines"])
        : [],
      last_hmr: typeof res?.last_hmr === "number" ? res.last_hmr : Number(res?.last_hmr) || 0,
      last_log: (res?.last_log as OperatorEntryContext["last_log"]) || null,
      shift_codes:
        shiftType === "variable"
          ? []
          : (res?.shift_codes as OperatorEntryContext["shift_codes"]) || [],
      assigned_shift_code:
        shiftType === "variable"
          ? null
          : (res?.assigned_shift_code as string | null) ||
            ((res?.operator as any)?.shift_code as string | null) ||
            null,
      assigned_shift_codes:
        shiftType === "variable"
          ? []
          : Array.isArray(res?.assigned_shift_codes)
          ? (res.assigned_shift_codes as string[])
          : (res?.assigned_shift_code ? [res.assigned_shift_code as string] : []),
      assigned_shifts: Array.isArray(res?.assigned_shifts)
        ? (res.assigned_shifts as OperatorEntryContext["assigned_shifts"])
        : [],
      assigned_machines: Array.isArray(res?.assigned_machines)
        ? (res.assigned_machines as OperatorEntryContext["assigned_machines"])
        : [],
      today_logged_shift_codes:
        shiftType === "variable"
          ? []
          : Array.isArray(res?.today_logged_shift_codes)
          ? (res.today_logged_shift_codes as string[])
          : [],
      today_logs: Array.isArray(res?.today_logs)
        ? (res.today_logs as OperatorEntryContext["today_logs"])
        : [],
    };
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error("[operator-entry] Exception in fetchOperatorEntryContextFromDb:", errMsg);
    return {
      operator: null,
      machine: null,
      assigned_machine: null,
      client: null,
      client_shift_type: "fixed",
      client_machine_type: "fixed",
      site_machines: [],
      last_hmr: 0,
      last_log: null,
    };
  }
}

/**
 * Cached Operator Entry Context read-model.
 * 
 * Performance characteristics:
 * - Single index-backed PostgreSQL RPC query (<2ms execution time)
 * - React request deduplication via `cache()` (0ms on multiple calls within same render)
 * - 15-second operational cache tier via `unstable_cache`
 * - Tagged with `operator-entry:${operatorId}` for instant targeted revalidation on log submit
 */
export const getOperatorEntryContext = cache(
  async (operatorId: string, targetDate?: string, machineId?: string): Promise<OperatorEntryContext> => {
    const dateKey = targetDate || "today";
    const mchKey = machineId || "default";
    return unstable_cache(
      async () => fetchOperatorEntryContextFromDb(operatorId, targetDate, machineId),
      [`operator-entry-context-${operatorId}-${dateKey}-${mchKey}`],
      {
        revalidate: 15,
        tags: [
          CACHE_TAGS.operations,
          `operator-entry:${operatorId}`,
          `operator-entry:${operatorId}:${dateKey}`,
          `operator-entry:${operatorId}:${dateKey}:${mchKey}`,
        ],
      }
    )();
  }
);

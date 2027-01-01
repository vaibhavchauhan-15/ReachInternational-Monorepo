"use server";

import { revalidatePath, updateTag } from "next/cache";
import { isAdminRole } from "@reachinternational/permissions";
import {
  parseOperationalErrorMessage,
  type LogsheetEditorPayload,
} from "@reachinternational/utils";
import {
  AdminLogsheetBatchSaveSchema,
  AdminLogsheetQuerySchema,
  type AdminLogsheetBatchSaveInput,
} from "@reachinternational/validation";
import { TAGS } from "@/lib/cache";
import { getCurrentUser } from "@/lib/dal";
import { getAdminMachineLogsheet } from "@/lib/data/operations/logsheet-editor";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface LoadAdminLogsheetResult {
  success: boolean;
  data?: LogsheetEditorPayload;
  error?: string;
}

export interface SaveAdminLogsheetBatchResult {
  success: boolean;
  error?: string;
  data?: {
    batch_id: string;
    machine_id: string;
    machine_code: string;
    machine_hour_meter: number;
    updated_count: number;
    inserted_count: number;
    updated_ids: string[];
    inserted_ids: string[];
  };
}

function formatLogsheetRpcError(err: {
  code?: string;
  message?: string;
  details?: string;
}): string {
  const msg = (err.message || "").trim();
  const code = err.code || "";

  if (code === "42501" || msg.toLowerCase().includes("forbidden")) {
    return "Access denied: Only active Admin or Super Admin users can edit monthly machine logsheets.";
  }

  if (code === "23505" || msg.toLowerCase().includes("unique constraint")) {
    if (msg.includes("operator_date_shift")) {
      return `${msg} — An operator cannot work the same shift slot twice on the same day.`;
    }
    if (msg.includes("machine_date_shift")) {
      return `${msg} — This machine already has an active entry in that shift slot for the day.`;
    }
    return `Duplicate shift or slot conflict detected: ${msg}`;
  }

  if (code === "23P01" || msg.includes("machine_timeline_overlap_excl")) {
    return "Shift interval overlap detected on this machine. Ensure consecutive shifts do not overlap in time.";
  }

  if (code === "23514") {
    const parsed = parseOperationalErrorMessage(err);
    if (parsed.message) return parsed.message;
  }

  return msg || "Failed to save monthly logsheet changes.";
}

/**
 * Fetches complete shift slots + existing logs for the selected machine and date range.
 * Strictly gated to Admin & Super Admin.
 */
export async function loadAdminMachineLogsheetAction(input: {
  machineId: string;
  startDate: string;
  endDate: string;
}): Promise<LoadAdminLogsheetResult> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Authentication required." };
    }
    if (!isAdminRole(user.role)) {
      return {
        success: false,
        error: "Forbidden: Only Admin and Super Admin users can access this tab.",
      };
    }

    const parsed = AdminLogsheetQuerySchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error:
          parsed.error.issues[0]?.message ||
          "Please select a valid machine and date range.",
      };
    }

    const data = await getAdminMachineLogsheet(parsed.data);
    return { success: true, data };
  } catch (err) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : "Unable to load machine logsheet data.",
    };
  }
}

/**
 * Atomically saves all dirty updates and newly entered shifts in one DB transaction.
 * Revalidates Operations, Machines, Running Logs, Attendance, and Dashboard caches.
 */
export async function saveAdminMachineLogsheetBatchAction(
  input: AdminLogsheetBatchSaveInput
): Promise<SaveAdminLogsheetBatchResult> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Authentication required." };
    }
    if (!isAdminRole(user.role)) {
      return {
        success: false,
        error:
          "Forbidden: Only Admin and Super Admin users can save monthly machine logsheets.",
      };
    }

    const parsed = AdminLogsheetBatchSaveSchema.safeParse(input);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return {
        success: false,
        error:
          firstIssue?.message ||
          "Please resolve invalid entries before saving.",
      };
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_batch_save_machine_logsheet",
      {
        p_payload: {
          machine_id: parsed.data.machineId,
          batch_id: parsed.data.batchId ?? undefined,
          rows: parsed.data.rows.map((r) => ({
            row_key: r.row_key,
            log_id: r.log_id,
            log_date: r.log_date,
            operator_id: r.operator_id,
            shift_code: r.shift_code,
            start_time: r.start_time,
            end_time: r.end_time,
            start_meter: r.start_meter,
            end_meter: r.end_meter,
            overtime_hours: r.overtime_hours,
            is_breakdown: r.is_breakdown,
            breakdown_start_time: r.breakdown_start_time ?? null,
            breakdown_end_time: r.breakdown_end_time ?? null,
            breakdown_hours: r.breakdown_hours ?? 0,
            machine_condition: r.machine_condition,
            is_standby: r.is_standby,
            standby_reason: r.standby_reason ?? null,
            remarks: r.remarks ?? null,
          })),
        },
      }
    );

    if (error) {
      return { success: false, error: formatLogsheetRpcError(error) };
    }

    const uniqueOperators = Array.from(
      new Set(parsed.data.rows.map((r) => r.operator_id))
    );

    const tagsToUpdate = [
      TAGS.operations,
      TAGS.operationsLogs,
      TAGS.operationsFilters,
      TAGS.operationsSummaries,
      TAGS.todayShiftMonitor,
      TAGS.hourLogs,
      TAGS.machines,
      TAGS.machinesList,
      TAGS.machinesKpis,
      TAGS.machineDetail(parsed.data.machineId),
      TAGS.machineOperations(parsed.data.machineId),
      TAGS.dashboard,
      TAGS.dashboardKpis,
      TAGS.dashboardCharts,
      TAGS.dashboardActivity,
      TAGS.attendance,
      ...uniqueOperators.flatMap((opId) => [
        TAGS.operatorOperations(opId),
        TAGS.dashboardOperator(opId),
      ]),
    ];

    for (const tag of tagsToUpdate) {
      updateTag(tag);
    }

    revalidatePath("/operations");
    revalidatePath("/running-logs");
    revalidatePath("/machines");
    revalidatePath("/dashboard");
    revalidatePath("/attendance");

    return {
      success: true,
      data: data as SaveAdminLogsheetBatchResult["data"],
    };
  } catch (err) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : "Unexpected error while saving logsheet changes.",
    };
  }
}

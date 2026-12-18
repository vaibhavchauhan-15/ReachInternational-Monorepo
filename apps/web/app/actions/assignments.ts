"use server";

import { revalidateTag } from "next/cache";
import { requireRole } from "@/lib/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { TAGS } from "@/lib/cache";
import {
  CreateAssignmentSchema,
  UpdateAssignmentSchema,
  EndAssignmentSchema,
  ResolveConflictSchema,
} from "@reachinternational/validation";
import {
  parseProfileShiftTime,
  parseTimeToMinutes,
  minutesTo24HourTime,
  formatTo12Hour,
  addDaysToDateStr,
  getISTDateString,
  isValidAssignmentDate,
  resolveAssignmentDate,
} from "@reachinternational/utils";
import type { OperatorMachineAssignment } from "@/lib/types/database";

import {
  getOperationsAssignmentsData,
  getMachineAssignmentHistoryData,
  OPERATIONS_CACHE_TAGS,
} from "@/lib/data/operations";

function normalizeTimeTo24Hour(timeStr: string): string {
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return timeStr;
  return minutesTo24HourTime(mins);
}

export interface AssignmentActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  code?: string;
  fieldErrors?: Record<string, string>;
  existingClientId?: string;
  existingClientName?: string;
  conflictingMachines?: any[];
  conflicts?: any[];
}

const DATE_WINDOW_ERROR = "Assignment date must be between 7 days ago and tomorrow (IST).";

/**
 * Canonical, date-based assignment target resolution for every assignment write path.
 * Today is the default; any date outside [today_IST, today_IST + 7] is rejected.
 * Mirrors the database-side enforcement in migration 228 (`DATE_OUT_OF_WINDOW`).
 */
function resolveAssignmentTarget(raw?: string | null):
  | { ok: true; date: string; isToday: boolean }
  | { ok: false; error: string; code: string } {
  const requested = raw ? String(raw).trim() : null;
  if (requested && !isValidAssignmentDate(requested)) {
    return { ok: false, error: DATE_WINDOW_ERROR, code: "DATE_OUT_OF_WINDOW" };
  }
  const date = resolveAssignmentDate(requested);
  return { ok: true, date, isToday: date === getISTDateString() };
}

/**
 * Assigns an operator to a machine with a recurring daily shift window.
 * Enforces maximum 3 active operators and GiST exclusion overlap prevention atomically.
 */
export async function createAssignmentAction(payload: {
  machineId: string;
  operatorId: string;
  shiftCode?: string | null;
  shiftStartTime: string;
  shiftEndTime: string;
  notes?: string | null;
  /** Date-based assignment target (YYYY-MM-DD), today .. today+7 IST. Defaults to today. */
  assignmentDate?: string | null;
  unassignOtherClients?: boolean;
}): Promise<AssignmentActionResult<OperatorMachineAssignment>> {
  try {
    const caller = await requireRole(
      "admin",
      "super_admin",
      "manager",
      "supervisor"
    );

    const parsed = CreateAssignmentSchema.safeParse(payload);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      parsed.error.issues.forEach((issue) => {
        const fieldName = issue.path[0]?.toString() || "form";
        fieldErrors[fieldName] = issue.message;
      });
      return {
        success: false,
        error: parsed.error.issues[0]?.message || "Validation failed",
        fieldErrors,
      };
    }

    const start24 = normalizeTimeTo24Hour(parsed.data.shiftStartTime);
    const end24 = normalizeTimeTo24Hour(parsed.data.shiftEndTime);

    if (start24 === end24) {
      return {
        success: false,
        error: "Shift start time and end time cannot be identical.",
        fieldErrors: { shiftEndTime: "Start and end times cannot be equal" },
      };
    }

    const supabase = createSupabaseAdminClient();

    // Date-based assignment target: today by default, [today, today+7] only
    const target = resolveAssignmentTarget(
      (payload as { assignmentDate?: string | null }).assignmentDate
    );
    if (!target.ok) {
      return { success: false, code: target.code, error: target.error };
    }

    // 1. Invoke atomic, date-aware assignment RPC
    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "assign_operator_machine_on_date_atomic",
      {
        p_machine_id: parsed.data.machineId,
        p_operator_id: parsed.data.operatorId,
        p_shift_start: start24,
        p_shift_end: end24,
        p_shift_start_time: start24,
        p_shift_end_time: end24,
        p_assigned_by: caller.id,
        p_notes: parsed.data.notes || null,
        p_shift_code: parsed.data.shiftCode || null,
        p_assignment_date: target.date,
        p_unassign_other_clients: Boolean(payload.unassignOtherClients),
      }
    );

    if (rpcError) {
      if (rpcError.message?.includes("OPERATOR_OTHER_CLIENT_ASSIGNED") || rpcError.code === "P0003") {
        return {
          success: false,
          code: "OPERATOR_OTHER_CLIENT_ASSIGNED",
          error: rpcError.message || "Operator is currently assigned to another client.",
        };
      }
      if (rpcError.message?.includes("MAX_OPERATORS_REACHED") || rpcError.code === "P0001") {
        return {
          success: false,
          code: "MAX_OPERATORS_REACHED",
          error: "This machine already has the maximum capacity of 3 active operators assigned.",
        };
      }
      if (rpcError.message?.includes("MAX_OPERATOR_SHIFTS_REACHED") || rpcError.code === "P0002") {
        return {
          success: false,
          code: "MAX_OPERATOR_SHIFTS_REACHED",
          error: "This operator is already assigned to the maximum allowed limit of 3 shifts (24h).",
        };
      }
      if (rpcError.message?.includes("23P01") || rpcError.code === "23P01") {
        return {
          success: false,
          code: "SHIFT_OVERLAP_CONFLICT",
          error: "This operator already has an active assignment with an overlapping shift window.",
        };
      }
      return {
        success: false,
        error: rpcError.message || "Failed to assign operator to machine.",
      };
    }

    if (rpcResult && !rpcResult.success) {
      return {
        success: false,
        code: rpcResult.code,
        error: rpcResult.error || "Failed to create assignment.",
        existingClientId: rpcResult.existing_client_id || undefined,
        existingClientName: rpcResult.existing_client_name || undefined,
        conflictingMachines: rpcResult.conflicting_machines || undefined,
        conflicts: rpcResult.conflicts || undefined,
      };
    }

    // 2. Revalidate Cache Tags
    revalidateTag(TAGS.operationsAssignments, { expire: 0 });
    revalidateTag(TAGS.operations, { expire: 0 });
    revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
    revalidateTag(TAGS.machines, { expire: 0 });
    revalidateTag(TAGS.machinesMeta, { expire: 0 });
    revalidateTag(TAGS.clients, { expire: 0 });
    revalidateTag(TAGS.dashboardKpis, { expire: 0 });
    revalidateTag(TAGS.machineDetail(parsed.data.machineId), "max");
    revalidateTag(TAGS.operationAssignmentDetail(parsed.data.machineId), "max");

    return {
      success: true,
      data: rpcResult as OperatorMachineAssignment,
    };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    const message = err instanceof Error ? err.message : "Failed to assign operator.";
    return { success: false, error: message };
  }
}

/**
 * Ends an active operator assignment with audit logging and history retention.
 */
export async function endAssignmentAction(payload: {
  assignmentId: string;
  endReason?: "reassigned" | "removed" | "shift_changed" | "migrated";
  notes?: string | null;
}): Promise<AssignmentActionResult<{ success: boolean }>> {
  try {
    const caller = await requireRole(
      "admin",
      "super_admin",
      "manager",
      "supervisor"
    );

    const parsed = EndAssignmentSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid assignment ID.",
      };
    }

    const supabase = createSupabaseAdminClient();

    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "end_assignment_range",
      {
        p_assignment_id: parsed.data.assignmentId,
        p_caller_id: caller.id,
        p_end_reason: parsed.data.endReason || "removed",
        p_effective_date: parsed.data.effectiveDate || null,
        p_notes: parsed.data.notes || null,
      }
    );

    if (rpcError) {
      return { success: false, error: rpcError.message || "Failed to end assignment." };
    }

    if (rpcResult && !rpcResult.success) {
      return { success: false, error: rpcResult.error || "Failed to end assignment." };
    }

    // Revalidate Tags
    revalidateTag(TAGS.operationsAssignments, { expire: 0 });
    revalidateTag(TAGS.operations, { expire: 0 });
    revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
    revalidateTag(TAGS.machines, { expire: 0 });
    revalidateTag(TAGS.dashboardKpis, { expire: 0 });
    if (rpcResult?.machine_id) {
      revalidateTag(TAGS.machineDetail(rpcResult.machine_id), { expire: 0 });
      revalidateTag(TAGS.operationAssignmentDetail(rpcResult.machine_id), { expire: 0 });
    }

    return { success: true, data: { success: true } };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    const message = err instanceof Error ? err.message : "Failed to end assignment.";
    return { success: false, error: message };
  }
}

/**
 * Resolves a soft-flagged overtime assignment conflict log.
 * Supervisors can 'acknowledge' (accept log as-is) or 'adjust' (manually fix end time).
 */
export async function resolveHourLogConflictAction(payload: {
  logId: string;
  action: "acknowledge" | "adjust";
  adjustedEndTime?: string | null;
  notes?: string | null;
}): Promise<AssignmentActionResult<{ success: boolean }>> {
  try {
    const caller = await requireRole(
      "admin",
      "super_admin",
      "manager",
      "supervisor"
    );

    const parsed = ResolveConflictSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid conflict resolution input.",
      };
    }

    const normalizedAdjustedEnd = parsed.data.adjustedEndTime
      ? normalizeTimeTo24Hour(parsed.data.adjustedEndTime)
      : null;

    const supabase = createSupabaseAdminClient();

    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      "resolve_hour_log_conflict_atomic",
      {
        p_log_id: parsed.data.logId,
        p_action: parsed.data.action,
        p_resolved_by: caller.id,
        p_resolver_id: caller.id,
        p_adjusted_end_time: normalizedAdjustedEnd,
        p_notes: parsed.data.notes || null,
      }
    );

    if (rpcError) {
      return { success: false, error: rpcError.message || "Failed to resolve conflict." };
    }

    if (rpcResult && !rpcResult.success) {
      return { success: false, error: rpcResult.error || "Failed to resolve conflict." };
    }

    revalidateTag(TAGS.machines, { expire: 0 });
    revalidateTag(TAGS.dashboardKpis, { expire: 0 });
    revalidateTag(TAGS.operationsLogs, { expire: 0 });
    revalidateTag(TAGS.operations, { expire: 0 });
    revalidateTag(TAGS.operationLogDetail(parsed.data.logId), { expire: 0 });
    revalidateTag(OPERATIONS_CACHE_TAGS.logSummary(parsed.data.logId), { expire: 0 });
    revalidateTag(OPERATIONS_CACHE_TAGS.logDetails(parsed.data.logId), { expire: 0 });
    revalidateTag(OPERATIONS_CACHE_TAGS.logHistory(parsed.data.logId), { expire: 0 });
    revalidateTag(OPERATIONS_CACHE_TAGS.logAudit(parsed.data.logId), { expire: 0 });

    return { success: true, data: { success: true } };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    const message = err instanceof Error ? err.message : "Failed to resolve conflict.";
    return { success: false, error: message };
  }
}

/**
 * Retrieves the profile shift timings for an operator from public.users.shift_time.
 * Returns parsed startTime and endTime in 24-hour format if available, or null.
 */
export async function getOperatorProfileShiftAction(
  operatorId: string
): Promise<{
  profileShift: { startTime: string; endTime: string; displayString: string } | null;
}> {
  try {
    if (!operatorId || !isValidUuid(operatorId)) return { profileShift: null };

    const caller = await requireRole("admin", "super_admin", "manager", "supervisor", "operator");
    if (caller.role === "operator" && caller.id !== operatorId) {
      return { profileShift: null };
    }

    const supabase = createSupabaseAdminClient();
    const { data: user } = await supabase
      .from("users")
      .select("id, shift_start_time, shift_end_time")
      .eq("id", operatorId)
      .maybeSingle();

    if (!user || !user.shift_start_time || !user.shift_end_time) {
      return { profileShift: null };
    }

    const startTime = String(user.shift_start_time).slice(0, 5);
    const endTime = String(user.shift_end_time).slice(0, 5);
    return {
      profileShift: {
        startTime,
        endTime,
        displayString: `${startTime} - ${endTime}`,
      },
    };
  } catch {
    return { profileShift: null };
  }
}

/**
 * Queries active assignments on a specific machine.
 */
export async function getMachineActiveAssignmentsAction(
  machineId: string
): Promise<{ assignments: OperatorMachineAssignment[] }> {
  try {
    if (!machineId || !isValidUuid(machineId)) return { assignments: [] };

    await requireRole("admin", "super_admin", "manager", "supervisor", "operator");
    const supabase = createSupabaseAdminClient();
    const todayDate = (new Date()).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const { data, error } = await supabase
      .from("operator_machine_assignments")
      .select(`
        id,
        machine_id,
        operator_id,
        shift_start_time,
        shift_end_time,
        crosses_midnight,
        is_active,
        valid_from,
        valid_to,
        assigned_by,
        assigned_at,
        ended_at,
        ended_by,
        end_reason,
        created_at,
        updated_at,
        operator:users!operator_machine_assignments_operator_id_fkey(id, full_name, phone, email, shift_start_time, shift_end_time),
        assigner:users!operator_machine_assignments_assigned_by_fkey(id, full_name)
      `)
      .eq("machine_id", machineId)
      .lte("valid_from", todayDate)
      .or(`valid_to.is.null,valid_to.gte.${todayDate}`)
      .order("shift_start_time", { ascending: true });

    if (error || !data) return { assignments: [] };

    return { assignments: data as unknown as OperatorMachineAssignment[] };
  } catch {
    return { assignments: [] };
  }
}

/**
 * Updates an active operator assignment's shift window and notes.
 * Enforces GiST exclusion overlap prevention atomically.
 */
export async function updateAssignmentAction(payload: {
  assignmentId: string;
  shiftCode?: string | null;
  shiftStartTime: string;
  shiftEndTime: string;
  notes?: string | null;
  /** Date-based assignment target (YYYY-MM-DD), today .. today+7 IST. Defaults to today. */
  assignmentDate?: string | null;
}): Promise<AssignmentActionResult<{ success: boolean; assignmentId: string }>> {
  try {
    const caller = await requireRole(
      "admin",
      "super_admin",
      "manager",
      "supervisor"
    );

    const parsed = UpdateAssignmentSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || "Invalid update assignment input.",
      };
    }

    const start24 = normalizeTimeTo24Hour(parsed.data.shiftStartTime);
    const end24 = normalizeTimeTo24Hour(parsed.data.shiftEndTime);

    if (start24 === end24) {
      return {
        success: false,
        error: "Shift start time and end time cannot be identical.",
      };
    }

    const supabase = createSupabaseAdminClient();

    const todayDate = getISTDateString();

    // Date-based assignment target: today by default, [today, today+7] only
    const target = resolveAssignmentTarget(
      (payload as { assignmentDate?: string | null }).assignmentDate
    );
    if (!target.ok) {
      return { success: false, code: target.code, error: target.error };
    }
    const targetDate = target.date;

    // Verify assignment exists and is active
    const { data: existing, error: fetchErr } = await supabase
      .from("operator_machine_assignments")
      .select("id, machine_id, operator_id, shift_code, valid_from, valid_to, is_active")
      .eq("id", payload.assignmentId)
      .single();

    if (fetchErr || !existing || existing.is_active === false || existing.valid_to !== null) {
      return { success: false, error: "Active assignment not found." };
    }

    // Check if logs already exist for the target date on this assignment
    const { data: todayLogs } = await supabase
      .from("machine_hour_logs")
      .select("id")
      .eq("assignment_id", existing.id)
      .eq("log_date", targetDate)
      .limit(1);

    const hasEntryToday = Boolean(todayLogs && todayLogs.length > 0);

    if (hasEntryToday) {
      return {
        success: false,
        error: `A shift log has already been submitted for this assignment on ${targetDate}. Shift changes cannot alter a completed day's assignment.`,
      };
    }

    let resultAssignmentId = existing.id;

    if (existing.valid_from < targetDate) {
      // Shift timings change on a later date: close the previous range the day before the
      // target date (no continuation — the new range is written immediately afterwards).
      const { data: endRes, error: endErr } = await supabase.rpc("end_assignment_on_date_atomic", {
        p_assignment_id: existing.id,
        p_effective_date: targetDate,
        p_caller_id: caller.id,
        p_end_reason: "shift_changed",
        p_reopen_continuation: false,
        p_notes: payload.notes || "Shift timings updated",
      });

      if (endErr || (endRes && !endRes.success)) {
        return {
          success: false,
          error: endErr?.message || (endRes as any)?.error || "Failed to close previous shift range.",
        };
      }

      // Open the new date-aware assignment with the updated timings
      const { data: newAssignRes, error: newAssignErr } = await supabase.rpc(
        "assign_operator_machine_on_date_atomic",
        {
          p_machine_id: existing.machine_id,
          p_operator_id: existing.operator_id,
          p_shift_start: start24,
          p_shift_end: end24,
          p_shift_start_time: start24,
          p_shift_end_time: end24,
          p_assigned_by: caller.id,
          p_notes: parsed.data.notes || null,
          p_shift_code: parsed.data.shiftCode || existing.shift_code || null,
          p_assignment_date: targetDate,
        }
      );

      if (newAssignErr || (newAssignRes && !newAssignRes.success)) {
        return {
          success: false,
          error: newAssignErr?.message || (newAssignRes as any)?.error || "Failed to open new shift range.",
        };
      }

      resultAssignmentId = newAssignRes.assignment_id;
    } else {
      // Created on the target date with zero logs: safe to update timings in place
      const { error: updateErr } = await supabase
        .from("operator_machine_assignments")
        .update({
          shift_start_time: start24,
          shift_end_time: end24,
          ...(parsed.data.shiftCode ? { shift_code: parsed.data.shiftCode } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", payload.assignmentId);

      if (updateErr) {
        if (updateErr.message?.includes("23P01") || updateErr.code === "23P01") {
          return {
            success: false,
            code: "SHIFT_OVERLAP_CONFLICT",
            error: "This shift timing conflicts with another active shift assignment for this operator.",
          };
        }
        return { success: false, error: updateErr.message || "Failed to update assignment shift." };
      }
    }

    // Revalidate tags
    revalidateTag(TAGS.operationsAssignments, { expire: 0 });
    revalidateTag(TAGS.operations, { expire: 0 });
    revalidateTag(TAGS.machines, { expire: 0 });
    revalidateTag(TAGS.dashboard, { expire: 0 });
    revalidateTag(TAGS.dashboardKpis, { expire: 0 });
    revalidateTag(TAGS.machineDetail(existing.machine_id), { expire: 0 });
    revalidateTag(TAGS.operationAssignmentDetail(existing.machine_id), { expire: 0 });

    return { success: true, data: { success: true, assignmentId: resultAssignmentId } };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    const message = err instanceof Error ? err.message : "Failed to update assignment.";
    return { success: false, error: message };
  }
}

/**
 * On-demand data loader for the Operations Assignments Tab.
 */
export async function getOperationsAssignmentsAction() {
  try {
    await requireRole("admin", "super_admin", "manager", "supervisor", "operator");
    const data = await getOperationsAssignmentsData();
    return { success: true, data };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to retrieve assignments",
    };
  }
}

/**
 * On-demand history loader for a specific machine's assignment timeline.
 */
export async function getMachineAssignmentHistoryAction(machineId: string) {
  try {
    await requireRole("admin", "super_admin", "manager", "supervisor", "operator");
    const data = await getMachineAssignmentHistoryData(machineId);
    return { success: true, data };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to retrieve assignment history",
    };
  }
}

function isValidUuid(id?: string | null): boolean {
  if (!id) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function shiftToMinuteRangesLocal(startStr?: string | null, endStr?: string | null): Array<[number, number]> {
  if (!startStr || !endStr) return [];
  const s = parseTimeToMinutes(startStr);
  const e = parseTimeToMinutes(endStr);
  if (s === null || e === null || s === e) return [];
  if (s < e) {
    return [[s, e]];
  }
  return [[s, 1440], [0, e]];
}

function doRangesOverlapLocal(rangesA: Array<[number, number]>, rangesB: Array<[number, number]>): boolean {
  for (const [sA, eA] of rangesA) {
    for (const [sB, eB] of rangesB) {
      if (Math.max(sA, sB) < Math.min(eA, eB)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Loads an operator's active machinery assignments, designated supervisors, and profile data.
 * Used when the operator is fixed in the unified assignment modal.
 */
export async function getOperatorActiveAssignmentsAction(
  operatorId: string,
  targetDate?: string | null
): Promise<{
  success: boolean;
  error?: string;
  operator?: {
    id: string;
    full_name: string;
    phone: string | null;
    email: string | null;
    role: string;
  };
  supervisors?: Array<{
    id: string;
    full_name: string;
    phone: string | null;
    email: string | null;
  }>;
  assignments?: Array<{
    id: string;
    machineId: string;
    machineCode: string;
    machineName: string;
    model: string;
    serialNumber: string | null;
    clientId: string | null;
    clientName: string | null;
    clientShiftType?: "fixed" | "variable";
    shiftCode: string | null;
    shiftStartTime: string | null;
    shiftEndTime: string | null;
    notes?: string | null;
    clientShifts?: Array<{
      code: string;
      name?: string;
      start_time: string;
      end_time: string;
      raw_start_time?: string;
      raw_end_time?: string;
      crosses_midnight?: boolean;
      scheduled_minutes?: number;
    }>;
  }>;
}> {
  if (!isValidUuid(operatorId)) {
    return { success: false, error: "Invalid operator ID format." };
  }

  try {
    await requireRole("admin", "super_admin", "manager", "supervisor");
    const supabase = createSupabaseAdminClient();

    // 1. Fetch Operator Info, user_supervisors junction, and effective machine assignments in parallel
    const todayDate = resolveAssignmentDate(targetDate);
    let assQuery = supabase
      .from("operator_machine_assignments")
      .select(`
        id,
        machine_id,
        shift_code,
        shift_start_time,
        shift_end_time,
        is_active,
        valid_from,
        valid_to,
        machine:machines(
          id,
          machine_id,
          machine_name,
          model,
          serial_number,
          client_id,
          supervisor_ids,
          current_supervisor_id,
          client:clients(id, company_name, shift_type)
        )
      `)
      .eq("operator_id", operatorId)
      .lte("valid_from", todayDate)
      .or(`valid_to.is.null,valid_to.gte.${todayDate}`)
      .order("assigned_at", { ascending: false });

    if (todayDate >= getISTDateString()) {
      assQuery = assQuery.eq("is_active", true);
    }

    const [{ data: opUser, error: opErr }, { data: supsData }, { data: rawAssignments, error: assErr }] =
      await Promise.all([
        supabase
          .from("users")
          .select("id, full_name, phone, email, role, supervisor_id")
          .eq("id", operatorId)
          .maybeSingle(),
        supabase
          .from("user_supervisors")
          .select("supervisor:users!user_supervisors_supervisor_id_fkey(id, full_name, phone, email)")
          .eq("user_id", operatorId),
        assQuery,
      ]);

    if (opErr || !opUser) {
      return { success: false, error: opErr?.message || "Operator not found." };
    }

    if (assErr) {
      return { success: false, error: assErr.message };
    }

    // 2. Collect Supervisors from junction table + direct users.supervisor_id + machine supervisors in one query
    const supervisorMap = new Map<string, { id: string; full_name: string; phone: string | null; email: string | null }>();
    (supsData || []).forEach((item: any) => {
      const s = item.supervisor;
      if (s && s.id) {
        supervisorMap.set(s.id, {
          id: s.id,
          full_name: s.full_name || "Supervisor",
          phone: s.phone || null,
          email: s.email || null,
        });
      }
    });

    const allAssignmentMachines = [...(rawAssignments || []).map((r: any) => r.machine).filter(Boolean)];
    const missingSupIds = new Set<string>();
    if (opUser.supervisor_id && !supervisorMap.has(opUser.supervisor_id)) {
      missingSupIds.add(opUser.supervisor_id);
    }
    allAssignmentMachines.forEach((m: any) => {
      if (!m) return;
      if (m.current_supervisor_id && !supervisorMap.has(m.current_supervisor_id)) {
        missingSupIds.add(m.current_supervisor_id);
      }
      if (Array.isArray(m.supervisor_ids)) {
        m.supervisor_ids.forEach((sid: string) => {
          if (sid && !supervisorMap.has(sid)) missingSupIds.add(sid);
        });
      }
    });

    if (missingSupIds.size > 0) {
      const { data: mSups } = await supabase
        .from("users")
        .select("id, full_name, phone, email")
        .in("id", Array.from(missingSupIds));
      (mSups || []).forEach((s: any) => {
        if (s && s.id) {
          supervisorMap.set(s.id, {
            id: s.id,
            full_name: s.full_name || "Supervisor",
            phone: s.phone || null,
            email: s.email || null,
          });
        }
      });
    }

    // 4. Fetch Respected Rented Client Shifts for all assigned machines
    const clientIds = Array.from(
      new Set(allAssignmentMachines.map((m: any) => m?.client_id).filter(Boolean))
    );

    const clientShiftsByClient = new Map<string, any[]>();
    if (clientIds.length > 0) {
      const { data: csData } = await supabase
        .from("client_shift_codes")
        .select("id, client_id, code, name, start_time, end_time, crosses_midnight, scheduled_minutes, display_order")
        .in("client_id", clientIds)
        .eq("is_active", true)
        .order("display_order", { ascending: true });

      (csData || []).forEach((cs: any) => {
        const list = clientShiftsByClient.get(cs.client_id) || [];
        const s12 = formatTo12Hour(cs.start_time) || cs.start_time;
        const e12 = formatTo12Hour(cs.end_time) || cs.end_time;
        list.push({
          code: cs.code,
          name: cs.name || `Shift ${cs.code}`,
          start_time: s12,
          end_time: e12,
          raw_start_time: s12,
          raw_end_time: e12,
          crosses_midnight: Boolean(cs.crosses_midnight),
          scheduled_minutes: cs.scheduled_minutes || undefined,
        });
        clientShiftsByClient.set(cs.client_id, list);
      });
    }

    // 5. Build assignments with clientShifts attached and reconciled
    const combinedRawAssignments = rawAssignments || [];
    const assignments = combinedRawAssignments.map((row: any) => {
      const m = row.machine || {};
      const cl = m.client || {};
      const isVariableClient = cl?.shift_type === "variable";
      if (isVariableClient) {
        return {
          id: row.id,
          machineId: row.machine_id,
          machineCode: m.machine_id || "Machine",
          machineName: m.machine_name || m.model || "Equipment",
          model: m.model || "",
          serialNumber: m.serial_number || null,
          clientId: m.client_id || null,
          clientName: cl.company_name || null,
          clientShiftType: "variable" as const,
          shiftCode: null,
          shiftStartTime: null,
          shiftEndTime: null,
          notes: "Variable machinery assignment",
          clientShifts: undefined,
        };
      }

      const cShifts = m.client_id ? clientShiftsByClient.get(m.client_id) || [] : [];

      let assignedCode = row.shift_code || "S1";
      let matchedShift = cShifts.find(
        (cs: any) => cs.code.trim().toUpperCase() === (assignedCode || "").trim().toUpperCase()
      );

      if (!matchedShift && cShifts.length > 0) {
        const rowStart12 = formatTo12Hour(row.shift_start_time);
        matchedShift = cShifts.find((cs: any) => cs.start_time === rowStart12) || cShifts[0];
        if (matchedShift) {
          assignedCode = matchedShift.code;
        }
      }

      const startTime12 = matchedShift?.start_time || formatTo12Hour(row.shift_start_time) || null;
      const endTime12 = matchedShift?.end_time || formatTo12Hour(row.shift_end_time) || null;

      return {
        id: row.id,
        machineId: row.machine_id,
        machineCode: m.machine_id || "Machine",
        machineName: m.machine_name || m.model || "Equipment",
        model: m.model || "",
        serialNumber: m.serial_number || null,
        clientId: m.client_id || null,
        clientName: cl.company_name || null,
        clientShiftType: "fixed" as const,
        shiftCode: assignedCode,
        shiftStartTime: startTime12,
        shiftEndTime: endTime12,
        notes: null,
        clientShifts: cShifts.length > 0 ? cShifts : undefined,
      };
    });

    return {
      success: true,
      operator: {
        id: opUser.id,
        full_name: opUser.full_name || "Operator",
        phone: opUser.phone || null,
        email: opUser.email || null,
        role: opUser.role || "operator",
      },
      supervisors: Array.from(supervisorMap.values()),
      assignments,
    };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to load operator assignments",
    };
  }
}

/**
 * Synchronizes an operator's machine assignments.
 * Relieves removed machines, enforces shift non-overlap rules, and updates active assignments atomically.
 */
export async function updateOperatorMachineAssignmentsAction(
  operatorId: string,
  payload: {
    machineAssignments: Array<{
      machineId: string;
      shiftCode?: string | null;
      shiftStartTime?: string | null;
      shiftEndTime?: string | null;
      notes?: string | null;
    }>;
    /** Date-based assignment target (YYYY-MM-DD), today .. today+7 IST. Defaults to today. */
    assignmentDate?: string | null;
    unassignOtherClients?: boolean;
  }
): Promise<{
  success: boolean;
  error?: string;
  code?: string;
  assignment_date?: string;
  existingClientId?: string;
  existingClientName?: string;
  conflictingMachines?: any[];
  conflicts?: any[];
}> {
  if (!isValidUuid(operatorId)) {
    return { success: false, error: "Invalid operator ID format." };
  }

  try {
    const caller = await requireRole("admin", "super_admin", "manager", "supervisor");
    const supabase = createSupabaseAdminClient();

    // Date-based assignment target: today by default, [today, today+7] only
    const target = resolveAssignmentTarget(payload.assignmentDate);
    if (!target.ok) {
      return { success: false, code: target.code, error: target.error };
    }
    const targetDate = target.date;
    const isTodayAssignment = target.isToday;

    const assignments = Array.isArray(payload.machineAssignments) ? payload.machineAssignments : [];

    // 1. Validation: Maximum 3 shifts per operator platform-wide (24h)
    if (assignments.length > 3) {
      return { success: false, error: "An operator can be assigned to a maximum of 3 shifts (24h) only." };
    }

    // 2. Resolve client shift codes for each machine
    const machineIds = Array.from(new Set(assignments.map((a) => a.machineId)));
    const { data: mRows } = await supabase
      .from("machines")
      .select("id, machine_id, client_id, client:clients!machines_client_id_fkey(id, shift_type)")
      .in("id", machineIds);

    const clientIds = Array.from(new Set((mRows || []).map((m: any) => m.client_id).filter(Boolean)));
    let clientShifts: any[] = [];
    if (clientIds.length > 0) {
      const { data: cs } = await supabase
        .from("client_shift_codes")
        .select("client_id, code, start_time, end_time")
        .in("client_id", clientIds)
        .eq("is_active", true);
      clientShifts = cs || [];
    }
    const csMap = new Map<string, { start_time: string; end_time: string }>();
    clientShifts.forEach((c) => {
      csMap.set(`${c.client_id}:${c.code.trim().toUpperCase()}`, {
        start_time: c.start_time,
        end_time: c.end_time,
      });
    });
    const machineMap = new Map((mRows || []).map((m: any) => [m.id, m]));

    // Resolve authoritative start & end times for each assignment
    const resolvedAssignments = assignments.map((a) => {
      const machine = machineMap.get(a.machineId) as any;
      const isVariableClient = (machine?.client as any)?.shift_type === "variable";
      const shiftCode = isVariableClient ? null : a.shiftCode || "S1";
      const cs =
        machine?.client_id && !isVariableClient && shiftCode
          ? csMap.get(`${machine.client_id}:${shiftCode.trim().toUpperCase()}`)
          : null;
      const rawStart = a.shiftStartTime === "Flexible" ? null : a.shiftStartTime;
      const rawEnd = a.shiftEndTime === "Variable" ? null : a.shiftEndTime;
      const start = isVariableClient ? "08:00:00" : (cs?.start_time || (rawStart ? normalizeTimeTo24Hour(rawStart) : "08:00:00"));
      const end = isVariableClient ? "16:00:00" : (cs?.end_time || (rawEnd ? normalizeTimeTo24Hour(rawEnd) : "16:00:00"));
      return {
        ...a,
        shiftCode,
        isVariable: isVariableClient,
        machineCode: machine?.machine_id || "Machine",
        shiftStartTime: String(start).slice(0, 8),
        shiftEndTime: String(end).slice(0, 8),
      };
    });

    // 2b. Validation: Ensure no duplicate shifts on the same machine
    const seenMachineShifts = new Set<string>();
    for (const a of resolvedAssignments) {
      if (!isValidUuid(a.machineId)) {
        return { success: false, error: "One or more machine IDs are invalid." };
      }
      const shiftKey = a.isVariable ? `${a.machineId}:VAR` : `${a.machineId}:${a.shiftCode}`;
      if (seenMachineShifts.has(shiftKey)) {
        return {
          success: false,
          error: a.isVariable
            ? `Operator is already assigned to ${a.machineCode}.`
            : `Duplicate assignment: Shift ${a.shiftCode} is already assigned for this machine.`,
        };
      }
      seenMachineShifts.add(shiftKey);
    }

    // 3. Validation: Ensure shift windows between shifts assigned to THIS operator do NOT collide (Fixed clients only)
    for (let i = 0; i < resolvedAssignments.length; i++) {
      for (let j = i + 1; j < resolvedAssignments.length; j++) {
        const m1 = resolvedAssignments[i];
        const m2 = resolvedAssignments[j];
        if (m1.isVariable || m2.isVariable) continue;
        if (m1.shiftStartTime && m1.shiftEndTime && m2.shiftStartTime && m2.shiftEndTime) {
          const r1 = shiftToMinuteRangesLocal(m1.shiftStartTime, m1.shiftEndTime);
          const r2 = shiftToMinuteRangesLocal(m2.shiftStartTime, m2.shiftEndTime);
          if (doRangesOverlapLocal(r1, r2)) {
            const t1 = `${formatTo12Hour(m1.shiftStartTime)} – ${formatTo12Hour(m1.shiftEndTime)}`;
            const t2 = `${formatTo12Hour(m2.shiftStartTime)} – ${formatTo12Hour(m2.shiftEndTime)}`;
            return {
              success: false,
              error: `Shift timing overlap detected: ${m1.machineCode} (Shift ${m1.shiftCode}: ${t1}) collides with ${m2.machineCode} (Shift ${m2.shiftCode}: ${t2}). An operator cannot work overlapping shifts.`,
            };
          }
        }
      }
    }

    // 4. Query the operator's assignments that are effective on the selected date
    const todayDate = getISTDateString();
    let currentActiveQuery = supabase
      .from("operator_machine_assignments")
      .select("id, machine_id, shift_code, shift_start_time, shift_end_time, is_active, valid_from, valid_to")
      .eq("operator_id", operatorId)
      .lte("valid_from", targetDate)
      .or(`valid_to.is.null,valid_to.gte.${targetDate}`);

    if (targetDate >= todayDate) {
      currentActiveQuery = currentActiveQuery.eq("is_active", true);
    }

    const { data: currentActive, error: fetchErr } = await currentActiveQuery;

    if (fetchErr) {
      return { success: false, error: fetchErr.message };
    }

    const currentActiveList = currentActive || [];
    const targetKeys = new Set(
      resolvedAssignments.map((a) => (a.isVariable ? `${a.machineId}:VAR` : `${a.machineId}:${a.shiftCode || "S1"}`))
    );
    const variableMachineIds = new Set(resolvedAssignments.filter((a) => a.isVariable).map((a) => a.machineId));
    const targetMachineIds = new Set(resolvedAssignments.map((a) => a.machineId));

    // 5. Relieve any assignments that were removed on the target date.
    // Date-aware relief truncates the covered range and re-opens the continuation the day
    // after the target date, so back-dating never wipes today's or tomorrow's coverage.
    const assignmentsToRelieve = currentActiveList.filter((a) => {
      const key = variableMachineIds.has(a.machine_id)
        ? `${a.machine_id}:VAR`
        : `${a.machine_id}:${a.shift_code || "S1"}`;
      return !targetKeys.has(key);
    });
    for (const relieved of assignmentsToRelieve) {
      targetMachineIds.add(relieved.machine_id);
      await supabase.rpc("end_assignment_on_date_atomic", {
        p_assignment_id: relieved.id,
        p_effective_date: targetDate,
        p_caller_id: caller.id,
        p_end_reason: "reassigned",
        p_reopen_continuation: true,
      });

      // Check if operator still has any other assignment effective on the target date
      const { data: remainingOnMachine } = await supabase
        .from("operator_machine_assignments")
        .select("id")
        .eq("operator_id", operatorId)
        .eq("machine_id", relieved.machine_id)
        .lte("valid_from", targetDate)
        .or(`valid_to.is.null,valid_to.gte.${targetDate}`);

      if ((!remainingOnMachine || remainingOnMachine.length === 0) && isTodayAssignment) {
        // Remove operator from that machine's current operator mirror (today-effective only)
        const { data: targetM } = await supabase
          .from("machines")
          .select("id, operator_ids")
          .eq("id", relieved.machine_id)
          .maybeSingle();

        if (targetM && Array.isArray(targetM.operator_ids)) {
          const nextOps = targetM.operator_ids.filter((id: string) => id !== operatorId);
          await supabase
            .from("machines")
            .update({
              operator_ids: nextOps,
              current_operator_id: nextOps[0] || null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", relieved.machine_id);
        }
      }
    }

    // 6. Apply / update the assignments for the selected date
    for (const item of resolvedAssignments) {
      const start24 = item.shiftStartTime ? normalizeTimeTo24Hour(item.shiftStartTime) : "06:00:00";
      const end24 = item.shiftEndTime ? normalizeTimeTo24Hour(item.shiftEndTime) : "14:00:00";

      const { data: rpcRes, error: rpcErr } = await supabase.rpc("assign_operator_machine_on_date_atomic", {
        p_machine_id: item.machineId,
        p_operator_id: operatorId,
        p_shift_start: start24,
        p_shift_end: end24,
        p_shift_start_time: start24,
        p_shift_end_time: end24,
        p_assigned_by: caller.id,
        p_notes: item.notes || null,
        p_shift_code: item.shiftCode || null,
        p_assignment_date: targetDate,
        p_unassign_other_clients: Boolean(payload.unassignOtherClients),
      });

      if (rpcErr) {
        const isClientConflict =
          rpcErr.code === "P0003" || rpcErr.message?.includes("OPERATOR_OTHER_CLIENT_ASSIGNED");
        return {
          success: false,
          code: isClientConflict ? "OPERATOR_OTHER_CLIENT_ASSIGNED" : rpcErr.code,
          error: rpcErr.message || "Failed to assign machine to operator.",
        };
      }

      if (rpcRes && !(rpcRes as any).success) {
        return {
          success: false,
          code: (rpcRes as any).code,
          error: (rpcRes as any).error || "Failed to assign machine.",
          existingClientId: (rpcRes as any).existing_client_id || undefined,
          existingClientName: (rpcRes as any).existing_client_name || undefined,
          conflictingMachines: (rpcRes as any).conflicting_machines || undefined,
          conflicts: (rpcRes as any).conflicts || undefined,
        };
      }

      // Add operator to that machine's current operator mirror (today-effective only)
      if (isTodayAssignment) {
        const { data: targetM } = await supabase
          .from("machines")
          .select("id, operator_ids")
          .eq("id", item.machineId)
          .maybeSingle();

        if (targetM) {
          const currOps = Array.isArray(targetM.operator_ids) ? targetM.operator_ids : [];
          if (!currOps.includes(operatorId)) {
            const nextOps = [...currOps, operatorId].slice(0, 3);
            await supabase
              .from("machines")
              .update({
                operator_ids: nextOps,
                current_operator_id: nextOps[0] || operatorId,
                updated_at: new Date().toISOString(),
              })
              .eq("id", item.machineId);
          }
        }
      }
    }

    // 6. Evict & revalidate cache tags monorepo-wide
    revalidateTag(TAGS.operationsAssignments, { expire: 0 });
    revalidateTag(TAGS.operations, { expire: 0 });
    revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
    revalidateTag(TAGS.machines, { expire: 0 });
    revalidateTag(TAGS.machinesList, { expire: 0 });
    revalidateTag(TAGS.clients, { expire: 0 });
    revalidateTag(TAGS.clientsList, { expire: 0 });
    revalidateTag(TAGS.dashboardKpis, { expire: 0 });
    revalidateTag(TAGS.users, { expire: 0 });
    revalidateTag(TAGS.operatorAssignment(operatorId), { expire: 0 });
    revalidateTag(TAGS.userDashboard(operatorId), { expire: 0 });
    for (const mId of targetMachineIds) {
      revalidateTag(TAGS.machineDetail(mId), { expire: 0 });
      revalidateTag(TAGS.machineAssignment(mId), { expire: 0 });
    }

    return { success: true, assignment_date: targetDate };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to update operator assignments",
    };
  }
}

/**
 * Fetches all active fleet machinery for equipment assignment dropdowns.
 */
export async function getAssignableMachinesAction(): Promise<{
  success: boolean;
  machines: Array<{
    id: string;
    machine_id: string;
    model: string;
    serial_number: string | null;
    status: string;
    health_status: string;
    client_id: string | null;
    site_id: string | null;
    current_supervisor_id: string | null;
    client_name: string | null;
    client_shift_type?: "fixed" | "variable";
    client?: { id: string; company_name: string; shift_type?: "fixed" | "variable" | null } | null;
    operator_ids: string[];
    supervisor_ids: string[];
  }>;
  error?: string;
}> {
  try {
    const caller = await requireRole("admin", "super_admin", "manager", "supervisor");
    const supabase = createSupabaseAdminClient();

    let query = supabase
      .from("machines")
      .select(`
        id,
        machine_id,
        model,
        serial_number,
        status,
        health_status,
        client_id,
        site_id,
        current_supervisor_id,
        operator_ids,
        supervisor_ids,
        client:clients(id, company_name, shift_type)
      `)
      .not("status", "in", '("decommissioned","scrapped")')
      .order("machine_id", { ascending: true });

    if (caller.role === "supervisor") {
      const { data: clientSupervisors } = await supabase
        .from("client_supervisors")
        .select("client_id")
        .eq("supervisor_id", caller.id);

      const supervisedClientIds = (clientSupervisors || []).map((cs) => cs.client_id).filter(Boolean);

      if (supervisedClientIds.length > 0) {
        query = query.or(
          `client_id.in.(${supervisedClientIds.join(",")}),supervisor_ids.cs.{${caller.id}},current_supervisor_id.eq.${caller.id}`
        );
      } else {
        query = query.or(
          `supervisor_ids.cs.{${caller.id}},current_supervisor_id.eq.${caller.id}`
        );
      }
    }

    const { data, error } = await query;

    if (error) {
      return { success: false, machines: [], error: error.message };
    }

    const machines = (data || []).map((m: any) => ({
      id: m.id,
      machine_id: m.machine_id,
      model: m.model || "",
      serial_number: m.serial_number || null,
      status: m.status || "available",
      health_status: m.health_status || "active",
      client_id: m.client_id || null,
      site_id: m.site_id || null,
      current_supervisor_id: m.current_supervisor_id || null,
      client_name: m.client?.company_name || null,
      client_shift_type: m.client?.shift_type === "variable" ? ("variable" as const) : ("fixed" as const),
      client: m.client || null,
      operator_ids: Array.isArray(m.operator_ids) ? m.operator_ids : [],
      supervisor_ids: Array.isArray(m.supervisor_ids) ? m.supervisor_ids : [],
    }));

    return { success: true, machines };
  } catch (err: unknown) {
    if (err instanceof Error && (err.message.includes("NEXT_REDIRECT") || err.name === "NEXT_REDIRECT")) {
      throw err;
    }
    return {
      success: false,
      machines: [],
      error: err instanceof Error ? err.message : "Failed to load machines",
    };
  }
}

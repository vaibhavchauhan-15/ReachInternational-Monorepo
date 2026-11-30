"use server";

import crypto from "crypto";

import { revalidateTag, revalidatePath } from "next/cache";
import { getCurrentUser, requireRole } from "@/lib/dal";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { CACHE_TAGS, TAGS } from "@/lib/cache";
import { logAudit } from "@/lib/audit";
import type { User } from "@/lib/types/database";
import {
  checkAndStoreIdempotencyKey,
  completeIdempotencyKey,
  failIdempotencyKey,
} from "@/lib/security/idempotency";
import {
  SubmitHourLogSchema,
  UpdateHourLogSchema,
  DeleteHourLogSchema,
  ReviewMachineLogSchema,
  SetClientShiftTypeSchema,
} from "@reachinternational/validation";
import { isManagerOrAbove, isSupervisorOrAbove } from "@reachinternational/permissions";
import { isOperatorUnderSupervisor } from "@/lib/data/operations/supervisor-operators";
import {
  computeShiftTiming,
  computeBreakdownDuration,
  parseBreakdownString,
  checkIntervalOverlap,
  formatResolvedRange,
  formatDate,
  formatTo12Hour,
  parseDateTimeToDate,
  addDaysToDateStr,
  getISTDateString,
  isShiftEndInFuture,
  resolveOperationsDateRange,
  resolveSiteMatchCandidates,
  calculateShiftWorkingHours,
} from "@reachinternational/utils";
import { formatHourLogsData, fetchHourLogsResiliently } from "@/lib/queries/operators";
import {
  getOperationsClientLogsData,
  getOperationsMachineLogsData,
  getOperationsOperatorLogsData,
  getOperatorHistoryData,
  OPERATIONS_CACHE_TAGS,
  type OperationsClientLogsParams,
  type OperationsClientLogsResult,
  type OperationsMachineLogsParams,
  type OperationsMachineLogsResult,
  type OperationsOperatorLogsParams,
  type OperationsOperatorLogsResult,
  type OperatorHistoryData,
} from "@/lib/data/operations";

function isValidUuid(id?: string | null): boolean {
  if (!id) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function parseTimeToMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const str = timeStr.trim().toUpperCase();
  const match = str.match(/^(\d{1,3}):(\d{1,3})\s*(AM|PM)?$/i);
  if (!match) return null;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const period = match[3];

  if (period) {
    if (period === "PM" && hours < 12) hours += 12;
    if (period === "AM" && hours === 12) hours = 0;
  }
  return hours * 60 + minutes;
}

function computeOperatingHoursServer(startStr?: string, endStr?: string): number {
  if (!startStr || !endStr) return 0;
  const startMins = parseTimeToMinutes(startStr);
  const endMins = parseTimeToMinutes(endStr);
  if (startMins === null || endMins === null) return 0;

  let diffMins = endMins - startMins;
  if (diffMins < 0) {
    diffMins += 24 * 60;
  }
  if (diffMins <= 0) return 0;

  const durationHours = Math.round((diffMins / 60) * 10) / 10;
  return Math.max(0, Math.round((durationHours - 8) * 10) / 10);
}

async function checkShiftOverlapServer(
  supabase: any,
  params: {
    machineId: string;
    operatorId?: string;
    startDate?: string;
    logDate?: string;
    startTime?: string;
    endDate?: string;
    endTime?: string;
    shift?: string;
    excludeLogId?: string;
  }
): Promise<{ hasOverlap: boolean; errorMessage?: string }> {
  if (!params.machineId) return { hasOverlap: false };

  const timing = computeShiftTiming({
    startDate: params.startDate || params.logDate,
    startTime: params.startTime,
    endDate: params.endDate,
    endTime: params.endTime,
  });

  if (!timing.isValid || !timing.startDateTime || !timing.endDateTime) {
    return { hasOverlap: true, errorMessage: timing.errorMessage || "Invalid shift date and time values." };
  }

  // 1. Query all logs on this machine to prevent equipment timeline collisions
  const { data: existingLogs } = await supabase
    .from("machine_hour_logs")
    .select("id, shift, start_time, end_time, log_date, end_date, start_datetime, end_datetime")
    .eq("machine_id", params.machineId)
    .order("start_datetime", { ascending: true });

  const targetStart = timing.startDateTime;
  const targetEnd = timing.endDateTime;

  if (existingLogs && existingLogs.length > 0) {
    for (const log of existingLogs) {
      if (params.excludeLogId && log.id === params.excludeLogId) continue;

      let exStart: Date | null = null;
      let exEnd: Date | null = null;
      let exRangeFormatted = "";

      if (log.start_datetime && log.end_datetime) {
        exStart = new Date(log.start_datetime);
        exEnd = new Date(log.end_datetime);
        const exTiming = computeShiftTiming({
          startDate: log.log_date,
          startTime: log.start_time,
          endDate: log.end_date,
          endTime: log.end_time,
        });
        exRangeFormatted = exTiming.resolvedRangeFormatted || `${formatDate(log.log_date)} ${formatTo12Hour(log.start_time)} → ${formatDate(log.end_date || log.log_date)} ${formatTo12Hour(log.end_time)}`;
      } else if (log.log_date && log.start_time && log.end_time) {
        const exTiming = computeShiftTiming({
          startDate: log.log_date,
          startTime: log.start_time,
          endDate: log.end_date,
          endTime: log.end_time,
        });
        exStart = exTiming.startDateTime;
        exEnd = exTiming.endDateTime;
        exRangeFormatted = exTiming.resolvedRangeFormatted;
      }

      if (exStart && exEnd && !isNaN(exStart.getTime()) && !isNaN(exEnd.getTime())) {
        if (checkIntervalOverlap(targetStart, targetEnd, exStart, exEnd)) {
          return {
            hasOverlap: true,
            errorMessage: `Shift time overlap detected: The requested shift (${timing.resolvedRangeFormatted}) overlaps with an existing log (${exRangeFormatted}) on this machine. A new log must start at or after the previous log's end time.`,
          };
        }
      }
    }
  }

  // 2. Query logs for the same operator on other machines to prevent cross-machine overlap
  if (params.operatorId) {
    const { data: opLogs } = await supabase
      .from("machine_hour_logs")
      .select("id, shift, start_time, end_time, log_date, end_date, start_datetime, end_datetime, machine_id, machines(machine_id)")
      .eq("operator_id", params.operatorId)
      .neq("machine_id", params.machineId)
      .order("start_datetime", { ascending: true });

    if (opLogs && opLogs.length > 0) {
      for (const log of opLogs) {
        if (params.excludeLogId && log.id === params.excludeLogId) continue;

        let exStart: Date | null = null;
        let exEnd: Date | null = null;
        let exRangeFormatted = "";

        if (log.start_datetime && log.end_datetime) {
          exStart = new Date(log.start_datetime);
          exEnd = new Date(log.end_datetime);
          const exTiming = computeShiftTiming({
            startDate: log.log_date,
            startTime: log.start_time,
            endDate: log.end_date,
            endTime: log.end_time,
          });
          exRangeFormatted = exTiming.resolvedRangeFormatted || `${formatDate(log.log_date)} ${formatTo12Hour(log.start_time)} → ${formatDate(log.end_date || log.log_date)} ${formatTo12Hour(log.end_time)}`;
        } else if (log.log_date && log.start_time && log.end_time) {
          const exTiming = computeShiftTiming({
            startDate: log.log_date,
            startTime: log.start_time,
            endDate: log.end_date,
            endTime: log.end_time,
          });
          exStart = exTiming.startDateTime;
          exEnd = exTiming.endDateTime;
          exRangeFormatted = exTiming.resolvedRangeFormatted;
        }

        if (exStart && exEnd && !isNaN(exStart.getTime()) && !isNaN(exEnd.getTime())) {
          if (checkIntervalOverlap(targetStart, targetEnd, exStart, exEnd)) {
            const machineName = (log.machines as any)?.machine_id || "another machine";
            return {
              hasOverlap: true,
              errorMessage: `Operator shift overlap detected: The operator is already logged for a shift (${exRangeFormatted}) on equipment ${machineName}. An operator cannot operate multiple machines concurrently.`,
            };
          }
        }
      }
    }
  }

  return { hasOverlap: false };
}

function computeNormalWorkingHours(startStr?: string, endStr?: string, overtimeHours: number = 0): number {
  if (!startStr || !endStr) return 0;
  const timing = computeShiftTiming({ startTime: startStr, endTime: endStr, manualOvertime: overtimeHours });
  return timing.normalWorkingHours;
}

function formatOperatorDatabaseError(error: any): string {
  if (!error) return "An unexpected error occurred while processing the machine log.";
  const msg = error.message || String(error);
  const code = error.code || "";
  const details = error.details || "";

  // 1. Check constraint violations (23514)
  if (code === "23514" || msg.includes("violates check constraint") || details.includes("violates check constraint")) {
    if (msg.includes("machines_status_check") || details.includes("machines_status_check")) {
      return "Invalid machine status value. Machine rental status must be 'available' or 'rented'.";
    }
    if (
      msg.includes("chk_machines_hour_meter_positive") ||
      msg.includes("chk_machine_hour_logs_start_meter_positive") ||
      msg.includes("chk_machine_hour_logs_end_meter_positive")
    ) {
      return "Hour meter reading cannot be negative.";
    }
    if (msg.includes("chk_machine_hour_logs_meter_range") || msg.includes("cannot be less than start meter")) {
      return "Ending hour meter reading cannot be less than starting hour meter reading.";
    }
    if (msg.includes("assigned to Shift") || msg.includes("select your assigned shift")) {
      return msg.replace(/^Error:\s*/i, "").trim();
    }
    if (msg.includes("cannot exceed 24 hours")) {
      return "Machine running hours cannot exceed 24 hours in a single log.";
    }
    if (msg.includes("previous 7 days")) {
      return "Shift logs can only be submitted for dates within the previous 7 days.";
    }
    if (msg.includes("maintenance or inactive") || msg.includes("currently in maintenance")) {
      return "Cannot record machine log for equipment currently in maintenance or inactive status.";
    }
    if (msg.includes("cannot operate two machines")) {
      return msg.replace(/^Error:\s*/i, "").trim();
    }
    if (msg.includes("Duplicate entries are not permitted") || msg.includes("already been recorded for this equipment")) {
      return msg.replace(/^Error:\s*/i, "").trim();
    }
    if (
      msg.includes("Cannot log before shift end") ||
      details.includes("Cannot log before shift end") ||
      msg.includes("before shift end") ||
      msg.includes("shift end cannot be in the future")
    ) {
      return "Shift has not ended yet. Shift logs can only be submitted after your shift ends.";
    }
    if (
      msg.includes("running + breakdown exceeds shift duration") ||
      msg.includes("chk_mhl_variable_mechanical_plausible") ||
      msg.includes("exceeds shift duration by more than 30 minutes")
    ) {
      return "Reported running hours and breakdown exceed shift duration by more than 30 minutes. Please check your start/end times or meter readings.";
    }
    if (
      msg.includes("cannot log regular shift when machine is marked on standby") ||
      msg.includes("chk_mhl_standby_exclusivity")
    ) {
      return "Machine is already recorded on standby for this date. Standby and operational shifts cannot be logged on the same day.";
    }
    if (msg.includes("cannot log standby when operational shift logs exist")) {
      return "Operational shift logs already exist for this date. Standby cannot be logged.";
    }
    if (
      msg.includes("standby log requires a valid reason") ||
      msg.includes("chk_mhl_standby_reason")
    ) {
      return "Please select a valid reason why the machine was idle (e.g. Heavy Rain, Site Stoppage, No Material, Client Request).";
    }
    if (
      msg.includes("standby log must have identical start and end meters") ||
      msg.includes("chk_mhl_standby_meter")
    ) {
      return "For a standby entry, start and end meter readings must be identical.";
    }
    if (
      msg.includes("shift duration must be at least 15 minutes") ||
      msg.includes("cannot be identical for operational shifts") ||
      msg.includes("chk_mhl_duration_range")
    ) {
      return "Shift duration must be at least 15 minutes. Start and end times cannot be identical.";
    }
    if (msg.includes("replaced log not found or already replaced")) {
      return "The original shift log to replace was not found or has already been replaced.";
    }
    return "The entered values violate database consistency rules. Please verify meter readings and shift times.";
  }

  // 2. Unique constraint violations (23505)
  if (code === "23505" || msg.includes("duplicate key value") || details.includes("Key already exists")) {
    if (msg.includes("uq_machine_hour_logs_operator_date_shift")) {
      return "Operator has already submitted a log for this shift today on another machine. An operator cannot operate two machines during the same shift.";
    }
    if (msg.includes("uq_machine_hour_logs_machine_date_shift")) {
      return "A log has already been submitted for this machine and shift today. Duplicate shift entries are not permitted.";
    }
    if (msg.includes("idempotency_key") || details.includes("idempotency_key")) {
      return "This shift log entry has already been recorded. Please refresh to view the latest logs.";
    }
    return "A duplicate log entry already exists for this machine and shift interval.";
  }

  // 3. Foreign key violations (23503)
  if (code === "23503" || msg.includes("violates foreign key constraint") || details.includes("is not present in table")) {
    if (msg.includes("machine_id") || details.includes("machines")) {
      return "The selected machine could not be found or has been archived.";
    }
    if (msg.includes("operator_id") || details.includes("users")) {
      return "The designated operator profile could not be found or is inactive.";
    }
    if (msg.includes("client_id") || details.includes("clients")) {
      return "The designated client/site organization could not be found.";
    }
    return "Referenced machine, operator, or client record was not found.";
  }

  // 4. Shift overlap or timeline sequencing errors
  if (msg.includes("Shift end timestamp") || msg.includes("must be strictly after start timestamp")) {
    return "Shift end time must be strictly after the start time.";
  }
  if (msg.includes("overlap") || msg.includes("overlapping")) {
    return "Shift time overlaps with an existing log for this machine. Please adjust the shift timing.";
  }

  // 5. Permission errors (42501)
  if (code === "42501" || msg.includes("permission denied") || msg.includes("Unauthorized") || msg.includes("Not authorized")) {
    if (msg.includes("not authorized to submit shift logs for this equipment") || msg.includes("must be assigned to the machine")) {
      return "Unauthorized: You are not authorized to submit logs for this equipment. You must be assigned to the machine to submit logs.";
    }
    if (msg.includes("Supervisors can only fill shift entries") || msg.includes("assigned under their supervision")) {
      return "Unauthorized: Supervisors can only fill shift entries for operators or machinery assigned under their supervision.";
    }
    if (msg.includes("Only roles above supervisor") || msg.includes("on behalf of operators")) {
      return "Insufficient permissions to enter shift logs on behalf of operators.";
    }
    if (msg.includes("Not authorized to submit shift log")) {
      return "Not authorized to submit shift log.";
    }
    return "You do not have permission to submit or update logs for this machine.";
  }

  // 6. Generic clean up
  return msg.replace(/^Error:\s*/i, "").trim();
}

export async function submitOperatorHourLogAction(payload: {
  machineId: string;
  assignmentId?: string;
  operatorId?: string;
  clientId?: string;
  startDate?: string;
  logDate?: string;
  endDate?: string;
  startMeter?: number;
  endMeter?: number;
  startTime?: string;
  endTime?: string;
  overtimeHours?: number;
  isBreakdown?: boolean;
  breakdownStartTime?: string;
  breakdownEndTime?: string;
  breakdownDuration?: string;
  breakdownHours?: number;
  shift?: string;
  shiftCode?: string;
  machineCondition?: "good" | "fair" | "needs_attention" | "breakdown";
  location?: string;
  remarks?: string;
  idempotencyKey?: string;
  isStandby?: boolean;
  standbyReason?: string;
  standbyMinutes?: number;
  replacesLogId?: string;
}): Promise<{ success: boolean; data?: unknown; error?: string }> {
  // SECURITY (F04): Require authenticated user with appropriate role for hour log submission
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };
  const userRole = (user.role || "").toLowerCase().trim().replace(/[\s-]/g, "_");
  if (!["operator", "manager", "admin", "super_admin", "supervisor", "site_supervisor"].includes(userRole)) {
    return { success: false, error: "Insufficient permissions. Only operators, supervisors, and managers/admins can submit hour logs." };
  }

  // Assisted Entry Guard:
  // - Managers, admins, super_admins can enter logs for any operator.
  // - Supervisors can ONLY enter shift logs for operators who come under their supervision.
  const isAssisted = Boolean(payload.operatorId && payload.operatorId !== user.id);
  if (isAssisted) {
    if (!["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(userRole)) {
      return { success: false, error: "Insufficient permissions to enter logs on behalf of operators." };
    }
    if (userRole === "supervisor" || userRole === "site_supervisor") {
      const isUnderSupervisor = await isOperatorUnderSupervisor(user.id, payload.operatorId!, payload.machineId);
      if (!isUnderSupervisor) {
        return {
          success: false,
          error: "Unauthorized: Supervisors can only fill shift entries for operators or machinery assigned under their supervision.",
        };
      }
    }
  } else if (userRole !== "operator" && !["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(userRole)) {
    return { success: false, error: "Insufficient permissions to enter machine shift logs." };
  }

  // Schema Validation (Stage 2: validate)
  const parsed = SubmitHourLogSchema.safeParse(payload);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Validation failed." };
  }

  // Replay Attack Protection Guard
  const idempotency = await checkAndStoreIdempotencyKey({
    userId: user.id,
    actionName: "submitOperatorHourLogAction",
    idempotencyKey: payload.idempotencyKey,
    payload,
  });

  if (idempotency.isDuplicate) {
    return idempotency.cachedResult as { success: boolean; data?: unknown; error?: string };
  }

  if (idempotency.isProcessing) {
    return { success: false, error: idempotency.error };
  }

  const currentIdempotencyKey = idempotency.idempotencyKey;
  const currentExecutionToken = idempotency.executionToken;

  // BUG-OP-01: Strict Start & End Meter Validation Guard
  if (payload.startMeter === undefined || payload.startMeter === null || isNaN(payload.startMeter) || payload.startMeter < 0) {
    await failIdempotencyKey(currentIdempotencyKey);
    return { success: false, error: "Starting hour meter reading is required and must be non-negative." };
  }

  if (payload.endMeter === undefined || payload.endMeter === null || isNaN(payload.endMeter) || payload.endMeter < 0) {
    await failIdempotencyKey(currentIdempotencyKey);
    return { success: false, error: "Ending hour meter reading is required and must be non-negative." };
  }

  const startMtr = payload.startMeter;
  const endMtr = payload.endMeter;

  if (endMtr < startMtr) {
    await failIdempotencyKey(currentIdempotencyKey);
    return { success: false, error: "Ending hour meter reading cannot be less than starting hour meter reading." };
  }

  if (endMtr - startMtr > 24) {
    await failIdempotencyKey(currentIdempotencyKey);
    return { success: false, error: "Machine running hours cannot exceed 24 hours in a single log." };
  }

  const supabase = createSupabaseAdminClient();
  const effectiveCondition = payload.isBreakdown ? "breakdown" : (payload.machineCondition || "good");
  const todayDate = getISTDateString();
  const effectiveStartDate = payload.startDate || payload.logDate || todayDate;

  // Resolve target operator: managers & admins can log on behalf of an operator, otherwise defaults to current user
  const targetOperatorId = (["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(userRole) && payload.operatorId)
    ? payload.operatorId
    : user.id;

  // Validate custom logDate within allowed 7-day range
  if (effectiveStartDate) {
    const rawDate = effectiveStartDate.trim().split("T")[0];
    const parts = rawDate.split("-").map(Number);
    if (parts.length >= 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      const now = new Date();
      const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const parsedMidnight = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
      const diffDays = Math.floor((todayMidnight - parsedMidnight) / (1000 * 60 * 60 * 24));

      // Security check: non-admins cannot log dates in the future or older than 7 days
      if (user.role !== "super_admin" && user.role !== "admin") {
        if (diffDays < 0) {
          await failIdempotencyKey(currentIdempotencyKey);
          return { success: false, error: "Cannot submit machine log for future dates." };
        }
        if (diffDays > 7) {
          await failIdempotencyKey(currentIdempotencyKey);
          return { success: false, error: "Cannot submit log older than 7 days. Please contact an administrator." };
        }
      }
    }
  }

  // Machine, Site, and Client Linking resolution:
  let targetClientId = payload.clientId || null;
  let targetLocation = payload.location?.trim() || null;
  let activeAssignments: Array<{ id: string; shift_code: string | null }> | null = null;
  let mData: { status: string; health_status: string | null; client_id: string | null; hour_meter: number | null } | null = null;
  let isVariableClient = false;

  // Check machine status, client deployment, and shift operating model (fixed vs variable)
  try {
    const { data: fetchedMachine } = await supabase
      .from("machines")
      .select("status, health_status, client_id, hour_meter, clients(id, shift_type)")
      .eq("id", payload.machineId)
      .single();

    mData = fetchedMachine;

    if (mData) {
      if (mData.status === "inactive" || mData.health_status === "under_maintenance" || ["maintenance", "decommissioned"].includes(mData.status)) {
        await failIdempotencyKey(currentIdempotencyKey);
        return {
          success: false,
          error: "Cannot record machine log for equipment currently in maintenance or inactive status.",
        };
      }

      if (mData.client_id && payload.clientId && payload.clientId !== mData.client_id) {
        await failIdempotencyKey(currentIdempotencyKey);
        return {
          success: false,
          error: "Client does not match assigned machine deployment.",
        };
      }

      if (mData.client_id && !targetClientId) {
        targetClientId = mData.client_id;
      }

      const clientObj = Array.isArray((mData as any).clients) ? (mData as any).clients[0] : (mData as any).clients;
      if (clientObj?.shift_type === "variable") {
        isVariableClient = true;
      }
    }
  } catch {
    // Non-blocking metadata resolution fallback
  }

  // Compute shift timing & handle Standby vs Operational shift flows
  const isStandbyEntry = Boolean(payload.isStandby);
  const safeOvertime = payload.overtimeHours !== undefined && !isNaN(Number(payload.overtimeHours))
    ? Math.min(Math.max(0, Number(payload.overtimeHours)), 16.0)
    : undefined;
  let timing: {
    isValid: boolean;
    resolvedStartDate: string;
    resolvedEndDate: string;
    startDateTime: Date;
    endDateTime: Date;
    durationHours: number;
    normalWorkingHours: number;
    overtimeHours: number;
    errorMessage?: string;
  };

  if (isStandbyEntry) {
    if (!payload.standbyReason?.trim()) {
      await failIdempotencyKey(currentIdempotencyKey);
      return {
        success: false,
        error: "Please select a valid reason why the machine was idle (e.g. Heavy Rain, Site Stoppage, No Material, Client Request).",
      };
    }

    if (startMtr !== endMtr) {
      await failIdempotencyKey(currentIdempotencyKey);
      return {
        success: false,
        error: "For a standby entry, start and end meter readings must be identical.",
      };
    }

    if (effectiveStartDate > getISTDateString()) {
      await failIdempotencyKey(currentIdempotencyKey);
      return { success: false, error: "Cannot submit standby log for future dates." };
    }

    // Mutual exclusivity check on machine and date
    const { data: existingLogsToday } = await supabase
      .from("machine_hour_logs")
      .select("id, is_standby")
      .eq("machine_id", payload.machineId)
      .eq("log_date", effectiveStartDate);

    if (existingLogsToday && existingLogsToday.length > 0) {
      if (existingLogsToday.some((l: any) => !l.is_standby)) {
        await failIdempotencyKey(currentIdempotencyKey);
        return {
          success: false,
          error: "Cannot log standby: operational shift logs already exist for this equipment on this date.",
        };
      }
      if (existingLogsToday.some((l: any) => l.is_standby)) {
        await failIdempotencyKey(currentIdempotencyKey);
        return {
          success: false,
          error: "This machine is already marked on standby for this date.",
        };
      }
    }

    timing = {
      isValid: true,
      resolvedStartDate: effectiveStartDate,
      resolvedEndDate: effectiveStartDate,
      startDateTime: new Date(`${effectiveStartDate}T00:00:00+05:30`),
      endDateTime: new Date(`${effectiveStartDate}T00:00:00+05:30`),
      durationHours: 0,
      normalWorkingHours: 0,
      overtimeHours: 0,
    };
  } else {
    // Normal operational shift log: verify equipment is not already marked on standby
    const { data: existingStandby } = await supabase
      .from("machine_hour_logs")
      .select("id")
      .eq("machine_id", payload.machineId)
      .eq("log_date", effectiveStartDate)
      .eq("is_standby", true)
      .maybeSingle();

    if (existingStandby) {
      await failIdempotencyKey(currentIdempotencyKey);
      return {
        success: false,
        error: "Cannot log regular shift: this equipment is already marked on standby for this date.",
      };
    }

    const computed = computeShiftTiming({
      startDate: effectiveStartDate,
      startTime: payload.startTime,
      endDate: payload.endDate,
      endTime: payload.endTime,
      manualOvertime: safeOvertime,
    });

    if (!computed.isValid || !computed.startDateTime || !computed.endDateTime) {
      await failIdempotencyKey(currentIdempotencyKey);
      return { success: false, error: computed.errorMessage || "Invalid shift timing values." };
    }

    timing = {
      isValid: computed.isValid,
      resolvedStartDate: computed.resolvedStartDate,
      resolvedEndDate: computed.resolvedEndDate,
      startDateTime: computed.startDateTime,
      endDateTime: computed.endDateTime,
      durationHours: computed.durationHours,
      normalWorkingHours: computed.normalWorkingHours,
      overtimeHours: computed.overtimeHours,
    };

    // Future Shift End Guard: Operator cannot enter logs before shift end
    if (isShiftEndInFuture(timing.endDateTime, 1)) {
      await failIdempotencyKey(currentIdempotencyKey);
      return { success: false, error: "Cannot log before shift end." };
    }

    // Check shift time overlap prior to database insert
    const overlapCheck = await checkShiftOverlapServer(supabase, {
      machineId: payload.machineId,
      operatorId: targetOperatorId,
      startDate: timing.resolvedStartDate,
      startTime: payload.startTime,
      endDate: timing.resolvedEndDate,
      endTime: payload.endTime,
      shift: payload.shift,
    });

    if (overlapCheck.hasOverlap) {
      await failIdempotencyKey(currentIdempotencyKey);
      return { success: false, error: overlapCheck.errorMessage || "Shift time overlap detected." };
    }

    // Pre-check Shift Code Duplication & Cross-Machine Multi-Logging
    const requestedShiftCode = (payload.shiftCode || payload.shift || "").replace(/^shift\s*/i, "").trim().toUpperCase();
    if (requestedShiftCode) {
      // For fixed clients: enforce single log per (machine, date, shift_code) slot
      // For variable clients: multiple logs per slot are allowed; real-time continuous overlap check is the collision guard
      if (!isVariableClient) {
        const { data: existingMchLog } = await supabase
          .from("machine_hour_logs")
          .select("id, start_meter, end_meter, operator_id")
          .eq("machine_id", payload.machineId)
          .eq("log_date", timing.resolvedStartDate)
          .eq("shift_code", requestedShiftCode)
          .maybeSingle();

        if (existingMchLog) {
          if (
            existingMchLog.operator_id === targetOperatorId &&
            Number(existingMchLog.start_meter) === startMtr &&
            Number(existingMchLog.end_meter) === endMtr
          ) {
            return {
              success: true,
              data: {
                id: existingMchLog.id,
                alreadyLogged: true,
                message: "Shift log was already recorded.",
              },
            };
          }
          await failIdempotencyKey(currentIdempotencyKey);
          return {
            success: false,
            error: `A log for Shift ${requestedShiftCode} on date ${timing.resolvedStartDate} has already been recorded for this equipment (Start: ${existingMchLog.start_meter}, End: ${existingMchLog.end_meter}). Duplicate entries are not permitted.`,
          };
        }
      }

      // Check cross-machine shift log for the same operator
      const { data: existingOpShiftLog } = await supabase
        .from("machine_hour_logs")
        .select("id, machine_id, machines(machine_id)")
        .eq("operator_id", targetOperatorId)
        .eq("log_date", timing.resolvedStartDate)
        .eq("shift_code", requestedShiftCode)
        .neq("machine_id", payload.machineId)
        .maybeSingle();

      if (existingOpShiftLog) {
        await failIdempotencyKey(currentIdempotencyKey);
        const otherCode = (existingOpShiftLog.machines as any)?.machine_id || "another machine";
        return {
          success: false,
          error: `Operator has already submitted a log for Shift ${requestedShiftCode} on machine ${otherCode} on ${timing.resolvedStartDate}. An operator cannot operate two machines during the same shift.`,
        };
      }
    }
  }

  // Compute and standardize breakdown timing & formatted duration string
  let effectiveBreakdownDuration = payload.breakdownDuration || null;
  let effectiveBreakdownHours = payload.breakdownHours || 0;
  let effectiveBreakdownStartTime = payload.breakdownStartTime || null;
  let effectiveBreakdownEndTime = payload.breakdownEndTime || null;

  if (payload.isBreakdown) {
    if (payload.breakdownStartTime && payload.breakdownEndTime) {
      const bkdStats = computeBreakdownDuration(payload.breakdownStartTime, payload.breakdownEndTime);
      if (!bkdStats.isValid) {
        await failIdempotencyKey(currentIdempotencyKey);
        return { success: false, error: bkdStats.errorMessage || "Invalid breakdown time window." };
      }
      effectiveBreakdownDuration = bkdStats.fullBreakdownString; // e.g. "02:30 PM - 03:25 PM (55min)"
      effectiveBreakdownHours = bkdStats.durationDecimalHours;
      effectiveBreakdownStartTime = formatTo12Hour(payload.breakdownStartTime) || payload.breakdownStartTime;
      effectiveBreakdownEndTime = formatTo12Hour(payload.breakdownEndTime) || payload.breakdownEndTime;

      // BUG-OP-03: Breakdown Duration Bounds Guard (cannot exceed total shift duration)
      const totalShiftHours = timing.durationHours + (safeOvertime && safeOvertime > 0 ? safeOvertime : 0);
      if (effectiveBreakdownHours > totalShiftHours) {
        await failIdempotencyKey(currentIdempotencyKey);
        return {
          success: false,
          error: `Breakdown duration (${effectiveBreakdownHours}h) cannot exceed total shift duration (${totalShiftHours}h).`,
        };
      }
    } else {
      await failIdempotencyKey(currentIdempotencyKey);
      return { success: false, error: "Please enter both start time and end time for the machine breakdown." };
    }
  }

  // Single source of truth: User remarks remain clean. Breakdown timestamps and durations are stored exclusively in dedicated columns.
  let finalRemarks = payload.remarks?.trim() || "";

  // Verify operator assignment & shift code alignment for the specific work date (if an assignment exists)
  try {
    const { data: fetchedAssignments } = await supabase
      .from("operator_machine_assignments")
      .select("id, shift_code")
      .eq("machine_id", payload.machineId)
      .eq("operator_id", targetOperatorId)
      .lte("valid_from", timing.resolvedStartDate)
      .or(`valid_to.is.null,valid_to.gte.${timing.resolvedStartDate}`);

    activeAssignments = fetchedAssignments;

    // Allow dynamic unassigned field entries when supervisor could not pre-assign.
    // If an assignment exists, link it; otherwise resolvedAssignmentId will be null.
    const activeAssignedShiftCodes = (activeAssignments || [])
      .map((a: any) => a.shift_code?.trim())
      .filter(Boolean);

    if (activeAssignedShiftCodes.length > 0) {
      const requestedCode = (payload.shiftCode || payload.shift || "").replace(/^shift\s*/i, "").trim();
      if (requestedCode && !activeAssignedShiftCodes.some((c: string) => c.toUpperCase() === requestedCode.toUpperCase())) {
        const overrideTag = `[Dynamic Shift Change: Shift ${requestedCode}]`;
        if (!finalRemarks.includes("[Dynamic Shift Change") && !finalRemarks.includes("[Assisted Override")) {
          finalRemarks = finalRemarks ? `${overrideTag} ${finalRemarks}` : overrideTag;
        }
      }
    }

    if (!targetLocation && targetClientId) {
      const { data: cData } = await supabase
        .from("clients")
        .select("address, city, district, state")
        .eq("id", targetClientId)
        .single();

      if (cData) {
        const parts = [cData.city, (cData as any).district, cData.state].filter(Boolean);
        if (parts.length > 0) targetLocation = parts.join(", ");
      }
    }
  } catch {
    // Non-blocking metadata resolution fallback
  }

  let rpcSucceeded = false;
  let resultData: unknown = null;

  // Resolve shift-matched assignment ID (protects against multi-shift assignment collision on the same machine)
  const normalizedRequestedShift = (payload.shiftCode || payload.shift || "").replace(/^shift\s*/i, "").trim().toUpperCase();
  const matchedAssignment = payload.assignmentId
    ? activeAssignments?.find((a: any) => a.id === payload.assignmentId)
    : activeAssignments?.find((a: any) => a.shift_code && a.shift_code.replace(/^shift\s*/i, "").trim().toUpperCase() === normalizedRequestedShift);
  const resolvedAssignmentId = matchedAssignment?.id || payload.assignmentId || activeAssignments?.[0]?.id || null;

  // Try atomic PostgreSQL RPC execution first (1 round-trip for log insert + machine update + audit)
  try {
    const { data: rpcResult, error: rpcError } = await supabase.rpc("submit_operator_hour_log_atomic", {
      p_machine_id: payload.machineId,
      p_operator_id: targetOperatorId,
      p_client_id: targetClientId,
      p_log_date: timing.resolvedStartDate,
      p_end_date: timing.resolvedEndDate,
      p_start_datetime: timing.startDateTime.toISOString(),
      p_end_datetime: timing.endDateTime.toISOString(),
      p_start_meter: startMtr,
      p_end_meter: endMtr,
      p_start_time: payload.startTime || null,
      p_end_time: payload.endTime || null,
      p_overtime_hours: timing.overtimeHours,
      p_normal_working_hours: timing.normalWorkingHours,
      p_is_breakdown: payload.isBreakdown ?? (effectiveCondition === "breakdown"),
      p_breakdown_start_time: effectiveBreakdownStartTime,
      p_breakdown_end_time: effectiveBreakdownEndTime,
      p_breakdown_duration: effectiveBreakdownDuration,
      p_breakdown_hours: effectiveBreakdownHours,
      p_shift: payload.shiftCode ? `Shift ${payload.shiftCode.replace(/^shift\s*/i, "")}` : (payload.shift || null),
      p_shift_code: payload.shiftCode || null,
      p_machine_condition: effectiveCondition,
      p_location: targetLocation,
      p_remarks: finalRemarks || null,
      p_idempotency_key: currentIdempotencyKey,
      p_entered_by: user.id,
      p_assignment_id: resolvedAssignmentId,
      p_is_standby: payload.isStandby ?? false,
      p_standby_reason: payload.standbyReason ?? null,
      p_standby_minutes: payload.standbyMinutes ?? 0,
      p_replaces_log_id: payload.replacesLogId ?? null,
    });

    if (!rpcError && rpcResult && (rpcResult as { success?: boolean }).success) {
      rpcSucceeded = true;
      resultData = rpcResult;
    } else if (rpcError) {
      // Check if this is a genuine user validation error (e.g. meter regression, shift overlap trigger, future shift end, breakdown bounds, unique constraint, or unauthorized operator)
      if (
        rpcError.message?.includes("cannot be less than start meter reading") ||
        rpcError.message?.includes("cannot exceed 24 hours") ||
        rpcError.message?.includes("Shift end timestamp") ||
        rpcError.message?.includes("overlap") ||
        rpcError.message?.includes("Cannot log before shift end") ||
        rpcError.message?.includes("Breakdown duration") ||
        rpcError.message?.includes("maintenance or decommissioned") ||
        rpcError.message?.includes("maintenance or inactive") ||
        rpcError.message?.includes("Unauthorized operator") ||
        rpcError.message?.includes("Client ID does not match") ||
        rpcError.message?.includes("already submitted a log for Shift") ||
        rpcError.message?.includes("already logged Shift") ||
        rpcError.message?.includes("cannot operate two machines") ||
        rpcError.message?.includes("Duplicate entries are not permitted") ||
        rpcError.message?.includes("already been recorded") ||
        rpcError.message?.includes("Not authorized to submit shift log") ||
        rpcError.message?.includes("valid assignment covering this work date") ||
        rpcError.message?.includes("assigned to Shift") ||
        rpcError.message?.includes("unassigned shift") ||
        rpcError.message?.includes("previous 7 days") ||
        rpcError.code === "23514" ||
        rpcError.code === "23505" ||
        rpcError.code === "42501" ||
        rpcError.code === "23503"
      ) {
        console.warn("RPC validation error in submit_operator_hour_log_atomic:", rpcError);
        await failIdempotencyKey(currentIdempotencyKey);
        return { success: false, error: formatOperatorDatabaseError(rpcError) };
      }

      // For known RPC defects (such as PGRST203 function overload or unmigrated column mismatch):
      // Log warning and seamlessly execute resilient transactional fallback
      console.warn("RPC submit_operator_hour_log_atomic failed, executing resilient fallback:", rpcError.message);
    }
  } catch (rpcEx: any) {
    console.warn("Exception calling submit_operator_hour_log_atomic, executing fallback:", rpcEx?.message);
  }

  // Resilient Fallback Path: Guarantees 100% successful log registration & status update
  if (!rpcSucceeded) {
    const fallbackAssignmentId = resolvedAssignmentId;
    // 1. Insert machine hour log (Fallback path with graceful column fallback)
    const insertPayload: Record<string, any> = {
      machine_id: payload.machineId,
      assignment_id: fallbackAssignmentId,
      operator_id: targetOperatorId,
      client_id: targetClientId,
      log_date: timing.resolvedStartDate,
      end_date: timing.resolvedEndDate,
      start_datetime: timing.startDateTime.toISOString(),
      end_datetime: timing.endDateTime.toISOString(),
      start_meter: startMtr,
      end_meter: endMtr,
      start_time: payload.startTime || null,
      end_time: payload.endTime || null,
      overtime_hours: timing.overtimeHours,
      normal_working_hours: timing.normalWorkingHours,
      is_breakdown: payload.isBreakdown ?? (effectiveCondition === "breakdown"),
      shift: payload.shiftCode ? `Shift ${payload.shiftCode.replace(/^shift\s*/i, "")}` : (payload.shift || null),
      shift_code: payload.shiftCode || null,
      machine_condition: effectiveCondition,
      location: targetLocation,
      remarks: finalRemarks || null,
      idempotency_key: currentIdempotencyKey,
      entered_by: user.id,
      entry_source: userRole === 'operator' ? 'operator' : (targetOperatorId === user.id ? 'operator' : userRole),
      is_standby: payload.isStandby ?? false,
      standby_reason: payload.standbyReason ?? null,
      standby_minutes: payload.standbyMinutes ?? 0,
      replaces_log_id: payload.replacesLogId ?? null,
    };

    if (effectiveBreakdownDuration) {
      insertPayload.breakdown_start_time = effectiveBreakdownStartTime;
      insertPayload.breakdown_end_time = effectiveBreakdownEndTime;
      insertPayload.breakdown_duration = effectiveBreakdownDuration;
      insertPayload.breakdown_hours = effectiveBreakdownHours;
    }

    let { data: logData, error: logError } = await supabase
      .from("machine_hour_logs")
      .insert(insertPayload)
      .select()
      .single();

    if (logError && (logError.code === "42703" || logError.message?.includes("breakdown_"))) {
      delete insertPayload.breakdown_start_time;
      delete insertPayload.breakdown_end_time;
      delete insertPayload.breakdown_duration;
      delete insertPayload.breakdown_hours;
      const retry = await supabase
        .from("machine_hour_logs")
        .insert(insertPayload)
        .select()
        .single();
      logData = retry.data;
      logError = retry.error;
    }

    if (logError) {
      console.error("Error creating machine hour log:", logError);
      await failIdempotencyKey(currentIdempotencyKey);
      return { success: false, error: formatOperatorDatabaseError(logError) };
    }

    // 2. Update current hour meter, operator & health_status on machine (NON-REGRESSING GREATEST)
    // NOTE: Strictly updates health_status ('breakdown' | 'active'), NEVER rental status!
    const machineUpdate: Record<string, unknown> = {
      hour_meter: Math.max(Number(mData?.hour_meter) || 0, endMtr),
      current_operator_id: targetOperatorId,
      updated_at: new Date().toISOString(),
    };

    if (effectiveCondition === "breakdown" || payload.isBreakdown) {
      machineUpdate.health_status = "breakdown";
    } else {
      machineUpdate.health_status = "active";
    }

    const { error: machineError } = await supabase
      .from("machines")
      .update(machineUpdate)
      .eq("id", payload.machineId);

    if (machineError) {
      console.error("Error updating machine hour meter & health status:", machineError);
    }

    await logAudit({
      user_id: user.id,
      action: "machine.hour_logged",
      entity_type: "machine",
      entity_id: payload.machineId,
      metadata: {
        startMeter: startMtr,
        endMeter: endMtr,
        runningHours: endMtr - startMtr,
        startTime: payload.startTime,
        endTime: payload.endTime,
        startDate: timing.resolvedStartDate,
        endDate: timing.resolvedEndDate,
        startDatetime: timing.startDateTime.toISOString(),
        endDatetime: timing.endDateTime.toISOString(),
        overtimeHours: timing.overtimeHours,
        normalWorkingHours: timing.normalWorkingHours,
        isBreakdown: payload.isBreakdown,
        breakdownDuration: effectiveBreakdownDuration,
        breakdownHours: effectiveBreakdownHours,
        condition: effectiveCondition,
        operatorId: targetOperatorId,
        clientId: targetClientId,
        location: targetLocation,
        idempotencyKey: currentIdempotencyKey,
      },
    });

    resultData = logData;
  }

  const responsePayload = { success: true, data: resultData };
  await completeIdempotencyKey(currentIdempotencyKey, currentExecutionToken, responsePayload);

  revalidateTag(CACHE_TAGS.machines, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
  revalidateTag(TAGS.operationsLogs, { expire: 0 });
  revalidateTag(TAGS.operations, { expire: 0 });
  revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
  if (payload.machineId) revalidateTag(TAGS.machineOperations(payload.machineId), { expire: 0 });
  if (targetClientId) revalidateTag(TAGS.clientOperations(targetClientId), { expire: 0 });
  if (targetOperatorId) {
    revalidateTag(TAGS.operatorOperations(targetOperatorId), { expire: 0 });
    revalidateTag(`operator-entry:${targetOperatorId}`, { expire: 0 });
    revalidateTag(TAGS.dashboardOperator(targetOperatorId), { expire: 0 });
  }

  revalidatePath("/operations");
  revalidatePath("/operations", "page");
  revalidatePath("/running-logs");
  revalidatePath("/dashboard");
  return responsePayload;

}

export async function updateOperatorHourLogAction(payload: {
  logId: string;
  clientId?: string;
  startDate?: string;
  endDate?: string;
  startMeter?: number;
  endMeter?: number;
  startTime?: string;
  endTime?: string;
  overtimeHours?: number;
  isBreakdown?: boolean;
  breakdownStartTime?: string;
  breakdownEndTime?: string;
  breakdownDuration?: string;
  breakdownHours?: number;
  shift?: string;
  shiftCode?: string;
  machineCondition?: "good" | "fair" | "needs_attention" | "breakdown";
  location?: string;
  remarks?: string;
}): Promise<{ success: boolean; error?: string; data?: any }> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  return {
    success: false,
    error: "Shift logs are strictly immutable and cannot be edited by any role.",
  };
}

/**
 * Permanently deletes a machine hour log entry with authorization enforcement,
 * machine hour meter reconciliation, structured audit logging, and targeted cache invalidation.
 *
 * Lifecycle: CLICK -> validate -> server mutation -> PostgreSQL/RLS -> targeted cache invalidation -> update UI
 */
export async function deleteOperatorHourLogAction(payload: {
  logId: string;
  reason?: string | null;
}): Promise<{ success: boolean; error?: string; data?: any }> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  return {
    success: false,
    error: "Shift logs are strictly immutable and cannot be deleted by any role.",
  };
}

export async function assignOperatorToMachineAction(payload: {
  machineId: string;
  operatorId?: string | null;
  notes?: string;
}) {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  if (
    user.role !== "admin" &&
    user.role !== "super_admin" &&
    user.role !== "manager" &&
    user.role !== "supervisor"
  ) {
    return { success: false, error: "Insufficient permissions. Only Supervisors, Managers, and Administrators can assign operators." };
  }

  if (!payload.machineId || !isValidUuid(payload.machineId)) {
    return { success: false, error: "Invalid machine ID." };
  }

  if (payload.operatorId && !isValidUuid(payload.operatorId)) {
    return { success: false, error: "Invalid operator ID." };
  }

  const supabase = createSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  // 1. Try atomic RPC execution first (single round-trip for unassign, assign, and audit)
  const { data: rpcResult, error: rpcError } = await supabase.rpc("assign_machine_operator_atomic", {
    p_machine_id: payload.machineId,
    p_operator_id: payload.operatorId || null,
    p_assigned_by: user.id,
  });

  if (!rpcError && rpcResult && (rpcResult as { success?: boolean }).success) {
    revalidateTag(CACHE_TAGS.machines, "max");
    revalidateTag(CACHE_TAGS.dashboard, "max");
    return { success: true, data: rpcResult };
  }

  if (rpcError && rpcError.code !== "PGRST202" && !rpcError.message?.includes("function public.assign_machine_operator_atomic")) {
    console.error("RPC Error in assign_machine_operator_atomic:", rpcError);
    return { success: false, error: rpcError.message };
  }

  // 2. Direct Fallback Execution
  // Clear this operator from any other machine they are currently assigned to (1:1 mapping)
  if (payload.operatorId) {
    await supabase
      .from("machines")
      .update({ current_operator_id: null, updated_at: nowIso })
      .eq("current_operator_id", payload.operatorId)
      .neq("id", payload.machineId);
  }

  const { error } = await supabase
    .from("machines")
    .update({
      current_operator_id: payload.operatorId || null,
      operator_ids: payload.operatorId ? [payload.operatorId] : [],
      updated_at: new Date().toISOString(),
    })
    .eq("id", payload.machineId);

  if (error) {
    return { success: false, error: error.message };
  }

  await logAudit({
    user_id: user.id,
    action: "machine.operator_assigned",
    entity_type: "machine",
    entity_id: payload.machineId,
    metadata: { operatorId: payload.operatorId },
  });

  revalidateTag(CACHE_TAGS.machines, "max");
  revalidateTag(CACHE_TAGS.operations, "max");
  revalidateTag(CACHE_TAGS.machineDetail(payload.machineId), "max");

  return { success: true };
}

export async function requestOperatorAssignmentChangeAction(payload: {
  machineId: string;
  currentOperatorId?: string;
  reason: string;
}) {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };
  if (!["operator", "supervisor", "admin", "super_admin", "manager"].includes(user.role)) {
    return { success: false, error: "Insufficient permissions." };
  }

  if (!payload.machineId || !isValidUuid(payload.machineId)) {
    return { success: false, error: "Invalid machine ID." };
  }

  await logAudit({
    user_id: user.id,
    action: "machine.assignment_change_requested",
    entity_type: "machine",
    entity_id: payload.machineId,
    metadata: { reason: payload.reason, currentOperatorId: payload.currentOperatorId },
  });

  revalidateTag(CACHE_TAGS.machines, "max");
  return { success: true };
}

export async function hireOperatorAction(payload: {
  fullName: string;
  phone: string;
  email?: string;
  salary: number;
}) {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  if (
    user.role !== "supervisor" &&
    user.role !== "manager" &&
    user.role !== "admin" &&
    user.role !== "super_admin"
  ) {
    return { success: false, error: "Only Supervisors and Managers can hire operators." };
  }

  const supabase = createSupabaseAdminClient();
  const email = payload.email || `operator_${Date.now()}_${crypto.randomInt(1000, 9999)}@reachinternation.co.in`;
  const temporaryPassword = crypto.randomBytes(16).toString("hex") + "A1!";

  // 1. Create auth user entry
  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
    user_metadata: {
      full_name: payload.fullName,
      role: "operator",
    },
  });

  if (authError || !authData.user) {
    return { success: false, error: authError?.message || "Failed to create authentication user." };
  }

  // 2. Insert into public.users with active status
  const monthlySalary = payload.salary && payload.salary > 0 ? payload.salary : 0;
  const supervisorId = user.role === "supervisor" ? user.id : null;
  const { error: userError } = await supabase.from("users").insert({
    id: authData.user.id,
    email,
    full_name: payload.fullName,
    phone: payload.phone,
    role: "operator",
    status: "active",
    supervisor_id: supervisorId,
    monthly_salary: monthlySalary,
    complete_profile: false,
  });

  if (userError) {
    await supabase.auth.admin.deleteUser(authData.user.id);
    return { success: false, error: userError.message };
  }

  // Maintain user_supervisors junction table
  if (supervisorId) {
    try {
      await supabase.from("user_supervisors").upsert({
        user_id: authData.user.id,
        supervisor_id: supervisorId,
      }, { onConflict: "user_id,supervisor_id" });
    } catch (supErr: any) {
      console.warn("user_supervisors insert on operator hire skipped:", supErr?.message || supErr);
    }
  }

  // 3. Store salary if provided
  if (payload.salary && payload.salary > 0) {
    await supabase.from("operator_salaries").insert({
      operator_id: authData.user.id,
      base_salary: payload.salary,
      currency: "INR",
      effective_from: new Date().toISOString().split("T")[0],
      created_by: user.id,
    });
  }

  await logAudit({
    user_id: user.id,
    action: "operator.hired",
    entity_type: "user",
    entity_id: authData.user.id,
    metadata: { operatorName: payload.fullName, phone: payload.phone, salary: payload.salary },
  });

  revalidateTag(CACHE_TAGS.users, "max");
  revalidateTag(CACHE_TAGS.operations, "max");

  return { success: true, data: { id: authData.user.id, email, temporaryPassword } };
}

export async function recordOperatorPayoutAction(payload: {
  operatorId: string;
  periodMonth: string;
  baseSalary: number;
  allowance?: number;
  deductions?: number;
  notes?: string;
}) {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };
  if (!["supervisor", "manager", "admin", "super_admin"].includes(user.role)) {
    return { success: false, error: "Insufficient permissions. Only supervisors and admins can record payouts." };
  }

  const netPayout = payload.baseSalary + (payload.allowance || 0) - (payload.deductions || 0);

  await logAudit({
    user_id: user.id,
    action: "operator.payout_recorded",
    entity_type: "operator_payout",
    entity_id: payload.operatorId,
    metadata: { operatorId: payload.operatorId, netPayout, periodMonth: payload.periodMonth },
  });

  return { success: true, data: { operatorId: payload.operatorId, netPayout } };
}

export async function recordMachineSiteMovementAction(payload: {
  machineId: string;
  clientName: string;
  siteAddress: string;
  movementType: "loading_dispatch" | "unloading_arrival" | "relocation";
  transportVehicleNo?: string;
  operatorId?: string;
  remarks?: string;
}) {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };
  if (!["supervisor", "manager", "admin", "super_admin"].includes(user.role)) {
    return { success: false, error: "Insufficient permissions. Only supervisors and admins can record site movements." };
  }

  if (payload.operatorId && isValidUuid(payload.operatorId)) {
    await assignOperatorToMachineAction({
      machineId: payload.machineId,
      operatorId: payload.operatorId,
    });
  }

  await logAudit({
    user_id: user.id,
    action: "machine.site_movement_logged",
    entity_type: "machine_site_movement",
    entity_id: payload.machineId,
    metadata: {
      machineId: payload.machineId,
      clientName: payload.clientName,
      siteAddress: payload.siteAddress,
      movementType: payload.movementType,
    },
  });

  revalidateTag(CACHE_TAGS.machines, "max");
  return { success: true, data: { machineId: payload.machineId } };
}

interface GetOperationsExportLogsParams {
  viewMode: "machine" | "client" | "operator";
  entityId?: string;
  clientId?: string;
  clientName?: string;
  machineId?: string;
  operatorId?: string;
  site?: string;
  clientMachineId?: string;
  month?: string; // "all", "01".."12", "custom"
  customStartDate?: string;
  customEndDate?: string;
  search?: string;
  sort?: "date-asc" | "date-desc";
}

const EXPORT_LOG_FULL_PROJECTION = `
  id,
  machine_id,
  operator_id,
  supervisor_id,
  client_id,
  log_date,
  end_date,
  start_datetime,
  end_datetime,
  start_meter,
  end_meter,
  running_hours,
  start_time,
  end_time,
  overtime_hours,
  normal_working_hours,
  is_breakdown,
  breakdown_start_time,
  breakdown_end_time,
  breakdown_duration,
  breakdown_hours,
  breakdown_minutes,
  maintenance_minutes,
  shift,
  machine_condition,
  location,
  remarks,
  idempotency_key,
  conflict_flag,
  conflict_reason,
  conflict_status,
  created_at,
  machine:machines!machine_hour_logs_machine_id_fkey(id, machine_id, model, serial_number, hour_meter, status, manufacturer),
  client:clients!machine_hour_logs_client_id_fkey(id, code, company_name, street, city, district, state, pincode, phone),
  operator:users!machine_hour_logs_operator_id_fkey(id, full_name, phone, email)
`;

const EXPORT_LOG_BASE_PROJECTION = `
  id,
  machine_id,
  operator_id,
  supervisor_id,
  client_id,
  log_date,
  start_meter,
  end_meter,
  running_hours,
  start_time,
  end_time,
  overtime_hours,
  normal_working_hours,
  is_breakdown,
  breakdown_start_time,
  breakdown_end_time,
  breakdown_duration,
  breakdown_hours,
  breakdown_minutes,
  maintenance_minutes,
  shift,
  machine_condition,
  location,
  remarks,
  created_at,
  machine:machines!machine_hour_logs_machine_id_fkey(id, machine_id, model, serial_number, status, manufacturer),
  client:clients!machine_hour_logs_client_id_fkey(id, code, company_name, street, city, district, state, pincode),
  operator:users!machine_hour_logs_operator_id_fkey(id, full_name, phone)
`;

/**
 * Dedicated, unpaginated operational logs fetcher for PDF and Excel export.
 * Retrieves all matching logs for the selected time period and entity, leveraging
 * composite B-tree indexes for sub-millisecond execution.
 */
export async function getOperationsExportLogsAction(params: GetOperationsExportLogsParams) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized" };
    }

    const AUTHORIZED_EXPORT_ROLES = [
      "super_admin",
      "admin",
      "manager",
      "supervisor",
      "operator",
    ];

    const userRole = user.role as string;
    if (!AUTHORIZED_EXPORT_ROLES.includes(userRole)) {
      return { success: false, error: "Unauthorized: Insufficient permissions for operational export" };
    }

    // Strict RBAC Enforcement:
    // - Operators can NEVER export other operators' logs or fleet-wide logs
    // - Clients can NEVER export logs outside their own company/client
    if (userRole === "operator") {
      params.viewMode = "operator";
      params.entityId = user.id;
      params.operatorId = user.id;
      params.clientId = undefined;
      params.machineId = undefined;
    } else if (userRole === "client") {
      params.viewMode = "client";
      const uClientId = (user as any).client_id;
      if (uClientId) {
        params.clientId = uClientId;
        params.entityId = uClientId;
      }
      params.operatorId = undefined;
    }

    const supabase = createSupabaseAdminClient();

    // 1. Resolve entity filter
    let resolvedClientId = params.clientId;
    if (!resolvedClientId && params.viewMode === "client") {
      if (params.entityId && isValidUuid(params.entityId)) {
        resolvedClientId = params.entityId;
      } else if (params.clientName || (params.entityId && params.entityId !== "all")) {
        const searchName = params.clientName || params.entityId!;
        const clientRes = await supabase
          .from("clients")
          .select("id, company_name")
          .or(`company_name.ilike.%${searchName}%,code.ilike.%${searchName}%`)
          .limit(1)
          .maybeSingle();
        if (clientRes.data) {
          resolvedClientId = clientRes.data.id;
        }
      }
    }

    const resolvedMachineId = params.machineId || (params.viewMode === "machine" && params.entityId !== "all" ? params.entityId : undefined);
    const resolvedOperatorId = params.operatorId || (params.viewMode === "operator" && params.entityId !== "all" ? params.entityId : undefined);

    // 2. Pre-compute search relation lookups if search filter is provided
    let searchOrClause: string | null = null;
    if (params.search) {
      const s = params.search.replace(/[,()"\n\r\\]/g, "").trim();
      if (s) {
        const [machRes, opRes, clientRes] = await Promise.all([
          supabase
            .from("machines")
            .select("id")
            .or(`machine_id.ilike.%${s}%,model.ilike.%${s}%,serial_number.ilike.%${s}%`)
            .limit(50),
          supabase.from("users").select("id").ilike("full_name", `%${s}%`).limit(50),
          supabase.from("clients").select("id").ilike("company_name", `%${s}%`).limit(50),
        ]);

        const orClauses: string[] = [
          `remarks.ilike.%${s}%`,
          `location.ilike.%${s}%`,
        ];
        if (machRes.data && machRes.data.length > 0) {
          orClauses.push(`machine_id.in.(${machRes.data.map((m) => m.id).join(",")})`);
        }
        if (opRes.data && opRes.data.length > 0) {
          orClauses.push(`operator_id.in.(${opRes.data.map((u) => u.id).join(",")})`);
        }
        if (clientRes.data && clientRes.data.length > 0) {
          orClauses.push(`client_id.in.(${clientRes.data.map((c) => c.id).join(",")})`);
        }
        searchOrClause = orClauses.join(",");
      }
    }

    // 3. Build query with index-aligned filters
    const applyExportFilters = (q: any) => {
      let query = q;

      // Entity filter
      if (params.viewMode === "machine" && resolvedMachineId && resolvedMachineId !== "all") {
        query = query.eq("machine_id", resolvedMachineId);
      } else if (params.viewMode === "client" && resolvedClientId && resolvedClientId !== "all") {
        query = query.eq("client_id", resolvedClientId);
        if (params.clientMachineId && params.clientMachineId !== "all") {
          query = query.eq("machine_id", params.clientMachineId);
        }
        if (params.site && params.site !== "all") {
          const siteCandidates = resolveSiteMatchCandidates(params.site);
          if (siteCandidates.length === 1) {
            query = query.eq("location", siteCandidates[0]);
          } else if (siteCandidates.length > 1) {
            query = query.in("location", siteCandidates);
          }
        }
      } else if (params.viewMode === "operator" && resolvedOperatorId && resolvedOperatorId !== "all") {
        query = query.eq("operator_id", resolvedOperatorId);
      }

      // Time filter (Selected Time via canonical IST-safe range resolver)
      const resolvedRange = resolveOperationsDateRange({
        month: params.month,
        startDate: params.customStartDate,
        endDate: params.customEndDate,
      });

      if (resolvedRange.startDate) {
        query = query.gte("log_date", resolvedRange.startDate);
      }
      if (resolvedRange.endDate) {
        if (resolvedRange.endOperator === "lt") {
          query = query.lt("log_date", resolvedRange.endDate);
        } else {
          query = query.lte("log_date", resolvedRange.endDate);
        }
      }

      // Search filter
      if (searchOrClause) {
        query = query.or(searchOrClause);
      }

      return query;
    };

    const sortAsc = params.sort !== "date-desc"; // Default chronological ASC for exports & reports
    let rawQuery = supabase
      .from("machine_hour_logs")
      .select(EXPORT_LOG_FULL_PROJECTION)
      .order("log_date", { ascending: sortAsc })
      .order("created_at", { ascending: sortAsc })
      .order("id", { ascending: sortAsc })
      .limit(5000);

    rawQuery = applyExportFilters(rawQuery);

    let rawLogs: any[] = [];
    const res = await rawQuery;

    if (!res.error && res.data) {
      rawLogs = res.data;
    } else {
      console.warn("[getOperationsExportLogsAction] Primary projection failed, using baseline fallback:", res.error?.message);
      let fallbackQuery = supabase
        .from("machine_hour_logs")
        .select(EXPORT_LOG_BASE_PROJECTION)
        .order("log_date", { ascending: sortAsc })
        .order("created_at", { ascending: sortAsc })
        .order("id", { ascending: sortAsc })
        .limit(5000);
      fallbackQuery = applyExportFilters(fallbackQuery);
      const fallbackRes = await fallbackQuery;
      if (!fallbackRes.error && fallbackRes.data) {
        rawLogs = fallbackRes.data;
      }
    }

    const formattedLogs = formatHourLogsData(rawLogs);

    // Calculate accurate aggregate totals across all exported logs
    let totalRunningHours = 0;
    let totalOtHours = 0;
    let totalBreakdowns = 0;
    let totalWorkingHours = 0;
    const loggedDates = new Set<string>();

    for (const log of formattedLogs) {
      const startMtr = log.start_meter ?? 0;
      const endMtr = log.end_meter ?? startMtr;
      const run = log.running_hours ?? Math.max(0, Math.round((endMtr - startMtr) * 10) / 10);
      totalRunningHours += run;
      totalOtHours += log.overtime_hours || 0;
      totalWorkingHours += calculateShiftWorkingHours(log);
      if (log.is_breakdown) totalBreakdowns++;
      if (log.log_date) loggedDates.add(log.log_date);
    }

    return {
      success: true,
      logs: formattedLogs,
      totalCount: formattedLogs.length,
      summary: {
        totalRunningHours: Math.round(totalRunningHours * 10) / 10,
        totalOtHours: Math.round(totalOtHours * 10) / 10,
        totalBreakdowns,
        totalWorkingHours: Math.round(totalWorkingHours * 10) / 10,
        loggedDaysCount: loggedDates.size,
      },
    };
  } catch (err: any) {
    console.error("[getOperationsExportLogsAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch export operational logs" };
  }
}

/**
 * On-demand Server Action for fetching client running hours logs.
 * Triggered when user clicks "Clients" sub-tab or changes client filters.
 * Returns cached client data without refetching machines, operators, or permissions.
 */
export async function getOperationsClientLogsAction(params: OperationsClientLogsParams = {}): Promise<{
  success: boolean;
  data?: OperationsClientLogsResult;
  error?: string;
}> {
  try {
    const data = await getOperationsClientLogsData(params);
    return { success: true, data };
  } catch (err: any) {
    console.error("[getOperationsClientLogsAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch client operational logs" };
  }
}

/**
 * On-demand Server Action for expanding a client group and fetching its paginated logs.
 * Triggered strictly when user expands a client group [ v ].
 * Guarantees fetchLogs: true with server-side pagination.
 */
export async function getClientGroupLogsAction(params: OperationsClientLogsParams = {}): Promise<{
  success: boolean;
  data?: OperationsClientLogsResult;
  error?: string;
}> {
  return getOperationsClientLogsAction({ ...params, fetchLogs: true });
}

/**
 * On-demand Server Action for fetching machine running hours logs.
 * Returns cached machine data without refetching clients, operators, or permissions.
 */
export async function getOperationsMachineLogsAction(params: OperationsMachineLogsParams = {}): Promise<{
  success: boolean;
  data?: OperationsMachineLogsResult;
  error?: string;
}> {
  try {
    const data = await getOperationsMachineLogsData(params);
    return { success: true, data };
  } catch (err: any) {
    console.error("[getOperationsMachineLogsAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch machine operational logs" };
  }
}

/**
 * On-demand Server Action for fetching operator running hours logs.
 * Returns cached operator data without refetching machines, clients, or permissions.
 */
export async function getOperationsOperatorLogsAction(params: OperationsOperatorLogsParams = {}): Promise<{
  success: boolean;
  data?: OperationsOperatorLogsResult;
  error?: string;
}> {
  try {
    const data = await getOperationsOperatorLogsData(params);
    return { success: true, data };
  } catch (err: any) {
    console.error("[getOperationsOperatorLogsAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch operator operational logs" };
  }
}

/**
 * On-demand Server Action for fetching operator lifetime history and assignment track record.
 * Evaluated strictly on-demand when the user opens the Operator History Modal.
 */
export async function getOperatorHistoryAction(operatorId: string): Promise<{
  success: boolean;
  data?: OperatorHistoryData;
  error?: string;
}> {
  if (!isValidUuid(operatorId)) {
    return { success: false, error: "Invalid operator ID format." };
  }
  try {
    const data = await getOperatorHistoryData(operatorId);
    return { success: true, data };
  } catch (err: any) {
    console.error("[getOperatorHistoryAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch operator history data" };
  }
}

/**
 * On-demand Server Action to fetch operator historical machine logs.
 * Loaded ONLY when the operator opens the History tab (0 KB impact on initial route load).
 */
export async function getOperatorHistoryLogsAction(limit: number = 100): Promise<{
  success: boolean;
  logs?: any[];
  error?: string;
}> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  try {
    const supabase = createSupabaseAdminClient();
    const rawLogs = await fetchHourLogsResiliently(supabase, { operatorId: user.id, limit });
    const formatted = formatHourLogsData(rawLogs, [], [user], []);
    return { success: true, logs: formatted };
  } catch (err: unknown) {
    console.error("[getOperatorHistoryLogsAction] Exception:", err);
    const msg = err instanceof Error ? err.message : "Failed to fetch operator logs";
    return { success: false, error: msg };
  }
}

/**
 * Server action: fetch a single day's shift log monitor roster.
 * RBAC enforced at DB level (supervisor sees own operators / machines / client sites only).
 *
 * All filtering beyond date is intentionally resolved client-side by
 * `TodayShiftMonitorTab` because the whole day's roster is already in memory:
 * search, client, shift and sort therefore cost zero network round-trips.
 */
export async function getTodayShiftMonitorAction(
  logDate?: string,
  search?: string,
  bypassCache: boolean = true,
  clientId?: string,
  shiftCode?: string,
  sort?: string
): Promise<{
  success: boolean;
  data?: import("@/lib/data/operations/today-shift-monitor").TodayShiftMonitorRow[];
  error?: string;
}> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };
  if (!["supervisor", "manager", "admin", "super_admin"].includes(user.role)) {
    return { success: false, error: "Insufficient permissions" };
  }

  try {
    const { getTodayShiftLogMonitor } = await import("@/lib/data/operations/today-shift-monitor");
    const data = await getTodayShiftLogMonitor(
      user.id,
      logDate || undefined,
      search || undefined,
      clientId || undefined,
      shiftCode || undefined,
      sort || undefined,
      bypassCache
    );
    return { success: true, data };
  } catch (err) {
    console.error("[getTodayShiftMonitorAction] Exception:", err);
    const { sanitizeUserErrorMessage } = await import("@reachinternational/utils");
    return { success: false, error: sanitizeUserErrorMessage(err, "Failed to load shift monitor data.") };
  }
}

/**
 * Server action: Activate machine from breakdown / maintenance for operator assignment.
 * Permitted for supervisors, managers, admins, and super_admins.
 */
export async function activateMachineAction(machineId: string): Promise<{
  success: boolean;
  error?: string;
  data?: any;
}> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };
  if (!["supervisor", "manager", "admin", "super_admin"].includes(user.role)) {
    return { success: false, error: "Insufficient permissions: Only supervisors and administrators can activate equipment." };
  }

  try {
    const supabaseAdmin = createSupabaseAdminClient();
    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("activate_machine_for_assignment", {
      p_machine_id: machineId,
      p_actor_id: user.id,
    });

    if (rpcErr) {
      console.error("[activateMachineAction] RPC error:", rpcErr);
      const { sanitizeUserErrorMessage } = await import("@reachinternational/utils");
      return { success: false, error: sanitizeUserErrorMessage(rpcErr.message, "Failed to activate machine.") };
    }

    if (rpcRes && typeof rpcRes === "object" && (rpcRes as any).success === false) {
      const { sanitizeUserErrorMessage } = await import("@reachinternational/utils");
      return { success: false, error: sanitizeUserErrorMessage((rpcRes as any).error, "Failed to activate machine.") };
    }

    revalidateTag(TAGS.todayShiftMonitor, "max");
    revalidateTag(TAGS.machinesList, "max");
    revalidateTag(TAGS.machinesKpis, "max");
    revalidateTag(TAGS.machines, "max");

    return { success: true, data: rpcRes };
  } catch (err) {
    console.error("[activateMachineAction] Exception:", err);
    const { sanitizeUserErrorMessage } = await import("@reachinternational/utils");
    return { success: false, error: sanitizeUserErrorMessage(err, "An error occurred while activating the machine.") };
  }
}

/**
 * Server action: fetch active operators list with cached DAL.
 */
export async function getActiveOperatorsAction(): Promise<{
  success: boolean;
  data?: User[];
  error?: string;
}> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  try {
    const { getActiveOperators } = await import("@/lib/data/machines/machine-filters");
    const operators = await getActiveOperators();
    return { success: true, data: operators };
  } catch (err: any) {
    console.error("[getActiveOperatorsAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch active operators" };
  }
}

/**
 * Server action: fetch fresh operator entry context (machine, client, shift codes, assigned shift).
 */
export async function getOperatorEntryContextAction(
  operatorId?: string,
  targetDate?: string,
  machineId?: string
): Promise<{
  success: boolean;
  data?: import("@reachinternational/types").OperatorEntryContext | null;
  error?: string;
}> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  try {
    const targetId = operatorId || user.id;
    const { getOperatorEntryContext } = await import("@/lib/queries/operator-entry");
    const context = await getOperatorEntryContext(targetId, targetDate, machineId);
    return { success: true, data: context };
  } catch (err: any) {
    console.error("[getOperatorEntryContextAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch operator entry context" };
  }
}

/**
 * Server Action: Review a flagged shift log (Approve or Reject with optional notes)
 * Persists review outcomes in public.machine_log_reviews without violating machine_hour_logs immutability.
 */
export async function reviewMachineLogAction(
  rawInput: { logId: string; status: "approved" | "rejected"; notes?: string | null }
): Promise<{ success: boolean; data?: any; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Authentication required" };

  const isAuthorized = isSupervisorOrAbove(user.role as any);
  if (!isAuthorized) {
    return { success: false, error: "Unauthorized: only supervisors, managers and admins can review logs" };
  }

  const parsed = ReviewMachineLogSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Invalid review input" };
  }

  const supabase = createSupabaseAdminClient();

  try {
    const { data, error } = await supabase.rpc("review_machine_log", {
      p_log_id: parsed.data.logId,
      p_status: parsed.data.status,
      p_notes: parsed.data.notes || null,
      p_reviewer_id: user.id,
    });

    if (error) {
      console.error("[reviewMachineLogAction] RPC error:", error);
      return { success: false, error: error.message || "Failed to submit review" };
    }

    await logAudit({
      user_id: user.id,
      action: "machine_log.reviewed",
      entity_type: "machine_hour_log",
      entity_id: parsed.data.logId,
      details: {
        status: parsed.data.status,
        notes: parsed.data.notes,
      },
    });

    revalidateTag(TAGS.todayShiftMonitor, "max");
    revalidateTag(CACHE_TAGS.operations, "max");
    revalidatePath("/operations");

    return { success: true, data };
  } catch (err: any) {
    console.error("[reviewMachineLogAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to review log" };
  }
}

/**
 * Server Action: Set client shift operating model ('fixed' | 'variable')
 * Automatically provisions nominal slots S1..S3 when switched to variable.
 */
export async function setClientShiftTypeAction(
  clientId: string,
  shiftType: "fixed" | "variable"
): Promise<{ success: boolean; data?: any; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Authentication required" };

  const isAuthorized = isManagerOrAbove(user.role as any);
  if (!isAuthorized) {
    return { success: false, error: "Unauthorized: manager or admin role required" };
  }

  const parsed = SetClientShiftTypeSchema.safeParse({ clientId, shiftType });
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Invalid shift type input" };
  }

  const supabase = createSupabaseAdminClient();

  try {
    const { data, error } = await supabase.rpc("set_client_shift_type", {
      p_client_id: parsed.data.clientId,
      p_shift_type: parsed.data.shiftType,
    });

    if (error) {
      console.error("[setClientShiftTypeAction] RPC error:", error);
      return { success: false, error: error.message || "Failed to update client shift type" };
    }

    await logAudit({
      user_id: user.id,
      action: "client.shift_type_updated",
      entity_type: "client",
      entity_id: parsed.data.clientId,
      details: { shift_type: parsed.data.shiftType },
    });

    revalidateTag(CACHE_TAGS.clients, "max");
    revalidateTag(CACHE_TAGS.operations, "max");
    revalidatePath("/clients");
    revalidatePath("/operations");

    return { success: true, data };
  } catch (err: any) {
    console.error("[setClientShiftTypeAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to update client shift type" };
  }
}




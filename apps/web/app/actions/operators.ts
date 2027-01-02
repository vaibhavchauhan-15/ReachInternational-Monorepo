"use server";

import crypto from "crypto";

import { revalidateTag, revalidatePath, updateTag } from "next/cache";
import { getCurrentUser, requireRole } from "@/lib/dal";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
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
  SetClientOperatingModelSchema,
  OPERATIONS_EXPORT_BATCH_SIZE,
  OPERATIONS_EXPORT_PREVIEW_ROWS,
  OperationsExportQuerySchema,
} from "@reachinternational/validation";
import { isAdminRole, isManagerOrAbove, isSupervisorOrAbove } from "@reachinternational/permissions";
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
  getCalendarDateDiffDaysIST,
  isShiftEndInFuture,
  calculateShiftWorkingHours,
  parseOperationalErrorMessage,
  normalizeOperationsSearchTerm,
  operationsSearchPattern,
  type OperationalErrorContext,
} from "@reachinternational/utils";
import { formatHourLogsData, fetchHourLogsResiliently } from "@/lib/queries/operators";
import {
  countOperationsExportRows,
  fetchOperationsExportBatch,
  normalizeExportLogRecord,
  type OperationsExportCursor,
} from "@/lib/operations/export-filters";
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

  // Bound overlap queries to +/- 2 IST days around the candidate shift window (avoids scanning full historical log table)
  const targetStart = timing.startDateTime;
  const targetEnd = timing.endDateTime;
  const minWindowDate = getISTDateString(targetStart.getTime() - 2 * 86_400_000);
  const maxWindowDate = getISTDateString(targetEnd.getTime() + 2 * 86_400_000);

  const [{ data: existingLogs }, opLogsRes] = await Promise.all([
    supabase
      .from("machine_hour_logs")
      .select("id, shift, start_time, end_time, log_date, end_date, start_datetime, end_datetime")
      .eq("machine_id", params.machineId)
      .gte("log_date", minWindowDate)
      .lte("log_date", maxWindowDate)
      .order("start_datetime", { ascending: true }),
    params.operatorId
      ? supabase
          .from("machine_hour_logs")
          .select("id, shift, start_time, end_time, log_date, end_date, start_datetime, end_datetime, machine_id, machines(machine_id)")
          .eq("operator_id", params.operatorId)
          .neq("machine_id", params.machineId)
          .gte("log_date", minWindowDate)
          .lte("log_date", maxWindowDate)
          .order("start_datetime", { ascending: true })
      : Promise.resolve({ data: null }),
  ]);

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
            errorMessage: `This machine already has a shift (${exRangeFormatted}) overlapping ${timing.resolvedRangeFormatted}.`,
          };
        }
      }
    }
  }

  // 2. Evaluate cross-machine overlap for the same operator (already fetched concurrently above)
  if (params.operatorId) {
    const opLogs = opLogsRes?.data;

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
              errorMessage: `Operator shift overlap: Operator is already logged on ${machineName} (${exRangeFormatted}).`,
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

function formatOperatorShiftError(
  error: unknown,
  context?: OperationalErrorContext
): { success: false; error: string; errorTitle: string; errorCode?: string } {
  const parsed = parseOperationalErrorMessage(error, context);
  return {
    success: false,
    error: parsed.message,
    errorTitle: parsed.title,
    errorCode: parsed.code,
  };
}

function shiftInputError(
  title: string,
  error: string,
  errorCode?: string
): { success: false; error: string; errorTitle: string; errorCode?: string } {
  return { success: false, error, errorTitle: title, errorCode };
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
}): Promise<{
  success: boolean;
  data?: unknown;
  error?: string;
  errorTitle?: string;
  errorCode?: string;
}> {
  // SECURITY (F04): Require authenticated user with appropriate role for hour log submission
  const user = await getCurrentUser();
  if (!user) return shiftInputError("Session Expired", "Your session has expired. Sign in again to submit this shift.", "UNAUTHORIZED");
  const userRole = (user.role || "").toLowerCase().trim().replace(/[\s-]/g, "_");
  if (!["operator", "manager", "admin", "super_admin", "supervisor", "site_supervisor"].includes(userRole)) {
    return shiftInputError("Access Denied", "You do not have permission to submit shift logs.", "UNAUTHORIZED");
  }

  // Assisted Entry Guard:
  // - Managers, admins, super_admins can enter logs for any operator.
  // - Supervisors can ONLY enter shift logs for operators who come under their supervision.
  const isAssisted = Boolean(payload.operatorId && payload.operatorId !== user.id);
  if (isAssisted) {
    if (!["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(userRole)) {
      return shiftInputError("Access Denied", "You do not have permission to enter logs for another operator.", "UNAUTHORIZED");
    }
    if (userRole === "supervisor" || userRole === "site_supervisor") {
      const isUnderSupervisor = await isOperatorUnderSupervisor(user.id, payload.operatorId!, payload.machineId);
      if (!isUnderSupervisor) {
        return shiftInputError(
          "Supervisor Scope",
          "You can only enter shifts for operators under your supervision.",
          "SUPERVISOR_SCOPE"
        );
      }
    }
  } else if (userRole !== "operator" && !["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(userRole)) {
    return shiftInputError("Access Denied", "You do not have permission to enter machine shift logs.", "UNAUTHORIZED");
  }

  // Schema Validation (Stage 2: validate)
  const parsed = SubmitHourLogSchema.safeParse(payload);
  if (!parsed.success) {
    const firstIssueMsg = parsed.error.issues[0]?.message || "Check the shift details and try again.";
    return formatOperatorShiftError(new Error(firstIssueMsg), {
      logDate: payload.startDate || payload.logDate,
      startTime: payload.startTime,
      endTime: payload.endTime,
      shiftCode: payload.shiftCode,
      startMeter: payload.startMeter,
      endMeter: payload.endMeter,
    });
  }

  // Replay Attack Protection Guard
  const idempotency = await checkAndStoreIdempotencyKey({
    userId: user.id,
    actionName: "submitOperatorHourLogAction",
    idempotencyKey: payload.idempotencyKey,
    payload,
  });

  if (idempotency.isDuplicate) {
    return idempotency.cachedResult as {
      success: boolean;
      data?: unknown;
      error?: string;
      errorTitle?: string;
      errorCode?: string;
    };
  }

  if (idempotency.isProcessing) {
    return shiftInputError("Please Wait", idempotency.error || "This shift is already being submitted. Wait a moment and try again.", "SUBMISSION_IN_PROGRESS");
  }

  const currentIdempotencyKey = idempotency.idempotencyKey;
  const currentExecutionToken = idempotency.executionToken;

  // BUG-OP-01: Strict Start & End Meter Validation Guard
  if (payload.startMeter === undefined || payload.startMeter === null || isNaN(payload.startMeter) || payload.startMeter < 0) {
    await failIdempotencyKey(currentIdempotencyKey);
    return shiftInputError("Meter Reading Required", "Enter a start meter reading of zero or more.", "INVALID_METER");
  }

  if (payload.endMeter === undefined || payload.endMeter === null || isNaN(payload.endMeter) || payload.endMeter < 0) {
    await failIdempotencyKey(currentIdempotencyKey);
    return shiftInputError("Meter Reading Required", "Enter an end meter reading of zero or more.", "INVALID_METER");
  }

  const startMtr = payload.startMeter;
  const endMtr = payload.endMeter;

  if (endMtr < startMtr) {
    await failIdempotencyKey(currentIdempotencyKey);
    return shiftInputError("Meter Reading Error", "End meter cannot be lower than start meter.", "METER_REGRESSION");
  }

  if (endMtr - startMtr > 24) {
    await failIdempotencyKey(currentIdempotencyKey);
    return shiftInputError("Too Many Hours", "A single shift cannot exceed 24 hours.", "EXCESS_HOURS");
  }

  const supabase = createSupabaseAdminClient();
  const effectiveCondition = payload.isBreakdown ? "breakdown" : (payload.machineCondition || "good");
  const todayDate = getISTDateString();
  const effectiveStartDate = payload.startDate || payload.logDate || todayDate;

  // Resolve target operator: managers & admins can log on behalf of an operator, otherwise defaults to current user
  const targetOperatorId = (["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(userRole) && payload.operatorId)
    ? payload.operatorId
    : user.id;

  // Validate custom logDate within allowed 7-day IST window
  if (effectiveStartDate) {
    const diffDays = getCalendarDateDiffDaysIST(effectiveStartDate);
    if (diffDays !== null) {
      // Security check: only Super Admin, Admin, or Manager can log dates older than 7 days
      if (diffDays < 0) {
        await failIdempotencyKey(currentIdempotencyKey);
        return shiftInputError("Future Date Not Allowed", "Future shifts cannot be entered.", "FUTURE_DATE");
      }
      if (!isManagerOrAbove(userRole) && diffDays > 7) {
        await failIdempotencyKey(currentIdempotencyKey);
        return shiftInputError("Date Not Allowed", "Shift logs can only be entered up to 7 days back.", "DATE_OUT_OF_RANGE");
      }
    }
  }

  // Parallelize machine + active operator assignment metadata fetch in a single network wave
  let targetClientId = payload.clientId || null;
  let targetLocation = payload.location?.trim() || null;
  let activeAssignments: Array<{ id: string; shift_code: string | null }> | null = null;
  let mData: { machine_id: string | null; status: string; health_status: string | null; client_id: string | null; hour_meter: number | null } | null = null;
  let isVariableClient = false;
  let isVariableMachine = false;

  try {
    let assignmentsQuery = supabase
      .from("operator_machine_assignments")
      .select("id, shift_code")
      .eq("machine_id", payload.machineId)
      .eq("operator_id", targetOperatorId)
      .lte("valid_from", effectiveStartDate)
      .or(`valid_to.is.null,valid_to.gte.${effectiveStartDate}`);

    if (effectiveStartDate >= todayDate) {
      assignmentsQuery = assignmentsQuery.eq("is_active", true);
    }

    const [machineRes, assignmentsRes] = await Promise.all([
      supabase
        .from("machines")
        .select("machine_id, status, health_status, client_id, hour_meter, clients(id, shift_type, machine_type)")
        .eq("id", payload.machineId)
        .single(),
      assignmentsQuery,
    ]);

    mData = machineRes.data;
    activeAssignments = assignmentsRes.data;

    if (mData) {
      if (mData.status === "inactive" || mData.health_status === "under_maintenance" || ["maintenance", "decommissioned"].includes(mData.status)) {
        await failIdempotencyKey(currentIdempotencyKey);
        return {
          success: false,
          error: "This equipment is under maintenance or inactive.",
          errorTitle: "Equipment Unavailable",
          errorCode: "EQUIPMENT_UNAVAILABLE",
        };
      }

      if (mData.client_id && payload.clientId && payload.clientId !== mData.client_id) {
        await failIdempotencyKey(currentIdempotencyKey);
        return {
          success: false,
          error: "This equipment is not assigned to the selected client.",
          errorTitle: "Wrong Client Site",
          errorCode: "CLIENT_MISMATCH",
        };
      }

      if (mData.client_id && !targetClientId) {
        targetClientId = mData.client_id;
      }

      const clientObj = Array.isArray((mData as any).clients) ? (mData as any).clients[0] : (mData as any).clients;
      if (clientObj?.shift_type === "variable") {
        isVariableClient = true;
      }
      if (clientObj?.machine_type === "variable") {
        isVariableMachine = true;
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
      return shiftInputError(
        "Standby Reason Required",
        "Select a reason why the equipment was idle before submitting.",
        "STANDBY_REASON_REQUIRED"
      );
    }

    if (startMtr !== endMtr) {
      await failIdempotencyKey(currentIdempotencyKey);
      return shiftInputError(
        "Invalid Standby Meter",
        "Start and end meter readings must be the same for standby.",
        "STANDBY_METER_MISMATCH"
      );
    }

    if (effectiveStartDate > getISTDateString()) {
      await failIdempotencyKey(currentIdempotencyKey);
      return shiftInputError("Future Date Not Allowed", "Standby can only be recorded for today or a past date.", "FUTURE_DATE");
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
    const computed = computeShiftTiming({
      startDate: effectiveStartDate,
      startTime: payload.startTime,
      endDate: payload.endDate,
      endTime: payload.endTime,
      manualOvertime: safeOvertime,
    });

    if (!computed.isValid || !computed.startDateTime || !computed.endDateTime) {
      await failIdempotencyKey(currentIdempotencyKey);
      return shiftInputError("Invalid Shift Time", computed.errorMessage || "End time must be after start time.", "INVALID_SHIFT_TIME");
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

    // Fast synchronous Future Shift End Guard before touching RPC
    if (isShiftEndInFuture(timing.endDateTime, 1)) {
      await failIdempotencyKey(currentIdempotencyKey);
      return shiftInputError("Shift In Progress", "This shift has not ended yet. Submit the log after the shift ends.", "SHIFT_IN_PROGRESS");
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
        return shiftInputError("Invalid Breakdown Time", bkdStats.errorMessage || "Check the breakdown start and end times.", "INVALID_BREAKDOWN");
      }
      effectiveBreakdownDuration = bkdStats.fullBreakdownString;
      effectiveBreakdownHours = bkdStats.durationDecimalHours;
      effectiveBreakdownStartTime = formatTo12Hour(payload.breakdownStartTime) || payload.breakdownStartTime;
      effectiveBreakdownEndTime = formatTo12Hour(payload.breakdownEndTime) || payload.breakdownEndTime;

      const totalShiftHours = timing.durationHours + (safeOvertime && safeOvertime > 0 ? safeOvertime : 0);
      if (effectiveBreakdownHours > totalShiftHours) {
        await failIdempotencyKey(currentIdempotencyKey);
        return shiftInputError(
          "Breakdown Too Long",
          "Breakdown time cannot be longer than the shift.",
          "BREAKDOWN_TOO_LONG"
        );
      }
    } else {
      await failIdempotencyKey(currentIdempotencyKey);
      return shiftInputError("Breakdown Time Required", "Enter both the breakdown start and end times.", "INVALID_BREAKDOWN");
    }
  }

  const effectiveBreakdown = !isStandbyEntry && Boolean(payload.isBreakdown ?? (effectiveCondition === "breakdown"));
  // Never store non-breakdown / standby HMR remarks in machine_hour_logs.remarks
  const finalRemarks = effectiveBreakdown ? (payload.remarks?.trim() || "") : "";

  let rpcSucceeded = false;
  let resultData: unknown = null;

  // Resolve shift-matched assignment ID (never cross-link Shift A assignment onto a Shift B log)
  const normalizedRequestedShift = (payload.shiftCode || payload.shift || "").replace(/^shift\s*/i, "").trim().toUpperCase();
  const matchedAssignment = payload.assignmentId
    ? activeAssignments?.find((a: any) =>
        a.id === payload.assignmentId &&
        (isVariableClient || !a.shift_code || a.shift_code.replace(/^shift\s*/i, "").trim().toUpperCase() === normalizedRequestedShift)
      )
    : activeAssignments?.find((a: any) =>
        isVariableClient
          ? true
          : Boolean(a.shift_code && a.shift_code.replace(/^shift\s*/i, "").trim().toUpperCase() === normalizedRequestedShift)
      );
  const resolvedAssignmentId =
    matchedAssignment?.id ||
    (isVariableClient || isVariableMachine ? activeAssignments?.[0]?.id : null) ||
    null;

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
      const rpcErrMsg = (rpcError.message || "").toLowerCase();
      const isMissingRpcDefect =
        rpcError.code === "42883" ||
        rpcError.code === "PGRST202" ||
        rpcError.code === "PGRST203" ||
        rpcErrMsg.includes("could not find the function") ||
        rpcErrMsg.includes("schema cache");

      if (!isMissingRpcDefect) {
        console.warn("RPC validation error in submit_operator_hour_log_atomic:", rpcError);
        await failIdempotencyKey(currentIdempotencyKey);
        return formatOperatorShiftError(rpcError, {
          logDate: timing.resolvedStartDate,
          startTime: payload.startTime,
          endTime: payload.endTime,
          shiftCode: payload.shiftCode,
          machineCode: mData?.machine_id ?? undefined,
          startMeter: startMtr,
          endMeter: endMtr,
          assignedShifts: (activeAssignments || [])
            .map((a) => a.shift_code)
            .filter((c): c is string => Boolean(c)),
        });
      }

      // For known RPC defects (such as PGRST203 function overload or unmigrated column mismatch):
      // Log warning and seamlessly execute resilient transactional fallback
      console.warn("RPC submit_operator_hour_log_atomic failed, executing resilient fallback:", rpcError.message);
    }
  } catch (rpcEx: any) {
    console.warn("Exception calling submit_operator_hour_log_atomic, executing fallback:", rpcEx?.message);
  }

  // Resilient Fallback Path: Guarantees 100% successful log registration & status update if RPC fell back
  if (!rpcSucceeded) {
    if (!isStandbyEntry) {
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
        return formatOperatorShiftError(
          new Error(overlapCheck.errorMessage || "Shift time overlap detected."),
          {
            logDate: timing.resolvedStartDate,
            startTime: payload.startTime,
            endTime: payload.endTime,
            shiftCode: payload.shiftCode,
            machineCode: mData?.machine_id ?? undefined,
            startMeter: startMtr,
            endMeter: endMtr,
            assignedShifts: (activeAssignments || [])
              .map((a) => a.shift_code)
              .filter((c): c is string => Boolean(c)),
          }
        );
      }
    }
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
      return formatOperatorShiftError(logError, {
        logDate: timing.resolvedStartDate,
        startTime: payload.startTime,
        endTime: payload.endTime,
        shiftCode: payload.shiftCode,
        machineCode: mData?.machine_id ?? undefined,
        startMeter: startMtr,
        endMeter: endMtr,
        assignedShifts: (activeAssignments || [])
          .map((a) => a.shift_code)
          .filter((c): c is string => Boolean(c)),
      });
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
  machineId?: string;
  operatorId?: string;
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
}): Promise<{ success: boolean; error?: string; errorTitle?: string; errorCode?: string; data?: any }> {
  const user = await getCurrentUser();
  if (!user) {
    return shiftInputError("Session Expired", "Sign in again to edit this shift.", "UNAUTHORIZED");
  }

  if (!isManagerOrAbove(user.role)) {
    return shiftInputError(
      "Management Access Required",
      "Only Super Admin, Admin, or Manager can edit submitted shift logs.",
      "FORBIDDEN_ADMIN_ONLY"
    );
  }

  if (!payload.logId || !isValidUuid(payload.logId)) {
    return shiftInputError("Invalid Log ID", "Invalid shift log reference.", "INVALID_INPUT");
  }

  if (payload.machineId && !isValidUuid(payload.machineId)) {
    return shiftInputError("Invalid Machine ID", "Select a valid machine.", "INVALID_INPUT");
  }

  if (payload.operatorId && !isValidUuid(payload.operatorId)) {
    return shiftInputError("Invalid Operator ID", "Select a valid operator.", "INVALID_INPUT");
  }

  const parsedPayload = UpdateHourLogSchema.safeParse(payload);
  if (!parsedPayload.success) {
    return shiftInputError(
      "Invalid Shift Details",
      parsedPayload.error.issues[0]?.message || "Check the shift entry fields and try again.",
      "INVALID_INPUT"
    );
  }

  const supabaseAdmin = createSupabaseAdminClient();
  const { data: existingLog, error: lookupError } = await supabaseAdmin
    .from("machine_hour_logs")
    .select(
      "id, machine_id, operator_id, client_id, log_date, end_date, start_time, end_time, start_meter, end_meter, overtime_hours, is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration, breakdown_hours, shift, shift_code, machine_condition, location, remarks, is_standby"
    )
    .eq("id", payload.logId)
    .maybeSingle();

  if (lookupError || !existingLog) {
    return shiftInputError("Log Not Found", "Shift log entry not found.", "LOG_NOT_FOUND");
  }

  const targetMachineId = payload.machineId || existingLog.machine_id;
  const startMtr = payload.startMeter !== undefined ? Number(payload.startMeter) : Number(existingLog.start_meter ?? 0);
  const endMtr = payload.endMeter !== undefined ? Number(payload.endMeter) : Number(existingLog.end_meter ?? startMtr);

  if (isNaN(startMtr) || isNaN(endMtr) || startMtr < 0 || endMtr < 0) {
    return shiftInputError("Meter Reading Error", "Hour meter readings cannot be negative.", "INVALID_METER");
  }
  if (endMtr < startMtr) {
    return shiftInputError("Meter Reading Error", `End meter (${endMtr}) cannot be lower than start meter (${startMtr}).`, "METER_REGRESSION");
  }
  if (endMtr - startMtr > 24) {
    return shiftInputError("Too Many Hours", "A single shift cannot exceed 24 hours.", "EXCESS_HOURS");
  }

  const effectiveStartDate = (payload.startDate || existingLog.log_date || getISTDateString()).split("T")[0];
  const effectiveStartTime = payload.startTime || formatTo12Hour(existingLog.start_time) || "08:00 AM";
  const effectiveEndTime = payload.endTime || formatTo12Hour(existingLog.end_time) || "04:00 PM";
  const safeOt =
    payload.overtimeHours !== undefined && !isNaN(Number(payload.overtimeHours))
      ? Math.min(Math.max(0, Number(payload.overtimeHours)), 16.0)
      : Number(existingLog.overtime_hours ?? 0);

  const computed = computeShiftTiming({
    startDate: effectiveStartDate,
    startTime: effectiveStartTime,
    endDate: payload.endDate,
    endTime: effectiveEndTime,
    manualOvertime: safeOt,
  });

  if (!computed.isValid || !computed.startDateTime || !computed.endDateTime) {
    return formatOperatorShiftError(new Error(computed.errorMessage || "End time must be after start time."), {
      logDate: effectiveStartDate,
      startTime: effectiveStartTime,
      endTime: effectiveEndTime,
      shiftCode: payload.shiftCode ?? existingLog.shift_code ?? undefined,
      startMeter: startMtr,
      endMeter: endMtr,
    });
  }

  if (isShiftEndInFuture(computed.endDateTime, 1)) {
    return shiftInputError("Shift In Progress", "This shift has not ended yet. Save after the shift ends.", "SHIFT_IN_PROGRESS");
  }

  const effectiveIsBreakdown = payload.isBreakdown ?? Boolean(existingLog.is_breakdown);
  let effectiveBreakdownStartTime: string | null = null;
  let effectiveBreakdownEndTime: string | null = null;
  let effectiveBreakdownDuration: string | null = null;
  let effectiveBreakdownHours = 0;

  if (effectiveIsBreakdown) {
    const rawBkdStart = payload.breakdownStartTime || formatTo12Hour(existingLog.breakdown_start_time) || "";
    const rawBkdEnd = payload.breakdownEndTime || formatTo12Hour(existingLog.breakdown_end_time) || "";
    if (!rawBkdStart || !rawBkdEnd) {
      return shiftInputError("Breakdown Time Required", "Enter both the breakdown start and end times.", "INVALID_BREAKDOWN");
    }
    const bkdStats = computeBreakdownDuration(rawBkdStart, rawBkdEnd);
    if (!bkdStats.isValid) {
      return shiftInputError("Invalid Breakdown Time", bkdStats.errorMessage || "Check the breakdown start and end times.", "INVALID_BREAKDOWN");
    }
    effectiveBreakdownStartTime = formatTo12Hour(rawBkdStart) || rawBkdStart;
    effectiveBreakdownEndTime = formatTo12Hour(rawBkdEnd) || rawBkdEnd;
    effectiveBreakdownDuration = payload.breakdownDuration || bkdStats.fullBreakdownString;
    effectiveBreakdownHours = payload.breakdownHours ?? bkdStats.durationDecimalHours;

    const totalShiftHours = computed.durationHours + (safeOt > 0 ? safeOt : 0);
    if (effectiveBreakdownHours > totalShiftHours) {
      return shiftInputError("Breakdown Too Long", "Breakdown time cannot be longer than the shift.", "BREAKDOWN_TOO_LONG");
    }
  }

  // Never store non-breakdown / standby HMR remarks in machine_hour_logs.remarks
  const finalRemarks =
    !Boolean(existingLog.is_standby) && effectiveIsBreakdown
      ? payload.remarks !== undefined
        ? payload.remarks?.trim() || null
        : existingLog.remarks?.trim() || null
      : null;
  const supabaseUser = await createSupabaseServerClient();

  const { data: rpcResult, error: rpcError } = await supabaseUser.rpc("admin_edit_shift_hour_log", {
    p_log_id: payload.logId,
    p_machine_id: targetMachineId,
    p_log_date: computed.resolvedStartDate,
    p_end_date: computed.resolvedEndDate,
    p_start_datetime: computed.startDateTime.toISOString(),
    p_end_datetime: computed.endDateTime.toISOString(),
    p_start_meter: startMtr,
    p_end_meter: endMtr,
    p_start_time: effectiveStartTime,
    p_end_time: effectiveEndTime,
    p_overtime_hours: computed.overtimeHours,
    p_normal_working_hours: computed.normalWorkingHours,
    p_shift_code: payload.shiftCode ?? existingLog.shift_code ?? null,
    p_shift: payload.shiftCode
      ? `Shift ${payload.shiftCode.replace(/^shift\s*/i, "")}`
      : (payload.shift ?? existingLog.shift ?? null),
    p_is_breakdown: effectiveIsBreakdown,
    p_breakdown_start_time: effectiveBreakdownStartTime,
    p_breakdown_end_time: effectiveBreakdownEndTime,
    p_breakdown_duration: effectiveBreakdownDuration,
    p_breakdown_hours: effectiveBreakdownHours,
    p_machine_condition: effectiveIsBreakdown ? "breakdown" : (payload.machineCondition === "breakdown" ? "good" : (payload.machineCondition ?? "good")),
    p_location: payload.location ?? existingLog.location ?? null,
    p_remarks: finalRemarks,
    p_actor_id: user.id,
    p_operator_id: payload.operatorId ?? null,
  });

  if (rpcError || !(rpcResult as { success?: boolean } | null)?.success) {
    return formatOperatorShiftError(rpcError || new Error("Failed to update shift log."), {
      logDate: computed.resolvedStartDate,
      startTime: effectiveStartTime,
      endTime: effectiveEndTime,
      shiftCode: payload.shiftCode ?? existingLog.shift_code ?? undefined,
      startMeter: startMtr,
      endMeter: endMtr,
    });
  }

  const updated = rpcResult as Record<string, any>;

  revalidateTag(CACHE_TAGS.machines, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
  revalidateTag(TAGS.operationsLogs, { expire: 0 });
  revalidateTag(TAGS.operations, { expire: 0 });
  revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
  if (existingLog.machine_id) revalidateTag(TAGS.machineOperations(existingLog.machine_id), { expire: 0 });
  if (updated.machine_id && updated.machine_id !== existingLog.machine_id) {
    revalidateTag(TAGS.machineOperations(updated.machine_id), { expire: 0 });
  }
  if (existingLog.client_id) revalidateTag(TAGS.clientOperations(existingLog.client_id), { expire: 0 });
  if (updated.client_id && updated.client_id !== existingLog.client_id) {
    revalidateTag(TAGS.clientOperations(updated.client_id), { expire: 0 });
  }
  if (existingLog.operator_id) {
    revalidateTag(TAGS.operatorOperations(existingLog.operator_id), { expire: 0 });
    revalidateTag(`operator-entry:${existingLog.operator_id}`, { expire: 0 });
    revalidateTag(TAGS.dashboardOperator(existingLog.operator_id), { expire: 0 });
  }
  if (updated.operator_id && updated.operator_id !== existingLog.operator_id) {
    revalidateTag(TAGS.operatorOperations(updated.operator_id), { expire: 0 });
    revalidateTag(`operator-entry:${updated.operator_id}`, { expire: 0 });
    revalidateTag(TAGS.dashboardOperator(updated.operator_id), { expire: 0 });
  }

  revalidatePath("/operations");
  revalidatePath("/operations", "page");
  revalidatePath("/running-logs");
  revalidatePath("/machines");
  revalidatePath("/dashboard");
  revalidatePath("/attendance");
  revalidatePath("/payroll");

  return { success: true, data: updated };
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

  if (user.role !== "super_admin") {
    return {
      success: false,
      error: "Permission denied. Only Super Admin is authorized to delete running hour logs.",
    };
  }

  if (!payload?.logId || !isValidUuid(payload.logId)) {
    return { success: false, error: "Invalid log ID." };
  }

  const supabaseUser = await createSupabaseServerClient();
  const { data: rpcRes, error: rpcError } = await supabaseUser.rpc("delete_machine_hour_log", {
    p_log_id: payload.logId,
  });

  if (rpcError) {
    return { success: false, error: rpcError.message || "Failed to delete running hour log." };
  }
  if (rpcRes && rpcRes.success === false) {
    return { success: false, error: rpcRes.error || "Failed to delete running hour log." };
  }

  revalidateTag(CACHE_TAGS.operations, { expire: 0 });
  revalidateTag(CACHE_TAGS.machines, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
  revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
  revalidateTag(TAGS.attendance, { expire: 0 });
  if (rpcRes?.machine_id) {
    revalidateTag(TAGS.machineDetail(rpcRes.machine_id), "max");
  }
  revalidatePath("/operations");
  revalidatePath("/running-logs");
  revalidatePath("/machines");
  revalidatePath("/dashboard");
  revalidatePath("/attendance");
  revalidatePath("/payroll");

  return { success: true, data: rpcRes };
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
    revalidateTag(CACHE_TAGS.machines, { expire: 0 });
    revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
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

  revalidateTag(CACHE_TAGS.machines, { expire: 0 });
  revalidateTag(CACHE_TAGS.operations, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
  revalidateTag(CACHE_TAGS.machineDetail(payload.machineId), { expire: 0 });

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

  revalidateTag(CACHE_TAGS.machines, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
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

  const cleanName = (payload?.fullName || "").trim();
  const cleanPhone = (payload?.phone || "").trim();
  const cleanDigits = cleanPhone.replace(/\D/g, "");
  const cleanSalary = Number(payload?.salary);
  if (cleanName.length < 2 || cleanName.length > 120) {
    return { success: false, error: "Full name must be between 2 and 120 characters." };
  }
  if (cleanDigits.length < 10 || cleanDigits.length > 15) {
    return { success: false, error: "Valid phone number is required." };
  }
  if (!Number.isFinite(cleanSalary) || cleanSalary <= 0) {
    return { success: false, error: "Monthly salary must be greater than 0." };
  }

  const supabase = createSupabaseAdminClient();
  const email = payload.email?.trim().toLowerCase() || `operator_${Date.now()}_${crypto.randomInt(1000, 9999)}@reachinternation.co.in`;
  const temporaryPassword = crypto.randomBytes(16).toString("hex") + "A1!";

  // 1. Create auth user entry
  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    email,
    password: temporaryPassword,
    email_confirm: true,
    user_metadata: {
      full_name: cleanName,
      role: "operator",
    },
    app_metadata: {
      role: "operator",
    },
  });

  if (authError || !authData.user) {
    return { success: false, error: authError?.message || "Failed to create authentication user." };
  }

  // 2. Insert into public.users with active status
  const monthlySalary = cleanSalary;
  const supervisorId = user.role === "supervisor" ? user.id : null;
  const { error: userError } = await supabase.from("users").insert({
    id: authData.user.id,
    email,
    full_name: cleanName,
    phone: cleanPhone,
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

  await logAudit({
    user_id: user.id,
    action: "operator.hired",
    entity_type: "user",
    entity_id: authData.user.id,
    metadata: { operatorName: cleanName, phone: cleanPhone, salary: monthlySalary },
  });

  revalidateTag(CACHE_TAGS.users, { expire: 0 });
  revalidateTag(CACHE_TAGS.operations, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboardKpis, { expire: 0 });

  return { success: true, data: { id: authData.user.id, email } };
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

  revalidateTag(CACHE_TAGS.machines, { expire: 0 });
  revalidateTag(CACHE_TAGS.dashboard, { expire: 0 });
  return { success: true, data: { machineId: payload.machineId } };
}

interface GetOperationsExportLogsParams {
  viewMode: "all" | "machine" | "client" | "operator";
  entityId?: string;
  clientId?: string;
  clientName?: string;
  machineId?: string;
  operatorId?: string;
  site?: string;
  clientMachineId?: string;
  month?: string; // "all", "today", "yesterday", "week", "01".."12", "custom"
  customStartDate?: string;
  customEndDate?: string;
  search?: string;
  condition?: "all" | "normal" | "breakdown";
  sort?: "date-asc" | "date-desc";
}

/**
 * Compatibility wrapper for print preview and bounded Excel exports.
 * Delegates filtering, counting, and single-query batching to
 * `@/lib/operations/export-filters` without running 3-table pre-queries.
 * Bulk CSV downloads stream directly from `/api/operations/export`.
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
    }

    // RLS-bound client: the manual predicates below are defence in depth, but the
    // database is the enforcement layer for supervisor/operator scope.
    const supabase = await createSupabaseServerClient();

    // Resolve legacy clientName lookups only if no UUID was provided in client view.
    let resolvedClientId = params.clientId;
    if (!resolvedClientId && params.viewMode === "client") {
      if (params.entityId && isValidUuid(params.entityId)) {
        resolvedClientId = params.entityId;
      } else if (params.clientName || (params.entityId && params.entityId !== "all")) {
        const searchName = normalizeOperationsSearchTerm(params.clientName || params.entityId!);
        if (searchName) {
          const pattern = operationsSearchPattern(searchName);
          const clientRes = await supabase
            .from("clients")
            .select("id, company_name")
            .or(`company_name.ilike.${pattern},code.ilike.${pattern}`)
            .limit(1)
            .maybeSingle();
          if (clientRes.data) {
            resolvedClientId = clientRes.data.id;
          }
        }
      }
    }

    const parsedQuery = OperationsExportQuerySchema.safeParse({
      viewMode: params.viewMode,
      entityId: params.entityId,
      clientId: resolvedClientId,
      clientName: params.clientName,
      machineId: params.machineId,
      operatorId: params.operatorId,
      site: params.site,
      clientMachineId: params.clientMachineId,
      month: params.month || "all",
      customStartDate: params.customStartDate,
      customEndDate: params.customEndDate,
      search: params.search,
      condition: params.condition || "all",
      sort: params.sort === "date-desc" ? "date-desc" : "date-asc",
    });

    if (!parsedQuery.success) {
      return {
        success: false,
        error: parsedQuery.error.issues[0]?.message ?? "Invalid export parameters",
      };
    }

    const actor = { userId: user.id, role: userRole || "" };
    const sortAsc = parsedQuery.data.sort === "date-asc";

    const totalMatchingCount = await countOperationsExportRows(
      supabase,
      parsedQuery.data,
      actor
    );

    const rawLogs: Record<string, unknown>[] = [];
    let cursor: OperationsExportCursor | null = null;
    while (rawLogs.length < OPERATIONS_EXPORT_PREVIEW_ROWS) {
      const remaining = OPERATIONS_EXPORT_PREVIEW_ROWS - rawLogs.length;
      const batch = await fetchOperationsExportBatch(
        supabase,
        parsedQuery.data,
        actor,
        {
          limit: Math.min(OPERATIONS_EXPORT_BATCH_SIZE, remaining),
          ascending: sortAsc,
          cursor,
        }
      );
      if (batch.length === 0) break;
      for (const row of batch) {
        rawLogs.push(normalizeExportLogRecord(row));
      }
      const last = batch[batch.length - 1];
      cursor = {
        logDate: String(last.log_date),
        createdAt: String(last.created_at),
        id: String(last.id),
      };
      if (batch.length < OPERATIONS_EXPORT_BATCH_SIZE) break;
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
      totalCount: totalMatchingCount,
      previewCount: formattedLogs.length,
      truncated: totalMatchingCount > formattedLogs.length,
      maxPreviewRows: OPERATIONS_EXPORT_PREVIEW_ROWS,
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
    const supabase = await createSupabaseServerClient();
    const rawLogs = await fetchHourLogsResiliently(supabase as any, { operatorId: user.id, limit });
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
 * Reads are served exclusively from the tag-invalidated data layer: there is no
 * cache-bypass argument, so an action call can never defeat `unstable_cache`.
 * Filtering is resolved server-side by the paginated RPC (date/filters/page).
 */
export async function getTodayShiftMonitorAction(
  logDate?: string,
  search?: string,
  clientId?: string,
  shiftCode?: string,
  sort?: string,
  endDate?: string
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
      endDate || undefined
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

    revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
    revalidateTag(TAGS.machinesList, { expire: 0 });
    revalidateTag(TAGS.machinesKpis, { expire: 0 });
    revalidateTag(TAGS.machines, { expire: 0 });
    revalidateTag(TAGS.machineDetail(machineId), { expire: 0 });
    revalidateTag(TAGS.dashboard, { expire: 0 });
    revalidateTag(TAGS.dashboardKpis, { expire: 0 });
    const activatedClientId =
      typeof (rpcRes as any)?.client_id === "string" ? (rpcRes as any).client_id : null;
    if (activatedClientId) {
      revalidateTag(TAGS.clientDetail(activatedClientId), { expire: 0 });
    } else {
      const { data: machRow } = await supabaseAdmin
        .from("machines")
        .select("client_id")
        .eq("id", machineId)
        .maybeSingle();
      if (machRow?.client_id) {
        revalidateTag(TAGS.clientDetail(machRow.client_id), { expire: 0 });
      }
    }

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
    const { fetchOperatorEntryContextFromDb } = await import("@/lib/queries/operator-entry");
    const context = await fetchOperatorEntryContextFromDb(targetId, targetDate, machineId);
    return { success: true, data: context };
  } catch (err: any) {
    console.error("[getOperatorEntryContextAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to fetch operator entry context" };
  }
}

/**
 * Server action: single-roundtrip chronological HMR neighbor & bounds resolution
 * (+ optional cross-machine operator overlap logs within +/- 1 day).
 */
export async function getMachineHmrBoundsAction(params: {
  machineId: string;
  logDate?: string | null;
  startTime?: string | null;
  shiftCode?: string | null;
  excludeLogId?: string | null;
  operatorId?: string | null;
}): Promise<{
  success: boolean;
  bounds?: import("@reachinternational/types").MachineHmrBounds | null;
  operatorOverlapLogs?: Array<Record<string, unknown>>;
  error?: string;
}> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Unauthorized" };

  if (!params.machineId || !isValidUuid(params.machineId)) {
    return { success: false, error: "Invalid machine ID" };
  }
  if (params.excludeLogId && !isValidUuid(params.excludeLogId)) {
    return { success: false, error: "Invalid log ID" };
  }
  if (params.operatorId && !isValidUuid(params.operatorId)) {
    return { success: false, error: "Invalid operator ID" };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const targetDate = (params.logDate || getISTDateString()).split("T")[0];
    const prevDate = addDaysToDateStr(targetDate, -1);
    const nextDate = addDaysToDateStr(targetDate, 1);

    const boundsPromise = supabase.rpc("get_machine_hmr_bounds", {
      p_machine_id: params.machineId,
      p_target_date: targetDate,
      p_start_time: params.startTime?.trim() || null,
      p_shift_code: params.shiftCode?.trim() || null,
      p_exclude_log_id: params.excludeLogId || null,
    });

    const opOverlapPromise = params.operatorId
      ? supabase
          .from("machine_hour_logs")
          .select(
            "id, machine_id, shift_code, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date, is_active_slot, machine:machines(machine_id)"
          )
          .eq("operator_id", params.operatorId)
          .neq("machine_id", params.machineId)
          .neq("is_active_slot", false)
          .gte("log_date", prevDate)
          .lte("log_date", nextDate)
      : Promise.resolve({ data: [], error: null });

    const [boundsRes, opRes] = await Promise.all([boundsPromise, opOverlapPromise]);

    if (boundsRes.error) {
      return {
        success: false,
        error: boundsRes.error.message || "Failed to load machine HMR bounds",
      };
    }

    const opOverlapLogs = Array.isArray(opRes.data)
      ? (opRes.data as Array<Record<string, any>>).map((o) => ({
          ...o,
          machine_code: Array.isArray(o.machine) ? o.machine[0]?.machine_id : o.machine?.machine_id,
        }))
      : [];

    return {
      success: true,
      bounds: (boundsRes.data as import("@reachinternational/types").MachineHmrBounds | null) ?? null,
      operatorOverlapLogs: opOverlapLogs,
    };
  } catch (err: any) {
    console.error("[getMachineHmrBoundsAction] Exception:", err);
    return {
      success: false,
      error: err?.message || "Failed to load machine HMR bounds",
    };
  }
}

import type {
  FlaggedMachineLogReviewStatus,
  FlaggedMachineLogReviewsResponse,
} from "@reachinternational/types";

/**
 * Server Action: Fetch scoped cross-date flagged shift logs with chronological neighbor HMR bounds.
 */
export async function getFlaggedMachineLogReviewsAction(params?: {
  status?: FlaggedMachineLogReviewStatus | "all";
  machineId?: string | null;
  limit?: number;
}): Promise<{ success: boolean; data?: FlaggedMachineLogReviewsResponse; error?: string }> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Authentication required" };

  if (!isSupervisorOrAbove(user.role as any)) {
    return {
      success: false,
      error: "Unauthorized: only supervisors, managers and admins can view flagged reviews",
    };
  }

  const supabase = createSupabaseAdminClient();
  const status = params?.status ?? "flagged";
  const machineId = params?.machineId?.trim() || null;
  const limit = Math.min(Math.max(params?.limit ?? 100, 1), 200);

  try {
    const { data, error } = await supabase.rpc("get_flagged_machine_log_reviews", {
      p_actor_id: user.id,
      p_status: status,
      p_machine_id: machineId,
      p_limit: limit,
    });

    if (error) {
      console.error("[getFlaggedMachineLogReviewsAction] RPC error:", error);
      return { success: false, error: error.message || "Failed to fetch flagged reviews" };
    }

    const payload = (data ?? {}) as Partial<FlaggedMachineLogReviewsResponse>;
    return {
      success: true,
      data: {
        counts: payload.counts ?? { flagged: 0, approved: 0, rejected: 0, all: 0 },
        rows: Array.isArray(payload.rows) ? payload.rows : [],
      },
    };
  } catch (err: any) {
    console.error("[getFlaggedMachineLogReviewsAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to load flagged reviews" };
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

    revalidateTag(TAGS.todayShiftMonitor, { expire: 0 });
    revalidateTag(CACHE_TAGS.operations, { expire: 0 });
    revalidatePath("/operations");
    revalidatePath("/operations/logsheeteditor");

    return { success: true, data };
  } catch (err: any) {
    console.error("[reviewMachineLogAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to review log" };
  }
}

export async function setClientOperatingModelAction(
  clientId: string,
  model: { shiftType?: "fixed" | "variable"; machineType?: "fixed" | "variable" }
): Promise<{
  success: boolean;
  data?: { client_id?: string; shift_type?: "fixed" | "variable"; machine_type?: "fixed" | "variable" };
  error?: string;
}> {
  const user = await getCurrentUser();
  if (!user) return { success: false, error: "Authentication required" };

  const isAuthorized = isManagerOrAbove(user.role as any);
  if (!isAuthorized) {
    return { success: false, error: "Unauthorized: manager or admin role required" };
  }

  const parsed = SetClientOperatingModelSchema.safeParse({
    clientId,
    ...(model.shiftType ? { shiftType: model.shiftType } : {}),
    ...(model.machineType ? { machineType: model.machineType } : {}),
  });
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Invalid operating model input",
    };
  }

  const supabase = createSupabaseAdminClient();

  try {
    const { data, error } = await supabase.rpc("set_client_operating_model", {
      p_client_id: parsed.data.clientId,
      p_shift_type: parsed.data.shiftType ?? null,
      p_machine_type: parsed.data.machineType ?? null,
    });

    if (error) {
      console.error("[setClientOperatingModelAction] RPC error:", error);
      return { success: false, error: error.message || "Failed to update client operating model" };
    }

    await logAudit({
      user_id: user.id,
      action: "client.operating_model_updated",
      entity_type: "client",
      entity_id: parsed.data.clientId,
      details: {
        shift_type: parsed.data.shiftType,
        machine_type: parsed.data.machineType,
      },
    });

    updateTag(TAGS.clientDetail(parsed.data.clientId));
    updateTag(TAGS.clientsList);
    updateTag(TAGS.clientsKpis);
    updateTag(CACHE_TAGS.clients);
    updateTag(CACHE_TAGS.operations);
    updateTag(TAGS.operationsFilters);
    updateTag(TAGS.todayShiftMonitor);
    updateTag(TAGS.machines);
    revalidatePath("/clients");
    revalidatePath(`/clients/${parsed.data.clientId}`);
    revalidatePath("/operations");

    return { success: true, data };
  } catch (err: any) {
    console.error("[setClientOperatingModelAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to update client operating model" };
  }
}

/**
 * Server Action: Set client shift operating model ('fixed' | 'variable')
 * Automatically clears shift assignments when switched to variable.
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

    updateTag(TAGS.clientDetail(parsed.data.clientId));
    updateTag(TAGS.clientsList);
    updateTag(TAGS.clientsKpis);
    updateTag(CACHE_TAGS.clients);
    updateTag(CACHE_TAGS.operations);
    updateTag(TAGS.operationsFilters);
    updateTag(TAGS.todayShiftMonitor);
    revalidatePath("/clients");
    revalidatePath(`/clients/${parsed.data.clientId}`);
    revalidatePath("/operations");

    return { success: true, data };
  } catch (err: any) {
    console.error("[setClientShiftTypeAction] Exception:", err);
    return { success: false, error: err?.message || "Failed to update client shift type" };
  }
}




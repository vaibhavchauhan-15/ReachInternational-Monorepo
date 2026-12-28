"use client";

import React, { useState, useMemo, useCallback, useEffect } from "react";
import { Modal, Button, MotionCollapse, useRetainedValue } from "@/components/ui";
import { MachineSelect, type MachineSelectItem } from "@/components/ui/MachineSelect";
import { useToast } from "@/components/ui/Toast";
import { Trash2, AlertTriangle, Truck } from "lucide-react";
import type { MachineHourLog } from "@/lib/types/database";
import { isAdminRole } from "@reachinternational/permissions";
import {
  formatTo12Hour,
  formatDate,
  addDaysToDateStr,
  computeShiftTiming,
  computeBreakdownDuration,
  parseBreakdownString,
  checkCandidateMachineShiftOverlap,
  parseOperationalErrorMessage,
  type ShiftLogOverlapCandidate,
} from "@reachinternational/utils";
import { updateOperatorHourLogAction } from "@/app/actions/operators";
import { getAssignableMachinesAction } from "@/app/actions/assignments";
import { getClientShiftCodesAction } from "@/app/actions/clients";
import { getCachedClientShifts, setCachedClientShifts } from "@/lib/cache/client-shifts-cache";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { ClientShiftCode } from "@reachinternational/types";

import { HMRInputs } from "../entry/HMRInputs";
import { ShiftInputs } from "../entry/ShiftInputs";
import { BreakdownSection } from "../entry/BreakdownSection";

export interface OperationsEditLogModalProps {
  log: MachineHourLog;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (updatedLog: MachineHourLog) => void;
  onRequestDelete?: (log: MachineHourLog) => void;
  canDelete?: boolean;
  userRole?: string;
  isAdmin?: boolean;
}

export function OperationsEditLogModal({
  log,
  isOpen,
  onClose,
  onSuccess,
  onRequestDelete,
  canDelete = false,
  userRole,
  isAdmin: isAdminProp,
}: OperationsEditLogModalProps) {
  const { toast } = useToast();
  const isAdmin = isAdminProp ?? isAdminRole(userRole);

  const rawLogDate = log.log_date ? log.log_date.split("T")[0] : "";
  const initialStartTime = formatTo12Hour(log.start_time) || "06:00 AM";
  const initialEndTime = formatTo12Hour(log.end_time) || "02:00 PM";
  const isBkdInit = Boolean(
    log.is_breakdown || log.machine_condition === "breakdown"
  );

  let parsedBkdStart = "02:30 PM";
  let parsedBkdEnd = "03:25 PM";
  if (log.breakdown_start_time && log.breakdown_end_time) {
    parsedBkdStart = formatTo12Hour(log.breakdown_start_time) || "02:30 PM";
    parsedBkdEnd = formatTo12Hour(log.breakdown_end_time) || "03:25 PM";
  } else if (log.remarks) {
    const bkdParsed = parseBreakdownString(log.remarks);
    if (bkdParsed?.startTime && bkdParsed?.endTime) {
      parsedBkdStart = bkdParsed.startTime;
      parsedBkdEnd = bkdParsed.endTime;
    }
  }

  const initialReason = (log.remarks || "")
    .replace(/\[Breakdown Duration:\s*[^\]]+\]\s*/gi, "")
    .replace(/\[Breakdown:\s*([^\]]+)\]/gi, "$1")
    .trim();

  // Form states
  const [selectedMachineId, setSelectedMachineId] = useState<string>(log.machine_id || "");
  const [fleetMachines, setFleetMachines] = useState<Array<{
    id: string;
    machine_id: string;
    model: string;
    serial_number: string | null;
    status: string;
    health_status: string;
    client_id: string | null;
    client_name: string | null;
    client_shift_type?: "fixed" | "variable";
  }>>([]);
  const [loadingFleet, setLoadingFleet] = useState<boolean>(false);
  const [overlapMachineLogs, setOverlapMachineLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [overlapOperatorLogs, setOverlapOperatorLogs] = useState<ShiftLogOverlapCandidate[]>([]);

  const [logDate, setLogDate] = useState<string>(rawLogDate);
  const [startMeter, setStartMeter] = useState<string>(
    String(log.start_meter ?? 0)
  );
  const [endMeter, setEndMeter] = useState<string>(
    String(log.end_meter ?? log.start_meter ?? 0)
  );
  const [isStartMeterLocked, setIsStartMeterLocked] = useState<boolean>(false);
  const [startTime, setStartTime] = useState<string>(initialStartTime);
  const [endTime, setEndTime] = useState<string>(initialEndTime);
  const [overtimeHours, setOvertimeHours] = useState<string>(
    String(log.overtime_hours ?? 0)
  );
  const [isBreakdown, setIsBreakdown] = useState<boolean>(isBkdInit);
  const [breakdownStartTime, setBreakdownStartTime] =
    useState<string>(parsedBkdStart);
  const [breakdownEndTime, setBreakdownEndTime] = useState<string>(parsedBkdEnd);
  const [breakdownReason, setBreakdownReason] = useState<string>(initialReason);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const [clientShifts, setClientShifts] = useState<ClientShiftCode[]>([]);
  const [clientShiftType, setClientShiftType] = useState<"fixed" | "variable">("fixed");
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>(
    log.shift_code || (log.shift ? log.shift.replace(/^shift\s*/i, "").trim() : "S1")
  );

  const activeMachineId = selectedMachineId || log.machine_id;
  const selectedFleetMachine = useMemo(
    () => fleetMachines.find((m) => m.id === activeMachineId) || null,
    [fleetMachines, activeMachineId]
  );
  const activeClientId = selectedFleetMachine?.client_id ?? log.client_id ?? null;
  const activeMachineCode = selectedFleetMachine?.machine_id || log.machine?.machine_code || "";
  const isVariableShift = selectedFleetMachine?.client_shift_type
    ? selectedFleetMachine.client_shift_type === "variable"
    : clientShiftType === "variable";

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    let active = true;
    setLoadingFleet(true);
    getAssignableMachinesAction()
      .then((res) => {
        if (active && res.success && Array.isArray(res.machines)) {
          setFleetMachines(res.machines);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingFleet(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, isAdmin]);

  useEffect(() => {
    if (!isOpen || !activeMachineId || !logDate) {
      setOverlapMachineLogs([]);
      setOverlapOperatorLogs([]);
      return;
    }
    let cancelled = false;
    const prevDate = addDaysToDateStr(logDate, -1);
    const nextDate = addDaysToDateStr(logDate, 1);
    const supabase = createSupabaseBrowserClient();

    Promise.all([
      supabase
        .from("machine_hour_logs")
        .select("id, machine_id, shift_code, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date")
        .eq("machine_id", activeMachineId)
        .gte("log_date", prevDate)
        .lte("log_date", nextDate),
      log.operator_id
        ? supabase
            .from("machine_hour_logs")
            .select("id, machine_id, shift_code, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date, machine:machines(machine_id)")
            .eq("operator_id", log.operator_id)
            .neq("machine_id", activeMachineId)
            .gte("log_date", prevDate)
            .lte("log_date", nextDate)
        : Promise.resolve({ data: [] }),
    ])
      .then(async ([mRes, opRes]) => {
        if (cancelled) return;
        const mRows = (mRes.data || []) as any[];
        const opRows = (opRes.data || []) as any[];
        const ids = Array.from(new Set([...mRows.map((d) => d.id), ...opRows.map((o) => o.id)]));
        let rejectedIds = new Set<string>();
        let replacedIds = new Set<string>();
        if (ids.length > 0) {
          const [revRes, repRes] = await Promise.all([
            supabase.from("machine_log_reviews").select("log_id").in("log_id", ids).eq("status", "rejected"),
            supabase.from("machine_hour_logs").select("replaces_log_id").in("replaces_log_id", ids),
          ]);
          rejectedIds = new Set((revRes.data || []).map((r: any) => r.log_id));
          replacedIds = new Set((repRes.data || []).map((r: any) => r.replaces_log_id).filter(Boolean));
        }
        if (cancelled) return;
        setOverlapMachineLogs(mRows.filter((d) => d.id !== log.id && !rejectedIds.has(d.id) && !replacedIds.has(d.id)));
        setOverlapOperatorLogs(
          opRows
            .filter((o) => o.id !== log.id && !rejectedIds.has(o.id) && !replacedIds.has(o.id))
            .map((o) => ({
              ...o,
              machine_code: Array.isArray(o.machine) ? o.machine[0]?.machine_id : o.machine?.machine_id,
            }))
        );
      })
      .catch(() => {
        if (!cancelled) {
          setOverlapMachineLogs([]);
          setOverlapOperatorLogs([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeMachineId, logDate, log.id, log.operator_id]);

  React.useEffect(() => {
    if (!isOpen || !activeClientId) {
      setClientShifts([]);
      return;
    }

    const cached = getCachedClientShifts(activeClientId);
    if (cached && cached.length > 0 && !selectedFleetMachine?.client_shift_type) {
      setClientShifts(cached);
      setClientShiftType("fixed");
      return;
    }

    getClientShiftCodesAction(activeClientId).then((res) => {
      const resolvedType = res.shiftType === "variable" ? "variable" : "fixed";
      setClientShiftType(resolvedType);
      if (resolvedType === "variable") {
        setClientShifts([]);
        return;
      }
      if (res.success && res.data && res.data.length > 0) {
        const formatted: ClientShiftCode[] = res.data
          .filter((s: any) => s.is_active !== false)
          .map((s: any) => ({
            ...s,
            raw_start_time: formatTo12Hour(s.start_time) || s.start_time,
            raw_end_time: formatTo12Hour(s.end_time) || s.end_time,
            start_time: formatTo12Hour(s.start_time) || s.start_time,
            end_time: formatTo12Hour(s.end_time) || s.end_time,
          }));
        setCachedClientShifts(activeClientId, formatted);
        setClientShifts(formatted);
      } else {
        setClientShifts([]);
      }
    });
  }, [isOpen, activeClientId, selectedFleetMachine?.client_shift_type]);

  // Meter calculation
  const startMtrNum = parseFloat(startMeter) || 0;
  const endMtrNum = parseFloat(endMeter) || 0;
  const isDecreasedMeter = endMtrNum < startMtrNum;
  const liveRunningHours = Math.max(
    0,
    Math.round((endMtrNum - startMtrNum) * 10) / 10
  );

  // Shift timings & live calculations
  const shiftStats = useMemo(() => {
    const otNum = parseFloat(overtimeHours) || 0;
    return computeShiftTiming({
      startDate: logDate,
      startTime,
      endDate: logDate,
      endTime,
      manualOvertime: otNum,
    });
  }, [logDate, startTime, endTime, overtimeHours]);

  // Breakdown duration calculation
  const breakdownStats = useMemo(() => {
    if (!isBreakdown) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isBreakdown, breakdownStartTime, breakdownEndTime]);

  const machineOverlapCheck = useMemo(() => {
    if (!activeMachineId || !logDate) return { hasOverlap: false as const };
    return checkCandidateMachineShiftOverlap({
      machineLogs: overlapMachineLogs,
      operatorLogs: overlapOperatorLogs,
      targetMachineId: activeMachineId,
      targetMachineCode: activeMachineCode,
      excludeLogId: log.id,
      startDate: logDate,
      startTime,
      endDate: shiftStats.resolvedEndDate || logDate,
      endTime,
      shiftCode: isVariableShift ? null : selectedShiftCode,
      isVariableShift,
    });
  }, [
    activeMachineId,
    activeMachineCode,
    overlapMachineLogs,
    overlapOperatorLogs,
    log.id,
    logDate,
    startTime,
    endTime,
    shiftStats.resolvedEndDate,
    isVariableShift,
    selectedShiftCode,
  ]);

  const machineSelectItems: MachineSelectItem[] = useMemo(() => {
    const list: MachineSelectItem[] = fleetMachines.map((m) => ({
      id: m.id,
      machine_id: m.machine_id,
      machine_code: m.machine_id,
      machine_name: m.model || m.machine_id,
      model: m.model,
      serial_number: m.serial_number,
      status: m.status,
      health_status: m.health_status,
      client_name: m.client_name,
    }));
    if (log.machine_id && !list.some((m) => m.id === log.machine_id)) {
      list.unshift({
        id: log.machine_id,
        machine_id: log.machine?.machine_code || "",
        machine_code: log.machine?.machine_code || "",
        machine_name: log.machine?.model || log.machine?.machine_code || "",
        model: log.machine?.model || "",
        serial_number: log.machine?.serial_number || "",
      });
    }
    return list;
  }, [fleetMachines, log]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();

      if (!isAdmin) {
        toast("error", "Admin Access Required", "Only admins can edit submitted shift logs.");
        return;
      }

      if (!logDate) {
        toast("error", "Invalid Shift Date", "Select a valid date for this shift.");
        return;
      }

      if (!shiftStats.isValid) {
        const parsedTime = parseOperationalErrorMessage(
          new Error(shiftStats.errorMessage || "End time must be after start time."),
          { logDate, startTime, endTime, machineCode: activeMachineCode }
        );
        toast("error", parsedTime.title, parsedTime.message);
        return;
      }

      if (shiftStats.endDateTime && shiftStats.endDateTime.getTime() > Date.now() + 60 * 1000) {
        toast(
          "error",
          "Shift In Progress",
          `Shift ends at ${formatTo12Hour(endTime) || endTime}. Save after it finishes.`
        );
        return;
      }

      if (machineOverlapCheck.hasOverlap && machineOverlapCheck.errorMessage) {
        toast("error", "Shift Overlap Detected", machineOverlapCheck.errorMessage);
        return;
      }

      if (isDecreasedMeter) {
        toast(
          "error",
          "Meter Reading Error",
          `End meter cannot be lower than start meter (${startMtrNum.toFixed(1)}).`
        );
        return;
      }

      if (liveRunningHours > 24) {
        toast(
          "error",
          "Too Many Hours",
          "A single shift cannot exceed 24 hours."
        );
        return;
      }

      if (isBreakdown && breakdownStats && !breakdownStats.isValid) {
        const parsedBkd = parseOperationalErrorMessage(
          new Error(breakdownStats.errorMessage || "Enter both breakdown start and end times."),
          { logDate, startTime, endTime, machineCode: activeMachineCode }
        );
        toast("error", parsedBkd.title, parsedBkd.message);
        return;
      }

      if (isBreakdown && breakdownStats?.isValid) {
        const maxShiftHours = shiftStats.durationHours > 0 ? shiftStats.durationHours : 24;
        if (breakdownStats.durationDecimalHours > maxShiftHours) {
          toast("error", "Breakdown Too Long", "Breakdown time cannot exceed the shift duration.");
          return;
        }
      }

      setIsSaving(true);
      try {
        const bkdDurationStr =
          isBreakdown && breakdownStats?.isValid
            ? breakdownStats.fullBreakdownString
            : undefined;
        const bkdDecimalHours =
          isBreakdown && breakdownStats?.isValid
            ? breakdownStats.durationDecimalHours
            : 0;

        // User remarks remain clean; breakdown remarks live solely in breakdown section
        const finalRemarks = isBreakdown ? breakdownReason.trim() : "";

        const res = await updateOperatorHourLogAction({
          logId: log.id,
          machineId: activeMachineId,
          clientId: activeClientId || undefined,
          startDate: shiftStats.resolvedStartDate || logDate,
          endDate: shiftStats.resolvedEndDate || logDate,
          startMeter: startMtrNum,
          endMeter: endMtrNum,
          startTime,
          endTime,
          shiftCode: isVariableShift ? undefined : (selectedShiftCode || undefined),
          shift: isVariableShift ? undefined : (selectedShiftCode ? `Shift ${selectedShiftCode.replace(/^shift\s*/i, "")}` : undefined),
          overtimeHours: parseFloat(overtimeHours) || 0,
          isBreakdown,
          breakdownStartTime: isBreakdown ? breakdownStartTime : undefined,
          breakdownEndTime: isBreakdown ? breakdownEndTime : undefined,
          breakdownDuration: bkdDurationStr,
          breakdownHours: bkdDecimalHours,
          machineCondition: isBreakdown ? "breakdown" : "good",
          location: log.location || undefined,
          remarks: finalRemarks || undefined,
        });

        if (res.success) {
          toast(
            "success",
            "Log Updated",
            activeMachineId !== log.machine_id
              ? `Shift entry moved to ${activeMachineCode || "selected machine"} and updated.`
              : "The daily running hour log has been successfully updated."
          );
          const updatedRecord: MachineHourLog = {
            ...log,
            ...(res.data || {}),
            machine_id: activeMachineId,
            client_id: activeClientId,
            log_date: shiftStats.resolvedStartDate || logDate,
            end_date: shiftStats.resolvedEndDate || logDate,
            start_meter: startMtrNum,
            end_meter: endMtrNum,
            running_hours: liveRunningHours,
            start_time: startTime,
            end_time: endTime,
            shift_code: isVariableShift ? null : (selectedShiftCode || log.shift_code || null),
            shift: isVariableShift ? null : (selectedShiftCode ? `Shift ${selectedShiftCode.replace(/^shift\s*/i, "")}` : log.shift || null),
            overtime_hours: parseFloat(overtimeHours) || 0,
            is_breakdown: isBreakdown,
            breakdown_start_time: isBreakdown ? breakdownStartTime : null,
            breakdown_end_time: isBreakdown ? breakdownEndTime : null,
            breakdown_duration: bkdDurationStr || null,
            breakdown_hours: bkdDecimalHours,
            machine_condition: isBreakdown ? "breakdown" : "good",
            location: res.data?.location ?? log.location ?? null,
            remarks: finalRemarks || null,
          };
          onSuccess(updatedRecord);
          onClose();
        } else {
          toast(
            "error",
            res.errorTitle || "Update Failed",
            res.error || "Unable to update this shift right now."
          );
        }
      } catch (err: unknown) {
        const parsed = parseOperationalErrorMessage(err, {
          logDate: shiftStats.resolvedStartDate || logDate,
          startTime,
          endTime,
          shiftCode: isVariableShift ? undefined : selectedShiftCode,
          machineCode: activeMachineCode,
          startMeter: startMtrNum,
          endMeter: endMtrNum,
        });
        toast("error", parsed.title, parsed.message);
      } finally {
        setIsSaving(false);
      }
    },
    [
      isAdmin,
      log,
      activeMachineId,
      activeClientId,
      activeMachineCode,
      isVariableShift,
      machineOverlapCheck,
      logDate,
      isDecreasedMeter,
      isBreakdown,
      breakdownStats,
      breakdownReason,
      shiftStats,
      startMtrNum,
      endMtrNum,
      startTime,
      endTime,
      overtimeHours,
      breakdownStartTime,
      breakdownEndTime,
      liveRunningHours,
      selectedShiftCode,
      toast,
      onSuccess,
      onClose,
    ]
  );

  const activeOverlapError =
    machineOverlapCheck.hasOverlap ? machineOverlapCheck.errorMessage || null : null;
  const retainedOverlapError = useRetainedValue(activeOverlapError);

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      preventAutoFocus={true}
      size="lg"
      title={
        <span className="font-extrabold text-[var(--color-ink)] text-sm sm:text-base">
          Update Logs
        </span>
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          {canDelete && onRequestDelete ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => onRequestDelete(log)}
              disabled={isSaving}
              className="font-bold inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden xs:inline">Delete Log</span>
            </Button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onClose}
              disabled={isSaving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="operations-edit-log-form"
              variant="primary"
              size="sm"
              loading={isSaving}
              disabled={isDecreasedMeter}
              className="font-bold"
            >
              Save Changes
            </Button>
          </div>
        </div>
      }
    >
      <form
        id="operations-edit-log-form"
        onSubmit={handleSubmit}
        className="space-y-3.5 sm:space-y-4"
      >
        {/* Admin-Only Machine Change Selector */}
        {isAdmin && (
          <div className="p-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]">
            <MachineSelect
              label={
                <span className="inline-flex items-center gap-1.5">
                  <Truck size={13} className="text-sky-500" />
                  <span>Machine (Admin Edit)</span>
                </span>
              }
              machines={machineSelectItems}
              value={activeMachineId}
              onChange={(machineId) => {
                if (machineId) setSelectedMachineId(machineId);
              }}
              isLoading={loadingFleet}
              placeholder={loadingFleet ? "Loading operational machines..." : "Search or select machine..."}
              error={machineOverlapCheck.hasOverlap ? machineOverlapCheck.errorMessage : undefined}
              compact
            />
            <MotionCollapse open={Boolean(activeOverlapError)} innerClassName="pt-2">
              {retainedOverlapError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <div className="flex-1 min-w-0 text-[11px] leading-snug font-medium">
                    {retainedOverlapError}
                  </div>
                </div>
              )}
            </MotionCollapse>
          </div>
        )}

        {/* Section 1: HMR Meter Inputs (Reused from Log Entry) */}
        <HMRInputs
          startMeter={startMeter}
          endMeter={endMeter}
          onStartMeterChange={setStartMeter}
          onEndMeterChange={setEndMeter}
          runningHours={liveRunningHours}
          isStartMeterLocked={isStartMeterLocked}
          onToggleLock={() => setIsStartMeterLocked(!isStartMeterLocked)}
        />

        {/* Section 2: Shift Timings & Overtime (Reused from Log Entry) */}
        <ShiftInputs
          logDate={logDate}
          onLogDateChange={setLogDate}
          startTime={startTime}
          endTime={endTime}
          onStartTimeChange={setStartTime}
          onEndTimeChange={setEndTime}
          overtimeHours={overtimeHours}
          onOvertimeChange={setOvertimeHours}
          shiftDurationHours={shiftStats.durationHours}
          isVariableShift={isVariableShift}
          shiftCodes={isVariableShift ? [] : (clientShifts.length > 0 ? clientShifts : undefined)}
          selectedShiftCode={isVariableShift ? "" : selectedShiftCode}
          onSelectShiftCode={setSelectedShiftCode}
          allowAnyPast={isAdmin}
        />

        {/* Section 3: Machine Breakdown (Reused from Log Entry) */}
        <BreakdownSection
          isBreakdown={isBreakdown}
          onToggleBreakdown={setIsBreakdown}
          breakdownStartTime={breakdownStartTime}
          breakdownEndTime={breakdownEndTime}
          onBreakdownStartTimeChange={setBreakdownStartTime}
          onBreakdownEndTimeChange={setBreakdownEndTime}
          breakdownDurationText={breakdownStats?.fullBreakdownString}
          breakdownReason={breakdownReason}
          onBreakdownReasonChange={setBreakdownReason}
        />
      </form>
    </Modal>
  );
}

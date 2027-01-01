"use client";

import React, { useState, useMemo, useCallback, useEffect } from "react";
import { Modal, Button } from "@/components/ui";
import { MachineSelect, type MachineSelectItem } from "@/components/ui/MachineSelect";
import { useToast } from "@/components/ui/Toast";
import { Trash2, AlertTriangle, Truck, Building, Clock } from "lucide-react";
import type { MachineHourLog } from "@/lib/types/database";
import { isManagerOrAbove } from "@reachinternational/permissions";
import { cn } from "@/lib/utils";
import {
  getISTDateString,
  formatTo12Hour,
  formatShiftOverrideWarning,
  computeShiftTiming,
  estimateShiftHoursAndOvertime,
  computeBreakdownDuration,
  parseBreakdownString,
  checkCandidateMachineShiftOverlap,
  parseOperationalErrorMessage,
  isShiftCodeEqual,
  isZeroRunningHoursEntry,
  parseStrictHmrInput,
  validateHmrEntryBounds,
  type ShiftLogOverlapCandidate,
} from "@reachinternational/utils";
import { updateOperatorHourLogAction } from "@/app/actions/operators";
import {
  boundsToMachineOverlapCandidates,
  getOrFetchMachineHmrBounds,
  invalidateMachineHmrBoundsCache,
} from "@/lib/cache/hmr-bounds-cache";
import {
  CLIENT_SHIFTS_INVALIDATED_EVENT,
  getCachedClientShiftConfig,
  getCachedShiftEntryContext,
  getOrFetchClientShiftConfig,
  getOrFetchShiftEntryContext,
} from "@/lib/cache/client-shifts-cache";
import type { ShiftEntryFleetMachine } from "@/lib/operations/shift-entry-context";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { ClientShiftCode, MachineHmrBounds } from "@reachinternational/types";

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
  const isAdmin = isAdminProp ?? isManagerOrAbove(userRole);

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
  const prevAppliedClientIdRef = React.useRef<string | null>(log.client_id ?? null);
  const hasManualOvertimeRef = React.useRef<boolean>(log.overtime_hours != null);
  const [fleetMachines, setFleetMachines] = useState<ShiftEntryFleetMachine[]>(() =>
    isAdmin ? getCachedShiftEntryContext()?.machines ?? [] : []
  );
  const [loadingFleet, setLoadingFleet] = useState<boolean>(false);
  const [overlapMachineLogs, setOverlapMachineLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [overlapOperatorLogs, setOverlapOperatorLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [assignedShiftCodes, setAssignedShiftCodes] = useState<string[]>([]);

  const [logDate, setLogDate] = useState<string>(rawLogDate);
  const [startMeter, setStartMeter] = useState<string>(
    String(log.start_meter ?? 0)
  );
  const [endMeter, setEndMeter] = useState<string>(
    String(log.end_meter ?? log.start_meter ?? 0)
  );
  const [isStartMeterLocked, setIsStartMeterLocked] = useState<boolean>(false);
  const [hmrBounds, setHmrBounds] = useState<MachineHmrBounds | null>(null);
  const [isLoadingBounds, setIsLoadingBounds] = useState<boolean>(false);
  const [zeroHmrConfirmed, setZeroHmrConfirmed] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<{ title?: string; message: string } | null>(null);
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
  const [currentTick, setCurrentTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isOpen) return;
    setCurrentTick(Date.now());
    const timer = setInterval(() => setCurrentTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [isOpen]);

  const initialCachedConfig = log.client_id
    ? getCachedClientShiftConfig(log.client_id)
    : null;
  const [clientShifts, setClientShifts] = useState<ClientShiftCode[]>(
    () => initialCachedConfig?.shiftCodes ?? []
  );
  const [loadingShifts, setLoadingShifts] = useState<boolean>(false);
  const [loadedConfigClientId, setLoadedConfigClientId] = useState<string | null>(
    () => (initialCachedConfig ? log.client_id ?? null : null)
  );
  const [clientShiftType, setClientShiftType] = useState<"fixed" | "variable">(
    () => initialCachedConfig?.shiftType ?? "fixed"
  );
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>(
    log.shift_code || (log.shift ? log.shift.replace(/^shift\s*/i, "").trim() : "S1")
  );

  const activeMachineId = selectedMachineId || log.machine_id;
  const activeOperatorId = log.operator_id || "";
  const selectedFleetMachine = useMemo(
    () => fleetMachines.find((m) => m.id === activeMachineId) || null,
    [fleetMachines, activeMachineId]
  );
  const activeClientId = selectedFleetMachine?.client_id ?? log.client_id ?? null;
  const activeClientName = selectedFleetMachine
    ? selectedFleetMachine.client_name
    : (log.client?.company_name ?? null);
  const activeMachineCode = selectedFleetMachine?.machine_id || log.machine?.machine_code || "";
  const hasLoadedActiveClient = Boolean(
    activeClientId && loadedConfigClientId === activeClientId
  );
  const isVariableShift = hasLoadedActiveClient
    ? clientShiftType === "variable"
    : selectedFleetMachine?.client_shift_type
    ? selectedFleetMachine.client_shift_type === "variable"
    : clientShiftType === "variable";

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    let active = true;
    const warm = getCachedShiftEntryContext();
    if (warm) {
      setFleetMachines(warm.machines);
      if (activeClientId && warm.clientShifts[activeClientId]) {
        const cfg = warm.clientShifts[activeClientId];
        setClientShiftType(cfg.shiftType);
        setClientShifts(cfg.shiftCodes);
        setLoadedConfigClientId(activeClientId);
      }
      setLoadingFleet(false);
      return;
    }
    setLoadingFleet(true);
    getOrFetchShiftEntryContext(false)
      .then((ctx) => {
        if (!active || !ctx) return;
        setFleetMachines(ctx.machines);
        if (activeClientId && ctx.clientShifts[activeClientId]) {
          const cfg = ctx.clientShifts[activeClientId];
          setClientShiftType(cfg.shiftType);
          setClientShifts(cfg.shiftCodes);
          setLoadedConfigClientId(activeClientId);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingFleet(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, isAdmin, activeClientId]);

  // Fetch operator's formal shift assignments on active machine + logDate for Shift Override notice
  useEffect(() => {
    if (!isOpen || !activeMachineId || !activeOperatorId || !logDate) {
      setAssignedShiftCodes([]);
      return;
    }
    let cancelled = false;
    const todayIst = getISTDateString();
    const supabase = createSupabaseBrowserClient();
    let q = supabase
      .from("operator_machine_assignments")
      .select("shift_code")
      .eq("machine_id", activeMachineId)
      .eq("operator_id", activeOperatorId)
      .lte("valid_from", logDate)
      .or(`valid_to.is.null,valid_to.gte.${logDate}`);
    if (logDate >= todayIst) {
      q = q.eq("is_active", true);
    }
    q.then(({ data }: { data: any }) => {
      if (cancelled) return;
      setAssignedShiftCodes(
        ((data || []) as Array<{ shift_code?: string | null }>)
          .map((d) => d.shift_code?.trim())
          .filter(Boolean) as string[]
      );
    }).catch(() => {
      if (!cancelled) setAssignedShiftCodes([]);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeMachineId, activeOperatorId, logDate]);

  useEffect(() => {
    if (!isOpen || !activeMachineId || !logDate) {
      setOverlapMachineLogs([]);
      setOverlapOperatorLogs([]);
      setHmrBounds(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setIsLoadingBounds(true);
      getOrFetchMachineHmrBounds({
        machineId: activeMachineId,
        logDate,
        startTime,
        shiftCode: isVariableShift ? null : selectedShiftCode,
        excludeLogId: log.id,
        operatorId: activeOperatorId || null,
      })
        .then((bundle) => {
          if (cancelled || !bundle) return;
          setHmrBounds(bundle.bounds);
          setOverlapMachineLogs(
            boundsToMachineOverlapCandidates(bundle.bounds, activeMachineId, log.id)
          );
          setOverlapOperatorLogs(bundle.operatorOverlapLogs);
        })
        .catch(() => {
          if (!cancelled) {
            setOverlapMachineLogs([]);
            setOverlapOperatorLogs([]);
            setHmrBounds(null);
          }
        })
        .finally(() => {
          if (!cancelled) setIsLoadingBounds(false);
        });
    }, isVariableShift ? 180 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, activeMachineId, logDate, startTime, selectedShiftCode, isVariableShift, log.id, activeOperatorId]);

  const loadActiveClientConfig = useCallback(
    async (clientId: string, bypassCache = false) => {
      if (!bypassCache) {
        const cached = getCachedClientShiftConfig(clientId);
        if (cached) {
          setClientShiftType(cached.shiftType);
          setClientShifts(cached.shiftCodes);
          setLoadedConfigClientId(clientId);
          setLoadingShifts(false);
          return;
        }
      }

      if (selectedFleetMachine?.client_id === clientId && selectedFleetMachine?.client_shift_type) {
        setClientShiftType(selectedFleetMachine.client_shift_type);
        if (selectedFleetMachine.client_shift_type === "variable") {
          setClientShifts([]);
        }
      }

      setLoadingShifts(true);
      try {
        const cfg = await getOrFetchClientShiftConfig(clientId, bypassCache);
        if (cfg) {
          setClientShiftType(cfg.shiftType);
          setClientShifts(cfg.shiftCodes);
          setLoadedConfigClientId(clientId);
        } else {
          setClientShifts([]);
        }
      } finally {
        setLoadingShifts(false);
      }
    },
    [selectedFleetMachine?.client_id, selectedFleetMachine?.client_shift_type]
  );

  useEffect(() => {
    if (!isOpen) return;
    if (!activeClientId) {
      setClientShiftType("fixed");
      setClientShifts([]);
      setLoadedConfigClientId(null);
      setLoadingShifts(false);
      return;
    }

    let cancelled = false;
    const cached = getCachedClientShiftConfig(activeClientId);
    if (cached) {
      setClientShiftType(cached.shiftType);
      setClientShifts(cached.shiftCodes);
      setLoadedConfigClientId(activeClientId);
      setLoadingShifts(false);
      return;
    }

    if (
      selectedFleetMachine?.client_id === activeClientId &&
      selectedFleetMachine?.client_shift_type === "variable"
    ) {
      setClientShiftType("variable");
      setClientShifts([]);
      setLoadedConfigClientId(activeClientId);
      setLoadingShifts(false);
      return;
    }

    setLoadingShifts(true);
    getOrFetchClientShiftConfig(activeClientId, false)
      .then((cfg) => {
        if (cancelled) return;
        if (cfg) {
          setClientShiftType(cfg.shiftType);
          setClientShifts(cfg.shiftCodes);
          setLoadedConfigClientId(activeClientId);
        } else {
          setClientShifts([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingShifts(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeClientId, selectedFleetMachine?.client_id, selectedFleetMachine?.client_shift_type]);

  useEffect(() => {
    if (!isOpen || !activeClientId) return;
    const handleInvalidation = (e: Event) => {
      const customEvent = e as CustomEvent<{ clientId?: string }>;
      const targetClientId = customEvent.detail?.clientId;
      if (!targetClientId || targetClientId === activeClientId) {
        void loadActiveClientConfig(activeClientId, true);
      }
    };
    window.addEventListener(CLIENT_SHIFTS_INVALIDATED_EVENT, handleInvalidation);
    return () => {
      window.removeEventListener(CLIENT_SHIFTS_INVALIDATED_EVENT, handleInvalidation);
    };
  }, [isOpen, activeClientId, loadActiveClientConfig]);

  // Meter calculation (strict numeric parsing prevents truncated inputs)
  const startState = parseStrictHmrInput(startMeter);
  const endState = parseStrictHmrInput(endMeter);
  const startMtrNum = !Number.isNaN(startState.value) ? startState.value : 0;
  const endMtrNum = !Number.isNaN(endState.value) ? endState.value : 0;
  const isDecreasedMeter = !startState.isInvalid && !endState.isInvalid && !endState.isEmpty && endMtrNum < startMtrNum;
  const liveRunningHours =
    startState.isInvalid || endState.isInvalid || endState.isEmpty
      ? 0
      : Math.max(0, Math.round((endMtrNum - startMtrNum) * 10) / 10);

  useEffect(() => {
    setSubmitError((prev) => (prev ? null : prev));
  }, [isOpen, startMeter, endMeter, breakdownReason, isBreakdown, logDate, selectedShiftCode, activeMachineId]);

  // Breakdown duration calculation
  const breakdownStats = useMemo(() => {
    if (!isBreakdown) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isBreakdown, breakdownStartTime, breakdownEndTime]);

  const shiftEstimate = useMemo(() => {
    const bkdMin = isBreakdown && breakdownStats ? breakdownStats.totalMinutes : 0;
    return estimateShiftHoursAndOvertime({
      startTime,
      endTime,
      existingShiftsTodayMinutes: 0,
      standardDailyMinutes: 480,
      breakdownMinutes: bkdMin,
      standbyMinutes: 0,
      startMeter: startMtrNum,
      endMeter: endMtrNum,
    });
  }, [startTime, endTime, isBreakdown, breakdownStats, startMtrNum, endMtrNum]);

  useEffect(() => {
    if (!isOpen || loadingShifts) return;
    const currentClientKey = activeClientId ?? null;
    const didSwitchClient =
      isAdmin && currentClientKey !== prevAppliedClientIdRef.current;

    if (isVariableShift) {
      if (didSwitchClient) {
        prevAppliedClientIdRef.current = currentClientKey;
        setSelectedShiftCode("");
        hasManualOvertimeRef.current = false;
      }
      if (!hasManualOvertimeRef.current) {
        setOvertimeHours(shiftEstimate.overtimeHours.toString());
      }
      return;
    }

    if (clientShifts.length > 0 && didSwitchClient) {
      prevAppliedClientIdRef.current = currentClientKey;
      const matching = clientShifts.find((sc) => isShiftCodeEqual(sc.code, selectedShiftCode));
      const target = matching || clientShifts[0];
      if (target) {
        setSelectedShiftCode(target.code);
        const s = formatTo12Hour(target.start_time || target.raw_start_time);
        const e = formatTo12Hour(target.end_time || target.raw_end_time);
        if (s) setStartTime(s);
        if (e) setEndTime(e);
        setOvertimeHours(
          target.default_ot_minutes && target.default_ot_minutes > 0
            ? (target.default_ot_minutes / 60).toString()
            : "0"
        );
      }
    }
  }, [isOpen, isAdmin, loadingShifts, activeClientId, isVariableShift, clientShifts, selectedShiftCode, shiftEstimate.overtimeHours]);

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

  const todayDayMachineLogs = useMemo(() => {
    return (overlapMachineLogs as Array<any>).filter(
      (d) => String(d.log_date || "").split("T")[0] === logDate
    );
  }, [overlapMachineLogs, logDate]);

  const todayLoggedShiftCodes = useMemo(() => {
    return todayDayMachineLogs
      .filter((d) => !d.is_standby && d.shift_code)
      .map((d) => String(d.shift_code));
  }, [todayDayMachineLogs]);

  const todayLogSummaries = useMemo(() => {
    return todayDayMachineLogs.map((d) => ({
      shift_code: String(d.shift_code || ""),
      start_meter: Number(d.start_meter ?? 0),
      end_meter: Number(d.end_meter ?? 0),
      running_hours: Number(d.running_hours ?? 0),
    }));
  }, [todayDayMachineLogs]);

  const isSelectedFixedShiftAlreadyLogged = useMemo(() => {
    if (isVariableShift || !selectedShiftCode) return false;
    return todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode));
  }, [isVariableShift, selectedShiftCode, todayLoggedShiftCodes]);

  const isShiftUnassigned = useMemo(() => {
    if (isVariableShift || !selectedShiftCode || !activeOperatorId) return false;
    if (assignedShiftCodes.length === 0) return true;
    return !assignedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode));
  }, [isVariableShift, selectedShiftCode, assignedShiftCodes, activeOperatorId]);

  const isFutureShiftEnd = useMemo(() => {
    if (!shiftStats.isValid || !shiftStats.endDateTime) return false;
    return shiftStats.endDateTime.getTime() > currentTick + 60 * 1000;
  }, [shiftStats, currentTick]);

  const isShiftSlotConflicting = useCallback(
    (code: string) => {
      if (!activeMachineId || !logDate || isVariableShift) return false;
      const sc = clientShifts.find((c) => isShiftCodeEqual(c.code, code));
      const candStart = sc ? (formatTo12Hour(sc.start_time || sc.raw_start_time) || startTime) : startTime;
      const candEnd = sc ? (formatTo12Hour(sc.end_time || sc.raw_end_time) || endTime) : endTime;
      return checkCandidateMachineShiftOverlap({
        machineLogs: overlapMachineLogs,
        operatorLogs: overlapOperatorLogs,
        targetMachineId: activeMachineId,
        targetMachineCode: activeMachineCode,
        excludeLogId: log.id,
        startDate: logDate,
        startTime: candStart,
        endTime: candEnd,
        shiftCode: code,
        isVariableShift: false,
      }).hasOverlap;
    },
    [
      activeMachineId,
      logDate,
      isVariableShift,
      clientShifts,
      startTime,
      endTime,
      overlapMachineLogs,
      overlapOperatorLogs,
      activeMachineCode,
      log.id,
    ]
  );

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

  const staticOperatorName = log.operator?.full_name || "Assigned Operator";
  const staticOperatorEmployeeId =
    (log.operator as { employee_id?: string | null } | null | undefined)?.employee_id ?? undefined;

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();

      if (!isAdmin) {
        toast("error", "Management Access Required", "Only Super Admin, Admin, or Manager can edit submitted shift logs.");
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

      if (!isVariableShift && isSelectedFixedShiftAlreadyLogged) {
        toast(
          "error",
          "Shift Already Entered",
          `Shift ${selectedShiftCode} is already logged on ${activeMachineCode || "this machine"} for ${logDate}.`
        );
        return;
      }

      const reportHmrIssue = (title: string, message: string) => {
        setSubmitError({ title, message });
        toast("error", title, message);
      };

      if (startState.isEmpty || startState.isInvalid) {
        reportHmrIssue("Meter Reading Error", "Enter a valid numeric Start HMR.");
        return;
      }

      if (!log.is_standby && (endState.isEmpty || endState.isInvalid)) {
        reportHmrIssue("Meter Reading Error", "Enter a valid numeric End HMR.");
        return;
      }

      const boundsCheck = validateHmrEntryBounds({
        startMeter: startState.value,
        endMeter: log.is_standby ? startState.value : endState.value,
        isStandby: Boolean(log.is_standby),
        isBreakdown,
        remarks: breakdownReason,
        isStaffRole: true,
        bounds: hmrBounds,
      });
      if (!boundsCheck.isValid) {
        reportHmrIssue(
          boundsCheck.blockingTitle || "Meter Validation Failed",
          boundsCheck.blockingError || "Check your HMR readings."
        );
        return;
      }

      if (boundsCheck.isZeroRunningHours && !zeroHmrConfirmed) {
        reportHmrIssue(
          "Confirm 0.0h Reading",
          "Confirm the Start & End HMR checkbox above."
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

        // Preserve user remarks across both breakdown and non-breakdown edits
        const finalRemarks = breakdownReason.trim();

        const res = await updateOperatorHourLogAction({
          logId: log.id,
          machineId: activeMachineId,
          operatorId: activeOperatorId || undefined,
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
          invalidateMachineHmrBoundsCache(activeMachineId);
          if (log.machine_id && log.machine_id !== activeMachineId) {
            invalidateMachineHmrBoundsCache(log.machine_id);
          }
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
            operator_id: activeOperatorId || log.operator_id,
            operator: log.operator,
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
          setSubmitError({
            title: res.errorTitle || "Update Failed",
            message: res.error || "Unable to update this shift right now.",
          });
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
        setSubmitError({ title: parsed.title, message: parsed.message });
        toast("error", parsed.title, parsed.message);
      } finally {
        setIsSaving(false);
      }
    },
    [
      isAdmin,
      log,
      activeMachineId,
      activeOperatorId,
      activeClientId,
      activeMachineCode,
      isVariableShift,
      isSelectedFixedShiftAlreadyLogged,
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
      hmrBounds,
      zeroHmrConfirmed,
      toast,
      onSuccess,
      onClose,
    ]
  );

  const hmrValidation = useMemo(() => {
    if (startState.isEmpty || (!log.is_standby && endState.isEmpty)) return null;
    if (startState.isInvalid || (!log.is_standby && endState.isInvalid)) {
      return {
        isValid: false as const,
        blockingCode: "INVALID_METER" as const,
        blockingTitle: "Meter Reading Error",
        blockingError: "Enter valid numeric Start and End HMR.",
        gapHours: null,
        nextGapHours: null,
        isGapOverriddenByStaff: false,
        isZeroRunningHours: false,
      };
    }
    return validateHmrEntryBounds({
      startMeter: startState.value,
      endMeter: log.is_standby ? startState.value : endState.value,
      isStandby: Boolean(log.is_standby),
      isBreakdown,
      remarks: breakdownReason,
      isStaffRole: true,
      bounds: hmrBounds,
    });
  }, [
    startState.isEmpty,
    startState.isInvalid,
    startState.value,
    endState.isEmpty,
    endState.isInvalid,
    endState.value,
    log.is_standby,
    isBreakdown,
    breakdownReason,
    hmrBounds,
  ]);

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
              disabled={
                isDecreasedMeter ||
                startState.isInvalid ||
                (!log.is_standby && endState.isInvalid) ||
                startMtrNum < 0 ||
                endMtrNum < 0 ||
                !shiftStats.isValid ||
                machineOverlapCheck.hasOverlap ||
                (!isVariableShift && isSelectedFixedShiftAlreadyLogged) ||
                hmrValidation?.isValid === false ||
                (Boolean(
                  isZeroRunningHoursEntry({
                    startMeter: startMtrNum,
                    endMeter: endMtrNum,
                    isStandby: Boolean(log.is_standby),
                    isBreakdown,
                  })
                ) && !zeroHmrConfirmed)
              }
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
        {/* Operator (Static) & Machine Selector (SuperAdmin/Admin/Manager) */}
        {isAdmin && (
          <div className="p-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-2.5">
            <div
              data-testid="static-operator-row"
              className="flex items-center justify-between gap-2 min-w-0"
            >
              <span className="font-semibold text-sm text-[var(--color-ink)] truncate">
                {staticOperatorName}
              </span>
              {staticOperatorEmployeeId && (
                <span className="text-[11px] font-mono text-[var(--color-mute)] shrink-0 tabular-nums">
                  {staticOperatorEmployeeId}
                </span>
              )}
            </div>
            <MachineSelect
              label={
                <span className="inline-flex items-center gap-1.5">
                  <Truck size={13} className="text-sky-500" />
                  <span>Machine</span>
                </span>
              }
              labelRight={
                <span
                  data-testid="machine-rented-client-badge"
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] sm:text-[11px] font-medium border min-w-0 max-w-full",
                    activeClientName
                      ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25"
                      : "bg-neutral-500/10 text-[var(--color-mute)] border-[var(--color-hairline)]"
                  )}
                  title={activeClientName ? `Rented to ${activeClientName}` : "Not currently rented to a client"}
                >
                  <Building size={10} className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">
                    {activeClientName ? `Rented: ${activeClientName}` : "Not Rented"}
                  </span>
                </span>
              }
              machines={machineSelectItems}
              value={activeMachineId}
              onChange={(machineId) => {
                if (machineId) setSelectedMachineId(machineId);
              }}
              isLoading={loadingFleet}
              placeholder={loadingFleet ? "Loading operational machines..." : "Search or select machine..."}
              error={machineOverlapCheck.hasOverlap ? "Shift overlap conflict" : undefined}
              compact
            />
          </div>
        )}

        {/* Section 1: HMR Meter Inputs (Reused from Log Entry) */}
        <HMRInputs
          startMeter={startMeter}
          endMeter={endMeter}
          onStartMeterChange={(val) => {
            setStartMeter(val);
            setZeroHmrConfirmed(false);
          }}
          onEndMeterChange={(val) => {
            setEndMeter(val);
            setZeroHmrConfirmed(false);
          }}
          runningHours={liveRunningHours}
          isStartMeterLocked={isStartMeterLocked}
          canUnlockStartMeter={isAdmin}
          onToggleLock={() => setIsStartMeterLocked(!isStartMeterLocked)}
          bounds={hmrBounds}
          isLoadingBounds={isLoadingBounds}
          isStaffRole={isAdmin}
          isStandby={Boolean(log.is_standby)}
          isBreakdown={isBreakdown}
          remarks={breakdownReason}
          onRemarksChange={setBreakdownReason}
          zeroHmrConfirmed={zeroHmrConfirmed}
          onZeroHmrConfirmChange={setZeroHmrConfirmed}
          serverError={submitError}
        />

        {/* Section 2: Shift Timings & Overtime (Reused from Log Entry) */}
        <ShiftInputs
          logDate={logDate}
          onLogDateChange={setLogDate}
          startTime={startTime}
          endTime={endTime}
          onStartTimeChange={(val) => {
            hasManualOvertimeRef.current = false;
            setStartTime(val);
          }}
          onEndTimeChange={(val) => {
            hasManualOvertimeRef.current = false;
            setEndTime(val);
          }}
          overtimeHours={overtimeHours}
          onOvertimeChange={(val) => {
            hasManualOvertimeRef.current = true;
            setOvertimeHours(val);
          }}
          shiftDurationHours={shiftStats.durationHours}
          isVariableShift={isVariableShift}
          shiftCodes={isVariableShift ? [] : clientShifts}
          emptyShiftsMessage={
            activeClientId
              ? undefined
              : "This machine is not currently rented to a client. Select a rented machine from the Machine dropdown."
          }
          assignedShiftCodes={isVariableShift ? [] : assignedShiftCodes}
          todayLoggedShiftCodes={isVariableShift ? [] : todayLoggedShiftCodes}
          todayLogs={todayLogSummaries}
          selectedShiftCode={isVariableShift ? "" : selectedShiftCode}
          onSelectShiftCode={setSelectedShiftCode}
          isConflicting={isShiftSlotConflicting}
          mechanicalWarning={isVariableShift ? shiftEstimate.mechanicalWarning : null}
          regularHoursToday={isVariableShift ? shiftEstimate.regularHours : undefined}
          allowAnyPast={isAdmin}
          allowOvertimeInput={isAdmin}
          isLoadingShifts={loadingShifts}
          hideInlineAlerts
        />

        {/* Unified Shift-Related Errors & Warnings Slot */}
        {(machineOverlapCheck.hasOverlap ||
          (!isVariableShift && isSelectedFixedShiftAlreadyLogged) ||
          !shiftStats.isValid ||
          isFutureShiftEnd ||
          (isVariableShift && Boolean(shiftEstimate.mechanicalWarning)) ||
          (!isVariableShift && isShiftUnassigned)) && (
          <div className="space-y-2 w-full" aria-live="polite">
            {machineOverlapCheck.hasOverlap && machineOverlapCheck.errorMessage && (
              <div
                role="alert"
                className="p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug font-medium break-words">
                  {machineOverlapCheck.errorMessage}
                </div>
              </div>
            )}

            {!isVariableShift && isSelectedFixedShiftAlreadyLogged && !machineOverlapCheck.hasOverlap && (
              <div
                role="alert"
                className="p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug font-medium break-words">
                  Shift {selectedShiftCode} already logged on {activeMachineCode || "this machine"} ({logDate}).
                </div>
              </div>
            )}

            {!shiftStats.isValid && (
              <div
                role="alert"
                className="p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug font-medium break-words">
                  {shiftStats.errorMessage || "Shift end time must be after start time."}
                </div>
              </div>
            )}

            {shiftStats.isValid && isFutureShiftEnd && (
              <div
                role="alert"
                className="p-2 sm:p-2.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-xs text-sky-700 dark:text-sky-300 flex items-start gap-2"
              >
                <Clock size={14} className="shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
                <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug font-medium break-words">
                  Shift in progress · ends at {formatTo12Hour(endTime) || endTime}.
                </div>
              </div>
            )}

            {isVariableShift && shiftEstimate.mechanicalWarning && (
              <div className="p-2 sm:p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug font-medium break-words">
                  {shiftEstimate.mechanicalWarning}
                </div>
              </div>
            )}

            {!isVariableShift &&
              isShiftUnassigned &&
              !isSelectedFixedShiftAlreadyLogged &&
              !machineOverlapCheck.hasOverlap && (
                <div className="p-2 sm:p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2 animate-in fade-in duration-150">
                  <AlertTriangle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug text-amber-900 dark:text-amber-100 break-words">
                    <span className="font-semibold">Shift Override: </span>
                    <span className="text-amber-800/90 dark:text-amber-200/90">
                      {formatShiftOverrideWarning({
                        selectedShiftCode,
                        assignedShiftCodes,
                        logDate,
                      })}
                    </span>
                  </div>
                </div>
              )}
          </div>
        )}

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

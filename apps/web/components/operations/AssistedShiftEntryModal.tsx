"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Modal, Button, useToast, Badge, useRetainedValue, type MorphOriginSource } from "@/components/ui";
import { MachineSelect, type MachineSelectItem } from "@/components/ui/MachineSelect";
import { UserSelect, type UserSelectItem } from "@/components/ui/UserSelect";
import { HMRInputs } from "@/components/operations/entry/HMRInputs";
import { ShiftInputs } from "@/components/operations/entry/ShiftInputs";
import { BreakdownSection } from "@/components/operations/entry/BreakdownSection";
import { submitOperatorHourLogAction, updateOperatorHourLogAction } from "@/app/actions/operators";
import {
  getCachedClientShiftConfig,
  getCachedShiftEntryContext,
  getOrFetchClientShiftConfig,
  getOrFetchShiftEntryContext,
  CLIENT_SHIFTS_INVALIDATED_EVENT,
} from "@/lib/cache/client-shifts-cache";
import type { ShiftEntryFleetMachine } from "@/lib/operations/shift-entry-context";
import { isManagerOrAbove } from "@reachinternational/permissions";
import { cn } from "@/lib/utils";
import {
  getISTDateString,
  formatDate,
  formatTo12Hour,
  formatShiftOverrideWarning,
  formatShiftSlotName,
  computeBreakdownDuration,
  resolveDefaultOperatorShift,
  calculateEffectiveShiftDurationHours,
  computeShiftTiming,
  estimateShiftHoursAndOvertime,
  isShiftCodeEqual,
  checkCandidateMachineShiftOverlap,
  isZeroRunningHoursEntry,
  parseStrictHmrInput,
  validateHmrEntryBounds,
  stripBreakdownPrefixForRemarks,
  type ShiftLogOverlapCandidate,
  parseOperationalErrorMessage,
} from "@reachinternational/utils";
import {
  boundsToMachineOverlapCandidates,
  getOrFetchMachineHmrBounds,
  invalidateMachineHmrBoundsCache,
} from "@/lib/cache/hmr-bounds-cache";
import type { TodayShiftMonitorRow, ClientShiftCode, MachineHmrBounds } from "@reachinternational/types";
import { Clock, Send, Building, Truck, AlertTriangle, Save } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export interface AssistedShiftEntrySuccessData {
  machineId: string;
  previousMachineId?: string;
  machineCode?: string;
  editedLogId?: string;
  operatorId?: string;
  startMeter: number;
  endMeter: number;
  runningHours: number;
  shiftCode?: string | null;
  logDate: string;
}

interface AssistedShiftEntryModalProps {
  open: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  row: TodayShiftMonitorRow | null;
  userRole?: string;
  selectedDate?: string;
  onSuccess: (data?: AssistedShiftEntrySuccessData) => void;
}

interface MachineDayLogSummary {
  id: string;
  shift_code: string;
  start_meter: number;
  end_meter: number;
  running_hours: number;
  end_time?: string | null;
  is_standby?: boolean;
}

export function AssistedShiftEntryModal({
  open,
  onClose,
  origin,
  row,
  userRole,
  selectedDate,
  onSuccess,
}: AssistedShiftEntryModalProps) {
  const { toast } = useToast();
  const retainedRow = useRetainedValue(row);
  const displayRow = open ? row : (retainedRow ?? row);
  const canFullOverride = isManagerOrAbove(userRole);
  const isEditMode = Boolean(canFullOverride && displayRow?.status === "entered" && displayRow?.log_id);

  const [logDate, setLogDate] = useState<string>(() => row?.log_date || selectedDate || getISTDateString());
  const [startMeter, setStartMeter] = useState<string>("0");
  const [endMeter, setEndMeter] = useState<string>("");
  const [isStartMeterLocked, setIsStartMeterLocked] = useState<boolean>(true);
  const [hmrBounds, setHmrBounds] = useState<MachineHmrBounds | null>(null);
  const [isLoadingBounds, setIsLoadingBounds] = useState<boolean>(false);
  const [zeroHmrConfirmed, setZeroHmrConfirmed] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<{ title?: string; message: string } | null>(null);

  const [selectedMachineId, setSelectedMachineId] = useState<string>(() => row?.machine_id || "");
  const [fleetMachines, setFleetMachines] = useState<ShiftEntryFleetMachine[]>(() =>
    canFullOverride ? getCachedShiftEntryContext()?.machines ?? [] : []
  );
  const [loadingFleetMachines, setLoadingFleetMachines] = useState<boolean>(false);

  const [selectedOperatorId, setSelectedOperatorId] = useState<string>(() => row?.operator_id || "");
  const [availableOperators, setAvailableOperators] = useState<Array<{ id: string; full_name: string; employee_id?: string | null }>>([]);
  const [loadingOperators, setLoadingOperators] = useState<boolean>(false);

  const [loadedConfigClientId, setLoadedConfigClientId] = useState<string | null>(() => {
    const initialCid = row?.client_id || null;
    if (!initialCid) return null;
    return getCachedClientShiftConfig(initialCid) ? initialCid : null;
  });
  const [clientShiftType, setClientShiftType] = useState<"fixed" | "variable">(() => {
    const initialCid = row?.client_id || null;
    const cached = initialCid ? getCachedClientShiftConfig(initialCid) : null;
    if (cached) return cached.shiftType;
    return row?.client_shift_type === "variable" ? "variable" : "fixed";
  });
  const [clientShifts, setClientShifts] = useState<ClientShiftCode[]>(() => {
    const initialCid = row?.client_id || null;
    const cached = initialCid ? getCachedClientShiftConfig(initialCid) : null;
    return cached?.shiftCodes ?? [];
  });
  const [loadingShifts, setLoadingShifts] = useState<boolean>(false);
  const [assignedShiftCodes, setAssignedShiftCodes] = useState<string[]>([]);
  const [assignedShiftRecords, setAssignedShiftRecords] = useState<Array<{ id: string; shift_code: string | null }>>([]);
  const [todayLogs, setTodayLogs] = useState<MachineDayLogSummary[]>([]);
  const [overlapMachineLogs, setOverlapMachineLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [overlapOperatorLogs, setOverlapOperatorLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [todayLoggedShiftCodes, setTodayLoggedShiftCodes] = useState<string[]>([]);
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>("S1");

  const activeTargetMachineId = canFullOverride && selectedMachineId ? selectedMachineId : (row?.machine_id || "");
  const selectedFleetMachine = useMemo(
    () => fleetMachines.find((m) => m.id === activeTargetMachineId) || null,
    [fleetMachines, activeTargetMachineId]
  );
  const effectiveMachineCode = selectedFleetMachine?.machine_id || row?.machine_code || "";
  const effectiveClientId =
    canFullOverride && selectedFleetMachine
      ? selectedFleetMachine.client_id
      : (row?.client_id || null);
  const effectiveClientName =
    canFullOverride && selectedFleetMachine
      ? (selectedFleetMachine.client_name || null)
      : (row?.client_name || null);

  const isSwitchedMachine = Boolean(
    canFullOverride && row?.machine_id && activeTargetMachineId && activeTargetMachineId !== row.machine_id
  );
  const isVariableShift =
    effectiveClientId && loadedConfigClientId === effectiveClientId
      ? clientShiftType === "variable"
      : canFullOverride && selectedFleetMachine?.client_shift_type
      ? selectedFleetMachine.client_shift_type === "variable"
      : !isSwitchedMachine && row?.client_shift_type === "variable";

  const [startTime, setStartTime] = useState<string>("06:00 AM");
  const [endTime, setEndTime] = useState<string>("12:00 PM");
  const [overtimeHours, setOvertimeHours] = useState<string>("0");

  const [isStandby, setIsStandby] = useState<boolean>(false);

  const [isBreakdown, setIsBreakdown] = useState<boolean>(false);
  const [breakdownStartTime, setBreakdownStartTime] = useState<string>("02:00 PM");
  const [breakdownEndTime, setBreakdownEndTime] = useState<string>("03:00 PM");
  const [breakdownReason, setBreakdownReason] = useState<string>("");

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [currentTick, setCurrentTick] = useState<number>(() => Date.now());
  const submittingRef = useRef<boolean>(false);

  useEffect(() => {
    if (!open) return;
    setCurrentTick(Date.now());
    const timer = setInterval(() => setCurrentTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [open]);
  const prevEnterMachineIdRef = useRef<string | null>(null);
  const prevAppliedClientIdRef = useRef<string | null>(null);
  const hasManualOvertimeRef = useRef<boolean>(false);
  const hasUserEditedShiftRef = useRef<boolean>(false);
  const hasUserEditedMetersRef = useRef<boolean>(false);
  const hasUserEditedDateRef = useRef<boolean>(false);

  const effectiveOperatorId = selectedOperatorId || row?.operator_id || undefined;
  const effectiveOperatorName = useMemo(() => {
    if (selectedOperatorId) {
      const matched = availableOperators.find((o) => o.id === selectedOperatorId);
      if (matched?.full_name) return matched.full_name;
    }
    if (row?.operator_id && row.operator_name && row.operator_name !== "Unassigned" && (!selectedOperatorId || selectedOperatorId === row.operator_id)) {
      return row.operator_name;
    }
    return row?.operator_name && row.operator_name !== "Unassigned" ? row.operator_name : "Selected Operator";
  }, [row?.operator_id, row?.operator_name, availableOperators, selectedOperatorId]);

  const activeShift = useMemo(() => {
    if (!clientShifts || clientShifts.length === 0) return null;
    return (
      clientShifts.find((s) => {
        const sNorm = s.code.replace(/^shift\s+/i, "").trim().toUpperCase();
        const selNorm = (selectedShiftCode || "").replace(/^shift\s+/i, "").trim().toUpperCase();
        return s.code.toUpperCase() === (selectedShiftCode || "").toUpperCase() || sNorm === selNorm;
      }) || null
    );
  }, [clientShifts, selectedShiftCode]);

  // Fetch assignable operational fleet + preloaded client shifts when SuperAdmin/Admin/Manager opens Enter or Edit Shift
  useEffect(() => {
    if (!open || !canFullOverride) {
      setFleetMachines([]);
      return;
    }
    let active = true;
    const warm = getCachedShiftEntryContext();
    if (warm) {
      setFleetMachines(warm.machines);
      if (effectiveClientId && warm.clientShifts[effectiveClientId]) {
        const cfg = warm.clientShifts[effectiveClientId];
        setClientShiftType(cfg.shiftType);
        setClientShifts(cfg.shiftCodes);
        setLoadedConfigClientId(effectiveClientId);
      }
      setLoadingFleetMachines(false);
      return;
    }
    setLoadingFleetMachines(true);
    getOrFetchShiftEntryContext(false)
      .then((ctx) => {
        if (!active) return;
        if (ctx) {
          setFleetMachines(ctx.machines);
          if (effectiveClientId && ctx.clientShifts[effectiveClientId]) {
            const cfg = ctx.clientShifts[effectiveClientId];
            setClientShiftType(cfg.shiftType);
            setClientShifts(cfg.shiftCodes);
            setLoadedConfigClientId(effectiveClientId);
          }
        } else {
          setFleetMachines([]);
        }
      })
      .catch(() => {
        if (active) setFleetMachines([]);
      })
      .finally(() => {
        if (active) setLoadingFleetMachines(false);
      });
    return () => {
      active = false;
    };
  }, [open, canFullOverride, effectiveClientId]);

  // Hydrate full operator, breakdown, overtime & timing fields when editing an entered log
  useEffect(() => {
    if (!open || !isEditMode || !row?.log_id) return;
    let cancelled = false;
    const supabase = createSupabaseBrowserClient();
    supabase
      .from("machine_hour_logs")
      .select("id, machine_id, operator_id, client_id, log_date, start_time, end_time, start_meter, end_meter, overtime_hours, is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration, breakdown_hours, shift_code, remarks")
      .eq("id", row.log_id)
      .maybeSingle()
      .then(({ data }: { data: any }) => {
        if (cancelled || !data) return;
        if (data.operator_id) setSelectedOperatorId(String(data.operator_id));
        if (data.log_date && !hasUserEditedDateRef.current) setLogDate(String(data.log_date).split("T")[0]);
        if (!hasUserEditedMetersRef.current) {
          if (data.start_meter != null) setStartMeter(String(data.start_meter));
          if (data.end_meter != null) setEndMeter(String(data.end_meter));
        }
        if (!hasUserEditedShiftRef.current) {
          if (data.start_time) setStartTime(formatTo12Hour(data.start_time) || data.start_time);
          if (data.end_time) setEndTime(formatTo12Hour(data.end_time) || data.end_time);
          if (data.overtime_hours != null) {
            setOvertimeHours(String(data.overtime_hours));
            hasManualOvertimeRef.current = true;
          }
          if (data.shift_code) {
            setSelectedShiftCode(String(data.shift_code));
          }
        }
        const bkd = Boolean(data.is_breakdown);
        setIsBreakdown(bkd);
        if (data.breakdown_start_time) {
          setBreakdownStartTime(formatTo12Hour(data.breakdown_start_time) || data.breakdown_start_time);
        }
        if (data.breakdown_end_time) {
          setBreakdownEndTime(formatTo12Hour(data.breakdown_end_time) || data.breakdown_end_time);
        }
        if (data.remarks) {
          setBreakdownReason(stripBreakdownPrefixForRemarks(String(data.remarks)));
        }
      })
      .catch(() => {
        // Fallback fields already populated from monitor row
      });
    return () => {
      cancelled = true;
    };
  }, [open, isEditMode, row?.log_id]);

  // Load active operators ONLY when row has no operator assigned yet (unassigned row picker)
  useEffect(() => {
    if (!open || !row || row.operator_id) return;
    let active = true;
    setLoadingOperators(true);
    const supabase = createSupabaseBrowserClient();
    supabase
      .from("users")
      .select("id, full_name, employee_id")
      .eq("role", "operator")
      .eq("status", "active")
      .order("full_name", { ascending: true })
      .then(({ data }: { data: any }) => {
        if (!active) return;
        setAvailableOperators(data || []);
      })
      .catch(() => {
        if (active) setAvailableOperators([]);
      })
      .finally(() => {
        if (active) setLoadingOperators(false);
      });
    return () => {
      active = false;
    };
  }, [open, row, canFullOverride]);

  // Fetch operator's assigned shifts on target machine + selected date
  useEffect(() => {
    if (!open || !activeTargetMachineId || !effectiveOperatorId) {
      setAssignedShiftCodes(row?.shift_code ? [row.shift_code] : []);
      setAssignedShiftRecords([]);
      return;
    }
    const targetDate = logDate || row?.log_date || selectedDate || getISTDateString();
    const todayIst = getISTDateString();
    const supabase = createSupabaseBrowserClient();
    let q = supabase
      .from("operator_machine_assignments")
      .select("id, shift_code")
      .eq("machine_id", activeTargetMachineId)
      .eq("operator_id", effectiveOperatorId)
      .lte("valid_from", targetDate)
      .or(`valid_to.is.null,valid_to.gte.${targetDate}`);

    if (targetDate >= todayIst) {
      q = q.eq("is_active", true);
    }

    q.then(({ data }: { data: any }) => {
      const records = (data || []) as Array<{ id: string; shift_code: string | null }>;
      setAssignedShiftRecords(records);
      const codes = records.map((d) => d.shift_code?.trim()).filter(Boolean) as string[];
      if (codes.length > 0) {
        setAssignedShiftCodes(codes);
      } else if (row?.shift_code) {
        setAssignedShiftCodes([row.shift_code]);
      } else {
        setAssignedShiftCodes([]);
      }
    }).catch(() => {
      setAssignedShiftRecords([]);
      if (row?.shift_code) setAssignedShiftCodes([row.shift_code]);
    });
  }, [open, activeTargetMachineId, row?.shift_code, row?.log_date, selectedDate, logDate, effectiveOperatorId]);

  // Single-roundtrip chronological HMR bounds + cross-machine operator overlap lookup
  useEffect(() => {
    if (!open || !activeTargetMachineId) {
      setTodayLogs([]);
      setOverlapMachineLogs([]);
      setOverlapOperatorLogs([]);
      setTodayLoggedShiftCodes([]);
      setHmrBounds(null);
      return;
    }

    let cancelled = false;
    const targetDate = logDate || row?.log_date || selectedDate || getISTDateString();
    const editingId = isEditMode ? row?.log_id : null;
    prevEnterMachineIdRef.current = activeTargetMachineId;

    const timer = setTimeout(() => {
      setIsLoadingBounds(true);
      getOrFetchMachineHmrBounds({
        machineId: activeTargetMachineId,
        logDate: targetDate,
        startTime,
        shiftCode: isVariableShift ? null : selectedShiftCode,
        excludeLogId: editingId ?? null,
        operatorId: effectiveOperatorId ?? null,
      })
        .then((bundle) => {
          if (cancelled || !bundle) return;
          const bounds = bundle.bounds;
          setHmrBounds(bounds);
          setOverlapMachineLogs(
            boundsToMachineOverlapCandidates(bounds, activeTargetMachineId, editingId)
          );
          setOverlapOperatorLogs(bundle.operatorOverlapLogs);

          const validDayRows = bounds?.day_logs || [];
          const summaries: MachineDayLogSummary[] = validDayRows
            .filter((d) => !editingId || d.id !== editingId)
            .map((d) => ({
              id: d.id,
              shift_code: d.shift_code || "",
              start_meter: Number(d.start_meter ?? 0),
              end_meter: Number(d.end_meter ?? 0),
              running_hours: Number(
                d.running_hours ?? Math.max(0, Number(d.end_meter ?? 0) - Number(d.start_meter ?? 0))
              ),
              end_time: d.end_time,
              is_standby: Boolean(d.is_standby),
            }));

          setTodayLogs(summaries);
          setTodayLoggedShiftCodes(
            validDayRows
              .filter((d) => (!editingId || d.id !== editingId) && !d.is_standby && d.shift_code)
              .map((d) => String(d.shift_code))
          );

          if (!isEditMode && bounds) {
            setIsStartMeterLocked(bounds.min_start_meter !== null);
            if (!hasUserEditedMetersRef.current) {
              if (bounds.min_start_meter !== null) {
                setStartMeter(String(bounds.min_start_meter));
              } else if (bounds.recommended_start_meter !== null) {
                setStartMeter(String(bounds.recommended_start_meter));
              } else {
                setStartMeter("");
              }
            }

            if (isVariableShift && validDayRows.length > 0 && !hasUserEditedShiftRef.current) {
              const lastDay = validDayRows[validDayRows.length - 1];
              if (lastDay?.end_time) {
                const nextStart = formatTo12Hour(lastDay.end_time);
                if (nextStart) setStartTime(nextStart);
              }
            }
          }
        })
        .catch(() => {
          if (!cancelled) {
            setTodayLogs([]);
            setOverlapMachineLogs([]);
            setOverlapOperatorLogs([]);
            setTodayLoggedShiftCodes([]);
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
  }, [
    open,
    activeTargetMachineId,
    effectiveOperatorId,
    row?.log_id,
    row?.log_date,
    selectedDate,
    logDate,
    startTime,
    selectedShiftCode,
    isVariableShift,
    isEditMode,
  ]);

  // Determine if selected fixed shift is unassigned for operator (Assisted / Edit Override)
  const isShiftUnassigned = useMemo(() => {
    if (isVariableShift || isStandby || !selectedShiftCode || !effectiveOperatorId) return false;
    if (assignedShiftCodes.length === 0) return true;
    const selNorm = selectedShiftCode.replace(/^shift\s*/i, "").trim().toUpperCase();
    return !assignedShiftCodes.some(
      (c) => c.replace(/^shift\s*/i, "").trim().toUpperCase() === selNorm
    );
  }, [isVariableShift, isStandby, selectedShiftCode, assignedShiftCodes, effectiveOperatorId]);

  const isSelectedFixedShiftAlreadyLogged = useMemo(() => {
    if (isVariableShift || isStandby || !selectedShiftCode) return false;
    return todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode));
  }, [isVariableShift, isStandby, selectedShiftCode, todayLoggedShiftCodes]);

  const shiftFetchSeqRef = useRef<number>(0);

  const loadShifts = useCallback(async (clientId: string, bypassCache = false, rowShiftType?: string | null) => {
    const reqId = ++shiftFetchSeqRef.current;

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

    if (!bypassCache && rowShiftType === "variable") {
      setLoadingShifts(false);
      setClientShiftType("variable");
      setClientShifts([]);
      setLoadedConfigClientId(clientId);
      return;
    }

    setLoadingShifts(true);
    try {
      const cfg = await getOrFetchClientShiftConfig(clientId, bypassCache);
      if (reqId !== shiftFetchSeqRef.current) return;
      if (cfg) {
        setClientShiftType(cfg.shiftType);
        setClientShifts(cfg.shiftCodes);
        setLoadedConfigClientId(clientId);
      } else {
        setClientShifts([]);
        setLoadedConfigClientId(null);
      }
    } catch {
      if (reqId === shiftFetchSeqRef.current) {
        setClientShifts([]);
      }
    } finally {
      if (reqId === shiftFetchSeqRef.current) {
        setLoadingShifts(false);
      }
    }
  }, []);

  // Initialize/reset form state when a new row is opened
  useEffect(() => {
    if (row && open) {
      hasUserEditedShiftRef.current = false;
      hasUserEditedMetersRef.current = false;
      hasUserEditedDateRef.current = false;
      prevEnterMachineIdRef.current = row.machine_id || "";
      setSelectedMachineId(row.machine_id || "");
      setLogDate(row.log_date || selectedDate || getISTDateString());
      setSelectedOperatorId(row.operator_id || "");
      const targetInitDate = row.log_date || selectedDate || getISTDateString();
      const isRowEnteredEdit = Boolean(canFullOverride && row.status === "entered" && row.log_id);
      const isTodayTarget = targetInitDate === getISTDateString();
      const hasCurrentMeter = row.current_meter != null && Number(row.current_meter) >= 0;
      const hasEndMeter = row.end_meter != null && Number(row.end_meter) >= 0;
      const baseMeter = isRowEnteredEdit
        ? row.start_meter != null
          ? String(row.start_meter)
          : hasCurrentMeter
            ? String(row.current_meter)
            : "0"
        : isTodayTarget && hasCurrentMeter
          ? String(row.current_meter)
          : "";
      const initEndMeter =
        isRowEnteredEdit && hasEndMeter ? String(row.end_meter) : "";
      setStartMeter(baseMeter);
      setEndMeter(initEndMeter);
      setZeroHmrConfirmed(false);
      setIsStartMeterLocked(!isRowEnteredEdit);

      const rowCached = row.client_id ? getCachedClientShiftConfig(row.client_id) : null;
      const rowIsVar = rowCached
        ? rowCached.shiftType === "variable"
        : row.client_shift_type === "variable";
      setClientShiftType(rowIsVar ? "variable" : "fixed");
      setLoadedConfigClientId(rowCached && row.client_id ? row.client_id : null);
      if (rowCached) {
        setClientShifts(rowCached.shiftCodes);
      } else if (!row.client_id || rowIsVar) {
        setClientShifts([]);
      }

      const initialShift = rowIsVar ? "" : (row.shift_code || "S1");
      setSelectedShiftCode(initialShift);

      const formattedStart = row.shift_start ? formatTo12Hour(row.shift_start) : (rowIsVar ? "08:00 AM" : "06:00 AM");
      const formattedEnd = row.shift_end ? formatTo12Hour(row.shift_end) : (rowIsVar ? "04:00 PM" : "12:00 PM");
      setStartTime(formattedStart || (rowIsVar ? "08:00 AM" : "06:00 AM"));
      setEndTime(formattedEnd || (rowIsVar ? "04:00 PM" : "12:00 PM"));
      setOvertimeHours("0");
      hasManualOvertimeRef.current = false;
      prevAppliedClientIdRef.current = row.client_id || null;

      setIsStandby(false);
      setIsBreakdown(Boolean(row.machine_health_status === "breakdown" && row.status === "entered"));
      setBreakdownStartTime("02:00 PM");
      setBreakdownEndTime("03:00 PM");
      setBreakdownReason(
        row.status === "entered" && row.remarks
          ? stripBreakdownPrefixForRemarks(row.remarks)
          : ""
      );
      setSubmitting(false);
    }
  }, [row, open, selectedDate]);

  // Load & reload client shift codes on open or when SuperAdmin/Admin/Manager switches machine to another client
  useEffect(() => {
    if (!open) return;
    if (!effectiveClientId) {
      shiftFetchSeqRef.current += 1;
      setClientShiftType("fixed");
      setClientShifts([]);
      setLoadedConfigClientId(null);
      setLoadingShifts(false);
      return;
    }
    const knownType = selectedFleetMachine?.client_shift_type || row?.client_shift_type || undefined;
    loadShifts(effectiveClientId, false, knownType);
  }, [open, effectiveClientId, selectedFleetMachine?.client_shift_type, row?.client_shift_type, loadShifts]);

  // Synchronize and auto-resolve the operator's exact client-defined shift (without overwriting manual selections)
  const hasResolvedInitialShiftRef = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !row || loadingShifts) return;

    const currentClientKey = effectiveClientId || null;
    const didSwitchClient =
      canFullOverride && currentClientKey !== prevAppliedClientIdRef.current;

    if (isVariableShift) {
      if (didSwitchClient) {
        prevAppliedClientIdRef.current = currentClientKey;
        hasResolvedInitialShiftRef.current = `${row.log_id || row.machine_id}:${currentClientKey || "var"}`;
        setSelectedShiftCode("");
        hasManualOvertimeRef.current = false;
        setOvertimeHours(shiftEstimate.overtimeHours.toString());
      }
      return;
    }

    if (clientShifts && clientShifts.length > 0) {
      const initKey = `${row.log_id || row.machine_id}:${currentClientKey || "fixed"}:${isEditMode ? "edit" : "enter"}`;
      const hasValidSelection = Boolean(
        selectedShiftCode && clientShifts.some((sc) => isShiftCodeEqual(sc.code, selectedShiftCode))
      );

      if (isEditMode && !didSwitchClient) {
        if (!hasValidSelection && clientShifts[0]) {
          setSelectedShiftCode(clientShifts[0].code);
          const s = formatTo12Hour(clientShifts[0].start_time || clientShifts[0].raw_start_time);
          const e = formatTo12Hour(clientShifts[0].end_time || clientShifts[0].raw_end_time);
          if (s) setStartTime(s);
          if (e) setEndTime(e);
        }
        hasResolvedInitialShiftRef.current = initKey;
        return;
      }

      if (didSwitchClient) {
        prevAppliedClientIdRef.current = currentClientKey;
        hasResolvedInitialShiftRef.current = initKey;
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
        return;
      }

      if (hasValidSelection && hasResolvedInitialShiftRef.current === initKey) {
        return;
      }

      let targetShift = resolveDefaultOperatorShift(
        {
          assigned_shift_code: row.shift_code,
          operator: {
            shift_code: row.shift_code,
            shift_start: row.shift_start,
            shift_end: row.shift_end,
            raw_shift_start: row.shift_start,
            raw_shift_end: row.shift_end,
          },
        },
        clientShifts
      );

      if (
        targetShift &&
        row.status === "entered" &&
        todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, targetShift!.code))
      ) {
        const nextOpen = clientShifts.find(
          (sc) => !todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, sc.code))
        );
        if (nextOpen) {
          targetShift = nextOpen;
        }
      }

      if (targetShift) {
        hasResolvedInitialShiftRef.current = initKey;
        setSelectedShiftCode(targetShift.code);
        const s = formatTo12Hour(targetShift.start_time || targetShift.raw_start_time);
        const e = formatTo12Hour(targetShift.end_time || targetShift.raw_end_time);
        if (s) setStartTime(s);
        if (e) setEndTime(e);
        if (targetShift.default_ot_minutes && targetShift.default_ot_minutes > 0) {
          setOvertimeHours((targetShift.default_ot_minutes / 60).toString());
        }
      }
    }
  }, [clientShifts, row, open, isVariableShift, isEditMode, selectedShiftCode, todayLoggedShiftCodes, loadingShifts, canFullOverride, activeTargetMachineId, effectiveClientId]);

  // Listen for client shifts cache invalidation events
  useEffect(() => {
    const currentClientId = effectiveClientId;
    if (!open || !currentClientId) return;

    const handleInvalidation = (e: Event) => {
      const customEvent = e as CustomEvent<{ clientId?: string }>;
      const targetClientId = customEvent.detail?.clientId;
      if (!targetClientId || targetClientId === currentClientId) {
        loadShifts(currentClientId, true);
      }
    };

    window.addEventListener(CLIENT_SHIFTS_INVALIDATED_EVENT, handleInvalidation);
    return () => {
      window.removeEventListener(CLIENT_SHIFTS_INVALIDATED_EVENT, handleInvalidation);
    };
  }, [open, effectiveClientId, loadShifts]);

  const handleStartMeterChange = useCallback((val: string) => {
    setStartMeter(val);
    setZeroHmrConfirmed(false);
  }, []);

  const startState = parseStrictHmrInput(startMeter);
  const endState = parseStrictHmrInput(endMeter);
  const startNum = !Number.isNaN(startState.value) ? startState.value : 0;
  const endNum = isStandby ? startNum : (!Number.isNaN(endState.value) ? endState.value : 0);

  const hmrValidation = useMemo(() => {
    if (startState.isEmpty || (!isStandby && endState.isEmpty)) return null;
    if (startState.isInvalid || (!isStandby && endState.isInvalid)) {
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
      endMeter: isStandby ? startState.value : endState.value,
      isStandby,
      isBreakdown,
      remarks: breakdownReason,
      isStaffRole: true,
      bounds: hmrBounds,
    });
  }, [startState.isEmpty, startState.isInvalid, startState.value, endState.isEmpty, endState.isInvalid, endState.value, isStandby, isBreakdown, breakdownReason, hmrBounds]);

  useEffect(() => {
    setSubmitError((prev) => (prev ? null : prev));
  }, [open, startMeter, endMeter, breakdownReason, isBreakdown, isStandby, logDate, selectedShiftCode, selectedMachineId]);

  const runningHours = useMemo(() => {
    if (isStandby) return 0;
    if (endState.isEmpty || endState.isInvalid || startState.isInvalid || endNum < startNum) return 0;
    return Math.max(0, Math.round((endNum - startNum) * 10) / 10);
  }, [isStandby, startNum, endNum, endState.isEmpty, endState.isInvalid, startState.isInvalid]);

  const breakdownStats = useMemo(() => {
    if (isStandby || !isBreakdown || !breakdownStartTime || !breakdownEndTime) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isStandby, isBreakdown, breakdownStartTime, breakdownEndTime]);

  const existingTodayMinutes = useMemo(() => {
    return todayLogs.reduce((acc, l) => acc + (Number(l.running_hours) || 0) * 60, 0);
  }, [todayLogs]);

  const shiftEstimate = useMemo(() => {
    if (isStandby) {
      return {
        durationMinutes: 0,
        durationHours: 0,
        regularMinutes: 0,
        regularHours: 0,
        overtimeMinutes: 0,
        overtimeHours: 0,
        isOvernight: false,
        isMechanicalPlausible: true,
        mechanicalWarning: null,
      };
    }

    const bkdMin = isBreakdown && breakdownStats ? breakdownStats.totalMinutes : 0;
    return estimateShiftHoursAndOvertime({
      startTime,
      endTime,
      existingShiftsTodayMinutes: existingTodayMinutes,
      standardDailyMinutes: 480,
      breakdownMinutes: bkdMin,
      standbyMinutes: 0,
      startMeter: startNum,
      endMeter: endNum,
    });
  }, [isStandby, startTime, endTime, existingTodayMinutes, isBreakdown, breakdownStats, startNum, endNum]);

  useEffect(() => {
    if (!open || !isVariableShift || isStandby || hasManualOvertimeRef.current) return;
    setOvertimeHours(shiftEstimate.overtimeHours.toString());
  }, [open, isVariableShift, isStandby, shiftEstimate.overtimeHours]);

  const shiftDurationHours = useMemo(() => {
    if (isStandby) return 0;
    if (isVariableShift) return shiftEstimate.durationHours;
    return calculateEffectiveShiftDurationHours({
      startTime,
      endTime,
      scheduledMinutes: activeShift?.scheduled_minutes,
      normalMinutes: activeShift?.normal_minutes,
      overtimeHours,
    });
  }, [isStandby, isVariableShift, shiftEstimate.durationHours, startTime, endTime, activeShift, overtimeHours]);

  const shiftTiming = useMemo(() => {
    return computeShiftTiming({
      logDate,
      startTime,
      endTime,
    });
  }, [logDate, startTime, endTime]);

  const isFutureShiftEnd = useMemo(() => {
    if (isStandby || !shiftTiming?.isValid || !shiftTiming?.endDateTime) return false;
    return shiftTiming.endDateTime.getTime() > currentTick + 60 * 1000;
  }, [isStandby, shiftTiming, currentTick]);

  const isShiftTimingInvalid = useMemo(() => {
    if (isStandby) return false;
    return Boolean(!shiftTiming?.isValid);
  }, [isStandby, shiftTiming]);

  const isShiftSlotConflicting = useCallback(
    (code: string) => {
      if (!activeTargetMachineId || !logDate || isStandby || isVariableShift) return false;
      const sc = clientShifts.find((c) => isShiftCodeEqual(c.code, code));
      const candStart = sc ? (formatTo12Hour(sc.start_time || sc.raw_start_time) || startTime) : startTime;
      const candEnd = sc ? (formatTo12Hour(sc.end_time || sc.raw_end_time) || endTime) : endTime;
      return checkCandidateMachineShiftOverlap({
        machineLogs: overlapMachineLogs,
        operatorLogs: overlapOperatorLogs,
        targetMachineId: activeTargetMachineId,
        targetMachineCode: effectiveMachineCode,
        excludeLogId: isEditMode ? row?.log_id : null,
        startDate: logDate,
        startTime: candStart,
        endTime: candEnd,
        shiftCode: code,
        isVariableShift: false,
      }).hasOverlap;
    },
    [
      activeTargetMachineId,
      logDate,
      isStandby,
      isVariableShift,
      clientShifts,
      startTime,
      endTime,
      overlapMachineLogs,
      overlapOperatorLogs,
      effectiveMachineCode,
      isEditMode,
      row?.log_id,
    ]
  );

  const machineOverlapCheck = useMemo(() => {
    if (!activeTargetMachineId || !logDate || isStandby) {
      return { hasOverlap: false as const };
    }
    return checkCandidateMachineShiftOverlap({
      machineLogs: overlapMachineLogs,
      operatorLogs: overlapOperatorLogs,
      targetMachineId: activeTargetMachineId,
      targetMachineCode: effectiveMachineCode,
      excludeLogId: isEditMode ? row?.log_id : null,
      startDate: logDate,
      startTime,
      endDate: shiftTiming?.resolvedEndDate || logDate,
      endTime,
      shiftCode: isVariableShift ? null : selectedShiftCode,
      isVariableShift,
    });
  }, [
    activeTargetMachineId,
    effectiveMachineCode,
    overlapMachineLogs,
    overlapOperatorLogs,
    isEditMode,
    row?.log_id,
    logDate,
    startTime,
    endTime,
    shiftTiming?.resolvedEndDate,
    isVariableShift,
    selectedShiftCode,
    isStandby,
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
    if (row?.machine_id && !list.some((m) => m.id === row.machine_id)) {
      list.unshift({
        id: row.machine_id,
        machine_id: row.machine_code,
        machine_code: row.machine_code,
        machine_name: row.machine_model || row.machine_code,
        model: row.machine_model,
        serial_number: row.machine_serial_number,
        status: row.machine_status || "rented",
        health_status: row.machine_health_status || "active",
        client_name: row.client_name,
      });
    }
    return list;
  }, [fleetMachines, row]);

  const operatorSelectItems: UserSelectItem[] = useMemo(() => {
    const list: UserSelectItem[] = availableOperators.map((op) => ({
      id: op.id,
      full_name: op.full_name,
      employee_id: op.employee_id,
      role: "operator",
      status: "active",
    }));
    if (row?.operator_id && row.operator_name && row.operator_name !== "Unassigned" && !list.some((u) => u.id === row.operator_id)) {
      list.unshift({
        id: row.operator_id,
        full_name: row.operator_name,
        employee_id: row.operator_employee_id,
        role: "operator",
        status: "active",
      });
    }
    return list;
  }, [availableOperators, row?.operator_id, row?.operator_name, row?.operator_employee_id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!row || submitting || submittingRef.current) return;

    const normalizedUserRole = (userRole || "").toLowerCase().trim().replace(/[\s-]/g, "_");
    if (normalizedUserRole && !["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(normalizedUserRole)) {
      toast("error", "Access Denied", "Only supervisors, managers, and administrators can enter assisted shift logs.");
      return;
    }

    if (isEditMode && !canFullOverride) {
      toast("error", "Management Access Required", "Only Super Admin, Admin, or Manager can edit submitted shift logs.");
      return;
    }

    if (!effectiveOperatorId) {
      toast("error", "Select an Operator", "Select the operator for this shift.");
      return;
    }

    if (!activeTargetMachineId) {
      toast("error", "Select a Machine", "Select the equipment for this shift.");
      return;
    }

    if (!isVariableShift && (!selectedShiftCode || !selectedShiftCode.trim())) {
      toast("error", "Select a Shift", "Select a shift slot before submitting.");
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
        `Shift ${selectedShiftCode} is already logged on ${effectiveMachineCode} for ${formatDate(logDate)}.`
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

    if (!isStandby && (endState.isEmpty || endState.isInvalid)) {
      reportHmrIssue("Meter Reading Error", "Enter a valid numeric End HMR.");
      return;
    }

    const boundsCheck = validateHmrEntryBounds({
      startMeter: startState.value,
      endMeter: isStandby ? startState.value : endState.value,
      isStandby,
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

    if (shiftTiming?.endDateTime && shiftTiming.endDateTime.getTime() > Date.now() + 60 * 1000) {
      toast("error", "Shift In Progress", `Shift ends at ${formatTo12Hour(endTime) || endTime}. Submit after it finishes.`);
      return;
    }

    if (isBreakdown) {
      if (!breakdownStartTime || !breakdownEndTime) {
        toast("error", "Breakdown Time Required", "Enter both breakdown start and end times.");
        return;
      }
      const maxAllowedDuration = shiftDurationHours > 0 ? shiftDurationHours : 24;
      if (breakdownStats && breakdownStats.durationDecimalHours > maxAllowedDuration) {
        toast(
          "error",
          "Breakdown Too Long",
          "Breakdown time cannot exceed the shift duration."
        );
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);

    let bkdDurationStr: string | undefined;
    let bkdHours = 0;
    if (isBreakdown && breakdownStats?.isValid) {
      bkdDurationStr = breakdownStats.fullBreakdownString;
      bkdHours = breakdownStats.durationDecimalHours;
    }

    const finalRemarks = breakdownReason.trim();

    const effectiveShift = isVariableShift
      ? undefined
      : (selectedShiftCode || row.shift_code || "S1").replace(/^shift\s*/i, "").trim().toUpperCase();

    try {
      if (isEditMode && row.log_id) {
        const res = await updateOperatorHourLogAction({
          logId: row.log_id,
          machineId: activeTargetMachineId,
          operatorId: effectiveOperatorId,
          clientId: effectiveClientId || undefined,
          startDate: logDate,
          endDate: shiftTiming?.resolvedEndDate || logDate,
          startMeter: startNum,
          endMeter: endNum,
          startTime,
          endTime,
          overtimeHours: parseFloat(overtimeHours) || 0,
          isBreakdown,
          breakdownStartTime: isBreakdown ? breakdownStartTime : undefined,
          breakdownEndTime: isBreakdown ? breakdownEndTime : undefined,
          breakdownDuration: bkdDurationStr,
          breakdownHours: bkdHours,
          shiftCode: effectiveShift,
          shift: effectiveShift ? `Shift ${effectiveShift}` : undefined,
          machineCondition: isBreakdown ? "breakdown" : "good",
          remarks: finalRemarks,
        });

        if (res.success) {
          invalidateMachineHmrBoundsCache(activeTargetMachineId);
          if (row.machine_id && row.machine_id !== activeTargetMachineId) {
            invalidateMachineHmrBoundsCache(row.machine_id);
          }
          toast(
            "success",
            "Shift Log Updated",
            activeTargetMachineId !== row.machine_id
              ? `Shift entry moved to ${effectiveMachineCode} and saved.`
              : `Successfully updated shift entry for ${effectiveOperatorName}.`
          );

          try {
            const supabase = createSupabaseBrowserClient();
            const rosterChannel = supabase.channel("operations-roster");
            rosterChannel.subscribe((status: string) => {
              if (status === "SUBSCRIBED") {
                rosterChannel.send({
                  type: "broadcast",
                  event: "roster_updated",
                  payload: {
                    machineId: activeTargetMachineId,
                    previousMachineId: row.machine_id,
                    operatorId: effectiveOperatorId,
                    logId: row.log_id,
                    logDate,
                  },
                });
              }
            });
          } catch {
            // Non-blocking broadcast
          }

          onSuccess({
            machineId: activeTargetMachineId,
            previousMachineId: row.machine_id,
            machineCode: effectiveMachineCode,
            editedLogId: row.log_id,
            operatorId: effectiveOperatorId,
            startMeter: startNum,
            endMeter: endNum,
            runningHours,
            shiftCode: isVariableShift ? null : (effectiveShift || null),
            logDate,
          });
          onClose();
        } else {
          setSubmitError({ title: res.errorTitle || "Update Failed", message: res.error || "Could not update shift entry." });
          toast("error", res.errorTitle || "Update Failed", res.error || "Could not update shift entry.");
        }
        return;
      }

      const deterministicKey = isVariableShift
        ? `ihl_assisted_${activeTargetMachineId}_${effectiveOperatorId}_${logDate}_var_${(startTime || "").replace(/\s+/g, "")}_${(endTime || "").replace(/\s+/g, "")}`
        : `ihl_assisted_${activeTargetMachineId}_${effectiveOperatorId}_${logDate}_${effectiveShift}`;

      const matchedAss = isVariableShift
        ? assignedShiftRecords[0]
        : assignedShiftRecords.find((r) => isShiftCodeEqual(r.shift_code, effectiveShift));

      const res = await submitOperatorHourLogAction({
        machineId: activeTargetMachineId,
        operatorId: effectiveOperatorId!,
        assignmentId: matchedAss?.id || undefined,
        clientId: effectiveClientId || undefined,
        startDate: logDate,
        startMeter: startNum,
        endMeter: endNum,
        startTime,
        endTime,
        overtimeHours: parseFloat(overtimeHours) || 0,
        isBreakdown,
        breakdownStartTime: isBreakdown ? breakdownStartTime : undefined,
        breakdownEndTime: isBreakdown ? breakdownEndTime : undefined,
        breakdownDuration: bkdDurationStr,
        breakdownHours: bkdHours,
        isStandby: false,
        shiftCode: effectiveShift,
        machineCondition: isBreakdown ? "breakdown" : "good",
        remarks: finalRemarks || undefined,
        idempotencyKey: deterministicKey,
      });

      if (res.success) {
        invalidateMachineHmrBoundsCache(activeTargetMachineId);
        toast(
          "success",
          "Shift Log Recorded",
          `Successfully entered shift log for ${effectiveOperatorName}.`
        );

        try {
          const supabase = createSupabaseBrowserClient();
          const alertChannel = supabase.channel(`operator-alerts:${effectiveOperatorId}`);
          alertChannel.subscribe((status: string) => {
            if (status === "SUBSCRIBED") {
              alertChannel.send({
                type: "broadcast",
                event: "assisted_shift_logged",
                payload: {
                  title: "Shift Logged on Your Behalf",
                  body: `A manager recorded your shift on equipment ${effectiveMachineCode} (${runningHours}h).`,
                  operatorId: effectiveOperatorId,
                  operatorName: effectiveOperatorName,
                  machineCode: effectiveMachineCode,
                  runningHours,
                  logDate,
                },
              });
            }
          });
        } catch (bcastErr) {
          console.warn("Failed to dispatch operator alert broadcast:", bcastErr);
        }

        try {
          const supabase = createSupabaseBrowserClient();
          const rosterChannel = supabase.channel("operations-roster");
          rosterChannel.subscribe((status: string) => {
            if (status === "SUBSCRIBED") {
              rosterChannel.send({
                type: "broadcast",
                event: "log_entered",
                payload: {
                  machineId: activeTargetMachineId,
                  previousMachineId: row.machine_id,
                  operatorId: effectiveOperatorId,
                  shiftCode: isVariableShift ? null : (effectiveShift || null),
                  startMeter: startNum,
                  endMeter: endNum,
                  runningHours,
                  logDate,
                },
              });
            }
          });
        } catch (rosterErr) {
          console.warn("Failed to dispatch roster broadcast:", rosterErr);
        }

        onSuccess({
          machineId: activeTargetMachineId,
          previousMachineId: row.machine_id,
          machineCode: effectiveMachineCode,
          operatorId: effectiveOperatorId,
          startMeter: startNum,
          endMeter: endNum,
          runningHours,
          shiftCode: isVariableShift ? null : (effectiveShift || null),
          logDate,
        });
        onClose();
      } else {
        setSubmitError({ title: res.errorTitle || "Couldn't Submit Shift", message: res.error || "Unable to save this shift right now." });
        toast("error", res.errorTitle || "Couldn't Submit Shift", res.error || "Unable to save this shift right now.");
      }
    } catch (err: unknown) {
      const parsed = parseOperationalErrorMessage(err, {
        logDate,
        startTime,
        endTime,
        shiftCode: effectiveShift,
        machineCode: effectiveMachineCode,
        startMeter: startNum,
        endMeter: endNum,
        assignedShifts: assignedShiftRecords
          .map((r) => r.shift_code)
          .filter((c): c is string => Boolean(c)),
      });
      setSubmitError({ title: parsed.title, message: parsed.message });
      toast("error", parsed.title, parsed.message);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const shiftBadgeLabel = useMemo(() => {
    if (!displayRow) return "";
    if (isStandby) return "Full-Day Standby";
    if (isVariableShift) return "Variable Shift";
    const code = activeShift?.code || selectedShiftCode || displayRow.shift_code || "";
    return formatShiftSlotName({
      code,
      name: activeShift?.name || displayRow.shift_name,
    });
  }, [displayRow, isStandby, isVariableShift, activeShift?.code, activeShift?.name, selectedShiftCode]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      origin={origin}
      size="lg"
      title={isEditMode ? "Edit Shift Entry" : "Assisted Shift Entry"}
    >
      {displayRow && (
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Operator & Machine Context Card */}
          <div className="p-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-2.5">
            {/* Row 1: Operator Name (Static when assigned; picker only on unassigned rows) */}
            {displayRow.operator_id ? (
              <div
                data-testid="static-operator-row"
                className="flex items-center justify-between gap-2 min-w-0"
              >
                <span className="font-semibold text-sm text-[var(--color-ink)] truncate">
                  {effectiveOperatorName}
                </span>
                {displayRow.operator_employee_id && (
                  <span className="text-[11px] font-mono text-[var(--color-mute)] shrink-0 tabular-nums">
                    {displayRow.operator_employee_id}
                  </span>
                )}
              </div>
            ) : (
              <UserSelect
                label="Operator"
                users={operatorSelectItems}
                value={selectedOperatorId}
                onChange={(operatorId) => setSelectedOperatorId(operatorId)}
                isLoading={loadingOperators}
                placeholder={loadingOperators ? "Loading active operators..." : "Choose active operator..."}
                compact
                compactMetaRow
                required
              />
            )}

            {/* Row 2: Shift Name & Shift Time on ONE single row below the user name */}
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="min-w-0 flex items-center overflow-hidden">
                {isStandby ? (
                  <Badge variant="warning" className="text-[10px] sm:text-[11px] px-2 py-0.5 font-mono max-w-full min-w-0 whitespace-nowrap">
                    <span className="truncate">{shiftBadgeLabel}</span>
                  </Badge>
                ) : isVariableShift ? (
                  <Badge variant="info" className="text-[10px] sm:text-[11px] px-2 py-0.5 font-mono max-w-full min-w-0 whitespace-nowrap">
                    <span className="truncate">{shiftBadgeLabel}</span>
                  </Badge>
                ) : (
                  <Badge variant={isShiftUnassigned ? "warning" : "info"} className="text-[10px] sm:text-[11px] px-2 py-0.5 font-mono max-w-full min-w-0 whitespace-nowrap">
                    <span className="truncate">{shiftBadgeLabel}</span>
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-1 text-[10px] sm:text-xs text-muted-foreground font-mono whitespace-nowrap shrink-0 tabular-nums">
                <Clock size={12} className="h-3 w-3 shrink-0" />
                <span>{isStandby ? "0h Idle Standby" : `${startTime} – ${endTime}`}</span>
              </div>
            </div>

            {/* Read-only context line only for Supervisor (!canFullOverride), who has no Machine dropdown */}
            {!canFullOverride && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-muted-foreground pt-1 border-t border-[var(--color-hairline)]/60">
                <div className="flex items-center gap-1.5 truncate">
                  <Truck size={12} className="h-3 w-3 shrink-0 text-sky-500" />
                  <span className="font-mono">{effectiveMachineCode}</span>
                </div>
                <div className="flex items-center gap-1.5 truncate">
                  <Building size={12} className="h-3 w-3 shrink-0 text-amber-500" />
                  <span className="truncate">{effectiveClientName || "Not Rented"}</span>
                </div>
              </div>
            )}

            {/* SuperAdmin / Admin / Manager Machine Selector with Rented Client Badge directly above */}
            {canFullOverride && (
              <div className="pt-2 border-t border-[var(--color-hairline)]/60">
                <MachineSelect
                  label="Machine"
                  labelRight={
                    <span
                      data-testid="machine-rented-client-badge"
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] sm:text-[11px] font-medium border min-w-0 max-w-full",
                        effectiveClientName
                          ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25"
                          : "bg-neutral-500/10 text-[var(--color-mute)] border-[var(--color-hairline)]"
                      )}
                      title={effectiveClientName ? `Rented to ${effectiveClientName}` : "Not currently rented to a client"}
                    >
                      <Building size={10} className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">
                        {effectiveClientName ? `Rented: ${effectiveClientName}` : "Not Rented"}
                      </span>
                    </span>
                  }
                  machines={machineSelectItems}
                  value={activeTargetMachineId}
                  onChange={(machineId) => {
                    if (machineId) setSelectedMachineId(machineId);
                  }}
                  isLoading={loadingFleetMachines}
                  placeholder={loadingFleetMachines ? "Loading operational machines..." : "Search or select machine..."}
                  error={machineOverlapCheck.hasOverlap ? "Shift overlap conflict" : undefined}
                  compact
                />
              </div>
            )}
          </div>

          {/* HMR Inputs */}
          <HMRInputs
            startMeter={startMeter}
            endMeter={isStandby ? startMeter : endMeter}
            onStartMeterChange={(val) => {
              hasUserEditedMetersRef.current = true;
              handleStartMeterChange(val);
            }}
            onEndMeterChange={(val) => {
              if (!isStandby) {
                hasUserEditedMetersRef.current = true;
                setZeroHmrConfirmed(false);
                setEndMeter(val);
              }
            }}
            runningHours={runningHours}
            isStartMeterLocked={isStartMeterLocked}
            canUnlockStartMeter={true}
            onToggleLock={() => setIsStartMeterLocked(!isStartMeterLocked)}
            bounds={hmrBounds}
            isLoadingBounds={isLoadingBounds}
            isStaffRole={true}
            isStandby={isStandby}
            isBreakdown={isBreakdown}
            remarks={breakdownReason}
            onRemarksChange={setBreakdownReason}
            zeroHmrConfirmed={zeroHmrConfirmed}
            onZeroHmrConfirmChange={setZeroHmrConfirmed}
            serverError={submitError}
          />

          {/* Shift Timings, Client Shifts & Variable Calculation */}
          <ShiftInputs
            logDate={logDate}
            onLogDateChange={(val) => {
              hasUserEditedDateRef.current = true;
              setLogDate(val);
            }}
            startTime={startTime}
            endTime={endTime}
            onStartTimeChange={(val) => {
              hasUserEditedShiftRef.current = true;
              hasManualOvertimeRef.current = false;
              setStartTime(val);
            }}
            onEndTimeChange={(val) => {
              hasUserEditedShiftRef.current = true;
              hasManualOvertimeRef.current = false;
              setEndTime(val);
            }}
            overtimeHours={overtimeHours}
            onOvertimeChange={(val) => {
              hasUserEditedShiftRef.current = true;
              hasManualOvertimeRef.current = true;
              setOvertimeHours(val);
            }}
            shiftDurationHours={shiftDurationHours}
            isVariableShift={isVariableShift}
            shiftCodes={isVariableShift ? [] : clientShifts}
            emptyShiftsMessage={
              effectiveClientId
                ? undefined
                : "This machine is not currently rented to a client. Select a rented machine from the Machine dropdown."
            }
            assignedShiftCodes={isVariableShift ? [] : assignedShiftCodes}
            todayLoggedShiftCodes={isVariableShift ? [] : todayLoggedShiftCodes}
            todayLogs={todayLogs}
            selectedShiftCode={isVariableShift ? "" : selectedShiftCode}
            onSelectShiftCode={(code) => {
              hasUserEditedShiftRef.current = true;
              setSelectedShiftCode(code);
            }}
            isConflicting={isShiftSlotConflicting}
            mechanicalWarning={isVariableShift ? shiftEstimate.mechanicalWarning : null}
            regularHoursToday={isVariableShift ? shiftEstimate.regularHours : undefined}
            allowAnyPast={canFullOverride}
            allowOvertimeInput={canFullOverride}
            isLoadingShifts={loadingShifts}
            hideInlineAlerts
          />

          {/* Unified Shift-Related Errors & Warnings Slot */}
          {(machineOverlapCheck.hasOverlap ||
            (!isVariableShift && !isStandby && isSelectedFixedShiftAlreadyLogged) ||
            isShiftTimingInvalid ||
            isFutureShiftEnd ||
            (isVariableShift && Boolean(shiftEstimate.mechanicalWarning)) ||
            (!isVariableShift && !isStandby && isShiftUnassigned)) && (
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

              {!isVariableShift && !isStandby && isSelectedFixedShiftAlreadyLogged && !machineOverlapCheck.hasOverlap && (
                <div
                  role="alert"
                  className="p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug font-medium break-words">
                    Shift {selectedShiftCode} already logged on {effectiveMachineCode} ({logDate}).
                  </div>
                </div>
              )}

              {isShiftTimingInvalid && (
                <div
                  role="alert"
                  className="p-2 sm:p-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <div className="flex-1 min-w-0 text-[11px] sm:text-xs leading-snug font-medium break-words">
                    {shiftTiming?.errorMessage || "Shift end time must be after start time."}
                  </div>
                </div>
              )}

              {!isShiftTimingInvalid && isFutureShiftEnd && (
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
                !isStandby &&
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

          {/* Breakdown Section (Operational Shifts Only — includes only breakdown remarks) */}
          {!isStandby && (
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
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--color-hairline)]">
            <Button
              type="button"
              variant="secondary"
              onClick={onClose}
              disabled={submitting}
              className="text-xs font-semibold flex-1 sm:flex-none h-11 sm:h-9"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={
                !effectiveOperatorId ||
                machineOverlapCheck.hasOverlap ||
                isShiftTimingInvalid ||
                hmrValidation?.isValid === false ||
                (Boolean(
                  isZeroRunningHoursEntry({
                    startMeter: startNum,
                    endMeter: isStandby ? startNum : endNum,
                    isStandby,
                    isBreakdown,
                  })
                ) && !zeroHmrConfirmed) ||
                (!isStandby && (!endMeter.trim() || startNum < 0 || endNum < startNum || isSelectedFixedShiftAlreadyLogged))
              }
              icon={isEditMode ? <Save size={14} className="h-3.5 w-3.5" /> : <Send size={14} className="h-3.5 w-3.5" />}
              className="text-xs font-semibold flex-1 sm:flex-none h-11 sm:h-9"
            >
              {isEditMode ? "Save Changes" : isShiftUnassigned ? "Submit Override Log" : "Submit Shift Log"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

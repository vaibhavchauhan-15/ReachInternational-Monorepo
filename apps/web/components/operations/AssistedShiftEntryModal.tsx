"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Modal, Button, useToast, Badge, MotionCollapse, useRetainedValue } from "@/components/ui";
import { MachineSelect, type MachineSelectItem } from "@/components/ui/MachineSelect";
import { HMRInputs } from "@/components/operations/entry/HMRInputs";
import { ShiftInputs } from "@/components/operations/entry/ShiftInputs";
import { BreakdownSection } from "@/components/operations/entry/BreakdownSection";
import { submitOperatorHourLogAction, updateOperatorHourLogAction } from "@/app/actions/operators";
import { getAssignableMachinesAction } from "@/app/actions/assignments";
import { getClientShiftCodesAction } from "@/app/actions/clients";
import { isAdminRole } from "@reachinternational/permissions";
import {
  getISTDateString,
  addDaysToDateStr,
  formatDate,
  formatTo12Hour,
  computeBreakdownDuration,
  resolveDefaultOperatorShift,
  calculateEffectiveShiftDurationHours,
  computeShiftTiming,
  estimateShiftHoursAndOvertime,
  isShiftCodeEqual,
  checkCandidateMachineShiftOverlap,
  type ShiftLogOverlapCandidate,
  parseOperationalErrorMessage,
} from "@reachinternational/utils";
import type { TodayShiftMonitorRow, ClientShiftCode } from "@reachinternational/types";
import { Clock, Send, Building, Truck, AlertTriangle, Users, Save } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import {
  getCachedClientShifts,
  setCachedClientShifts,
  CLIENT_SHIFTS_INVALIDATED_EVENT,
} from "@/lib/cache/client-shifts-cache";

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

interface EditFleetMachine {
  id: string;
  machine_id: string;
  model: string;
  serial_number: string | null;
  status: string;
  health_status: string;
  client_id: string | null;
  site_id: string | null;
  client_name: string | null;
  client_shift_type?: "fixed" | "variable";
}

export function AssistedShiftEntryModal({
  open,
  onClose,
  row,
  userRole,
  selectedDate,
  onSuccess,
}: AssistedShiftEntryModalProps) {
  const { toast } = useToast();
  const isAdmin = isAdminRole(userRole);
  const isEditMode = Boolean(isAdmin && row?.status === "entered" && row?.log_id);

  const [logDate, setLogDate] = useState<string>(() => row?.log_date || selectedDate || getISTDateString());
  const [startMeter, setStartMeter] = useState<string>("0");
  const [endMeter, setEndMeter] = useState<string>("");
  const [isStartMeterLocked, setIsStartMeterLocked] = useState<boolean>(true);

  const [selectedMachineId, setSelectedMachineId] = useState<string>(() => row?.machine_id || "");
  const [fleetMachines, setFleetMachines] = useState<EditFleetMachine[]>([]);
  const [loadingFleetMachines, setLoadingFleetMachines] = useState<boolean>(false);

  const [selectedOperatorId, setSelectedOperatorId] = useState<string>("");
  const [availableOperators, setAvailableOperators] = useState<Array<{ id: string; full_name: string; employee_id?: string | null }>>([]);

  const [clientShiftType, setClientShiftType] = useState<"fixed" | "variable">("fixed");
  const [clientShifts, setClientShifts] = useState<ClientShiftCode[]>([]);
  const [assignedShiftCodes, setAssignedShiftCodes] = useState<string[]>([]);
  const [assignedShiftRecords, setAssignedShiftRecords] = useState<Array<{ id: string; shift_code: string | null }>>([]);
  const [todayLogs, setTodayLogs] = useState<MachineDayLogSummary[]>([]);
  const [overlapMachineLogs, setOverlapMachineLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [overlapOperatorLogs, setOverlapOperatorLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [todayLoggedShiftCodes, setTodayLoggedShiftCodes] = useState<string[]>([]);
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>("S1");

  const activeTargetMachineId = isEditMode && selectedMachineId ? selectedMachineId : (row?.machine_id || "");
  const selectedFleetMachine = useMemo(
    () => fleetMachines.find((m) => m.id === activeTargetMachineId) || null,
    [fleetMachines, activeTargetMachineId]
  );
  const effectiveMachineCode = selectedFleetMachine?.machine_id || row?.machine_code || "";
  const effectiveClientId =
    isEditMode && selectedFleetMachine
      ? selectedFleetMachine.client_id
      : (row?.client_id || null);
  const effectiveClientName =
    isEditMode && selectedFleetMachine
      ? (selectedFleetMachine.client_name || "Direct Client")
      : (row?.client_name || "Direct Client");

  const isVariableShift =
    isEditMode && selectedFleetMachine?.client_shift_type
      ? selectedFleetMachine.client_shift_type === "variable"
      : (row?.client_shift_type === "variable" || clientShiftType === "variable");

  const [startTime, setStartTime] = useState<string>("06:00 AM");
  const [endTime, setEndTime] = useState<string>("12:00 PM");
  const [overtimeHours, setOvertimeHours] = useState<string>("0");

  const [isStandby, setIsStandby] = useState<boolean>(false);

  const [isBreakdown, setIsBreakdown] = useState<boolean>(false);
  const [breakdownStartTime, setBreakdownStartTime] = useState<string>("02:00 PM");
  const [breakdownEndTime, setBreakdownEndTime] = useState<string>("03:00 PM");
  const [breakdownReason, setBreakdownReason] = useState<string>("");

  const [submitting, setSubmitting] = useState<boolean>(false);
  const submittingRef = useRef<boolean>(false);

  const effectiveOperatorId = row?.operator_id || selectedOperatorId || undefined;
  const effectiveOperatorName = useMemo(() => {
    if (row?.operator_id && row.operator_name && row.operator_name !== "Unassigned") {
      return row.operator_name;
    }
    const op = availableOperators.find((o) => o.id === selectedOperatorId);
    return op?.full_name || "Selected Operator";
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

  // Fetch assignable operational fleet when an Admin opens Edit Shift mode
  useEffect(() => {
    if (!open || !isEditMode) {
      setFleetMachines([]);
      return;
    }
    let active = true;
    setLoadingFleetMachines(true);
    getAssignableMachinesAction()
      .then((res) => {
        if (!active) return;
        if (res.success && Array.isArray(res.machines)) {
          setFleetMachines(res.machines);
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
  }, [open, isEditMode]);

  // Hydrate full breakdown, overtime & timing fields when editing an entered log
  useEffect(() => {
    if (!open || !isEditMode || !row?.log_id) return;
    let cancelled = false;
    const supabase = createSupabaseBrowserClient();
    supabase
      .from("machine_hour_logs")
      .select("id, machine_id, client_id, log_date, start_time, end_time, start_meter, end_meter, overtime_hours, is_breakdown, breakdown_start_time, breakdown_end_time, breakdown_duration, breakdown_hours, shift_code, remarks")
      .eq("id", row.log_id)
      .maybeSingle()
      .then(({ data }: { data: any }) => {
        if (cancelled || !data) return;
        if (data.log_date) setLogDate(String(data.log_date).split("T")[0]);
        if (data.start_meter != null) setStartMeter(String(data.start_meter));
        if (data.end_meter != null) setEndMeter(String(data.end_meter));
        if (data.start_time) setStartTime(formatTo12Hour(data.start_time) || data.start_time);
        if (data.end_time) setEndTime(formatTo12Hour(data.end_time) || data.end_time);
        if (data.overtime_hours != null) setOvertimeHours(String(data.overtime_hours));
        const bkd = Boolean(data.is_breakdown);
        setIsBreakdown(bkd);
        if (data.breakdown_start_time) {
          setBreakdownStartTime(formatTo12Hour(data.breakdown_start_time) || data.breakdown_start_time);
        }
        if (data.breakdown_end_time) {
          setBreakdownEndTime(formatTo12Hour(data.breakdown_end_time) || data.breakdown_end_time);
        }
        if (bkd && data.remarks) {
          setBreakdownReason(String(data.remarks).trim());
        }
        if (data.shift_code) {
          setSelectedShiftCode(String(data.shift_code));
        }
      })
      .catch(() => {
        // Fallback fields already populated from monitor row
      });
    return () => {
      cancelled = true;
    };
  }, [open, isEditMode, row?.log_id]);

  // Load active operators when opening an unassigned equipment row
  useEffect(() => {
    if (!open || !row || row.operator_id) return;
    let active = true;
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
      });
    return () => {
      active = false;
    };
  }, [open, row]);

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

  // Fetch machine's valid logs (+/-1 day for overnight overlap checks) + operator's other logs + latest historical meter reading
  useEffect(() => {
    if (!open || !activeTargetMachineId) {
      setTodayLogs([]);
      setOverlapMachineLogs([]);
      setOverlapOperatorLogs([]);
      setTodayLoggedShiftCodes([]);
      return;
    }

    let cancelled = false;
    const targetDate = logDate || row?.log_date || selectedDate || getISTDateString();
    const prevDate = addDaysToDateStr(targetDate, -1);
    const nextDate = addDaysToDateStr(targetDate, 1);
    const supabase = createSupabaseBrowserClient();

    Promise.all([
      supabase
        .from("machine_hour_logs")
        .select("id, machine_id, shift_code, start_meter, end_meter, running_hours, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date, created_at, replaces_log_id")
        .eq("machine_id", activeTargetMachineId)
        .gte("log_date", prevDate)
        .lte("log_date", nextDate)
        .order("start_time", { ascending: true }),
      effectiveOperatorId
        ? supabase
            .from("machine_hour_logs")
            .select("id, machine_id, shift_code, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date, machine:machines(machine_id)")
            .eq("operator_id", effectiveOperatorId)
            .neq("machine_id", activeTargetMachineId)
            .gte("log_date", prevDate)
            .lte("log_date", nextDate)
        : Promise.resolve({ data: [] }),
      supabase
        .from("machine_hour_logs")
        .select("id, end_meter, log_date, created_at")
        .eq("machine_id", activeTargetMachineId)
        .lte("log_date", targetDate)
        .not("end_meter", "is", null)
        .order("log_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(8),
      supabase
        .from("machines")
        .select("hour_meter")
        .eq("id", activeTargetMachineId)
        .single(),
    ])
      .then(async ([windowRes, opRes, histRes, mRes]) => {
        if (cancelled) return;
        const windowRows = (windowRes.data || []) as any[];
        const opRows = (opRes.data || []) as any[];
        const histRows = (histRes.data || []) as any[];
        const candidateIds = Array.from(
          new Set([
            ...windowRows.map((d) => d.id),
            ...opRows.map((o) => o.id),
            ...histRows.map((h) => h.id),
          ])
        );

        let rejectedIds = new Set<string>();
        let replacedIds = new Set<string>();
        if (candidateIds.length > 0) {
          const [revRes, repRes] = await Promise.all([
            supabase
              .from("machine_log_reviews")
              .select("log_id")
              .in("log_id", candidateIds)
              .eq("status", "rejected"),
            supabase
              .from("machine_hour_logs")
              .select("replaces_log_id")
              .in("replaces_log_id", candidateIds),
          ]);
          rejectedIds = new Set((revRes.data || []).map((r: any) => r.log_id));
          replacedIds = new Set((repRes.data || []).map((r: any) => r.replaces_log_id).filter(Boolean));
        }
        if (cancelled) return;

        const editingId = isEditMode ? row?.log_id : null;
        const validWindowRows = windowRows.filter(
          (d) => d.id !== editingId && !rejectedIds.has(d.id) && !replacedIds.has(d.id)
        );
        const validDayRows = validWindowRows.filter(
          (d) => String(d.log_date || "").split("T")[0] === targetDate
        );
        const validOpRows = opRows
          .filter((o) => o.id !== editingId && !rejectedIds.has(o.id) && !replacedIds.has(o.id))
          .map((o) => ({
            ...o,
            machine_code: Array.isArray(o.machine) ? o.machine[0]?.machine_id : o.machine?.machine_id,
          }));
        const validHistRows = histRows.filter(
          (h) => h.id !== editingId && !rejectedIds.has(h.id) && !replacedIds.has(h.id)
        );

        setOverlapMachineLogs(validWindowRows);
        setOverlapOperatorLogs(validOpRows);

        const summaries: MachineDayLogSummary[] = validDayRows.map((d) => ({
          id: d.id,
          shift_code: d.shift_code || "",
          start_meter: Number(d.start_meter ?? 0),
          end_meter: Number(d.end_meter ?? 0),
          running_hours: Number(d.running_hours ?? Math.max(0, Number(d.end_meter ?? 0) - Number(d.start_meter ?? 0))),
          end_time: d.end_time,
          is_standby: Boolean(d.is_standby),
        }));

        setTodayLogs(summaries);
        setTodayLoggedShiftCodes(
          validDayRows
            .filter((d) => !d.is_standby && d.shift_code)
            .map((d) => String(d.shift_code))
        );

        if (!isEditMode) {
          const latestHistMeter = validHistRows[0]?.end_meter ?? mRes.data?.hour_meter ?? null;
          if (latestHistMeter != null && Number(latestHistMeter) >= 0) {
            const resolvedStr = String(latestHistMeter);
            setStartMeter(resolvedStr);
            setEndMeter((prev) => (prev === "" || prev === "0" || Number(prev) < Number(resolvedStr) ? resolvedStr : prev));
          }

          if (isVariableShift && validDayRows.length > 0) {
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
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, activeTargetMachineId, effectiveOperatorId, row?.log_id, row?.log_date, selectedDate, logDate, isVariableShift, isEditMode]);

  // Determine if manager is logging for an unassigned shift (Assisted Override)
  const isShiftUnassigned = useMemo(() => {
    if (isVariableShift || !selectedShiftCode || assignedShiftCodes.length === 0) return false;
    const selNorm = selectedShiftCode.replace(/^shift\s*/i, "").trim().toUpperCase();
    return !assignedShiftCodes.some(
      (c) => c.replace(/^shift\s*/i, "").trim().toUpperCase() === selNorm
    );
  }, [isVariableShift, selectedShiftCode, assignedShiftCodes]);

  const isSelectedFixedShiftAlreadyLogged = useMemo(() => {
    if (isVariableShift || isStandby || !selectedShiftCode) return false;
    return todayLoggedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode));
  }, [isVariableShift, isStandby, selectedShiftCode, todayLoggedShiftCodes]);

  const loadShifts = useCallback(async (clientId: string, bypassCache = false, rowShiftType?: string | null) => {
    if (rowShiftType === "variable") {
      setClientShiftType("variable");
      setClientShifts([]);
      return;
    }

    if (!bypassCache && rowShiftType === "fixed") {
      const cached = getCachedClientShifts(clientId);
      if (cached && cached.length > 0) {
        setClientShiftType("fixed");
        setClientShifts(cached);
        return;
      }
    }

    try {
      const res = await getClientShiftCodesAction(clientId);
      const resolvedType: "fixed" | "variable" =
        res.shiftType === "variable" ? "variable" : "fixed";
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
        setCachedClientShifts(clientId, formatted);
        setClientShifts(formatted);
      } else {
        setClientShifts([]);
      }
    } catch {
      setClientShifts([]);
    }
  }, []);

  // Initialize/reset form state when a new row is opened
  useEffect(() => {
    if (row && open) {
      setSelectedMachineId(row.machine_id || "");
      setLogDate(row.log_date || selectedDate || getISTDateString());
      setSelectedOperatorId(row.operator_id || "");
      const hasCurrentMeter = row.current_meter != null && Number(row.current_meter) >= 0;
      const hasEndMeter = row.end_meter != null && Number(row.end_meter) >= 0;
      const baseMeter =
        row.status === "entered" && row.start_meter != null
          ? String(row.start_meter)
          : hasCurrentMeter
            ? String(row.current_meter)
            : hasEndMeter
              ? String(row.end_meter)
              : "0";
      const initEndMeter =
        row.status === "entered" && hasEndMeter ? String(row.end_meter) : baseMeter;
      setStartMeter(baseMeter);
      setEndMeter(initEndMeter);
      setIsStartMeterLocked(false);

      const rowIsVar = row.client_shift_type === "variable";
      setClientShiftType(rowIsVar ? "variable" : "fixed");

      const initialShift = rowIsVar ? "" : (row.shift_code || "S1");
      setSelectedShiftCode(initialShift);

      const formattedStart = row.shift_start ? formatTo12Hour(row.shift_start) : (rowIsVar ? "08:00 AM" : "06:00 AM");
      const formattedEnd = row.shift_end ? formatTo12Hour(row.shift_end) : (rowIsVar ? "04:00 PM" : "12:00 PM");
      setStartTime(formattedStart || (rowIsVar ? "08:00 AM" : "06:00 AM"));
      setEndTime(formattedEnd || (rowIsVar ? "04:00 PM" : "12:00 PM"));
      setOvertimeHours("0");

      setIsStandby(false);
      setIsBreakdown(Boolean(row.machine_health_status === "breakdown" && row.status === "entered"));
      setBreakdownStartTime("02:00 PM");
      setBreakdownEndTime("03:00 PM");
      setBreakdownReason(row.status === "entered" && row.machine_health_status === "breakdown" && row.remarks ? row.remarks : "");
      setSubmitting(false);

      if (row.client_id) {
        loadShifts(row.client_id, false, row.client_shift_type);
      } else {
        setClientShifts([]);
      }
    }
  }, [row, open, selectedDate, loadShifts]);

  // Reload client shift codes if Admin changes the target machine to a different client
  useEffect(() => {
    if (!open || !isEditMode) return;
    if (!effectiveClientId) {
      setClientShifts([]);
      return;
    }
    const knownType = selectedFleetMachine?.client_shift_type || row?.client_shift_type || undefined;
    loadShifts(effectiveClientId, false, knownType);
  }, [open, isEditMode, effectiveClientId, selectedFleetMachine?.client_shift_type, row?.client_shift_type, loadShifts]);

  // Synchronize and auto-resolve the operator's exact client-defined shift (skip overwriting existing log in Edit mode)
  useEffect(() => {
    if (!open || !row || isVariableShift) return;

    if (clientShifts && clientShifts.length > 0) {
      if (isEditMode) {
        const matching = clientShifts.find((sc) => isShiftCodeEqual(sc.code, selectedShiftCode));
        if (!matching && clientShifts[0]) {
          setSelectedShiftCode(clientShifts[0].code);
          const s = formatTo12Hour(clientShifts[0].start_time || clientShifts[0].raw_start_time);
          const e = formatTo12Hour(clientShifts[0].end_time || clientShifts[0].raw_end_time);
          if (s) setStartTime(s);
          if (e) setEndTime(e);
        }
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
  }, [clientShifts, row, open, isVariableShift, isEditMode, selectedShiftCode, todayLoggedShiftCodes]);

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

  const handleStartMeterChange = useCallback(
    (val: string) => {
      setEndMeter((prev) => (prev === startMeter || prev === "" ? val : prev));
      setStartMeter(val);
    },
    [startMeter]
  );

  const startNum = parseFloat(startMeter) || 0;
  const endNum = parseFloat(endMeter) || 0;
  const runningHours = useMemo(() => {
    if (isStandby) return 0;
    if (endMeter === "" || endNum < startNum) return 0;
    return Math.max(0, Math.round((endNum - startNum) * 10) / 10);
  }, [isStandby, startNum, endNum, endMeter]);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!row || submitting || submittingRef.current) return;

    const normalizedUserRole = (userRole || "").toLowerCase().trim().replace(/[\s-]/g, "_");
    if (normalizedUserRole && !["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(normalizedUserRole)) {
      toast("error", "Access Denied", "Only supervisors, managers, and administrators can enter assisted shift logs.");
      return;
    }

    if (isEditMode && !isAdmin) {
      toast("error", "Admin Access Required", "Only admins can edit submitted shift logs.");
      return;
    }

    if (!isEditMode && !effectiveOperatorId) {
      toast("error", "Select an Operator", "Select the operator for this shift.");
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

    if (!endMeter.trim() || endNum < startNum) {
      toast("error", "Meter Reading Error", `End meter cannot be lower than start meter (${startNum.toFixed(1)}).`);
      return;
    }

    if (runningHours > 24) {
      toast("error", "Too Many Hours", "A single shift cannot exceed 24 hours.");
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

    const finalRemarks = isBreakdown && breakdownReason.trim() ? breakdownReason.trim() : undefined;

    const effectiveShift = isVariableShift
      ? undefined
      : (selectedShiftCode || row.shift_code || "S1").replace(/^shift\s*/i, "").trim().toUpperCase();

    try {
      if (isEditMode && row.log_id) {
        const res = await updateOperatorHourLogAction({
          logId: row.log_id,
          machineId: activeTargetMachineId,
          clientId: effectiveClientId || undefined,
          startDate: logDate,
          endDate: shiftTiming?.resolvedEndDate || logDate,
          startMeter: startNum,
          endMeter: endNum,
          startTime,
          endTime,
          overtimeHours: isVariableShift ? shiftEstimate.overtimeHours : (parseFloat(overtimeHours) || 0),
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
          toast("error", res.errorTitle || "Update Failed", res.error || "Could not update shift entry.");
        }
        return;
      }

      const deterministicKey = isVariableShift
        ? `ihl_assisted_${row.machine_id}_${effectiveOperatorId}_${logDate}_var_${(startTime || "").replace(/\s+/g, "")}_${(endTime || "").replace(/\s+/g, "")}`
        : `ihl_assisted_${row.machine_id}_${effectiveOperatorId}_${logDate}_${effectiveShift}`;

      const matchedAss = isVariableShift
        ? assignedShiftRecords[0]
        : assignedShiftRecords.find((r) => isShiftCodeEqual(r.shift_code, effectiveShift));

      const res = await submitOperatorHourLogAction({
        machineId: row.machine_id,
        operatorId: effectiveOperatorId!,
        assignmentId: matchedAss?.id || undefined,
        clientId: row.client_id || undefined,
        startDate: logDate,
        startMeter: startNum,
        endMeter: endNum,
        startTime,
        endTime,
        overtimeHours: isVariableShift ? shiftEstimate.overtimeHours : (parseFloat(overtimeHours) || 0),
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
                  body: `A supervisor recorded your shift on equipment ${row.machine_code} (${runningHours}h).`,
                  operatorId: effectiveOperatorId,
                  operatorName: effectiveOperatorName,
                  machineCode: row.machine_code,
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
                  machineId: row.machine_id,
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
          machineId: row.machine_id,
          operatorId: effectiveOperatorId,
          startMeter: startNum,
          endMeter: endNum,
          runningHours,
          shiftCode: isVariableShift ? null : (effectiveShift || null),
          logDate,
        });
        onClose();
      } else {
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
      toast("error", parsed.title, parsed.message);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const activeOverlapError =
    machineOverlapCheck.hasOverlap ? machineOverlapCheck.errorMessage || null : null;
  const retainedOverlapError = useRetainedValue(activeOverlapError);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={isEditMode ? "Edit Shift Entry" : "Assisted Shift Entry"}
      description={
        row ? (
          <span>
            {isEditMode ? "Editing shift entry for " : "Recording shift entry for "}
            <strong className="text-[var(--color-ink)]">{effectiveOperatorName}</strong>
          </span>
        ) : undefined
      }
    >
      {row && (
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Operator & Machine Context Card */}
          <div className="p-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-sm text-[var(--color-ink)]">
                  {row.operator_id ? row.operator_name : effectiveOperatorName}
                </span>
                {isStandby ? (
                  <Badge variant="warning" className="text-[10px] px-1.5 py-0.5 font-mono">
                    Full-Day Standby
                  </Badge>
                ) : isVariableShift ? (
                  <Badge variant="info" className="text-[10px] px-1.5 py-0.5 font-mono">
                    Variable Shift
                  </Badge>
                ) : (
                  <Badge variant={isShiftUnassigned ? "warning" : "info"} className="text-[10px] px-1.5 py-0.5 font-mono">
                    Shift {activeShift?.code || selectedShiftCode || row.shift_code}
                    {activeShift?.name ? (() => {
                      const sub = activeShift.name
                        .replace(new RegExp(`^shift\\s*${activeShift.code}\\s*[:\\-•]?\\s*\\(?`, "i"), "")
                        .replace(/\)$/, "")
                        .trim();
                      return sub && sub.toLowerCase() !== activeShift.code.toLowerCase() ? ` • ${sub}` : "";
                    })() : (row.shift_name ? (() => {
                      const sub = row.shift_name
                        .replace(new RegExp(`^shift\\s*${row.shift_code}\\s*[:\\-•]?\\s*\\(?`, "i"), "")
                        .replace(/\)$/, "")
                        .trim();
                      return sub && sub.toLowerCase() !== row.shift_code?.toLowerCase() ? ` • ${sub}` : "";
                    })() : "")}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono">
                <Clock size={12} className="h-3 w-3 shrink-0" />
                <span>{isStandby ? "0h Idle Standby" : `${startTime} – ${endTime}`}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-muted-foreground pt-1 border-t border-[var(--color-hairline)]/60">
              <div className="flex items-center gap-1.5 truncate">
                <Truck size={12} className="h-3 w-3 shrink-0 text-sky-500" />
                <span className="font-mono">{effectiveMachineCode}</span>
              </div>
              <div className="flex items-center gap-1.5 truncate">
                <Building size={12} className="h-3 w-3 shrink-0 text-amber-500" />
                <span className="truncate">{effectiveClientName}</span>
              </div>
            </div>

            {/* Admin-Only Machine Change Selector when Editing Entered Shift */}
            {isEditMode && isAdmin && (
              <div className="pt-2 border-t border-[var(--color-hairline)]/60">
                <MachineSelect
                  label="Machine (Admin Edit)"
                  machines={machineSelectItems}
                  value={activeTargetMachineId}
                  onChange={(machineId) => {
                    if (machineId) setSelectedMachineId(machineId);
                  }}
                  isLoading={loadingFleetMachines}
                  placeholder={loadingFleetMachines ? "Loading operational machines..." : "Search or select machine..."}
                  error={machineOverlapCheck.hasOverlap ? machineOverlapCheck.errorMessage : undefined}
                  compact
                />
                <MotionCollapse
                  open={Boolean(activeOverlapError)}
                  innerClassName="pt-2"
                >
                  {retainedOverlapError && (
                    <div
                      role="alert"
                      className="p-2 sm:p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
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

            {/* Active Operator Selector when machine is unassigned */}
            {!row.operator_id && (
              <div className="pt-2 border-t border-[var(--color-hairline)]/60">
                <label className="text-[11px] font-semibold text-[var(--color-ink)] mb-1 flex items-center gap-1.5">
                  <Users size={12} className="text-sky-500" />
                  <span>Select Operating Personnel *</span>
                </label>
                <select
                  value={selectedOperatorId}
                  onChange={(e) => setSelectedOperatorId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-xs text-[var(--color-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--color-link)]"
                  required
                >
                  <option value="">Choose active operator...</option>
                  {availableOperators.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.full_name}{op.employee_id ? ` (${op.employee_id})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* HMR Inputs */}
          <HMRInputs
            startMeter={startMeter}
            endMeter={isStandby ? startMeter : endMeter}
            onStartMeterChange={handleStartMeterChange}
            onEndMeterChange={(val) => {
              if (!isStandby) setEndMeter(val);
            }}
            runningHours={runningHours}
            isStartMeterLocked={isStartMeterLocked}
            onToggleLock={() => setIsStartMeterLocked(!isStartMeterLocked)}
          />

          {/* Shift Timings, Client Shifts & Variable Calculation */}
          <ShiftInputs
            logDate={logDate}
            onLogDateChange={setLogDate}
            startTime={startTime}
            endTime={endTime}
            onStartTimeChange={setStartTime}
            onEndTimeChange={setEndTime}
            overtimeHours={isVariableShift ? shiftEstimate.overtimeHours.toString() : overtimeHours}
            onOvertimeChange={setOvertimeHours}
            shiftDurationHours={shiftDurationHours}
            isVariableShift={isVariableShift}
            shiftCodes={isVariableShift ? [] : (effectiveClientId ? clientShifts : undefined)}
            assignedShiftCodes={isVariableShift ? [] : assignedShiftCodes}
            todayLoggedShiftCodes={isVariableShift ? [] : todayLoggedShiftCodes}
            todayLogs={todayLogs}
            selectedShiftCode={isVariableShift ? "" : selectedShiftCode}
            onSelectShiftCode={setSelectedShiftCode}
            mechanicalWarning={isVariableShift ? shiftEstimate.mechanicalWarning : null}
            regularHoursToday={isVariableShift ? shiftEstimate.regularHours : undefined}
            allowAnyPast={isEditMode}
          />

          {/* Fixed Shift Duplicate Warning */}
          {!isVariableShift && !isStandby && isSelectedFixedShiftAlreadyLogged && !machineOverlapCheck.hasOverlap && (
            <div className="p-2 sm:p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <div className="flex-1 min-w-0 text-[11px] leading-snug">
                Shift {selectedShiftCode} already recorded on {effectiveMachineCode} for {logDate}. Choose another open shift slot or machine.
              </div>
            </div>
          )}

          {/* Assisted Override Confirmation Banner when Manager logs for unassigned shift (fixed clients only) */}
          {!isEditMode && !isVariableShift && !isStandby && isShiftUnassigned && !isSelectedFixedShiftAlreadyLogged && (
            <div className="p-2 sm:p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2 animate-in fade-in duration-200">
              <AlertTriangle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="flex-1 min-w-0 text-[11px] leading-snug text-amber-900 dark:text-amber-100">
                <span className="font-semibold">Shift Override: </span>
                <span className="text-amber-800/90 dark:text-amber-200/90">
                  Recording Shift {selectedShiftCode} for <strong>{effectiveOperatorName}</strong> (rostered: {assignedShiftCodes.join(", ")}).
                </span>
              </div>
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
              className="text-xs font-semibold flex-1 sm:flex-none h-10 sm:h-9"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={
                (!isEditMode && !effectiveOperatorId) ||
                (!isStandby && (!endMeter.trim() || endNum < startNum || isSelectedFixedShiftAlreadyLogged))
              }
              icon={isEditMode ? <Save size={14} className="h-3.5 w-3.5" /> : <Send size={14} className="h-3.5 w-3.5" />}
              className="text-xs font-semibold flex-1 sm:flex-none h-10 sm:h-9"
            >
              {isEditMode ? "Save Changes" : isShiftUnassigned ? "Submit Override Log" : "Submit Shift Log"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

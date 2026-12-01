"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Modal, Button, useToast, Badge } from "@/components/ui";
import { HMRInputs } from "@/components/operations/entry/HMRInputs";
import { ShiftInputs } from "@/components/operations/entry/ShiftInputs";
import { BreakdownSection } from "@/components/operations/entry/BreakdownSection";
import { submitOperatorHourLogAction } from "@/app/actions/operators";
import { getClientShiftCodesAction } from "@/app/actions/clients";
import {
  getISTDateString,
  formatTo12Hour,
  computeBreakdownDuration,
  resolveDefaultOperatorShift,
  calculateEffectiveShiftDurationHours,
  computeShiftTiming,
  estimateShiftHoursAndOvertime,
  isShiftCodeEqual,
  DEFAULT_STANDBY_REASON,
  parseOperationalErrorMessage,
} from "@reachinternational/utils";
import type { TodayShiftMonitorRow, ClientShiftCode } from "@reachinternational/types";
import { Clock, Send, Building, Truck, AlertTriangle, Users } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import {
  getCachedClientShifts,
  setCachedClientShifts,
  CLIENT_SHIFTS_INVALIDATED_EVENT,
} from "@/lib/cache/client-shifts-cache";

export interface AssistedShiftEntrySuccessData {
  machineId: string;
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

export function AssistedShiftEntryModal({
  open,
  onClose,
  row,
  userRole,
  selectedDate,
  onSuccess,
}: AssistedShiftEntryModalProps) {
  const { toast } = useToast();

  const [logDate, setLogDate] = useState<string>(() => row?.log_date || selectedDate || getISTDateString());
  const [startMeter, setStartMeter] = useState<string>("0");
  const [endMeter, setEndMeter] = useState<string>("");
  const [isStartMeterLocked, setIsStartMeterLocked] = useState<boolean>(true);

  const [selectedOperatorId, setSelectedOperatorId] = useState<string>("");
  const [availableOperators, setAvailableOperators] = useState<Array<{ id: string; full_name: string; employee_id?: string | null }>>([]);

  const [clientShiftType, setClientShiftType] = useState<"fixed" | "variable">("fixed");
  const [clientShifts, setClientShifts] = useState<ClientShiftCode[]>([]);
  const [assignedShiftCodes, setAssignedShiftCodes] = useState<string[]>([]);
  const [assignedShiftRecords, setAssignedShiftRecords] = useState<Array<{ id: string; shift_code: string | null }>>([]);
  const [todayLogs, setTodayLogs] = useState<MachineDayLogSummary[]>([]);
  const [todayLoggedShiftCodes, setTodayLoggedShiftCodes] = useState<string[]>([]);
  const [hasStandbyToday, setHasStandbyToday] = useState<boolean>(false);
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>("S1");

  const isVariableShift =
    row?.client_shift_type === "variable" || clientShiftType === "variable";

  const [startTime, setStartTime] = useState<string>("06:00 AM");
  const [endTime, setEndTime] = useState<string>("12:00 PM");
  const [overtimeHours, setOvertimeHours] = useState<string>("0");

  const [isStandby, setIsStandby] = useState<boolean>(false);
  const [standbyReason, setStandbyReason] = useState<string>(DEFAULT_STANDBY_REASON);

  const [isBreakdown, setIsBreakdown] = useState<boolean>(false);
  const [breakdownStartTime, setBreakdownStartTime] = useState<string>("02:00 PM");
  const [breakdownEndTime, setBreakdownEndTime] = useState<string>("03:00 PM");
  const [breakdownReason, setBreakdownReason] = useState<string>("");

  const [remarks, setRemarks] = useState<string>("");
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

  // Fetch operator's assigned shifts on this machine + selected date
  useEffect(() => {
    if (!open || !row?.machine_id || !effectiveOperatorId) {
      setAssignedShiftCodes(row?.shift_code ? [row.shift_code] : []);
      setAssignedShiftRecords([]);
      return;
    }
    const targetDate = logDate || row.log_date || selectedDate || getISTDateString();
    const todayIst = getISTDateString();
    const supabase = createSupabaseBrowserClient();
    let q = supabase
      .from("operator_machine_assignments")
      .select("id, shift_code")
      .eq("machine_id", row.machine_id)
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
      } else if (row.shift_code) {
        setAssignedShiftCodes([row.shift_code]);
      } else {
        setAssignedShiftCodes([]);
      }
    }).catch(() => {
      setAssignedShiftRecords([]);
      if (row.shift_code) setAssignedShiftCodes([row.shift_code]);
    });
  }, [open, row?.machine_id, row?.shift_code, row?.log_date, selectedDate, logDate, effectiveOperatorId]);

  // Fetch machine's valid logs on logDate + latest historical meter reading
  useEffect(() => {
    if (!open || !row?.machine_id) {
      setTodayLogs([]);
      setTodayLoggedShiftCodes([]);
      setHasStandbyToday(false);
      return;
    }

    let cancelled = false;
    const targetDate = logDate || row.log_date || selectedDate || getISTDateString();
    const supabase = createSupabaseBrowserClient();

    Promise.all([
      supabase
        .from("machine_hour_logs")
        .select("id, shift_code, start_meter, end_meter, running_hours, end_time, is_standby, log_date, created_at, replaces_log_id")
        .eq("machine_id", row.machine_id)
        .eq("log_date", targetDate)
        .order("start_time", { ascending: true }),
      supabase
        .from("machine_hour_logs")
        .select("id, end_meter, log_date, created_at")
        .eq("machine_id", row.machine_id)
        .lte("log_date", targetDate)
        .not("end_meter", "is", null)
        .order("log_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(8),
      supabase
        .from("machines")
        .select("hour_meter")
        .eq("id", row.machine_id)
        .single(),
    ])
      .then(async ([dayRes, histRes, mRes]) => {
        if (cancelled) return;
        const dayRows = (dayRes.data || []) as any[];
        const histRows = (histRes.data || []) as any[];
        const candidateIds = Array.from(new Set([...dayRows.map((d) => d.id), ...histRows.map((h) => h.id)]));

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

        const validDayRows = dayRows.filter((d) => !rejectedIds.has(d.id) && !replacedIds.has(d.id));
        const validHistRows = histRows.filter((h) => !rejectedIds.has(h.id) && !replacedIds.has(h.id));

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
        setHasStandbyToday(validDayRows.some((d) => d.is_standby === true));

        const latestHistMeter = validHistRows[0]?.end_meter ?? mRes.data?.hour_meter ?? null;
        if (latestHistMeter != null && Number(latestHistMeter) >= 0) {
          const resolvedStr = String(latestHistMeter);
          setStartMeter(resolvedStr);
          setEndMeter((prev) => (prev === "" || prev === "0" || Number(prev) < Number(resolvedStr) ? resolvedStr : prev));
        }

        if ((row.client_shift_type === "variable" || clientShiftType === "variable") && validDayRows.length > 0) {
          const lastDay = validDayRows[validDayRows.length - 1];
          if (lastDay?.end_time) {
            const nextStart = formatTo12Hour(lastDay.end_time);
            if (nextStart) setStartTime(nextStart);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTodayLogs([]);
          setTodayLoggedShiftCodes([]);
          setHasStandbyToday(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, row?.machine_id, row?.log_date, row?.client_shift_type, selectedDate, logDate, clientShiftType]);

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
      setLogDate(row.log_date || selectedDate || getISTDateString());
      setSelectedOperatorId(row.operator_id || "");
      const hasCurrentMeter = row.current_meter != null && Number(row.current_meter) >= 0;
      const hasEndMeter = row.end_meter != null && Number(row.end_meter) >= 0;
      const baseMeter = hasCurrentMeter
        ? String(row.current_meter)
        : (hasEndMeter ? String(row.end_meter) : "0");
      setStartMeter(baseMeter);
      setEndMeter(baseMeter);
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
      setStandbyReason(DEFAULT_STANDBY_REASON);
      setIsBreakdown(false);
      setBreakdownStartTime("02:00 PM");
      setBreakdownEndTime("03:00 PM");
      setBreakdownReason("");
      setRemarks("");
      setSubmitting(false);

      if (row.client_id) {
        loadShifts(row.client_id, false, row.client_shift_type);
      } else {
        setClientShifts([]);
      }
    }
  }, [row, open, selectedDate, loadShifts]);

  // Synchronize and auto-resolve the operator's exact client-defined shift (or next open shift when opened on an entered fixed row)
  useEffect(() => {
    if (!open || !row || isVariableShift) return;

    if (clientShifts && clientShifts.length > 0) {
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
  }, [clientShifts, row, open, isVariableShift, todayLoggedShiftCodes]);

  // Listen for client shifts cache invalidation events
  useEffect(() => {
    const currentClientId = row?.client_id;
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
  }, [open, row?.client_id, loadShifts]);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!row || submitting || submittingRef.current) return;

    const normalizedUserRole = (userRole || "").toLowerCase().trim().replace(/[\s-]/g, "_");
    if (normalizedUserRole && !["super_admin", "admin", "manager", "supervisor", "site_supervisor"].includes(normalizedUserRole)) {
      toast("error", "Access Denied", "Only supervisors, managers, and administrators can enter assisted shift logs.");
      return;
    }

    if (!effectiveOperatorId) {
      toast("error", "Operator Required", "Please select an active operator who operated this machine.");
      return;
    }

    if (isStandby) {
      if (hasStandbyToday) {
        toast("error", "Standby Already Entered", `This equipment is already marked on standby for ${logDate}.`);
        return;
      }
      if (todayLogs.some((l) => !l.is_standby)) {
        toast("error", "Shifts Already Entered", `Operational shifts already exist for ${logDate}. Standby cannot be added.`);
        return;
      }
      if (!standbyReason) {
        toast("error", "Standby Reason Required", "Please select a standby reason.");
        return;
      }
    } else {
      if (hasStandbyToday) {
        toast("error", "Standby Already Entered", `This equipment is already marked on standby for ${logDate}.`);
        return;
      }

      if (!isVariableShift && (!selectedShiftCode || !selectedShiftCode.trim())) {
        toast("error", "Shift Required", "Please select an operational shift before submitting.");
        return;
      }

      if (!isVariableShift && isSelectedFixedShiftAlreadyLogged) {
        toast(
          "error",
          "Shift Already Entered",
          `Shift ${selectedShiftCode} is already recorded for ${row.machine_code} on ${logDate}.`
        );
        return;
      }

      if (!endMeter.trim() || endNum < startNum) {
        toast("error", "Meter Reading Error", "End meter cannot be lower than start meter.");
        return;
      }

      if (runningHours > 24) {
        toast("error", "Too Many Hours", "A single shift cannot exceed 24 hours.");
        return;
      }

      if (shiftTiming?.endDateTime && shiftTiming.endDateTime.getTime() > Date.now() + 60 * 1000) {
        toast("error", "Shift In Progress", `This shift ends at ${endTime}. Submit the log after that time.`);
        return;
      }

      if (isBreakdown) {
        if (!breakdownStartTime || !breakdownEndTime) {
          toast("error", "Breakdown Time Required", "Enter both the breakdown start and end times.");
          return;
        }
        const maxAllowedDuration = shiftDurationHours > 0 ? shiftDurationHours : 24;
        if (breakdownStats && breakdownStats.durationDecimalHours > maxAllowedDuration) {
          toast(
            "error",
            "Breakdown Too Long",
            "Breakdown time cannot be longer than the shift."
          );
          return;
        }
      }
    }

    submittingRef.current = true;
    setSubmitting(true);

    let bkdDurationStr: string | undefined;
    let bkdHours = 0;
    if (!isStandby && isBreakdown && breakdownStats?.isValid) {
      bkdDurationStr = breakdownStats.fullBreakdownString;
      bkdHours = breakdownStats.durationDecimalHours;
    }

    const finalRemarks = [
      remarks.trim(),
      !isStandby && isBreakdown && breakdownReason.trim() ? breakdownReason.trim() : "",
    ]
      .filter(Boolean)
      .join(" ") || undefined;

    const effectiveShift = isVariableShift || isStandby
      ? undefined
      : (selectedShiftCode || row.shift_code || "S1").replace(/^shift\s*/i, "").trim().toUpperCase();
    const deterministicKey = isStandby
      ? `ihl_assisted_${row.machine_id}_${effectiveOperatorId}_${logDate}_standby`
      : isVariableShift
      ? `ihl_assisted_${row.machine_id}_${effectiveOperatorId}_${logDate}_var_${(startTime || "").replace(/\s+/g, "")}_${(endTime || "").replace(/\s+/g, "")}`
      : `ihl_assisted_${row.machine_id}_${effectiveOperatorId}_${logDate}_${effectiveShift}`;

    const matchedAss = isVariableShift
      ? assignedShiftRecords[0]
      : assignedShiftRecords.find((r) => isShiftCodeEqual(r.shift_code, effectiveShift));

    try {
      const res = await submitOperatorHourLogAction({
        machineId: row.machine_id,
        operatorId: effectiveOperatorId,
        assignmentId: matchedAss?.id || undefined,
        clientId: row.client_id || undefined,
        startDate: logDate,
        startMeter: startNum,
        endMeter: isStandby ? startNum : endNum,
        startTime: isStandby ? undefined : startTime,
        endTime: isStandby ? undefined : endTime,
        overtimeHours: isStandby ? 0 : (isVariableShift ? shiftEstimate.overtimeHours : (parseFloat(overtimeHours) || 0)),
        isBreakdown: isStandby ? false : isBreakdown,
        breakdownStartTime: !isStandby && isBreakdown ? breakdownStartTime : undefined,
        breakdownEndTime: !isStandby && isBreakdown ? breakdownEndTime : undefined,
        breakdownDuration: bkdDurationStr,
        breakdownHours: bkdHours,
        isStandby,
        standbyReason: isStandby ? standbyReason : undefined,
        shiftCode: effectiveShift,
        machineCondition: isStandby ? "good" : (isBreakdown ? "breakdown" : "good"),
        remarks: finalRemarks || undefined,
        idempotencyKey: deterministicKey,
      });

      if (res.success) {
        toast(
          "success",
          isStandby ? "Standby Recorded" : "Shift Log Recorded",
          isStandby
            ? `Recorded standby for ${row.machine_code} (${effectiveOperatorName}).`
            : `Successfully entered shift log for ${effectiveOperatorName}.`
        );

        // Real-time broadcast dispatch to target operator alert channel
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

        // Real-time broadcast dispatch to operations-roster channel for all supervisors & admins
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
                  endMeter: isStandby ? startNum : endNum,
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
          endMeter: isStandby ? startNum : endNum,
          runningHours,
          shiftCode: isVariableShift ? null : (effectiveShift || null),
          logDate,
        });
        onClose();
      } else {
        toast("error", res.errorTitle || "Submission Failed", res.error || "Could not save assisted shift log.");
      }
    } catch (err: unknown) {
      const parsed = parseOperationalErrorMessage(err, {
        logDate,
        startTime,
        endTime,
        shiftCode: effectiveShift,
        startMeter: startNum,
        endMeter: endNum,
      });
      toast("error", parsed.title, parsed.message);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Assisted Shift Entry"
      description={
        row ? (
          <span>
            Recording shift entry for{" "}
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
                <span className="font-mono">{row.machine_code}</span>
              </div>
              <div className="flex items-center gap-1.5 truncate">
                <Building size={12} className="h-3 w-3 shrink-0 text-amber-500" />
                <span className="truncate">{row.client_name}</span>
              </div>
            </div>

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

          {/* Shift Timings, Client Shifts, Standby & Variable Calculation */}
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
            shiftCodes={isVariableShift ? [] : (row.client_id ? clientShifts : undefined)}
            assignedShiftCodes={isVariableShift ? [] : assignedShiftCodes}
            todayLoggedShiftCodes={isVariableShift ? [] : todayLoggedShiftCodes}
            todayLogs={todayLogs}
            selectedShiftCode={isVariableShift ? "" : selectedShiftCode}
            onSelectShiftCode={setSelectedShiftCode}
            isStandby={isStandby}
            onToggleStandby={(val) => {
              setIsStandby(val);
              if (val) {
                setEndMeter(startMeter);
                setIsBreakdown(false);
              }
            }}
            standbyReason={standbyReason}
            onStandbyReasonChange={setStandbyReason}
            mechanicalWarning={isVariableShift ? shiftEstimate.mechanicalWarning : null}
            regularHoursToday={isVariableShift ? shiftEstimate.regularHours : undefined}
          />

          {/* Fixed Shift Duplicate Warning */}
          {!isVariableShift && !isStandby && isSelectedFixedShiftAlreadyLogged && (
            <div className="p-2 sm:p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <div className="flex-1 min-w-0 text-[11px] leading-snug">
                Shift {selectedShiftCode} already recorded on {logDate}. Existing shift logs are strictly immutable; choose another open shift slot or log a new date.
              </div>
            </div>
          )}

          {/* Assisted Override Confirmation Banner when Manager logs for unassigned shift (fixed clients only) */}
          {!isVariableShift && !isStandby && isShiftUnassigned && !isSelectedFixedShiftAlreadyLogged && (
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

          {/* Breakdown Section (Operational Shifts Only) */}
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

          {/* Remarks */}
          <div>
            <label className="text-xs font-semibold text-[var(--color-ink)] mb-1 block">
              Remarks (Optional)
            </label>
            <textarea
              rows={1}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Operational notes, site observations..."
              className="w-full min-h-[38px] sm:min-h-[42px] h-[38px] sm:h-11 px-3 py-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-xs sm:text-[13px] text-[var(--color-ink)] placeholder:text-xs sm:placeholder:text-[13px] placeholder:text-[var(--color-mute)] placeholder:truncate focus:outline-none focus:ring-1 focus:ring-[var(--color-link)] resize-none"
            />
          </div>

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
                !effectiveOperatorId ||
                (!isStandby && (!endMeter.trim() || endNum < startNum || isSelectedFixedShiftAlreadyLogged))
              }
              icon={<Send size={14} className="h-3.5 w-3.5" />}
              className="text-xs font-semibold flex-1 sm:flex-none h-10 sm:h-9"
            >
              {isStandby ? "Submit Standby" : isShiftUnassigned ? "Submit Override Log" : "Submit Shift Log"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

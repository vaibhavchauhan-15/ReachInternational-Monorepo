"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { Send } from "lucide-react";
import { useToast, Button } from "@/components/ui";
import {
  getISTDateString,
  computeBreakdownDuration,
  resolveDefaultOperatorShift,
  formatTo12Hour,
  calculateEffectiveShiftDurationHours,
  isShiftCodeEqual,
  estimateShiftHoursAndOvertime,
} from "@reachinternational/utils";
import type { User, OperatorEntryContext, Machine, OperatorLastLogSummary, ClientShiftCode } from "@reachinternational/types";
import { submitOperatorHourLogAction, getOperatorEntryContextAction } from "@/app/actions/operators";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import { EntryHeader } from "./EntryHeader";
import { OperatorMachineInfo } from "./OperatorMachineInfo";
import { LastMachineLogCard } from "./LastMachineLogCard";
import { HMRInputs } from "./HMRInputs";
import { ShiftInputs, DEFAULT_CLIENT_SHIFTS } from "./ShiftInputs";

// Dynamic code-split secondary / heavy features
const BreakdownSection = dynamic(
  () => import("./BreakdownSection").then((mod) => mod.BreakdownSection),
  { ssr: false }
);

const OperatorHistoryTab = dynamic(
  () => import("./OperatorHistoryTab").then((mod) => mod.OperatorHistoryTab),
  { ssr: false }
);

const DRAFT_KEY = "reach_operator_log_draft";

/**
 * Shared `operations-roster` broadcast channel.
 *
 * Created exactly once per browser session. Previously a brand new channel was created
 * and subscribed on EVERY submission and never removed — leaking an open Realtime
 * subscription (and its websocket listeners) on each saved log.
 */
let rosterChannelPromise: Promise<any> | null = null;

function getRosterBroadcastChannel(): Promise<any> {
  if (rosterChannelPromise) return rosterChannelPromise;
  rosterChannelPromise = new Promise((resolve) => {
    const supabase = createSupabaseBrowserClient();
    const channel = supabase.channel("operations-roster");
    let resolved = false;
    const settle = () => {
      if (resolved) return;
      resolved = true;
      resolve(channel);
    };
    channel.subscribe((status: string) => {
      if (status === "SUBSCRIBED") settle();
    });
    // Never block a submission on the realtime handshake.
    setTimeout(settle, 2000);
  });
  return rosterChannelPromise;
}

/**
 * Fire-and-forget roster broadcast used to wake supervisor / admin monitors instantly.
 */
function broadcastRosterEvent(event: string, payload: Record<string, unknown>): void {
  void getRosterBroadcastChannel()
    .then((channel) => channel.send({ type: "broadcast", event, payload }))
    .catch((err: unknown) => console.warn("[operations-roster] broadcast failed:", err));
}

interface OperatorEntryClientProps {
  initialContext: OperatorEntryContext;
  user: User;
  initialTab?: "entry" | "history";
}

export function OperatorEntryClient({
  initialContext,
  user,
  initialTab = "entry",
}: OperatorEntryClientProps) {
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab");

  const activeTab: "entry" | "history" =
    urlTab === "history" || (initialTab === "history" && !urlTab) ? "history" : "entry";

  const handleTabChange = (tab: "entry" | "history") => {
    router.push(tab === "history" ? "/operations?tab=history" : "/operations", { scroll: false });
  };

  // Strip legacy tab=entry parameter to normalize URL to clean /operations
  useEffect(() => {
    if (searchParams?.get("tab") === "entry") {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("tab");
      const newQuery = params.toString();
      router.replace(newQuery ? `/operations?${newQuery}` : "/operations", { scroll: false });
    }
  }, [searchParams, router]);

  // Real-time listener & offline resilience sync for assisted shift logs dispatched on operator's behalf
  useEffect(() => {
    if (!user?.id) return;

    const supabase = createSupabaseBrowserClient();
    let isActive = true;
    let hasSyncedNotifications = false;
    let isSyncing = false;

    // 1. Sync assisted shift entries recorded while the operator was offline (at most ONCE per
    //    mount). General in-app notifications (shift reminders, lock alerts, approvals)
    //    belong strictly inside the NotificationBell inbox and are NEVER toasted on page mount.
    const syncOfflineNotifications = async () => {
      if (isSyncing || hasSyncedNotifications || !isActive) return;
      isSyncing = true;
      try {
        const { data: assistedNotifications } = await supabase
          .from("notifications")
          .select("id, title, message, metadata")
          .eq("user_id", user.id)
          .eq("is_read", false)
          .or("category.eq.assisted_entry,category.eq.assisted_shift,metadata->>type.eq.assisted_shift")
          .order("created_at", { ascending: false })
          .limit(1);

        if (!isActive) return;
        hasSyncedNotifications = true;

        if (assistedNotifications && assistedNotifications.length > 0) {
          const item = assistedNotifications[0];
          toast(
            "info",
            item.title || "Shift Logged on Your Behalf",
            item.message || "A supervisor recorded a shift entry on your behalf."
          );
          if (isActive) router.refresh();
        }
      } catch (err) {
        console.warn("[WebNotifications] Offline sync notice:", err);
      } finally {
        isSyncing = false;
      }
    };

    syncOfflineNotifications();

    // 2. Real-time WebSocket alert channel
    const alertChannel = supabase.channel(`operator-alerts:${user.id}`);

    alertChannel
      .on("broadcast", { event: "assisted_shift_logged" }, (eventPayload: { payload: any }) => {
        const data = eventPayload?.payload;
        if (data) {
          toast(
            "info",
            data.title || "Shift Logged on Your Behalf",
            data.body || `A supervisor recorded your shift on equipment ${data.machineCode || "Equipment"} (${data.runningHours}h).`
          );

          // Native OS Desktop Notification if supported and permitted
          if (
            typeof window !== "undefined" &&
            "Notification" in window &&
            window.Notification.permission === "granted"
          ) {
            try {
              new window.Notification(data.title || "Shift Logged on Your Behalf", {
                body: data.body || `A supervisor recorded your shift on equipment ${data.machineCode || "Equipment"} (${data.runningHours}h).`,
                icon: "/light-favicon.ico",
              });
            } catch {
              // Non-blocking notification fallback
            }
          }

          // Trigger Next.js router refresh to update entry context & logs in real-time
          router.refresh();
        }
      })
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED") {
          syncOfflineNotifications();
        }
      });

    return () => {
      isActive = false;
      supabase.removeChannel(alertChannel);
    };
  }, [user?.id, router, toast]);

  // Context state initialized from server read-model, synchronized on date selection
  const [context, setContext] = useState<OperatorEntryContext>(initialContext);
  const [isContextLoading, setIsContextLoading] = useState<boolean>(false);

  // Form State initialized directly from context
  const initialHmrStr = context.last_hmr !== undefined && context.last_hmr !== null
    ? String(context.last_hmr)
    : "0";
  const [logDate, setLogDate] = useState<string>(() => {
    const paramDate = searchParams?.get("date");
    if (paramDate && /^\d{4}-\d{2}-\d{2}$/.test(paramDate)) {
      return paramDate;
    }
    return getISTDateString();
  });
  const [submittedLastLog, setSubmittedLastLog] = useState<OperatorLastLogSummary | null>(null);
  const activeLastLog = submittedLastLog ?? context.last_log;
  const [startMeter, setStartMeter] = useState<string>(() => initialHmrStr);
  const [endMeter, setEndMeter] = useState<string>(() => initialHmrStr);
  const [isStartMeterLocked, setIsStartMeterLocked] = useState<boolean>(true);

  // Synchronize context when logDate changes to support 100% date-independent assignment history
  const isInitialMount = useRef(true);
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    let isCancelled = false;
    async function syncDateContext() {
      setIsContextLoading(true);
      try {
        const res = await getOperatorEntryContextAction(user.id, logDate, context.machine?.id);
        if (!isCancelled && res.success && res.data) {
          const newCtx = res.data;
          setContext(newCtx);
          const logged = newCtx.today_logged_shift_codes || [];
          setTodayLoggedCodes(logged);
          setTodayLogs(newCtx.today_logs || []);
          if (newCtx.last_hmr !== undefined && newCtx.last_hmr !== null) {
            const hmrStr = String(newCtx.last_hmr);
            setStartMeter(hmrStr);
            setEndMeter(hmrStr);
          }
          if (newCtx.today_logs && newCtx.today_logs.length > 0) {
            const highestEnd = Math.max(...newCtx.today_logs.map((l: any) => Number(l.end_meter) || 0));
            if (highestEnd > 0) {
              setStartMeter(String(highestEnd));
              setEndMeter(String(highestEnd));
            }
          }
          const effShifts = newCtx.shift_codes && newCtx.shift_codes.length > 0 ? newCtx.shift_codes : DEFAULT_CLIENT_SHIFTS;
          const resolved = resolveDefaultOperatorShift(newCtx, effShifts);
          const isAssignedLogged = resolved ? logged.some((lc: string) => isShiftCodeEqual(lc, resolved.code)) : false;
          let targetShiftCode = resolved?.code || newCtx.assigned_shift_code || "S1";
          if (isAssignedLogged) {
            const unlogged = effShifts.find((s) => !logged.some((lc: string) => isShiftCodeEqual(lc, s.code)));
            if (unlogged) targetShiftCode = unlogged.code;
          }
          setSelectedShiftCode(targetShiftCode);
          const targetShift = effShifts.find((s) => isShiftCodeEqual(s.code, targetShiftCode));
          if (targetShift) {
            const s = formatTo12Hour(targetShift.start_time || targetShift.raw_start_time);
            if (s) setStartTime(s);
            const e = formatTo12Hour(targetShift.end_time || targetShift.raw_end_time);
            if (e) setEndTime(e);
            const otHours = targetShift.default_ot_minutes && targetShift.default_ot_minutes > 0
              ? (targetShift.default_ot_minutes / 60).toString()
              : "0";
            setOvertimeHours(otHours);
          }
        }
      } catch (err) {
        console.error("Failed to load operator context for date:", err);
      } finally {
        if (!isCancelled) setIsContextLoading(false);
      }
    }

    syncDateContext();
    return () => {
      isCancelled = true;
    };
  }, [logDate, user.id, context.machine?.id]);

  // Handle equipment selection change from the site fleet dropdown
  const handleSelectMachine = useCallback(async (machineId: string) => {
    if (!machineId || machineId === context.machine?.id) return;
    setIsContextLoading(true);
    try {
      const res = await getOperatorEntryContextAction(user.id, logDate, machineId);
      if (res.success && res.data) {
        const newCtx = res.data;
        setContext(newCtx);
        const logged = newCtx.today_logged_shift_codes || [];
        setTodayLoggedCodes(logged);
        setTodayLogs(newCtx.today_logs || []);
        if (newCtx.last_hmr !== undefined && newCtx.last_hmr !== null) {
          const hmrStr = String(newCtx.last_hmr);
          setStartMeter(hmrStr);
          setEndMeter(hmrStr);
        }
        if (newCtx.today_logs && newCtx.today_logs.length > 0) {
          const highestEnd = Math.max(...newCtx.today_logs.map((l: any) => Number(l.end_meter) || 0));
          if (highestEnd > 0) {
            setStartMeter(String(highestEnd));
            setEndMeter(String(highestEnd));
          }
        }
        const effShifts = newCtx.shift_codes && newCtx.shift_codes.length > 0 ? newCtx.shift_codes : DEFAULT_CLIENT_SHIFTS;
        const resolved = resolveDefaultOperatorShift(newCtx, effShifts);
        const isAssignedLogged = resolved ? logged.some((lc: string) => isShiftCodeEqual(lc, resolved.code)) : false;
        let targetShiftCode = resolved?.code || newCtx.assigned_shift_code || "S1";
        if (isAssignedLogged) {
          const unlogged = effShifts.find((s) => !logged.some((lc: string) => isShiftCodeEqual(lc, s.code)));
          if (unlogged) targetShiftCode = unlogged.code;
        }
        setSelectedShiftCode(targetShiftCode);
        const targetShift = effShifts.find((s) => isShiftCodeEqual(s.code, targetShiftCode));
        if (targetShift) {
          const s = formatTo12Hour(targetShift.start_time || targetShift.raw_start_time);
          if (s) setStartTime(s);
          const e = formatTo12Hour(targetShift.end_time || targetShift.raw_end_time);
          if (e) setEndTime(e);
          const otHours = targetShift.default_ot_minutes && targetShift.default_ot_minutes > 0
            ? (targetShift.default_ot_minutes / 60).toString()
            : "0";
          setOvertimeHours(otHours);
        }
        toast("info", "Machine Selected", `Switched to ${newCtx.machine?.machine_id || "equipment"}.`);
      }
    } catch (err) {
      console.error("Failed to load machine context:", err);
      toast("error", "Error", "Could not load equipment details.");
    } finally {
      setIsContextLoading(false);
    }
  }, [user.id, logDate, context.machine?.id, toast]);

  const handleStartMeterChange = useCallback((val: string) => {
    // If endMeter is equal to startMeter or empty, auto-fill/keep in sync
    setEndMeter((prev) => (prev === startMeter || prev === "" ? val : prev));
    setStartMeter(val);
  }, [startMeter]);

  // Compute effective shifts available for this machine / client
  const availableShifts = useMemo<ClientShiftCode[]>(() => {
    return context.shift_codes && context.shift_codes.length > 0
      ? context.shift_codes
      : DEFAULT_CLIENT_SHIFTS;
  }, [context.shift_codes]);

  // Active assigned shift codes for operator on this machine
  const assignedShiftCodes = useMemo<string[]>(() => {
    if (context.assigned_shift_codes && context.assigned_shift_codes.length > 0) {
      return context.assigned_shift_codes;
    }
    if (context.assigned_shift_code) {
      return [context.assigned_shift_code];
    }
    return [];
  }, [context.assigned_shift_codes, context.assigned_shift_code]);

  // Track today's logged shifts and logs for continuous 24h coverage
  const [todayLoggedCodes, setTodayLoggedCodes] = useState<string[]>(
    () => context.today_logged_shift_codes || []
  );
  const [todayLogs, setTodayLogs] = useState<any[]>(
    () => context.today_logs || []
  );

  // Resolve operator's own shift by code, timing, or distance
  const resolvedInitialShift = useMemo(() => {
    return resolveDefaultOperatorShift(context, availableShifts);
  }, [context, availableShifts]);

  const [selectedShiftCode, setSelectedShiftCode] = useState<string>(() => {
    const paramShift = searchParams?.get("shift");
    if (paramShift) return paramShift;
    const logged = context.today_logged_shift_codes || [];
    if (resolvedInitialShift && !logged.some((c: string) => isShiftCodeEqual(c, resolvedInitialShift.code))) {
      return resolvedInitialShift.code;
    }
    const unlogged = availableShifts.find((s) => !logged.some((c: string) => isShiftCodeEqual(c, s.code)));
    return unlogged?.code || resolvedInitialShift?.code || context.assigned_shift_code || "S1";
  });

  // Deep Link Parameter Handlers (?date=YYYY-MM-DD&shift=CODE&machine=UUID)
  useEffect(() => {
    const paramDate = searchParams?.get("date");
    if (paramDate && /^\d{4}-\d{2}-\d{2}$/.test(paramDate) && paramDate !== logDate) {
      setLogDate(paramDate);
    }
    const paramShift = searchParams?.get("shift");
    if (paramShift && paramShift !== selectedShiftCode) {
      setSelectedShiftCode(paramShift);
    }
    const paramMachine = searchParams?.get("machine");
    if (paramMachine && paramMachine !== context.machine?.id) {
      handleSelectMachine(paramMachine);
    }
  }, [searchParams, logDate, selectedShiftCode, context.machine?.id, handleSelectMachine]);

  const [startTime, setStartTime] = useState<string>(() => {
    const raw = resolvedInitialShift?.start_time || resolvedInitialShift?.raw_start_time || context.operator?.shift_start;
    return (raw ? formatTo12Hour(raw) : "") || "06:00 AM";
  });
  const [endTime, setEndTime] = useState<string>(() => {
    const raw = resolvedInitialShift?.end_time || resolvedInitialShift?.raw_end_time || context.operator?.shift_end;
    return (raw ? formatTo12Hour(raw) : "") || "02:00 PM";
  });
  const [overtimeHours, setOvertimeHours] = useState<string>(
    resolvedInitialShift?.default_ot_minutes && resolvedInitialShift.default_ot_minutes > 0
      ? (resolvedInitialShift.default_ot_minutes / 60).toString()
      : "0"
  );

  // Seamless continuous 24h shift switching: update timing & handoff start meter from previous shift
  const handleSelectShiftCode = useCallback((code: string) => {
    setSelectedShiftCode(code);

    const targetShift = availableShifts.find(
      (s) =>
        s.code.toUpperCase() === code.toUpperCase() ||
        s.code.replace(/^shift\s*/i, "").toUpperCase() === code.replace(/^shift\s*/i, "").toUpperCase()
    );

    if (targetShift) {
      const s = formatTo12Hour(targetShift.start_time || targetShift.raw_start_time);
      if (s) setStartTime(s);
      const e = formatTo12Hour(targetShift.end_time || targetShift.raw_end_time);
      if (e) setEndTime(e);
      const otHours = targetShift.default_ot_minutes && targetShift.default_ot_minutes > 0
        ? (targetShift.default_ot_minutes / 60).toString()
        : "0";
      setOvertimeHours(otHours);
    }

    // Continuous 24h start-meter handoff:
    // If earlier shifts were logged today on this machine, auto-hand off the highest end meter
    if (todayLogs.length > 0) {
      const highestEndMeter = Math.max(...todayLogs.map((l) => Number(l.end_meter) || 0));
      if (highestEndMeter > 0) {
        setStartMeter(String(highestEndMeter));
        setEndMeter(String(highestEndMeter));
      }
    }
  }, [availableShifts, todayLogs]);

  // Synchronize operator's default shift whenever initialContext or available shifts load/revalidate
  useEffect(() => {
    const urlShift = searchParams?.get("shift");
    if (urlShift && availableShifts.length > 0) {
      const matched = availableShifts.find(
        (s) =>
          s.code.toUpperCase() === urlShift.toUpperCase() ||
          s.code.replace(/^shift\s*/i, "").toUpperCase() === urlShift.replace(/^shift\s*/i, "").toUpperCase()
      );
      if (matched) {
        handleSelectShiftCode(matched.code);
        return;
      }
    }

    if (resolvedInitialShift) {
      const isAssignedLogged = todayLoggedCodes.some((c: string) => isShiftCodeEqual(c, resolvedInitialShift.code));
      let targetShift = resolvedInitialShift;
      if (isAssignedLogged) {
        const unlogged = availableShifts.find((s) => !todayLoggedCodes.some((c: string) => isShiftCodeEqual(c, s.code)));
        if (unlogged) targetShift = unlogged;
      }
      handleSelectShiftCode(targetShift.code);
    }
  }, [resolvedInitialShift, searchParams, availableShifts, handleSelectShiftCode]);

  // NOTE: the entry context is fetched server-side (SSR) and re-fetched whenever the
  // operator changes the log date. No extra "eager" client fetch is performed on mount:
  // that used to issue a duplicate RPC on every page load for operators whose assignment
  // is stored as an effective-dated range rather than on the user profile.

  // Breakdown state (Lazy)
  const [isBreakdown, setIsBreakdown] = useState<boolean>(false);
  const [breakdownStartTime, setBreakdownStartTime] = useState<string>("02:00 PM");
  const [breakdownEndTime, setBreakdownEndTime] = useState<string>("03:00 PM");
  const [breakdownReason, setBreakdownReason] = useState<string>("");

  // Variable shift detection from client context
  const isVariableShift = Boolean(
    context.client_shift_type === "variable" ||
    (context.client as any)?.shift_type === "variable"
  );

  // Standby state
  const [isStandby, setIsStandby] = useState<boolean>(false);
  const [standbyReason, setStandbyReason] = useState<string>("heavy_rain");
  const [standbyMinutes, setStandbyMinutes] = useState<number>(0);

  // Submission & Draft State
  const [submitting, setSubmitting] = useState<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const [lastDraftSave, setLastDraftSave] = useState<string | null>(null);

  // Restore draft from localStorage if available (deferred to avoid cascading render)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = localStorage.getItem(DRAFT_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.logDate === getISTDateString()) {
            if (parsed.endMeter) setEndMeter(parsed.endMeter);
            if (parsed.startTime) setStartTime(parsed.startTime);
            if (parsed.endTime) setEndTime(parsed.endTime);
            if (parsed.overtimeHours) setOvertimeHours(parsed.overtimeHours);
            if (parsed.isBreakdown !== undefined) setIsBreakdown(parsed.isBreakdown);
            if (parsed.breakdownStartTime) setBreakdownStartTime(parsed.breakdownStartTime);
            if (parsed.breakdownEndTime) setBreakdownEndTime(parsed.breakdownEndTime);
            if (parsed.breakdownReason) setBreakdownReason(parsed.breakdownReason);
          }
        }
      } catch {
        // Ignore JSON parse errors
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // Running Hours Calculation
  const startNum = parseFloat(startMeter) || 0;
  const endNum = parseFloat(endMeter) || 0;
  const runningHours = useMemo(() => {
    if (endMeter === "" || endNum < startNum) return 0;
    return Math.max(0, Math.round((endNum - startNum) * 10) / 10);
  }, [startNum, endNum, endMeter]);

  // Breakdown duration formatting
  const breakdownStats = useMemo(() => {
    if (!isBreakdown || !breakdownStartTime || !breakdownEndTime) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isBreakdown, breakdownStartTime, breakdownEndTime]);

  // Active shift object for metadata resolution
  const activeShift = useMemo(() => {
    return availableShifts.find((s) => {
      const sNorm = s.code.replace(/^shift\s+/i, "").trim().toUpperCase();
      const selNorm = (selectedShiftCode || "").replace(/^shift\s+/i, "").trim().toUpperCase();
      return s.code.toUpperCase() === (selectedShiftCode || "").toUpperCase() || (selNorm !== "" && sNorm === selNorm);
    });
  }, [availableShifts, selectedShiftCode]);

  // Live calculation of duration, cumulative daily overtime, and mechanical plausibility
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

    const existingTodayMinutes = (todayLogs || []).reduce((acc: number, l: any) => {
      return acc + (Number(l.running_hours) || 0) * 60;
    }, 0);

    const bkdMin = isBreakdown && breakdownStats ? breakdownStats.totalMinutes : 0;

    return estimateShiftHoursAndOvertime({
      startTime,
      endTime,
      existingShiftsTodayMinutes: existingTodayMinutes,
      standardDailyMinutes: 480,
      breakdownMinutes: bkdMin,
      standbyMinutes,
      startMeter: startNum,
      endMeter: endNum,
    });
  }, [isStandby, startTime, endTime, todayLogs, isBreakdown, breakdownStats, standbyMinutes, startNum, endNum]);

  // Shift duration hours calculation (Robust to 12h, 24h, seconds, shift template fallback, and overtime)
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

  // Save Draft
  const handleSaveDraft = useCallback(() => {
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          logDate,
          endMeter,
          startTime,
          endTime,
          overtimeHours,
          isBreakdown,
          breakdownStartTime,
          breakdownEndTime,
          breakdownReason,
          savedAt: new Date().toLocaleTimeString(),
        })
      );
      setLastDraftSave(new Date().toLocaleTimeString());
      toast("success", "Draft Saved", "Shift log draft saved locally.");
    } catch {
      // Storage quota or privacy mode error
    }
  }, [
    logDate,
    endMeter,
    startTime,
    endTime,
    overtimeHours,
    isBreakdown,
    breakdownStartTime,
    breakdownEndTime,
    breakdownReason,
    toast,
  ]);

  // Direct Validation & Submit Handler (Confirmation modal completely removed)
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (submitting || submittingRef.current) return;

    // Strict Unassigned Operator Guard
    if (!context.machine?.id) {
      toast("error", "No Machine Selected", "Please select an operated machine to submit a shift log.");
      return;
    }

    if (!selectedShiftCode || !selectedShiftCode.trim()) {
      toast("error", "Shift Required", "Please select an operational shift.");
      return;
    }

    if (!isVariableShift && !isStandby && todayLoggedCodes.some((code) => isShiftCodeEqual(code, selectedShiftCode))) {
      toast(
        "error",
        "Shift Conflict",
        `Shift ${selectedShiftCode} has already been recorded for ${context.machine?.machine_id || "this machine"} on ${logDate}. Duplicate entries on the same shift are not permitted.`
      );
      return;
    }

    if (isStandby) {
      if (startNum !== endNum) {
        toast("error", "Invalid Standby Reading", "For standby entries, starting and ending meters must be identical.");
        return;
      }
      if (!standbyReason) {
        toast("error", "Reason Required", "Please select a reason for machine standby.");
        return;
      }
    } else {
      if (!endMeter.trim() || endNum < startNum) {
        toast("error", "Invalid Meter", `End meter must be ≥ start meter (${startNum.toFixed(1)}).`);
        return;
      }

      if (runningHours > 24) {
        toast("error", "Excessive Hours", "Running hours cannot exceed 24h per shift.");
        return;
      }

      if (isBreakdown) {
        if (!breakdownStartTime || !breakdownEndTime) {
          toast("error", "Window Required", "Enter breakdown start and end times.");
          return;
        }
        const maxAllowedDuration = shiftDurationHours > 0 ? shiftDurationHours : 24;
        if (breakdownStats && breakdownStats.durationDecimalHours > maxAllowedDuration) {
          toast(
            "error",
            "Breakdown Exceeds Shift",
            `Breakdown (${breakdownStats.durationDecimalHours}h) cannot exceed shift (${maxAllowedDuration}h).`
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

    const finalRemarks = isStandby
      ? `[Standby: ${standbyReason}]`
      : (isBreakdown && breakdownReason.trim() ? `[Breakdown: ${breakdownReason.trim()}]` : undefined);

    const effectiveShift = (selectedShiftCode || "").replace(/^shift\s*/i, "").trim().toUpperCase();
    const deterministicKey = isStandby
      ? `ihl_web_${context.machine.id}_${user.id}_${logDate}_standby`
      : `ihl_web_${context.machine.id}_${user.id}_${logDate}_${effectiveShift || "S1"}_${(startTime || "").replace(/\s+/g, "")}`;

    // Resolve shift-matched assignment ID to prevent multi-shift collision on same machine
    const matchedAss = context.assigned_shifts?.find(
      (s) => (s.shift_code || "").replace(/^shift\s*/i, "").trim().toUpperCase() === effectiveShift
    );
    const effectiveAssignmentId = matchedAss?.assignment_id || context.assignment_id || undefined;

    try {
      const res = await submitOperatorHourLogAction({
        machineId: context.machine.id,
        assignmentId: effectiveAssignmentId,
        clientId: context.client?.id || undefined,
        location: context.client?.site || undefined,
        startDate: logDate,
        startMeter: startNum,
        endMeter: isStandby ? startNum : endNum,
        startTime: isStandby ? undefined : startTime,
        endTime: isStandby ? undefined : endTime,
        overtimeHours: isStandby ? 0 : (isVariableShift ? shiftEstimate.overtimeHours : (parseFloat(overtimeHours) || 0)),
        isBreakdown: isStandby ? false : isBreakdown,
        breakdownStartTime: !isStandby && isBreakdown ? breakdownStartTime : undefined,
        breakdownEndTime: !isStandby && isBreakdown ? breakdownEndTime : undefined,
        breakdownDuration: !isStandby ? bkdDurationStr : undefined,
        breakdownHours: !isStandby ? bkdHours : 0,
        shiftCode: effectiveShift || undefined,
        machineCondition: isStandby ? "good" : (isBreakdown ? "breakdown" : "good"),
        remarks: finalRemarks,
        idempotencyKey: deterministicKey,
        isStandby,
        standbyReason: isStandby ? standbyReason : undefined,
        standbyMinutes: isStandby ? 0 : standbyMinutes,
      });

      if (res.success) {
        toast("success", "Log Submitted Successfully", "Daily machine running hours recorded.");

        // Broadcast log_entered to operations-roster channel for supervisors/admins
        if (context.machine?.id) {
          broadcastRosterEvent("log_entered", {
            machineId: context.machine.id,
            operatorId: user.id,
            shiftCode: selectedShiftCode || undefined,
            startMeter: startNum,
            endMeter: endNum,
            runningHours,
            logDate,
          });
        }

        const newlyLoggedCode = selectedShiftCode;
        setTodayLoggedCodes((prev) => Array.from(new Set([...prev, newlyLoggedCode])));
        setTodayLogs((prev) => [
          ...prev.filter((l) => l.shift_code !== newlyLoggedCode),
          {
            shift_code: newlyLoggedCode,
            start_meter: startNum,
            end_meter: endNum,
            running_hours: runningHours,
            start_time: startTime,
            end_time: endTime,
          },
        ]);

        // Multi-shift 24h coverage guidance: alert operator if another assigned shift is pending
        const remainingAssigned = assignedShiftCodes.filter(
          (c) => c !== newlyLoggedCode && !todayLoggedCodes.includes(c)
        );
        if (remainingAssigned.length > 0) {
          toast(
            "info",
            "Next Shift Ready",
            `Shift ${newlyLoggedCode} recorded (${runningHours}h). You have Shift ${remainingAssigned.join(", ")} pending submission.`
          );
        }

        setStartMeter(String(endNum));
        setEndMeter(String(endNum));
        setIsStartMeterLocked(true);
        setIsBreakdown(false);
        setBreakdownReason("");
        setSubmittedLastLog({
          id: "recent",
          log_date: logDate,
          start_meter: startNum,
          end_meter: endNum,
          start_time: startTime,
          end_time: endTime,
          running_hours: runningHours,
          overtime_hours: parseFloat(overtimeHours) || 0,
          is_breakdown: isBreakdown,
          breakdown_duration: bkdDurationStr,
          operator_name: user.full_name || initialContext.operator?.name || "Operator",
          entered_by_name: user.full_name || "Operator",
        });
        try {
          localStorage.removeItem(DRAFT_KEY);
        } catch {}
      } else {
        toast("error", "Submission Failed", res.error || "Could not save log entry.");
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "An unexpected error occurred.";
      toast("error", "Submission Error", msg);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-3.5 sm:space-y-6">
      {/* 1. Operational Subnav Tab Switcher (Entry / History) */}
      <EntryHeader
        activeTab={activeTab}
        onTabChange={handleTabChange}
      />

      {/* 2. Log Entry Tab (Immediate Critical Form) */}
      {activeTab === "entry" && (
        <div className="rounded-xl sm:rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3.5 sm:p-6 shadow-sm space-y-4 animate-in fade-in duration-200">
          <div className="border-b border-[var(--color-hairline)] pb-3">
            <h2 className="text-sm sm:text-base font-bold text-[var(--color-ink)]">
              Daily Machine Log Entry
            </h2>
            <p className="text-[11px] text-[var(--color-mute)]">
              Fill in your shift meters and operational status
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {!context.assigned_machine?.id && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-300">
                <span className="font-semibold">Unassigned Shift Entry:</span> No formal assignment recorded for {logDate}. You can select an operated machine from your worksite and log your shift.
              </div>
            )}

            {/* Section A: Assigned Machine & Client Info */}
            <OperatorMachineInfo
              machine={context.machine}
              assignedMachine={context.assigned_machine}
              client={context.client}
              operator={context.operator}
              siteMachines={context.site_machines}
              onSelectMachine={handleSelectMachine}
              isLoading={isContextLoading}
            />

            {/* Section B: HMR Meter Inputs & Live RT Calculation */}
            <HMRInputs
              startMeter={startMeter}
              endMeter={endMeter}
              onStartMeterChange={handleStartMeterChange}
              onEndMeterChange={setEndMeter}
              runningHours={runningHours}
              isStartMeterLocked={isStartMeterLocked}
              onToggleLock={() => setIsStartMeterLocked(!isStartMeterLocked)}
            />

            {/* Section C: Previous Shift Log on Assigned Machine */}
            <LastMachineLogCard
              lastLog={activeLastLog}
              machineId={context.machine?.machine_id}
            />

            {/* Section D: Shift Timings & Overtime */}
            <ShiftInputs
              logDate={logDate}
              onLogDateChange={setLogDate}
              startTime={startTime}
              endTime={endTime}
              onStartTimeChange={setStartTime}
              onEndTimeChange={setEndTime}
              overtimeHours={isVariableShift ? shiftEstimate.overtimeHours.toString() : overtimeHours}
              onOvertimeChange={setOvertimeHours}
              shiftDurationHours={isStandby ? 0 : (isVariableShift ? shiftEstimate.durationHours : shiftDurationHours)}
              shiftCodes={availableShifts}
              selectedShiftCode={selectedShiftCode}
              onSelectShiftCode={handleSelectShiftCode}
              assignedShiftCodes={assignedShiftCodes}
              todayLoggedShiftCodes={todayLoggedCodes}
              todayLogs={todayLogs}
              isVariableShift={isVariableShift}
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
              mechanicalWarning={shiftEstimate.mechanicalWarning}
              regularHoursToday={shiftEstimate.regularHours}
            />

            {/* Section E: Machine Breakdown (Code-Split / Lazy, hidden on Standby) */}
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


            {/* Form Footer Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--color-hairline)]">
              <div className="text-[11px] text-[var(--color-mute)]">
                {lastDraftSave ? `Draft saved locally at ${lastDraftSave}` : "Draft is auto-saved on this device."}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleSaveDraft}
                  className="flex-1 sm:flex-none text-xs font-semibold"
                >
                  Save Draft
                </Button>

                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting || isContextLoading}
                  disabled={!context.machine?.id || !endMeter.trim() || endNum < startNum}
                  icon={<Send className="h-3.5 w-3.5" />}
                  className="flex-1 sm:flex-none text-xs font-semibold"
                >
                  Submit Daily Log
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* 3. Log History Tab (Lazy Loaded on Demand) */}
      {activeTab === "history" && (
        <OperatorHistoryTab
          user={user}
          assignedMachine={
            context.machine
              ? ({
                  id: context.machine.id,
                  machine_id: context.machine.machine_id,
                  model: context.machine.model || "",
                  serial_number: context.machine.serial_number || "",
                } as unknown as Machine)
              : null
          }
        />
      )}
    </div>
  );
}

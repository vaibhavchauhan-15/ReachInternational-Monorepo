"use client";

import { useState, useRef, useEffect, useMemo, useCallback, startTransition } from "react";
import dynamic from "next/dynamic";
import { useSearchParams, useRouter } from "next/navigation";
import {
  AnimatedGauge,
  AnimatedClock,
  AnimatedCheckCircle,
  AnimatedAlertTriangle,
  AnimatedFileText,
  AnimatedSearch,
  AnimatedX,
  AnimatedCheck,
} from "@/components/ui/animated-icons";
import {
  Send,
  Layers,
  Clock,
  AlertCircle,
  CheckCircle2,
  Edit,
  Search,
  Hash,
  Plus,
  Lock,
  Calendar,
  Info,
  RotateCcw,
  FileCheck,
  AlertOctagon,
  ArrowRight,
  Printer,
  FileSpreadsheet,
  Loader2,
  Building2,
  MapPin,
  Gauge,
  Zap,
} from "lucide-react";

import type {
  User,
  Machine,
  MachineWithEngineer,
  CRMClient,
} from "@/lib/types/database";
import {
  submitOperatorHourLogAction,
  updateOperatorHourLogAction,
  deleteOperatorHourLogAction,
  getOperationsExportLogsAction,
} from "@/app/actions/operators";
import {
  useToast,
  CustomTimePicker,
  CustomDatePicker,
  Modal,
  MachineSelect,
  ClientSelect,
  SegmentedToggle,
  MotionTabGroup,
  MotionTabPanel,
  Button,
  Pagination,
  FilterToolbar,
} from "@/components/ui";
import { mergeHybridSearchDisplay } from "@reachinternational/utils";
import { ScrollArea } from "@/components/ui/scroll";
import { cn } from "@/lib/utils";
import {
  formatDate,
  formatExactTimestamp,
  splitExactTimestamp,
  formatTimeAgo,
  formatTo12Hour,
  formatCompactTiming,
  parseProfileShiftTime,
  computeShiftTiming,
  computeBreakdownDuration,
  parseBreakdownString,
  parseDateTimeToDate,
  formatResolvedRange,
  addDaysToDateStr,
  findLatestMachineLogTimeline,
  checkIntervalOverlap,
  getISTDateString,
  parseOperationalErrorMessage,
  parseStrictHmrInput,
  isZeroRunningHoursWithoutReason,
} from "@reachinternational/utils";
const PrintableOperatorLogsModal = dynamic(
  () => import("./PrintableOperatorLogsModal").then((mod) => mod.PrintableOperatorLogsModal),
  { ssr: false }
);
import { handleClipboardPaste } from "@/lib/security/clipboard";
import { HmrSchema, RemarksSchema } from "@reachinternational/validation";

const DRAFT_STORAGE_KEY = "reach_operator_daily_log_draft";


// Helper to format client location string (Street, City, District, State, Pincode)
function getClientFormattedLocation(client?: CRMClient | null, fallbackLocation?: string | null): string {
  if (client) {
    const parts = [
      client.street,
      client.city,
      client.district,
      client.state,
      client.pincode,
    ]
      .filter(Boolean)
      .map((s) => String(s).trim())
      .filter(Boolean);
    if (parts.length > 0) return parts.join(", ");
  }
  return fallbackLocation?.trim() || "Base Yard";
}


export interface OperatorHourLog {
  id: string;
  machine_id: string;
  operator_id: string;
  client_id?: string | null;
  log_date: string;
  end_date?: string | null;
  start_datetime?: string | null;
  end_datetime?: string | null;
  start_meter?: number;
  end_meter?: number;
  start_time?: string;
  end_time?: string;
  overtime_hours?: number;
  normal_working_hours?: number;
  is_breakdown?: boolean;
  breakdown_start_time?: string | null;
  breakdown_end_time?: string | null;
  breakdown_duration?: string | null;
  breakdown_hours?: number | null;
  running_hours?: number;
  shift?: string;
  shift_code?: string;
  machine_condition?: string;
  location?: string;
  remarks?: string;
  idempotency_key?: string;
  created_at?: string;
  machine?: Machine;
  client?: CRMClient;
}

export interface OperatorDashboardProps {
  user: User;
  assignedMachine?: Machine | null;
  recentLogs?: OperatorHourLog[];
  allMachines?: MachineWithEngineer[];
  dbClients?: CRMClient[];
}

export function OperatorDashboard({
  user,
  assignedMachine,
  recentLogs = [],
  allMachines = [],
  dbClients = [],
}: OperatorDashboardProps) {
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<"entry" | "history">(urlTab === "history" ? "history" : "entry");
  const [hasVisitedHistory, setHasVisitedHistory] = useState<boolean>(urlTab === "history");
  const [syncedUrlTab, setSyncedUrlTab] = useState(urlTab);

  // Local state for instant <1ms UI updates on create, edit, and delete mutations
  const [logsList, setLogsList] = useState<OperatorHourLog[]>(recentLogs);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);

  useEffect(() => {
    setLogsList(recentLogs);
  }, [recentLogs]);

  // Interval ticker for real-time validation against current time (e.g. shift conclusion)
  const [currentTick, setCurrentTick] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  if (urlTab !== syncedUrlTab) {
    setSyncedUrlTab(urlTab);
    if (urlTab === "history" || urlTab === "entry") {
      if (urlTab !== activeTab) {
        setActiveTab(urlTab);
        if (urlTab === "history") {
          setHasVisitedHistory(true);
        }
      }
    }
  }

  const handleTabSwitch = (tab: "entry" | "history") => {
    setActiveTab(tab);
    if (tab === "history") {
      setHasVisitedHistory(true);
    }
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      params.set("tab", tab);
      window.history.replaceState(null, "", `/operations?${params.toString()}`);
    }
  };

  // Search & Date Filter for Log History Table
  const [historySearch, setHistorySearch] = useState("");
  const [historyDateFilter, setHistoryDateFilter] = useState<string>("all");
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(20);

  const isLogFromToday = (dateStr?: string) => {
    if (!dateStr) return false;
    const todayStr = getISTDateString();
    if (dateStr.startsWith(todayStr)) return true;
    const d = new Date(dateStr);
    const today = new Date();
    return (
      d.getFullYear() === today.getFullYear() &&
      d.getMonth() === today.getMonth() &&
      d.getDate() === today.getDate()
    );
  };

  // 7-day edit locking window helper (allows editing today + past 7 days)
  const isLogEditable = (dateStr?: string, maxDays = 7) => {
    if (!dateStr) return false;
    const cleanDateStr = dateStr.split("T")[0];
    const parts = cleanDateStr.split("-").map(Number);
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    if (parts.length >= 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      const logDateMidnight = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
      const diffDays = Math.floor((todayMidnight - logDateMidnight) / (1000 * 60 * 60 * 24));
      return diffDays <= maxDays;
    }

    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return false;
    const logDateMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.floor((todayMidnight - logDateMidnight) / (1000 * 60 * 60 * 24));
    return diffDays <= maxDays;
  };

  const dateScopedLogs = useMemo(() => {
    return logsList.filter((log) => {
      // Date / Week / Month / Year Filter
      if (historyDateFilter !== "all" && log.log_date) {
        const now = new Date();
        const logDate = new Date(log.log_date);

        if (historyDateFilter === "today") {
          if (!isLogFromToday(log.log_date)) return false;
        } else if (historyDateFilter === "week") {
          const diffTime = Math.abs(now.getTime() - logDate.getTime());
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          if (diffDays > 7) return false;
        } else if (historyDateFilter === "month") {
          if (logDate.getFullYear() !== now.getFullYear() || logDate.getMonth() !== now.getMonth()) {
            return false;
          }
        } else if (historyDateFilter === "year") {
          if (logDate.getFullYear() !== now.getFullYear()) {
            return false;
          }
        }
      }
      return true;
    });
  }, [logsList, historyDateFilter]);

  const filteredLogs = useMemo(
    () =>
      mergeHybridSearchDisplay({
        localQuery: historySearch,
        committedQuery: historySearch,
        baseItems: dateScopedLogs,
        extractSearchFields: (log) => [
          log.machine?.machine_name,
          log.machine?.machine_code,
          log.machine?.serial_number,
          log.machine?.model,
          log.log_date ? formatDate(log.log_date) : "",
          log.created_at ? formatExactTimestamp(log.created_at, true) : "",
          log.remarks,
          log.shift,
        ],
        getId: (log) => log.id,
      }).displayItems,
    [dateScopedLogs, historySearch]
  );

  const paginatedLogs = useMemo(() => {
    const from = (historyPage - 1) * historyPageSize;
    return filteredLogs.slice(from, from + historyPageSize);
  }, [filteredLogs, historyPage, historyPageSize]);

  // Mobile Lazy Loading Scroll State for Operator History
  const [mobileHistoryCount, setMobileHistoryCount] = useState<number>(10);
  const [isLoadingMoreMobileHistory, setIsLoadingMoreMobileHistory] = useState<boolean>(false);
  const mobileHistorySentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMobileHistoryCount(10);
  }, [historyDateFilter, historySearch]);

  const mobileDisplayedLogs = useMemo(() => {
    return filteredLogs.slice(0, mobileHistoryCount);
  }, [filteredLogs, mobileHistoryCount]);

  const mobileHasMoreHistory = mobileHistoryCount < filteredLogs.length;

  const handleLoadMoreMobileHistory = useCallback(() => {
    if (!mobileHasMoreHistory || isLoadingMoreMobileHistory) return;
    setIsLoadingMoreMobileHistory(true);
    setTimeout(() => {
      setMobileHistoryCount((prev) => Math.min(prev + 10, filteredLogs.length));
      setIsLoadingMoreMobileHistory(false);
    }, 180);
  }, [mobileHasMoreHistory, isLoadingMoreMobileHistory, filteredLogs.length]);

  useEffect(() => {
    const sentinel = mobileHistorySentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first && first.isIntersecting) {
          handleLoadMoreMobileHistory();
        }
      },
      { root: null, rootMargin: "350px", threshold: 0.1 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [handleLoadMoreMobileHistory]);

  // PDF Print & Excel Export Modal State
  const [showPrintModal, setShowPrintModal] = useState<boolean>(false);
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);

  const handleExportPdfClick = () => {
    setShowPrintModal(true);
  };

  const handleDirectExcelExport = async () => {
    if (isExportingExcel) return;
    try {
      setIsExportingExcel(true);
      // 1. Load export module dynamically (zero bundle footprint on page load)
      const { exportOperatorLogsToExcel } = await import("@/lib/utils/operator-logs-export");

      // Resolve date filter matching current table view
      let exportMonth = "all";
      let exportStartDate: string | undefined = undefined;
      let exportEndDate: string | undefined = undefined;

      if (historyDateFilter === "today") {
        exportMonth = "custom";
        exportStartDate = getISTDateString();
        exportEndDate = getISTDateString();
      } else if (historyDateFilter === "week") {
        exportMonth = "custom";
        exportStartDate = addDaysToDateStr(getISTDateString(), -7);
        exportEndDate = getISTDateString();
      } else if (historyDateFilter === "month") {
        exportMonth = "current";
      }

      // 2. Query filtered unpaginated data using current filters + operator permissions
      const res = await getOperationsExportLogsAction({
        viewMode: "operator",
        entityId: user.id,
        operatorId: user.id,
        month: exportMonth,
        customStartDate: exportStartDate,
        customEndDate: exportEndDate,
        search: historySearch,
      });

      if (!res.success || !res.logs || res.logs.length === 0) {
        toast("error", "Export Failed", res.error || "No logs found for the selected filters to export.");
        return;
      }

      // 3. Generate Excel file
      exportOperatorLogsToExcel(
        res.logs as OperatorHourLog[],
        user,
        assignedMachine,
        exportMonth,
        exportStartDate,
        exportEndDate
      );

      toast("success", "Export Successful", `Exported ${res.logs.length} machine logs to Excel.`);
    } catch (err: any) {
      toast("error", "Export Error", err?.message || "Failed to export logs to Excel.");
    } finally {
      setIsExportingExcel(false);
    }
  };

  // Machine Selection (Pre-filled with assigned machine, fallback to first machine if available)
  const availableMachines = useMemo(() => {
    if (assignedMachine) {
      return [assignedMachine, ...allMachines.filter((m) => m.id !== assignedMachine.id)];
    }
    return allMachines;
  }, [assignedMachine, allMachines]);

  const [selectedMachineId, setSelectedMachineId] = useState<string>(
    assignedMachine?.id || (availableMachines.length > 0 ? availableMachines[0].id : "")
  );

  const selectedMachine = useMemo(
    () => availableMachines.find((m) => m.id === selectedMachineId) || assignedMachine,
    [availableMachines, selectedMachineId, assignedMachine]
  );

  // Helper to find associated client for a machine from direct machine relation, recent logs, or dbClients
  const findClientForMachine = useCallback(
    (mId: string, machineObj?: Machine | null) => {
      if (!mId) return dbClients.length > 0 ? dbClients[0] : null;

      // 1. Check direct client object or client_id attached to machine object
      if (machineObj) {
        if ((machineObj as any).client) {
          return (machineObj as any).client as CRMClient;
        }
        if ((machineObj as any).client_id) {
          const matchedClient = dbClients.find((c) => c.id === (machineObj as any).client_id);
          if (matchedClient) return matchedClient;
        }
      }

      // 2. Look in recent logs for this specific machine
      const logForMachine = logsList.find((l) => l.machine_id === mId && (l.client_id || (l as any).client));
      if (logForMachine) {
        if (logForMachine.client_id) {
          const found = dbClients.find((c) => c.id === logForMachine.client_id);
          if (found) return found;
        }
        if ((logForMachine as any).client) {
          return (logForMachine as any).client as CRMClient;
        }
      }

      // 3. Look in any recent logs
      const anyLogWithClient = logsList.find((l) => l.client_id || (l as any).client);
      if (anyLogWithClient) {
        if (anyLogWithClient.client_id) {
          const found = dbClients.find((c) => c.id === anyLogWithClient.client_id);
          if (found) return found;
        }
        if ((anyLogWithClient as any).client) {
          return (anyLogWithClient as any).client as CRMClient;
        }
      }

      // 4. Fallback to first client in DB
      return dbClients.length > 0 ? dbClients[0] : null;
    },
    [logsList, dbClients]
  );

  // Helper to find associated client location for a machine from recent logs or client record in DB
  const findLocationForMachine = useCallback(
    (mId: string, clientObj?: CRMClient | null) => {
      // 1. Look in recent logs for this specific machine
      if (mId) {
        const logForMachine = logsList.find((l) => l.machine_id === mId && l.location && l.location.trim() !== "");
        if (logForMachine?.location) return logForMachine.location;
      }
      // 2. Look in any recent logs with location
      const anyLogWithLocation = logsList.find((l) => l.location && l.location.trim() !== "");
      if (anyLogWithLocation?.location) return anyLogWithLocation.location;
      // 3. Client address from DB
      if (clientObj) {
        const formatted = getClientFormattedLocation(clientObj);
        if (formatted) return formatted;
      }
      // 4. Fallback to first client in DB
      if (dbClients.length > 0) {
        const formatted = getClientFormattedLocation(dbClients[0]);
        if (formatted) return formatted;
      }
      return "";
    },
    [logsList, dbClients]
  );

  const initialMachineId = assignedMachine?.id || (availableMachines.length > 0 ? availableMachines[0].id : "");
  const initialClient = useMemo(() => {
    return findClientForMachine(initialMachineId, assignedMachine || (availableMachines.length > 0 ? availableMachines[0] : null));
  }, [findClientForMachine, initialMachineId, assignedMachine, availableMachines]);

  const initialLocation = useMemo(() => {
    return findLocationForMachine(initialMachineId, initialClient);
  }, [findLocationForMachine, initialMachineId, initialClient]);

  // Client Selection State & Dropdown
  const [selectedClientId, setSelectedClientId] = useState<string>(
    initialClient?.id || (dbClients.length > 0 ? dbClients[0].id : "")
  );
  const [clientLocation, setClientLocation] = useState<string>(initialLocation);
  // Selected Client derived object
  const selectedClient = useMemo(
    () => dbClients.find((c) => c.id === selectedClientId) || null,
    [dbClients, selectedClientId]
  );

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    const targetClient = dbClients.find((c) => c.id === clientId);
    if (targetClient) {
      const loc = getClientFormattedLocation(targetClient);
      setClientLocation(loc);
    }
  };

  // Helper to fetch the latest ending meter reading recorded for a machine from DB / logs
  const getLatestMeterForMachine = useCallback(
    (mId: string) => {
      if (!mId) return 0;
      // 1. Look for the most recent log recorded for this machine (recentLogs is ordered log_date DESC, created_at DESC)
      const logForMachine = logsList.find(
        (l) => l.machine_id === mId && l.end_meter !== undefined && l.end_meter !== null
      );
      if (logForMachine && typeof logForMachine.end_meter === "number") {
        return logForMachine.end_meter;
      }
      // 2. Fall back to current machine hour_meter stored in database
      const machine = availableMachines.find((m) => m.id === mId) || assignedMachine;
      return machine?.hour_meter ?? 0;
    },
    [logsList, availableMachines, assignedMachine]
  );

  const initialMeter = getLatestMeterForMachine(
    assignedMachine?.id || (availableMachines.length > 0 ? availableMachines[0].id : "")
  );

  // Daily Machine Log Form State
  const [selectedLogDate, setSelectedLogDate] = useState<string>(() => getISTDateString());
  const [machineName, setMachineName] = useState<string>(selectedMachine?.machine_name || "");
  const [machineNo, setMachineNo] = useState<string>(selectedMachine?.machine_code || "");
  const [model, setModel] = useState<string>(selectedMachine?.model || "");
  const [startMeter, setStartMeter] = useState<string>(String(initialMeter));
  const [endMeter, setEndMeter] = useState<string>("");

  // Helper to resolve operator default shift timings from user profile in Supabase
  const defaultShiftTimes = useMemo(() => {
    let sTime = "";
    let eTime = "";

    // 1. Direct shift_start_time and shift_end_time on user object in Supabase
    if (user?.shift_start_time) {
      sTime = formatTo12Hour(user.shift_start_time);
    }
    if (user?.shift_end_time) {
      eTime = formatTo12Hour(user.shift_end_time);
    }

    // 2. Parse from user.shift_time text in Supabase if not directly set
    if ((!sTime || !eTime) && user?.shift_time) {
      const parsed = parseProfileShiftTime(user.shift_time);
      if (parsed) {
        if (!sTime) sTime = formatTo12Hour(parsed.startTime);
        if (!eTime) eTime = formatTo12Hour(parsed.endTime);
      }
    }

    // 3. Fall back to assigned machine shift timings if assigned
    if ((!sTime || !eTime) && assignedMachine) {
      const assStart = (assignedMachine as any).shift_start_time;
      const assEnd = (assignedMachine as any).shift_end_time;
      if (assStart && !sTime) sTime = formatTo12Hour(assStart);
      if (assEnd && !eTime) eTime = formatTo12Hour(assEnd);
    }

    return {
      startTime: sTime || "06:00 AM",
      endTime: eTime || "02:00 PM",
      hasCustomDefault: Boolean(sTime || eTime),
    };
  }, [user?.shift_start_time, user?.shift_end_time, user?.shift_time, assignedMachine]);

  const [startTime, setStartTime] = useState<string>(() => defaultShiftTimes.startTime);
  const [endTime, setEndTime] = useState<string>(() => defaultShiftTimes.endTime);

  // Continuous 24h Shift Switching: Available operational shifts for equipment
  const [activeShiftCode, setActiveShiftCode] = useState<string>(() => {
    return (assignedMachine as any)?.shift_code || user?.shift_code || "S1";
  });

  const availableShifts = useMemo(() => {
    const isVariable =
      (assignedMachine as any)?.client?.shift_type === "variable" ||
      (assignedMachine as any)?.client_shift_type === "variable";

    if (isVariable) {
      return [
        { code: "S1", name: "Shift S1", start_time: "Flexible", end_time: "Variable" },
        { code: "S2", name: "Shift S2", start_time: "Flexible", end_time: "Variable" },
        { code: "S3", name: "Shift S3", start_time: "Flexible", end_time: "Variable" },
      ];
    }

    const customShifts = (assignedMachine as any)?.client_shifts as Array<{
      code: string;
      name: string;
      start_time: string;
      end_time: string;
      crosses_midnight?: boolean;
    }> | undefined;
    if (customShifts && customShifts.length > 0) return customShifts;
    return [
      { code: "S1", name: "Shift S1", start_time: "06:00 AM", end_time: "02:00 PM" },
      { code: "S2", name: "Shift S2", start_time: "02:00 PM", end_time: "10:00 PM" },
      { code: "S3", name: "Shift S3", start_time: "10:00 PM", end_time: "06:00 AM", crosses_midnight: true },
    ];
  }, [assignedMachine]);

  // Keep shift timing in sync with user profile from Supabase
  useEffect(() => {
    if (defaultShiftTimes.hasCustomDefault) {
      setStartTime(defaultShiftTimes.startTime);
      setEndTime(defaultShiftTimes.endTime);
    }
  }, [defaultShiftTimes.startTime, defaultShiftTimes.endTime, defaultShiftTimes.hasCustomDefault]);

  const [overtimeHours, setOvertimeHours] = useState<string>("0");
  const [isManualOvertime, setIsManualOvertime] = useState<boolean>(false);
  const [isBreakdown, setIsBreakdown] = useState<boolean>(false);
  const [breakdownStartTime, setBreakdownStartTime] = useState<string>("02:30 PM");
  const [breakdownEndTime, setBreakdownEndTime] = useState<string>("03:25 PM");
  const [breakdownHours, setBreakdownHours] = useState<string>("0");
  const [breakdownMinutes, setBreakdownMinutes] = useState<string>("0");
  const [breakdownReason, setBreakdownReason] = useState<string>("");
  const [actionTaken, setActionTaken] = useState<string>("");
  const [remarks, setRemarks] = useState<string>("");

  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);

  // Edit Modal State for Log Correction
  const [editingLog, setEditingLog] = useState<OperatorHourLog | null>(null);
  const [editStartMeter, setEditStartMeter] = useState<string>("0");
  const [editEndMeter, setEditEndMeter] = useState<string>("0");
  const [editLogDate, setEditLogDate] = useState<string>(() => getISTDateString());
  const [editStartTime, setEditStartTime] = useState<string>("");
  const [editEndTime, setEditEndTime] = useState<string>("");
  const [editOvertime, setEditOvertime] = useState<string>("0");
  const [editBreakdown, setEditBreakdown] = useState<boolean>(false);
  const [editBreakdownStartTime, setEditBreakdownStartTime] = useState<string>("02:30 PM");
  const [editBreakdownEndTime, setEditBreakdownEndTime] = useState<string>("03:25 PM");
  const [editBreakdownHours, setEditBreakdownHours] = useState<string>("0");
  const [editBreakdownMinutes, setEditBreakdownMinutes] = useState<string>("0");
  const [editRemarks, setEditRemarks] = useState<string>("");
  const [updatingLog, setUpdatingLog] = useState(false);

  // Close editing log modal on Escape key
  useEffect(() => {
    if (!editingLog) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditingLog(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editingLog]);

  // Real-time breakdown duration computation
  const breakdownStats = useMemo(() => {
    if (!isBreakdown) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isBreakdown, breakdownStartTime, breakdownEndTime]);

  const editBreakdownStats = useMemo(() => {
    if (!editBreakdown) return null;
    return computeBreakdownDuration(editBreakdownStartTime, editBreakdownEndTime);
  }, [editBreakdown, editBreakdownStartTime, editBreakdownEndTime]);

  // Real-time operating duration, normal working hours & overtime calculation
  const operatingStats = useMemo(() => {
    const ot = parseFloat(overtimeHours);
    return computeShiftTiming({
      logDate: selectedLogDate,
      startTime,
      endTime,
      manualOvertime: isNaN(ot) ? undefined : ot,
      disallowFutureEnd: true,
      currentTimestamp: currentTick,
    });
  }, [selectedLogDate, startTime, endTime, overtimeHours, currentTick]);

  const handleStartTimeChange = (val: string) => {
    setStartTime(val);
    const stats = computeShiftTiming({
      logDate: selectedLogDate,
      startTime: val,
      endTime,
      disallowFutureEnd: true,
      currentTimestamp: currentTick,
    });
    if (stats.isValid && !isManualOvertime) {
      setOvertimeHours(String(stats.overtimeHours));
    }
  };

  const handleEndTimeChange = (val: string) => {
    setEndTime(val);
    const stats = computeShiftTiming({
      logDate: selectedLogDate,
      startTime,
      endTime: val,
      disallowFutureEnd: true,
      currentTimestamp: currentTick,
    });
    if (stats.isValid && !isManualOvertime) {
      setOvertimeHours(String(stats.overtimeHours));
    }
  };

  // Real-time meter running hours & meter validation calculation
  const meterRunningHours = useMemo(() => {
    const s = parseStrictHmrInput(startMeter);
    const e = parseStrictHmrInput(endMeter);
    if (s.isEmpty || e.isEmpty || s.isInvalid || e.isInvalid) return 0;
    const diff = e.value - s.value;
    return diff > 0 ? Math.round(diff * 10) / 10 : 0;
  }, [startMeter, endMeter]);

  const meterValidationWarning = useMemo(() => {
    const s = parseStrictHmrInput(startMeter);
    const e = parseStrictHmrInput(endMeter);
    if (s.isEmpty) {
      return "Start HMR is required.";
    }
    if (s.isInvalid) {
      return "Enter a valid numeric Start HMR.";
    }
    if (s.isNegative) {
      return "Start HMR must be 0 or greater.";
    }
    if (s.isOverMax) {
      return "Start HMR cannot exceed 1,000,000 hrs.";
    }
    if (e.isEmpty) {
      return "End HMR is required.";
    }
    if (e.isInvalid) {
      return "Enter a valid numeric End HMR.";
    }
    if (e.isNegative) {
      return "End HMR must be 0 or greater.";
    }
    if (e.isOverMax) {
      return "End HMR cannot exceed 1,000,000 hrs.";
    }
    if (e.value < s.value) {
      return `End meter must be ≥ ${s.value.toFixed(1)}.`;
    }
    if (e.value - s.value > 24) {
      return "Running hours cannot exceed 24h.";
    }
    if (
      isZeroRunningHoursWithoutReason({
        startMeter: s.value,
        endMeter: e.value,
        isBreakdown,
        isStandby: false,
        remarks,
      })
    ) {
      return "Start & End HMR match (0.0h). Add a 5+ char remark or mark Breakdown.";
    }
    return null;
  }, [startMeter, endMeter, isBreakdown, remarks]);

  // Update machine details & auto-fetch latest starting meter reading & client when selection changes
  const handleSelectMachine = (mId: string, machineObj?: any) => {
    setSelectedMachineId(mId);
    const target = machineObj || availableMachines.find((m) => m.id === mId);
    if (target) {
      setMachineName(target.machine_name || "");
      setMachineNo(target.machine_code || "");
      setModel(target.model || "");
      const latestMtr = getLatestMeterForMachine(mId);
      setStartMeter(String(latestMtr));
      setEndMeter("");

      // Auto-detect and pre-fill client & location from database
      const autoClient = findClientForMachine(mId, target);
      if (autoClient) {
        setSelectedClientId(autoClient.id);
        const loc = findLocationForMachine(mId, autoClient);
        setClientLocation(loc);
      } else {
        const loc = findLocationForMachine(mId, null);
        setClientLocation(loc);
      }
    }
  };

  // Auto-fetch client & location from database whenever selected machine changes
  useEffect(() => {
    if (!selectedMachineId) return;
    const targetMachine = availableMachines.find((m) => m.id === selectedMachineId) || assignedMachine;
    const autoClient = findClientForMachine(selectedMachineId, targetMachine);

    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.selectedMachineId === selectedMachineId && parsed.selectedClientId) {
          setSelectedClientId(parsed.selectedClientId);
          if (parsed.clientLocation && parsed.clientLocation.trim() !== "") {
            setClientLocation(parsed.clientLocation);
            return;
          }
        }
      }
    } catch (e) {
      // ignore
    }

    if (autoClient) {
      setSelectedClientId(autoClient.id);
      const loc = findLocationForMachine(selectedMachineId, autoClient);
      setClientLocation(loc);
    } else {
      const loc = findLocationForMachine(selectedMachineId, null);
      setClientLocation(loc);
    }
  }, [selectedMachineId, availableMachines, assignedMachine, findClientForMachine, findLocationForMachine]);

  // Auto-fetch and update starting meter reading from database whenever selected machine or recent logs change
  useEffect(() => {
    if (!selectedMachineId) return;
    const latestMeter = getLatestMeterForMachine(selectedMachineId);
    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          parsed.selectedMachineId === selectedMachineId &&
          parsed.startMeter !== undefined &&
          parsed.startMeter !== "" &&
          parsed.startMeter !== "0"
        ) {
          return;
        }
      }
    } catch (e) {
      // ignore
    }
    setStartMeter(String(latestMeter));
    setEndMeter("");
  }, [selectedMachineId, getLatestMeterForMachine]);

  // Machine Timeline: Finds the latest log recorded on this machine and its end time
  const machineTimeline = useMemo(() => {
    if (!selectedMachineId) return null;
    return findLatestMachineLogTimeline(logsList, selectedMachineId);
  }, [logsList, selectedMachineId]);

  // Real-time sequencing check: New log must start at or after previous log's end time
  const sequencingValidation = useMemo(() => {
    if (!machineTimeline || !machineTimeline.endDateTime || !operatingStats.isValid || !operatingStats.startDateTime) {
      return null;
    }

    const prevEndMs = machineTimeline.endDateTime.getTime();
    const currentStartMs = operatingStats.startDateTime.getTime();

    if (currentStartMs < prevEndMs) {
      return {
        isInvalid: true,
        message: `Start (${formatTo12Hour(startTime)}) cannot precede prev shift end (${machineTimeline.formattedEndDate}, ${machineTimeline.formattedEndTime}).`,
        recommendedStartTime: machineTimeline.formattedEndTime,
        recommendedStartDate: machineTimeline.latestLog?.end_date || machineTimeline.latestLog?.log_date || selectedLogDate,
      };
    }

    return null;
  }, [machineTimeline, operatingStats.isValid, operatingStats.startDateTime, operatingStats.resolvedStartDate, startTime, selectedLogDate]);

  // Client-side real-time shift time interval overlap validation
  const shiftOverlapWarning = useMemo(() => {
    if (!selectedMachineId || logsList.length === 0 || !operatingStats.isValid || !operatingStats.startDateTime || !operatingStats.endDateTime) {
      return null;
    }

    const currentStart = operatingStats.startDateTime;
    const currentEnd = operatingStats.endDateTime;

    const machineLogs = logsList.filter((l) => l.machine_id === selectedMachineId);

    for (const log of machineLogs) {
      let exStart: Date | null = null;
      let exEnd: Date | null = null;
      let exRangeFormatted = "";

      if (log.start_datetime && log.end_datetime) {
        exStart = new Date(log.start_datetime);
        exEnd = new Date(log.end_datetime);
        exRangeFormatted = `${formatDate(log.log_date)} ${formatTo12Hour(log.start_time)} → ${formatDate(log.end_date || log.log_date)} ${formatTo12Hour(log.end_time)}`;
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
        if (checkIntervalOverlap(currentStart, currentEnd, exStart, exEnd)) {
          return `This equipment already has a shift (${exRangeFormatted}). Choose a different time.`;
        }
      }
    }

    return null;
  }, [selectedMachineId, logsList, operatingStats.isValid, operatingStats.startDateTime, operatingStats.endDateTime, operatingStats.resolvedRangeFormatted]);

  // Load draft from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.selectedMachineId && availableMachines.some((m) => m.id === parsed.selectedMachineId)) {
          setSelectedMachineId(parsed.selectedMachineId);
          const target = availableMachines.find((m) => m.id === parsed.selectedMachineId);
          if (target) {
            setMachineName(target.machine_name || "");
            setMachineNo(target.machine_code || "");
            setModel(target.model || "");
          }
        }
        if (parsed.selectedClientId) setSelectedClientId(parsed.selectedClientId);
        if (parsed.selectedLogDate) {
          setSelectedLogDate(parsed.selectedLogDate);
        }
        if (parsed.clientLocation && parsed.clientLocation.trim() !== "") setClientLocation(parsed.clientLocation);
        if (parsed.startMeter !== undefined) setStartMeter(parsed.startMeter);
        if (parsed.endMeter !== undefined) setEndMeter(parsed.endMeter);
        if (parsed.startTime) {
          if (!defaultShiftTimes.hasCustomDefault || (parsed.startTime !== "06:00 AM" && parsed.startTime !== "08:00 AM")) {
            setStartTime(parsed.startTime);
          }
        }
        if (parsed.endTime) {
          if (!defaultShiftTimes.hasCustomDefault || (parsed.endTime !== "02:00 PM" && parsed.endTime !== "08:00 PM")) {
            setEndTime(parsed.endTime);
          }
        }
        if (parsed.overtimeHours !== undefined) {
          setOvertimeHours(parsed.overtimeHours);
          setIsManualOvertime(true);
        }
        if (parsed.isBreakdown !== undefined) setIsBreakdown(parsed.isBreakdown);
        if (parsed.breakdownHours !== undefined) setBreakdownHours(parsed.breakdownHours);
        if (parsed.breakdownMinutes !== undefined) setBreakdownMinutes(parsed.breakdownMinutes);
        if (parsed.breakdownReason !== undefined) setBreakdownReason(parsed.breakdownReason);
        if (parsed.actionTaken !== undefined) setActionTaken(parsed.actionTaken);
        if (parsed.remarks !== undefined) setRemarks(parsed.remarks);
        if (parsed.updatedAt) {
          const d = new Date(parsed.updatedAt);
          setLastSavedTime(d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
        }
      }
    } catch (e) {
      // Ignore storage errors
    }
  }, [availableMachines]);

  // Auto-save draft to localStorage on change
  useEffect(() => {
    if (activeTab !== "entry") return;
    const draft = {
      selectedMachineId,
      selectedClientId,
      selectedLogDate,
      clientLocation,
      startMeter,
      endMeter,
      startTime,
      endTime,
      overtimeHours,
      isBreakdown,
      breakdownHours,
      breakdownMinutes,
      breakdownReason,
      actionTaken,
      remarks,
      updatedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
      const now = new Date();
      setLastSavedTime(now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    } catch (e) {
      // Ignore storage errors
    }
  }, [
    selectedMachineId,
    selectedClientId,
    selectedLogDate,
    clientLocation,
    startMeter,
    endMeter,
    startTime,
    endTime,
    overtimeHours,
    isBreakdown,
    breakdownHours,
    breakdownMinutes,
    breakdownReason,
    actionTaken,
    remarks,
    activeTab,
  ]);

  const clearDraft = () => {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      setLastSavedTime(null);
    } catch (e) {
      // Ignore
    }
  };

  const handleSaveDraft = () => {
    const draft = {
      selectedMachineId,
      selectedClientId,
      selectedLogDate,
      clientLocation,
      startMeter,
      endMeter,
      startTime,
      endTime,
      overtimeHours,
      isBreakdown,
      breakdownHours,
      breakdownMinutes,
      breakdownReason,
      actionTaken,
      remarks,
      updatedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
      const now = new Date();
      setLastSavedTime(now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
      toast("success", "Draft Saved", "Your machine log draft was saved locally.");
    } catch (e) {
      toast("error", "Save Failed", "Could not save draft locally.");
    }
  };

  // Completion status calculation
  const completionStatus = useMemo(() => {
    let completed = 0;
    if (selectedMachineId) completed++;
    if (operatingStats.isValid && !shiftOverlapWarning && !sequencingValidation?.isInvalid && !meterValidationWarning) completed++;
    
    const isBreakdownValid = !isBreakdown || (!!breakdownStats?.isValid && operatingStats.isValid && breakdownStats.durationDecimalHours <= operatingStats.durationHours);
    if (!isBreakdown) {
      completed++;
    } else {
      if (breakdownStats?.isValid && operatingStats.isValid && breakdownStats.durationDecimalHours <= operatingStats.durationHours) {
        completed++;
      }
    }
    completed++; // Status ready

    const isReady =
      completed >= 4 &&
      operatingStats.isValid &&
      !shiftOverlapWarning &&
      !sequencingValidation?.isInvalid &&
      !meterValidationWarning &&
      !!selectedMachineId &&
      isBreakdownValid;
    return { completed, total: 4, isReady };
  }, [
    selectedMachineId,
    operatingStats.isValid,
    operatingStats.durationHours,
    shiftOverlapWarning,
    sequencingValidation,
    meterValidationWarning,
    isBreakdown,
    breakdownStats,
  ]);

  // Trigger submission check (opens confirmation modal if valid)
  const handleOpenSubmitModal = (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedMachineId) {
      toast("error", "Select a Machine", "Select a machine before submitting.");
      return;
    }

    if (meterValidationWarning) {
      toast("error", "Meter Reading Error", meterValidationWarning);
      return;
    }

    if (operatingStats.isFutureEnd) {
      toast("error", "Shift In Progress", `Shift ends at ${formatTo12Hour(endTime) || endTime}. Submit after it finishes.`);
      return;
    }

    if (!operatingStats.isValid) {
      const parsedTime = parseOperationalErrorMessage(
        new Error(operatingStats.errorMessage || "End time must be after start time."),
        { logDate: selectedLogDate, startTime, endTime }
      );
      toast("error", parsedTime.title, parsedTime.message);
      return;
    }

    if (sequencingValidation?.isInvalid) {
      toast("error", "Shift Time Conflict", sequencingValidation.message);
      return;
    }

    if (shiftOverlapWarning) {
      toast("error", "Shift Already Entered", shiftOverlapWarning);
      return;
    }

    if (isBreakdown) {
      if (!breakdownStats?.isValid) {
        const parsedBkd = parseOperationalErrorMessage(
          new Error(breakdownStats?.errorMessage || "Enter both breakdown start and end times."),
          { logDate: selectedLogDate, startTime, endTime }
        );
        toast("error", parsedBkd.title, parsedBkd.message);
        return;
      }
      const maxAllowedDuration = operatingStats.durationHours > 0 ? operatingStats.durationHours : 24;
      if (operatingStats.isValid && breakdownStats.durationDecimalHours > maxAllowedDuration) {
        toast(
          "error",
          "Breakdown Too Long",
          "Breakdown time cannot exceed the shift duration."
        );
        return;
      }
    }

    // Direct submission without confirmation modal
    handleExecuteSubmit();
  };

  // Final Submit Action to Server / Database
  const handleExecuteSubmit = async () => {
    setSubmitting(true);
    setMessage(null);

    try {
      const startState = parseStrictHmrInput(startMeter);
      const endState = parseStrictHmrInput(endMeter);
      if (startState.isEmpty || startState.isInvalid || startState.isNegative || startState.isOverMax) {
        toast("error", "Meter Reading Error", startState.isOverMax ? "Start HMR cannot exceed 1,000,000 hrs." : "Enter a valid Start HMR (≥ 0).");
        setSubmitting(false);
        return;
      }
      if (endState.isEmpty || endState.isInvalid || endState.isNegative || endState.isOverMax) {
        toast("error", "Meter Reading Error", endState.isOverMax ? "End HMR cannot exceed 1,000,000 hrs." : "Enter a valid End HMR (≥ 0).");
        setSubmitting(false);
        return;
      }

      const overtimeNum = parseFloat(overtimeHours) || 0;
      const startMtrNum = startState.value;
      const endMtrNum = endState.value;

      if (endMtrNum < startMtrNum) {
        toast("error", "Meter Reading Error", `End meter must be ≥ ${startMtrNum.toFixed(1)}.`);
        setSubmitting(false);
        return;
      }

      if (endMtrNum - startMtrNum > 24) {
        toast("error", "Too Many Hours", "Running hours cannot exceed 24h.");
        setSubmitting(false);
        return;
      }

      if (
        isZeroRunningHoursWithoutReason({
          startMeter: startMtrNum,
          endMeter: endMtrNum,
          isBreakdown,
          isStandby: false,
          remarks,
        })
      ) {
        toast("error", "Remark Required for 0.0h Run", "Start & End HMR match (0.0h). Add a 5+ char remark or mark Breakdown.");
        setSubmitting(false);
        return;
      }

      const bkdDurationStr = isBreakdown && breakdownStats?.isValid ? breakdownStats.fullBreakdownString : undefined;
      const bkdDecimalHours = isBreakdown && breakdownStats?.isValid ? breakdownStats.durationDecimalHours : 0;
      const bkdStart = isBreakdown && breakdownStats?.isValid ? breakdownStartTime : undefined;
      const bkdEnd = isBreakdown && breakdownStats?.isValid ? breakdownEndTime : undefined;

      // User remarks remain clean; breakdown timestamps and duration are stored in dedicated columns
      const finalRemarks = remarks.trim();

      const idempotencyKey = typeof window !== "undefined" && window.crypto?.randomUUID ? window.crypto.randomUUID() : undefined;
      const assignedShiftCode = activeShiftCode || (assignedMachine as any)?.shift_code || user?.shift_code || undefined;

      const res = await submitOperatorHourLogAction({
        machineId: selectedMachineId,
        clientId: selectedClientId || undefined,
        startDate: operatingStats.resolvedStartDate,
        logDate: operatingStats.resolvedStartDate,
        endDate: operatingStats.resolvedEndDate,
        location: clientLocation.trim() || undefined,
        startMeter: startMtrNum,
        endMeter: endMtrNum,
        startTime,
        endTime,
        overtimeHours: overtimeNum,
        shiftCode: assignedShiftCode,
        shift: assignedShiftCode ? `Shift ${assignedShiftCode.replace(/^shift\s*/i, "")}` : undefined,
        isBreakdown,
        breakdownStartTime: bkdStart,
        breakdownEndTime: bkdEnd,
        breakdownDuration: bkdDurationStr,
        breakdownHours: bkdDecimalHours,
        machineCondition: isBreakdown ? "breakdown" : "good",
        remarks: finalRemarks,
        idempotencyKey,
      });

      if (res.success) {
        toast("success", "Daily Machine Log Submitted", "Your daily log entry has been recorded directly in the database.");
        setMessage({ type: "success", text: "Daily machine log submitted and stored directly in database successfully." });
        setRemarks("");
        setIsBreakdown(false);
        setBreakdownStartTime("02:30 PM");
        setBreakdownEndTime("03:25 PM");
        setBreakdownHours("0");
        setBreakdownMinutes("0");
        setBreakdownReason("");
        setActionTaken("");
        setOvertimeHours("0");
        setIsManualOvertime(false);
        setStartMeter(String(endMtrNum));
        setEndMeter("");
        clearDraft();
        if (res.data) {
          setLogsList((prev) => [res.data as OperatorHourLog, ...prev.filter((l) => l.id !== (res.data as any).id)]);
        }
        startTransition(() => {
          router.refresh();
        });
      } else {
        setMessage({ type: "error", text: res.error || "Unable to save this shift right now." });
        toast("error", res.errorTitle || "Couldn't Submit Shift", res.error || "Unable to save this shift right now.");
      }
    } catch (err: unknown) {
      const parsed = parseOperationalErrorMessage(err, {
        startTime,
        endTime,
        logDate: operatingStats?.resolvedStartDate,
        shiftCode: activeShiftCode || (assignedMachine as any)?.shift_code || user?.shift_code || undefined,
        machineCode: (availableMachines.find((m) => m.id === selectedMachineId) || assignedMachine)?.machine_id,
        startMeter: parseFloat(startMeter),
        endMeter: parseFloat(endMeter),
      });
      setMessage({ type: "error", text: parsed.message });
      toast("error", parsed.title, parsed.message);
    } finally {
      setSubmitting(false);
    }
  };

  // Real-time operating duration, normal working hours & overtime calculation for Edit Modal
  const editOperatingStats = useMemo(() => {
    const ot = parseFloat(editOvertime);
    return computeShiftTiming({
      logDate: editLogDate,
      startTime: editStartTime,
      endTime: editEndTime,
      manualOvertime: isNaN(ot) ? undefined : ot,
      disallowFutureEnd: true,
      currentTimestamp: currentTick,
    });
  }, [editLogDate, editStartTime, editEndTime, editOvertime, currentTick]);

  // Edit Modal Overlap Check against other logs for this machine
  const editShiftOverlapWarning = useMemo(() => {
    if (!editingLog || !editOperatingStats.isValid || !editOperatingStats.startDateTime || !editOperatingStats.endDateTime) {
      return null;
    }
    const currentStart = editOperatingStats.startDateTime;
    const currentEnd = editOperatingStats.endDateTime;
    const machineLogs = logsList.filter((l) => l.machine_id === editingLog.machine_id && l.id !== editingLog.id);

    for (const log of machineLogs) {
      let exStart: Date | null = null;
      let exEnd: Date | null = null;
      let exRangeFormatted = "";
      if (log.start_datetime && log.end_datetime) {
        exStart = new Date(log.start_datetime);
        exEnd = new Date(log.end_datetime);
        exRangeFormatted = `${formatDate(log.log_date)} ${formatTo12Hour(log.start_time)} → ${formatDate(log.end_date || log.log_date)} ${formatTo12Hour(log.end_time)}`;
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
        if (checkIntervalOverlap(currentStart, currentEnd, exStart, exEnd)) {
          return `Time overlap detected: The modified shift (${editOperatingStats.resolvedRangeFormatted}) overlaps with an existing log (${exRangeFormatted}) on this machine.`;
        }
      }
    }
    return null;
  }, [editingLog, editOperatingStats.isValid, editOperatingStats.startDateTime, editOperatingStats.endDateTime, editOperatingStats.resolvedRangeFormatted, logsList]);

  // Open Edit Modal for a Log
  const handleOpenEditLog = (log: OperatorHourLog) => {
    setEditingLog(log);
    setEditStartMeter(String(log.start_meter ?? 0));
    setEditEndMeter(String(log.end_meter ?? log.start_meter ?? 0));
    const rawLogDate = log.log_date ? log.log_date.split("T")[0] : selectedLogDate;
    const sTime = formatTo12Hour(log.start_time) || "06:00 AM";
    const eTime = formatTo12Hour(log.end_time) || "02:00 PM";
    setEditLogDate(rawLogDate);
    setEditStartTime(sTime);
    setEditEndTime(eTime);
    setEditOvertime(String(log.overtime_hours ?? 0));

    const isBkd = log.is_breakdown || log.machine_condition === "breakdown";
    setEditBreakdown(isBkd);

    let rawRemarks = log.remarks || "";
    const bkdParsed = parseBreakdownString(log.breakdown_duration || rawRemarks);
    if (bkdParsed?.startTime && bkdParsed?.endTime) {
      setEditBreakdownStartTime(bkdParsed.startTime);
      setEditBreakdownEndTime(bkdParsed.endTime);
    } else if (log.breakdown_start_time && log.breakdown_end_time) {
      setEditBreakdownStartTime(formatTo12Hour(log.breakdown_start_time) || "02:30 PM");
      setEditBreakdownEndTime(formatTo12Hour(log.breakdown_end_time) || "03:25 PM");
    } else {
      setEditBreakdownStartTime("02:30 PM");
      setEditBreakdownEndTime("03:25 PM");
    }
    rawRemarks = rawRemarks.replace(/\[Breakdown Duration:\s*[^\]]+\]\s*/gi, "").trim();
    setEditRemarks(rawRemarks);
  };

  // Submit Correction for Log
  const handleResubmitLogCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog) return;

    if (editOperatingStats.isFutureEnd) {
      toast("error", "Shift In Progress", `Shift ends at ${formatTo12Hour(editEndTime) || editEndTime}. Save after it finishes.`);
      return;
    }

    if (!editOperatingStats.isValid) {
      const parsedEditTime = parseOperationalErrorMessage(
        new Error(editOperatingStats.errorMessage || "End time must be after start time."),
        { logDate: editLogDate, startTime: editStartTime, endTime: editEndTime }
      );
      toast("error", parsedEditTime.title, parsedEditTime.message);
      return;
    }

    if (editShiftOverlapWarning) {
      toast("error", "Shift Already Entered", editShiftOverlapWarning);
      return;
    }

    if (editBreakdown && !editBreakdownStats?.isValid) {
      const parsedEditBkd = parseOperationalErrorMessage(
        new Error(editBreakdownStats?.errorMessage || "Enter both breakdown start and end times."),
        { logDate: editLogDate, startTime: editStartTime, endTime: editEndTime }
      );
      toast("error", parsedEditBkd.title, parsedEditBkd.message);
      return;
    }

    const editStartState = parseStrictHmrInput(editStartMeter);
    const editEndState = parseStrictHmrInput(editEndMeter);
    if (editStartState.isEmpty || editStartState.isInvalid || editStartState.isNegative || editStartState.isOverMax) {
      toast("error", "Meter Reading Error", editStartState.isOverMax ? "Start HMR cannot exceed 1,000,000 hrs." : "Enter a valid Start HMR (≥ 0).");
      return;
    }
    if (editEndState.isEmpty || editEndState.isInvalid || editEndState.isNegative || editEndState.isOverMax) {
      toast("error", "Meter Reading Error", editEndState.isOverMax ? "End HMR cannot exceed 1,000,000 hrs." : "Enter a valid End HMR (≥ 0).");
      return;
    }

    const startMtrNum = editStartState.value;
    const endMtrNum = editEndState.value;

    if (endMtrNum < startMtrNum) {
      toast("error", "Meter Reading Error", `End meter must be ≥ ${startMtrNum.toFixed(1)}.`);
      return;
    }
    if (endMtrNum - startMtrNum > 24) {
      toast("error", "Too Many Hours", "Running hours cannot exceed 24h.");
      return;
    }

    // User remarks remain clean; breakdown timestamps and duration are stored in dedicated columns
    const finalRemarks = editRemarks.replace(/\[Breakdown Duration:\s*[^\]]+\]\s*/gi, "").trim();
    if (
      isZeroRunningHoursWithoutReason({
        startMeter: startMtrNum,
        endMeter: endMtrNum,
        isBreakdown: editBreakdown,
        isStandby: Boolean((editingLog as any)?.is_standby),
        remarks: finalRemarks,
      })
    ) {
      toast("error", "Remark Required for 0.0h Run", "Start & End HMR match (0.0h). Add a 5+ char remark or mark Breakdown.");
      return;
    }

    setUpdatingLog(true);

    const bkdDurationStr = editBreakdown && editBreakdownStats?.isValid ? editBreakdownStats.fullBreakdownString : undefined;
    const bkdDecimalHours = editBreakdown && editBreakdownStats?.isValid ? editBreakdownStats.durationDecimalHours : 0;
    const bkdStart = editBreakdown && editBreakdownStats?.isValid ? editBreakdownStartTime : undefined;
    const bkdEnd = editBreakdown && editBreakdownStats?.isValid ? editBreakdownEndTime : undefined;

    const res = await updateOperatorHourLogAction({
      logId: editingLog.id,
      clientId: selectedClientId || undefined,
      location: clientLocation.trim() || undefined,
      startDate: editOperatingStats.resolvedStartDate,
      endDate: editOperatingStats.resolvedEndDate,
      startMeter: startMtrNum,
      endMeter: endMtrNum,
      startTime: editStartTime,
      endTime: editEndTime,
      overtimeHours: parseFloat(editOvertime) || 0,
      isBreakdown: editBreakdown,
      breakdownStartTime: bkdStart,
      breakdownEndTime: bkdEnd,
      breakdownDuration: bkdDurationStr,
      breakdownHours: bkdDecimalHours,
      machineCondition: editBreakdown ? "breakdown" : "good",
      remarks: finalRemarks,
    });

    setUpdatingLog(false);
    if (res.success) {
      toast("success", "Log Resubmitted", "Your updated daily machine log has been resubmitted.");
      if (res.data) {
        setLogsList((prev) => prev.map((l) => (l.id === (res.data as any).id ? (res.data as OperatorHourLog) : l)));
      }
      setEditingLog(null);
      startTransition(() => {
        router.refresh();
      });
    } else {
      toast("error", res.errorTitle || "Update Failed", res.error || "Unable to update this shift right now.");
    }
  };

  const handleDeleteEditingLog = async () => {
    if (!editingLog) return;
    if (!window.confirm("Are you sure you want to delete this daily machine log? This will recalculate the machine hour meter.")) {
      return;
    }
    const logIdToDelete = editingLog.id;
    setDeletingLogId(logIdToDelete);
    try {
      const res = await deleteOperatorHourLogAction({
        logId: logIdToDelete,
        reason: "Deleted by operator from dashboard",
      });
      if (res.success) {
        toast("success", "Log Deleted", "The daily machine log has been permanently deleted.");
        setLogsList((prev) => prev.filter((l) => l.id !== logIdToDelete));
        setEditingLog(null);
        startTransition(() => {
          router.refresh();
        });
      } else {
        toast("error", "Delete Failed", res.error || "Failed to delete log.");
      }
    } catch (err: any) {
      toast("error", "Delete Failed", err?.message || "An unexpected error occurred.");
    } finally {
      setDeletingLogId(null);
    }
  };

  const todayFormattedDate = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <div className="w-full space-y-3 sm:space-y-6">
      {/* ============================================ */}
      {/* 1. HEADER BANNER                             */}
      {/* ============================================ */}
      <div className="rounded-xl sm:rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3 sm:p-6 shadow-sm">
        <div className="flex flex-row items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3">
            <div>
              <h1 className="text-base sm:text-2xl font-extrabold text-[var(--color-ink)] tracking-tight">
                Welcome, {user.full_name || "Operator"}
              </h1>
            </div>
          </div>

          <div className="flex items-center px-2.5 py-1 sm:px-3.5 sm:py-2 rounded-lg sm:rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs sm:text-base font-extrabold text-[var(--color-ink)] shadow-2xs self-auto">
            <span className="font-mono tracking-tight">
              {formatDate(new Date())}
            </span>
          </div>
        </div>

        {/* Operational Subnav Tab Switcher Controls (Mobile, Tablet & Desktop) */}
        <div className="pt-3 border-t border-[var(--color-hairline)] mt-3 sm:mt-4">
          <SegmentedToggle<"entry" | "history">
            value={activeTab}
            onChange={handleTabSwitch}
            layoutIdPrefix="operator-dashboard-tab"
            items={[
              {
                id: "entry",
                label: "Shift",
              },
              {
                id: "history",
                label: "Log History",
                count: logsList.length,
              },
            ]}
          />
        </div>
      </div>

      {/* ============================================ */}
      {/* 2 & 3. KEPT-ALIVE DIRECTIONAL TAB PANELS     */}
      {/* ============================================ */}
      <MotionTabGroup activeIndex={activeTab === "history" ? 1 : 0}>
        <MotionTabPanel
          active={activeTab === "entry"}
          index={0}
          activeIndex={activeTab === "history" ? 1 : 0}
          className="rounded-xl sm:rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3 sm:p-6 shadow-md space-y-3 sm:space-y-6"
        >
          {/* Form Header Context Bar */}
          <div className="flex items-center justify-between border-b border-[var(--color-hairline)] pb-2.5 sm:pb-4">
            <h2 className="text-sm sm:text-base font-extrabold text-[var(--color-ink)]">
              Daily Machine Log
            </h2>
          </div>

          {message && (
            <div
              className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                message.type === "success"
                  ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
                  : "bg-rose-500/10 text-rose-600 border border-rose-500/20"
              }`}
            >
              {message.type === "success" ? <AnimatedCheckCircle size={16} /> : <AnimatedAlertTriangle size={16} />}
              {message.text}
            </div>
          )}

          <form onSubmit={handleOpenSubmitModal} className="space-y-3 sm:space-y-6">
            {/* ============================================ */}
            {/* SECTION A: MACHINE & CLIENT DETAILS          */}
            {/* ============================================ */}
            <div className="p-3 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/40 space-y-3 sm:space-y-4">
              {/* SELECT MACHINE & CLIENT NAME */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4">
                {/* Select Machine - Primary Custom Searchable Dropdown */}
                <div>
                  <MachineSelect
                    label="Select Machine"
                    required
                    machines={availableMachines}
                    value={selectedMachineId}
                    onChange={handleSelectMachine}
                    placeholder="Search or select machine..."
                  />
                </div>

                {/* Client Name - Searchable Dropdown */}
                <div>
                  <ClientSelect
                    label="Client Name"
                    required
                    clients={dbClients}
                    value={selectedClientId}
                    onChange={handleSelectClient}
                    placeholder="Search or select client..."
                  />
                </div>
              </div>
            </div>

            {/* ============================================ */}
            {/* SECTION B: OPERATING HOURS & HOUR METER       */}
            {/* ============================================ */}
            <div className="p-3 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/40 space-y-3 sm:space-y-4">
              {/* 1. Hour Meter Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[var(--color-mute)] uppercase tracking-wider">
                    Hour Meter (HMR)
                  </span>
                  {meterRunningHours > 0 && (
                    <span className="text-[10px] font-mono font-bold text-sky-600 dark:text-sky-400 bg-sky-500/10 px-2 py-0.5 rounded">
                      Running: {meterRunningHours.toFixed(1)} hrs
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 sm:gap-4">
                  {/* Starting Hour Meter Reading */}
                  <div>
                    <label className="block text-[11px] sm:text-xs font-semibold text-[var(--color-ink)] mb-1 truncate">
                      Starting Meter (hrs) <span className="text-rose-500 font-bold ml-0.5">*</span>
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      inputMode="decimal"
                      required
                      value={startMeter}
                      onChange={(e) => setStartMeter(e.target.value)}
                      onPaste={(e) =>
                        handleClipboardPaste({
                          event: e,
                          schema: HmrSchema as any,
                          onSuccess: (val) => setStartMeter(String(val)),
                          onError: (msg) => toast("error", "Meter Reading Error", msg),
                        })
                      }
                      placeholder="e.g. 1250.0"
                      className="w-full px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-mono font-bold text-[var(--color-ink)] focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 min-h-[42px]"
                    />
                  </div>

                  {/* Ending Hour Meter Reading */}
                  <div>
                    <label className="block text-[11px] sm:text-xs font-semibold text-[var(--color-ink)] mb-1 truncate">
                      Ending Meter (hrs) <span className="text-rose-500 font-bold ml-0.5">*</span>
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      inputMode="decimal"
                      required
                      value={endMeter}
                      onChange={(e) => setEndMeter(e.target.value)}
                      onPaste={(e) =>
                        handleClipboardPaste({
                          event: e,
                          schema: HmrSchema as any,
                          onSuccess: (val) => setEndMeter(String(val)),
                          onError: (msg) => toast("error", "Meter Reading Error", msg),
                        })
                      }
                      placeholder="e.g. 1258.0"
                      className="w-full px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-mono font-bold text-[var(--color-ink)] focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 min-h-[42px]"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Shift Timing Section */}
              <div className="pt-3 border-t border-[var(--color-hairline)]/60 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[var(--color-mute)] uppercase tracking-wider block">
                    Shift Timing
                  </span>
                  {operatingStats.durationMinutes > 0 ? (
                    operatingStats.isOvernight ? (
                      <span className="text-[10px] sm:text-[11px] font-bold text-indigo-600 dark:text-indigo-400 font-mono inline-flex items-center gap-1">
                        🌙 Overnight · {operatingStats.durationFormatted}
                      </span>
                    ) : (
                      <span className="text-[10px] sm:text-[11px] font-bold text-sky-600 dark:text-sky-400 font-mono inline-flex items-center gap-1">
                        {operatingStats.durationFormatted}
                      </span>
                    )
                  ) : null}
                </div>

                {/* Machine Timeline Context Banner */}
                {machineTimeline?.latestLog && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-500/10 border border-sky-500/20 text-[11px] sm:text-xs text-sky-700 dark:text-sky-300">
                    <Clock size={14} className="text-sky-600 dark:text-sky-400 shrink-0" />
                    <span>
                      <strong className="font-bold">Handover from</strong>{" "}
                      <span className="font-mono font-semibold">{machineTimeline.formattedEndDate}, {machineTimeline.formattedEndTime}</span>
                    </span>
                  </div>
                )}

                {/* Continuous 24h Shift Coverage Tab Switcher */}
                {availableShifts && availableShifts.length > 0 && (
                  <ScrollArea orientation="horizontal" visibility="hidden" aria-label="Shift coverage selector">
                    <div className="flex items-center gap-1.5 pb-1">
                      {availableShifts.map((sc) => {
                      const isSelected = (activeShiftCode || "").toUpperCase() === sc.code.toUpperCase();
                      return (
                        <button
                          key={sc.code}
                          type="button"
                          onClick={() => {
                            setActiveShiftCode(sc.code);
                            const s = formatTo12Hour(sc.start_time);
                            if (s) setStartTime(s);
                            const e = formatTo12Hour(sc.end_time);
                            if (e) setEndTime(e);
                          }}
                          className={cn(
                            "px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all flex items-center gap-1.5 cursor-pointer select-none",
                            isSelected
                              ? "bg-[var(--color-ink)] text-white border-[var(--color-ink)] shadow-xs"
                              : "bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] border-[var(--color-hairline)] hover:border-[var(--color-ink)]/30"
                          )}
                        >
                          <span className="font-mono font-bold">Shift {sc.code}</span>
                          <span className="text-[10px] opacity-75 font-normal">
                            ({sc.start_time} – {sc.end_time})
                          </span>
                        </button>
                      );
                    })}
                    </div>
                  </ScrollArea>
                )}

                <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-3.5 items-start">
                  {/* Log Date */}
                  <div className="col-span-2 sm:col-span-1 xl:col-span-1 order-1 min-w-0">
                    <CustomDatePicker
                      label="Log Date"
                      required
                      value={selectedLogDate}
                      onChange={(val) => setSelectedLogDate(val)}
                      maxDaysOld={7}
                    />
                  </div>

                  {/* Start Time */}
                  <div className="col-span-1 order-2 sm:order-3 xl:order-2 min-w-0">
                    <CustomTimePicker
                      label="Start Time"
                      required
                      value={startTime}
                      onChange={handleStartTimeChange}
                      iconColor="text-emerald-500"
                    />
                  </div>

                  {/* End Time */}
                  <div className="col-span-1 order-3 sm:order-4 xl:order-3 min-w-0">
                    <CustomTimePicker
                      label="End Time"
                      required
                      value={endTime}
                      onChange={handleEndTimeChange}
                      iconColor="text-rose-500"
                      isInvalid={operatingStats.isFutureEnd}
                    />
                  </div>

                  {/* Overtime (Hours) */}
                  <div className="col-span-2 sm:col-span-1 xl:col-span-1 order-4 sm:order-2 xl:order-4 min-w-0">
                    <label className="block text-[11px] sm:text-xs font-semibold text-[var(--color-ink)] mb-1 truncate">
                      Overtime (hrs)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="16"
                      value={overtimeHours}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!isNaN(val) && val > 16) {
                          setOvertimeHours("16");
                        } else {
                          setOvertimeHours(e.target.value);
                        }
                        setIsManualOvertime(true);
                      }}
                      onPaste={(e) =>
                        handleClipboardPaste({
                          event: e,
                          schema: HmrSchema as any,
                          onSuccess: (val) => {
                            const num = Math.min(Math.max(0, Number(val)), 16);
                            setOvertimeHours(String(num));
                            setIsManualOvertime(true);
                          },
                          onError: (msg) => toast("error", "Invalid Overtime", msg),
                        })
                      }
                      title="Hours worked beyond normal 8h shift (0.0 for standard shift)"
                      placeholder="0.0"
                      className="w-24 xs:w-28 sm:w-32 max-w-[130px] px-2.5 sm:px-3.5 py-1.5 sm:py-2.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs sm:text-sm font-mono font-bold text-center text-[var(--color-ink)] focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 min-h-[38px] sm:min-h-[42px] h-9.5 sm:h-[42px]"
                    />
                  </div>
                </div>

                {/* Validation & Warning Strip */}
                {meterValidationWarning ? (
                  <div
                    role="alert"
                    className="px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg sm:rounded-xl bg-rose-500/[0.08] dark:bg-rose-950/25 border border-rose-500/25 dark:border-rose-500/30 text-[11px] sm:text-xs text-rose-600 dark:text-rose-400 font-semibold flex items-start gap-2 animate-in fade-in duration-150"
                  >
                    <AnimatedAlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-500" />
                    <span className="min-w-0 flex-1 break-words">{meterValidationWarning}</span>
                  </div>
                ) : sequencingValidation?.isInvalid ? (
                  <div className="px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg sm:rounded-xl bg-rose-500/[0.08] dark:bg-rose-950/25 border border-rose-500/25 dark:border-rose-500/30 text-[11px] sm:text-xs text-rose-600 dark:text-rose-400 font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-2 animate-in fade-in duration-150">
                    <div className="flex items-center gap-2 min-w-0">
                      <AnimatedAlertTriangle size={14} className="shrink-0 text-rose-500" />
                      <span className="truncate">{sequencingValidation.message}</span>
                    </div>
                    {sequencingValidation.recommendedStartTime && (
                      <button
                        type="button"
                        onClick={() => {
                          setStartTime(sequencingValidation.recommendedStartTime!);
                          if (sequencingValidation.recommendedStartDate) {
                            setSelectedLogDate(sequencingValidation.recommendedStartDate);
                          }
                        }}
                        className="px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] sm:text-[11px] font-bold transition-all shadow-2xs cursor-pointer self-start sm:self-auto whitespace-nowrap"
                      >
                        <span className="sm:hidden">Align to {sequencingValidation.recommendedStartTime}</span>
                        <span className="hidden sm:inline">Align Start to {sequencingValidation.recommendedStartTime} (Handover)</span>
                      </button>
                    )}
                  </div>
                ) : shiftOverlapWarning ? (
                  <div className="px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg sm:rounded-xl bg-rose-500/[0.08] dark:bg-rose-950/25 border border-rose-500/25 dark:border-rose-500/30 text-[11px] sm:text-xs text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-2 animate-in fade-in duration-150">
                    <AnimatedAlertTriangle size={14} className="shrink-0 text-rose-500" />
                    <span>{shiftOverlapWarning}</span>
                  </div>
                ) : !operatingStats.isValid ? (
                  <div className="px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg sm:rounded-xl bg-rose-500/[0.08] dark:bg-rose-950/25 border border-rose-500/25 dark:border-rose-500/30 text-[11px] sm:text-xs text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-2 animate-in fade-in duration-150">
                    <AnimatedAlertTriangle size={14} className="shrink-0 text-rose-500" />
                    <span>{operatingStats.errorMessage || "Cannot log before shift end."}</span>
                  </div>
                ) : null}
              </div>
            </div>

            {/* ============================================ */}
            {/* SECTION C: MACHINE STATUS                    */}
            {/* ============================================ */}
            <div className="p-3 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/40 space-y-2.5 sm:space-y-4">
              {/* Segmented Control Switcher */}
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsBreakdown(false);
                    setRemarks("");
                  }}
                  className={`py-2 sm:py-2.5 px-2.5 sm:px-4 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer min-h-[38px] sm:min-h-[42px] ${
                    !isBreakdown
                      ? "border-emerald-500 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-2 ring-emerald-500/20 shadow-2xs"
                      : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  <CheckCircle2 size={15} /> Normal
                </button>

                <button
                  type="button"
                  onClick={() => setIsBreakdown(true)}
                  className={`py-2 sm:py-2.5 px-2.5 sm:px-4 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer min-h-[38px] sm:min-h-[42px] ${
                    isBreakdown
                      ? "border-rose-500 bg-rose-500/10 text-rose-600 dark:text-rose-400 ring-2 ring-rose-500/20 shadow-2xs"
                      : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  <AnimatedAlertTriangle size={15} /> <span className="hidden xs:inline">Machine </span>Breakdown
                </button>
              </div>

              {/* Progressive Disclosure Breakdown Details Container */}
              {isBreakdown && (
                <div className="pt-2.5 sm:pt-3 border-t border-rose-500/25 space-y-2 sm:space-y-2.5 animate-in fade-in slide-in-from-top-2 duration-200">
                  {/* Top Left Total Breakdown Duration Badge */}
                  <div className="flex items-center justify-start">
                    <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-mono font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 px-2.5 py-1 rounded-lg border border-rose-500/25 shadow-2xs">
                      <Clock size={12} className="shrink-0 text-rose-500" />
                      <span>
                        Total: {breakdownStats?.isValid ? (breakdownStats.hours > 0 ? `${breakdownStats.durationFormatted} (${breakdownStats.totalMinutes} min)` : breakdownStats.durationFormatted) : "0 min"}
                      </span>
                    </div>
                  </div>

                  {/* Breakdown Timing Grid (Col 1 & Col 2 aligned with Section B) */}
                  <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-3.5 items-start">
                    <div className="col-span-1 min-w-0">
                      <CustomTimePicker
                        label={<><span className="hidden sm:inline">Breakdown </span>Start Time</>}
                        required
                        value={breakdownStartTime}
                        onChange={setBreakdownStartTime}
                        iconColor="text-amber-500"
                      />
                    </div>
                    <div className="col-span-1 min-w-0">
                      <CustomTimePicker
                        label={<><span className="hidden sm:inline">Breakdown </span>End Time</>}
                        required
                        value={breakdownEndTime}
                        onChange={setBreakdownEndTime}
                        iconColor="text-rose-500"
                      />
                    </div>
                  </div>

                  {/* Only show error in this place if any occurs */}
                  {breakdownStats && !breakdownStats.isValid ? (
                    <div className="p-2 sm:p-2.5 rounded-lg border bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] sm:text-xs font-bold flex items-center gap-2">
                      <AnimatedAlertTriangle size={14} className="shrink-0 text-amber-500" />
                      <span>{breakdownStats.errorMessage || "Please verify breakdown start and end times."}</span>
                    </div>
                  ) : isBreakdown && breakdownStats?.isValid && operatingStats.isValid && operatingStats.durationHours > 0 && breakdownStats.durationDecimalHours > operatingStats.durationHours ? (
                    <div className="p-2 sm:p-2.5 rounded-lg border bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300 text-[11px] sm:text-xs font-bold flex items-center gap-2">
                      <AnimatedAlertTriangle size={14} className="shrink-0 text-rose-500" />
                      <span>{`Breakdown duration (${breakdownStats.durationDecimalHours}h) cannot exceed total shift duration (${operatingStats.durationHours}h).`}</span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {/* ============================================ */}
            {/* SECTION D: REMARKS / OBSERVATIONS            */}
            {/* ============================================ */}
            {isBreakdown && (
              <div className="p-3 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/40 space-y-2 animate-in fade-in duration-150">
                <label className="block text-xs font-bold text-[var(--color-ink)]">
                  Remarks (Optional)
                </label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Add any important observation, fuel refill note, minor defect, or site remark..."
                  className="w-full px-3 sm:px-3.5 py-2 sm:py-2.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-medium text-[var(--color-ink)] focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500"
                />
              </div>
            )}

            {/* ============================================ */}
            {/* SUBMISSION FOOTER ACTIONS & DRAFT STATUS    */}
            {/* ============================================ */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 pt-2 border-t border-[var(--color-hairline)]">
              <div className="flex items-center gap-2 text-[11px] sm:text-xs text-[var(--color-mute)]">
                {lastSavedTime ? (
                  <span className="flex items-center gap-1.5 font-medium">
                    Draft saved at {lastSavedTime}
                  </span>
                ) : (
                  <span className="font-medium">Form automatically saves draft locally</span>
                )}
              </div>

              <div className="flex items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  disabled={submitting}
                  onClick={handleSaveDraft}
                  className="flex-1 sm:flex-none h-11 sm:h-12 px-4 sm:px-5 font-bold"
                >
                  Save Draft
                </Button>

                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  loading={submitting}
                  disabled={!completionStatus.isReady}
                  className="flex-1 sm:flex-none h-11 sm:h-12 px-5 sm:px-6 font-bold"
                >
                  Submit
                </Button>
              </div>
            </div>
          </form>
        </MotionTabPanel>

        {/* 3. SUBMITTED DAILY LOGS HISTORY TABLE (Lazy mounted, kept alive) */}
        {hasVisitedHistory && (
          <MotionTabPanel
            active={activeTab === "history"}
            index={1}
            activeIndex={activeTab === "history" ? 1 : 0}
            className="rounded-xl sm:rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3.5 sm:p-6 shadow-md space-y-3.5 sm:space-y-4"
          >
          {/* Section Header & Top Actions */}
          <div className="flex flex-row items-center justify-between gap-2 sm:gap-4 border-b border-[var(--color-hairline)] pb-3 sm:pb-4">
            <div>
              <h2 className="text-base sm:text-xl font-extrabold text-[var(--color-ink)] tracking-tight">
                Logs History
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDirectExcelExport}
                disabled={isExportingExcel}
                className="px-3 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                title="Export all filtered logs directly to Excel (.xlsx)"
              >
                {isExportingExcel ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                )}
                <span className="hidden sm:inline">Export Excel</span>
              </button>

              <button
                type="button"
                onClick={handleExportPdfClick}
                className="px-3 py-2 rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 text-xs font-bold transition-all shadow-2xs flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Export or Print machine logs to PDF or Excel (.xlsx)"
              >
                <Printer className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <span className="hidden sm:inline">Export / Print</span>
              </button>
            </div>
          </div>

          {/* Canonical Search & Date Filter Toolbar */}
          <FilterToolbar
            searchQuery={historySearch}
            onSearchChange={(val) => {
              setHistorySearch(val);
              setHistoryPage(1);
            }}
            placeholder="Search history by machine name, code, date, remarks..."
            variant="compact"
            searchStatusHint={
              historySearch.trim()
                ? `${filteredLogs.length} ${filteredLogs.length === 1 ? "log" : "logs"}`
                : undefined
            }
            activeFilterCount={(historySearch.trim() ? 1 : 0) + (historyDateFilter !== "all" ? 1 : 0)}
            onResetFilters={() => {
              setHistorySearch("");
              setHistoryDateFilter("all");
              setHistoryPage(1);
            }}
            actions={
              <div className="flex items-center gap-1 bg-[var(--color-canvas)] p-1 rounded-lg border border-[var(--color-hairline)] shrink-0 w-full sm:w-auto">
                <span className="hidden xs:flex text-[10px] font-extrabold text-[var(--color-mute)] px-1 items-center gap-1 shrink-0">
                  <Calendar size={11} className="text-sky-500" /> Date:
                </span>
                {[
                  { id: "all", label: "All" },
                  { id: "today", label: "Today" },
                  { id: "week", label: "Week", fullLabel: "This Week" },
                  { id: "month", label: "Month", fullLabel: "This Month" },
                  { id: "year", label: "Year", fullLabel: "This Year" },
                ].map((period) => (
                  <button
                    key={period.id}
                    type="button"
                    onClick={() => {
                      setHistoryDateFilter(period.id);
                      setHistoryPage(1);
                    }}
                    className={`flex-1 sm:flex-none px-2 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer text-center whitespace-nowrap ${
                      historyDateFilter === period.id
                        ? "bg-sky-600 text-white shadow-2xs"
                        : "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]"
                    }`}
                  >
                    <span className="sm:hidden">{period.label}</span>
                    <span className="hidden sm:inline">{period.fullLabel || period.label}</span>
                  </button>
                ))}
              </div>
            }
          />

          {/* Empty State for Both Mobile and Desktop */}
          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--color-mute)] rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/40">
              <div className="flex flex-col items-center justify-center gap-2 py-4">
                <AnimatedClock size={32} className="text-[var(--color-mute)] opacity-50" />
                <p className="font-semibold text-[var(--color-ink)]">No daily machine logs match criteria.</p>
                <p className="text-[11px]">
                  {historySearch || historyDateFilter !== "all"
                    ? "Try adjusting your search query or date filter selection."
                    : "Switch to the 'Shift' tab above to submit your daily machine log."}
                </p>
                {logsList.length === 0 && (
                  <button
                    type="button"
                    onClick={() => handleTabSwitch("entry")}
                    className="mt-2 px-3.5 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold transition-all shadow-2xs hover:bg-sky-700 cursor-pointer flex items-center gap-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" /> Submit First Log Entry
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Mobile Native Card View (rendered on screens < 640px) */}
              <div className="block sm:hidden space-y-2.5">
                {mobileDisplayedLogs.map((log) => {
                  const isBkd = log.is_breakdown || log.machine_condition === "breakdown";
                  const isToday = isLogFromToday(log.log_date);
                  const canEdit = isLogEditable(log.log_date);

                  const bkdParsed = parseBreakdownString(log.breakdown_duration || log.remarks);
                  const bkdDurationStr = log.breakdown_duration || (bkdParsed?.fullBreakdownString || null);
                  const displayRemarks = (log.remarks || "").replace(/\[Breakdown Duration:\s*[^\]]+\]\s*/gi, "") || "—";
                  const normalHrs = log.normal_working_hours !== undefined && log.normal_working_hours !== null
                    ? Number(log.normal_working_hours)
                    : (() => {
                        const s = formatTo12Hour(log.start_time) || "06:00 AM";
                        const e = formatTo12Hour(log.end_time) || "02:00 PM";
                        const ot = log.overtime_hours || 0;
                        const d = log.log_date ? log.log_date.split("T")[0] : "2026-01-01";
                        const stats = computeShiftTiming({ logDate: d, startTime: s, endTime: e, manualOvertime: ot });
                        return stats.normalWorkingHours;
                      })();

                  const mSerial = log.machine?.serial_number || allMachines.find((m) => m.id === log.machine_id)?.serial_number || assignedMachine?.serial_number || "—";
                  const mModel = log.machine?.model || allMachines.find((m) => m.id === log.machine_id)?.model || assignedMachine?.model || model || "Standard";

                  const splitTs = splitExactTimestamp(log.created_at, true);
                  const bkdStartTime = log.breakdown_start_time || bkdParsed?.startTime || null;
                  const bkdEndTime = log.breakdown_end_time || bkdParsed?.endTime || null;
                  const bkdDurationOnly = bkdParsed?.durationFormatted || bkdParsed?.durationText || (bkdDurationStr ? bkdDurationStr.replace(/^Breakdown\s*\((.*)\)$/i, "$1").replace(/^Machine Breakdown\s*\((.*)\)$/i, "$1").replace(/^Breakdown\s*/i, "").replace(/\s*duration$/i, "").trim() : null);

                  return (
                    <div
                      key={log.id}
                      className="p-3 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-2.5 shadow-2xs hover:border-sky-500/30 transition-all"
                    >
                      {/* Mobile Card Header */}
                      <div className="flex items-start justify-between border-b border-[var(--color-hairline)] pb-2.5 gap-2">
                        <div className="flex flex-col gap-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-[var(--color-ink)]">
                              {formatDate(log.log_date)}
                            </span>
                            <span className="font-mono text-[10px] font-bold text-sky-600 dark:text-sky-400 bg-sky-500/10 px-1.5 py-0.5 rounded border border-sky-500/20">
                              S/N: {mSerial}
                            </span>
                            <span className="text-[10px] font-semibold text-[var(--color-mute)]">
                              {mModel}
                            </span>
                          </div>
                          {/* Exact Log Entry Timestamp (Time on top, Date below, NO clock icon) */}
                          <div className="text-[10px] font-mono text-[var(--color-mute)]">
                            {splitTs ? (
                              <div className="flex items-baseline gap-1.5">
                                <span className="font-bold text-sky-600 dark:text-sky-400">{splitTs.time}</span>
                                <span className="text-[var(--color-mute)] text-[9.5px]">({splitTs.date})</span>
                              </div>
                            ) : (
                              <span>{formatDate(log.log_date)}</span>
                            )}
                          </div>
                        </div>
                        {isBkd ? (
                          <div className="text-[10px] font-extrabold text-rose-600 dark:text-rose-400 flex flex-col items-end shrink-0">
                            {bkdStartTime && bkdEndTime ? (
                              <>
                                <span className="font-mono">{formatCompactTiming(bkdStartTime, bkdEndTime)}</span>
                                <span className="font-mono text-[9px] opacity-90">({bkdDurationOnly || "Breakdown"})</span>
                              </>
                            ) : (
                              <span>🔴 {bkdDurationStr || "Breakdown"}</span>
                            )}
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] border border-[var(--color-hairline)] inline-flex items-center gap-1 font-mono shrink-0">
                            0
                          </span>
                        )}
                      </div>

                      {/* Mobile Card Content */}
                      <div className="space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-extrabold text-[var(--color-ink)] font-mono">
                            Serial: {mSerial}
                          </span>
                          <span className="text-[11px] text-[var(--color-mute)] font-medium">
                            {mModel}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] pt-1">
                          <span className="text-[var(--color-mute)] font-medium">Hour Meter Reading:</span>
                          <div className="text-right">
                            <span className="font-mono font-bold text-[var(--color-ink)] block">
                              {log.start_meter ?? 0} → {log.end_meter ?? 0}
                            </span>
                            <span className="text-[10px] font-semibold text-sky-600 dark:text-sky-400 font-mono block">
                              (+{log.running_hours ?? Math.max(0, (log.end_meter ?? 0) - (log.start_meter ?? 0))} hrs)
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[var(--color-mute)] font-medium">Shift Timings:</span>
                          <span className="font-mono font-bold text-[var(--color-ink)]">
                            {formatCompactTiming(log.start_time, log.end_time)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[var(--color-mute)] font-medium">Working Time:</span>
                          <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                            {normalHrs} hrs working
                          </span>
                        </div>

                        {log.overtime_hours ? (
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-[var(--color-mute)] font-medium">Overtime:</span>
                            <span className="font-bold text-amber-600 dark:text-amber-400 font-mono">
                              {log.overtime_hours} hrs OT
                            </span>
                          </div>
                        ) : null}

                        {/* Exact Log Entry Timestamp Row (NO Clock icon, Time on top, Date below, NO relative time) */}
                        <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[var(--color-hairline)]/60">
                          <span className="text-[var(--color-mute)] font-medium">
                            Exact Entry Timestamp:
                          </span>
                          <div className="text-right font-mono">
                            {splitTs ? (
                              <>
                                <span className="font-bold text-sky-600 dark:text-sky-400 text-[10.5px] block">
                                  {splitTs.time}
                                </span>
                                <span className="text-[9.5px] text-[var(--color-mute)] block">
                                  {splitTs.date}
                                </span>
                              </>
                            ) : (
                              <span className="text-[10px] text-[var(--color-mute)]">—</span>
                            )}
                          </div>
                        </div>

                        {displayRemarks !== "—" && (
                          <div className="pt-1 text-[11px] text-[var(--color-mute)] line-clamp-2 italic bg-[var(--color-canvas-elevated)] p-2 rounded-lg border border-[var(--color-hairline)]">
                            &quot;{displayRemarks}&quot;
                          </div>
                        )}
                      </div>

                      {/* Mobile Card Footer Action */}
                      <div className="pt-2 border-t border-[var(--color-hairline)] flex items-center justify-end">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => handleOpenEditLog(log)}
                            className="w-full py-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                          >
                            <Edit className="h-3.5 w-3.5" /> Edit Log Entry
                          </button>
                        ) : (
                          <span className="text-[10px] text-[var(--color-mute)] font-bold flex items-center gap-1" title="Log entry locked (older than 7 days)">
                            <Lock className="h-3 w-3" /> Log Entry Locked (&gt;7d)
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Mobile Infinite Scroll Sentinel */}
                <div ref={mobileHistorySentinelRef} className="h-1 w-full pointer-events-none" aria-hidden="true" />

                {/* Skeletons while loading more logs chunk-by-chunk on mobile */}
                {isLoadingMoreMobileHistory && (
                  <div className="space-y-2.5 animate-pulse" aria-label="Loading more logs...">
                    {Array.from({ length: 2 }).map((_, i) => (
                      <div
                        key={`skel-mobile-hist-${i}`}
                        className="p-3 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-2.5 shadow-2xs"
                      >
                        <div className="flex items-start justify-between border-b border-[var(--color-hairline)] pb-2.5 gap-2">
                          <div className="h-4 w-24 rounded bg-[var(--color-hairline)]" />
                          <div className="h-4 w-20 rounded bg-[var(--color-hairline)]" />
                        </div>
                        <div className="space-y-2">
                          <div className="h-3.5 w-3/4 rounded bg-[var(--color-hairline)]/70" />
                          <div className="h-3.5 w-1/2 rounded bg-[var(--color-hairline)]/70" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* End-of-List Indicator on Mobile */}
                {!mobileHasMoreHistory && filteredLogs.length > 0 && (
                  <div className="py-6 flex items-center justify-center gap-3 text-xs text-[var(--color-mute)] select-none">
                    <div className="h-[1px] flex-1 bg-[var(--color-hairline)]" />
                    <span className="font-medium text-[var(--color-mute)]">All daily machine logs have been displayed</span>
                    <div className="h-[1px] flex-1 bg-[var(--color-hairline)]" />
                  </div>
                )}
              </div>

              {/* Desktop Data Table Area (rendered on screens >= 640px) */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--color-hairline)] text-[var(--color-mute)] font-mono text-[10px] font-extrabold tracking-wider uppercase bg-[var(--color-canvas)]/40">
                      <th className="p-3.5 text-center rounded-l-lg whitespace-nowrap">Shift Date</th>
                      <th className="p-3.5 text-center whitespace-nowrap font-mono">Entry Timestamp</th>
                      <th className="p-3.5 text-center whitespace-nowrap font-mono">Serial</th>
                      <th className="p-3.5 text-center whitespace-nowrap font-mono">Model</th>
                      <th className="p-3.5 text-center whitespace-nowrap font-mono">Hour Meter (hrs)</th>
                      <th className="p-3.5 text-center whitespace-nowrap font-mono">Timings / Working Time</th>
                      <th className="p-3.5 text-center whitespace-nowrap font-mono">Overtime</th>
                      <th className="p-3.5 text-center whitespace-nowrap font-mono">Breakdown</th>
                      <th className="p-3.5 text-center">Remarks</th>
                      <th className="p-3.5 text-center rounded-r-lg">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-hairline)]">
                    {paginatedLogs.map((log) => {
                      const isBkd = log.is_breakdown || log.machine_condition === "breakdown";
                      const isToday = isLogFromToday(log.log_date);
                      const canEdit = isLogEditable(log.log_date);

                      const bkdParsed = parseBreakdownString(log.breakdown_duration || log.remarks);
                      const bkdDurationStr = log.breakdown_duration || (bkdParsed?.fullBreakdownString || null);
                      const displayRemarks = (log.remarks || "").replace(/\[Breakdown Duration:\s*[^\]]+\]\s*/gi, "") || "—";
                      const normalHrs = log.normal_working_hours !== undefined && log.normal_working_hours !== null
                        ? Number(log.normal_working_hours)
                        : (() => {
                            const s = formatTo12Hour(log.start_time) || "06:00 AM";
                            const e = formatTo12Hour(log.end_time) || "02:00 PM";
                            const ot = log.overtime_hours || 0;
                            const d = log.log_date ? log.log_date.split("T")[0] : "2026-01-01";
                            const stats = computeShiftTiming({ logDate: d, startTime: s, endTime: e, manualOvertime: ot });
                            return stats.normalWorkingHours;
                          })();

                      const mSerial = log.machine?.serial_number || allMachines.find((m) => m.id === log.machine_id)?.serial_number || assignedMachine?.serial_number || "—";
                      const mModel = log.machine?.model || allMachines.find((m) => m.id === log.machine_id)?.model || assignedMachine?.model || model || "Standard";

                      const splitTs = splitExactTimestamp(log.created_at, true);
                      const bkdStartTime = log.breakdown_start_time || bkdParsed?.startTime || null;
                      const bkdEndTime = log.breakdown_end_time || bkdParsed?.endTime || null;
                      const bkdDurationOnly = bkdParsed?.durationFormatted || bkdParsed?.durationText || (bkdDurationStr ? bkdDurationStr.replace(/^Breakdown\s*\((.*)\)$/i, "$1").replace(/^Machine Breakdown\s*\((.*)\)$/i, "$1").replace(/^Breakdown\s*/i, "").replace(/\s*duration$/i, "").trim() : null);

                      return (
                        <tr key={log.id} className="hover:bg-[var(--color-hairline-soft-surface)] transition-colors">
                          <td className="p-3.5 font-semibold text-[var(--color-ink)] whitespace-nowrap font-mono text-[11px] text-center">
                            {formatDate(log.log_date)}
                          </td>
                          <td className="p-3.5 whitespace-nowrap font-mono text-center">
                            {splitTs ? (
                              <div className="flex flex-col items-center">
                                <span className="font-bold text-[var(--color-ink)] text-[11px]">{splitTs.time}</span>
                                <span className="text-[10px] text-[var(--color-mute)] font-medium">{splitTs.date}</span>
                              </div>
                            ) : log.created_at ? (
                              <div className="flex flex-col items-center">
                                <span className="font-bold text-[var(--color-ink)] text-[11px]">{formatExactTimestamp(log.created_at, true)}</span>
                              </div>
                            ) : (
                              <span className="text-[var(--color-mute)] italic text-[10px]">—</span>
                            )}
                          </td>
                          <td className="p-3.5 font-mono font-bold text-sky-600 dark:text-sky-400 whitespace-nowrap text-[11px] text-center">
                            {mSerial}
                          </td>
                          <td className="p-3.5 text-[var(--color-ink)] font-medium whitespace-nowrap text-xs text-center">
                            {mModel}
                          </td>
                          <td className="p-3.5 font-mono whitespace-nowrap text-center">
                            <div className="font-bold text-[var(--color-ink)] text-[11px]">
                              {log.start_meter ?? 0} → {log.end_meter ?? 0}
                            </div>
                            <div className="text-[10px] text-sky-600 dark:text-sky-400 font-semibold mt-0.5">
                              (+{log.running_hours ?? Math.max(0, (log.end_meter ?? 0) - (log.start_meter ?? 0))}h)
                            </div>
                          </td>
                          <td className="p-3.5 whitespace-nowrap text-center">
                            <div className="font-medium text-[var(--color-ink)] font-mono text-[11px]">
                              {formatCompactTiming(log.start_time, log.end_time)}
                            </div>
                            <div className="text-[10px] font-bold text-sky-600 dark:text-sky-400 font-mono flex items-center justify-center gap-1 mt-0.5">
                              <span>{normalHrs} hrs working</span>
                            </div>
                          </td>
                          <td className="p-3.5 font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap font-mono text-xs text-center">
                            {log.overtime_hours ? `${log.overtime_hours} hrs` : "0 hrs"}
                          </td>
                          <td className="p-3.5 whitespace-nowrap text-center">
                            {isBkd ? (
                              <div className="inline-flex flex-col items-center text-rose-600 dark:text-rose-400">
                                {bkdStartTime && bkdEndTime ? (
                                  <>
                                    <span className="font-mono text-[11px] font-bold leading-tight">
                                      {formatCompactTiming(bkdStartTime, bkdEndTime)}
                                    </span>
                                    <span className="font-mono text-[10px] font-semibold opacity-90 text-center">
                                      ({bkdDurationOnly || "Breakdown"})
                                    </span>
                                  </>
                                ) : (
                                  <span className="font-mono text-[10.5px] font-bold">
                                    🔴 {bkdDurationStr || "Breakdown"}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[var(--color-canvas)] text-[var(--color-ink)] border border-[var(--color-hairline)] inline-flex items-center justify-center gap-1 font-mono">
                                0
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 max-w-xs truncate text-[var(--color-mute)] text-center" title={displayRemarks}>
                            {displayRemarks}
                          </td>
                          <td className="p-3.5 text-center whitespace-nowrap">
                            {canEdit ? (
                              <button
                                type="button"
                                onClick={() => handleOpenEditLog(log)}
                                className="px-2.5 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 text-xs font-bold transition-all inline-flex items-center gap-1 cursor-pointer mx-auto shadow-2xs"
                                title={isToday ? "Edit today's saved log entry" : "Edit log entry (within 7-day window)"}
                              >
                                <Edit className="h-3 w-3" /> Edit
                              </button>
                            ) : (
                              <span className="text-[10px] text-[var(--color-mute)] font-bold inline-flex items-center justify-center gap-1" title="Log entry locked (older than 7 days)">
                                <Lock className="h-3 w-3" /> Locked
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls (Desktop / Tablet only) */}
              {filteredLogs.length > 0 && (
                <div className="pt-3 border-t border-[var(--color-hairline)] hidden sm:block">
                  <Pagination
                    page={historyPage}
                    pageSize={historyPageSize}
                    total={filteredLogs.length}
                    onPageChange={setHistoryPage}
                    pageSizeOptions={[10, 20, 50]}
                    onPageSizeChange={(newSize) => {
                      setHistoryPageSize(newSize);
                      setHistoryPage(1);
                    }}
                  />
                </div>
              )}
            </>
          )}
          </MotionTabPanel>
        )}
      </MotionTabGroup>

      {/* ============================================ */}
      {/* 5. EDIT LOG MODAL FOR CORRECTIONS            */}
      {/* ============================================ */}
      {editingLog && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-2xl max-w-lg sm:max-w-xl w-full shadow-2xl flex flex-col max-h-[calc(100dvh-2rem)] sm:max-h-[85vh] overflow-hidden">
            {/* Header - Icon removed per feedback */}
            <div className="flex items-center justify-between border-b border-[var(--color-hairline)] px-5 sm:px-6 py-3.5 shrink-0 bg-[var(--color-canvas-elevated)]">
              <h3 className="text-sm sm:text-base font-bold text-[var(--color-ink)]">
                Edit Daily Machine Log Entry
              </h3>
              <button
                type="button"
                onClick={() => setEditingLog(null)}
                className="rounded-lg p-1.5 text-[var(--color-mute)] hover:bg-[var(--color-hairline-soft-surface)] hover:text-[var(--color-ink)] transition-colors cursor-pointer"
                title="Close (Esc)"
              >
                <AnimatedX size={16} />
                <span className="sr-only">Close</span>
              </button>
            </div>

            {/* Scrollable Form Body - Isolated inside modal boundaries */}
            <form
              id="edit-log-correction-form"
              onSubmit={handleResubmitLogCorrection}
              className="flex-1 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4 text-xs min-h-0"
            >
              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[var(--color-ink)] mb-1">
                    Start Meter (hrs) <span className="text-rose-500 font-bold ml-0.5">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    required
                    value={editStartMeter}
                    onChange={(e) => setEditStartMeter(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-mono font-bold text-[var(--color-ink)]"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[var(--color-ink)] mb-1">
                    End Meter (hrs) <span className="text-rose-500 font-bold ml-0.5">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    required
                    value={editEndMeter}
                    onChange={(e) => setEditEndMeter(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-mono font-bold text-[var(--color-ink)]"
                  />
                </div>
              </div>

              {/* Edit Shift Timing */}
              <div className="space-y-3 p-3 sm:p-3.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/40">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[var(--color-mute)] uppercase tracking-wider block">
                    Shift Timing
                  </span>
                  {editOperatingStats.durationMinutes > 0 ? (
                    editOperatingStats.isOvernight ? (
                      <span className="text-[10px] sm:text-[11px] font-bold text-indigo-600 dark:text-indigo-400 font-mono inline-flex items-center gap-1">
                        🌙 Overnight · {editOperatingStats.durationFormatted}
                      </span>
                    ) : (
                      <span className="text-[10px] sm:text-[11px] font-bold text-sky-600 dark:text-sky-400 font-mono inline-flex items-center gap-1">
                        {editOperatingStats.durationFormatted}
                      </span>
                    )
                  ) : null}
                </div>

                <CustomDatePicker
                  label="Log Date"
                  required
                  value={editLogDate}
                  onChange={(val) => setEditLogDate(val)}
                  maxDaysOld={7}
                />

                <div className="grid grid-cols-2 gap-2 sm:gap-3.5 items-start">
                  <div className="min-w-0">
                    <CustomTimePicker
                      label="Start Time"
                      required
                      value={editStartTime}
                      onChange={(val) => setEditStartTime(val)}
                      iconColor="text-emerald-500"
                    />
                  </div>

                  <div className="min-w-0">
                    <CustomTimePicker
                      label="End Time"
                      required
                      value={editEndTime}
                      onChange={(val) => setEditEndTime(val)}
                      iconColor="text-rose-500"
                      isInvalid={editOperatingStats.isFutureEnd}
                    />
                  </div>
                </div>

                {editShiftOverlapWarning ? (
                  <div className="px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg sm:rounded-xl bg-rose-500/[0.08] dark:bg-rose-950/25 border border-rose-500/25 dark:border-rose-500/30 text-[11px] sm:text-xs text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-2 animate-in fade-in duration-150">
                    <AnimatedAlertTriangle size={14} className="shrink-0 text-rose-500" />
                    <span>{editShiftOverlapWarning}</span>
                  </div>
                ) : !editOperatingStats.isValid ? (
                  <div className="px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-lg sm:rounded-xl bg-rose-500/[0.08] dark:bg-rose-950/25 border border-rose-500/25 dark:border-rose-500/30 text-[11px] sm:text-xs text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-2 animate-in fade-in duration-150">
                    <AnimatedAlertTriangle size={14} className="shrink-0 text-rose-500" />
                    <span>{editOperatingStats.errorMessage || "Cannot log before shift end."}</span>
                  </div>
                ) : null}
              </div>

              <div>
                <label className="block font-bold text-[var(--color-ink)] mb-1">Overtime (Hours)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="16"
                  value={editOvertime}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    if (!isNaN(val) && val > 16) {
                      setEditOvertime("16");
                    } else {
                      setEditOvertime(e.target.value);
                    }
                  }}
                  title="Hours worked beyond normal 8h shift (0.0 for standard shift)"
                  placeholder="0.0"
                  className="w-24 xs:w-28 sm:w-32 max-w-[130px] px-3 py-2 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-mono font-bold text-center text-[var(--color-ink)] focus:ring-2 focus:ring-sky-500/20 focus:border-sky-500 min-h-[38px] sm:min-h-[42px] h-9.5 sm:h-[42px]"
                />
              </div>

              <div>
                <label className="block font-bold text-[var(--color-ink)] mb-1">Breakdown Status</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditBreakdown(false);
                      setEditRemarks("");
                    }}
                    className={`py-2 px-3 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                      !editBreakdown
                        ? "border-emerald-500 bg-emerald-500/10 text-emerald-600"
                        : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-mute)]"
                    }`}
                  >
                    No Breakdown
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditBreakdown(true)}
                    className={`py-2 px-3 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                      editBreakdown
                        ? "border-rose-500 bg-rose-500/10 text-rose-600"
                        : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-mute)]"
                    }`}
                  >
                    Breakdown
                  </button>
                </div>
              </div>

              {editBreakdown && (
                <div className="pt-2.5 sm:pt-3 border-t border-rose-500/25 space-y-2 sm:space-y-2.5">
                  {/* Top Left Total Breakdown Duration Badge */}
                  <div className="flex items-center justify-start">
                    <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-mono font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 px-2.5 py-1 rounded-lg border border-rose-500/25 shadow-2xs">
                      <Clock size={12} className="shrink-0 text-rose-500" />
                      <span>
                        Total: {editBreakdownStats?.isValid ? (editBreakdownStats.hours > 0 ? `${editBreakdownStats.durationFormatted} (${editBreakdownStats.totalMinutes} min)` : editBreakdownStats.durationFormatted) : "0 min"}
                      </span>
                    </div>
                  </div>

                  {/* Breakdown Timing Grid (Matching Shift Timing 4-Column Layout) */}
                  <div className="grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-3.5 items-start">
                    <div className="col-span-1 min-w-0">
                      <CustomTimePicker
                        label="Start Time"
                        required
                        value={editBreakdownStartTime}
                        onChange={setEditBreakdownStartTime}
                        iconColor="text-amber-500"
                      />
                    </div>
                    <div className="col-span-1 min-w-0">
                      <CustomTimePicker
                        label="End Time"
                        required
                        value={editBreakdownEndTime}
                        onChange={setEditBreakdownEndTime}
                        iconColor="text-rose-500"
                      />
                    </div>
                  </div>

                  {/* Only show error in this place if any occurs */}
                  {editBreakdownStats && !editBreakdownStats.isValid && (
                    <div className="p-2 rounded-lg border bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400 text-xs font-bold flex items-center gap-2">
                      <AnimatedAlertTriangle size={14} className="shrink-0 text-amber-500" />
                      <span>{editBreakdownStats.errorMessage || "Please verify breakdown start and end times."}</span>
                    </div>
                  )}
                </div>
              )}

              {editBreakdown && (
                <div>
                  <label className="block font-bold text-[var(--color-ink)] mb-1">Remarks (Optional)</label>
                  <textarea
                    rows={2}
                    value={editRemarks}
                    onChange={(e) => setEditRemarks(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs font-medium text-[var(--color-ink)]"
                  />
                </div>
              )}
            </form>

            {/* Sticky Action Footer */}
            <div className="flex items-center gap-2 px-5 sm:px-6 py-3.5 border-t border-[var(--color-hairline)] shrink-0 bg-[var(--color-canvas-elevated)]">
              <Button
                type="button"
                variant="danger"
                size="md"
                onClick={handleDeleteEditingLog}
                loading={deletingLogId === editingLog.id}
                disabled={updatingLog || deletingLogId !== null}
                className="shrink-0"
              >
                Delete Log
              </Button>
              <div className="flex-1" />
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setEditingLog(null)}
                disabled={updatingLog || deletingLogId !== null}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="edit-log-correction-form"
                variant="primary"
                size="md"
                loading={updatingLog}
                disabled={deletingLogId !== null}
              >
                Resubmit Entry
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Printable PDF Report Modal (Loaded on demand strictly when Print is clicked) */}
      {showPrintModal && (
        <PrintableOperatorLogsModal
          open={showPrintModal}
          onClose={() => setShowPrintModal(false)}
          logs={logsList}
          user={user}
          assignedMachine={assignedMachine}
        />
      )}
    </div>
  );
}

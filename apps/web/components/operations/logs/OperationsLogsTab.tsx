"use client";

import React, { useState, useMemo, useTransition, useEffect, useRef, useCallback } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import {
  getOperationsClientLogsAction,
  getOperationsMachineLogsAction,
  getOperationsOperatorLogsAction,
} from "@/app/actions/operators";
import { getClientSitesAction } from "@/app/actions/client-sites";
import type { ClientSite } from "@/lib/data/clients";
import dynamic from "next/dynamic";
import {
  ErrorState,
  FilterToolbar,
  MachineSelect,
  ClientSelect,
  UserSelect,
  SearchableSelect,
  CustomDatePicker,
  SegmentedToggle,
  MotionDirectionalContent,
  useToast,
  usePullToRefresh,
} from "@/components/ui";
import type { MorphOriginSource } from "@/components/ui/MorphSurface";
import { AlertCircle } from "lucide-react";
import { useHybridSearch } from "@/lib/hooks/useHybridSearch";
import type {
  Machine,
  User,
  MachineHourLog,
  CRMClient,
} from "@/lib/types/database";
import { MONTH_NAMES } from "@/lib/pdf/pdf-config";
import {
  classifyError,
  formatOperationsMonthLabel,
  getISTDateString,
  getOperationsCurrentYear,
  formatDate,
  type NormalizedOperationsFilter,
  normalizeOperationsFilter,
  serializeNormalizedOperationsFilter,
  OPERATIONS_CACHE_TTLS,
  formatSiteDropdownLabel,
} from "@reachinternational/utils";
import { formatClientFullAddress, getCurrentMonthValue } from "../operations-helpers";
import { OperationsLogsTable, calculateShiftWorkingHours } from "./OperationsLogsTable";
import { OperationsLogsMobileList } from "./OperationsLogsMobileList";
import { OperationsSubViewCardSkeleton } from "../skeletons/OperationsSkeletons";
import { OperationsMachineView } from "./OperationsMachineView";

// Code-split sub-view cards: only loaded when the respective view mode is active
const OperationsClientView = dynamic(
  () => import("./OperationsClientView").then((mod) => mod.OperationsClientView),
  { loading: () => <OperationsSubViewCardSkeleton />, ssr: false }
);

const OperationsOperatorView = dynamic(
  () => import("./OperationsOperatorView").then((mod) => mod.OperationsOperatorView),
  { loading: () => <OperationsSubViewCardSkeleton />, ssr: false }
);

// Dynamic on-demand modals: only loaded when clicked
const PrintableSupervisorLogsModal = dynamic(
  () =>
    import("../PrintableSupervisorLogsModal").then(
      (mod) => mod.PrintableSupervisorLogsModal
    ),
  { ssr: false }
);

const ConflictResolutionModal = dynamic(
  () =>
    import("../modals/ConflictResolutionModal").then(
      (mod) => mod.ConflictResolutionModal
    ),
  { ssr: false }
);

const MachineHistoryQuickModal = dynamic(
  () =>
    import("../../machines/MachineHistoryQuickModal").then(
      (mod) => mod.MachineHistoryQuickModal
    ),
  { ssr: false }
);

function extractRunningLogSearchFields(log: MachineHourLog) {
  return [
    (log as any).machine_code,
    log.machine?.machine_code,
    log.machine?.machine_name,
    log.machine?.model,
    log.machine?.serial_number,
    log.operator?.full_name,
    log.operator?.phone,
    log.client?.company_name,
    log.client?.client_id,
    log.client?.code,
    log.location,
    log.shift,
    log.shift_code,
    log.remarks,
    log.breakdown_duration,
    log.log_date,
  ];
}

const getRunningLogId = (log: MachineHourLog) => log.id;
const FILTER_DROPDOWN_TRIGGER_CLASS =
  "h-[52px] min-h-[52px] sm:h-[52px] sm:min-h-[52px] px-3 sm:px-3.5 py-1.5 text-xs sm:text-[13px] border-neutral-300 dark:border-neutral-700 [html:not(.dark)_&]:border-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600";

export interface OperationsLogsTabProps {
  machines: Machine[];
  dbClients?: CRMClient[];
  operators: User[];
  assignments: any[];
  hourLogs: MachineHourLog[];
  userRole?: string;
  user?: User;
  totalLogsCount?: number;
  currentPage?: number;
  logsPageSize?: number;
  logsSummary?: {
    totalRunHours: number;
    totalOtHours: number;
    totalBreakdowns: number;
    loggedDaysCount: number;
  };
  initialViewMode?: "machine" | "client" | "operator";
  initialMachineId?: string;
  initialClientId?: string;
  mostRecentClientId?: string;
  initialOperatorId?: string;
  initialMonth?: string;
  initialCustomStart?: string;
  initialCustomEnd?: string;
  initialSearch?: string;
  initialSite?: string;
  initialSort?: "date-desc" | "date-asc" | "hours-desc" | "hours-asc" | "meter-desc" | "meter-asc" | string;
  initialExpanded?: boolean;
}

export const OperationsLogsTab = React.memo(function OperationsLogsTab({
  machines,
  dbClients = [],
  operators,
  assignments,
  hourLogs,
  userRole,
  user,
  totalLogsCount,
  currentPage = 1,
  logsPageSize = 1000,
  logsSummary,
  initialViewMode,
  initialMachineId,
  initialClientId,
  mostRecentClientId,
  initialOperatorId,
  initialMonth,
  initialCustomStart,
  initialCustomEnd,
  initialSearch,
  initialSite,
  initialSort,
  initialExpanded = false,
}: OperationsLogsTabProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname() || "/running-logs";
  const [isPending, startTransition] = useTransition();

  // Supervisor Running Hours Log Filtering & View Mode State
  const [logsViewMode, setLogsViewMode] = useState<"machine" | "client" | "operator">(
    initialViewMode || "machine"
  );
  const [logsSelectedMachineId, setLogsSelectedMachineId] = useState<string>(
    initialMachineId || ""
  );
  const [logsSelectedClientId, setLogsSelectedClientId] = useState<string>(
    initialClientId || ""
  );
  const [logsSelectedSite, setLogsSelectedSite] = useState<string>(initialSite || "");
  const [logsSelectedClientMachineId, setLogsSelectedClientMachineId] = useState<string>(
    initialMachineId && initialMachineId !== "all" ? initialMachineId : "all"
  );
  const [logsSelectedOperatorId, setLogsSelectedOperatorId] = useState<string>(
    initialOperatorId || ""
  );
  const [logsSelectedMonth, setLogsSelectedMonth] = useState<string>(
    initialMonth ? initialMonth : getCurrentMonthValue()
  );
  const [logsCustomStartDate, setLogsCustomStartDate] = useState<string>(() => {
    if (initialCustomStart) return initialCustomStart;
    try {
      const today = getISTDateString();
      return today.slice(0, 7) + "-01";
    } catch (e) {
      return "";
    }
  });
  const [logsCustomEndDate, setLogsCustomEndDate] = useState<string>(() => {
    if (initialCustomEnd) return initialCustomEnd;
    try {
      return getISTDateString();
    } catch (e) {
      return "";
    }
  });
  const [committedSearch, setCommittedSearch] = useState<string>(initialSearch || "");
  const prevInitialSearchRef = useRef(initialSearch);

  useEffect(() => {
    if (prevInitialSearchRef.current !== initialSearch) {
      prevInitialSearchRef.current = initialSearch;
      if (initialSearch !== undefined) {
        setCommittedSearch(initialSearch);
      }
    }
  }, [initialSearch]);

  // Modals & export on demand
  const { toast } = useToast();
  const [printModalMounted, setPrintModalMounted] = useState(false);
  const [showSupervisorPrintModal, setShowSupervisorPrintModal] = useState(false);
  const [printOrigin, setPrintOrigin] = useState<MorphOriginSource | null>(null);

  // Listen for global mobile header and desktop header export/print trigger
  useEffect(() => {
    const handleExportPrint = (e: Event) => {
      e.preventDefault();
      const origin =
        (e as CustomEvent<{ origin?: MorphOriginSource | null }>).detail
          ?.origin ?? null;
      setPrintOrigin(origin);
      setPrintModalMounted(true);
      setShowSupervisorPrintModal(true);
    };
    window.addEventListener("reach:export-print", handleExportPrint);
    window.addEventListener("reach:quick-print", handleExportPrint);
    return () => {
      window.removeEventListener("reach:export-print", handleExportPrint);
      window.removeEventListener("reach:quick-print", handleExportPrint);
    };
  }, []);
  const [showConflictModal, setShowConflictModal] = useState(false);
  const [selectedConflictLog, setSelectedConflictLog] = useState<MachineHourLog | null>(null);
  const [showMachineHistoryModal, setShowMachineHistoryModal] = useState(false);

  // Mobile Lazy Loading Scroll Stream State
  const [mobileLogsList, setMobileLogsList] = useState<MachineHourLog[]>(hourLogs);
  const [mobilePage, setMobilePage] = useState<number>(currentPage || 1);
  const [mobileHasMore, setMobileHasMore] = useState<boolean>(
    (hourLogs?.length || 0) < (totalLogsCount || 0)
  );
  const [isLoadingMoreMobile, setIsLoadingMoreMobile] = useState<boolean>(false);
  const [loadMoreMobileError, setLoadMoreMobileError] = useState<string | null>(null);
  const isFetchingMobileRef = useRef<boolean>(false);
  const mobileSentinelRef = useRef<HTMLDivElement | null>(null);
  // Strip legacy tab parameter (e.g. ?tab=logs) to normalize URL to clean path
  useEffect(() => {
    if (searchParams?.has("tab")) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("tab");
      const newQuery = params.toString();
      window.history.replaceState(null, "", newQuery ? `${pathname}?${newQuery}` : pathname);
    }
  }, [searchParams, pathname]);

  // Support browser Back/Forward navigation
  useEffect(() => {
    const handlePopState = () => {
      router.refresh();
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [router]);

  const handleOpenHistoryModal = useCallback(() => {
    setShowMachineHistoryModal(true);
  }, []);

  // Local active dataset state (allows instant 0ms cached switching between sub-tabs)
  const [activeLogs, setActiveLogs] = useState<MachineHourLog[]>(hourLogs);
  const [activeSummary, setActiveSummary] = useState(
    logsSummary || { totalRunHours: 0, totalOtHours: 0, totalBreakdowns: 0, loggedDaysCount: 0 }
  );
  const [activeTotalCount, setActiveTotalCount] = useState<number>(totalLogsCount || 0);
  const [activeCurrentPage, setActiveCurrentPage] = useState<number>(currentPage || 1);
  const [activeLogsPageSize, setActiveLogsPageSize] = useState<number>(logsPageSize || 1000);
  const [activeMachinesList, setActiveMachinesList] = useState<Machine[]>(machines);
  const [activeDbClients, setActiveDbClients] = useState<CRMClient[]>(dbClients);
  const [activeOperatorsList, setActiveOperatorsList] = useState<User[]>(operators || []);
  const [isClientDataLoading, setIsClientDataLoading] = useState<boolean>(false);
  const [logsLoadError, setLogsLoadError] = useState<string | null>(null);

  // Sub-tab memory session cache: preserves machine, client & operator datasets across toggles
  interface SubTabCacheData {
    hourLogs: MachineHourLog[];
    logsSummary: {
      totalRunHours: number;
      totalOtHours: number;
      totalBreakdowns: number;
      loggedDaysCount: number;
    };
    totalLogsCount: number;
    currentPage: number;
    logsPageSize: number;
    machines?: Machine[];
    dbClients?: CRMClient[];
    operators?: User[];
    selectedId: string;
    selectedSite?: string;
    selectedClientMachineId?: string;
    filterKey: string;
  }

  const subTabCacheRef = useRef<Record<"machine" | "client" | "operator", SubTabCacheData | null>>({
    machine: null,
    client: null,
    operator: null,
  });

  // Phase 9: Unified Normalized Query Cache (0ms instant hits, zero redundant database roundtrips)
  interface QueryCacheEntry {
    hourLogs: MachineHourLog[];
    logsSummary: {
      totalRunHours: number;
      totalOtHours: number;
      totalBreakdowns: number;
      loggedDaysCount: number;
    };
    totalLogsCount: number;
    currentPage: number;
    logsPageSize: number;
    machines?: Machine[];
    dbClients?: CRMClient[];
    operators?: User[];
    timestamp: number;
  }

  const queryCacheRef = useRef<Map<string, QueryCacheEntry>>(new Map());
  const subTabRequestSeqRef = useRef(0);

  // Synchronize state with URL props when route navigation updates
  useEffect(() => {
    if (initialViewMode) {
      setLogsViewMode(initialViewMode);
    }
  }, [initialViewMode]);

  useEffect(() => {
    setLogsSelectedClientId(initialClientId || "");
  }, [initialClientId]);

  useEffect(() => {
    if (initialMachineId) {
      setLogsSelectedMachineId(initialMachineId);
      if (initialViewMode === "client") {
        setLogsSelectedClientMachineId(initialMachineId);
      }
    } else {
      if (initialViewMode === "client") {
        setLogsSelectedClientMachineId("all");
      }
    }
  }, [initialMachineId, initialViewMode]);

  useEffect(() => {
    if (initialMonth !== undefined) {
      setLogsSelectedMonth(initialMonth || getCurrentMonthValue());
    }
  }, [initialMonth]);

  useEffect(() => {
    if (initialSite !== undefined) {
      setLogsSelectedSite(initialSite || "");
    }
  }, [initialSite]);

  useEffect(() => {
    if (initialOperatorId) {
      setLogsSelectedOperatorId(initialOperatorId);
    }
  }, [initialOperatorId]);

  useEffect(() => {
    if (initialCustomStart) {
      setLogsCustomStartDate(initialCustomStart);
    }
  }, [initialCustomStart]);

  useEffect(() => {
    if (initialCustomEnd) {
      setLogsCustomEndDate(initialCustomEnd);
    }
  }, [initialCustomEnd]);

  useEffect(() => {
    if (operators && operators.length > 0) {
      setActiveOperatorsList(operators);
    }
  }, [operators]);

  // Sync state when props arrive from initial SSR
  useEffect(() => {
    // Only synchronize initial SSR props if active view mode matches initialViewMode
    if (initialViewMode && initialViewMode !== logsViewMode) {
      return;
    }
    setActiveLogs(hourLogs);
    setLogsLoadError(null);
    setActiveSummary(logsSummary || { totalRunHours: 0, totalOtHours: 0, totalBreakdowns: 0, loggedDaysCount: 0 });
    setActiveTotalCount(totalLogsCount || 0);
    setActiveCurrentPage(currentPage || 1);
    setActiveLogsPageSize(logsPageSize || 1000);
    setActiveMachinesList(machines);
    setActiveDbClients(dbClients);
    if (operators && operators.length > 0) {
      setActiveOperatorsList(operators);
    }
    if (initialMachineId && initialMachineId !== "all") {
      setLogsSelectedClientMachineId(initialMachineId);
      setLogsSelectedMachineId(initialMachineId);
    }

    const mode = initialViewMode || logsViewMode || "machine";
    const resolvedInitialMonth = initialMonth || getCurrentMonthValue();
    const resolvedInitialFilterKey = [
      resolvedInitialMonth,
      resolvedInitialMonth === "custom" ? initialCustomStart || "" : "",
      resolvedInitialMonth === "custom" ? initialCustomEnd || "" : "",
      initialSearch || "",
      initialSort || "date-desc",
      logsPageSize || 1000,
    ].join("|");

    subTabCacheRef.current[mode] = {
      hourLogs,
      logsSummary: logsSummary || { totalRunHours: 0, totalOtHours: 0, totalBreakdowns: 0, loggedDaysCount: 0 },
      totalLogsCount: totalLogsCount || 0,
      currentPage: currentPage || 1,
      logsPageSize: logsPageSize || 1000,
      machines,
      dbClients,
      operators: operators || [],
      selectedId: mode === "machine" ? (initialMachineId || "") : mode === "client" ? (initialClientId || "") : (initialOperatorId || ""),
      selectedSite: mode === "client" ? (initialSite || "") : "",
      selectedClientMachineId: mode === "client" ? (initialMachineId || "all") : "all",
      filterKey: resolvedInitialFilterKey,
    };

    // Seed Phase 9 normalized query cache
    const initialNormalized = normalizeOperationsFilter({
      viewMode: mode,
      machineId: mode === "machine" ? (initialMachineId || machines[0]?.id) : undefined,
      clientId: mode === "client" ? (initialClientId || dbClients[0]?.id) : undefined,
      operatorId: mode === "operator" ? (initialOperatorId || operators[0]?.id) : undefined,
      month: initialMonth || "current",
      customStart: initialCustomStart,
      customEnd: initialCustomEnd,
      site: initialSite,
      search: initialSearch,
      sort: initialSort,
      page: currentPage || 1,
      pageSize: logsPageSize || 1000,
    });
    const initialKey = serializeNormalizedOperationsFilter(initialNormalized);
    queryCacheRef.current.set(initialKey, {
      hourLogs,
      logsSummary: logsSummary || { totalRunHours: 0, totalOtHours: 0, totalBreakdowns: 0, loggedDaysCount: 0 },
      totalLogsCount: totalLogsCount || 0,
      currentPage: currentPage || 1,
      logsPageSize: logsPageSize || 1000,
      machines,
      dbClients,
      operators: operators || [],
      timestamp: Date.now(),
    });
  }, [hourLogs, logsSummary, totalLogsCount, currentPage, logsPageSize, machines, dbClients, initialViewMode, initialMachineId, initialClientId, initialOperatorId, operators, initialMonth, initialCustomStart, initialCustomEnd, initialSite, initialSearch, initialSort]);

  const currentLogs = activeLogs;
  const currentMachines = activeMachinesList;
  const currentDbClients = activeDbClients;
  const currentSummary = activeSummary;
  const currentTotalLogsCount = activeTotalCount;
  const currentCurrentPage = activeCurrentPage;
  const currentLogsPageSize = activeLogsPageSize;

  // Collapsible section states
  const [isClientSummaryExpanded, setIsClientSummaryExpanded] = useState(initialExpanded);
  const [activeSort, setActiveSort] = useState<string>(initialSort || "date-desc");
  const [isClientLogsLoading, setIsClientLogsLoading] = useState(false);
  const [isMachineSummaryExpanded, setIsMachineSummaryExpanded] = useState(false);
  const [isOperatorSummaryExpanded, setIsOperatorSummaryExpanded] = useState(false);

  useEffect(() => {
    if (initialExpanded !== undefined) {
      setIsClientSummaryExpanded(initialExpanded);
    }
  }, [initialExpanded]);


  // Sub-tab switching handler with in-memory caching and on-demand client loading
  const handleSubTabClick = useCallback(async (targetMode: "machine" | "client" | "operator") => {
    if (targetMode === logsViewMode) return;

    const reqId = ++subTabRequestSeqRef.current;
    const effectivePageSize = activeLogsPageSize || 1000;
    const currentFilterKey = [
      logsSelectedMonth,
      logsSelectedMonth === "custom" ? logsCustomStartDate : "",
      logsSelectedMonth === "custom" ? logsCustomEndDate : "",
      committedSearch || "",
      activeSort || "date-desc",
      effectivePageSize,
    ].join("|");

    // 1. Stash current tab state into subTabCacheRef before leaving
    subTabCacheRef.current[logsViewMode] = {
      hourLogs: activeLogs,
      logsSummary: activeSummary,
      totalLogsCount: activeTotalCount,
      currentPage: activeCurrentPage,
      logsPageSize: effectivePageSize,
      machines: activeMachinesList,
      dbClients: activeDbClients,
      operators: activeOperatorsList,
      selectedId:
        logsViewMode === "machine"
          ? logsSelectedMachineId
          : logsViewMode === "client"
          ? logsSelectedClientId
          : logsSelectedOperatorId,
      selectedSite: logsViewMode === "client" ? logsSelectedSite : "",
      selectedClientMachineId: logsViewMode === "client" ? logsSelectedClientMachineId : "all",
      filterKey: currentFilterKey,
    };

    // Switch view mode urgently so the ink pill & directional transition glide immediately (0ms lag)
    setLogsViewMode(targetMode);

    // 2. Check if target tab data is already in cache for the SAME active month/search/sort filters
    const cached = subTabCacheRef.current[targetMode];
    if (cached && cached.filterKey === currentFilterKey) {
      // Instant restore from cache (0ms latency, zero refetches!)
      startTransition(() => {
        setActiveLogs(cached.hourLogs);
        setActiveSummary(cached.logsSummary);
        setActiveTotalCount(cached.totalLogsCount);
        setActiveCurrentPage(cached.currentPage);
        setActiveLogsPageSize(cached.logsPageSize);
        if (cached.machines) setActiveMachinesList(cached.machines);
        if (cached.dbClients) setActiveDbClients(cached.dbClients);
        if (cached.operators && cached.operators.length > 0) setActiveOperatorsList(cached.operators);
        if (cached.selectedId) {
          if (targetMode === "machine") setLogsSelectedMachineId(cached.selectedId);
          if (targetMode === "client") setLogsSelectedClientId(cached.selectedId);
          if (targetMode === "operator") setLogsSelectedOperatorId(cached.selectedId);
        }
        if (targetMode === "client") {
          setLogsSelectedSite(cached.selectedSite || "");
          setLogsSelectedClientMachineId(cached.selectedClientMachineId || "all");
        } else {
          setLogsSelectedSite("");
        }
      });

      // Silent URL sync without full-page server re-render
      const params = new URLSearchParams(window.location.search);
      params.delete("tab");
      params.set("view", targetMode);
      if (targetMode === "machine") {
        if (cached.selectedId) params.set("machine", cached.selectedId);
        params.delete("client");
        params.delete("operator");
        params.delete("site");
      } else if (targetMode === "client") {
        if (cached.selectedId) params.set("client", cached.selectedId);
        if (cached.selectedClientMachineId && cached.selectedClientMachineId !== "all") {
          params.set("machine", cached.selectedClientMachineId);
        } else {
          params.delete("machine");
        }
        if (cached.selectedSite) params.set("site", cached.selectedSite);
        else params.delete("site");
        params.delete("operator");
      } else if (targetMode === "operator") {
        if (cached.selectedId) params.set("operator", cached.selectedId);
        params.delete("machine");
        params.delete("client");
        params.delete("site");
      }
      window.history.replaceState(null, "", `${pathname}?${params.toString()}`);
      setIsClientDataLoading(false);
      setLogsLoadError(null);
      return;
    }

    setLogsLoadError(null);

    // 3. Not in cache (or global filters like Month/Search/Sort changed): fetch fresh data for target tab
    if (targetMode === "client") {
      setIsClientDataLoading(true);
      setLogsSelectedClientMachineId("all");
      setLogsSelectedSite("");

      const targetClient = logsSelectedClientId && logsSelectedClientId !== "all" ? logsSelectedClientId : undefined;

      const params = new URLSearchParams(window.location.search);
      params.delete("tab");
      params.set("view", "client");
      if (targetClient) params.set("client", targetClient);
      params.delete("machine");
      params.delete("operator");
      params.delete("site");
      window.history.replaceState(null, "", `${pathname}?${params.toString()}`);

      try {
        const res = await getOperationsClientLogsAction({
          clientId: targetClient,
          month: logsSelectedMonth,
          customStart: logsSelectedMonth === "custom" ? logsCustomStartDate : undefined,
          customEnd: logsSelectedMonth === "custom" ? logsCustomEndDate : undefined,
          site: undefined,
          machineId: undefined,
          search: committedSearch || undefined,
          sort: (activeSort as any) || "date-desc",
          page: 1,
          pageSize: effectivePageSize,
          fetchLogs: true,
        });

        if (subTabRequestSeqRef.current !== reqId) return;
        if (res.success && res.data) {
          const d = res.data;
          const targetId = d.activeClientId || (d.dbClients[0]?.id ?? "");
          setLogsSelectedClientId(targetId);
          setLogsSelectedClientMachineId("all");
          setLogsSelectedSite("");

          const newCache: SubTabCacheData = {
            hourLogs: d.hourLogs,
            logsSummary: d.logsSummary,
            totalLogsCount: d.totalLogsCount,
            currentPage: d.currentPage,
            logsPageSize: d.logsPageSize,
            dbClients: d.dbClients as any,
            machines: d.machines,
            selectedId: targetId,
            selectedSite: "",
            selectedClientMachineId: "all",
            filterKey: currentFilterKey,
          };
          subTabCacheRef.current["client"] = newCache;

          // Seed Phase 9 normalized query cache for instant 0ms restores
          const normalized = normalizeOperationsFilter({
            viewMode: "client",
            clientId: targetId,
            month: logsSelectedMonth,
            customStart: logsSelectedMonth === "custom" ? logsCustomStartDate : undefined,
            customEnd: logsSelectedMonth === "custom" ? logsCustomEndDate : undefined,
            site: undefined,
            machineId: undefined,
            search: committedSearch || undefined,
            sort: (activeSort as any) || "date-desc",
            page: 1,
            pageSize: effectivePageSize,
          });
          queryCacheRef.current.set(serializeNormalizedOperationsFilter(normalized), {
            hourLogs: d.hourLogs,
            logsSummary: d.logsSummary,
            totalLogsCount: d.totalLogsCount,
            currentPage: d.currentPage,
            logsPageSize: d.logsPageSize,
            dbClients: d.dbClients as any,
            machines: d.machines,
            timestamp: Date.now(),
          });

          setActiveLogs(d.hourLogs);
          setActiveSummary(d.logsSummary);
          setActiveTotalCount(d.totalLogsCount);
          setActiveCurrentPage(d.currentPage);
          setActiveLogsPageSize(d.logsPageSize);
          setActiveDbClients(d.dbClients as any);
          setActiveMachinesList(d.machines);

          const updatedParams = new URLSearchParams(window.location.search);
          updatedParams.delete("tab");
          updatedParams.set("view", "client");
          if (targetId) updatedParams.set("client", targetId);
          updatedParams.delete("machine");
          updatedParams.delete("operator");
          updatedParams.delete("site");
          window.history.replaceState(null, "", `${pathname}?${updatedParams.toString()}`);
          setLogsLoadError(null);
        } else {
          const msg = res.error || "Failed to load client running logs. Please try again.";
          setLogsLoadError(msg);
          toast("error", "Failed to load client logs", msg);
        }
      } catch (err) {
        if (subTabRequestSeqRef.current === reqId) {
          console.error("[OperationsLogsTab] Failed to fetch client logs:", err);
          const info = classifyError(err);
          setLogsLoadError(info.message);
          toast("error", info.title, info.message);
        }
      } finally {
        if (subTabRequestSeqRef.current === reqId) {
          setIsClientDataLoading(false);
        }
      }
      return;
    }

    if (targetMode === "machine") {
      setIsClientDataLoading(true);
      setLogsSelectedSite("");
      const targetMachine = logsSelectedMachineId && logsSelectedMachineId !== "all" ? logsSelectedMachineId : undefined;

      const params = new URLSearchParams(window.location.search);
      params.delete("tab");
      params.set("view", "machine");
      if (targetMachine) params.set("machine", targetMachine);
      params.delete("client");
      params.delete("operator");
      params.delete("site");
      window.history.replaceState(null, "", `${pathname}?${params.toString()}`);

      try {
        const res = await getOperationsMachineLogsAction({
          machineId: targetMachine,
          month: logsSelectedMonth,
          customStart: logsSelectedMonth === "custom" ? logsCustomStartDate : undefined,
          customEnd: logsSelectedMonth === "custom" ? logsCustomEndDate : undefined,
          site: undefined,
          search: committedSearch || undefined,
          sort: (activeSort as any) || "date-desc",
          page: 1,
          pageSize: effectivePageSize,
        });

        if (subTabRequestSeqRef.current !== reqId) return;
        if (res.success && res.data) {
          const d = res.data;
          const targetId = d.activeMachineId || (d.machines[0]?.id ?? "");
          setLogsSelectedMachineId(targetId);

          const newCache: SubTabCacheData = {
            hourLogs: d.hourLogs,
            logsSummary: d.logsSummary,
            totalLogsCount: d.totalLogsCount,
            currentPage: d.currentPage,
            logsPageSize: d.logsPageSize,
            machines: d.machines as any,
            selectedId: targetId,
            filterKey: currentFilterKey,
          };
          subTabCacheRef.current["machine"] = newCache;

          setActiveLogs(d.hourLogs);
          setActiveSummary(d.logsSummary);
          setActiveTotalCount(d.totalLogsCount);
          setActiveCurrentPage(d.currentPage);
          setActiveLogsPageSize(d.logsPageSize);
          setActiveMachinesList(d.machines as any);
          setLogsLoadError(null);
        } else {
          const msg = res.error || "Failed to load machine running logs. Please try again.";
          setLogsLoadError(msg);
          toast("error", "Failed to load machine logs", msg);
        }
      } catch (err) {
        if (subTabRequestSeqRef.current === reqId) {
          console.error("[OperationsLogsTab] Failed to fetch machine logs:", err);
          const info = classifyError(err);
          setLogsLoadError(info.message);
          toast("error", info.title, info.message);
        }
      } finally {
        if (subTabRequestSeqRef.current === reqId) {
          setIsClientDataLoading(false);
        }
      }
      return;
    }

    if (targetMode === "operator") {
      setIsClientDataLoading(true);
      setLogsSelectedSite("");
      const targetOperator =
        logsSelectedOperatorId && logsSelectedOperatorId !== "all"
          ? logsSelectedOperatorId
          : (activeOperatorsList[0]?.id ?? operators[0]?.id ?? undefined);

      const params = new URLSearchParams(window.location.search);
      params.delete("tab");
      params.set("view", "operator");
      if (targetOperator) params.set("operator", targetOperator);
      params.delete("machine");
      params.delete("client");
      params.delete("site");
      window.history.replaceState(null, "", `${pathname}?${params.toString()}`);

      try {
        const res = await getOperationsOperatorLogsAction({
          operatorId: targetOperator,
          month: logsSelectedMonth,
          customStart: logsSelectedMonth === "custom" ? logsCustomStartDate : undefined,
          customEnd: logsSelectedMonth === "custom" ? logsCustomEndDate : undefined,
          search: committedSearch || undefined,
          sort: (activeSort as any) || "date-desc",
          page: 1,
          pageSize: effectivePageSize,
        });

        if (subTabRequestSeqRef.current !== reqId) return;
        if (res.success && res.data) {
          const d = res.data;
          const targetId = d.activeOperatorId || targetOperator || (d.operators?.[0]?.id ?? activeOperatorsList[0]?.id ?? operators[0]?.id ?? "");
          setLogsSelectedOperatorId(targetId);
          if (d.operators && d.operators.length > 0) {
            setActiveOperatorsList(d.operators as any);
          }

          const newCache: SubTabCacheData = {
            hourLogs: d.hourLogs,
            logsSummary: d.logsSummary,
            totalLogsCount: d.totalLogsCount,
            currentPage: d.currentPage,
            logsPageSize: d.logsPageSize,
            machines: activeMachinesList,
            dbClients: activeDbClients,
            operators: (d.operators && d.operators.length > 0 ? d.operators : activeOperatorsList) as any,
            selectedId: targetId,
            filterKey: currentFilterKey,
          };
          subTabCacheRef.current["operator"] = newCache;

          setActiveLogs(d.hourLogs);
          setActiveSummary(d.logsSummary);
          setActiveTotalCount(d.totalLogsCount);
          setActiveCurrentPage(d.currentPage);
          setActiveLogsPageSize(d.logsPageSize);
          setLogsLoadError(null);
        } else {
          const msg = res.error || "Failed to load operator running logs. Please try again.";
          setLogsLoadError(msg);
          toast("error", "Failed to load operator logs", msg);
        }
      } catch (err) {
        if (subTabRequestSeqRef.current === reqId) {
          console.error("[OperationsLogsTab] Failed to fetch operator logs:", err);
          const info = classifyError(err);
          setLogsLoadError(info.message);
          toast("error", info.title, info.message);
        }
      } finally {
        if (subTabRequestSeqRef.current === reqId) {
          setIsClientDataLoading(false);
        }
      }
      return;
    }
  }, [logsViewMode, activeLogs, activeSummary, activeTotalCount, activeCurrentPage, activeLogsPageSize, activeMachinesList, activeDbClients, logsSelectedMachineId, logsSelectedClientId, logsSelectedOperatorId, logsSelectedMonth, logsCustomStartDate, logsCustomEndDate, logsSelectedSite, logsSelectedClientMachineId, committedSearch, isClientSummaryExpanded, initialSort, operators, activeSort, activeOperatorsList, pathname, toast]);

  // Ref to hold latest filter state so callbacks remain referentially stable across re-renders
  const filterStateRef = useRef({
    logsViewMode,
    logsSelectedMachineId,
    logsSelectedClientMachineId,
    logsSelectedClientId,
    logsSelectedOperatorId,
    operators: activeOperatorsList,
    logsSelectedMonth,
    logsCustomStartDate,
    logsCustomEndDate,
    logsSelectedSite,
    committedSearch,
    activeSort,
    currentLogsPageSize,
    isClientSummaryExpanded,
    activeMachinesList,
    activeDbClients,
  });
  filterStateRef.current = {
    logsViewMode,
    logsSelectedMachineId,
    logsSelectedClientMachineId,
    logsSelectedClientId,
    logsSelectedOperatorId,
    operators: activeOperatorsList,
    logsSelectedMonth,
    logsCustomStartDate,
    logsCustomEndDate,
    logsSelectedSite,
    committedSearch,
    activeSort,
    currentLogsPageSize,
    isClientSummaryExpanded,
    activeMachinesList,
    activeDbClients,
  };

  // PHASE 9: Single Normalized Filter Architecture Handler
  // Flow: filter change -> URL update -> page = 1 -> query cache lookup -> database only if cache miss
  const handleNormalizedFilterChange = useCallback(
    async (
      updates: Record<string, string | number | undefined | boolean>,
      isExplicitPageChange: boolean = false
    ) => {
      const s = filterStateRef.current;
      // 1. Determine target view
      const targetView = (updates.view || s.logsViewMode || "machine") as "machine" | "client" | "operator";

      // When client changes, reset machine and site selections
      const isClientChanging = targetView === "client" && updates.client !== undefined && updates.client !== s.logsSelectedClientId;

      // 2. Resolve raw filter values
      const nextMachine = isClientChanging
        ? undefined
        : updates.machine !== undefined
        ? (updates.machine === "all" || updates.machine === "" ? undefined : String(updates.machine))
        : targetView === "machine"
        ? (s.logsSelectedMachineId && s.logsSelectedMachineId !== "all" ? s.logsSelectedMachineId : undefined)
        : (s.logsSelectedClientMachineId && s.logsSelectedClientMachineId !== "all" ? s.logsSelectedClientMachineId : undefined);

      const nextClient = updates.client !== undefined
        ? (updates.client === "all" || updates.client === "" ? undefined : String(updates.client))
        : (s.logsSelectedClientId && s.logsSelectedClientId !== "all" ? s.logsSelectedClientId : undefined);

      const nextOperator = updates.operator !== undefined
        ? (updates.operator === "all" || updates.operator === "" ? undefined : String(updates.operator))
        : (s.logsSelectedOperatorId && s.logsSelectedOperatorId !== "all" ? s.logsSelectedOperatorId : (s.operators[0]?.id ?? undefined));

      const nextMonth = updates.month !== undefined ? String(updates.month) : s.logsSelectedMonth;
      const nextStart = updates.start !== undefined ? String(updates.start) : (updates.customStart !== undefined ? String(updates.customStart) : s.logsCustomStartDate);
      const nextEnd = updates.end !== undefined ? String(updates.end) : (updates.customEnd !== undefined ? String(updates.customEnd) : s.logsCustomEndDate);
      const nextSite = isClientChanging
        ? undefined
        : updates.site !== undefined
        ? (updates.site === "all" || updates.site === "" ? undefined : String(updates.site))
        : (s.logsSelectedSite && s.logsSelectedSite !== "all" ? s.logsSelectedSite : undefined);

      const nextSearch = updates.search !== undefined
        ? (updates.search ? String(updates.search) : undefined)
        : (s.committedSearch || undefined);

      const nextSort = updates.sort !== undefined ? String(updates.sort) : (s.activeSort || "date-desc");
      const nextPg = isExplicitPageChange && updates.page !== undefined ? Math.max(1, Number(updates.page)) : 1;
      const nextPgSize = updates.pageSize !== undefined ? Math.max(1, Number(updates.pageSize)) : (s.currentLogsPageSize || 1000);

      // Update local filter selection states
      if (updates.month !== undefined) setLogsSelectedMonth(String(updates.month));
      if (updates.start !== undefined) setLogsCustomStartDate(String(updates.start));
      if (updates.end !== undefined) setLogsCustomEndDate(String(updates.end));
      if (updates.sort !== undefined) setActiveSort(String(updates.sort));
      if (isClientChanging) {
        setLogsSelectedClientMachineId("all");
        setLogsSelectedSite("");
      } else {
        if (updates.site !== undefined) setLogsSelectedSite(updates.site === "all" ? "" : String(updates.site));
        if (targetView === "client" && updates.machine !== undefined) setLogsSelectedClientMachineId(String(updates.machine || "all"));
      }
      if (updates.search !== undefined) setCommittedSearch(updates.search ? String(updates.search) : "");

      // 3. Single Normalized Filter Object
      const normalized: NormalizedOperationsFilter = normalizeOperationsFilter({
        viewMode: targetView,
        machineId: targetView === "machine" ? nextMachine : (targetView === "client" ? nextMachine : undefined),
        clientId: targetView === "client" ? nextClient : undefined,
        operatorId: targetView === "operator" ? nextOperator : undefined,
        month: nextMonth,
        customStart: nextStart,
        customEnd: nextEnd,
        site: nextSite,
        locationId: nextSite,
        search: nextSearch,
        sort: nextSort,
        page: nextPg,
        pageSize: nextPgSize,
      });

      // 4. URL Update Silently (window.history.replaceState)
      const currentParams = new URLSearchParams(window.location.search);
      currentParams.delete("tab");
      currentParams.set("view", targetView);

      if (targetView === "machine") {
        if (normalized.machineId) currentParams.set("machine", normalized.machineId); else currentParams.delete("machine");
        currentParams.delete("client");
        currentParams.delete("operator");
      } else if (targetView === "client") {
        if (normalized.clientId) currentParams.set("client", normalized.clientId); else currentParams.delete("client");
        if (nextMachine) currentParams.set("machine", nextMachine); else currentParams.delete("machine");
        currentParams.delete("operator");
      } else if (targetView === "operator") {
        if (normalized.operatorId) currentParams.set("operator", normalized.operatorId); else currentParams.delete("operator");
        currentParams.delete("machine");
        currentParams.delete("client");
      }

      if (nextMonth) currentParams.set("month", nextMonth);
      if (nextMonth === "custom") {
        if (normalized.startDate) currentParams.set("start", normalized.startDate);
        if (normalized.endDate) currentParams.set("end", normalized.endDate);
      } else {
        currentParams.delete("start");
        currentParams.delete("end");
      }

      if (normalized.locationId) currentParams.set("site", normalized.locationId); else currentParams.delete("site");
      if (normalized.search) currentParams.set("search", normalized.search); else currentParams.delete("search");
      if (normalized.sort && normalized.sort !== "date-desc") currentParams.set("sort", normalized.sort); else currentParams.delete("sort");
      if (normalized.page > 1) currentParams.set("page", String(normalized.page)); else currentParams.delete("page");
      if (normalized.pageSize && normalized.pageSize !== 1000) currentParams.set("pageSize", String(normalized.pageSize)); else currentParams.delete("pageSize");

      window.history.replaceState(null, "", `${pathname}?${currentParams.toString()}`);

      // 5. Query Cache Lookup (0ms instant hits, zero redundant database roundtrips)
      const cacheKey = serializeNormalizedOperationsFilter(normalized);
      const cached = queryCacheRef.current.get(cacheKey);
      const activeFilterKey = [
        nextMonth,
        nextMonth === "custom" ? nextStart || "" : "",
        nextMonth === "custom" ? nextEnd || "" : "",
        nextSearch || "",
        nextSort || "date-desc",
        nextPgSize || 1000,
      ].join("|");

      if (cached && Date.now() - cached.timestamp < OPERATIONS_CACHE_TTLS.machineLogs * 1000) {
        setActiveLogs(cached.hourLogs);
        setActiveSummary(cached.logsSummary);
        setActiveTotalCount(cached.totalLogsCount);
        setActiveCurrentPage(cached.currentPage);
        setActiveLogsPageSize(cached.logsPageSize);
        if (cached.machines) setActiveMachinesList(cached.machines);
        if (cached.dbClients) setActiveDbClients(cached.dbClients);
        if (cached.operators && cached.operators.length > 0) setActiveOperatorsList(cached.operators);
        setIsClientDataLoading(false);
        return;
      }

      // 6. Database query only if cache miss
      setIsClientDataLoading(true);
      setLogsLoadError(null);
      try {
        if (targetView === "machine") {
          const res = await getOperationsMachineLogsAction({
            machineId: normalized.machineId,
            site: normalized.locationId,
            month: nextMonth,
            customStart: nextMonth === "custom" ? normalized.startDate : undefined,
            customEnd: nextMonth === "custom" ? normalized.endDate : undefined,
            search: normalized.search,
            sort: normalized.sort,
            page: normalized.page,
            pageSize: normalized.pageSize,
          });

          if (res.success && res.data) {
            const d = res.data;
            const targetId = d.activeMachineId || (d.machines[0]?.id ?? "");
            setLogsSelectedMachineId(targetId);

            queryCacheRef.current.set(cacheKey, {
              hourLogs: d.hourLogs,
              logsSummary: d.logsSummary,
              totalLogsCount: d.totalLogsCount,
              currentPage: d.currentPage,
              logsPageSize: d.logsPageSize,
              machines: d.machines as any,
              timestamp: Date.now(),
            });

            const newSubCache: SubTabCacheData = {
              hourLogs: d.hourLogs,
              logsSummary: d.logsSummary,
              totalLogsCount: d.totalLogsCount,
              currentPage: d.currentPage,
              logsPageSize: d.logsPageSize,
              machines: d.machines as any,
              selectedId: targetId,
              filterKey: activeFilterKey,
            };
            subTabCacheRef.current["machine"] = newSubCache;

            setActiveLogs(d.hourLogs);
            setActiveSummary(d.logsSummary);
            setActiveTotalCount(d.totalLogsCount);
            setActiveCurrentPage(d.currentPage);
            setActiveLogsPageSize(d.logsPageSize);
            setActiveMachinesList(d.machines as any);
            setLogsLoadError(null);
          } else {
            const msg = res.error || "Failed to load machine running logs.";
            setLogsLoadError(msg);
            toast("error", "Failed to load logs", msg);
          }
        } else if (targetView === "client") {
          const res = await getOperationsClientLogsAction({
            clientId: normalized.clientId,
            site: normalized.locationId,
            machineId: nextMachine,
            month: nextMonth,
            customStart: nextMonth === "custom" ? normalized.startDate : undefined,
            customEnd: nextMonth === "custom" ? normalized.endDate : undefined,
            search: normalized.search,
            sort: normalized.sort,
            page: normalized.page,
            pageSize: normalized.pageSize,
            fetchLogs: true,
          });

          if (res.success && res.data) {
            const d = res.data;
            const targetId = d.activeClientId || nextClient || "";
            setLogsSelectedClientId(targetId);

            queryCacheRef.current.set(cacheKey, {
              hourLogs: d.hourLogs,
              logsSummary: d.logsSummary,
              totalLogsCount: d.totalLogsCount,
              currentPage: d.currentPage,
              logsPageSize: d.logsPageSize,
              dbClients: d.dbClients as any,
              machines: d.machines,
              timestamp: Date.now(),
            });

            const newSubCache: SubTabCacheData = {
              hourLogs: d.hourLogs,
              logsSummary: d.logsSummary,
              totalLogsCount: d.totalLogsCount,
              currentPage: d.currentPage,
              logsPageSize: d.logsPageSize,
              dbClients: d.dbClients as any,
              machines: d.machines,
              selectedId: targetId,
              selectedSite: normalized.locationId || "",
              selectedClientMachineId: nextMachine || "all",
              filterKey: activeFilterKey,
            };
            subTabCacheRef.current["client"] = newSubCache;

            setActiveLogs(d.hourLogs);
            setActiveSummary(d.logsSummary);
            setActiveTotalCount(d.totalLogsCount);
            setActiveCurrentPage(d.currentPage);
            setActiveLogsPageSize(d.logsPageSize);
            setActiveDbClients(d.dbClients as any);
            setActiveMachinesList(d.machines);
            setLogsLoadError(null);
          } else {
            const msg = res.error || "Failed to load client running logs.";
            setLogsLoadError(msg);
            toast("error", "Failed to load logs", msg);
          }
        } else if (targetView === "operator") {
          const res = await getOperationsOperatorLogsAction({
            operatorId: normalized.operatorId,
            month: nextMonth,
            customStart: nextMonth === "custom" ? normalized.startDate : undefined,
            customEnd: nextMonth === "custom" ? normalized.endDate : undefined,
            search: normalized.search,
            sort: normalized.sort,
            page: normalized.page,
            pageSize: normalized.pageSize,
          });

          if (res.success && res.data) {
            const d = res.data;
            const targetId = d.activeOperatorId || nextOperator || (d.operators?.[0]?.id ?? "");
            if (targetId) setLogsSelectedOperatorId(targetId);
            if (d.operators && d.operators.length > 0) {
              setActiveOperatorsList(d.operators as any);
            }

            queryCacheRef.current.set(cacheKey, {
              hourLogs: d.hourLogs,
              logsSummary: d.logsSummary,
              totalLogsCount: d.totalLogsCount,
              currentPage: d.currentPage,
              logsPageSize: d.logsPageSize,
              operators: (d.operators && d.operators.length > 0 ? d.operators : s.operators) as any,
              timestamp: Date.now(),
            });

            const newSubCache: SubTabCacheData = {
              hourLogs: d.hourLogs,
              logsSummary: d.logsSummary,
              totalLogsCount: d.totalLogsCount,
              currentPage: d.currentPage,
              logsPageSize: d.logsPageSize,
              machines: s.activeMachinesList,
              dbClients: s.activeDbClients,
              operators: (d.operators && d.operators.length > 0 ? d.operators : s.operators) as any,
              selectedId: targetId,
              filterKey: activeFilterKey,
            };
            subTabCacheRef.current["operator"] = newSubCache;

            setActiveLogs(d.hourLogs);
            setActiveSummary(d.logsSummary);
            setActiveTotalCount(d.totalLogsCount);
            setActiveCurrentPage(d.currentPage);
            setActiveLogsPageSize(d.logsPageSize);
            setLogsLoadError(null);
          } else {
            const msg = res.error || "Failed to load operator running logs.";
            setLogsLoadError(msg);
            toast("error", "Failed to load logs", msg);
          }
        }
      } catch (err) {
        console.error("[OperationsLogsTab] Filter error:", err);
        const info = classifyError(err);
        setLogsLoadError(info.message);
        toast("error", info.title, info.message);
      } finally {
        setIsClientDataLoading(false);
      }
    },
    []
  );

  // Unified filter change: always resets page = 1
  const handleFilterChange = useCallback(
    (updates: Record<string, string | number | undefined | boolean>) => {
      handleNormalizedFilterChange(updates, false);
    },
    [handleNormalizedFilterChange]
  );

  // Pagination navigation: preserves newPage
  const handlePageChange = useCallback(
    (newPage: number) => {
      handleNormalizedFilterChange({ page: newPage }, true);
    },
    [handleNormalizedFilterChange]
  );

  const handlePageSizeChange = useCallback(
    (newSize: number) => {
      handleNormalizedFilterChange({ pageSize: newSize, page: 1 }, false);
    },
    [handleNormalizedFilterChange]
  );

  // Gesture Refresh (Pull-to-Refresh) Integration (AC-08, AC-09, AC-10):
  // When user pulls down to refresh, purge queryCacheRef and subTabCacheRef,
  // then refetch fresh database records for the active tab while strictly preserving filters.
  usePullToRefresh(
    useCallback(async () => {
      queryCacheRef.current.clear();
      subTabCacheRef.current = { machine: null, client: null, operator: null };
      await handleNormalizedFilterChange({ page: 1 });
    }, [handleNormalizedFilterChange])
  );

  const handleSortChange = useCallback(
    (s: string) => {
      setActiveSort(s);
      handleNormalizedFilterChange({ sort: s, page: 1 }, false);
    },
    [handleNormalizedFilterChange]
  );


  // Active operators pool
  const activeOperators = useMemo(() => {
    return (activeOperatorsList || []).filter((u) => !u.status || u.status === "active");
  }, [activeOperatorsList]);

  // Ordered machines: prioritize machines with logs (skipped in operator view)
  const logMachineIdsInOrder = useMemo(() => {
    if (logsViewMode === "operator") return [];
    const seen = new Set<string>();
    const order: string[] = [];
    currentLogs.forEach((l) => {
      if (l.machine_id && !seen.has(l.machine_id)) {
        seen.add(l.machine_id);
        order.push(l.machine_id);
      }
    });
    return order;
  }, [logsViewMode, currentLogs]);

  const orderedMachines = useMemo(() => {
    if (logsViewMode === "operator") return [];
    const remaining = currentMachines.filter((m) => !logMachineIdsInOrder.includes(m.id));
    return [
      ...logMachineIdsInOrder
        .map((id) => currentMachines.find((m) => m.id === id))
        .filter(Boolean) as Machine[],
      ...remaining,
    ];
  }, [logsViewMode, logMachineIdsInOrder, currentMachines]);

  const activeMachineId = useMemo(() =>
    logsSelectedMachineId && logsSelectedMachineId !== "all"
      ? logsSelectedMachineId
      : orderedMachines[0]?.id || "",
    [logsSelectedMachineId, orderedMachines]
  );

  const activeMachineObj = useMemo(() => {
    if (logsViewMode === "operator") return null;
    return (
      orderedMachines.find((m) => m.id === activeMachineId) ||
      currentMachines.find((m) => m.id === activeMachineId) ||
      (currentLogs.find((l) => l.machine_id === activeMachineId)?.machine as any)
    );
  }, [logsViewMode, orderedMachines, currentMachines, currentLogs, activeMachineId]);

  // Ordered operators (only computed when in operator view)
  const logOperatorIdsInOrder = useMemo(() => {
    if (logsViewMode !== "operator") return [];
    const seen = new Set<string>();
    const order: string[] = [];
    currentLogs.forEach((l) => {
      if (l.operator_id && !seen.has(l.operator_id)) {
        seen.add(l.operator_id);
        order.push(l.operator_id);
      }
    });
    return order;
  }, [logsViewMode, currentLogs]);

  const orderedOperators = useMemo(() => {
    if (logsViewMode !== "operator") return [];
    const remaining = activeOperators.filter((op) => !logOperatorIdsInOrder.includes(op.id));
    return [
      ...logOperatorIdsInOrder
        .map((id) => activeOperators.find((op) => op.id === id))
        .filter(Boolean) as User[],
      ...remaining,
    ];
  }, [logsViewMode, logOperatorIdsInOrder, activeOperators]);

  const activeOperatorId = useMemo(() =>
    logsSelectedOperatorId && logsSelectedOperatorId !== "all"
      ? logsSelectedOperatorId
      : orderedOperators[0]?.id || "",
    [logsSelectedOperatorId, orderedOperators]
  );

  const activeOperatorObj = useMemo(() => {
    if (logsViewMode !== "operator") return null;
    return (
      orderedOperators.find((op) => op.id === activeOperatorId) ||
      activeOperators.find((op) => op.id === activeOperatorId) ||
      activeOperatorsList.find((op) => op.id === activeOperatorId) ||
      operators.find((op) => op.id === activeOperatorId) ||
      (currentLogs.find((l) => l.operator_id === activeOperatorId)?.operator as any)
    );
  }, [logsViewMode, orderedOperators, activeOperators, activeOperatorsList, operators, currentLogs, activeOperatorId]);

  const activeOperatorName = useMemo(() =>
    activeOperatorObj?.full_name || activeOperatorObj?.name || "",
    [activeOperatorObj]
  );

  // Comprehensive clients list derived from currentDbClients and currentLogs/currentMachines (only in client view)
  const allClientsList = useMemo(() => {
    if (logsViewMode !== "client") return [];
    const clientsMap = new Map<string, any>();

    (currentDbClients || []).forEach((c) => {
      const name = c.company_name || c.client_name || (c as any).name || "Client";
      const fullAddr = formatClientFullAddress(c);
      clientsMap.set(c.id, {
        ...c,
        street: c.street || "",
        address: fullAddr,
        client_name: name,
        company_name: name,
        name,
      });
    });

    currentLogs.forEach((l) => {
      const c = (l as any).client;
      if (c && c.id && !clientsMap.has(c.id)) {
        const name = c.company_name || c.client_name || "Client";
        const fullAddr = formatClientFullAddress(c);
        clientsMap.set(c.id, {
          id: c.id,
          code: c.code,
          street: c.street || "",
          client_name: name,
          company_name: name,
          name: name,
          city: c.city,
          district: c.district,
          state: c.state,
          pincode: c.pincode,
          address: fullAddr,
          phone: c.phone,
        });
      }
    });

    currentMachines.forEach((m) => {
      const c = (m as any).client;
      if (c && c.id && !clientsMap.has(c.id)) {
        const name = c.company_name || c.client_name || "Client";
        const fullAddr = formatClientFullAddress(c);
        clientsMap.set(c.id, {
          id: c.id,
          code: c.code,
          street: c.street || "",
          client_name: name,
          company_name: name,
          name: name,
          city: c.city,
          district: c.district,
          state: c.state,
          pincode: c.pincode,
          address: fullAddr,
          phone: c.phone,
        });
      }
    });

    return Array.from(clientsMap.values());
  }, [logsViewMode, currentDbClients, currentLogs, currentMachines]);

  // Active selected client resolution
  const activeClient = useMemo(() => {
    if (logsViewMode !== "client" || !allClientsList.length) return null;

    if (logsSelectedClientId && logsSelectedClientId !== "all") {
      const found = allClientsList.find(
        (c) =>
          c.id === logsSelectedClientId ||
          c.client_name?.toLowerCase().trim() === logsSelectedClientId.toLowerCase().trim() ||
          c.company_name?.toLowerCase().trim() === logsSelectedClientId.toLowerCase().trim()
      );
      if (found) return found;
    }

    if (mostRecentClientId) {
      const recent = allClientsList.find((c) => c.id === mostRecentClientId);
      if (recent) return recent;
    }

    const clientWithLogs = allClientsList.find((c) =>
      currentLogs.some(
        (l) =>
          l.client_id === c.id ||
          (l.client as any)?.id === c.id ||
          (l.client as any)?.client_name?.toLowerCase().trim() === c.client_name?.toLowerCase().trim() ||
          (l.client as any)?.company_name?.toLowerCase().trim() === c.company_name?.toLowerCase().trim()
      )
    );
    return clientWithLogs || allClientsList[0];
  }, [logsViewMode, allClientsList, logsSelectedClientId, mostRecentClientId, currentLogs]);

  const activeClientId = useMemo(() => activeClient?.id || "", [activeClient]);
  const activeClientName = useMemo(() =>
    activeClient?.company_name || activeClient?.client_name || activeClient?.name || "",
    [activeClient]
  );
  const activeDbClient = activeClient;

  const [dbSites, setDbSites] = useState<ClientSite[]>([]);

  useEffect(() => {
    if (logsViewMode !== "client" || !activeClientId) {
      setDbSites([]);
      return;
    }
    let active = true;
    getClientSitesAction(activeClientId)
      .then((data) => {
        if (active) setDbSites(data || []);
      })
      .catch((err) => console.error("Error loading sites for client", err));
    return () => {
      active = false;
    };
  }, [logsViewMode, activeClientId]);

  // Derived machine IDs associated with active selected client from logs
  const clientMachineIdsFromLogs = useMemo(() => {
    if (logsViewMode !== "client" || (!activeClientId && !activeClientName)) return [];
    return Array.from(
      new Set(
        currentLogs
          .filter((l) => {
            if (activeClientId && (l.client_id === activeClientId || (l as any)?.client?.id === activeClientId))
              return true;
            const cName =
              (l as any)?.client?.client_name ||
              (l as any)?.client?.company_name ||
              (l.machine as any)?.customer_name ||
              "";
            return (
              activeClientName &&
              cName.toLowerCase().trim() === activeClientName.toLowerCase().trim()
            );
          })
          .map((l) => l.machine_id)
          .filter(Boolean)
      )
    );
  }, [logsViewMode, currentLogs, activeClientId, activeClientName]);

  // Derived machines rented or historically logged by active selected client
  const clientMachines = useMemo(() => {
    if (logsViewMode !== "client" || (!activeClientId && !activeClientName)) return [];
    const matched = currentMachines.filter((m) => {
      if (activeClientId && m.client_id === activeClientId) return true;
      if (activeClientId && (m as any).client?.id === activeClientId) return true;
      const mClientName =
        (m as any).client?.company_name ||
        (m as any).client?.client_name ||
        (m as any).customer_name ||
        "";
      if (activeClientName && mClientName.toLowerCase().trim() === activeClientName.toLowerCase().trim())
        return true;
      if (clientMachineIdsFromLogs.includes(m.id)) return true;
      return false;
    });

    const knownIds = new Set(matched.map((m) => m.id));
    for (const log of currentLogs) {
      if (!log.machine_id || knownIds.has(log.machine_id)) continue;
      const matchesClient =
        (activeClientId && (log.client_id === activeClientId || (log as any)?.client?.id === activeClientId)) ||
        clientMachineIdsFromLogs.includes(log.machine_id);
      if (matchesClient) {
        const mObj = (log.machine || {}) as any;
        knownIds.add(log.machine_id);
        matched.push({
          ...mObj,
          id: log.machine_id,
          machine_id: mObj.machine_id || mObj.machine_code || (log as any).machine_code || log.machine_id,
          machine_code: mObj.machine_code || mObj.machine_id || (log as any).machine_code || log.machine_id,
          model: mObj.model || "Equipment",
          client_id: activeClientId,
        } as Machine);
      }
    }

    return matched;
  }, [logsViewMode, currentMachines, currentLogs, activeClientId, activeClientName, clientMachineIdsFromLogs]);

  // Derived unique site locations for active selected client (only in client view)
  const clientSites = useMemo(() => {
    if (logsViewMode !== "client") return [];
    const sites = new Set<string>();

    // 1. Registered primary site street from client record
    if (activeClient?.street && activeClient.street.trim()) {
      sites.add(activeClient.street.trim());
    }

    if (activeClient?.sites && Array.isArray(activeClient.sites)) {
      activeClient.sites.forEach((s: string) => {
        if (s && s.trim()) sites.add(s.trim());
      });
    }

    const matchingClients = allClientsList.filter(
      (c) =>
        (activeClientId && c.id === activeClientId) ||
        (activeClientName &&
          ((c.company_name &&
            c.company_name.toLowerCase().trim() === activeClientName.toLowerCase().trim()) ||
            (c.client_name &&
              c.client_name.toLowerCase().trim() === activeClientName.toLowerCase().trim())))
    );

    matchingClients.forEach((c) => {
      if (c.street && c.street.trim()) sites.add(c.street.trim());
    });

    if (activeDbClient?.street && activeDbClient.street.trim()) {
      sites.add(activeDbClient.street.trim());
    }

    // 2. Exact locations stored in shift hour logs
    currentLogs.forEach((l) => {
      const isClientLog =
        (activeClientId &&
          (l.client_id === activeClientId || (l as any)?.client?.id === activeClientId)) ||
        (activeClientName &&
          ((l as any)?.client?.client_name || (l as any)?.client?.company_name || "")
            .toLowerCase()
            .trim() === activeClientName.toLowerCase().trim()) ||
        clientMachines.some((m) => m.id === l.machine_id);

      if (isClientLog && l.location && l.location.trim()) {
        sites.add(l.location.trim());
      }
    });

    return Array.from(sites).filter(Boolean);
  }, [
    logsViewMode,
    activeDbClient,
    activeClient,
    clientMachines,
    currentLogs,
    activeClientId,
    activeClientName,
    allClientsList,
  ]);

  const effectiveSelectedSite = useMemo(() => {
    if (!logsSelectedSite || logsSelectedSite === "all") return "all";
    return logsSelectedSite;
  }, [logsSelectedSite]);

  const effectiveSelectedClientMachineId = useMemo(() => {
    if (!logsSelectedClientMachineId || logsSelectedClientMachineId === "all") {
      return "all";
    }
    if (!clientMachines.some((m) => m.id === logsSelectedClientMachineId)) {
      return "all";
    }
    return logsSelectedClientMachineId;
  }, [logsSelectedClientMachineId, clientMachines]);

  // Active selected client details
  const clientMobile = activeDbClient?.phone || "—";
  const clientEmail = activeDbClient?.email || "—";
  const clientAddress = formatClientFullAddress(activeDbClient || activeClient) || "—";

  const logsScopeKey = `${logsViewMode}|${logsSelectedMachineId}|${logsSelectedClientId}|${effectiveSelectedSite}|${effectiveSelectedClientMachineId}|${logsSelectedOperatorId}|${logsSelectedMonth}|${logsCustomStartDate}|${logsCustomEndDate}|${activeSort}`;

  const [unfilteredLogsSnapshot, setUnfilteredLogsSnapshot] = useState<{
    scopeKey: string;
    logs: MachineHourLog[];
    totalCount: number;
    hasMore: boolean;
  } | null>(() =>
    !initialSearch?.trim()
      ? {
          scopeKey: logsScopeKey,
          logs: activeLogs,
          totalCount: activeTotalCount,
          hasMore: activeLogs.length < activeTotalCount,
        }
      : null
  );
  const restoreLogsAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!committedSearch.trim()) {
      setUnfilteredLogsSnapshot((prev) => {
        if (
          prev &&
          prev.scopeKey === logsScopeKey &&
          prev.logs === currentLogs &&
          prev.totalCount === currentTotalLogsCount
        ) {
          return prev;
        }
        return {
          scopeKey: logsScopeKey,
          logs: currentLogs,
          totalCount: currentTotalLogsCount,
          hasMore: currentLogs.length < currentTotalLogsCount,
        };
      });
    }
  }, [committedSearch, logsScopeKey, currentLogs, currentTotalLogsCount]);

  useEffect(() => {
    return () => {
      if (restoreLogsAbortRef.current) restoreLogsAbortRef.current.abort();
    };
  }, []);

  const baseLogsSnapshot =
    unfilteredLogsSnapshot?.scopeKey === logsScopeKey
      ? unfilteredLogsSnapshot
      : null;

  const isLogsScopeCompleteLocally = Boolean(baseLogsSnapshot && !baseLogsSnapshot.hasMore);

  const fetchRunningLogsSearchApi = useCallback(
    async (query: string, signal: AbortSignal) => {
      const apiParams = new URLSearchParams({
        view: logsViewMode,
        search: query,
        month: logsSelectedMonth,
        sort: activeSort || "date-desc",
        page: "1",
        pageSize: String(Math.max(1000, currentLogsPageSize || 1000)),
        fetchLogs: "true",
      });
      if (logsViewMode === "machine" && logsSelectedMachineId && logsSelectedMachineId !== "all") {
        apiParams.set("machine", logsSelectedMachineId);
      } else if (logsViewMode === "client") {
        if (logsSelectedClientId && logsSelectedClientId !== "all") {
          apiParams.set("client", logsSelectedClientId);
        }
        if (effectiveSelectedClientMachineId && effectiveSelectedClientMachineId !== "all") {
          apiParams.set("machine", effectiveSelectedClientMachineId);
        }
        if (effectiveSelectedSite && effectiveSelectedSite !== "all") {
          apiParams.set("site", effectiveSelectedSite);
        }
      } else if (logsViewMode === "operator" && logsSelectedOperatorId && logsSelectedOperatorId !== "all") {
        apiParams.set("operator", logsSelectedOperatorId);
      }
      if (logsSelectedMonth === "custom") {
        if (logsCustomStartDate) apiParams.set("start", logsCustomStartDate);
        if (logsCustomEndDate) apiParams.set("end", logsCustomEndDate);
      }

      const response = await fetch(`/api/search/running-logs?${apiParams.toString()}`, {
        method: "GET",
        signal,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error(`Running logs search failed (${response.status})`);
      }

      const json = (await response.json()) as {
        data?: {
          hourLogs?: MachineHourLog[];
          totalLogsCount?: number;
        };
      };
      const items = json?.data?.hourLogs ?? [];
      return {
        items,
        totalCount: json?.data?.totalLogsCount ?? items.length,
      };
    },
    [
      logsViewMode,
      logsSelectedMonth,
      logsCustomStartDate,
      logsCustomEndDate,
      logsSelectedMachineId,
      logsSelectedClientId,
      effectiveSelectedClientMachineId,
      effectiveSelectedSite,
      logsSelectedOperatorId,
      activeSort,
      currentLogsPageSize,
    ]
  );

  const handleLogsSearchCommit = useCallback(
    (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      setCommittedSearch(trimmed);
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      if (trimmed) {
        params.set("search", trimmed);
      } else {
        params.delete("search");
      }
      params.delete("page");
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);

      if (!trimmed && !baseLogsSnapshot) {
        if (restoreLogsAbortRef.current) restoreLogsAbortRef.current.abort();
        const controller = new AbortController();
        restoreLogsAbortRef.current = controller;
        void fetchRunningLogsSearchApi("", controller.signal)
          .then((res) => {
            if (controller.signal.aborted) return;
            setUnfilteredLogsSnapshot({
              scopeKey: logsScopeKey,
              logs: res.items,
              totalCount: res.totalCount,
              hasMore: res.items.length < res.totalCount,
            });
          })
          .catch(() => {
            // Abort / transient failure ignored
          });
      }
    },
    [pathname, baseLogsSnapshot, fetchRunningLogsSearchApi, logsScopeKey]
  );

  const hybridSearch = useHybridSearch<MachineHourLog>({
    baseItems: baseLogsSnapshot ? baseLogsSnapshot.logs : currentLogs,
    cachedPool: currentLogs,
    extractSearchFields: extractRunningLogSearchFields,
    getId: getRunningLogId,
    initialQuery: initialSearch || "",
    skipServerWhenComplete: isLogsScopeCompleteLocally,
    fetchServerSearch: fetchRunningLogsSearchApi,
    onDebouncedCommit: handleLogsSearchCommit,
    filterKey: logsScopeKey,
  });

  useEffect(() => {
    hybridSearch.syncExternalQuery(initialSearch || "");
  }, [initialSearch, hybridSearch.syncExternalQuery]);

  const renderedLogs = useMemo(
    () =>
      hybridSearch.isSearchActive
        ? hybridSearch.displayItems
        : baseLogsSnapshot
          ? baseLogsSnapshot.logs
          : currentLogs,
    [hybridSearch.isSearchActive, hybridSearch.displayItems, baseLogsSnapshot, currentLogs]
  );

  const renderedTotalCount = hybridSearch.isSearchActive
    ? isLogsScopeCompleteLocally
      ? renderedLogs.length
      : hybridSearch.isShowingServerResults && hybridSearch.serverTotalCount !== null
        ? hybridSearch.serverTotalCount
        : renderedLogs.length
    : baseLogsSnapshot
      ? baseLogsSnapshot.totalCount
      : currentTotalLogsCount;

  const renderedTablePending = hybridSearch.isSearchActive
    ? isPending || isClientLogsLoading || hybridSearch.isAwaitingServerFirstHit
    : isPending || isClientDataLoading || isClientLogsLoading;

  // Aggregate metrics calculation for filtered logs (memoized to avoid forEach on every render)
  const aggregateMetrics = useMemo(() => {
    let localRun = 0;
    let localOt = 0;
    let localBkd = 0;
    let localWorkingHours = 0;
    const uniqueDates = new Set<string>();

    const isMachineFiltered =
      logsViewMode === "client" &&
      effectiveSelectedClientMachineId &&
      effectiveSelectedClientMachineId !== "all";

    const targetLogs = isMachineFiltered
      ? renderedLogs.filter(
          (l) =>
            l.machine_id === effectiveSelectedClientMachineId ||
            (l.machine as any)?.id === effectiveSelectedClientMachineId
        )
      : renderedLogs;

    targetLogs.forEach((log) => {
      const startMtr = log.start_meter ?? 0;
      const endMtr = log.end_meter ?? startMtr;
      const diff = endMtr >= startMtr ? (endMtr - startMtr) : 0;
      const safeDiff = diff <= 24 ? diff : 0;
      const rawRun = log.running_hours ?? safeDiff;
      const run = Math.max(0, Math.round((rawRun <= 24 ? rawRun : safeDiff) * 10) / 10);
      localRun += run;
      localOt += log.overtime_hours || 0;
      localWorkingHours += calculateShiftWorkingHours(log);
      if (log.is_breakdown) localBkd++;
      if (log.log_date) uniqueDates.add(log.log_date.split("T")[0]);
    });

    if (isMachineFiltered || hybridSearch.isSearchActive) {
      return {
        totalFilteredRunHours: Math.round(localRun * 10) / 10,
        totalFilteredOtHours: Math.round(localOt * 10) / 10,
        totalFilteredWorkingHours: Math.round(localWorkingHours * 10) / 10,
        totalFilteredBreakdowns: localBkd,
        loggedDaysCount: uniqueDates.size,
        totalMatchingLogs: renderedTotalCount,
      };
    }

    return {
      totalFilteredRunHours: currentSummary
        ? currentSummary.totalRunHours
        : Math.round(localRun * 10) / 10,
      totalFilteredOtHours: currentSummary
        ? currentSummary.totalOtHours
        : Math.round(localOt * 10) / 10,
      totalFilteredWorkingHours: (currentSummary as any)?.totalWorkingHours ?? Math.round(localWorkingHours * 10) / 10,
      totalFilteredBreakdowns: currentSummary ? currentSummary.totalBreakdowns : localBkd,
      loggedDaysCount: currentSummary
        ? currentSummary.loggedDaysCount
        : uniqueDates.size,
      totalMatchingLogs: currentTotalLogsCount ?? currentLogs.length,
    };
  }, [renderedLogs, renderedTotalCount, hybridSearch.isSearchActive, currentLogs, currentSummary, currentTotalLogsCount, logsViewMode, effectiveSelectedClientMachineId]);

  const {
    totalFilteredRunHours,
    totalFilteredOtHours,
    totalFilteredWorkingHours,
    totalFilteredBreakdowns,
    loggedDaysCount,
    totalMatchingLogs,
  } = aggregateMetrics;

  const currentMonthValue = getCurrentMonthValue();
  const isSelectedMonthDefault =
    !logsSelectedMonth ||
    logsSelectedMonth === currentMonthValue ||
    logsSelectedMonth === `${getOperationsCurrentYear()}-${currentMonthValue}`;
  const logsActiveFilterCount =
    (hybridSearch.searchQuery.trim() ? 1 : 0) +
    (logsViewMode === "client" && effectiveSelectedSite !== "all" ? 1 : 0) +
    (logsViewMode === "client" && effectiveSelectedClientMachineId !== "all" ? 1 : 0) +
    (!isSelectedMonthDefault ? 1 : 0) +
    (activeSort !== "date-desc" ? 1 : 0);

  const handleResetLogsFilters = useCallback(() => {
    hybridSearch.resetSearch();
    setCommittedSearch("");
    setLogsSelectedSite("");
    setLogsSelectedClientMachineId("all");
    setLogsSelectedMonth(currentMonthValue);
    setLogsCustomStartDate("");
    setLogsCustomEndDate("");
    setActiveSort("date-desc");
    handleFilterChange({
      site: "all",
      machine: logsViewMode === "client" ? "all" : undefined,
      month: currentMonthValue,
      start: "",
      end: "",
      search: "",
      sort: "date-desc",
      page: 1,
    });
  }, [hybridSearch, currentMonthValue, logsViewMode, handleFilterChange]);
  const selectedMonthLabel = useMemo(() => {
    if (logsSelectedMonth === "all") return "All Months";
    if (logsSelectedMonth === "custom") {
      return logsCustomStartDate && logsCustomEndDate
        ? `${formatDate(logsCustomStartDate)} – ${formatDate(logsCustomEndDate)}`
        : "Custom Range";
    }
    return (
      MONTH_NAMES.find((m) => m.value === logsSelectedMonth)?.label ||
      formatOperationsMonthLabel(logsSelectedMonth) ||
      MONTH_NAMES.find((m) => m.value === currentMonthValue)?.label ||
      "Selected Month"
    );
  }, [logsSelectedMonth, logsCustomStartDate, logsCustomEndDate, currentMonthValue]);
  const displayWorkingDays = loggedDaysCount;

  // On-demand lazy loader for expanding client group
  const handleToggleClientExpand = useCallback(async () => {
    const willExpand = !isClientSummaryExpanded;
    setIsClientSummaryExpanded(willExpand);

    // Silent URL state update (preserves shareable/bookmarkable URLs)
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (willExpand) {
        url.searchParams.set("expanded", "true");
      } else {
        url.searchParams.delete("expanded");
      }
      window.history.replaceState(null, "", url.toString());
    }

    // If expanding and we don't have records loaded for this client yet
    if (willExpand && activeLogs.length === 0 && activeClientId) {
      const s = filterStateRef.current;
      const clientMachineFilter = (s.logsSelectedClientMachineId && s.logsSelectedClientMachineId !== "all" && clientMachines.some((m) => m.id === s.logsSelectedClientMachineId))
        ? s.logsSelectedClientMachineId
        : undefined;

      // Check queryCacheRef first
      const normalized = normalizeOperationsFilter({
        viewMode: "client",
        clientId: activeClientId,
        month: s.logsSelectedMonth,
        customStart: s.logsCustomStartDate,
        customEnd: s.logsCustomEndDate,
        site: s.logsSelectedSite && s.logsSelectedSite !== "all" ? s.logsSelectedSite : undefined,
        locationId: s.logsSelectedSite && s.logsSelectedSite !== "all" ? s.logsSelectedSite : undefined,
        machineId: clientMachineFilter,
        search: s.committedSearch || undefined,
        sort: activeSort || "date-desc",
        page: activeCurrentPage,
        pageSize: activeLogsPageSize,
      });
      const cacheKey = serializeNormalizedOperationsFilter(normalized);
      const cached = queryCacheRef.current.get(cacheKey);

      if (cached && cached.hourLogs && cached.hourLogs.length > 0) {
        setActiveLogs(cached.hourLogs);
        setActiveTotalCount(cached.totalLogsCount);
        setActiveSummary(cached.logsSummary);
        if (cached.machines) setActiveMachinesList(cached.machines);
        return;
      }

      setIsClientLogsLoading(true);
      setLogsLoadError(null);
      try {
        const res = await getOperationsClientLogsAction({
          clientId: activeClientId,
          site: s.logsSelectedSite && s.logsSelectedSite !== "all" ? s.logsSelectedSite : undefined,
          machineId: clientMachineFilter,
          month: s.logsSelectedMonth,
          customStart: s.logsCustomStartDate,
          customEnd: s.logsCustomEndDate,
          search: s.committedSearch || undefined,
          sort: (activeSort as any) || "date-desc",
          page: activeCurrentPage,
          pageSize: activeLogsPageSize,
          fetchLogs: true,
        });

        if (res.success && res.data) {
          const d = res.data;
          setActiveLogs(d.hourLogs);
          setActiveTotalCount(d.totalLogsCount);
          setActiveSummary(d.logsSummary);
          if (d.machines) setActiveMachinesList(d.machines);

          queryCacheRef.current.set(cacheKey, {
            hourLogs: d.hourLogs,
            logsSummary: d.logsSummary,
            totalLogsCount: d.totalLogsCount,
            currentPage: d.currentPage,
            logsPageSize: d.logsPageSize,
            machines: d.machines,
            dbClients: d.dbClients as any,
            timestamp: Date.now(),
          });

          subTabCacheRef.current["client"] = {
            hourLogs: d.hourLogs,
            logsSummary: d.logsSummary,
            totalLogsCount: d.totalLogsCount,
            currentPage: d.currentPage,
            logsPageSize: d.logsPageSize,
            machines: d.machines,
            dbClients: d.dbClients as any,
            selectedId: activeClientId,
            selectedSite: s.logsSelectedSite || "",
            selectedClientMachineId: clientMachineFilter || "all",
            filterKey: [
              s.logsSelectedMonth,
              s.logsSelectedMonth === "custom" ? s.logsCustomStartDate : "",
              s.logsSelectedMonth === "custom" ? s.logsCustomEndDate : "",
              s.committedSearch || "",
              activeSort || "date-desc",
              d.logsPageSize || 1000,
            ].join("|"),
          };
          setLogsLoadError(null);
        } else {
          const msg = res.error || "Failed to load client running logs.";
          setLogsLoadError(msg);
          toast("error", "Failed to load logs", msg);
        }
      } catch (err) {
        console.error("[handleToggleClientExpand] Error:", err);
        const info = classifyError(err);
        setLogsLoadError(info.message);
        toast("error", info.title, info.message);
      } finally {
        setIsClientLogsLoading(false);
      }
    }
  }, [isClientSummaryExpanded, activeLogs.length, activeClientId, activeSort, activeCurrentPage, activeLogsPageSize]);

  // Sync mobile stream when active dataset or filters change
  useEffect(() => {
    setMobileLogsList(currentLogs);
    setMobilePage(currentCurrentPage || 1);
    setMobileHasMore(currentLogs.length < totalMatchingLogs);
    setLoadMoreMobileError(null);
  }, [currentLogs, totalMatchingLogs, currentCurrentPage]);

  // Mobile Load More Handler for infinite chunk lazy loading
  const handleLoadMoreMobile = useCallback(async () => {
    if (
      !mobileHasMore ||
      isLoadingMoreMobile ||
      isPending ||
      isClientDataLoading ||
      isClientLogsLoading ||
      isFetchingMobileRef.current
    ) {
      return;
    }

    isFetchingMobileRef.current = true;
    setIsLoadingMoreMobile(true);
    setLoadMoreMobileError(null);

    try {
      const nextPage = mobilePage + 1;
      let nextLogs: MachineHourLog[] = [];
      let totalServerCount = totalMatchingLogs;

      if (logsViewMode === "machine") {
        const res = await getOperationsMachineLogsAction({
          machineId: activeMachineId && activeMachineId !== "all" ? activeMachineId : undefined,
          site: effectiveSelectedSite && effectiveSelectedSite !== "all" ? effectiveSelectedSite : undefined,
          month: logsSelectedMonth,
          customStart: logsSelectedMonth === "custom" ? logsCustomStartDate : undefined,
          customEnd: logsSelectedMonth === "custom" ? logsCustomEndDate : undefined,
          search: committedSearch || undefined,
          sort: (activeSort as any) || "date-desc",
          page: nextPage,
          pageSize: currentLogsPageSize || 1000,
        });
        if (res.success && res.data) {
          nextLogs = res.data.hourLogs || [];
          totalServerCount = res.data.totalLogsCount || totalMatchingLogs;
        } else {
          throw new Error(res.error || "Failed to load more machine logs.");
        }
      } else if (logsViewMode === "client") {
        const res = await getOperationsClientLogsAction({
          clientId: activeClientId && activeClientId !== "all" ? activeClientId : undefined,
          site: effectiveSelectedSite && effectiveSelectedSite !== "all" ? effectiveSelectedSite : undefined,
          machineId:
            effectiveSelectedClientMachineId && effectiveSelectedClientMachineId !== "all"
              ? effectiveSelectedClientMachineId
              : undefined,
          month: logsSelectedMonth,
          customStart: logsSelectedMonth === "custom" ? logsCustomStartDate : undefined,
          customEnd: logsSelectedMonth === "custom" ? logsCustomEndDate : undefined,
          search: committedSearch || undefined,
          sort: (activeSort as any) || "date-desc",
          page: nextPage,
          pageSize: currentLogsPageSize || 1000,
          fetchLogs: true,
        });
        if (res.success && res.data) {
          nextLogs = res.data.hourLogs || [];
          totalServerCount = res.data.totalLogsCount || totalMatchingLogs;
        } else {
          throw new Error(res.error || "Failed to load more client logs.");
        }
      } else if (logsViewMode === "operator") {
        const res = await getOperationsOperatorLogsAction({
          operatorId: activeOperatorId && activeOperatorId !== "all" ? activeOperatorId : undefined,
          month: logsSelectedMonth,
          customStart: logsSelectedMonth === "custom" ? logsCustomStartDate : undefined,
          customEnd: logsSelectedMonth === "custom" ? logsCustomEndDate : undefined,
          search: committedSearch || undefined,
          sort: (activeSort as any) || "date-desc",
          page: nextPage,
          pageSize: currentLogsPageSize || 1000,
        });
        if (res.success && res.data) {
          nextLogs = res.data.hourLogs || [];
          totalServerCount = res.data.totalLogsCount || totalMatchingLogs;
        } else {
          throw new Error(res.error || "Failed to load more operator logs.");
        }
      }

      setMobileLogsList((prev) => {
        const existingIds = new Set(prev.map((l) => l.id));
        const fresh = nextLogs.filter((l) => !existingIds.has(l.id));
        const merged = [...prev, ...fresh];
        setMobileHasMore(merged.length < totalServerCount);
        return merged;
      });
      setMobilePage(nextPage);
    } catch (err: any) {
      setLoadMoreMobileError(err?.message || "Failed to load more logs.");
    } finally {
      setIsLoadingMoreMobile(false);
      isFetchingMobileRef.current = false;
    }
  }, [
    mobileHasMore,
    isLoadingMoreMobile,
    isPending,
    isClientDataLoading,
    isClientLogsLoading,
    mobilePage,
    logsViewMode,
    activeMachineId,
    effectiveSelectedSite,
    logsSelectedMonth,
    logsCustomStartDate,
    logsCustomEndDate,
    committedSearch,
    activeSort,
    currentLogsPageSize,
    activeClientId,
    effectiveSelectedClientMachineId,
    activeOperatorId,
    totalMatchingLogs,
  ]);

  useEffect(() => {
    const sentinel = mobileSentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first && first.isIntersecting) {
          handleLoadMoreMobile();
        }
      },
      { root: null, rootMargin: "350px", threshold: 0.1 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [handleLoadMoreMobile]);

  const handleMobileRetry = useCallback(() => {
    setLoadMoreMobileError(null);
    handleLoadMoreMobile();
  }, [handleLoadMoreMobile]);

  const handleOpenConflictModal = useCallback((log: MachineHourLog) => {
    setSelectedConflictLog(log);
    setShowConflictModal(true);
  }, []);

  return (
    <div className="space-y-4">
      {/* CANONICAL FILTER & SEARCH TOOLBAR */}
      <FilterToolbar
        searchQuery={hybridSearch.searchQuery}
        onSearchChange={hybridSearch.setSearchQuery}
        placeholder="Search model, code, operator, remarks..."
        defaultOpen={true}
        variant="default"
        isLoading={isClientDataLoading || hybridSearch.isSyncing}
        searchStatusHint={
          hybridSearch.isSearchActive
            ? hybridSearch.isSyncing
              ? "Syncing..."
              : `${renderedTotalCount} ${renderedTotalCount === 1 ? "log" : "logs"}`
            : undefined
        }
        activeFilterCount={logsActiveFilterCount}
        onResetFilters={handleResetLogsFilters}
        actionsPosition="top-mobile"
        actions={
          <SegmentedToggle<"machine" | "client" | "operator">
            value={logsViewMode}
            onChange={(mode) => handleSubTabClick(mode)}
            layoutIdPrefix="running-logs-view"
            tone="brand"
            size="sm"
            ariaLabel="Daily running logs view switcher"
            className="max-w-full"
            itemClassName="min-h-[44px] sm:min-h-[36px]"
            items={[
              { id: "machine", label: "Machine" },
              { id: "client", label: "Clients" },
              { id: "operator", label: "Operator" },
            ]}
          />
        }
      >
        <MotionDirectionalContent
          activeKey={logsViewMode}
          index={logsViewMode === "operator" ? 2 : logsViewMode === "client" ? 1 : 0}
          distance={10}
        >
        <div className="space-y-3">
                {logsViewMode === "client" ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <ClientSelect
                        label="Select Client"
                        count={allClientsList.length}
                        value={activeClientId}
                        onChange={(val, clientObj) => {
                          const nextId = clientObj?.id || val;
                          setLogsSelectedClientId(nextId);
                          setLogsSelectedSite("");
                          setLogsSelectedClientMachineId("all");
                          handleFilterChange({
                            view: "client",
                            client: nextId,
                            machine: "all",
                            site: "all",
                            page: 1,
                          });
                        }}
                        clients={allClientsList}
                        placeholder="Select Client..."
                        triggerClassName={FILTER_DROPDOWN_TRIGGER_CLASS}
                      />
                    </div>

                    <div>
                      <SearchableSelect
                        label="Select Location"
                        count={dbSites.length}
                        value={effectiveSelectedSite}
                        onChange={(val) => {
                          const nextSite = !val || val === "all" ? "" : val;
                          setLogsSelectedSite(nextSite);
                          handleFilterChange({ site: nextSite || "all", page: 1 });
                        }}
                        options={[
                          { value: "all", label: "All Sites & Locations" },
                          ...dbSites.map((s) => ({
                            value: s.id,
                            label: formatSiteDropdownLabel(s),
                            description: (s as any).address_full || s.city,
                          })),
                        ]}
                        triggerClassName={FILTER_DROPDOWN_TRIGGER_CLASS}
                      />
                    </div>

                    <div>
                      <MachineSelect
                        label="Select Machine"
                        count={clientMachines.length}
                        value={effectiveSelectedClientMachineId}
                        onChange={(mId) => {
                          const next = mId || "all";
                          setLogsSelectedClientMachineId(next);
                          handleFilterChange({ machine: next, page: 1 });
                        }}
                        machines={clientMachines}
                        allowAll={true}
                        allLabel="All Machines"
                        triggerClassName={FILTER_DROPDOWN_TRIGGER_CLASS}
                      />
                    </div>

                    <div>
                      <CustomDatePicker
                        selectionMode="month-or-range"
                        activeMode={logsSelectedMonth === "custom" ? "range" : "month"}
                        monthValue={logsSelectedMonth === "custom" ? undefined : logsSelectedMonth}
                        rangeValue={{
                          startDate: logsCustomStartDate,
                          endDate: logsCustomEndDate,
                        }}
                        allowAllMonths={true}
                        allowAnyPast={true}
                        allowAnyFuture={true}
                        onMonthChange={(nextMonth) => {
                          setLogsSelectedMonth(nextMonth);
                          setLogsCustomStartDate("");
                          setLogsCustomEndDate("");
                          handleFilterChange({
                            month: nextMonth,
                            start: "",
                            end: "",
                            page: 1,
                          });
                        }}
                        onRangeChange={({ startDate, endDate }) => {
                          if (startDate && endDate) {
                            setLogsSelectedMonth("custom");
                            setLogsCustomStartDate(startDate);
                            setLogsCustomEndDate(endDate);
                            handleFilterChange({
                              month: "custom",
                              start: startDate,
                              end: endDate,
                              page: 1,
                            });
                          } else {
                            const curMonth = getCurrentMonthValue();
                            setLogsSelectedMonth(curMonth);
                            setLogsCustomStartDate("");
                            setLogsCustomEndDate("");
                            handleFilterChange({
                              month: curMonth,
                              start: "",
                              end: "",
                              page: 1,
                            });
                          }
                        }}
                        label="Select Period"
                        ariaLabel="Select Period"
                        align="right"
                        triggerClassName={FILTER_DROPDOWN_TRIGGER_CLASS}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      {logsViewMode === "machine" && (
                        <MachineSelect
                          label="Select Machine"
                          count={orderedMachines.length}
                          value={activeMachineId}
                          onChange={(mId) => {
                            setLogsSelectedMachineId(mId);
                            handleFilterChange({ machine: mId, page: 1 });
                          }}
                          machines={orderedMachines}
                          triggerClassName={FILTER_DROPDOWN_TRIGGER_CLASS}
                        />
                      )}

                      {logsViewMode === "operator" && (
                        <UserSelect
                          label="Select Operator"
                          placeholder="Search or select operator..."
                          count={orderedOperators.length}
                          value={activeOperatorId}
                          onChange={(opId) => {
                            setLogsSelectedOperatorId(opId);
                            handleFilterChange({ operator: opId, page: 1 });
                          }}
                          users={orderedOperators}
                          triggerClassName={FILTER_DROPDOWN_TRIGGER_CLASS}
                        />
                      )}
                    </div>

                    <div>
                      <CustomDatePicker
                        selectionMode="month-or-range"
                        activeMode={logsSelectedMonth === "custom" ? "range" : "month"}
                        monthValue={logsSelectedMonth === "custom" ? undefined : logsSelectedMonth}
                        rangeValue={{
                          startDate: logsCustomStartDate,
                          endDate: logsCustomEndDate,
                        }}
                        allowAllMonths={true}
                        allowAnyPast={true}
                        allowAnyFuture={true}
                        onMonthChange={(nextMonth) => {
                          setLogsSelectedMonth(nextMonth);
                          setLogsCustomStartDate("");
                          setLogsCustomEndDate("");
                          handleFilterChange({
                            month: nextMonth,
                            start: "",
                            end: "",
                            page: 1,
                          });
                        }}
                        onRangeChange={({ startDate, endDate }) => {
                          if (startDate && endDate) {
                            setLogsSelectedMonth("custom");
                            setLogsCustomStartDate(startDate);
                            setLogsCustomEndDate(endDate);
                            handleFilterChange({
                              month: "custom",
                              start: startDate,
                              end: endDate,
                              page: 1,
                            });
                          } else {
                            const curMonth = getCurrentMonthValue();
                            setLogsSelectedMonth(curMonth);
                            setLogsCustomStartDate("");
                            setLogsCustomEndDate("");
                            handleFilterChange({
                              month: curMonth,
                              start: "",
                              end: "",
                              page: 1,
                            });
                          }
                        }}
                        label="Select Period"
                        ariaLabel="Select Period"
                        align="right"
                        triggerClassName={FILTER_DROPDOWN_TRIGGER_CLASS}
                      />
                    </div>
                  </div>
                )}

                {/* Mobile Sort Strip (100% Web-Mobile Parity with Native Sort Filter) */}
                <div className="flex sm:hidden flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--color-hairline)]">
                  <span className="text-[11px] font-semibold text-[var(--color-mute)] mr-1">Sort:</span>
                  {[
                    { id: "date-desc", label: "Newest First" },
                    { id: "date-asc", label: "Oldest First" },
                    { id: "hours-desc", label: "Highest Hours" },
                  ].map((opt) => {
                    const active = (activeSort || "date-desc") === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSortChange(opt.id)}
                        className={`min-h-[44px] px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                          active
                            ? "bg-sky-700 text-white border-sky-700"
                            : "bg-[var(--color-canvas)] text-[var(--color-ink)] border-[var(--color-hairline)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
        </div>
        </MotionDirectionalContent>
      </FilterToolbar>

      {/* SUB-VIEW HEADER CARDS & LOGS FEED (SMOOTH DIRECTIONAL GLIDE) */}
      <MotionDirectionalContent
        activeKey={logsViewMode}
        index={logsViewMode === "operator" ? 2 : logsViewMode === "client" ? 1 : 0}
        distance={16}
        className="space-y-3.5 sm:space-y-4"
      >
      {/* SUB-VIEW HEADER CARDS (INDEPENDENT LOADING STATES) */}
      {logsViewMode === "machine" && (
        isClientDataLoading && !activeMachineObj ? (
          <OperationsSubViewCardSkeleton />
        ) : activeMachineObj ? (
          <OperationsMachineView
            machine={activeMachineObj}
            isExpanded={isMachineSummaryExpanded}
            onToggleExpand={() => setIsMachineSummaryExpanded((prev) => !prev)}
            totalFilteredRunHours={totalFilteredRunHours}
            totalFilteredBreakdowns={totalFilteredBreakdowns}
            onOpenHistoryModal={handleOpenHistoryModal}
          />
        ) : null
      )}

      {logsViewMode === "client" && (
        isClientDataLoading && !activeClientName ? (
          <OperationsSubViewCardSkeleton />
        ) : activeClientName ? (
          <OperationsClientView
            activeClient={activeClient}
            activeClientName={activeClientName}
            clientMachines={clientMachines}
            clientAddress={clientAddress}
            clientMobile={clientMobile}
            clientEmail={clientEmail}
            displayWorkingDays={displayWorkingDays}
            selectedMonthLabel={selectedMonthLabel}
            isExpanded={isClientSummaryExpanded}
            onToggleExpand={handleToggleClientExpand}
            isLoadingLogs={isClientDataLoading || isClientLogsLoading}
            totalFilteredRunHours={totalFilteredRunHours}
            totalFilteredOtHours={totalFilteredOtHours}
            totalFilteredWorkingHours={totalFilteredWorkingHours}
            totalFilteredBreakdowns={totalFilteredBreakdowns}
            totalMatchingLogs={totalMatchingLogs}
          />
        ) : null
      )}

      {logsViewMode === "operator" && (
        isClientDataLoading && !activeOperatorName ? (
          <OperationsSubViewCardSkeleton />
        ) : activeOperatorName ? (
          <OperationsOperatorView
            activeOperatorObj={activeOperatorObj}
            activeOperatorName={activeOperatorName}
            isExpanded={isOperatorSummaryExpanded}
            onToggleExpand={() => setIsOperatorSummaryExpanded((prev) => !prev)}
            totalFilteredRunHours={totalFilteredRunHours}
            totalFilteredOtHours={totalFilteredOtHours}
            totalFilteredBreakdowns={totalFilteredBreakdowns}
            totalMatchingLogs={totalMatchingLogs}
          />
        ) : null
      )}

      {/* DESKTOP LOGS TABLE & MOBILE TOUCH CARDS (or Error State on Failed Fetch) */}
      {(logsLoadError && renderedLogs.length > 0) || hybridSearch.searchError ? (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-rose-500/20 bg-rose-500/5 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle size={14} className="shrink-0" />
            <span className="truncate">{hybridSearch.searchError || logsLoadError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (hybridSearch.searchError) {
                hybridSearch.retrySearch();
              } else {
                handleNormalizedFilterChange({}, true);
              }
            }}
            className="font-semibold underline hover:no-underline cursor-pointer text-xs shrink-0"
          >
            Retry
          </button>
        </div>
      ) : null}

      {logsLoadError && renderedLogs.length === 0 && !renderedTablePending ? (
        <ErrorState
          title="Unable to Load Running Logs"
          description={logsLoadError}
          onRetry={() => handleNormalizedFilterChange({}, true)}
        />
      ) : (
        <>
          <OperationsLogsTable
            logs={renderedLogs}
            logsViewMode={logsViewMode}
            selectedMachineId={logsViewMode === "client" ? effectiveSelectedClientMachineId : activeMachineId}
            clientMachines={clientMachines}
            isPending={renderedTablePending}
            currentPage={currentCurrentPage}
            logsPageSize={currentLogsPageSize}
            totalMatchingLogs={renderedTotalCount}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            onOpenConflictModal={handleOpenConflictModal}
            currentSort={activeSort}
            onSortChange={handleSortChange}
            searchTerm={hybridSearch.searchQuery}
          />

          {/* MOBILE TOUCH CARDS */}
          <OperationsLogsMobileList
            logs={renderedLogs}
            logsViewMode={logsViewMode}
            selectedMachineId={logsViewMode === "client" ? effectiveSelectedClientMachineId : activeMachineId}
            clientMachines={clientMachines}
            isPending={renderedTablePending}
            currentPage={currentCurrentPage}
            logsPageSize={currentLogsPageSize}
            totalMatchingLogs={renderedTotalCount}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            onOpenConflictModal={handleOpenConflictModal}
            mobileLogsList={hybridSearch.isSearchActive ? renderedLogs : mobileLogsList}
            isLoadingMoreMobile={isLoadingMoreMobile}
            mobileHasMore={hybridSearch.isSearchActive ? false : mobileHasMore}
            loadMoreMobileError={loadMoreMobileError}
            onMobileRetry={handleMobileRetry}
            mobileSentinelRef={mobileSentinelRef}
            searchTerm={hybridSearch.searchQuery}
          />
        </>
      )}
      </MotionDirectionalContent>

      {/* DYNAMIC ON-DEMAND MODALS */}
      {showMachineHistoryModal && activeMachineObj && (
        <MachineHistoryQuickModal
          machine={activeMachineObj as any}
          open={showMachineHistoryModal}
          onClose={() => setShowMachineHistoryModal(false)}
        />
      )}

      {printModalMounted && (
        <PrintableSupervisorLogsModal
          open={showSupervisorPrintModal}
          onClose={() => setShowSupervisorPrintModal(false)}
          origin={printOrigin}
          logs={renderedLogs}
          totalLogsCount={renderedTotalCount}
          preloadedSummary={{
            totalRunHours: totalFilteredRunHours,
            totalOtHours: totalFilteredOtHours,
            totalWorkingHours: totalFilteredWorkingHours,
            totalBreakdowns: totalFilteredBreakdowns,
            loggedDaysCount,
          }}
          user={user!}
          viewMode={logsViewMode}
          selectedEntityId={
            logsViewMode === "machine"
              ? activeMachineId
              : logsViewMode === "client"
              ? activeClientId
              : activeOperatorId
          }
          selectedEntityName={
            logsViewMode === "machine"
              ? activeMachineObj?.machine_name || "Machine"
              : logsViewMode === "client"
              ? activeClientName
              : activeOperatorName
          }
          selectedClientId={activeClientId}
          selectedClientName={activeClientName}
          selectedClientRecord={activeClient}
          selectedMachineId={activeMachineId}
          selectedOperatorId={activeOperatorId}
          selectedOperatorRecord={activeOperatorObj}
          selectedMonthValue={logsSelectedMonth}
          selectedSite={effectiveSelectedSite}
          selectedSiteRecord={
            logsViewMode === "client" && effectiveSelectedSite !== "all"
              ? dbSites.find((s) => s.id === effectiveSelectedSite) || null
              : null
          }
          selectedClientMachineId={effectiveSelectedClientMachineId}
          machines={currentMachines}
          clientSites={clientSites}
          clientMachines={clientMachines}
          customStartDate={logsCustomStartDate}
          customEndDate={logsCustomEndDate}
          search={hybridSearch.searchQuery}
          sort={activeSort === "date-desc" ? "date-desc" : "date-asc"}
        />
      )}

      {showConflictModal && selectedConflictLog && (
        <ConflictResolutionModal
          isOpen={true}
          onClose={() => {
            setShowConflictModal(false);
            setSelectedConflictLog(null);
          }}
          onSuccess={(action, adjustedEndTime) => {
            setActiveLogs((prev) =>
              prev.map((l) =>
                  l.id === selectedConflictLog.id
                    ? {
                        ...l,
                        conflict_status: action === "adjust" ? "adjusted" : "acknowledged",
                        ...(action === "adjust" && adjustedEndTime ? { end_time: adjustedEndTime } : {}),
                      }
                    : l
              )
            );
            queryCacheRef.current.clear();
            setShowConflictModal(false);
            setSelectedConflictLog(null);
          }}
          log={selectedConflictLog}
        />
      )}
    </div>
  );
});

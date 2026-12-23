"use client";

import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import {
  Download,
  ChevronRight,
  RotateCcw,
  MapPin,
  Phone,
} from "lucide-react";
import {
  AnimatedUsers,
  AnimatedUserCheck,
  AnimatedUserX,
  AnimatedClock,
  AnimatedCalendarCheck,
} from "@/components/ui/animated-icons";
import {
  PageHeader,
  Button,
  FilterToolbar,
  FilterDropdown,
  FilterChips,
  EmptyState,
  ErrorState,
  MonthSelect,
  useToast,
  highlightText,
  AttendanceTableSkeletonRows,
  AttendanceMobileCardSkeleton,
} from "@/components/ui";
import { AnimatedCounter } from "@/components/ui/Motion";
import { getAttendanceSummaryAction, getAttendanceExportAction } from "@/app/actions/attendance";
import type { AttendanceSummaryResult, AttendanceEmployee, AttendanceKpis } from "@/lib/data/attendance/attendance-summary";
import { DEFAULT_SEARCH_DEBOUNCE_MS, mergeHybridSearchDisplay } from "@reachinternational/utils";
import { useRegisterPageActions } from "@/components/layout/PageActionContext";
import type { UserRole } from "@reachinternational/types";
import {
  AttendanceKPIStrip,
  AttendanceDesktopTable,
  AttendanceMobileCard,
} from "@/components/attendance";

function useAbortableQuery() {
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const begin = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seqId = ++seqRef.current;
    return { controller, seqId };
  }, []);

  const isCurrent = useCallback((seqId: number) => seqId === seqRef.current, []);

  return { begin, isCurrent };
}

interface AttendanceClientProps {
  initialData: AttendanceSummaryResult;
  currentMonth: string; // "2026-09"
  currentPage: number;
  userRole: UserRole;
  loadError?: string | null;
}

function formatMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function extractAttendanceSearchFields(emp: AttendanceEmployee) {
  return [emp.full_name, emp.phone, emp.role, emp.city, emp.state, emp.status];
}

function getInitials(name: string): string {
  if (!name) return "OP";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function AttendanceClient({
  initialData,
  currentMonth: initialMonth,
  currentPage: initialPage,
  loadError = null,
}: AttendanceClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  // Active filter state hydrated from searchParams
  const [activeMonth, setActiveMonth] = useState<string>(
    searchParams.get("month") || initialMonth
  );
  const initialUrlSearch = searchParams.get("search") || "";
  const [searchQuery, setSearchQuery] = useState<string>(initialUrlSearch);
  const [committedSearch, setCommittedSearch] = useState<string>(initialUrlSearch);
  const [statusFilter, setStatusFilter] = useState<string>(
    searchParams.get("status") || "all"
  );
  const [overtimeFilter, setOvertimeFilter] = useState<string>(
    searchParams.get("overtime") || "all"
  );
  const [stateFilter, setStateFilter] = useState<string>(
    searchParams.get("state") || "all"
  );
  const [sortByFilter, setSortByFilter] = useState<string>(
    searchParams.get("sortBy") || "name_asc"
  );

  // Paginated data state
  const [displayedRows, setDisplayedRows] = useState<AttendanceEmployee[]>(
    initialData.rows || []
  );
  const [totalCount, setTotalCount] = useState<number>(initialData.total || 0);
  const [currentKpis, setCurrentKpis] = useState<AttendanceKpis>(
    initialData.kpis || {
      totalEmployees: 0,
      presentCount: 0,
      absentCount: 0,
      halfDayCount: 0,
      totalWorkedMinutes: 0,
      totalOtMinutes: 0,
    }
  );
  const [scheduledDaysCount, setScheduledDaysCount] = useState<number>(
    initialData.scheduledDays || 0
  );
  const [currentPageNum, setCurrentPageNum] = useState<number>(initialPage);

  // Loading states: NO full-screen blur. Skeletons only in list containers.
  const [isQueryLoading, setIsQueryLoading] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [hasMore, setHasMore] = useState<boolean>(
    (initialData.rows?.length || 0) < (initialData.total || 0)
  );
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [activeLoadError, setActiveLoadError] = useState<string | null>(loadError);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const { begin: beginAbortableQuery, isCurrent: isCurrentQuerySeq } =
    useAbortableQuery();
  const [seenAttendancePool, setSeenAttendancePool] = useState<AttendanceEmployee[]>(
    initialData.rows || []
  );

  useEffect(() => {
    if (!displayedRows.length) return;
    setSeenAttendancePool((prev) => {
      const map = new Map<string, AttendanceEmployee>();
      for (const item of displayedRows) map.set(item.employee_id, item);
      for (const item of prev) {
        if (map.size >= 1000) break;
        if (!map.has(item.employee_id)) map.set(item.employee_id, item);
      }
      return Array.from(map.values());
    });
  }, [displayedRows]);

  // Synchronize state when server props update
  useEffect(() => {
    setDisplayedRows(initialData.rows || []);
    setTotalCount(initialData.total || 0);
    setCurrentKpis(initialData.kpis);
    setScheduledDaysCount(initialData.scheduledDays || 0);
    setHasMore((initialData.rows?.length || 0) < (initialData.total || 0));
    setCurrentPageNum(initialPage);
    setActiveLoadError(loadError);
  }, [initialData, initialPage, initialUrlSearch, loadError]);

  // Execute abortable server query across the database
  const executeQuery = useCallback(
    async (params: {
      month?: string;
      search?: string;
      status?: string;
      overtime?: string;
      state?: string;
      sortBy?: string;
    }) => {
      const targetMonth = params.month !== undefined ? params.month : activeMonth;
      const targetSearch = params.search !== undefined ? params.search : searchQuery;
      const targetStatus = params.status !== undefined ? params.status : statusFilter;
      const targetOvertime = params.overtime !== undefined ? params.overtime : overtimeFilter;
      const targetState = params.state !== undefined ? params.state : stateFilter;
      const targetSortBy = params.sortBy !== undefined ? params.sortBy : sortByFilter;

      if (
        (params.month !== undefined && params.month !== activeMonth) ||
        (params.status !== undefined && params.status !== statusFilter) ||
        (params.overtime !== undefined && params.overtime !== overtimeFilter) ||
        (params.state !== undefined && params.state !== stateFilter)
      ) {
        setSeenAttendancePool([]);
      }

      const { controller, seqId } = beginAbortableQuery();

      setIsQueryLoading(true);
      setLoadMoreError(null);
      setActiveLoadError(null);

      // Synchronize URL parameters seamlessly via replaceState (no page reload, no full blur)
      const urlParams = new URLSearchParams();
      if (targetMonth) urlParams.set("month", targetMonth);
      if (targetStatus && targetStatus !== "all") urlParams.set("status", targetStatus);
      if (targetOvertime && targetOvertime !== "all") urlParams.set("overtime", targetOvertime);
      if (targetState && targetState !== "all") urlParams.set("state", targetState);
      if (targetSortBy && targetSortBy !== "name_asc") urlParams.set("sortBy", targetSortBy);
      if (targetSearch.trim()) urlParams.set("search", targetSearch.trim());

      const qs = urlParams.toString();
      const nextUrl = `${pathname}${qs ? `?${qs}` : ""}`;
      window.history.replaceState(null, "", nextUrl);

      try {
        const [y, m] = targetMonth.split("-").map(Number);
        const apiParams = new URLSearchParams({
          year: String(y),
          month: String(m),
          page: "1",
          pageSize: "25",
        });
        if (targetSearch.trim()) apiParams.set("search", targetSearch.trim());
        if (targetStatus && targetStatus !== "all") apiParams.set("status", targetStatus);
        if (targetOvertime && targetOvertime !== "all") apiParams.set("overtime", targetOvertime);
        if (targetState && targetState !== "all") apiParams.set("state", targetState);
        if (targetSortBy && targetSortBy !== "name_asc") apiParams.set("sortBy", targetSortBy);

        const response = await fetch(`/api/search/attendance?${apiParams.toString()}`, {
          method: "GET",
          signal: controller.signal,
          headers: { Accept: "application/json" },
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error(`Attendance search failed (${response.status})`);
        }

        const res = (await response.json()) as AttendanceSummaryResult;
        if (controller.signal.aborted || !isCurrentQuerySeq(seqId)) return;

        if (res) {
          const nextRows = res.rows || [];
          setDisplayedRows(nextRows);
          setCommittedSearch(targetSearch.trim());
          setTotalCount(res.total || 0);
          setCurrentKpis(
            res.kpis || {
              totalEmployees: 0,
              presentCount: 0,
              absentCount: 0,
              halfDayCount: 0,
              totalWorkedMinutes: 0,
              totalOtMinutes: 0,
            }
          );
          setScheduledDaysCount(res.scheduledDays || 0);
          setCurrentPageNum(1);
          setHasMore(nextRows.length < (res.total || 0));
        }
      } catch (err: unknown) {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError");
        if (!isAbort && isCurrentQuerySeq(seqId)) {
          console.error("Failed to query attendance:", err);
          const msg = err instanceof Error ? err.message : "Failed to load records";
          setActiveLoadError(msg);
          toast("error", msg);
        }
      } finally {
        if (!controller.signal.aborted && isCurrentQuerySeq(seqId)) {
          setIsQueryLoading(false);
        }
      }
    },
    [
      activeMonth,
      searchQuery,
      statusFilter,
      overtimeFilter,
      stateFilter,
      sortByFilter,
      pathname,
      toast,
      beginAbortableQuery,
      isCurrentQuerySeq,
    ]
  );

  // Hybrid debounced search input handler (0ms local match + 250ms abortable server sync)
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  const handleSearchChange = useCallback(
    (newQuery: string) => {
      setSearchQuery(newQuery);
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      if (!newQuery.trim()) {
        executeQuery({ search: "" });
        return;
      }
      searchTimerRef.current = setTimeout(() => {
        executeQuery({ search: newQuery });
      }, DEFAULT_SEARCH_DEBOUNCE_MS);
    },
    [executeQuery]
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    executeQuery({ search: searchQuery });
  };

  // Month navigation handler
  const handleMonthChange = useCallback(
    (newMonth: string) => {
      setActiveMonth(newMonth);
      executeQuery({ month: newMonth });
    },
    [executeQuery]
  );

  // Status filter change
  const handleStatusFilterChange = useCallback(
    (newStatus: string) => {
      setStatusFilter(newStatus);
      executeQuery({ status: newStatus });
    },
    [executeQuery]
  );

  // Overtime filter change
  const handleOvertimeFilterChange = useCallback(
    (newOvertime: string) => {
      setOvertimeFilter(newOvertime);
      executeQuery({ overtime: newOvertime });
    },
    [executeQuery]
  );

  // State filter change
  const handleStateFilterChange = useCallback(
    (newState: string) => {
      setStateFilter(newState);
      executeQuery({ state: newState });
    },
    [executeQuery]
  );

  // Sort filter change
  const handleSortByFilterChange = useCallback(
    (newSortBy: string) => {
      setSortByFilter(newSortBy);
      executeQuery({ sortBy: newSortBy });
    },
    [executeQuery]
  );

  // Reset all filters
  const resetFilters = () => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    setSearchQuery("");
    setCommittedSearch("");
    setStatusFilter("all");
    setOvertimeFilter("all");
    setStateFilter("all");
    setSortByFilter("name_asc");
    executeQuery({
      search: "",
      status: "all",
      overtime: "all",
      state: "all",
      sortBy: "name_asc",
    });
  };

  const hasServerSyncForCurrent =
    searchQuery.trim().length > 0 &&
    committedSearch.trim().toLowerCase() === searchQuery.trim().toLowerCase();

  const hybridAttendance = useMemo(
    () =>
      mergeHybridSearchDisplay({
        localQuery: searchQuery,
        committedQuery: committedSearch,
        baseItems: displayedRows,
        cachedPool: seenAttendancePool,
        serverItems: hasServerSyncForCurrent ? displayedRows : null,
        serverQuery: hasServerSyncForCurrent ? committedSearch : null,
        extractSearchFields: extractAttendanceSearchFields,
        getId: (e) => e.employee_id,
      }),
    [searchQuery, committedSearch, displayedRows, seenAttendancePool, hasServerSyncForCurrent]
  );

  const renderedRows = hybridAttendance.displayItems;
  const isTypingPendingSync =
    hybridAttendance.isSearchActive && searchQuery.trim() !== committedSearch.trim();
  const isAwaitingFirstSearchHit =
    hybridAttendance.isSearchActive &&
    renderedRows.length === 0 &&
    (isQueryLoading || isTypingPendingSync);
  const tableIsQueryLoading = hybridAttendance.isSearchActive
    ? isAwaitingFirstSearchHit
    : isQueryLoading;
  const activeDisplayTotal = hasServerSyncForCurrent
    ? totalCount
    : hybridAttendance.isSearchActive
    ? renderedRows.length
    : totalCount;

  // Infinite Scroll Handler (Loads next 25-item chunk in the background)
  const isFetchingRef = useRef(false);
  const handleLoadMore = useCallback(async () => {
    if (isFetchingRef.current || !hasMore || isLoadingMore || isQueryLoading) return;
    isFetchingRef.current = true;
    setIsLoadingMore(true);
    setLoadMoreError(null);

    const nextPage = currentPageNum + 1;
    try {
      const [y, m] = activeMonth.split("-").map(Number);
      const res = await getAttendanceSummaryAction(y, m, {
        search: searchQuery.trim() || null,
        status: statusFilter !== "all" ? statusFilter : null,
        overtime: overtimeFilter !== "all" ? overtimeFilter : null,
        state: stateFilter !== "all" ? stateFilter : null,
        sortBy: sortByFilter !== "name_asc" ? sortByFilter : null,
        page: nextPage,
        pageSize: 25,
      });

      if (res && res.rows) {
        setDisplayedRows((prev) => {
          const existingIds = new Set(prev.map((r) => r.employee_id));
          const fresh = res.rows.filter((r) => !existingIds.has(r.employee_id));
          const combined = [...prev, ...fresh];
          setHasMore(combined.length < res.total);
          return combined;
        });
        setCurrentPageNum(nextPage);
      }
    } catch (err: any) {
      console.error("Failed to load more attendance records:", err);
      setLoadMoreError("Failed to load more records. Click to retry.");
    } finally {
      setIsLoadingMore(false);
      isFetchingRef.current = false;
    }
  }, [hasMore, isLoadingMore, isQueryLoading, currentPageNum, activeMonth, searchQuery, statusFilter, overtimeFilter, stateFilter, sortByFilter]);

  // Sentinel IntersectionObserver for smooth infinite scroll
  const desktopSentinelRef = useRef<HTMLTableRowElement>(null);
  const mobileSentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const desktopSentinel = desktopSentinelRef.current;
    const mobileSentinel = mobileSentinelRef.current;
    if (!desktopSentinel && !mobileSentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first && first.isIntersecting) {
          handleLoadMore();
        }
      },
      { root: null, rootMargin: "300px", threshold: 0.1 }
    );

    if (desktopSentinel) observer.observe(desktopSentinel);
    if (mobileSentinel) observer.observe(mobileSentinel);

    return () => observer.disconnect();
  }, [handleLoadMore, displayedRows.length, hasMore]);

  // Browser Back / Forward popstate synchronization
  useEffect(() => {
    const handlePopState = () => {
      const currentParams = new URLSearchParams(window.location.search);
      const urlMonth = currentParams.get("month") || initialMonth;
      const urlSearch = currentParams.get("search") || "";
      const urlStatus = currentParams.get("status") || "all";
      const urlOvertime = currentParams.get("overtime") || "all";
      const urlState = currentParams.get("state") || "all";
      const urlSortBy = currentParams.get("sortBy") || "name_asc";

      setActiveMonth(urlMonth);
      setSearchQuery(urlSearch);
      setStatusFilter(urlStatus);
      setOvertimeFilter(urlOvertime);
      setStateFilter(urlState);
      setSortByFilter(urlSortBy);

      executeQuery({
        month: urlMonth,
        search: urlSearch,
        status: urlStatus,
        overtime: urlOvertime,
        state: urlState,
        sortBy: urlSortBy,
      });
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [initialMonth, executeQuery]);

  const activeFilterCount =
    (statusFilter !== "all" && statusFilter !== "" ? 1 : 0) +
    (overtimeFilter !== "all" && overtimeFilter !== "" ? 1 : 0) +
    (stateFilter !== "all" && stateFilter !== "" ? 1 : 0) +
    (sortByFilter !== "name_asc" && sortByFilter !== "" ? 1 : 0) +
    (searchQuery.trim() !== "" ? 1 : 0);

  // Filter options definitions
  const statusOptions = useMemo(
    () => [
      { value: "all", label: "All Attendance" },
      { value: "present", label: "Present Only", dotColor: "bg-emerald-500" },
      { value: "absent", label: "Absent (0 Days)", dotColor: "bg-rose-500" },
      { value: "half_day", label: "Half Day", dotColor: "bg-amber-500" },
      { value: "has_absences", label: "Has Absences", dotColor: "bg-rose-400" },
      { value: "perfect", label: "Perfect (0 Absences)", dotColor: "bg-emerald-600" },
    ],
    []
  );

  const overtimeOptions = useMemo(
    () => [
      { value: "all", label: "All Overtime" },
      { value: "with_ot", label: "With Overtime (> 0h)", dotColor: "bg-amber-500" },
      { value: "no_ot", label: "No Overtime" },
    ],
    []
  );

  const stateOptions = useMemo(() => {
    const set = new Set<string>();
    displayedRows.forEach((r) => {
      if (r.state && r.state.trim()) set.add(r.state.trim());
    });
    ["Delhi", "Gujarat", "Karnataka", "Maharashtra"].forEach((s) => set.add(s));
    const sorted = Array.from(set).sort();
    return [
      { value: "all", label: "All States" },
      ...sorted.map((s) => ({ value: s, label: s })),
    ];
  }, [displayedRows]);

  const sortOptions = useMemo(
    () => [
      { value: "name_asc", label: "Name (A → Z)" },
      { value: "name_desc", label: "Name (Z → A)" },
      { value: "present_desc", label: "Most Present Days" },
      { value: "absent_desc", label: "Most Absent Days" },
      { value: "worked_desc", label: "Most Worked Hours" },
      { value: "ot_desc", label: "Most Overtime Hours" },
    ],
    []
  );

  // Active filter chips
  const filterChips = [
    ...(statusFilter && statusFilter !== "all"
      ? [
          {
            id: "status",
            label: "Attendance",
            valueLabel:
              {
                present: "Present",
                absent: "Absent",
                half_day: "Half Day",
                has_absences: "Has Absences",
                perfect: "Perfect",
              }[statusFilter] || statusFilter,
            onRemove: () => handleStatusFilterChange("all"),
          },
        ]
      : []),
    ...(overtimeFilter && overtimeFilter !== "all"
      ? [
          {
            id: "overtime",
            label: "Overtime",
            valueLabel:
              {
                with_ot: "With Overtime",
                no_ot: "No Overtime",
              }[overtimeFilter] || overtimeFilter,
            onRemove: () => handleOvertimeFilterChange("all"),
          },
        ]
      : []),
    ...(stateFilter && stateFilter !== "all"
      ? [
          {
            id: "state",
            label: "State",
            valueLabel: stateFilter,
            onRemove: () => handleStateFilterChange("all"),
          },
        ]
      : []),
    ...(sortByFilter && sortByFilter !== "name_asc"
      ? [
          {
            id: "sortBy",
            label: "Sort",
            valueLabel:
              {
                name_desc: "Name (Z → A)",
                present_desc: "Most Present",
                absent_desc: "Most Absent",
                worked_desc: "Most Worked",
                ot_desc: "Most Overtime",
              }[sortByFilter] || sortByFilter,
            onRemove: () => handleSortByFilterChange("name_asc"),
          },
        ]
      : []),
    ...(searchQuery.trim()
      ? [
          {
            id: "search",
            label: "Search",
            valueLabel: searchQuery.trim(),
            onRemove: () => {
              setSearchQuery("");
              executeQuery({ search: "" });
            },
          },
        ]
      : []),
  ];

  // Full-month unpaginated CSV export across whole dataset
  const handleExportCSV = useCallback(async () => {
    setIsExporting(true);
    try {
      const [y, m] = activeMonth.split("-").map(Number);
      const exportData = await getAttendanceExportAction(y, m, {
        search: searchQuery.trim() || null,
        status: statusFilter !== "all" ? statusFilter : null,
        overtime: overtimeFilter !== "all" ? overtimeFilter : null,
        state: stateFilter !== "all" ? stateFilter : null,
        sortBy: sortByFilter !== "name_asc" ? sortByFilter : null,
      });

      const exportRows = exportData?.rows || displayedRows;
      const headers = [
        "Employee Name",
        "Phone",
        "Role",
        "City",
        "State",
        "Scheduled Days",
        "Present Days",
        "Absent Days",
        "Half Days",
        "Worked Hours",
        "OT Hours",
        "Status",
      ];
      const csvRows = exportRows.map((emp) => [
        `"${emp.full_name.replace(/"/g, '""')}"`,
        `"${emp.phone || ""}"`,
        emp.role,
        `"${emp.city || ""}"`,
        `"${emp.state || ""}"`,
        emp.scheduled_days,
        Math.min(emp.present_days, emp.scheduled_days),
        emp.absent_days,
        emp.half_days,
        (emp.worked_minutes / 60).toFixed(1),
        (emp.overtime_minutes / 60).toFixed(1),
        emp.status,
      ]);
      const csvContent = [headers.join(","), ...csvRows.map((r) => r.join(","))].join("\n");
      const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute(
        "download",
        `Attendance_${activeMonth}_${new Date().toISOString().slice(0, 10)}.csv`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast("success", `Exported ${exportRows.length} attendance records to CSV`);
    } catch (err: any) {
      console.error("Export CSV error:", err);
      toast("error", "Failed to export CSV");
    } finally {
      setIsExporting(false);
    }
  }, [activeMonth, searchQuery, statusFilter, overtimeFilter, stateFilter, sortByFilter, displayedRows, toast]);

  useRegisterPageActions(
    useMemo(
      () => ({
        onExportCSV: handleExportCSV,
        onRefresh: () => router.refresh(),
      }),
      [handleExportCSV, router]
    )
  );

  return (
    <div className="flex flex-col gap-5 sm:gap-6 pb-24 md:pb-6">
      {/* 1. Canonical Desktop Page Header */}
      <PageHeader
        title="Attendance"
        breadcrumbs={[{ label: "Attendance" }]}
        actions={
          <div className="flex items-center gap-2">
            <MonthSelect
              value={activeMonth}
              onChange={handleMonthChange}
              disabled={isQueryLoading}
              showQuickNav
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportCSV}
              loading={isExporting}
              icon={<Download size={14} className="text-[var(--color-mute)]" />}
              className="h-9 px-3 text-xs font-semibold gap-1.5"
              title="Export Attendance CSV"
            >
              <span>{isExporting ? "Exporting..." : "Export CSV"}</span>
            </Button>
          </div>
        }
      />

      {/* Mobile Action Row (PageHeader hidden on mobile < md) */}
      <div className="flex md:hidden items-center justify-between gap-2">
        <MonthSelect
          value={activeMonth}
          onChange={handleMonthChange}
          disabled={isQueryLoading}
          showQuickNav
          compact
          className="flex-1"
        />
        <Button
          variant="secondary"
          size="sm"
          onClick={handleExportCSV}
          loading={isExporting}
          icon={<Download size={14} className="text-[var(--color-mute)]" />}
          className="h-11 px-3 text-xs font-semibold gap-1.5 shrink-0"
          title="Export CSV"
        >
          <span>{isExporting ? "..." : "Export"}</span>
        </Button>
      </div>

      {/* 2. Interactive KPI Cards Row (Click to filter) */}
      <AttendanceKPIStrip
        kpis={currentKpis}
        statusFilter={statusFilter}
        onStatusFilterChange={handleStatusFilterChange}
      />

      {/* 3. Scheduled Working Days Info Banner */}
      <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3 sm:p-3.5 shadow-xs text-xs sm:text-sm text-[var(--color-body)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-[var(--color-ink)]">
            Scheduled Working Days: {scheduledDaysCount}
          </span>
          <span className="text-[var(--color-mute)]"> (weekdays excluding Sundays)</span>
        </div>
        <div className="flex items-center gap-3 text-xs font-mono text-[var(--color-mute)]">
          <span>Worked: <strong className="text-[var(--color-ink)]">{formatMinutes(currentKpis.totalWorkedMinutes)}</strong></span>
          <span>•</span>
          <span>Overtime: <strong className="text-amber-600 dark:text-amber-400">{formatMinutes(currentKpis.totalOtMinutes)}</strong></span>
        </div>
      </div>

      {/* 4. Filter & Search Toolbar */}
      <div className="space-y-2">
        <FilterToolbar
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          onSubmitSearch={handleSearchSubmit}
          isLoading={isQueryLoading}
          searchStatusHint={
            hybridAttendance.isSearchActive
              ? isQueryLoading
                ? "Syncing..."
                : `${activeDisplayTotal} ${activeDisplayTotal === 1 ? "match" : "matches"}`
              : undefined
          }
          placeholder="Search by employee name, phone, or location..."
          activeFilterCount={activeFilterCount}
          onResetFilters={resetFilters}
          actions={
            <div className="text-xs text-[var(--color-mute)] px-2 whitespace-nowrap hidden sm:block">
              {activeDisplayTotal} employee{activeDisplayTotal !== 1 ? "s" : ""}
            </div>
          }
        >
          {/* Expandable Filter Controls Drawer */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 w-full">
            <FilterDropdown
              label="Attendance"
              value={statusFilter}
              onChange={handleStatusFilterChange}
              options={statusOptions}
            />
            <FilterDropdown
              label="Overtime"
              value={overtimeFilter}
              onChange={handleOvertimeFilterChange}
              options={overtimeOptions}
            />
            <FilterDropdown
              label="Location"
              value={stateFilter}
              onChange={handleStateFilterChange}
              options={stateOptions}
            />
            <FilterDropdown
              label="Sort By"
              value={sortByFilter}
              onChange={handleSortByFilterChange}
              options={sortOptions}
            />
          </div>
        </FilterToolbar>

        {/* Active Filter Chips */}
        {filterChips.length > 0 && (
          <FilterChips chips={filterChips} onClearAll={resetFilters} />
        )}
      </div>

      {/* 5. Error State or Desktop Table & Mobile Touch Cards */}
      {activeLoadError && renderedRows.length === 0 ? (
        <ErrorState
          title="Unable to Load Attendance"
          description={activeLoadError}
          onRetry={() => executeQuery({})}
        />
      ) : (
        <>
          <AttendanceDesktopTable
            displayedRows={renderedRows}
            isQueryLoading={tableIsQueryLoading}
            hasMore={hybridAttendance.isSearchActive ? hasServerSyncForCurrent && hasMore : hasMore}
            isLoadingMore={isLoadingMore}
            loadMoreError={loadMoreError}
            totalCount={activeDisplayTotal}
            activeMonth={activeMonth}
            searchQuery={searchQuery}
            statusFilter={statusFilter}
            overtimeFilter={overtimeFilter}
            stateFilter={stateFilter}
            activeFilterCount={activeFilterCount}
            onResetFilters={resetFilters}
            onLoadMore={handleLoadMore}
            desktopSentinelRef={desktopSentinelRef}
          />

          {/* 6. Mobile Touch Cards View (≤640px) */}
          <div className="block md:hidden space-y-3">
            {tableIsQueryLoading ? (
              <AttendanceMobileCardSkeleton count={4} />
            ) : renderedRows.length === 0 ? (
              <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-6">
                <EmptyState
                  icon={<AnimatedCalendarCheck size={28} />}
                  title="No attendance records found"
                  description="No records match your active search or filter."
                  action={
                    activeFilterCount > 0 ? (
                      <Button variant="secondary" size="sm" onClick={resetFilters}>
                        Clear Filters
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <>
                {renderedRows.map((emp) => (
                  <AttendanceMobileCard
                    key={emp.employee_id}
                    emp={emp}
                    activeMonth={activeMonth}
                    searchQuery={searchQuery}
                  />
                ))}

                {/* Infinite Scroll Mobile Sentinel */}
                {(hybridAttendance.isSearchActive ? hasServerSyncForCurrent && hasMore : hasMore) && (
                  <div ref={mobileSentinelRef} className="py-2">
                    {isLoadingMore && <AttendanceMobileCardSkeleton count={2} />}
                    {loadMoreError && (
                      <div className="text-center py-2">
                        <button
                          type="button"
                          onClick={handleLoadMore}
                          className="inline-flex items-center gap-1.5 text-xs text-rose-500 hover:underline font-medium cursor-pointer"
                        >
                          <RotateCcw size={12} />
                          <span>{loadMoreError}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {!tableIsQueryLoading && !hasMore && renderedRows.length > 0 && (
                  <div className="py-4 text-center text-xs text-[var(--color-mute)] flex items-center justify-center gap-3 select-none">
                    <div className="h-[1px] flex-1 bg-[var(--color-hairline)]" />
                    <span className="font-medium">All {activeDisplayTotal} attendance records loaded</span>
                    <div className="h-[1px] flex-1 bg-[var(--color-hairline)]" />
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

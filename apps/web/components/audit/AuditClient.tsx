"use client";

import { useState, useTransition, useCallback, useEffect, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Table";
import { EmptyState } from "@/components/ui/EmptyState";
import { Highlight } from "@/components/ui/Highlight";
import { ScrollArea } from "@/components/ui/scroll";
import { RotateCcw } from "lucide-react";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { getPaginatedAuditLogsAction } from "@/app/actions/audit";
import {
  AnimatedScrollText,
  AnimatedRotateCw,
  AnimatedEye,
  AnimatedUser,
  AnimatedWrench,
  AnimatedBuilding2,
  AnimatedUsers,
  AnimatedUserCheck,
  AnimatedShieldCheck,
  AnimatedActivity,
} from "@/components/ui/animated-icons";
import dynamic from "next/dynamic";
import { AuditKpis } from "./AuditKpis";
import { AuditFilters } from "./AuditFilters";

const AuditDetailDrawer = dynamic(
  () => import("./AuditDetailDrawer").then((mod) => mod.AuditDetailDrawer),
  { ssr: false }
);
import type { AuditLogWithUser } from "@/lib/types/database";
import type {
  AuditTab,
  AuditTabCounts,
  AuditLogQueryResult,
  DocumentViewVolumeAlert,
} from "@/lib/queries/audit-logs";
import { useHybridSearch } from "@/lib/hooks/useHybridSearch";

import { buildAuditModificationSummary } from "@reachinternational/utils";

function extractAuditLogSearchFields(log: AuditLogWithUser) {
  return [
    log.action,
    log.category,
    log.severity,
    log.actor_name,
    log.actor_role,
    log.user?.full_name,
    log.user?.email,
    log.user?.role,
    log.entity_type,
    log.entity_id,
    log.entity_name,
    log.machine_info?.machine_id,
    log.machine_info?.model,
    log.machine_info?.serial_number,
    log.client_info?.company_name,
    log.client_info?.client_id,
    buildAuditModificationSummary(log),
    log.ip_address,
  ];
}
import { AuditLogTable } from "./AuditLogTable";
import {
  AuditLogMobileCard,
  AuditLogMobileSkeletonList,
} from "./AuditLogMobileCard";

interface AuditClientProps {
  initialLogs: AuditLogWithUser[];
  totalCount: number;
  currentPage: number;
  totalPages: number;
  tabCounts: AuditTabCounts;
  activeTab: AuditTab;
  userRole?: string;
  volumeAlerts?: DocumentViewVolumeAlert[];
  initialParams: {
    tab?: string;
    search?: string;
    category?: string;
    severity?: string;
    role?: string;
    dateRange?: "all" | "today" | "7days" | "30days" | "custom";
    startDate?: string;
    endDate?: string;
  };
}

interface AuditTabDef {
  id: AuditTab;
  label: string;
  shortLabel?: string;
  description: string;
  icon: React.ComponentType<{ className?: string; size?: number }>;
  badgeColor: string;
}

const AUDIT_TABS: AuditTabDef[] = [
  {
    id: "machine",
    label: "Machines",
    description:
      "Tracks all machine equipment additions, specification edits, equipment deletions, status transitions, and hour meter (HMR) updates.",
    icon: AnimatedWrench,
    badgeColor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20",
  },
  {
    id: "assignments",
    label: "Operator & Supervisor Assignments",
    shortLabel: "Assignments",
    description:
      "Tracks which operator or supervisor was assigned to which machine, shift timings, assigner attribution (who assigned whom), and shift closures.",
    icon: AnimatedUsers,
    badgeColor: "bg-cyan-500/10 text-cyan-800 dark:text-cyan-400 border-cyan-500/20",
  },
  {
    id: "rentals",
    label: "Machine Rental & Client Allocations",
    shortLabel: "Rentals & Clients",
    description:
      "Tracks equipment assigned to or removed from client sites, machine rental agreements, dispatches, returns, lease extensions, and client records.",
    icon: AnimatedBuilding2,
    badgeColor: "bg-amber-500/10 text-amber-800 dark:text-amber-400 border-amber-500/20",
  },
  {
    id: "employees",
    label: "Employees",
    description:
      "Tracks employee account creation, profile edits, admin approvals, rejections, role upgrades, account activations, and deletions.",
    icon: AnimatedUserCheck,
    badgeColor: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/20",
  },
  {
    id: "auth",
    label: "Auth + Sign In / Out",
    shortLabel: "Auth Logs",
    description:
      "Tracks user sign-ins, sign-outs, failed login attempts, session expirations, and new user self-registrations.",
    icon: AnimatedShieldCheck,
    badgeColor: "bg-violet-500/10 text-violet-700 dark:text-violet-400 border-violet-500/20",
  },
  {
    id: "documents",
    label: "Documents & Statutory",
    shortLabel: "Documents",
    description:
      "Tracks document views, statutory Aadhaar & bank detail reveals, identity verification, and replacement approvals in compliance with Aadhaar Act & DPDP Act 2023.",
    icon: AnimatedEye,
    badgeColor: "bg-teal-500/10 text-teal-800 dark:text-teal-400 border-teal-500/20",
  },
  {
    id: "others",
    label: "Others",
    description:
      "Tracks daily running hour log operations, equipment breakdown complaints, system settings changes, security alerts, and cron job executions.",
    icon: AnimatedActivity,
    badgeColor: "bg-zinc-500/10 text-zinc-700 dark:text-zinc-400 border-zinc-500/20",
  },
  {
    id: "all",
    label: "All Activity",
    description:
      "Complete chronological enterprise audit stream across all operational modules, security events, and database mutations.",
    icon: AnimatedScrollText,
    badgeColor: "bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/20",
  },
];

export function AuditClient({
  initialLogs,
  totalCount,
  currentPage,
  totalPages,
  tabCounts,
  activeTab,
  userRole,
  volumeAlerts,
  initialParams,
}: AuditClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentSearch = searchParams.get("search") || "";
  const [isPending, startTransition] = useTransition();
  const isDesktop = useMediaQuery("(min-width: 641px)");

  const auditFilterScopeKey = `${activeTab}|${initialParams.category || ""}|${initialParams.severity || "all"}|${initialParams.role || "all"}|${initialParams.dateRange || "all"}|${initialParams.startDate || ""}|${initialParams.endDate || ""}`;

  const [auditBaseSnapshot, setAuditBaseSnapshot] = useState<{
    scopeKey: string;
    logs: AuditLogWithUser[];
  } | null>(() =>
    !currentSearch.trim()
      ? { scopeKey: auditFilterScopeKey, logs: initialLogs }
      : null
  );

  useEffect(() => {
    if (!currentSearch.trim()) {
      setAuditBaseSnapshot({
        scopeKey: auditFilterScopeKey,
        logs: initialLogs,
      });
    }
  }, [currentSearch, auditFilterScopeKey, initialLogs]);

  const activeAuditBaseSnapshot =
    auditBaseSnapshot?.scopeKey === auditFilterScopeKey
      ? auditBaseSnapshot
      : null;

  const fetchAuditSearchApi = useCallback(
    async (query: string, signal: AbortSignal) => {
      const apiParams = new URLSearchParams({
        tab: activeTab,
        search: query,
        page: "1",
        limit: "50",
      });
      if (initialParams.category) apiParams.set("category", initialParams.category);
      if (initialParams.severity && initialParams.severity !== "all") {
        apiParams.set("severity", initialParams.severity);
      }
      if (initialParams.role && initialParams.role !== "all") {
        apiParams.set("role", initialParams.role);
      }
      if (initialParams.dateRange && initialParams.dateRange !== "all") {
        apiParams.set("dateRange", initialParams.dateRange);
      }
      if (initialParams.startDate) apiParams.set("startDate", initialParams.startDate);
      if (initialParams.endDate) apiParams.set("endDate", initialParams.endDate);

      const response = await fetch(`/api/search/audit?${apiParams.toString()}`, {
        method: "GET",
        signal,
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`Audit search failed (${response.status})`);
      }
      const res = (await response.json()) as AuditLogQueryResult;
      const items = res.logs ?? [];
      return {
        items,
        totalCount: res.totalCount ?? items.length,
      };
    },
    [
      activeTab,
      initialParams.category,
      initialParams.severity,
      initialParams.role,
      initialParams.dateRange,
      initialParams.startDate,
      initialParams.endDate,
    ]
  );

  const [auditRestoredTotal, setAuditRestoredTotal] = useState<{
    scopeKey: string;
    totalCount: number;
  } | null>(null);
  const restoreAuditAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (restoreAuditAbortRef.current) restoreAuditAbortRef.current.abort();
    };
  }, []);

  const handleAuditSearchCommit = useCallback(
    (rawQuery: string) => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      const trimmed = rawQuery.trim();
      if (trimmed) {
        params.set("search", trimmed);
      } else {
        params.delete("search");
      }
      params.delete("page");
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `/audit?${qs}` : "/audit");

      // If page initially loaded under ?search=..., clearing back to "" restores unfiltered page 1
      if (!trimmed && !activeAuditBaseSnapshot) {
        if (restoreAuditAbortRef.current) restoreAuditAbortRef.current.abort();
        const controller = new AbortController();
        restoreAuditAbortRef.current = controller;
        void fetchAuditSearchApi("", controller.signal)
          .then((res) => {
            if (controller.signal.aborted) return;
            setAuditBaseSnapshot({
              scopeKey: auditFilterScopeKey,
              logs: res.items,
            });
            setAuditRestoredTotal({
              scopeKey: auditFilterScopeKey,
              totalCount: res.totalCount,
            });
            setMobileLogsList(res.items);
          })
          .catch(() => {
            // Abort / transient failure ignored
          });
      }
    },
    [activeAuditBaseSnapshot, auditFilterScopeKey, fetchAuditSearchApi]
  );

  // Selected log for slide-over detail drawer
  const [selectedLog, setSelectedLog] = useState<AuditLogWithUser | null>(null);

  // Mobile Infinite Scroll State (Chunk-by-chunk lazy loading)
  const [mobileLogsList, setMobileLogsList] = useState<AuditLogWithUser[]>(initialLogs);
  const [mobilePage, setMobilePage] = useState<number>(currentPage);
  const [mobileHasMore, setMobileHasMore] = useState<boolean>(currentPage < totalPages);
  const [isLoadingMoreMobile, setIsLoadingMoreMobile] = useState<boolean>(false);
  const [loadMoreMobileError, setLoadMoreMobileError] = useState<string | null>(null);
  const mobileSentinelRef = useRef<HTMLDivElement>(null);
  const isFetchingMobileRef = useRef<boolean>(false);

  useEffect(() => {
    setMobileLogsList(initialLogs);
    setMobilePage(currentPage);
    setMobileHasMore(currentPage < totalPages);
    setLoadMoreMobileError(null);
  }, [initialLogs, currentPage, totalPages]);

  const hybridAuditSearch = useHybridSearch<AuditLogWithUser>({
    baseItems: activeAuditBaseSnapshot ? activeAuditBaseSnapshot.logs : initialLogs,
    cachedPool: mobileLogsList,
    extractSearchFields: extractAuditLogSearchFields,
    getId: (l) => l.id,
    initialQuery: currentSearch,
    fetchServerSearch: fetchAuditSearchApi,
    onDebouncedCommit: handleAuditSearchCommit,
    filterKey: auditFilterScopeKey,
  });

  useEffect(() => {
    hybridAuditSearch.syncExternalQuery(currentSearch);
  }, [currentSearch, hybridAuditSearch.syncExternalQuery]);

  const displayedLogs = hybridAuditSearch.displayItems;
  const effectiveAuditTotalCount =
    auditRestoredTotal?.scopeKey === auditFilterScopeKey
      ? auditRestoredTotal.totalCount
      : totalCount;
  const displayedTotalCount = hybridAuditSearch.isSearchActive
    ? hybridAuditSearch.isShowingServerResults && hybridAuditSearch.serverTotalCount !== null
      ? hybridAuditSearch.serverTotalCount
      : displayedLogs.length
    : effectiveAuditTotalCount;
  const displayedMobileLogs = hybridAuditSearch.isSearchActive
    ? displayedLogs
    : mobileLogsList;

  const handleLoadMoreMobile = useCallback(async () => {
    if (isFetchingMobileRef.current || !mobileHasMore || isLoadingMoreMobile || isPending) return;
    isFetchingMobileRef.current = true;
    setIsLoadingMoreMobile(true);
    setLoadMoreMobileError(null);

    try {
      const nextPage = mobilePage + 1;
      const res = await getPaginatedAuditLogsAction({
        tab: activeTab,
        search: searchParams.get("search") || undefined,
        category: searchParams.get("category") || undefined,
        severity: searchParams.get("severity") || undefined,
        role: searchParams.get("role") || undefined,
        dateRange: (searchParams.get("dateRange") as any) || undefined,
        startDate: searchParams.get("startDate") || undefined,
        endDate: searchParams.get("endDate") || undefined,
        page: nextPage,
        limit: 25,
      });

      if (res.success && res.data) {
        const { logs: nextLogs, totalPages: fetchedTotalPages } = res.data;
        setMobileLogsList((prev) => {
          const existingIds = new Set(prev.map((l) => l.id));
          const fresh = nextLogs.filter((l) => !existingIds.has(l.id));
          return [...prev, ...fresh];
        });
        setMobilePage(nextPage);
        setMobileHasMore(nextPage < fetchedTotalPages);
      } else {
        setLoadMoreMobileError(res.error || "Failed to load more audit logs.");
      }
    } catch (err: any) {
      setLoadMoreMobileError(err?.message || "Failed to load more audit logs.");
    } finally {
      setIsLoadingMoreMobile(false);
      isFetchingMobileRef.current = false;
    }
  }, [
    mobileHasMore,
    isLoadingMoreMobile,
    isPending,
    mobilePage,
    activeTab,
    searchParams,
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

  // Sync URL query params with transitions
  const handleFilterChange = (updates: Record<string, string | number | undefined>) => {
    const current = new URLSearchParams(Array.from(searchParams.entries()));

    Object.entries(updates).forEach(([key, val]) => {
      if (val === undefined || val === "" || (key !== "tab" && val === "all")) {
        current.delete(key);
      } else {
        current.set(key, String(val));
      }
    });

    // Reset pagination when modifying filters, unless page was explicitly passed
    if (!("page" in updates)) {
      current.delete("page");
    }

    startTransition(() => {
      router.replace(`/audit?${current.toString()}`, { scroll: false });
    });
  };

  // Sync on browser Back / Forward
  useEffect(() => {
    const handlePopState = () => {
      startTransition(() => {
        router.refresh();
      });
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [router]);

  const handleTabChange = (newTab: AuditTab) => {
    handleFilterChange({ tab: newTab, category: undefined, page: 1 });
  };

  const handleRefresh = () => {
    startTransition(() => {
      router.refresh();
    });
  };

  const handlePageChange = (newPage: number) => {
    handleFilterChange({ page: newPage });
  };

  const currentTabDef =
    AUDIT_TABS.find((t) => t.id === activeTab) || AUDIT_TABS[0];

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header with Real-Time Refresh */}
      <PageHeader
        title="Audit Logs"
        description="Centralized audit trail of machine operations, assignments, employee mutations, sign-in events, and security access."
        breadcrumbs={[{ label: "Audit Logs" }]}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={isPending}
            className="gap-1.5 text-xs h-9"
          >
            <AnimatedRotateCw className={`w-3.5 h-3.5 ${isPending ? "animate-spin" : ""}`} />
            <span>{isPending ? "Refreshing..." : "Refresh"}</span>
          </Button>
        }
      />

      {/* High Volume Document View Alerts (Aadhaar Act & DPDP Act 2023 Compliance) */}
      {volumeAlerts && volumeAlerts.length > 0 && (
        <div className="p-4 rounded-xl border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <span className="flex h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            <span>⚠️ Unusual Document View Volume Detected (&gt;20 views / 24 hours)</span>
          </div>
          <p className="text-xs text-[var(--color-ink)] opacity-90">
            The following accounts have accessed an unusually high volume of employee statutory documents or sensitive data in the past 24 hours. Scrutiny is advised under the Digital Personal Data Protection (DPDP) Act 2023.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {volumeAlerts.map((alert) => (
              <div
                key={alert.viewer_id}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--color-canvas-elevated)] border border-red-500/20 text-xs text-[var(--color-ink)]"
              >
                <span className="font-semibold">{alert.viewer_name}</span>
                <span className="text-[11px] font-mono text-[var(--color-mute)]">({alert.viewer_role})</span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-600 dark:text-red-400">
                  {alert.view_count} views
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KPI Activity Strip */}
      <AuditKpis
        logs={initialLogs}
        totalCount={totalCount}
        tabCounts={tabCounts}
        activeTab={activeTab}
        activeSeverity={initialParams.severity}
        onSelectTab={(tab) => handleTabChange(tab as AuditTab)}
        onFilterSeverity={(sev) =>
          handleFilterChange({ severity: sev === "all" ? undefined : sev })
        }
      />

      {/* ── TOP-LEVEL DOMAIN TABS (Per User Request) ── */}
      <div className="space-y-3">
        <ScrollArea orientation="horizontal" visibility="hidden" aria-label="Audit domain filter tabs" className="w-fit max-w-full">
          <div className="flex items-center gap-1.5 p-1 bg-[var(--color-canvas-subtle)] border border-[var(--color-hairline)] rounded-2xl w-fit">
          {AUDIT_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            const Icon = tab.icon;
            const count = tabCounts ? tabCounts[tab.id] : undefined;

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                  isActive
                    ? "bg-[var(--color-ink)] text-[var(--color-canvas)] shadow-2xs"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-canvas-elevated)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden md:inline">{tab.label}</span>
                <span className="inline md:hidden">{tab.shortLabel || tab.label}</span>
                {count !== undefined && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold border ${
                      isActive
                        ? "bg-white/20 text-white border-white/30 dark:bg-black/15 dark:text-zinc-950 dark:border-black/20"
                        : tab.badgeColor
                    }`}
                  >
                    {count.toLocaleString()}
                  </span>
                )}
              </button>
            );
          })}
          </div>
        </ScrollArea>

        {/* Tab Context Well */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[var(--color-canvas-subtle)]/70 border border-[var(--color-hairline)] rounded-[var(--radius-md)] text-xs text-[var(--color-subtle)]">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[var(--color-ink)] uppercase tracking-wider text-[10px]">
              {currentTabDef.label}:
            </span>
            <span className="text-[var(--color-subtle)] line-clamp-1">
              {currentTabDef.description}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[var(--color-mute)] shrink-0 ml-3">
            {displayedTotalCount.toLocaleString()} {displayedTotalCount === 1 ? "record" : "records"}
          </span>
        </div>
      </div>

      {/* Canonical Search & Filter Toolbar */}
      <AuditFilters
        currentParams={{ ...initialParams, tab: activeTab }}
        onFilterChange={handleFilterChange}
        logs={displayedLogs}
        userRole={userRole}
        searchQuery={hybridAuditSearch.searchQuery}
        onSearchChange={hybridAuditSearch.setSearchQuery}
        onResetSearch={() => hybridAuditSearch.resetSearch()}
        isSearchSyncing={hybridAuditSearch.isSyncing}
        searchMatchCount={displayedTotalCount}
      />

      {/* Main Content Area */}
      {hybridAuditSearch.isAwaitingServerFirstHit ? (
        <div className="bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-[var(--radius-md)] p-6">
          <AuditLogMobileSkeletonList count={4} />
        </div>
      ) : displayedLogs.length === 0 ? (
        <div className="bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-[var(--radius-md)] p-12 text-center">
          <EmptyState
            title={`No ${currentTabDef.label.toLowerCase()} found`}
            description={`No logs match your criteria in the ${currentTabDef.label} tab. Try adjusting your search query or date range filters.`}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  hybridAuditSearch.resetSearch();
                  handleFilterChange({
                    search: undefined,
                    severity: undefined,
                    role: undefined,
                    dateRange: undefined,
                    startDate: undefined,
                    endDate: undefined,
                  });
                }}
                className="text-xs"
              >
                Clear filters
              </Button>
            }
          />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Desktop Table (hidden sm:block) */}
          <AuditLogTable
            logs={displayedLogs}
            activeTab={activeTab}
            currentSearch={hybridAuditSearch.searchQuery}
            onSelect={setSelectedLog}
          />

          {/* Mobile Card List (block sm:hidden) */}
          <div className="block sm:hidden space-y-2.5">
            {displayedMobileLogs.map((log) => (
              <AuditLogMobileCard
                key={log.id}
                log={log}
                activeTab={activeTab}
                currentSearch={hybridAuditSearch.searchQuery}
                onSelect={setSelectedLog}
              />
            ))}

            {/* Skeletons while loading more audit logs chunk-by-chunk on mobile */}
            {isLoadingMoreMobile && (
              <AuditLogMobileSkeletonList count={2} />
            )}

            {/* Infinite Scroll Sentinel for Mobile */}
            {!hybridAuditSearch.isSearchActive && !isDesktop && mobileHasMore && !loadMoreMobileError && !isPending && (
              <div ref={mobileSentinelRef} className="h-6 w-full pointer-events-none" />
            )}

            {/* Mobile Load More Error with Retry */}
            {!hybridAuditSearch.isSearchActive && !isDesktop && loadMoreMobileError && (
              <div className="p-3 my-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] flex items-center justify-between gap-3 text-xs shadow-xs">
                <span className="text-[var(--color-error)] font-medium">{loadMoreMobileError}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleMobileRetry}
                  className="h-7 px-3 text-xs font-semibold rounded-md border-[var(--color-hairline)] hover:bg-[var(--color-hairline-soft-surface)] flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry
                </Button>
              </div>
            )}

            {/* End-of-List Indicator on Mobile */}
            {!hybridAuditSearch.isSearchActive && !isDesktop && !mobileHasMore && mobileLogsList.length > 0 && !isPending && (
              <div className="py-6 flex items-center justify-center gap-3 text-xs text-[var(--color-mute)] select-none">
                <div className="h-[1px] flex-1 bg-[var(--color-hairline)]" />
                <span className="font-medium text-[var(--color-mute)]">All audit logs have been displayed</span>
                <div className="h-[1px] flex-1 bg-[var(--color-hairline)]" />
              </div>
            )}
          </div>

          {/* Pagination Controls */}
          {!hybridAuditSearch.isSearchActive && totalCount > 0 && (
            <div className="pt-2 hidden sm:block">
              <Pagination
                page={currentPage}
                pageSize={25}
                total={totalCount}
                onPageChange={handlePageChange}
              />
            </div>
          )}
        </div>
      )}

      {/* Centered Audit Detail Dialog (Lazy loaded strictly on click) */}
      {selectedLog && (
        <AuditDetailDrawer
          log={selectedLog}
          open={Boolean(selectedLog)}
          onClose={() => setSelectedLog(null)}
        />
      )}
    </div>
  );
}

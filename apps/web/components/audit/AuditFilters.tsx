"use client";

import { useState, useEffect, useRef } from "react";
import { AnimatedDownload } from "@/components/ui/animated-icons";
import { Input, Button, Select, FilterToolbar } from "@/components/ui";
import { DEFAULT_SEARCH_DEBOUNCE_MS } from "@reachinternational/utils";
import type { AuditLogWithUser } from "@/lib/types/database";

interface AuditFiltersProps {
  currentParams: {
    tab?: string;
    search?: string;
    severity?: string;
    role?: string;
    dateRange?: string;
    startDate?: string;
    endDate?: string;
  };
  onFilterChange: (params: Record<string, string | undefined>) => void;
  logs: AuditLogWithUser[];
  userRole?: string;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
  onResetSearch?: () => void;
  isSearchSyncing?: boolean;
  searchMatchCount?: number;
}

const SEVERITY_OPTIONS = [
  { value: "all", label: "All Severities" },
  { value: "info", label: "Info" },
  { value: "warning", label: "Warning" },
  { value: "critical", label: "Critical" },
];

const DATE_RANGE_OPTIONS = [
  { value: "all", label: "All Time" },
  { value: "today", label: "Today" },
  { value: "7days", label: "Last 7 Days" },
  { value: "30days", label: "Last 30 Days" },
  { value: "custom", label: "Custom Range" },
];

const ROLE_OPTIONS = [
  { value: "all", label: "All Roles" },
  { value: "super_admin", label: "Super Admin" },
  { value: "admin", label: "Admin" },
  { value: "manager", label: "Manager" },
  { value: "supervisor", label: "Supervisor" },
  { value: "hr", label: "HR" },
  { value: "operator", label: "Operator" },
  { value: "system", label: "System / Automated" },
];

export function AuditFilters({
  currentParams,
  onFilterChange,
  logs,
  searchQuery: controlledSearch,
  onSearchChange: onControlledSearchChange,
  onResetSearch,
  isSearchSyncing = false,
  searchMatchCount,
}: AuditFiltersProps) {
  const [localSearch, setLocalSearch] = useState(currentParams.search || "");
  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const search = controlledSearch !== undefined ? controlledSearch : localSearch;

  useEffect(() => {
    setLocalSearch(currentParams.search || "");
  }, [currentParams.search]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  const initialAdvanced = Boolean(
    (currentParams.severity && currentParams.severity !== "all") ||
      (currentParams.role && currentParams.role !== "all") ||
      (currentParams.dateRange && currentParams.dateRange !== "all") ||
      currentParams.startDate ||
      currentParams.endDate
  );

  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (currentParams.severity && currentParams.severity !== "all" ? 1 : 0) +
    (currentParams.role && currentParams.role !== "all" ? 1 : 0) +
    (currentParams.dateRange && currentParams.dateRange !== "all" ? 1 : 0) +
    (currentParams.startDate || currentParams.endDate ? 1 : 0);

  const handleSearchChange = (val: string) => {
    if (onControlledSearchChange) {
      onControlledSearchChange(val);
      return;
    }
    setLocalSearch(val);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      onFilterChange({ search: val.trim() || undefined });
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
  };

  const handleResetAll = () => {
    if (onResetSearch) {
      onResetSearch();
    } else {
      setLocalSearch("");
    }
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    onFilterChange({
      search: undefined,
      severity: undefined,
      role: undefined,
      dateRange: undefined,
      startDate: undefined,
      endDate: undefined,
    });
  };

  // Quick CSV Export for current tab
  const handleExportCsv = () => {
    if (!logs || logs.length === 0) return;

    const headers = [
      "ID",
      "Timestamp",
      "Action",
      "Category",
      "Severity",
      "Actor Name",
      "Actor Role",
      "Target Entity Type",
      "Target Entity ID",
      "Target Entity Name",
      "IP Address",
    ];

    const rows = logs.map((log) => [
      log.id,
      new Date(log.created_at).toISOString(),
      `"${(log.action || "").replace(/"/g, '""')}"`,
      log.category || "",
      log.severity || "info",
      `"${(log.actor_name || log.user?.full_name || "System").replace(/"/g, '""')}"`,
      log.actor_role || log.user?.role || "system",
      log.entity_type || "",
      log.entity_id || "",
      `"${(log.entity_name || "").replace(/"/g, '""')}"`,
      log.ip_address || "",
    ]);

    const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `audit_${currentParams.tab || "logs"}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <FilterToolbar
      searchQuery={search}
      onSearchChange={handleSearchChange}
      placeholder="Search action, actor, machine, employee, IP..."
      defaultOpen={initialAdvanced}
      isLoading={isSearchSyncing}
      searchStatusHint={
        search.trim()
          ? isSearchSyncing
            ? "Syncing..."
            : searchMatchCount !== undefined
              ? `${searchMatchCount} ${searchMatchCount === 1 ? "match" : "matches"}`
              : undefined
          : undefined
      }
      activeFilterCount={activeFilterCount}
      onResetFilters={handleResetAll}
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleExportCsv}
          disabled={logs.length === 0}
          aria-label="Export CSV"
          className="h-9 gap-1.5 text-xs shrink-0"
        >
          <AnimatedDownload className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Export CSV</span>
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <div className="w-40">
          <Select
            value={currentParams.severity || "all"}
            onChange={(e) =>
              onFilterChange({
                severity: e.target.value === "all" ? undefined : e.target.value,
              })
            }
            options={SEVERITY_OPTIONS}
            className="h-8 text-xs bg-[var(--color-canvas)]"
          />
        </div>

        <div className="w-40">
          <Select
            value={currentParams.dateRange || "all"}
            onChange={(e) => {
              const val = e.target.value;
              if (val !== "custom") {
                onFilterChange({
                  dateRange: val === "all" ? undefined : val,
                  startDate: undefined,
                  endDate: undefined,
                });
              } else {
                onFilterChange({ dateRange: "custom" });
              }
            }}
            options={DATE_RANGE_OPTIONS}
            className="h-8 text-xs bg-[var(--color-canvas)]"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[var(--color-subtle)] font-medium">Actor Role:</span>
          <div className="w-40">
            <Select
              value={currentParams.role || "all"}
              onChange={(e) =>
                onFilterChange({
                  role: e.target.value === "all" ? undefined : e.target.value,
                })
              }
              options={ROLE_OPTIONS}
              className="h-8 text-xs bg-[var(--color-canvas)]"
            />
          </div>
        </div>

        {currentParams.dateRange === "custom" && (
          <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
            <span className="text-[var(--color-subtle)] font-medium">From:</span>
            <Input
              type="date"
              value={currentParams.startDate || ""}
              onChange={(e) =>
                onFilterChange({ startDate: e.target.value || undefined })
              }
              className="h-8 text-xs w-36 bg-[var(--color-canvas)]"
            />
            <span className="text-[var(--color-subtle)] font-medium">To:</span>
            <Input
              type="date"
              value={currentParams.endDate || ""}
              onChange={(e) =>
                onFilterChange({ endDate: e.target.value || undefined })
              }
              className="h-8 text-xs w-36 bg-[var(--color-canvas)]"
            />
          </div>
        )}
      </div>
    </FilterToolbar>
  );
}

"use client";

import React from "react";
import { Calendar } from "lucide-react";
import {
  CustomDatePicker,
  FilterDropdown,
  type DateRange,
  type FilterDropdownOption,
} from "@/components/ui";
import { FilterToolbar } from "@/components/ui/FilterToolbar";
import {
  countDateRangeDays,
  formatDate,
  getISTDateString,
  MAX_MONITOR_RANGE_DAYS,
} from "@reachinternational/utils";
import { isMonitorRange, type MonitorUrlState } from "@/lib/operations/monitor-state";

export interface MonitorToolbarProps {
  state: MonitorUrlState;
  /** Live search query (controlled by parent hybrid search hook for 0ms responsiveness). */
  searchQuery?: string;
  statusOptions: FilterDropdownOption[];
  clientOptions: FilterDropdownOption[];
  shiftOptions: FilterDropdownOption[];
  activeFilterCount: number;
  isPending: boolean;
  searchStatusHint?: string;
  onDateChange: (date: string) => void;
  onRangeChange: (range: DateRange) => void;
  onStatusChange: (status: string) => void;
  onClientChange: (client: string) => void;
  onShiftChange: (shift: string) => void;
  onSearchChange: (query: string) => void;
  onSubmitSearch?: (e?: React.FormEvent) => void;
  onResetFilters: () => void;
}

/**
 * Presentational filter bar for the monitor using canonical reusable `<FilterToolbar>`.
 * Input stays 100% controlled & mounted at 0ms while `useHybridSearch` handles local instant
 * filtering plus ~250ms paused server sync.
 */
export const MonitorToolbar = React.memo(function MonitorToolbar({
  state,
  searchQuery,
  statusOptions,
  clientOptions,
  shiftOptions,
  activeFilterCount,
  isPending,
  searchStatusHint,
  onDateChange,
  onRangeChange,
  onStatusChange,
  onClientChange,
  onShiftChange,
  onSearchChange,
  onSubmitSearch,
  onResetFilters,
}: MonitorToolbarProps) {
  const effectiveSearchQuery = searchQuery !== undefined ? searchQuery : state.q;
  const todayStr = getISTDateString();
  const selectedDate = state.date || todayStr;
  const isRangeMode = isMonitorRange(state);
  const rangeDaysCount =
    isRangeMode && state.date && state.endDate
      ? countDateRangeDays(state.date, state.endDate)
      : 0;

  return (
    <div className="space-y-4">
      {/* Active Historical / Range Date Banner */}
      {(state.date || isRangeMode) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border border-sky-500/25 bg-sky-500/10 text-xs">
          <div className="flex items-center gap-2 text-sky-800 dark:text-sky-200 font-medium">
            <Calendar size={14} className="shrink-0 text-sky-600 dark:text-sky-400" />
            <span>
              {isRangeMode && state.date && state.endDate ? (
                <>
                  Viewing shift roster from <strong>{formatDate(state.date)}</strong> to{" "}
                  <strong>{formatDate(state.endDate)}</strong>{" "}
                  <span className="tabular-nums opacity-85">({rangeDaysCount} days)</span>
                </>
              ) : (
                <>
                  Viewing shift logs for <strong>{formatDate(state.date!)}</strong>
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onDateChange(todayStr)}
            className="inline-flex items-center min-h-[44px] lg:min-h-0 -my-2 lg:my-0 px-1 text-xs font-bold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer self-start sm:self-auto"
          >
            Return to Today
          </button>
        </div>
      )}

      <FilterToolbar
        searchQuery={effectiveSearchQuery}
        onSearchChange={onSearchChange}
        onSubmitSearch={onSubmitSearch}
        placeholder="Search operator name, phone, machine ID, serial, model, client..."
        activeFilterCount={activeFilterCount}
        onResetFilters={onResetFilters}
        isLoading={isPending}
        searchStatusHint={searchStatusHint}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3 w-full min-w-0">
          <div className="w-full min-w-0">
            <CustomDatePicker
              selectionMode="single-or-range"
              activeMode={isRangeMode ? "range" : "single"}
              value={selectedDate}
              rangeValue={{
                startDate: selectedDate,
                endDate: state.endDate || selectedDate,
              }}
              onChange={onDateChange}
              onRangeChange={onRangeChange}
              maxRangeDays={MAX_MONITOR_RANGE_DAYS}
              allowAnyPast={true}
              allowFutureDays={0}
              showRelativeBadge={true}
              placeholder="Select date or range..."
              variant="toolbar"
            />
          </div>

          <div className="w-full min-w-0">
            <FilterDropdown
              label="Status"
              value={state.status}
              onChange={onStatusChange}
              options={statusOptions}
              className="w-full"
              dropdownClassName="w-full sm:w-56"
              buttonClassName="h-11 lg:h-9 px-3 py-0 rounded-lg text-xs font-semibold"
            />
          </div>

          <div className="w-full min-w-0">
            <FilterDropdown
              label="Client"
              value={state.client || "all"}
              onChange={onClientChange}
              options={clientOptions}
              className="w-full"
              dropdownClassName="w-full sm:w-64"
              buttonClassName="h-11 lg:h-9 px-3 py-0 rounded-lg text-xs font-semibold"
              searchable={true}
              searchPlaceholder="Search client..."
            />
          </div>

          <div className="w-full min-w-0">
            <FilterDropdown
              label="Shift"
              value={state.shift || "all"}
              onChange={onShiftChange}
              options={shiftOptions}
              className="w-full"
              dropdownClassName="w-full sm:w-56"
              buttonClassName="h-11 lg:h-9 px-3 py-0 rounded-lg text-xs font-semibold"
            />
          </div>
        </div>
      </FilterToolbar>
    </div>
  );
});

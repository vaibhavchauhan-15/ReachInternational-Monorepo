"use client";

import React, { useEffect, useRef, useState } from "react";
import { Calendar } from "lucide-react";
import { CustomDatePicker, FilterDropdown, type FilterDropdownOption } from "@/components/ui";
import { FilterToolbar } from "@/components/ui/FilterToolbar";
import { formatDate, getISTDateString } from "@reachinternational/utils";
import type { MonitorUrlState } from "@/lib/operations/monitor-state";

export interface MonitorToolbarProps {
  state: MonitorUrlState;
  statusOptions: FilterDropdownOption[];
  clientOptions: FilterDropdownOption[];
  shiftOptions: FilterDropdownOption[];
  activeFilterCount: number;
  isPending: boolean;
  onDateChange: (date: string) => void;
  onStatusChange: (status: string) => void;
  onClientChange: (client: string) => void;
  onShiftChange: (shift: string) => void;
  onSearchChange: (query: string) => void;
  onResetFilters: () => void;
}

/**
 * Presentational filter bar for the monitor. The URL is authoritative: every control
 * emits an intent and the parent writes it through the single URL writer. The search
 * box keeps local keystrokes for perceived speed and debounces the URL write by 300 ms.
 */
export const MonitorToolbar = React.memo(function MonitorToolbar({
  state,
  statusOptions,
  clientOptions,
  shiftOptions,
  activeFilterCount,
  isPending,
  onDateChange,
  onStatusChange,
  onClientChange,
  onShiftChange,
  onSearchChange,
  onResetFilters,
}: MonitorToolbarProps) {
  const [searchInput, setSearchInput] = useState(state.q);
  const lastPushedRef = useRef(state.q);

  // Adopt external URL changes (Back/Forward, reset, deep link).
  useEffect(() => {
    setSearchInput(state.q);
    lastPushedRef.current = state.q;
  }, [state.q]);

  // Debounce keystrokes into the URL so each pause yields exactly one roster request.
  useEffect(() => {
    if (searchInput === lastPushedRef.current) return;
    const timer = setTimeout(() => {
      lastPushedRef.current = searchInput;
      onSearchChange(searchInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, onSearchChange]);

  return (
    <div className="space-y-4">
      {/* Active Historical Date Banner */}
      {state.date && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border border-sky-500/25 bg-sky-500/10 text-xs">
          <div className="flex items-center gap-2 text-sky-800 dark:text-sky-200 font-medium">
            <Calendar size={14} className="shrink-0 text-sky-600 dark:text-sky-400" />
            <span>
              Viewing shift logs for <strong>{formatDate(state.date)}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => onDateChange(getISTDateString())}
            className="inline-flex items-center min-h-[44px] lg:min-h-0 -my-2 lg:my-0 px-1 text-xs font-bold text-sky-700 dark:text-sky-300 hover:underline cursor-pointer self-start sm:self-auto"
          >
            Return to Today
          </button>
        </div>
      )}

      <FilterToolbar
        searchQuery={searchInput}
        onSearchChange={setSearchInput}
        placeholder="Search operator name, phone, machine ID, serial, model, client..."
        activeFilterCount={activeFilterCount}
        onResetFilters={onResetFilters}
        isLoading={isPending}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3 w-full min-w-0">
          <div className="w-full min-w-0">
            <CustomDatePicker
              value={state.date || getISTDateString()}
              onChange={onDateChange}
              allowAnyPast={true}
              allowFutureDays={0}
              showRelativeBadge={true}
              placeholder="Select date..."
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
            />
          </div>
        </div>
      </FilterToolbar>
    </div>
  );
});

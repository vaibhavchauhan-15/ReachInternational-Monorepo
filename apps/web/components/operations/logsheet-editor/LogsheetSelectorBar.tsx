"use client";

import { useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ClientSelect,
  CustomDatePicker,
  MachineSelect,
  type DateRange,
} from "@/components/ui";
import type { ClientOptionItem } from "@/lib/queries/clients";
import type { LogsheetMachineOption } from "@/lib/data/operations/logsheet-editor";
import { cn } from "@/lib/utils";

export type LogsheetPeriodMode = "month" | "cycle" | "custom";

export interface LogsheetSelectorBarProps {
  todayIst: string;
  clients: ClientOptionItem[];
  selectedClientId: string;
  onSelectClient: (clientId: string) => void;

  clientMachines: LogsheetMachineOption[];
  selectedMachineId: string;
  onSelectMachine: (machineId: string) => void;

  periodMode: LogsheetPeriodMode;
  onChangePeriodMode: (mode: LogsheetPeriodMode) => void;

  selectedMonth: string; // YYYY-MM
  onSelectMonth: (month: string) => void;

  dateRange: DateRange;
  onSelectDateRange: (range: DateRange) => void;
}

const MIN_SELECTOR_YEAR = 2022;

/**
 * Unified trigger visual contract shared by Client, Machine, and Period controls
 * so heights, padding, radii, borders, and surface tones stay 100% consistent.
 */
const SELECTOR_TRIGGER_CLASS =
  "h-[52px] min-h-[52px] sm:h-[52px] sm:min-h-[52px] px-3 sm:px-3.5 py-1.5 !rounded-lg text-xs sm:text-[13px] border-neutral-300 dark:border-neutral-700 [html:not(.dark)_&]:border-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600 aria-[expanded=true]:border-sky-500 dark:aria-[expanded=true]:border-sky-400 bg-[var(--color-canvas)]";

export function LogsheetSelectorBar({
  todayIst,
  clients,
  selectedClientId,
  onSelectClient,
  clientMachines,
  selectedMachineId,
  onSelectMachine,
  periodMode,
  selectedMonth,
  onSelectMonth,
  dateRange,
  onSelectDateRange,
}: LogsheetSelectorBarProps) {
  const shouldReduceMotion = Boolean(useReducedMotion());
  const selectedClient =
    clients.find((c) => c.id === selectedClientId) ?? null;

  const maxYear = useMemo(() => {
    const parsedYear = Number(todayIst.slice(0, 4));
    return Number.isFinite(parsedYear) ? Math.max(MIN_SELECTOR_YEAR, parsedYear) : 2026;
  }, [todayIst]);

  const isCustomMode = periodMode === "custom";

  return (
    <div
      data-testid="logsheet-selector-bar"
      className="rounded-xl border border-border bg-card p-3 sm:p-4 shadow-xs"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
        {/* Step 1: Select Client + Fixed/Variable shift chip */}
        <div className="col-span-1 min-w-0">
          <ClientSelect
            label="1. Client"
            labelRight={
              <AnimatePresence mode="wait" initial={false}>
                {selectedClient ? (
                  <motion.span
                    key={`${selectedClient.id}:${selectedClient.shift_type}`}
                    data-testid="logsheet-client-shift-chip"
                    initial={
                      shouldReduceMotion
                        ? false
                        : { opacity: 0, scale: 0.92, y: 2 }
                    }
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={
                      shouldReduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.92, y: -2 }
                    }
                    transition={{
                      duration: shouldReduceMotion ? 0.05 : 0.16,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className={cn(
                      "text-[10px] font-mono leading-none px-1.5 py-0.5 rounded-md border font-medium whitespace-nowrap",
                      selectedClient.shift_type === "variable"
                        ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25"
                        : "bg-[var(--color-canvas)] text-[var(--color-mute)] border-[var(--color-hairline)]"
                    )}
                  >
                    {selectedClient.shift_type === "variable"
                      ? "Variable Shift"
                      : "Fixed Shift"}
                  </motion.span>
                ) : null}
              </AnimatePresence>
            }
            count={clients.length}
            clients={clients}
            value={selectedClientId}
            onChange={(id) => onSelectClient(id)}
            placeholder="Select client..."
            showLocation
            required
            triggerClassName={SELECTOR_TRIGGER_CLASS}
          />
        </div>

        {/* Step 2: Select Machine belonging to Client */}
        <div className="col-span-1 min-w-0">
          <MachineSelect
            label="2. Machine"
            count={selectedClientId ? clientMachines.length : 0}
            machines={clientMachines}
            value={selectedMachineId}
            onChange={(id) => onSelectMachine(id)}
            placeholder={
              selectedClientId
                ? clientMachines.length > 0
                  ? "Select machine..."
                  : "No machines linked to client"
                : "Select a client first"
            }
            disabled={!selectedClientId || clientMachines.length === 0}
            showStatusBadge
            required
            triggerClassName={SELECTOR_TRIGGER_CLASS}
          />
        </div>

        {/* Step 3: Unified Month + Custom Date Range Picker */}
        <div className="col-span-1 md:col-span-2 lg:col-span-1 min-w-0">
          <CustomDatePicker
            selectionMode="month-or-range"
            activeMode={isCustomMode ? "range" : "month"}
            monthValue={selectedMonth}
            rangeValue={dateRange}
            allowAllMonths={false}
            minYear={MIN_SELECTOR_YEAR}
            maxYear={maxYear}
            maxRangeDays={62}
            allowAnyPast
            allowAnyFuture={false}
            allowFutureDays={0}
            onMonthChange={(nextMonth) => {
              onSelectMonth(nextMonth);
            }}
            onRangeChange={(range) => {
              onSelectDateRange(range);
            }}
            variant="selector"
            label="3. Period"
            selectorLabel="3. Period"
            ariaLabel="3. Period"
            align="right"
            required
            triggerClassName={SELECTOR_TRIGGER_CLASS}
          />
        </div>
      </div>
    </div>
  );
}

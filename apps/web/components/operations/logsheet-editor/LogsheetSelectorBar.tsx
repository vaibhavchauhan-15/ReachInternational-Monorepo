"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ClientSelect,
  DateRangePicker,
  MachineSelect,
  MonthSelect,
  type DateRange,
} from "@/components/ui";
import type { ClientOptionItem } from "@/lib/queries/clients";
import type { LogsheetMachineOption } from "@/lib/data/operations/logsheet-editor";
import { cn } from "@/lib/utils";

export type LogsheetPeriodMode = "month" | "cycle" | "custom";

export interface LogsheetSelectorBarProps {
  clients: ClientOptionItem[];
  selectedClientId: string;
  onSelectClient: (clientId: string) => void;

  clientMachines: LogsheetMachineOption[];
  selectedMachineId: string;
  onSelectMachine: (machineId: string) => void;

  periodMode: LogsheetPeriodMode;

  selectedMonth: string; // YYYY-MM
  onSelectMonth: (month: string) => void;

  dateRange: DateRange;
  onSelectDateRange: (range: DateRange) => void;
}

export function LogsheetSelectorBar({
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
  const todayYear = new Date().getFullYear();
  const selectedClient =
    clients.find((c) => c.id === selectedClientId) ?? null;

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="grid grid-cols-12 gap-3 items-end">
        {/* Step 1: Select Client + Fixed/Variable shift chip */}
        <div className="col-span-4 min-w-0">
          <ClientSelect
            label="1. Client"
            labelRight={
              <AnimatePresence mode="wait" initial={false}>
                {selectedClient ? (
                  <motion.span
                    key={`${selectedClient.id}:${selectedClient.shift_type}`}
                    data-testid="logsheet-client-shift-chip"
                    initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.92, y: 2 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: -2 }}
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
          />
        </div>

        {/* Step 2: Select Machine belonging to Client */}
        <div className="col-span-4 min-w-0">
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
          />
        </div>

        {/* Step 3: Month or Custom Date Range */}
        <div className="col-span-4 min-w-0 flex flex-col gap-1">
          <label className="text-[12px] sm:text-[13px] min-h-[22px] font-semibold leading-snug text-[var(--color-ink)] mb-1 flex items-center justify-between select-none">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={periodMode === "custom" ? "custom-label" : "month-label"}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
                transition={{
                  duration: shouldReduceMotion ? 0.05 : 0.14,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="inline-flex items-center gap-1"
              >
                {periodMode === "custom" ? "3. Date Range" : "3. Month"}
                <span className="text-rose-500 font-semibold">*</span>
              </motion.span>
            </AnimatePresence>
          </label>

          <AnimatePresence mode="wait" initial={false}>
            {periodMode === "custom" ? (
              <motion.div
                key="period-custom"
                initial={shouldReduceMotion ? false : { opacity: 0, y: 5, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -5, scale: 0.99 }}
                transition={{
                  duration: shouldReduceMotion ? 0.05 : 0.18,
                  ease: [0.22, 1, 0.36, 1],
                }}
              >
                <DateRangePicker
                  value={dateRange}
                  onChange={onSelectDateRange}
                  align="right"
                  allowAnyPast
                  allowAnyFuture={false}
                  allowFutureDays={0}
                  placeholder="Select start & end dates..."
                />
              </motion.div>
            ) : (
              <motion.div
                key="period-month"
                initial={shouldReduceMotion ? false : { opacity: 0, y: 5, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -5, scale: 0.99 }}
                transition={{
                  duration: shouldReduceMotion ? 0.05 : 0.18,
                  ease: [0.22, 1, 0.36, 1],
                }}
              >
                <MonthSelect
                  value={selectedMonth}
                  onChange={onSelectMonth}
                  showQuickNav
                  fullWidth
                  minYear={2022}
                  maxYear={todayYear + 1}
                  triggerClassName="h-[42px] sm:h-[44px] bg-[var(--color-canvas)]"
                  navButtonClassName="h-[42px] sm:h-[44px] w-[42px] sm:w-[44px] bg-[var(--color-canvas)]"
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

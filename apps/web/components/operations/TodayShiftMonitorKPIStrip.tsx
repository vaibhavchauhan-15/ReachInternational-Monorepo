"use client";

import React, { useCallback } from "react";
import {
  Layers,
  UserCheck,
  Clock,
  AlertCircle,
  AlertTriangle,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import {
  EMPTY_TODAY_SHIFT_SUMMARY,
  TODAY_SHIFT_KPI_LABELS,
  TODAY_SHIFT_KPI_METRICS,
  resolveNextMonitorStatus,
  type TodayShiftKPIStatus,
  type TodayShiftSummary,
} from "@reachinternational/utils";

export type { TodayShiftKPIStatus, TodayShiftSummary };
export { TODAY_SHIFT_KPI_LABELS, TODAY_SHIFT_KPI_METRICS, resolveNextMonitorStatus };

export const TODAY_SHIFT_KPI_GRID_CLASS =
  "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3";
export const TODAY_SHIFT_KPI_CARD_HEIGHT_CLASS = "h-[84px]";

export interface TodayShiftMonitorKPIStripProps {
  summary: TodayShiftSummary;
  activeStatus?: TodayShiftKPIStatus;
  onSelectStatus?: (status: TodayShiftKPIStatus) => void;
  isLoading?: boolean;
}

const KPI_ICONS: Record<keyof TodayShiftSummary, LucideIcon> = {
  total: Layers,
  entered: UserCheck,
  pending: Clock,
  unassigned: AlertCircle,
  breakdown: AlertTriangle,
  maintenance: Wrench,
};

interface KPIToneStyles {
  baseSurface: string;
  selectedSurface: string;
  iconColor: string;
  dotBg: string;
  labelColor: string;
  valueColor: string;
}

/**
 * Strictly maps each KPI key to semantic Geist & Reach design tokens:
 * - Primary / Selected accent: Reach Sky (#0284c7 light / #0ea5e9 dark — #0287c7 family)
 * - Dark cards: #171717 (`var(--color-canvas-elevated)`), Dark borders: #262626 (`var(--color-hairline)`)
 * - Success: #10b981, Warning: #f5a623, Error: #ee0000, Info: #3b82f6
 */
const KPI_TONE_STYLES: Record<keyof TodayShiftSummary, KPIToneStyles> = {
  total: {
    baseSurface:
      "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:border-[#0287c7]/50 dark:hover:border-[#0ea5e9]/50",
    selectedSurface:
      "border-[#0287c7] dark:border-[#0ea5e9] bg-[#0287c7]/[0.06] dark:bg-[#171717] ring-1 ring-[#0287c7]/35 dark:ring-[#0ea5e9]/45",
    iconColor: "text-[#0287c7] dark:text-[#0ea5e9]",
    dotBg: "bg-[#0287c7] dark:bg-[#0ea5e9]",
    labelColor: "text-[#4d4d4d] dark:text-[#a3a3a3]",
    valueColor: "text-[var(--color-ink)]",
  },
  entered: {
    baseSurface:
      "border-[var(--color-hairline)] dark:border-[#262626] bg-[var(--color-canvas-elevated)] dark:bg-[#171717] hover:border-[#10b981]/50",
    selectedSurface:
      "border-[#10b981] bg-[#10b981]/[0.08] dark:bg-[#171717] ring-1 ring-[#10b981]/40",
    iconColor: "text-[#10b981]",
    dotBg: "bg-[#10b981]",
    labelColor: "text-[#047857] dark:text-[#34d399]",
    valueColor: "text-[#059669] dark:text-[#10b981]",
  },
  pending: {
    baseSurface:
      "border-[var(--color-hairline)] dark:border-[#262626] bg-[var(--color-canvas-elevated)] dark:bg-[#171717] hover:border-[#f5a623]/55",
    selectedSurface:
      "border-[#f5a623] bg-[#f5a623]/[0.09] dark:bg-[#171717] ring-1 ring-[#f5a623]/40",
    iconColor: "text-[#f5a623]",
    dotBg: "bg-[#f5a623]",
    labelColor: "text-[#ab570a] dark:text-[#fbbf24]",
    valueColor: "text-[#ab570a] dark:text-[#f5a623]",
  },
  unassigned: {
    baseSurface:
      "border-[var(--color-hairline)] dark:border-[#262626] bg-[var(--color-canvas-elevated)] dark:bg-[#171717] hover:border-[#ee0000]/45",
    selectedSurface:
      "border-[#ee0000] bg-[#ee0000]/[0.06] dark:bg-[#171717] ring-1 ring-[#ee0000]/35",
    iconColor: "text-[#ee0000] dark:text-[#f87171]",
    dotBg: "bg-[#ee0000]",
    labelColor: "text-[#c50000] dark:text-[#f87171]",
    valueColor: "text-[#c50000] dark:text-[#f87171]",
  },
  breakdown: {
    baseSurface:
      "border-[var(--color-hairline)] dark:border-[#262626] bg-[var(--color-canvas-elevated)] dark:bg-[#171717] hover:border-[#ee0000]/45",
    selectedSurface:
      "border-[#ee0000] bg-[#ee0000]/[0.06] dark:bg-[#171717] ring-1 ring-[#ee0000]/35",
    iconColor: "text-[#ee0000] dark:text-[#f87171]",
    dotBg: "bg-[#ee0000]",
    labelColor: "text-[#c50000] dark:text-[#f87171]",
    valueColor: "text-[#c50000] dark:text-[#f87171]",
  },
  maintenance: {
    baseSurface:
      "border-[var(--color-hairline)] dark:border-[#262626] bg-[var(--color-canvas-elevated)] dark:bg-[#171717] hover:border-[#3b82f6]/55",
    selectedSurface:
      "border-[#3b82f6] bg-[#3b82f6]/[0.07] dark:bg-[#171717] ring-1 ring-[#3b82f6]/40",
    iconColor: "text-[#3b82f6] dark:text-[#60a5fa]",
    dotBg: "bg-[#3b82f6]",
    labelColor: "text-[#1d4ed8] dark:text-[#60a5fa]",
    valueColor: "text-[#1d4ed8] dark:text-[#3b82f6]",
  },
};

export function TodayShiftMonitorKPISkeleton() {
  return (
    <div
      className={TODAY_SHIFT_KPI_GRID_CLASS}
      role="status"
      aria-busy="true"
      aria-label="Loading shift monitor metrics"
      data-testid="shift-kpi-skeleton"
    >
      {TODAY_SHIFT_KPI_METRICS.map((metric) => (
        <div
          key={metric.key}
          data-testid={`shift-kpi-skeleton-card-${metric.status}`}
          className={`${TODAY_SHIFT_KPI_CARD_HEIGHT_CLASS} rounded-lg border border-[var(--color-hairline)] dark:border-[#262626] bg-[var(--color-canvas-elevated)] dark:bg-[#171717] p-3 sm:p-3.5 flex flex-col justify-between animate-pulse`}
        >
          <div className="flex items-center gap-1.5">
            <div className="h-3.5 w-3.5 rounded-full bg-[var(--color-hairline)] dark:bg-[#262626]" />
            <div className="h-3 w-16 rounded bg-[var(--color-hairline)] dark:bg-[#262626]" />
          </div>
          <div className="h-7 w-12 rounded bg-[var(--color-hairline)] dark:bg-[#262626]" />
        </div>
      ))}
    </div>
  );
}

function TodayShiftMonitorKPIStripBase({
  summary = EMPTY_TODAY_SHIFT_SUMMARY,
  activeStatus = "all",
  onSelectStatus,
  isLoading = false,
}: TodayShiftMonitorKPIStripProps) {
  const handleCardPress = useCallback(
    (clickedStatus: TodayShiftKPIStatus) => {
      if (!onSelectStatus) return;
      onSelectStatus(resolveNextMonitorStatus(activeStatus, clickedStatus));
    },
    [activeStatus, onSelectStatus]
  );

  if (isLoading) {
    return <TodayShiftMonitorKPISkeleton />;
  }

  return (
    <div
      role="group"
      aria-label="Shift monitor status filters"
      data-testid="shift-kpi-strip"
      className={TODAY_SHIFT_KPI_GRID_CLASS}
    >
      {TODAY_SHIFT_KPI_METRICS.map((metric) => {
        const Icon = KPI_ICONS[metric.key];
        const styles = KPI_TONE_STYLES[metric.key];
        const isSelected = activeStatus === metric.status;
        const count = summary[metric.key] ?? 0;

        return (
          <button
            key={metric.key}
            type="button"
            aria-pressed={isSelected}
            aria-label={`${metric.label}: ${count}`}
            data-testid={`shift-kpi-card-${metric.status}`}
            data-selected={isSelected ? "true" : "false"}
            onClick={() => handleCardPress(metric.status)}
            className={`${TODAY_SHIFT_KPI_CARD_HEIGHT_CLASS} group relative flex flex-col justify-between rounded-lg border p-3 sm:p-3.5 text-left cursor-pointer select-none transition-[border-color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0287c7] dark:focus-visible:ring-[#0ea5e9] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-canvas)] ${
              isSelected ? styles.selectedSurface : styles.baseSurface
            }`}
          >
            <div className="flex items-center justify-between gap-1.5 min-w-0">
              <div className={`flex items-center gap-1.5 min-w-0 text-xs font-medium leading-4 ${styles.labelColor}`}>
                <Icon size={13} className={`shrink-0 ${styles.iconColor}`} aria-hidden="true" />
                <span className="truncate">{metric.label}</span>
              </div>
              {isSelected && (
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${styles.dotBg}`}
                />
              )}
            </div>
            <div className={`font-mono text-2xl leading-none font-bold tabular-nums ${styles.valueColor}`}>
              {count}
            </div>
          </button>
        );
      })}
    </div>
  );
}

export const TodayShiftMonitorKPIStrip = React.memo(TodayShiftMonitorKPIStripBase);
TodayShiftMonitorKPIStrip.displayName = "TodayShiftMonitorKPIStrip";

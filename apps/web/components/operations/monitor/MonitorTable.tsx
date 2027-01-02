"use client";

import React from "react";
import { Plus, ShieldAlert } from "lucide-react";
import { Highlight } from "@/components/ui/Highlight";
import { captureMorphOrigin, type MorphOriginSource } from "@/components/ui/MorphSurface";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import type { User } from "@/lib/types/database";
import { formatDate, formatMachineLogReviewReason } from "@reachinternational/utils";
import type { MonitorSort } from "@/lib/operations/monitor-state";
import {
  formatTime,
  getMonitorRowFlags,
  getRowKey,
} from "@/lib/operations/monitor-format";
import { StatusBadge } from "./StatusBadge";
import { MonitorRowMenu } from "./MonitorRowMenu";
import { ShiftBadge } from "./ShiftBadge";

export interface MonitorTableProps {
  rows: TodayShiftMonitorRow[];
  searchQuery: string;
  canEnterLog: boolean;
  isAdmin?: boolean;
  canEditEntry?: boolean;
  operators?: User[];
  selectedDate?: string;
  isRangeMode?: boolean;
  sort: MonitorSort;
  isPending: boolean;
  onSortChange: (sort: MonitorSort) => void;
  onInitiateAssign: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onEnterLog: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onAddShift?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onReviewFlag?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
}

/** Desktop (≥1024 px) high-density roster table. Presentation only. */
export const MonitorTable = React.memo(function MonitorTable({
  rows,
  searchQuery,
  canEnterLog,
  isAdmin = false,
  canEditEntry,
  operators = [],
  selectedDate,
  isRangeMode = false,
  sort,
  isPending,
  onSortChange,
  onInitiateAssign,
  onEnterLog,
  onAddShift,
  onReviewFlag,
}: MonitorTableProps) {
  return (
    <div
      aria-busy={isPending}
      className={`hidden lg:block rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden transition-opacity duration-150 ${isPending ? "opacity-60" : ""}`}
    >
      <table className="w-full text-xs">
        <thead>
          <tr className="bg-[var(--color-canvas)] border-b border-[var(--color-hairline)]">
            <th className="px-3 py-2 text-left font-semibold text-muted-foreground">#</th>
            {isRangeMode && (
              <th className="px-3 py-2 text-left font-semibold text-muted-foreground whitespace-nowrap">Date</th>
            )}
            <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Operator</th>
            <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Machine</th>
            <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Client</th>
            <th className="px-3 py-2 text-left font-semibold text-muted-foreground whitespace-nowrap">Shift</th>
            <th
              className="px-3 py-2 text-left font-semibold text-muted-foreground whitespace-nowrap cursor-pointer select-none hover:bg-[var(--color-hairline-soft-surface)] transition-colors"
              onClick={() =>
                onSortChange(sort === "time_asc" ? "time_desc" : "time_asc")
              }
              title="Click to sort by shift timing"
              aria-sort={sort === "time_asc" ? "ascending" : sort === "time_desc" ? "descending" : "none"}
            >
              <div className="flex items-center gap-1">
                <span>Timing</span>
                <span className="text-[11px] font-bold text-sky-700 dark:text-sky-400">
                  {sort === "time_asc" ? "↑" : "↓"}
                </span>
              </div>
            </th>
            <th className="px-3 py-2 text-center font-semibold text-muted-foreground">Status</th>
            <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Entered By</th>
            <th className="px-3 py-2 text-left font-semibold text-muted-foreground">HMR</th>
            <th className="px-3 py-2 text-center font-semibold text-muted-foreground min-w-[170px] whitespace-nowrap">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={isRangeMode ? 11 : 10} className="px-3 py-8 text-center text-muted-foreground">
                No matching shifts found
              </td>
            </tr>
          ) : (
            rows.map((row, idx) => {
              const { isUnassigned, isEntered, isBreakdown, isMaintenance } =
                getMonitorRowFlags(row);

              return (
                <tr
                  key={getRowKey(row, idx)}
                  onMouseEnter={() => {
                    if (isUnassigned) {
                      void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                        m.prefetchAssignDrawer()
                      );
                    } else if (canEnterLog) {
                      void import("@/lib/operations/prefetch-shift-entry").then((m) =>
                        m.prefetchShiftEntryModalAndContext()
                      );
                    }
                  }}
                  onClick={(e) => {
                    if (isUnassigned) {
                      const assignBtn = e.currentTarget.querySelector<HTMLElement>(
                        '[data-assign-trigger="true"]'
                      );
                      onInitiateAssign(row, captureMorphOrigin(assignBtn ?? e));
                    }
                  }}
                  className={`border-b border-[var(--color-hairline)] last:border-b-0 transition-colors ${
                    isBreakdown
                      ? "bg-rose-500/[0.04] hover:bg-rose-500/10 cursor-pointer"
                      : isMaintenance
                        ? "bg-amber-500/[0.04] hover:bg-amber-500/10 cursor-pointer"
                        : isUnassigned
                          ? "bg-amber-500/[0.03] hover:bg-amber-500/10 cursor-pointer"
                          : "hover:bg-[var(--color-canvas)]/50"
                  }`}
                >
                  <td className="px-3 py-2 text-muted-foreground">{idx + 1}</td>

                  {isRangeMode && (
                    <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground whitespace-nowrap tabular-nums">
                      {row.log_date ? formatDate(row.log_date) : "—"}
                    </td>
                  )}

                  <td className="px-3 py-2">
                    {isUnassigned ? (
                      <span className="text-muted-foreground/60">-</span>
                    ) : (
                      <>
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight text={row.operator_name} query={searchQuery} />
                        </div>
                        {row.operator_employee_id && (
                          <div className="text-[10px] text-muted-foreground font-mono mt-0.5">
                            <span className="font-semibold text-sky-700 dark:text-sky-300">
                              <Highlight text={row.operator_employee_id} query={searchQuery} />
                            </span>
                          </div>
                        )}
                      </>
                    )}
                  </td>

                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onMouseEnter={() => {
                        void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                          m.prefetchAssignDrawer()
                        );
                      }}
                      onFocus={() => {
                        void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
                          m.prefetchAssignDrawer()
                        );
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onInitiateAssign(row, captureMorphOrigin(e));
                      }}
                      className="text-left group cursor-pointer"
                      title={
                        isBreakdown || isMaintenance
                          ? `Reactivate & assign ${row.machine_code}`
                          : `Assign personnel to ${row.machine_code}`
                      }
                    >
                      <div className="font-mono text-[11px] font-medium text-[var(--color-ink)] group-hover:text-sky-600 transition-colors">
                        <Highlight
                          text={row.machine_serial_number || row.machine_code}
                          query={searchQuery}
                        />
                      </div>
                      <div className="text-[10px] text-muted-foreground font-mono mt-0.5">
                        {row.machine_model && (
                          <span>
                            <Highlight text={row.machine_model} query={searchQuery} /> · 
                          </span>
                        )}
                        <Highlight text={row.machine_code} query={searchQuery} />
                      </div>
                    </button>
                  </td>

                  <td className="px-3 py-2 max-w-[160px]">
                    <div className="text-[var(--color-ink)] truncate">
                      <Highlight text={row.client_name} query={searchQuery} />
                    </div>
                    <div className="text-[10px] text-muted-foreground font-mono mt-0.5 truncate flex items-center gap-1">
                      {(row.client_code || row.client_id) && (
                        <span>
                          <Highlight text={row.client_code || row.client_id} query={searchQuery} />
                        </span>
                      )}
                      {(row.client_code || row.client_id) && (row.client_city || row.site_name) && (
                        <span>·</span>
                      )}
                      {(row.client_city || row.site_name) && (
                        <span className="text-[var(--color-ink)] font-sans font-medium">
                          <Highlight
                            text={row.client_city || row.site_name}
                            query={searchQuery}
                          />
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-3 py-2 whitespace-nowrap">
                    {isUnassigned ? (
                      <span className="text-muted-foreground/60 text-[10px]">—</span>
                    ) : row.client_shift_type === "variable" || !row.shift_code ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[var(--color-canvas)] text-muted-foreground border border-[var(--color-hairline)] whitespace-nowrap shrink-0">
                        {row.client_shift_type === "variable" ? "Variable" : "—"}
                      </span>
                    ) : (
                      <ShiftBadge
                        code={row.shift_code}
                        shiftType={row.client_shift_type}
                        variant="plain"
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 whitespace-nowrap shrink-0"
                      />
                    )}
                  </td>

                  <td className="px-3 py-2 text-muted-foreground text-[10px] whitespace-nowrap tabular-nums">
                    {isUnassigned || (!row.shift_start && !row.shift_end)
                      ? "—"
                      : `${formatTime(row.shift_start)} – ${formatTime(row.shift_end)}`}
                  </td>

                  <td className="px-3 py-2 text-center">
                    <div className="inline-flex flex-col items-center gap-1">
                      <StatusBadge row={row} />
                      {row.is_flagged_for_review && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onReviewFlag?.(row, captureMorphOrigin(e));
                          }}
                          title={
                            row.review_reasons?.length
                              ? `Flagged: ${row.review_reasons.map(formatMachineLogReviewReason).join(", ")}`
                              : "Flagged for review — click to inspect"
                          }
                          aria-label={`Review flagged log for ${row.machine_code}`}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <ShieldAlert size={10} className="shrink-0" />
                          <span>Review</span>
                        </button>
                      )}
                    </div>
                  </td>

                  <td className="px-3 py-2">
                    {isEntered && row.entered_by_name ? (
                      <div className="flex items-center gap-1">
                        <span className="text-muted-foreground">{row.entered_by_name}</span>
                        {row.entry_source && row.entry_source !== "operator" && (
                          <span className="inline-flex items-center rounded-full text-[9px] px-1 py-0 bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                            {row.entry_source}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-muted-foreground/50">—</span>
                    )}
                  </td>

                  <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground">
                    {row.start_meter != null && row.end_meter != null
                      ? `${row.start_meter} → ${row.end_meter}`
                      : row.start_meter != null
                        ? `${row.start_meter} → —`
                        : row.current_meter != null
                          ? `${row.current_meter}`
                          : "—"}
                  </td>

                  <td className="px-3 py-2 text-center">
                    <MonitorRowMenu
                      row={row}
                      canEnterLog={canEnterLog}
                      isAdmin={isAdmin}
                      canEditEntry={canEditEntry}
                      selectedDate={row.log_date || selectedDate}
                      operators={operators}
                      layout="table"
                      onInitiateAssign={onInitiateAssign}
                      onEnterLog={onEnterLog}
                      onAddShift={onAddShift}
                      onReviewFlag={onReviewFlag}
                    />
                  </td>
                </tr>
              );
            })
          )}

          {isPending && rows.length > 0 && (
            <tr aria-hidden="true">
              <td colSpan={isRangeMode ? 11 : 10} className="px-3 py-2">
                <div className="h-[36px] rounded-md bg-[var(--color-canvas)] animate-pulse" />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
});

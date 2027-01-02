"use client";

import React from "react";
import { UserCheck, AlertCircle, Wrench } from "lucide-react";
import { Badge } from "@/components/ui";
import { Highlight } from "@/components/ui/Highlight";
import { formatDate, formatMachineLogReviewReason, truncateOperatorName } from "@reachinternational/utils";
import type { TodayShiftMonitorRow } from "@/lib/data/operations/today-shift-monitor";
import type { User } from "@/lib/types/database";
import { captureMorphOrigin, type MorphOriginSource } from "@/components/ui/MorphSurface";
import { MonitorRowMenu } from "./monitor/MonitorRowMenu";
import { ShiftBadge } from "./monitor/ShiftBadge";
import { formatTime, getMonitorRowFlags } from "@/lib/operations/monitor-format";

export interface TodayShiftMonitorCardProps {
  row: TodayShiftMonitorRow;
  idx: number;
  searchQuery: string;
  canEnterLog: boolean;
  isAdmin?: boolean;
  canEditEntry?: boolean;
  onInitiateAssign: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onEnterLog: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onAddShift?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onReviewFlag?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  activeMenuCardKey?: string | null;
  setActiveMenuCardKey?: React.Dispatch<React.SetStateAction<string | null>>;
  menuRef?: React.RefObject<HTMLDivElement | null>;
  selectedDate?: string;
  showDate?: boolean;
  operators?: User[];
}

export function TodayShiftMonitorCard({
  row,
  idx,
  searchQuery,
  canEnterLog,
  isAdmin = false,
  canEditEntry,
  onInitiateAssign,
  onEnterLog,
  onAddShift,
  onReviewFlag,
  selectedDate,
  showDate = false,
  operators = [],
}: TodayShiftMonitorCardProps) {
  const { isUnassigned, isEntered, isBreakdown, isMaintenance } = getMonitorRowFlags(row);
  const fullOperatorName = row.operator_name || "Operator";
  const displayOperatorName = truncateOperatorName(fullOperatorName);


  return (
    <div
      className={`rounded-xl border border-[var(--color-hairline)] border-l-[3px] bg-[var(--color-canvas-elevated)] p-3.5 space-y-2 ${
        isEntered
          ? row.is_standby
            ? "border-l-amber-500"
            : "border-l-emerald-500"
          : isBreakdown
          ? "border-l-rose-500"
          : isMaintenance
          ? "border-l-amber-500"
          : isUnassigned
          ? "border-l-amber-500"
          : "border-l-amber-500"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex-1 min-w-0">
          {isUnassigned ? (
            isBreakdown ? (
              <div className="flex items-center gap-1.5 font-bold text-sm sm:text-base text-rose-600 dark:text-rose-400 min-w-0">
                <AlertCircle size={15} className="shrink-0" />
                <span className="truncate">Breakdown Machine</span>
              </div>
            ) : isMaintenance ? (
              <div className="flex items-center gap-1.5 font-bold text-sm sm:text-base text-[#ab570a] dark:text-[#fbbf24] min-w-0">
                <Wrench size={15} className="shrink-0" />
                <span className="truncate">Under Maintenance</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 font-bold text-sm sm:text-base text-[#ab570a] dark:text-[#fbbf24] min-w-0">
                <AlertCircle size={15} className="shrink-0" />
                <span className="truncate">Unassigned Machine</span>
              </div>
            )
          ) : (
            <div
              className="font-bold text-sm text-[var(--color-ink)] truncate"
              title={fullOperatorName}
            >
              <Highlight text={displayOperatorName} query={searchQuery} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {showDate && row.log_date && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[var(--color-canvas)] text-muted-foreground border border-[var(--color-hairline)] tabular-nums whitespace-nowrap">
              {formatDate(row.log_date)}
            </span>
          )}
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
                  : "Flagged for review — tap to inspect"
              }
              aria-label={`Review flagged log for ${row.machine_code}`}
              className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-800 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/20 cursor-pointer transition-colors"
            >
              Review
            </button>
          )}
          <Badge
            variant={
              isEntered
                ? (row.is_standby ? "warning" : "success")
                : isBreakdown
                ? "error"
                : isMaintenance
                ? "warning"
                : isUnassigned
                ? "warning"
                : "warning"
            }
            dot
            className={`text-xs font-semibold px-2 py-0.5 shrink-0 border-0 ${
              row.is_standby
                ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : isBreakdown
                ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                : isMaintenance
                ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : ""
            }`}
          >
            {isEntered
              ? (row.is_standby ? "Standby" : "Entered")
              : isBreakdown
              ? "Breakdown"
              : isMaintenance
              ? "Maintenance"
              : isUnassigned
              ? "Unassigned"
              : "Pending"}
          </Badge>
          <MonitorRowMenu
            row={row}
            canEnterLog={canEnterLog}
            isAdmin={isAdmin}
            canEditEntry={canEditEntry}
            selectedDate={row.log_date || selectedDate}
            operators={operators}
            layout="card-menu"
            onInitiateAssign={onInitiateAssign}
            onEnterLog={onEnterLog}
            onAddShift={onAddShift}
            onReviewFlag={onReviewFlag}
          />
        </div>
      </div>

      {/* Operator Subtitle */}
      {!isUnassigned && row.operator_employee_id && (
        <div className="text-xs text-muted-foreground font-mono">
          <span className="font-semibold text-sky-700 dark:text-sky-300">
            <Highlight text={row.operator_employee_id} query={searchQuery} />
          </span>
        </div>
      )}

      {/* Details List - Clean borderless rows for calm visual scanning */}
      <div className="text-xs space-y-1.5 pt-2 border-t border-[var(--color-hairline)]/60">
        {/* Machine: Model & Serial Number both */}
        <div className="flex items-baseline gap-2 py-0.5">
          <span className="w-24 shrink-0 text-muted-foreground font-medium">Machine:</span>
          <div className="flex items-baseline gap-1.5 flex-wrap min-w-0">
            <span className="font-semibold text-[var(--color-ink)] truncate">
              <Highlight text={row.machine_model || row.machine_code || "—"} query={searchQuery} />
            </span>
            {(() => {
              const serialText =
                row.machine_serial_number ||
                (row.machine_model && row.machine_code !== row.machine_model ? row.machine_code : null);
              if (!serialText) return null;
              const hasPrefix =
                serialText.trim().toUpperCase().startsWith("SN") ||
                serialText.trim().toUpperCase().startsWith("S/N");
              return (
                <span className="font-mono text-muted-foreground text-[11px] min-w-0 truncate">
                  ({hasPrefix ? "" : "SN: "}
                  <Highlight text={serialText} query={searchQuery} />)
                </span>
              );
            })()}
            {isEntered && isBreakdown ? (
              <span className="inline-flex items-center text-[9px] px-1.5 py-0 rounded-full font-medium bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                Breakdown
              </span>
            ) : isEntered && isMaintenance ? (
              <span className="inline-flex items-center text-[9px] px-1.5 py-0 rounded-full font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                Maintenance
              </span>
            ) : null}
          </div>
        </div>

        {/* Shift */}
        <div className="flex items-baseline gap-2 py-0.5">
          <span className="w-24 shrink-0 text-muted-foreground font-medium">Shift:</span>
          <div className="flex items-baseline gap-1.5 flex-wrap font-medium">
            <ShiftBadge
              code={row.shift_code}
              shiftType={row.client_shift_type}
              variant="plain"
              className="font-mono font-bold text-[var(--color-ink)]"
            />
            {(row.shift_start || row.shift_end) && (
              <span className="text-muted-foreground font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0">
                ({formatTime(row.shift_start)} – {formatTime(row.shift_end)})
              </span>
            )}
            {isEntered && isBreakdown ? (
              <span className="inline-flex items-center text-[9px] px-1.5 py-0 rounded-full font-medium bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                Breakdown
              </span>
            ) : isEntered && isMaintenance ? (
              <span className="inline-flex items-center text-[9px] px-1.5 py-0 rounded-full font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                Maintenance
              </span>
            ) : null}
          </div>
        </div>

        {/* Meter / HMR */}
        <div className="flex items-baseline gap-2 py-0.5">
          <span className="w-24 shrink-0 text-muted-foreground font-medium">HMR (Hours):</span>
          <span className="font-mono font-bold text-[var(--color-ink)] tabular-nums">
            {(() => {
              const start = row.start_meter;
              const end = row.end_meter;
              if (start != null && end != null) {
                return `${start} → ${end}`;
              }
              if (start != null) {
                return `${start} → ${end ?? "—"}`;
              }
              if (end != null) {
                return `— → ${end}`;
              }
              if (row.current_meter != null) {
                return `${row.current_meter}`;
              }
              return "—";
            })()}
          </span>
        </div>

        {/* Client */}
        <div className="flex items-baseline gap-2 py-0.5">
          <span className="w-24 shrink-0 text-muted-foreground font-medium">Client:</span>
          <span className="font-medium text-[var(--color-ink)] truncate">
            <Highlight text={row.client_name || "—"} query={searchQuery} />
          </span>
        </div>

        {/* Site */}
        <div className="flex items-baseline gap-2 py-0.5">
          <span className="w-24 shrink-0 text-muted-foreground font-medium">Site:</span>
          <span className="font-medium text-[var(--color-ink)] truncate">
            <Highlight
              text={row.client_city || row.site_name || "—"}
              query={searchQuery}
            />
          </span>
        </div>
      </div>

      {/* Entered By Attribution */}
      {isEntered && row.entered_by_name && (
        <div className="text-xs text-muted-foreground flex items-center gap-1.5 px-0.5 pt-0.5">
          <UserCheck size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>Entered by {row.entered_by_name}</span>
          {row.entry_source && row.entry_source !== "operator" && (
            <Badge variant="info" className="text-xs font-semibold px-1.5 py-0.5">
              {row.entry_source}
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}

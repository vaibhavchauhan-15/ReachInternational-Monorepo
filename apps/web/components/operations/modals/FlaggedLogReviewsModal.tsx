"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Edit2,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { Badge, Button, Modal, useToast, type MorphOriginSource } from "@/components/ui";
import type {
  FlaggedMachineLogReviewItem,
  FlaggedMachineLogReviewStatus,
  FlaggedMachineLogReviewsCounts,
  TodayShiftMonitorRow,
} from "@reachinternational/types";
import {
  formatDate,
  formatMachineLogReviewDelta,
  formatMachineLogReviewReason,
} from "@reachinternational/utils";
import {
  getFlaggedMachineLogReviewsAction,
  reviewMachineLogAction,
} from "@/app/actions/operators";

export type FlaggedReviewFilterTab = FlaggedMachineLogReviewStatus | "all";

export interface FlaggedLogReviewsModalProps {
  open: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  machineIdFilter?: string | null;
  machineCodeLabel?: string | null;
  onClearMachineFilter?: () => void;
  highlightLogId?: string | null;
  canEditEntry?: boolean;
  onEditShift?: (row: TodayShiftMonitorRow) => void;
  onReviewed?: (counts: FlaggedMachineLogReviewsCounts) => void;
}

const DEFAULT_COUNTS: FlaggedMachineLogReviewsCounts = {
  flagged: 0,
  approved: 0,
  rejected: 0,
  all: 0,
};

function toMonitorRow(item: FlaggedMachineLogReviewItem): TodayShiftMonitorRow {
  return {
    machine_id: item.machine_id,
    machine_code: item.machine_code,
    machine_model: item.machine_model,
    machine_serial_number: item.machine_serial_number,
    client_id: item.client_id,
    client_name: item.client_name,
    client_shift_type: item.client_shift_type,
    operator_id: item.operator_id,
    operator_name: item.operator_name,
    operator_employee_id: item.operator_employee_id,
    shift_code: item.shift_code,
    shift_name: item.shift,
    shift_start: item.start_time,
    shift_end: item.end_time,
    status: "entered",
    log_id: item.log_id,
    entered_by: null,
    entered_by_name: item.entered_by_name,
    entry_source: item.entry_source,
    log_date: item.log_date,
    start_meter: item.start_meter,
    end_meter: item.end_meter,
    running_hours: item.running_hours,
    remarks: null,
    is_standby: item.is_standby,
    standby_reason: item.standby_reason,
    is_flagged_for_review: item.status === "flagged",
    review_status: item.status,
    review_reasons: item.flagged_reasons,
    review_notes: item.review_notes,
  };
}

function formatNeighborSummary(
  neighbor: FlaggedMachineLogReviewItem["prev_log"] | FlaggedMachineLogReviewItem["next_log"],
  kind: "prev" | "next"
): string {
  if (!neighbor) return "None";
  const meter = kind === "prev" ? neighbor.end_meter : neighbor.start_meter;
  const meterLabel = meter != null ? String(meter) : "—";
  const shiftLabel = neighbor.shift_code ? `Shift ${neighbor.shift_code}` : "Variable";
  return `${meterLabel} (${formatDate(neighbor.log_date)} · ${shiftLabel})`;
}

export function FlaggedLogReviewsModal({
  open,
  onClose,
  origin,
  machineIdFilter = null,
  machineCodeLabel = null,
  onClearMachineFilter,
  highlightLogId = null,
  canEditEntry = false,
  onEditShift,
  onReviewed,
}: FlaggedLogReviewsModalProps) {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<FlaggedReviewFilterTab>("flagged");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<FlaggedMachineLogReviewsCounts>(DEFAULT_COUNTS);
  const [rows, setRows] = useState<FlaggedMachineLogReviewItem[]>([]);
  const [noteByLogId, setNoteByLogId] = useState<Record<string, string>>({});
  const [actingLogId, setActingLogId] = useState<string | null>(null);

  const loadReviews = useCallback(
    async (tab: FlaggedReviewFilterTab, machineId: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const res = await getFlaggedMachineLogReviewsAction({
          status: tab,
          machineId,
          limit: 100,
        });
        if (!res.success || !res.data) {
          setError(res.error || "Failed to load flagged reviews");
          return;
        }
        setCounts(res.data.counts);
        setRows(res.data.rows);
        if (!machineId && res.data.counts) {
          onReviewed?.(res.data.counts);
        }
      } catch (err: any) {
        setError(err?.message || "Failed to load flagged reviews");
      } finally {
        setLoading(false);
      }
    },
    [onReviewed]
  );

  useEffect(() => {
    if (!open) return;
    void loadReviews(activeTab, machineIdFilter);
  }, [open, activeTab, machineIdFilter, loadReviews]);

  const handleDecision = async (
    item: FlaggedMachineLogReviewItem,
    decision: "approved" | "rejected"
  ) => {
    setActingLogId(item.log_id);
    try {
      const notes = noteByLogId[item.log_id]?.trim() || null;
      const res = await reviewMachineLogAction({
        logId: item.log_id,
        status: decision,
        notes,
      });
      if (!res.success) {
        toast("error", "Review Failed", res.error || "Unable to save review decision.");
        return;
      }

      toast(
        "success",
        decision === "approved" ? "Shift Approved" : "Shift Rejected",
        decision === "approved"
          ? `${item.machine_code} (${formatDate(item.log_date)}) marked as approved.`
          : `${item.machine_code} (${formatDate(item.log_date)}) rejected and neighbors reconciled.`
      );
      await loadReviews(activeTab, machineIdFilter);
    } catch (err: any) {
      toast("error", "Review Failed", err?.message || "Unexpected error");
    } finally {
      setActingLogId(null);
    }
  };

  const tabs: Array<{ key: FlaggedReviewFilterTab; label: string; count: number }> = [
    { key: "flagged", label: "Pending Review", count: counts.flagged },
    { key: "approved", label: "Approved", count: counts.approved },
    { key: "rejected", label: "Rejected", count: counts.rejected },
    { key: "all", label: "All", count: counts.all },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      origin={origin}
      title="Flagged HMR Reviews"
      size="lg"
      bodyClassName="max-h-[75vh] overflow-y-auto px-4 py-4 sm:px-6 space-y-4"
    >
      <div className="space-y-3">
        {/* Scope + Refresh */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-xs text-muted-foreground">
              Cross-date audit queue for continuity gaps, zero-hour anomalies, and standby shifts.
            </span>
            {machineIdFilter && (
              <button
                type="button"
                onClick={onClearMachineFilter}
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 cursor-pointer"
              >
                <span>Machine: {machineCodeLabel || machineIdFilter.slice(0, 8)}</span>
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadReviews(activeTab, machineIdFilter)}
            disabled={loading}
            className="min-h-[36px] px-2.5 text-xs gap-1.5 shrink-0"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </Button>
        </div>

        {/* Status Filter Tabs */}
        <div
          role="tablist"
          aria-label="Flagged Review Status Tabs"
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-canvas)]"
                    : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] hover:bg-[var(--color-canvas-elevated)]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded-full tabular-nums ${
                    isActive
                      ? "bg-[var(--color-canvas)]/20 text-[var(--color-canvas)]"
                      : "bg-[var(--color-hairline-soft-surface)] text-muted-foreground"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Error */}
        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            <AlertTriangle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* List */}
        {loading && rows.length === 0 ? (
          <div className="space-y-2.5">
            <div className="h-28 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] animate-pulse" />
            <div className="h-28 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] animate-pulse" />
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--color-hairline)] bg-[var(--color-canvas)] px-6 py-10 text-center space-y-2">
            <CheckCircle2 size={24} className="mx-auto text-emerald-600 dark:text-emerald-400" />
            <p className="text-sm font-semibold text-[var(--color-ink)]">
              {activeTab === "flagged"
                ? "No pending HMR review flags"
                : `No ${activeTab} reviews found`}
            </p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              When operators or supervisors log an HMR continuity gap or anomaly, or when out-of-order shifts wait for a missing middle shift, they appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {rows.map((item) => {
              const prevDelta = formatMachineLogReviewDelta(item.prev_gap_hours);
              const nextDelta = formatMachineLogReviewDelta(item.next_gap_hours);
              const isHighlighted = Boolean(highlightLogId && highlightLogId === item.log_id);
              const isActing = actingLogId === item.log_id;
              const isPending = item.status === "flagged";

              return (
                <div
                  key={item.review_id}
                  data-testid={`flagged-review-card-${item.log_id}`}
                  className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                    isHighlighted
                      ? "border-amber-500 bg-amber-500/[0.07]"
                      : "border-[var(--color-hairline)] bg-[var(--color-canvas)]"
                  }`}
                >
                  {/* Header */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[var(--color-ink)]">
                          {item.machine_code}
                        </span>
                        {item.machine_model && (
                          <span className="text-xs text-muted-foreground">
                            · {item.machine_model}
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground">
                          · {item.client_name}
                        </span>
                      </div>
                      <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-medium text-[var(--color-ink)]">
                          {formatDate(item.log_date)}
                        </span>
                        <span>·</span>
                        <span className="font-mono">
                          {item.shift_code ? `Shift ${item.shift_code}` : "Variable Shift"}
                        </span>
                        {item.start_time && item.end_time && (
                          <span className="font-mono tabular-nums">
                            ({item.start_time}–{item.end_time})
                          </span>
                        )}
                        <span>·</span>
                        <span>{item.operator_name}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.status === "flagged" ? (
                        <Badge variant="warning" dot className="text-[11px] font-semibold">
                          Pending Review
                        </Badge>
                      ) : item.status === "approved" ? (
                        <Badge variant="success" dot className="text-[11px] font-semibold">
                          Approved
                        </Badge>
                      ) : (
                        <Badge variant="error" dot className="text-[11px] font-semibold">
                          Rejected
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Reason Pills */}
                  {item.flagged_reasons.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.flagged_reasons.map((reason) => (
                        <span
                          key={reason}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                        >
                          <ShieldAlert size={11} className="shrink-0" />
                          <span>{formatMachineLogReviewReason(reason)}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Chronological HMR Chain Comparison */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Prev Close HMR
                      </div>
                      <div className="font-mono font-medium text-[var(--color-ink)] truncate tabular-nums mt-0.5">
                        {formatNeighborSummary(item.prev_log, "prev")}
                      </div>
                      {prevDelta && (
                        <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mt-0.5">
                          {prevDelta}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        This Shift Entry
                      </div>
                      <div className="font-mono font-bold text-[var(--color-ink)] tabular-nums mt-0.5">
                        {item.start_meter ?? "—"} → {item.end_meter ?? "—"} ({item.running_hours}h)
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {item.is_standby
                          ? `Standby${item.standby_reason ? `: ${item.standby_reason}` : ""}`
                          : item.is_breakdown
                            ? `Breakdown (${item.breakdown_minutes}m)`
                            : `By ${item.entered_by_name || item.operator_name}`}
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Next Open HMR
                      </div>
                      <div className="font-mono font-medium text-[var(--color-ink)] truncate tabular-nums mt-0.5">
                        {formatNeighborSummary(item.next_log, "next")}
                      </div>
                      {nextDelta && (
                        <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mt-0.5">
                          {nextDelta}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Review Metadata / Controls */}
                  {isPending ? (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-0.5">
                      <input
                        type="text"
                        value={noteByLogId[item.log_id] ?? ""}
                        onChange={(e) =>
                          setNoteByLogId((prev) => ({
                            ...prev,
                            [item.log_id]: e.target.value,
                          }))
                        }
                        placeholder="Optional review note..."
                        aria-label={`Review note for ${item.machine_code} on ${item.log_date}`}
                        maxLength={300}
                        className="flex-1 min-h-[40px] rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] px-3 text-xs text-[var(--color-ink)] placeholder:text-muted-foreground focus:border-sky-500 focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canEditEntry && onEditShift && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isActing}
                            onClick={() => onEditShift(toMonitorRow(item))}
                            className="min-h-[40px] px-3 text-xs font-semibold gap-1.5 cursor-pointer"
                          >
                            <Edit2 size={12} />
                            <span>Edit Shift</span>
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isActing}
                          onClick={() => void handleDecision(item, "rejected")}
                          className="min-h-[40px] px-3 text-xs font-semibold gap-1.5 border border-rose-500/35 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <XCircle size={13} />
                          <span>Reject</span>
                        </Button>
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={isActing}
                          onClick={() => void handleDecision(item, "approved")}
                          className="min-h-[40px] px-3 text-xs font-semibold gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                        >
                          <CheckCircle2 size={13} />
                          <span>Approve</span>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground pt-0.5">
                      <div>
                        <span>
                          Reviewed by{" "}
                          <strong className="text-[var(--color-ink)]">
                            {item.reviewed_by_name || "Reviewer"}
                          </strong>
                        </span>
                        {item.review_notes && (
                          <span className="ml-2 italic">“{item.review_notes}”</span>
                        )}
                      </div>
                      {canEditEntry && onEditShift && item.status !== "rejected" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => onEditShift(toMonitorRow(item))}
                          className="min-h-[36px] px-2.5 text-xs gap-1 cursor-pointer"
                        >
                          <Edit2 size={12} />
                          <span>Edit Shift</span>
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

"use client";

import { useState, useEffect } from "react";
import { Modal, Badge, Skeleton } from "@/components/ui";
import { History, AlertCircle } from "lucide-react";
import { getMachineHourLogsAction } from "@/app/actions/machines";
import type { Machine } from "@/lib/types/database";
import { formatDate } from "@reachinternational/utils";

interface MachineHistoryQuickModalProps {
  machine: Machine | null;
  open: boolean;
  onClose: () => void;
}

interface MachineHourLogHistoryItem {
  id?: string;
  log_date?: string | null;
  start_meter?: number | string | null;
  end_meter?: number | string | null;
  running_hours?: number | string | null;
  overtime_hours?: number | string | null;
  is_breakdown?: boolean | null;
  operator?: {
    full_name?: string | null;
  } | null;
}

// Client session cache for on-demand machine running hour logs
const historySessionCache = new Map<string, MachineHourLogHistoryItem[]>();

export function MachineHistoryQuickModal({
  machine,
  open,
  onClose,
}: MachineHistoryQuickModalProps) {
  const [logs, setLogs] = useState<MachineHourLogHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !machine?.id) {
      return;
    }

    const machineId = machine.id;

    // Check client session cache first: instant second opening
    if (historySessionCache.has(machineId)) {
      setLogs(historySessionCache.get(machineId) || []);
      setLoading(false);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    getMachineHourLogsAction(machineId)
      .then((res) => {
        if (!active) return;
        if (res.success && res.logs) {
          const rows = res.logs as MachineHourLogHistoryItem[];
          historySessionCache.set(machineId, rows);
          setLogs(rows);
        } else {
          setError(res.error || "Failed to load running logs");
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load logs");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, machine?.id]);

  if (!machine) return null;

  const serialNumber = machine.serial_number?.trim() || "";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span>
          Running Hours History —{" "}
          <span className="whitespace-nowrap">{machine.machine_id || "Machine"}</span>
        </span>
      }
      size="xl"
      bodyClassName="p-3.5 sm:p-5"
    >
      <div className="space-y-3.5 sm:space-y-4">
        {/* Machine Summary Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 p-3 rounded-xl bg-[var(--color-hairline-soft-surface)] border border-[var(--color-hairline)] text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
            <span className="font-mono font-bold text-[var(--color-ink)] whitespace-nowrap shrink-0">
              {machine.machine_id || "—"}
            </span>
            <span className="inline-flex items-center gap-2 min-w-0">
              <span className="text-[var(--color-mute)]" aria-hidden="true">
                •
              </span>
              <span className="font-medium text-[var(--color-body)] break-words">
                {machine.model || "—"}
              </span>
            </span>
            {serialNumber && (
              <span className="font-mono text-[11px] font-semibold text-[var(--color-mute)] bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded px-1.5 py-0.5 break-all">
                SN: {serialNumber}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--color-hairline)] shrink-0">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[var(--color-mute)]">
              Current Meter:
            </span>
            <span className="font-mono font-bold tabular-nums text-sky-600 dark:text-sky-400">
              {machine.hour_meter ?? 0} hrs
            </span>
          </div>
        </div>

        {/* Loading Skeleton */}
        {loading && (
          <div
            className="space-y-2.5"
            role="status"
            aria-busy="true"
            aria-label="Loading running logs"
          >
            {/* Mobile card skeletons */}
            <div className="space-y-2 sm:hidden">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-3.5 w-24 rounded" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Skeleton className="h-8 w-full rounded-lg" />
                    <Skeleton className="h-8 w-full rounded-lg" />
                    <Skeleton className="h-8 w-full rounded-lg" />
                  </div>
                  <Skeleton className="h-3 w-32 rounded" />
                </div>
              ))}
            </div>

            {/* Tablet & Desktop table skeletons */}
            <div className="hidden sm:block rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden p-3 space-y-2.5">
              <Skeleton className="h-6 w-full rounded" />
              {[0, 1, 2, 3].map((idx) => (
                <Skeleton key={idx} className="h-9 w-full rounded" />
              ))}
            </div>
          </div>
        )}

        {/* Error Notice */}
        {!loading && error && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs"
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span className="break-words min-w-0">{error}</span>
          </div>
        )}

        {/* Loaded Logs */}
        {!loading && !error && (
          <>
            {logs.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-[var(--color-mute)] space-y-1">
                <History className="h-8 w-8 mx-auto text-[var(--color-mute)]/50 mb-2" />
                <p className="font-semibold text-[var(--color-ink)]">
                  No Running Logs Recorded Yet
                </p>
                <p className="text-[11px]">
                  Daily running entries by operators will appear here automatically.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Touch Cards (<= 640px) */}
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Machine running hours history list"
                  className="sm:hidden max-h-[55dvh] overflow-y-auto space-y-2 pr-0.5 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
                >
                  {logs.map((log, idx) => {
                    const operatorName = log.operator?.full_name || "—";
                    const runHours = Number(log.running_hours) || 0;
                    const otHours = Number(log.overtime_hours) || 0;
                    return (
                      <div
                        key={`${log.id || "log"}-${idx}`}
                        className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--color-ink)]">
                            {log.log_date ? formatDate(log.log_date) : "—"}
                          </span>
                          {log.is_breakdown ? (
                            <Badge variant="overdue" className="text-[10px] px-2 py-0.5 shrink-0">
                              Breakdown
                            </Badge>
                          ) : (
                            <Badge variant="success" className="text-[10px] px-2 py-0.5 shrink-0">
                              Operational
                            </Badge>
                          )}
                        </div>

                        <div className="grid grid-cols-2 min-[440px]:grid-cols-3 gap-2 text-[11px]">
                          <div className="col-span-2 min-[440px]:col-span-1 rounded-lg bg-[var(--color-hairline-soft-surface)] px-2.5 py-1.5 min-w-0">
                            <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--color-mute)]">
                              Meter
                            </div>
                            <div className="font-mono font-semibold text-[var(--color-ink)] tabular-nums truncate">
                              {log.start_meter ?? "—"} → {log.end_meter ?? "—"}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[var(--color-hairline-soft-surface)] px-2.5 py-1.5 min-w-0">
                            <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--color-mute)]">
                              Run Hrs
                            </div>
                            <div className="font-mono font-bold text-sky-600 dark:text-sky-400 tabular-nums">
                              {runHours} hrs
                            </div>
                          </div>
                          <div className="rounded-lg bg-[var(--color-hairline-soft-surface)] px-2.5 py-1.5 min-w-0">
                            <div className="text-[9px] font-bold uppercase tracking-wider text-[var(--color-mute)]">
                              OT
                            </div>
                            <div className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                              {otHours > 0 ? `+${otHours} hrs` : "—"}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-[var(--color-hairline)]">
                          <span className="text-[var(--color-mute)] shrink-0">Operator</span>
                          <span
                            className="font-medium text-[var(--color-ink)] truncate text-right"
                            title={operatorName}
                          >
                            {operatorName}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Tablet & Desktop Table (>= 641px) */}
                <div className="hidden sm:block rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] overflow-hidden">
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Machine running hours history table"
                    className="max-h-[58dvh] overflow-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 focus-visible:ring-inset"
                  >
                    <table className="w-full min-w-[620px] text-left border-collapse">
                      <thead className="bg-[var(--color-hairline-soft-surface)] sticky top-0 z-10 text-[10px] uppercase font-bold text-[var(--color-mute)] tracking-wider border-b border-[var(--color-hairline)]">
                        <tr>
                          <th className="p-2.5 pl-3 whitespace-nowrap">Date</th>
                          <th className="p-2.5 whitespace-nowrap">Start</th>
                          <th className="p-2.5 whitespace-nowrap">End</th>
                          <th className="p-2.5 whitespace-nowrap">Run Hours</th>
                          <th className="p-2.5 whitespace-nowrap">OT</th>
                          <th className="p-2.5 whitespace-nowrap">Operator</th>
                          <th className="p-2.5 pr-3 whitespace-nowrap">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--color-hairline)] font-mono text-[11px]">
                        {logs.map((log, idx) => {
                          const operatorName = log.operator?.full_name || "—";
                          const runHours = Number(log.running_hours) || 0;
                          const otHours = Number(log.overtime_hours) || 0;
                          return (
                            <tr
                              key={`${log.id || "log"}-${idx}`}
                              className="hover:bg-[var(--color-hairline-soft-surface)]/40 transition-colors"
                            >
                              <td className="p-2.5 pl-3 text-[var(--color-ink)] font-semibold font-sans whitespace-nowrap">
                                {log.log_date ? formatDate(log.log_date) : "—"}
                              </td>
                              <td className="p-2.5 text-[var(--color-mute)] tabular-nums whitespace-nowrap">
                                {log.start_meter ?? "—"}
                              </td>
                              <td className="p-2.5 text-[var(--color-ink)] font-bold tabular-nums whitespace-nowrap">
                                {log.end_meter ?? "—"}
                              </td>
                              <td className="p-2.5 text-sky-600 dark:text-sky-400 font-bold tabular-nums whitespace-nowrap">
                                {runHours} hrs
                              </td>
                              <td className="p-2.5 text-amber-600 dark:text-amber-400 tabular-nums whitespace-nowrap">
                                {otHours > 0 ? `+${otHours}` : "—"}
                              </td>
                              <td
                                className="p-2.5 font-sans truncate max-w-[160px]"
                                title={operatorName}
                              >
                                {operatorName}
                              </td>
                              <td className="p-2.5 pr-3 font-sans whitespace-nowrap">
                                {log.is_breakdown ? (
                                  <Badge variant="overdue" className="text-[9px] px-1.5 py-0">
                                    Breakdown
                                  </Badge>
                                ) : (
                                  <Badge variant="success" className="text-[9px] px-1.5 py-0">
                                    Operational
                                  </Badge>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

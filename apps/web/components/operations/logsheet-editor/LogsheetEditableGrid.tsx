"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Link2,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  formatDate,
  formatShiftSlotName,
  isLogsheetRowDirty,
  isZeroRunningHoursEntry,
  stripBreakdownPrefixForRemarks,
  ZERO_HMR_MIN_REMARKS_LENGTH,
  type LogsheetDraftRow,
  type LogsheetGridValidation,
  type LogsheetShiftCodeOption,
} from "@reachinternational/utils";

function LogsheetRowRemarkInput({
  row,
  rowLabelSuffix,
  continuityMsg,
  isDirty,
  compact,
  onChange,
}: {
  row: LogsheetDraftRow;
  rowLabelSuffix: string;
  continuityMsg?: string;
  isDirty: boolean;
  compact?: boolean;
  onChange: (value: string) => void;
}) {
  if (row.isStandby) return null;
  const sN = Number(row.startMeterInput);
  const eN = Number(row.endMeterInput);
  const isZeroRow =
    row.startMeterInput.trim() !== "" &&
    row.endMeterInput.trim() !== "" &&
    isZeroRunningHoursEntry({
      startMeter: sN,
      endMeter: eN,
      isStandby: row.isStandby,
      isBreakdown: row.isBreakdown,
    });
  const needsRemark = isZeroRow || Boolean(continuityMsg) || row.remarks.trim() !== "";
  if (!needsRemark) return null;

  const cleanLen = stripBreakdownPrefixForRemarks(row.remarks).length;
  const isMissingRequired =
    (isZeroRow || (Boolean(continuityMsg) && isDirty)) &&
    cleanLen < ZERO_HMR_MIN_REMARKS_LENGTH;

  return (
    <div className={compact ? "mt-1.5 max-w-[185px]" : "flex flex-col gap-1"}>
      {!compact && (
        <div className="flex items-center justify-between text-[10px]">
          <span className="font-medium text-muted-foreground">
            Remarks{isZeroRow || continuityMsg ? " *" : ""}
          </span>
          {isMissingRequired && (
            <span className="font-mono text-amber-700 dark:text-amber-400">
              {cleanLen}/{ZERO_HMR_MIN_REMARKS_LENGTH} chars
            </span>
          )}
        </div>
      )}
      <input
        type="text"
        maxLength={500}
        value={row.remarks}
        onChange={(e) => onChange(e.target.value)}
        placeholder={
          isZeroRow
            ? `Explain 0h run (min ${ZERO_HMR_MIN_REMARKS_LENGTH} chars)`
            : `Explain HMR gap (min ${ZERO_HMR_MIN_REMARKS_LENGTH} chars)`
        }
        title={
          row.remarks ||
          (isZeroRow
            ? "Remark required for identical Start and Closed HMR"
            : "Remark required for HMR continuity gap")
        }
        aria-label={`Remarks for ${rowLabelSuffix}`}
        className={cn(
          "w-full border bg-background text-foreground placeholder:text-muted-foreground/60 focus:border-sky-500 focus:outline-none",
          compact ? "h-7 rounded-md px-2 text-[11px]" : "h-9 rounded-lg px-2.5 text-xs",
          isMissingRequired ? "border-amber-500/70" : "border-border"
        )}
      />
    </div>
  );
}
import { Badge, CustomTimePicker, MotionCollapse, Switch } from "@/components/ui";
import { cn } from "@/lib/utils";
import {
  LogsheetOperatorCombobox,
  type LogsheetOperatorOption,
} from "./LogsheetOperatorCombobox";
import { LogsheetShiftCombobox } from "./LogsheetShiftCombobox";

export interface LogsheetEditableGridProps {
  rows: LogsheetDraftRow[];
  shiftType: "fixed" | "variable";
  shiftCodes: LogsheetShiftCodeOption[];
  operators: LogsheetOperatorOption[];
  validation: LogsheetGridValidation;
  onUpdateRow: (rowKey: string, patch: Partial<LogsheetDraftRow>) => void;
  onRevertRow: (rowKey: string) => void;
  onAddExtraRow: (logDate: string) => void;
  onRemoveAddedRow: (rowKey: string) => void;
}

function getShortWeekday(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "UTC",
  }).format(dt);
}

function getComputedRunningHours(row: LogsheetDraftRow): {
  text: string;
  valid: boolean;
} {
  const s = row.startMeterInput.trim();
  const e = row.endMeterInput.trim();
  if (!s || !e) return { text: "—", valid: true };
  const sNum = Number(s);
  const eNum = Number(e);
  if (!Number.isFinite(sNum) || !Number.isFinite(eNum)) {
    return { text: "Err", valid: false };
  }
  const diff = Math.round((eNum - sNum) * 100) / 100;
  if (diff < 0 || diff > 24) {
    return { text: `${diff.toFixed(2)}h`, valid: false };
  }
  return { text: `${diff.toFixed(2)}h`, valid: true };
}

function renderRowStatusBadge(row: LogsheetDraftRow) {
  if (row.isStandby) {
    return (
      <Badge variant="spare" className="text-[10px] px-1.5 py-0">
        Standby
      </Badge>
    );
  }
  if (row.baseKind === "entered") {
    return (
      <Badge variant="success" className="text-[10px] px-1.5 py-0">
        Entered
      </Badge>
    );
  }
  if (row.baseKind === "pending") {
    return (
      <Badge variant="warning" className="text-[10px] px-1.5 py-0">
        Pending
      </Badge>
    );
  }
  if (row.baseKind === "new") {
    return (
      <Badge variant="info" className="text-[10px] px-1.5 py-0">
        Added Slot
      </Badge>
    );
  }
  return (
    <Badge variant="info" className="text-[10px] px-1.5 py-0">
      Unassigned
    </Badge>
  );
}

export function LogsheetEditableGrid({
  rows,
  shiftType,
  shiftCodes,
  operators,
  validation,
  onUpdateRow,
  onRevertRow,
  onAddExtraRow,
  onRemoveAddedRow,
}: LogsheetEditableGridProps) {
  const [activeOperatorRowKey, setActiveOperatorRowKey] = useState<string | null>(
    null
  );
  const [activeOperatorAnchor, setActiveOperatorAnchor] =
    useState<HTMLElement | null>(null);

  const [activeShiftRowKey, setActiveShiftRowKey] = useState<string | null>(
    null
  );
  const [activeShiftAnchor, setActiveShiftAnchor] =
    useState<HTMLElement | null>(null);

  const operatorMap = useMemo(() => {
    const map = new Map<string, LogsheetOperatorOption>();
    for (const op of operators) map.set(op.id, op);
    return map;
  }, [operators]);

  const shiftCodeMap = useMemo(() => {
    const map = new Map<string, LogsheetShiftCodeOption>();
    for (const sc of shiftCodes) {
      map.set(sc.code.toUpperCase(), sc);
    }
    return map;
  }, [shiftCodes]);

  // Precompute day block metadata so each date shows its header cleanly once
  const dayGroupMeta = useMemo(() => {
    const dateOrder = new Map<string, number>();
    const rowCountByDate = new Map<string, number>();
    const days: Array<{ logDate: string; rows: LogsheetDraftRow[] }> = [];
    const byDate = new Map<string, LogsheetDraftRow[]>();
    for (const r of rows) {
      if (!dateOrder.has(r.logDate)) {
        dateOrder.set(r.logDate, dateOrder.size);
        const list: LogsheetDraftRow[] = [];
        byDate.set(r.logDate, list);
        days.push({ logDate: r.logDate, rows: list });
      }
      rowCountByDate.set(r.logDate, (rowCountByDate.get(r.logDate) ?? 0) + 1);
      byDate.get(r.logDate)!.push(r);
    }
    return { dateOrder, rowCountByDate, days };
  }, [rows]);

  const activeOperatorRow = useMemo(
    () => rows.find((r) => r.rowKey === activeOperatorRowKey) ?? null,
    [rows, activeOperatorRowKey]
  );

  const activeShiftRow = useMemo(
    () => rows.find((r) => r.rowKey === activeShiftRowKey) ?? null,
    [rows, activeShiftRowKey]
  );

  const buildShiftOptionsForRow = (row: LogsheetDraftRow) => {
    const crossesMidnight = !row.isStandby && row.endTime <= row.startTime;
    const list = [...shiftCodes];
    if (
      row.shiftCode &&
      !list.some(
        (sc) => sc.code.toUpperCase() === row.shiftCode?.toUpperCase()
      )
    ) {
      list.push({
        id: `legacy-${row.shiftCode}`,
        code: row.shiftCode,
        name: `Shift ${row.shiftCode}`,
        start_time: row.startTime,
        end_time: row.endTime,
        crosses_midnight: crossesMidnight,
        scheduled_minutes: 480,
        normal_minutes: 480,
        display_order: 99,
      });
    }
    return list;
  };

  const resolveRowOperator = (
    row: LogsheetDraftRow
  ): LogsheetOperatorOption | null => {
    if (!row.operatorId) return null;
    return (
      operatorMap.get(row.operatorId) ??
      (row.originalOperatorName
        ? {
            id: row.operatorId,
            full_name: row.originalOperatorName,
            employee_id: row.originalOperatorEmployeeId,
            role: "operator",
            status: row.originalOperatorStatus ?? "inactive",
            isHistoricalInactive: row.originalOperatorStatus !== "active",
          }
        : row.assignedOperatorName
          ? {
              id: row.operatorId,
              full_name: row.assignedOperatorName,
              employee_id: row.assignedOperatorEmployeeId,
              role: "operator",
              status: row.originalOperatorStatus ?? "active",
            }
          : null)
    );
  };

  const handleShiftSelect = (rowKey: string, nextCode: string) => {
    const sc = shiftCodeMap.get(nextCode.toUpperCase());
    onUpdateRow(rowKey, {
      shiftCode: nextCode || null,
      ...(sc
        ? {
            startTime: sc.start_time,
            endTime: sc.end_time,
          }
        : {}),
    });
  };

  const handleSwitchStandbyToWorking = (row: LogsheetDraftRow) => {
    onUpdateRow(row.rowKey, {
      isStandby: false,
      standbyReason: null,
      shiftCode:
        shiftType === "fixed"
          ? row.shiftCode || shiftCodes[0]?.code || "A"
          : null,
      startTime:
        shiftType === "variable"
          ? "09:00"
          : shiftCodes[0]?.start_time || "06:00",
      endTime:
        shiftType === "variable"
          ? "17:00"
          : shiftCodes[0]?.end_time || "14:00",
    });
  };

  const handleBreakdownToggle = (row: LogsheetDraftRow, checked: boolean) => {
    onUpdateRow(row.rowKey, {
      isBreakdown: checked,
      machineCondition: checked
        ? "breakdown"
        : row.machineCondition === "breakdown"
          ? "good"
          : row.machineCondition,
      breakdownStartTime: checked ? row.breakdownStartTime || "" : "",
      breakdownEndTime: checked ? row.breakdownEndTime || "" : "",
      breakdownHoursInput: checked ? row.breakdownHoursInput : "",
    });
  };

  const isVariableShift = shiftType === "variable";

  const activeShiftOptions = useMemo(
    () => (activeShiftRow ? buildShiftOptionsForRow(activeShiftRow) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeShiftRow, shiftCodes]
  );

  const comboboxOperators = useMemo(() => {
    if (!activeOperatorRow?.operatorId) return operators;
    if (operatorMap.has(activeOperatorRow.operatorId)) return operators;
    const fallbackName =
      activeOperatorRow.originalOperatorName ??
      activeOperatorRow.assignedOperatorName;
    if (!fallbackName) return operators;
    return [
      {
        id: activeOperatorRow.operatorId,
        full_name: fallbackName,
        employee_id:
          activeOperatorRow.originalOperatorEmployeeId ??
          activeOperatorRow.assignedOperatorEmployeeId,
        role: "operator",
        status: activeOperatorRow.originalOperatorStatus ?? "inactive",
        isHistoricalInactive:
          activeOperatorRow.originalOperatorStatus !== "active",
      },
      ...operators,
    ];
  }, [activeOperatorRow, operatorMap, operators]);

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 sm:p-10 text-center text-sm text-muted-foreground">
        No calendar dates in selected range.
      </div>
    );
  }

  return (
    <>
      {/* ===================================================================== */}
      {/* MOBILE & TABLET VIEW (< 1024px): Touch-Optimized Day-Grouped Cards    */}
      {/* ===================================================================== */}
      <div
        className="block lg:hidden space-y-3"
        data-testid="logsheet-mobile-cards"
      >
        {dayGroupMeta.days.map((day) => {
          const hasStandbyDay = day.rows.some((r) => r.isStandby);
          return (
            <section
              key={day.logDate}
              className="rounded-xl border border-border bg-card shadow-xs overflow-hidden"
            >
              <header className="flex items-center justify-between gap-2 px-3 py-2 bg-muted/40 border-b border-border">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                    {formatDate(day.logDate)}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {getShortWeekday(day.logDate)}
                  </span>
                </div>

                {!hasStandbyDay && (
                  <button
                    type="button"
                    onClick={() => onAddExtraRow(day.logDate)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-[11px] font-medium text-foreground hover:border-sky-500/50 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
                    aria-label={`Add Shift on ${formatDate(day.logDate)}`}
                  >
                    <Plus size={12} />
                    <span>Add Shift</span>
                  </button>
                )}
              </header>

              <div className="p-2.5 sm:p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                {day.rows.map((row) => {
                  const isDirty = isLogsheetRowDirty(row);
                  const rowErrors = validation.rowErrors[row.rowKey] ?? [];
                  const hasError = rowErrors.length > 0;
                  const primaryRowError = rowErrors[0] ?? null;
                  const extraErrorCount = Math.max(0, rowErrors.length - 1);
                  const continuityMsg =
                    validation.continuityWarnings[row.rowKey];
                  const prevClosing =
                    validation.prevClosingByRowKey[row.rowKey] ?? null;

                  const runInfo = getComputedRunningHours(row);
                  const crossesMidnight =
                    !row.isStandby && row.endTime <= row.startTime;
                  const resolvedOperator = resolveRowOperator(row);
                  const selectedShift = row.shiftCode
                    ? shiftCodeMap.get(row.shiftCode.toUpperCase())
                    : null;
                  const shiftLabel = selectedShift
                    ? formatShiftSlotName(selectedShift)
                    : row.shiftCode
                      ? `Shift ${row.shiftCode}`
                      : "Shift";
                  const rowLabelSuffix =
                    `${row.logDate} ${row.shiftCode || ""}`.trim();
                  const isBreakdownExpanded =
                    !row.isStandby && row.isBreakdown;
                  const isShiftOpen = activeShiftRowKey === row.rowKey;

                  return (
                    <div
                      key={row.rowKey}
                      data-row-key={row.rowKey}
                      data-dirty={isDirty ? "true" : "false"}
                      className={cn(
                        "rounded-xl border p-3 flex flex-col gap-2.5 transition-colors",
                        hasError
                          ? "border-rose-500/45 bg-rose-500/[0.04]"
                          : isDirty
                            ? "border-sky-500/45 bg-sky-500/[0.04]"
                            : "border-border bg-background/60"
                      )}
                    >
                      {/* Top Bar: Shift + Status + Run Hrs + Action */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          {row.isStandby ? (
                            <span className="inline-flex items-center gap-2 text-xs font-medium text-cyan-700 dark:text-cyan-300">
                              <span>Idle</span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleSwitchStandbyToWorking(row)
                                }
                                className="underline text-[11px] text-sky-700 dark:text-sky-400 cursor-pointer"
                              >
                                Working
                              </button>
                            </span>
                          ) : shiftType === "fixed" ? (
                            <button
                              type="button"
                              data-field="shift-trigger"
                              aria-haspopup="listbox"
                              aria-expanded={isShiftOpen}
                              aria-label={`${shiftLabel} — Shift for ${row.logDate} slot ${row.daySlotIndex + 1}`}
                              onClick={(e) => {
                                if (isShiftOpen) {
                                  setActiveShiftRowKey(null);
                                  setActiveShiftAnchor(null);
                                } else {
                                  setActiveShiftRowKey(row.rowKey);
                                  setActiveShiftAnchor(e.currentTarget);
                                }
                              }}
                              className={cn(
                                "inline-flex min-h-[36px] w-auto max-w-full items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-semibold transition-colors cursor-pointer",
                                isShiftOpen
                                  ? "border-sky-500 bg-background text-foreground ring-1 ring-sky-500/20"
                                  : "border-border bg-background text-foreground hover:border-foreground/30"
                              )}
                            >
                              <span>{shiftLabel}</span>
                              <ChevronDown
                                size={12}
                                className={cn(
                                  "shrink-0 text-muted-foreground transition-transform duration-200",
                                  isShiftOpen && "rotate-180 text-sky-500"
                                )}
                              />
                            </button>
                          ) : (
                            <span className="inline-flex h-7 items-center justify-center rounded-lg border border-border/70 bg-muted/40 px-2 text-[11px] font-medium text-foreground">
                              #{row.daySlotIndex + 1}
                            </span>
                          )}

                          {renderRowStatusBadge(row)}
                          {isDirty && (
                            <span className="inline-flex items-center rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                              Edited
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-md border border-border/70 bg-muted/30 px-2 py-1 font-mono text-[11px] font-semibold tabular-nums",
                              !runInfo.valid
                                ? "text-rose-700 dark:text-rose-400 border-rose-500/40"
                                : runInfo.text === "—"
                                  ? "text-muted-foreground"
                                  : "text-foreground"
                            )}
                          >
                            Run: {runInfo.text}
                          </span>

                          {row.baseKind === "new" ? (
                            <button
                              type="button"
                              onClick={() => onRemoveAddedRow(row.rowKey)}
                              title="Remove added slot"
                              aria-label={`Remove added slot on ${row.logDate}`}
                              className="inline-flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-rose-500/50 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={!isDirty}
                              onClick={() => onRevertRow(row.rowKey)}
                              title="Revert row edits"
                              aria-label={`Revert edits for ${rowLabelSuffix}`}
                              className="inline-flex h-9 w-9 min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                            >
                              <RotateCcw size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Variable Shift In/Out Time Pickers */}
                      {isVariableShift && !row.isStandby && (
                        <div className="grid grid-cols-1 min-[365px]:grid-cols-2 gap-2.5 min-[365px]:gap-2 rounded-lg border border-border/70 bg-card/70 px-2.5 py-2">
                          <div className="flex flex-col gap-1 min-w-0">
                            <span className="text-[11px] font-medium text-muted-foreground leading-none">
                              In Time
                            </span>
                            <CustomTimePicker
                              compact
                              fullWidth
                              valueFormat="24h"
                              hideErrorMessage
                              value={row.startTime}
                              onChange={(val) =>
                                onUpdateRow(row.rowKey, { startTime: val })
                              }
                              hourAriaLabel={`In Time hour for ${rowLabelSuffix}`}
                              minuteAriaLabel={`In Time minute for ${rowLabelSuffix}`}
                              clockAriaLabel={`Pick In Time for ${rowLabelSuffix}`}
                            />
                          </div>
                          <div className="flex flex-col gap-1 min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-medium text-muted-foreground leading-none">
                                Out Time
                              </span>
                              {crossesMidnight && (
                                <span className="rounded bg-muted px-1 py-0.5 font-mono text-[9px] leading-none text-muted-foreground">
                                  +1d
                                </span>
                              )}
                            </div>
                            <CustomTimePicker
                              compact
                              fullWidth
                              valueFormat="24h"
                              hideErrorMessage
                              value={row.endTime}
                              onChange={(val) =>
                                onUpdateRow(row.rowKey, { endTime: val })
                              }
                              hourAriaLabel={`Out Time hour for ${rowLabelSuffix}`}
                              minuteAriaLabel={`Out Time minute for ${rowLabelSuffix}`}
                              clockAriaLabel={`Pick Out Time for ${rowLabelSuffix}`}
                            />
                          </div>
                        </div>
                      )}

                      {/* Meters (+ OT strictly for Variable Shift clients) */}
                      <div
                        className={cn(
                          "grid gap-2",
                          isVariableShift
                            ? "grid-cols-2 sm:grid-cols-3"
                            : "grid-cols-2"
                        )}
                      >
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            Start HMR
                          </span>
                          <div className="flex items-center gap-1">
                            {prevClosing !== null &&
                              row.startMeterInput.trim() === "" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateRow(row.rowKey, {
                                      startMeterInput: String(prevClosing),
                                    })
                                  }
                                  title={`Fill Start HMR from previous Closed HMR (${prevClosing})`}
                                  aria-label={`Fill Start HMR from previous closing ${prevClosing}`}
                                  className="inline-flex h-10 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-sky-500/50 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                                >
                                  <Link2 size={12} />
                                </button>
                              )}
                            {continuityMsg &&
                              row.startMeterInput.trim() !== "" && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (prevClosing !== null) {
                                      onUpdateRow(row.rowKey, {
                                        startMeterInput: String(prevClosing),
                                      });
                                    }
                                  }}
                                  title={`${continuityMsg}. Tap to match ${prevClosing}.`}
                                  aria-label={`${continuityMsg}. Tap to match ${prevClosing}.`}
                                  className="inline-flex h-10 w-8 shrink-0 items-center justify-center rounded-lg text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                                >
                                  <AlertTriangle size={13} />
                                </button>
                              )}
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              inputMode="decimal"
                              aria-label={`Start HMR for ${rowLabelSuffix}`}
                              value={row.startMeterInput}
                              placeholder={
                                prevClosing !== null
                                  ? String(prevClosing)
                                  : "Start"
                              }
                              onChange={(e) =>
                                onUpdateRow(row.rowKey, {
                                  startMeterInput: e.target.value,
                                })
                              }
                              className={cn(
                                "h-10 w-full min-w-0 rounded-lg border bg-background px-2 text-center font-mono text-xs tabular-nums text-foreground placeholder:text-muted-foreground/50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                                hasError ? "border-rose-500/70" : "border-border"
                              )}
                            />
                          </div>
                        </div>

                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            Closed HMR
                          </span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            inputMode="decimal"
                            aria-label={`Closed HMR for ${rowLabelSuffix}`}
                            value={row.endMeterInput}
                            placeholder="Closed"
                            onChange={(e) => {
                              const nextEnd = e.target.value;
                              const shouldPrefillStart =
                                nextEnd.trim() !== "" &&
                                row.startMeterInput.trim() === "" &&
                                prevClosing !== null;
                              onUpdateRow(row.rowKey, {
                                endMeterInput: nextEnd,
                                ...(shouldPrefillStart
                                  ? { startMeterInput: String(prevClosing) }
                                  : {}),
                              });
                            }}
                            className={cn(
                              "h-10 w-full min-w-0 rounded-lg border bg-background px-2 text-center font-mono text-xs tabular-nums text-foreground placeholder:text-muted-foreground/50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                              hasError ? "border-rose-500/70" : "border-border"
                            )}
                          />
                        </div>

                        {isVariableShift && (
                          <div className="col-span-2 sm:col-span-1 flex flex-col gap-1 min-w-0">
                            <span className="text-[11px] font-medium text-muted-foreground">
                              OT Hrs
                            </span>
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max="24"
                              inputMode="decimal"
                              disabled={row.isStandby}
                              aria-label={`OT hours for ${rowLabelSuffix}`}
                              value={row.isStandby ? "0" : row.overtimeInput}
                              onChange={(e) =>
                                onUpdateRow(row.rowKey, {
                                  overtimeInput: e.target.value,
                                })
                              }
                              className="h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-center font-mono text-xs tabular-nums text-foreground disabled:opacity-50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            />
                          </div>
                        )}
                      </div>

                      {/* Scoped Operator Selector */}
                      <div className="flex flex-col gap-1">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          Operator
                        </span>
                        <button
                          type="button"
                          data-field="operator-trigger"
                          title={`Select operator for ${rowLabelSuffix}`}
                          onClick={(e) => {
                            if (activeOperatorRowKey === row.rowKey) {
                              setActiveOperatorRowKey(null);
                              setActiveOperatorAnchor(null);
                            } else {
                              setActiveOperatorRowKey(row.rowKey);
                              setActiveOperatorAnchor(e.currentTarget);
                            }
                          }}
                          className={cn(
                            "flex min-h-[42px] w-full items-center justify-between gap-2 rounded-lg border px-2.5 text-left text-xs transition-colors cursor-pointer",
                            resolvedOperator
                              ? "border-border bg-background text-foreground hover:border-foreground/30"
                              : "border-dashed border-sky-500/50 bg-sky-500/[0.04] text-sky-700 dark:text-sky-300 hover:border-sky-500"
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium">
                              {resolvedOperator
                                ? resolvedOperator.full_name
                                : "Select operator..."}
                            </span>
                            {resolvedOperator?.employee_id && (
                              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                {resolvedOperator.employee_id}
                              </span>
                            )}
                          </span>
                          <ChevronDown
                            size={13}
                            className="shrink-0 text-muted-foreground"
                          />
                        </button>
                      </div>

                      {/* Breakdown Switch + Animated Collapse Pickers */}
                      {!row.isStandby && (
                        <div className="pt-1 border-t border-border/60">
                          <div className="flex items-center justify-between gap-2 min-h-[32px]">
                            <div className="flex items-center gap-2">
                              <Switch
                                size="sm"
                                id={`breakdown-mobile-${row.rowKey}`}
                                checked={row.isBreakdown}
                                aria-label={`Breakdown toggle for ${rowLabelSuffix}`}
                                onChange={(e) =>
                                  handleBreakdownToggle(row, e.target.checked)
                                }
                              />
                              <span
                                className={cn(
                                  "text-xs select-none transition-colors",
                                  row.isBreakdown
                                    ? "text-amber-700 dark:text-amber-300 font-semibold"
                                    : "text-muted-foreground font-medium"
                                )}
                              >
                                {row.isBreakdown
                                  ? "Breakdown Active"
                                  : "Breakdown Off"}
                              </span>
                            </div>
                          </div>

                          <MotionCollapse
                            open={isBreakdownExpanded}
                            openDurationMs={240}
                            closeDurationMs={190}
                            allowOverflowWhenOpen
                            innerClassName="pt-2.5 grid grid-cols-1 min-[365px]:grid-cols-2 gap-2.5 min-[365px]:gap-2"
                          >
                            <div className="flex flex-col gap-1 min-w-0">
                              <span className="text-[11px] font-medium text-muted-foreground leading-none">
                                Start
                              </span>
                              <CustomTimePicker
                                compact
                                fullWidth
                                valueFormat="24h"
                                hideErrorMessage
                                isInvalid={
                                  hasError && !row.breakdownStartTime.trim()
                                }
                                value={row.breakdownStartTime}
                                onChange={(val) =>
                                  onUpdateRow(row.rowKey, {
                                    breakdownStartTime: val,
                                  })
                                }
                                hourAriaLabel={`Breakdown start hour for ${rowLabelSuffix}`}
                                minuteAriaLabel={`Breakdown start minute for ${rowLabelSuffix}`}
                                clockAriaLabel={`Pick Breakdown start time for ${rowLabelSuffix}`}
                              />
                            </div>
                            <div className="flex flex-col gap-1 min-w-0">
                              <span className="text-[11px] font-medium text-muted-foreground leading-none">
                                End
                              </span>
                              <CustomTimePicker
                                compact
                                fullWidth
                                valueFormat="24h"
                                hideErrorMessage
                                isInvalid={
                                  hasError && !row.breakdownEndTime.trim()
                                }
                                value={row.breakdownEndTime}
                                onChange={(val) =>
                                  onUpdateRow(row.rowKey, {
                                    breakdownEndTime: val,
                                  })
                                }
                                hourAriaLabel={`Breakdown end hour for ${rowLabelSuffix}`}
                                minuteAriaLabel={`Breakdown end minute for ${rowLabelSuffix}`}
                                clockAriaLabel={`Pick Breakdown end time for ${rowLabelSuffix}`}
                              />
                            </div>
                          </MotionCollapse>
                        </div>
                      )}

                      <LogsheetRowRemarkInput
                        row={row}
                        rowLabelSuffix={rowLabelSuffix}
                        continuityMsg={continuityMsg}
                        isDirty={isDirty}
                        onChange={(remarks) => onUpdateRow(row.rowKey, { remarks })}
                      />

                      {primaryRowError && (
                        <div className="flex items-start gap-1.5 min-w-0 rounded-md border border-rose-500/25 bg-rose-500/[0.08] px-2 py-1">
                          <AlertTriangle size={12} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                          <span
                            title={rowErrors.join(" • ")}
                            className="text-[11px] leading-snug text-rose-700 dark:text-rose-300 font-medium break-words min-w-0 flex-1"
                          >
                            {rowErrors.join(" · ")}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* DESKTOP VIEW (>= 1024px): High-Density Spreadsheet Table              */}
      {/* ===================================================================== */}
      <div className="hidden lg:block rounded-xl border border-border bg-card shadow-xs overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]">
        <div className="overflow-x-auto" data-testid="logsheet-table-scroll">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-muted/70 backdrop-blur-sm border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-3 pl-3.5 pr-2 text-left whitespace-nowrap">
                  Date / Status
                </th>
                <th className="py-3 px-2 text-left whitespace-nowrap">Shift</th>
                {isVariableShift && (
                  <th className="py-3 px-1.5 text-left whitespace-nowrap">
                    In Time – Out Time
                  </th>
                )}
                <th className="py-3 px-2 text-center whitespace-nowrap">
                  Start HMR
                </th>
                <th className="py-3 px-2 text-center whitespace-nowrap">
                  Closed HMR
                </th>
                <th className="py-3 px-2 text-center whitespace-nowrap">
                  Run Hrs
                </th>
                {isVariableShift && (
                  <th className="py-3 px-2 text-center whitespace-nowrap">
                    OT
                  </th>
                )}
                <th className="py-3 px-2 text-left whitespace-nowrap">
                  Operator Name
                </th>
                <th className="py-3 pl-2 pr-3.5 text-left whitespace-nowrap">
                  Breakdown
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => {
                const isFirstOfDay =
                  rowIndex === 0 || row.logDate !== rows[rowIndex - 1].logDate;

                const dayIndex = dayGroupMeta.dateOrder.get(row.logDate) ?? 0;
                const isEvenDay = dayIndex % 2 === 1;
                const isDirty = isLogsheetRowDirty(row);
                const rowErrors = validation.rowErrors[row.rowKey] ?? [];
                const hasError = rowErrors.length > 0;
                const primaryRowError = rowErrors[0] ?? null;
                const extraErrorCount = Math.max(0, rowErrors.length - 1);
                const continuityMsg =
                  validation.continuityWarnings[row.rowKey];
                const prevClosing =
                  validation.prevClosingByRowKey[row.rowKey] ?? null;

                const runInfo = getComputedRunningHours(row);
                const crossesMidnight =
                  !row.isStandby && row.endTime <= row.startTime;
                const resolvedOperator = resolveRowOperator(row);
                const selectedShift = row.shiftCode
                  ? shiftCodeMap.get(row.shiftCode.toUpperCase())
                  : null;
                const shiftLabel = selectedShift
                  ? formatShiftSlotName(selectedShift)
                  : row.shiftCode
                    ? `Shift ${row.shiftCode}`
                    : "Shift";
                const isShiftOpen = activeShiftRowKey === row.rowKey;

                const rowLabelSuffix =
                  `${row.logDate} ${row.shiftCode || ""}`.trim();
                const isBreakdownExpanded = !row.isStandby && row.isBreakdown;

                return (
                  <tr
                    key={row.rowKey}
                    data-row-key={row.rowKey}
                    data-dirty={isDirty ? "true" : "false"}
                    className={cn(
                      "transition-colors duration-200 group align-middle",
                      row.baseKind === "new" &&
                        "animate-in fade-in slide-in-from-top-1 duration-200",
                      isFirstOfDay && dayIndex > 0
                        ? "border-t border-border"
                        : "border-t border-border/50",
                      hasError
                        ? "bg-rose-500/[0.06]"
                        : isDirty
                          ? "bg-sky-500/[0.06]"
                          : isEvenDay
                            ? "bg-muted/[0.22] hover:bg-muted/[0.36]"
                            : "bg-card hover:bg-muted/[0.22]"
                    )}
                  >
                    {/* 1. Date & Status (Add extra shift centered vertically on right) */}
                    <td className="py-2.5 pl-3.5 pr-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-col gap-1 min-w-0">
                          {isFirstOfDay ? (
                            <div className="flex items-baseline gap-1 whitespace-nowrap">
                              <span className="font-mono text-[11px] font-semibold text-foreground tabular-nums whitespace-nowrap">
                                {formatDate(row.logDate)}
                              </span>
                              <span className="text-[10px] text-muted-foreground">
                                {getShortWeekday(row.logDate)}
                              </span>
                            </div>
                          ) : (
                            <div className="text-[10px] text-muted-foreground pl-0.5 whitespace-nowrap">
                              ↳ {formatDate(row.logDate)}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1">
                            {renderRowStatusBadge(row)}
                            {isDirty && (
                              <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                Edited
                              </span>
                            )}
                          </div>
                        </div>

                        {isFirstOfDay && !row.isStandby && (
                          <button
                            type="button"
                            onClick={() => onAddExtraRow(row.logDate)}
                            className="inline-flex h-6 w-6 shrink-0 self-center items-center justify-center rounded-md border border-border/80 bg-background text-muted-foreground hover:border-sky-500/50 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
                            title={`Add extra shift on ${formatDate(row.logDate)}`}
                            aria-label={`Add extra shift on ${formatDate(row.logDate)}`}
                          >
                            <Plus size={12} />
                          </button>
                        )}
                      </div>

                      {primaryRowError && (
                        <div className="mt-1 flex items-center gap-1 min-w-0 max-w-[180px]">
                          <span
                            title={rowErrors.join(" • ")}
                            className="text-[10px] leading-tight text-rose-700 dark:text-rose-400 font-medium whitespace-nowrap truncate"
                          >
                            {primaryRowError}
                            {extraErrorCount > 0 ? ` (+${extraErrorCount})` : ""}
                          </span>
                        </div>
                      )}

                      <LogsheetRowRemarkInput
                        row={row}
                        rowLabelSuffix={rowLabelSuffix}
                        continuityMsg={continuityMsg}
                        isDirty={isDirty}
                        compact
                        onChange={(remarks) => onUpdateRow(row.rowKey, { remarks })}
                      />
                    </td>

                    {/* 2. Shift Name Custom Dropdown (Fixed, auto-sized to shift name) / Slot # (Variable) */}
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      {row.isStandby ? (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium text-cyan-700 dark:text-cyan-300">
                            Idle
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSwitchStandbyToWorking(row)}
                            className="text-left text-[10px] underline text-sky-700 dark:text-sky-400 hover:opacity-80 cursor-pointer"
                          >
                            Working
                          </button>
                        </div>
                      ) : shiftType === "fixed" ? (
                        <button
                          type="button"
                          data-field="shift-trigger"
                          aria-haspopup="listbox"
                          aria-expanded={isShiftOpen}
                          aria-label={`${shiftLabel} — Shift for ${row.logDate} slot ${row.daySlotIndex + 1}`}
                          onClick={(e) => {
                            if (isShiftOpen) {
                              setActiveShiftRowKey(null);
                              setActiveShiftAnchor(null);
                            } else {
                              setActiveShiftRowKey(row.rowKey);
                              setActiveShiftAnchor(e.currentTarget);
                            }
                          }}
                          className={cn(
                            "inline-flex h-8 w-auto max-w-full items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-semibold transition-colors focus:outline-none cursor-pointer",
                            isShiftOpen
                              ? "border-sky-500 bg-background text-foreground ring-1 ring-sky-500/20"
                              : "border-border bg-background text-foreground hover:border-foreground/30 focus:border-sky-500"
                          )}
                        >
                          <span>{shiftLabel}</span>
                          <ChevronDown
                            size={11}
                            className={cn(
                              "shrink-0 text-muted-foreground transition-transform duration-200",
                              isShiftOpen && "rotate-180 text-sky-500"
                            )}
                          />
                        </button>
                      ) : (
                        <span className="inline-flex h-8 items-center justify-center rounded-lg border border-border/70 bg-muted/40 px-2 text-[11px] font-medium text-foreground">
                          #{row.daySlotIndex + 1}
                        </span>
                      )}
                    </td>

                    {/* 3. Shift Running Time (Variable shift clients only — CustomTimePicker) */}
                    {isVariableShift && (
                      <td className="py-2.5 px-1.5 whitespace-nowrap">
                        {row.isStandby ? (
                          <span className="inline-flex h-8 items-center text-[11px] text-muted-foreground font-mono">
                            00:00 – 00:00
                          </span>
                        ) : (
                          <div className="flex items-center gap-1 whitespace-nowrap">
                            <CustomTimePicker
                              compact
                              valueFormat="24h"
                              hideErrorMessage
                              value={row.startTime}
                              onChange={(val) =>
                                onUpdateRow(row.rowKey, {
                                  startTime: val,
                                })
                              }
                              hourAriaLabel={`In Time hour for ${rowLabelSuffix}`}
                              minuteAriaLabel={`In Time minute for ${rowLabelSuffix}`}
                              clockAriaLabel={`Pick In Time for ${rowLabelSuffix}`}
                              className="!w-auto shrink-0"
                            />
                            <span className="text-muted-foreground text-[10px] shrink-0">
                              –
                            </span>
                            <CustomTimePicker
                              compact
                              valueFormat="24h"
                              hideErrorMessage
                              value={row.endTime}
                              onChange={(val) =>
                                onUpdateRow(row.rowKey, {
                                  endTime: val,
                                })
                              }
                              hourAriaLabel={`Out Time hour for ${rowLabelSuffix}`}
                              minuteAriaLabel={`Out Time minute for ${rowLabelSuffix}`}
                              clockAriaLabel={`Pick Out Time for ${rowLabelSuffix}`}
                              className="!w-auto shrink-0"
                            />
                            {crossesMidnight && (
                              <span
                                title="Overnight shift ends next morning"
                                className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[9px] text-muted-foreground"
                              >
                                +1d
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    )}

                    {/* 4. Start HMR (Centered inside box) */}
                    <td className="py-2.5 px-2">
                      <div className="flex items-center justify-center gap-1">
                        {prevClosing !== null &&
                          row.startMeterInput.trim() === "" && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateRow(row.rowKey, {
                                  startMeterInput: String(prevClosing),
                                })
                              }
                              title={`Fill Start HMR from previous Closed HMR (${prevClosing})`}
                              aria-label={`Fill Start HMR from previous closing ${prevClosing}`}
                              className="inline-flex h-6 w-6 min-h-[24px] min-w-[24px] shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:border-sky-500/50 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                            >
                              <Link2 size={11} />
                            </button>
                          )}
                        {continuityMsg && row.startMeterInput.trim() !== "" && (
                          <button
                            type="button"
                            onClick={() => {
                              if (prevClosing !== null) {
                                onUpdateRow(row.rowKey, {
                                  startMeterInput: String(prevClosing),
                                });
                              }
                            }}
                            title={`${continuityMsg}. Click to match ${prevClosing}.`}
                            aria-label={`${continuityMsg}. Click to match ${prevClosing}.`}
                            className="inline-flex h-6 w-6 min-h-[24px] min-w-[24px] shrink-0 items-center justify-center rounded-md text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                          >
                            <AlertTriangle size={12} />
                          </button>
                        )}
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          aria-label={`Start HMR for ${rowLabelSuffix}`}
                          value={row.startMeterInput}
                          placeholder={
                            prevClosing !== null ? String(prevClosing) : "Start"
                          }
                          onChange={(e) =>
                            onUpdateRow(row.rowKey, {
                              startMeterInput: e.target.value,
                            })
                          }
                          className={cn(
                            "h-8 w-[82px] rounded-lg border bg-background px-2 text-center font-mono text-xs tabular-nums text-foreground placeholder:text-muted-foreground/50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                            hasError ? "border-rose-500/70" : "border-border"
                          )}
                        />
                      </div>
                    </td>

                    {/* 5. Closed HMR (Centered inside box) */}
                    <td className="py-2.5 px-2">
                      <div className="flex justify-center">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          aria-label={`Closed HMR for ${rowLabelSuffix}`}
                          value={row.endMeterInput}
                          placeholder="Closed"
                          onChange={(e) => {
                            const nextEnd = e.target.value;
                            const shouldPrefillStart =
                              nextEnd.trim() !== "" &&
                              row.startMeterInput.trim() === "" &&
                              prevClosing !== null;
                            onUpdateRow(row.rowKey, {
                              endMeterInput: nextEnd,
                              ...(shouldPrefillStart
                                ? { startMeterInput: String(prevClosing) }
                                : {}),
                            });
                          }}
                          className={cn(
                            "h-8 w-[82px] rounded-lg border bg-background px-2 text-center font-mono text-xs tabular-nums text-foreground placeholder:text-muted-foreground/50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                            hasError ? "border-rose-500/70" : "border-border"
                          )}
                        />
                      </div>
                    </td>

                    {/* 6. Computed Run Hrs */}
                    <td className="py-2.5 px-2 text-center whitespace-nowrap">
                      <span
                        className={cn(
                          "inline-flex h-8 items-center justify-center font-mono text-xs font-medium tabular-nums",
                          !runInfo.valid
                            ? "text-rose-700 dark:text-rose-400 font-semibold"
                            : runInfo.text === "—"
                              ? "text-muted-foreground"
                              : "text-foreground"
                        )}
                      >
                        {runInfo.text}
                      </span>
                    </td>

                    {/* 7. Overtime Hrs (STRICTLY Variable Shift clients only) */}
                    {isVariableShift && (
                      <td className="py-2.5 px-2">
                        <div className="flex justify-center">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            max="24"
                            inputMode="decimal"
                            disabled={row.isStandby}
                            aria-label={`OT hours for ${rowLabelSuffix}`}
                            value={row.isStandby ? "0" : row.overtimeInput}
                            onChange={(e) =>
                              onUpdateRow(row.rowKey, {
                                overtimeInput: e.target.value,
                              })
                            }
                            className="h-8 w-[50px] rounded-lg border border-border bg-background px-1.5 text-center font-mono text-xs tabular-nums text-foreground disabled:opacity-50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                        </div>
                      </td>
                    )}

                    {/* 8. Operator Selector (Scoped to Client / Client's Rented Machines) */}
                    <td className="py-2.5 px-2">
                      <button
                        type="button"
                        data-field="operator-trigger"
                        title={`Select operator for ${rowLabelSuffix}`}
                        onClick={(e) => {
                          if (activeOperatorRowKey === row.rowKey) {
                            setActiveOperatorRowKey(null);
                            setActiveOperatorAnchor(null);
                          } else {
                            setActiveOperatorRowKey(row.rowKey);
                            setActiveOperatorAnchor(e.currentTarget);
                          }
                        }}
                        className={cn(
                          "flex h-8 w-full min-w-[152px] max-w-[210px] items-center justify-between gap-1 rounded-lg border px-2 text-left text-xs transition-colors cursor-pointer",
                          resolvedOperator
                            ? "border-border bg-background text-foreground hover:border-foreground/30"
                            : "border-dashed border-sky-500/50 bg-sky-500/[0.04] text-sky-700 dark:text-sky-300 hover:border-sky-500"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1">
                          <span className="truncate font-medium">
                            {resolvedOperator
                              ? resolvedOperator.full_name
                              : "Select operator..."}
                          </span>
                          {resolvedOperator?.employee_id && (
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {resolvedOperator.employee_id}
                            </span>
                          )}
                        </span>
                        <ChevronDown
                          size={12}
                          className="shrink-0 text-muted-foreground"
                        />
                      </button>
                    </td>

                    {/* 9. Breakdown Toggle (+ smooth animated inline CustomTimePicker Start/End) & Row Actions */}
                    <td className="py-2.5 pl-2 pr-3.5">
                      <div className="flex flex-col">
                        <div className="flex items-center justify-between gap-2 min-h-[32px]">
                          {row.isStandby ? (
                            <span className="text-[11px] text-muted-foreground">
                              —
                            </span>
                          ) : (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Switch
                                size="sm"
                                id={`breakdown-desktop-${row.rowKey}`}
                                checked={row.isBreakdown}
                                aria-label={`Breakdown toggle for ${rowLabelSuffix}`}
                                onChange={(e) =>
                                  handleBreakdownToggle(row, e.target.checked)
                                }
                              />
                              <span
                                className={cn(
                                  "text-[11px] leading-none select-none transition-colors",
                                  row.isBreakdown
                                    ? "text-amber-700 dark:text-amber-300 font-semibold"
                                    : "text-muted-foreground font-medium"
                                )}
                              >
                                {row.isBreakdown ? "Breakdown" : "Off"}
                              </span>
                            </div>
                          )}

                          {row.baseKind === "new" ? (
                            <button
                              type="button"
                              onClick={() => onRemoveAddedRow(row.rowKey)}
                              title="Remove added slot"
                              aria-label={`Remove added slot on ${row.logDate}`}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:border-rose-500/50 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                            >
                              <Trash2 size={12} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={!isDirty}
                              onClick={() => onRevertRow(row.rowKey)}
                              title="Revert row edits"
                              aria-label={`Revert edits for ${rowLabelSuffix}`}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                            >
                              <RotateCcw size={12} />
                            </button>
                          )}
                        </div>

                        <MotionCollapse
                          open={isBreakdownExpanded}
                          openDurationMs={240}
                          closeDurationMs={190}
                          allowOverflowWhenOpen
                          innerClassName={cn(
                            "pt-2 grid gap-2",
                            isVariableShift
                              ? "grid-cols-1"
                              : "grid-cols-1 xl:grid-cols-2"
                          )}
                        >
                          <div className="flex flex-col gap-1 min-w-0">
                            <span className="text-[10px] font-medium text-muted-foreground leading-none">
                              Start
                            </span>
                            <CustomTimePicker
                              compact
                              valueFormat="24h"
                              hideErrorMessage
                              isInvalid={
                                hasError && !row.breakdownStartTime.trim()
                              }
                              value={row.breakdownStartTime}
                              onChange={(val) =>
                                onUpdateRow(row.rowKey, {
                                  breakdownStartTime: val,
                                })
                              }
                              hourAriaLabel={`Breakdown start hour for ${rowLabelSuffix}`}
                              minuteAriaLabel={`Breakdown start minute for ${rowLabelSuffix}`}
                              clockAriaLabel={`Pick Breakdown start time for ${rowLabelSuffix}`}
                              className="!w-auto shrink-0"
                            />
                          </div>
                          <div className="flex flex-col gap-1 min-w-0">
                            <span className="text-[10px] font-medium text-muted-foreground leading-none">
                              End
                            </span>
                            <CustomTimePicker
                              compact
                              valueFormat="24h"
                              hideErrorMessage
                              isInvalid={
                                hasError && !row.breakdownEndTime.trim()
                              }
                              value={row.breakdownEndTime}
                              onChange={(val) =>
                                onUpdateRow(row.rowKey, {
                                  breakdownEndTime: val,
                                })
                              }
                              hourAriaLabel={`Breakdown end hour for ${rowLabelSuffix}`}
                              minuteAriaLabel={`Breakdown end minute for ${rowLabelSuffix}`}
                              clockAriaLabel={`Pick Breakdown end time for ${rowLabelSuffix}`}
                              className="!w-auto shrink-0"
                            />
                          </div>
                        </MotionCollapse>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shared anchored custom Shift dropdown */}
      <LogsheetShiftCombobox
        anchorEl={activeShiftAnchor}
        isOpen={Boolean(activeShiftRow && activeShiftAnchor)}
        selectedShiftCode={activeShiftRow?.shiftCode ?? null}
        shiftOptions={activeShiftOptions}
        onSelect={(code) => {
          if (activeShiftRowKey) {
            handleShiftSelect(activeShiftRowKey, code);
          }
        }}
        onClose={() => {
          setActiveShiftRowKey(null);
          setActiveShiftAnchor(null);
        }}
      />

      {/* Shared anchored scoped Operator combobox */}
      <LogsheetOperatorCombobox
        anchorEl={activeOperatorAnchor}
        isOpen={Boolean(activeOperatorRow && activeOperatorAnchor)}
        selectedOperatorId={activeOperatorRow?.operatorId ?? null}
        operators={comboboxOperators}
        onSelect={(operatorId) => {
          if (activeOperatorRowKey) {
            onUpdateRow(activeOperatorRowKey, { operatorId });
          }
        }}
        onClose={() => {
          setActiveOperatorRowKey(null);
          setActiveOperatorAnchor(null);
        }}
      />
    </>
  );
}

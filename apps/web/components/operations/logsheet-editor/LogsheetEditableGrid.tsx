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
  type LogsheetDraftRow,
  type LogsheetGridValidation,
  type LogsheetShiftCodeOption,
} from "@reachinternational/utils";
import { Badge, CustomTimePicker, MotionCollapse, Switch } from "@/components/ui";
import { cn } from "@/lib/utils";
import {
  LogsheetOperatorCombobox,
  type LogsheetOperatorOption,
} from "./LogsheetOperatorCombobox";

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
    for (const r of rows) {
      if (!dateOrder.has(r.logDate)) {
        dateOrder.set(r.logDate, dateOrder.size);
      }
      rowCountByDate.set(r.logDate, (rowCountByDate.get(r.logDate) ?? 0) + 1);
    }
    return { dateOrder, rowCountByDate };
  }, [rows]);

  const activeOperatorRow = useMemo(
    () => rows.find((r) => r.rowKey === activeOperatorRowKey) ?? null,
    [rows, activeOperatorRowKey]
  );

  const isVariableShift = shiftType === "variable";

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
        No calendar dates in selected range.
      </div>
    );
  }

  return (
    <>
      <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]">
        <div className="overflow-x-auto" data-testid="logsheet-table-scroll">
          <table className="w-full table-fixed border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-muted/70 backdrop-blur-sm border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-3 pl-3.5 pr-2 text-left w-[144px]">
                  Date / Status
                </th>
                <th
                  className={cn(
                    "py-3 px-2 text-left",
                    isVariableShift ? "w-[44px]" : "w-[126px]"
                  )}
                >
                  Shift
                </th>
                {isVariableShift && (
                  <th className="py-3 px-1.5 text-left w-[298px]">
                    In Time – Out Time
                  </th>
                )}
                <th className="py-3 px-2 text-right w-[118px]">
                  Start HMR
                </th>
                <th className="py-3 px-2 text-right w-[88px]">
                  Closed HMR
                </th>
                <th className="py-3 px-2 text-right w-[52px]">Run Hrs</th>
                <th className="py-3 px-2 text-right w-[50px]">OT</th>
                <th className="py-3 px-2 text-left w-[172px]">
                  Operator Name
                </th>
                <th className="py-3 pl-2 pr-3.5 text-left w-[206px]">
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

                const resolvedOperator = row.operatorId
                  ? operatorMap.get(row.operatorId) ??
                    (row.originalOperatorName
                      ? {
                          id: row.operatorId,
                          full_name: row.originalOperatorName,
                          employee_id: row.originalOperatorEmployeeId,
                          role: "operator",
                          status: row.originalOperatorStatus ?? "inactive",
                          isHistoricalInactive:
                            row.originalOperatorStatus !== "active",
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
                  : null;

                const shiftOptionsForRow = (() => {
                  const list = [...shiftCodes];
                  if (
                    row.shiftCode &&
                    !list.some(
                      (sc) =>
                        sc.code.toUpperCase() === row.shiftCode?.toUpperCase()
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
                })();

                const rowLabelSuffix = `${row.logDate} ${row.shiftCode || ""}`.trim();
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
                            {row.isStandby ? (
                              <Badge variant="spare" className="text-[10px] px-1.5 py-0">
                                Standby
                              </Badge>
                            ) : row.baseKind === "entered" ? (
                              <Badge variant="success" className="text-[10px] px-1.5 py-0">
                                Entered
                              </Badge>
                            ) : row.baseKind === "pending" ? (
                              <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                                Pending
                              </Badge>
                            ) : row.baseKind === "new" ? (
                              <Badge variant="info" className="text-[10px] px-1.5 py-0">
                                Added Slot
                              </Badge>
                            ) : (
                              <Badge variant="info" className="text-[10px] px-1.5 py-0">
                                Unassigned
                              </Badge>
                            )}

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
                        <div className="mt-1 flex items-center gap-1 min-w-0">
                          <span
                            title={rowErrors.join(" • ")}
                            className="text-[10px] leading-tight text-rose-600 dark:text-rose-400 font-medium whitespace-nowrap truncate"
                          >
                            {primaryRowError}
                            {extraErrorCount > 0 ? ` (+${extraErrorCount})` : ""}
                          </span>
                        </div>
                      )}
                    </td>

                    {/* 2. Shift Name (Fixed) / Slot # (Variable) */}
                    <td className="py-2.5 px-2">
                      {row.isStandby ? (
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium text-cyan-700 dark:text-cyan-300">
                            Idle
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateRow(row.rowKey, {
                                isStandby: false,
                                standbyReason: null,
                                shiftCode:
                                  shiftType === "fixed"
                                    ? row.shiftCode ||
                                      shiftCodes[0]?.code ||
                                      "A"
                                    : null,
                                startTime:
                                  shiftType === "variable"
                                    ? "09:00"
                                    : shiftCodes[0]?.start_time || "06:00",
                                endTime:
                                  shiftType === "variable"
                                    ? "17:00"
                                    : shiftCodes[0]?.end_time || "14:00",
                              })
                            }
                            className="text-left text-[10px] underline text-sky-600 dark:text-sky-400 hover:opacity-80"
                          >
                            Working
                          </button>
                        </div>
                      ) : shiftType === "fixed" ? (
                        <div className="relative">
                          <select
                            aria-label={`Shift for ${row.logDate} slot ${row.daySlotIndex + 1}`}
                            value={row.shiftCode ?? ""}
                            onChange={(e) => {
                              const nextCode = e.target.value;
                              const sc = shiftCodeMap.get(nextCode.toUpperCase());
                              onUpdateRow(row.rowKey, {
                                shiftCode: nextCode || null,
                                ...(sc
                                  ? {
                                      startTime: sc.start_time,
                                      endTime: sc.end_time,
                                    }
                                  : {}),
                              });
                            }}
                            className="h-8 w-full appearance-none rounded-lg border border-border bg-background pl-2 pr-6 text-xs font-semibold text-foreground focus:border-sky-500 focus:outline-none cursor-pointer truncate"
                          >
                            {shiftOptionsForRow.map((sc) => (
                              <option key={sc.code} value={sc.code}>
                                {formatShiftSlotName(sc)}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            size={11}
                            className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                          />
                        </div>
                      ) : (
                        <span className="inline-flex h-8 items-center justify-center rounded-lg border border-border/70 bg-muted/40 px-2 text-[11px] font-medium text-foreground">
                          #{row.daySlotIndex + 1}
                        </span>
                      )}
                    </td>

                    {/* 3. Shift Running Time (Variable shift clients only — CustomTimePicker) */}
                    {isVariableShift && (
                      <td className="py-2.5 px-1.5">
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

                    {/* 4. Start HMR */}
                    <td className="py-2.5 px-2">
                      <div className="flex items-center justify-end gap-1">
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
                            className="inline-flex h-6 w-6 min-h-[24px] min-w-[24px] shrink-0 items-center justify-center rounded-md text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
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
                            "h-8 w-[74px] rounded-lg border bg-background px-2 text-right font-mono text-xs tabular-nums text-foreground placeholder:text-muted-foreground/50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                            hasError ? "border-rose-500/70" : "border-border"
                          )}
                        />
                      </div>
                    </td>

                    {/* 5. Closed HMR */}
                    <td className="py-2.5 px-2">
                      <div className="flex justify-end">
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
                            "h-8 w-[72px] rounded-lg border bg-background px-2 text-right font-mono text-xs tabular-nums text-foreground placeholder:text-muted-foreground/50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                            hasError ? "border-rose-500/70" : "border-border"
                          )}
                        />
                      </div>
                    </td>

                    {/* 6. Computed Run Hrs */}
                    <td className="py-2.5 px-2 text-right">
                      <span
                        className={cn(
                          "inline-flex h-8 items-center justify-end font-mono text-xs font-medium tabular-nums",
                          !runInfo.valid
                            ? "text-rose-600 dark:text-rose-400 font-semibold"
                            : runInfo.text === "—"
                              ? "text-muted-foreground"
                              : "text-foreground"
                        )}
                      >
                        {runInfo.text}
                      </span>
                    </td>

                    {/* 7. Overtime Hrs */}
                    <td className="py-2.5 px-2 text-right">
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
                        className="h-8 w-[44px] rounded-lg border border-border bg-background px-1.5 text-right font-mono text-xs tabular-nums text-foreground disabled:opacity-50 focus:border-sky-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                    </td>

                    {/* 8. Operator Selector */}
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
                          "flex h-8 w-full items-center justify-between gap-1 rounded-lg border px-2 text-left text-xs transition-colors cursor-pointer",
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
                                id={`breakdown-${row.rowKey}`}
                                checked={row.isBreakdown}
                                aria-label={`Breakdown toggle for ${rowLabelSuffix}`}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  onUpdateRow(row.rowKey, {
                                    isBreakdown: checked,
                                    machineCondition: checked
                                      ? "breakdown"
                                      : row.machineCondition === "breakdown"
                                        ? "good"
                                        : row.machineCondition,
                                    breakdownStartTime: checked
                                      ? row.breakdownStartTime || ""
                                      : "",
                                    breakdownEndTime: checked
                                      ? row.breakdownEndTime || ""
                                      : "",
                                    breakdownHoursInput: checked
                                      ? row.breakdownHoursInput
                                      : "",
                                  });
                                }}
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
                          innerClassName="pt-2 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] font-medium text-muted-foreground w-[28px] shrink-0">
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
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] font-medium text-muted-foreground w-[28px] shrink-0">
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

      {/* Shared anchored operator combobox */}
      <LogsheetOperatorCombobox
        anchorEl={activeOperatorAnchor}
        isOpen={Boolean(activeOperatorRow && activeOperatorAnchor)}
        selectedOperatorId={activeOperatorRow?.operatorId ?? null}
        operators={
          activeOperatorRow?.operatorId &&
          !operatorMap.has(activeOperatorRow.operatorId) &&
          activeOperatorRow.originalOperatorName
            ? [
                {
                  id: activeOperatorRow.operatorId,
                  full_name: activeOperatorRow.originalOperatorName,
                  employee_id: activeOperatorRow.originalOperatorEmployeeId,
                  role: "operator",
                  status:
                    activeOperatorRow.originalOperatorStatus ?? "inactive",
                  isHistoricalInactive: true,
                },
                ...operators,
              ]
            : operators
        }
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

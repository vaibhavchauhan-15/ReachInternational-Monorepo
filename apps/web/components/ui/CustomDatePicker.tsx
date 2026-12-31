"use client";

import React, { useState, useRef, useEffect, useMemo, useCallback, useId } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";
import { haptics, suppressWebHapticEvent } from "@/lib/haptics";
import { useDynamicDropdownPosition } from "@/lib/hooks/useDynamicDropdownPosition";
import {
  MorphPopoverSurface,
  captureMorphOrigin,
  type MorphOriginSource,
} from "./MorphSurface";
import { SegmentedToggle } from "./SegmentedToggle";
import {
  getISTDateString,
  addDaysToDateStr,
  getDaysInMonth,
  getOperationsCurrentMonth,
  getOperationsCurrentYear,
  formatOperationsMonthLabel,
  isValidIsoCalendarDate,
  countDateRangeDays,
} from "@reachinternational/utils";

export interface DateRange {
  startDate: string;
  endDate: string;
}

export type CustomDatePickerSelectionMode =
  | "single"
  | "range"
  | "single-or-range"
  | "month-or-range";

export type CustomDatePickerActiveMode = "single" | "range" | "month";

export type CustomDatePickerVariant = "default" | "toolbar" | "selector";

export interface CustomDatePickerProps {
  /** Single-date ISO value ("YYYY-MM-DD"). Required only in standalone single mode. */
  value?: string;
  /** Single-date selection handler. */
  onChange?: (dateStr: string) => void;
  /** Calendar selection behavior. Defaults to "single" for backward compatibility. */
  selectionMode?: CustomDatePickerSelectionMode;
  /** Controlled active sub-mode when selectionMode supports mode switching. */
  activeMode?: CustomDatePickerActiveMode;
  /** Callback invoked when the active sub-mode changes. */
  onModeChange?: (mode: CustomDatePickerActiveMode) => void;
  /** Selected range for "range", "single-or-range", or "month-or-range" modes. */
  rangeValue?: DateRange;
  /** Range apply handler. */
  onRangeChange?: (range: DateRange) => void;
  /** Month value ("all" | "MM" | "YYYY-MM") for "month-or-range" mode. */
  monthValue?: string;
  /** Month selection handler (emits "YYYY-MM" or "all"). */
  onMonthChange?: (month: string) => void;
  /** Whether "All Months" is available inside the Month view. Defaults to true. */
  allowAllMonths?: boolean;
  /** Minimum selectable year in the Month grid. Defaults to 2022. */
  minYear?: number;
  /** Maximum selectable year in the Month grid. Defaults to current IST year. */
  maxYear?: number;
  /** Optional maximum inclusive days allowed when selecting a custom range. */
  maxRangeDays?: number;
  /** Rolling past-day limit when allowAnyPast is false. Defaults to 6 unless allowAnyPast is true. */
  maxDaysOld?: number;
  /** Rolling future-day limit when allowAnyFuture is false. Defaults to 0. */
  allowFutureDays?: number;
  /** Allows picking any past date (unless explicit minDate is set). */
  allowAnyPast?: boolean;
  /** Allows picking any future date (unless explicit maxDate is set). */
  allowAnyFuture?: boolean;
  /** Optional hard minimum ISO date ("YYYY-MM-DD"). */
  minDate?: string;
  /** Optional hard maximum ISO date ("YYYY-MM-DD"). */
  maxDate?: string;
  showWindowBadge?: boolean;
  showRelativeBadge?: boolean;
  mode?: "input" | "inline";
  label?: React.ReactNode;
  labelClassName?: string;
  required?: boolean;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  helperText?: string;
  align?: "left" | "right" | "center";
  hideIcon?: boolean;
  showIcon?: boolean;
  variant?: CustomDatePickerVariant;
  triggerClassName?: string;
  /** Optional eyebrow label rendered inside "selector" trigger (defaults to label text). */
  selectorLabel?: string;
  /** Optional count badge shown inside trigger when relevant. */
  count?: number;
  /** Shows Clear button inside calendar footer. */
  clearable?: boolean;
  ariaLabel?: string;
  id?: string;
}

const WEEKDAY_LABELS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * Generates contextual tooltip text for a single calendar date cell.
 */
export function getDayTooltip(
  dateStr: string,
  today: string,
  yesterday: string,
  tomorrow: string,
  isDisabled: boolean,
  isBeforeMin: boolean,
  isAfterMax: boolean
): string {
  const parts = dateStr.split("-");
  const formatted = parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : dateStr;

  if (dateStr === today) return `Today (${formatted})`;
  if (dateStr === yesterday) return `Yesterday (${formatted})`;
  if (dateStr === tomorrow) return `Tomorrow (${formatted})`;

  if (isDisabled) {
    if (isBeforeMin) return `${formatted} (Outside allowed date window)`;
    if (isAfterMax) return `${formatted} (Future dates locked)`;
  }

  return formatted;
}

function parseIsoParts(dateStr: string): { year: number; month0: number; day: number } | null {
  if (!isValidIsoCalendarDate(dateStr)) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y, month0: m - 1, day: d };
}

function formatTriggerSingleDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

function formatShortDate(dateStr: string, includeYear: boolean): string {
  const parsed = parseIsoParts(dateStr);
  if (!parsed) return dateStr;
  const dd = String(parsed.day).padStart(2, "0");
  const mon = MONTH_SHORT[parsed.month0] ?? "";
  return includeYear ? `${dd} ${mon} ${parsed.year}` : `${dd} ${mon}`;
}

function formatRangeSummary(
  startDate: string,
  endDate: string,
  includeYear: boolean
): string {
  if (!startDate && !endDate) return "";
  if (startDate && !endDate) {
    return `${formatShortDate(startDate, includeYear)} – Pick end`;
  }
  const sYear = startDate.slice(0, 4);
  const eYear = endDate.slice(0, 4);
  const crossYear = sYear !== eYear;
  if (startDate === endDate) {
    return formatShortDate(startDate, includeYear || crossYear);
  }
  return `${formatShortDate(startDate, crossYear)} – ${formatShortDate(
    endDate,
    includeYear || crossYear
  )}`;
}

function normalizeMonthSelection(
  monthValue: string | undefined,
  fallbackYear: number
): { isAll: boolean; year: number; monthNum: number | null } {
  const raw = (monthValue ?? "").trim().toLowerCase();
  if (!raw || raw === "all") {
    return { isAll: raw === "all", year: fallbackYear, monthNum: null };
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    const [y, m] = raw.split("-").map(Number);
    return { isAll: false, year: y, monthNum: m };
  }
  if (/^(0?[1-9]|1[0-2])$/.test(raw)) {
    return { isAll: false, year: fallbackYear, monthNum: Number(raw) };
  }
  return { isAll: false, year: fallbackYear, monthNum: null };
}

function applyRangeEndpointWithCap(
  anchorDate: string,
  clickedDate: string,
  maxRangeDays?: number
): { range: DateRange; wasCapped: boolean } {
  let startDate = anchorDate;
  let endDate = clickedDate;
  const isBackward = clickedDate < anchorDate;
  if (isBackward) {
    startDate = clickedDate;
    endDate = anchorDate;
  }

  if (!maxRangeDays || maxRangeDays <= 0) {
    return { range: { startDate, endDate }, wasCapped: false };
  }

  const totalDays = countDateRangeDays(startDate, endDate);
  if (totalDays <= maxRangeDays) {
    return { range: { startDate, endDate }, wasCapped: false };
  }

  if (isBackward) {
    const clampedStart = addDaysToDateStr(anchorDate, -(maxRangeDays - 1));
    return {
      range: { startDate: clampedStart, endDate: anchorDate },
      wasCapped: true,
    };
  }

  const clampedEnd = addDaysToDateStr(anchorDate, maxRangeDays - 1);
  return {
    range: { startDate: anchorDate, endDate: clampedEnd },
    wasCapped: true,
  };
}

export function CustomDatePicker({
  value = "",
  onChange,
  selectionMode = "single",
  activeMode: controlledActiveMode,
  onModeChange,
  rangeValue,
  onRangeChange,
  monthValue,
  onMonthChange,
  allowAllMonths = true,
  minYear = 2022,
  maxYear: maxYearProp,
  maxRangeDays,
  maxDaysOld,
  allowFutureDays,
  allowAnyPast = false,
  allowAnyFuture = false,
  minDate: explicitMinDate,
  maxDate: explicitMaxDate,
  showWindowBadge = true,
  showRelativeBadge = true,
  mode = "input",
  label,
  labelClassName,
  required = false,
  placeholder,
  className = "",
  disabled = false,
  helperText,
  align = "left",
  hideIcon = false,
  showIcon = true,
  variant = "default",
  triggerClassName = "",
  selectorLabel,
  count,
  clearable,
  ariaLabel,
  id,
}: CustomDatePickerProps) {
  const reducedMotion = useReducedMotion();
  const modeToggleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [morphOrigin, setMorphOrigin] = useState<MorphOriginSource | null>(null);
  const [viewportClampWidth, setViewportClampWidth] = useState(312);

  const today = useMemo(() => getISTDateString(), []);
  const yesterday = useMemo(() => addDaysToDateStr(today, -1), [today]);
  const tomorrow = useMemo(() => addDaysToDateStr(today, 1), [today]);
  const currentIstYear = useMemo(() => getOperationsCurrentYear(), []);
  const currentIstMonthNum = useMemo(() => Number(getOperationsCurrentMonth()), []);
  const effectiveMaxYear = Math.max(minYear, maxYearProp ?? Math.max(currentIstYear, 2026));

  // Effective date window bounds
  const effectiveMinDate = useMemo(() => {
    if (explicitMinDate && isValidIsoCalendarDate(explicitMinDate)) {
      return explicitMinDate;
    }
    if (allowAnyPast) return undefined;
    const effectivePastDays = maxDaysOld !== undefined ? Math.max(0, maxDaysOld) : 6;
    return addDaysToDateStr(today, -effectivePastDays);
  }, [explicitMinDate, allowAnyPast, maxDaysOld, today]);

  const effectiveMaxDate = useMemo(() => {
    if (explicitMaxDate && isValidIsoCalendarDate(explicitMaxDate)) {
      return explicitMaxDate;
    }
    if (allowAnyFuture) return undefined;
    const effectiveFutureDays = allowFutureDays !== undefined ? Math.max(0, allowFutureDays) : 0;
    return addDaysToDateStr(today, effectiveFutureDays);
  }, [explicitMaxDate, allowAnyFuture, allowFutureDays, today]);

  // Derive committed active mode cleanly for mixed modes
  const committedMode: CustomDatePickerActiveMode = useMemo(() => {
    if (controlledActiveMode) return controlledActiveMode;
    if (selectionMode === "single") return "single";
    if (selectionMode === "range") return "range";
    if (selectionMode === "single-or-range") {
      if (
        rangeValue?.startDate &&
        rangeValue?.endDate &&
        rangeValue.startDate !== rangeValue.endDate
      ) {
        return "range";
      }
      return "single";
    }
    // "month-or-range"
    if (
      monthValue === "custom" ||
      (rangeValue?.startDate && rangeValue?.endDate && !monthValue)
    ) {
      return "range";
    }
    return "month";
  }, [controlledActiveMode, selectionMode, rangeValue, monthValue]);

  const [isOpen, setIsOpen] = useState(false);
  const [draftMode, setDraftMode] = useState<CustomDatePickerActiveMode>(committedMode);
  const [showQuickMonthJump, setShowQuickMonthJump] = useState(false);
  const [draftStart, setDraftStart] = useState<string>(rangeValue?.startDate || "");
  const [draftEnd, setDraftEnd] = useState<string>(rangeValue?.endDate || "");
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [capNotice, setCapNotice] = useState<string | null>(null);
  const [monthNavDirection, setMonthNavDirection] = useState<1 | -1>(1);

  const parsedCurrentSingle = useMemo(
    () => parseIsoParts(value || rangeValue?.startDate || today) ?? parseIsoParts(today)!,
    [value, rangeValue?.startDate, today]
  );

  const [viewYear, setViewYear] = useState<number>(parsedCurrentSingle.year);
  const [viewMonth0, setViewMonth0] = useState<number>(parsedCurrentSingle.month0);
  const [browseMonthYear, setBrowseMonthYear] = useState<number>(() => {
    const parsedMonth = normalizeMonthSelection(monthValue, currentIstYear);
    return Math.min(effectiveMaxYear, Math.max(minYear, parsedMonth.year));
  });

  // Sync internal drafts whenever external props change or popover opens
  const syncDraftsFromProps = useCallback(() => {
    setDraftMode(committedMode);
    setShowQuickMonthJump(false);
    setCapNotice(null);
    setHoverDate(null);

    if (committedMode === "range") {
      setDraftStart(rangeValue?.startDate || "");
      setDraftEnd(rangeValue?.endDate || "");
      const anchor =
        parseIsoParts(rangeValue?.startDate || rangeValue?.endDate || value || today) ??
        parseIsoParts(today)!;
      setViewYear(anchor.year);
      setViewMonth0(anchor.month0);
    } else if (committedMode === "month") {
      const parsedMonth = normalizeMonthSelection(monthValue, currentIstYear);
      setBrowseMonthYear(Math.min(effectiveMaxYear, Math.max(minYear, parsedMonth.year)));
      const anchorRange = parseIsoParts(rangeValue?.startDate || "");
      if (anchorRange) {
        setViewYear(anchorRange.year);
        setViewMonth0(anchorRange.month0);
      } else {
        setViewYear(parsedMonth.year);
        setViewMonth0((parsedMonth.monthNum ?? currentIstMonthNum) - 1);
      }
      setDraftStart(rangeValue?.startDate || "");
      setDraftEnd(rangeValue?.endDate || "");
    } else {
      const anchor = parseIsoParts(value || today) ?? parseIsoParts(today)!;
      setViewYear(anchor.year);
      setViewMonth0(anchor.month0);
      setDraftStart(rangeValue?.startDate || "");
      setDraftEnd(rangeValue?.endDate || "");
    }
  }, [
    committedMode,
    rangeValue?.startDate,
    rangeValue?.endDate,
    value,
    today,
    monthValue,
    currentIstYear,
    currentIstMonthNum,
    effectiveMaxYear,
    minYear,
  ]);

  useEffect(() => {
    if (!isOpen || mode === "inline") {
      syncDraftsFromProps();
    }
  }, [isOpen, mode, syncDraftsFromProps]);

  // Re-evaluate popover placement / flip when dynamic internal view height changes (e.g. Single Date -> Date Range)
  useEffect(() => {
    if (!isOpen || mode !== "input" || typeof window === "undefined") return;
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, mode, draftMode, showQuickMonthJump, capNotice]);

  const closePopover = useCallback(() => {
    setIsOpen(false);
    setHoverDate(null);
    setShowQuickMonthJump(false);
    setCapNotice(null);
  }, []);

  const { mounted, portalTarget, updatePosition } = useDynamicDropdownPosition({
    isOpen: isOpen && mode === "input",
    triggerRef,
    popoverRef: dropdownRef,
    onClose: closePopover,
    minWidth: viewportClampWidth,
    maxHeightCap: 500,
    matchTriggerWidth: false,
  });

  // Compute day constraints
  const isDateDisabled = useCallback(
    (dateStr: string): { disabled: boolean; beforeMin: boolean; afterMax: boolean } => {
      const beforeMin = Boolean(effectiveMinDate && dateStr < effectiveMinDate);
      const afterMax = Boolean(effectiveMaxDate && dateStr > effectiveMaxDate);
      return {
        disabled: beforeMin || afterMax,
        beforeMin,
        afterMax,
      };
    },
    [effectiveMinDate, effectiveMaxDate]
  );

  // Calendar grid generation (42 cells when 6 weeks needed, otherwise crisp 35 or 42)
  const calendarDays = useMemo(() => {
    const firstDayOfWeek = new Date(Date.UTC(viewYear, viewMonth0, 1)).getUTCDay();
    const totalDaysInMonth = getDaysInMonth(viewYear, viewMonth0 + 1);
    const totalCells = firstDayOfWeek + totalDaysInMonth > 35 ? 42 : 35;

    const prevMonth0 = viewMonth0 === 0 ? 11 : viewMonth0 - 1;
    const prevYear = viewMonth0 === 0 ? viewYear - 1 : viewYear;
    const prevDaysCount = getDaysInMonth(prevYear, prevMonth0 + 1);

    const nextMonth0 = viewMonth0 === 11 ? 0 : viewMonth0 + 1;
    const nextYear = viewMonth0 === 11 ? viewYear + 1 : viewYear;

    const cells: Array<{
      dateStr: string;
      dayNum: number;
      isCurrentMonth: boolean;
      dayOfWeek: number;
    }> = [];

    for (let i = firstDayOfWeek - 1; i >= 0; i--) {
      const d = prevDaysCount - i;
      const dateStr = `${prevYear}-${String(prevMonth0 + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({
        dateStr,
        dayNum: d,
        isCurrentMonth: false,
        dayOfWeek: cells.length % 7,
      });
    }

    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dateStr = `${viewYear}-${String(viewMonth0 + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({
        dateStr,
        dayNum: d,
        isCurrentMonth: true,
        dayOfWeek: cells.length % 7,
      });
    }

    let nextDay = 1;
    while (cells.length < totalCells) {
      const dateStr = `${nextYear}-${String(nextMonth0 + 1).padStart(2, "0")}-${String(nextDay).padStart(2, "0")}`;
      cells.push({
        dateStr,
        dayNum: nextDay,
        isCurrentMonth: false,
        dayOfWeek: cells.length % 7,
      });
      nextDay++;
    }

    return cells;
  }, [viewYear, viewMonth0]);

  const handleStepMonth = (delta: -1 | 1) => {
    haptics.tap();
    setMonthNavDirection(delta);
    let nextMonth0 = viewMonth0 + delta;
    let nextYear = viewYear;
    if (nextMonth0 < 0) {
      nextMonth0 = 11;
      nextYear -= 1;
    } else if (nextMonth0 > 11) {
      nextMonth0 = 0;
      nextYear += 1;
    }
    setViewYear(nextYear);
    setViewMonth0(nextMonth0);
  };

  const handleJumpTodaySingle = () => {
    haptics.select();
    const parts = parseIsoParts(today);
    if (parts) {
      setViewYear(parts.year);
      setViewMonth0(parts.month0);
    }
    setShowQuickMonthJump(false);
    if (selectionMode === "single-or-range") {
      setDraftMode("single");
      onModeChange?.("single");
    }
    onChange?.(today);
    if (mode === "input") closePopover();
  };

  const handleSelectSingleDate = (dateStr: string) => {
    const check = isDateDisabled(dateStr);
    if (check.disabled) return;
    haptics.select();
    if (selectionMode === "single-or-range") {
      onModeChange?.("single");
    }
    onChange?.(dateStr);
    if (mode === "input") closePopover();
  };

  const handleSelectRangeDay = (dateStr: string) => {
    const check = isDateDisabled(dateStr);
    if (check.disabled) return;
    haptics.tap();
    setCapNotice(null);

    if (!draftStart || (draftStart && draftEnd)) {
      setDraftStart(dateStr);
      setDraftEnd("");
      return;
    }

    const { range, wasCapped } = applyRangeEndpointWithCap(draftStart, dateStr, maxRangeDays);
    setDraftStart(range.startDate);
    setDraftEnd(range.endDate);
    if (wasCapped && maxRangeDays) {
      setCapNotice(`Range capped at ${maxRangeDays} days.`);
    }
  };

  const handleApplyRange = () => {
    if (!draftStart || !draftEnd) return;
    const finalRange: DateRange =
      draftEnd < draftStart
        ? { startDate: draftEnd, endDate: draftStart }
        : { startDate: draftStart, endDate: draftEnd };

    haptics.select();
    onModeChange?.("range");
    onRangeChange?.(finalRange);
    if (mode === "input") closePopover();
  };

  const handleClear = () => {
    haptics.tap();
    setCapNotice(null);
    if (draftMode === "range") {
      setDraftStart("");
      setDraftEnd("");
      setHoverDate(null);
      if (selectionMode === "range") {
        onRangeChange?.({ startDate: "", endDate: "" });
      }
      return;
    }
    if (selectionMode === "single") {
      onChange?.("");
      if (mode === "input") closePopover();
    }
  };

  const handleSelectMonthTile = (month1Based: number) => {
    haptics.select();
    const ym = `${browseMonthYear}-${String(month1Based).padStart(2, "0")}`;
    onModeChange?.("month");
    onMonthChange?.(ym);
    if (mode === "input") closePopover();
  };

  const handleSelectAllMonths = () => {
    haptics.select();
    onModeChange?.("month");
    onMonthChange?.("all");
    if (mode === "input") closePopover();
  };

  const handleSelectCurrentMonth = () => {
    haptics.select();
    setBrowseMonthYear(currentIstYear);
    const ym = `${currentIstYear}-${String(currentIstMonthNum).padStart(2, "0")}`;
    onModeChange?.("month");
    onMonthChange?.(ym);
    if (mode === "input") closePopover();
  };

  const handleModeSwitch = (next: CustomDatePickerActiveMode) => {
    if (next === draftMode) return;
    haptics.toggle();
    setShowQuickMonthJump(false);
    setCapNotice(null);
    setDraftMode(next);
    if (next === "range" && !draftStart && value && selectionMode === "single-or-range") {
      setDraftStart(value);
      setDraftEnd(value);
    }
    if (next === "month") {
      const parsedMonth = normalizeMonthSelection(monthValue, currentIstYear);
      setBrowseMonthYear(Math.min(effectiveMaxYear, Math.max(minYear, parsedMonth.year)));
    }
  };

  // Determine active highlight preview bounds for calendar range rendering
  const previewBounds = useMemo(() => {
    if (draftMode !== "range") return { start: "", end: "", isPreviewing: false };
    if (draftStart && draftEnd) {
      return {
        start: draftStart <= draftEnd ? draftStart : draftEnd,
        end: draftStart <= draftEnd ? draftEnd : draftStart,
        isPreviewing: false,
      };
    }
    if (draftStart && hoverDate) {
      const { range } = applyRangeEndpointWithCap(draftStart, hoverDate, maxRangeDays);
      return {
        start: range.startDate,
        end: range.endDate,
        isPreviewing: true,
      };
    }
    if (draftStart) {
      return { start: draftStart, end: draftStart, isPreviewing: false };
    }
    return { start: "", end: "", isPreviewing: false };
  }, [draftMode, draftStart, draftEnd, hoverDate, maxRangeDays]);

  const draftDayCount = useMemo(() => {
    if (!draftStart) return 0;
    if (!draftEnd) return 1;
    return countDateRangeDays(draftStart, draftEnd);
  }, [draftStart, draftEnd]);

  // Relative badge (single mode)
  const effectiveSingleValue = value || (committedMode === "single" ? rangeValue?.startDate || "" : "");
  const relativeBadge = useMemo(() => {
    if (!showRelativeBadge || committedMode !== "single" || !effectiveSingleValue) {
      return null;
    }
    if (effectiveSingleValue === today) {
      return {
        label: "Today",
        colorClass:
          "bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300 border-sky-500/25",
      };
    }
    if (effectiveSingleValue === yesterday) {
      return {
        label: "Yesterday",
        colorClass:
          "bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300 border-amber-500/25",
      };
    }
    if (effectiveSingleValue === tomorrow) {
      return {
        label: "Tomorrow",
        colorClass:
          "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300 border-emerald-500/25",
      };
    }
    return null;
  }, [showRelativeBadge, committedMode, effectiveSingleValue, today, yesterday, tomorrow]);

  const committedRangeDays = useMemo(() => {
    if (
      committedMode !== "range" ||
      !rangeValue?.startDate ||
      !rangeValue?.endDate
    ) {
      return 0;
    }
    return countDateRangeDays(rangeValue.startDate, rangeValue.endDate);
  }, [committedMode, rangeValue?.startDate, rangeValue?.endDate]);

  const parsedCommittedMonth = useMemo(
    () => normalizeMonthSelection(monthValue, currentIstYear),
    [monthValue, currentIstYear]
  );

  // Trigger display text + badge
  const triggerDisplay = useMemo(() => {
    if (selectionMode === "month-or-range") {
      if (committedMode === "range") {
        if (rangeValue?.startDate && rangeValue?.endDate) {
          return {
            text: formatRangeSummary(rangeValue.startDate, rangeValue.endDate, true),
            hasValue: true,
            pill: committedRangeDays > 0 ? `${committedRangeDays}d` : null,
            pillTone:
              "bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300 border-sky-500/25",
          };
        }
        return {
          text: placeholder || "Select date range...",
          hasValue: false,
          pill: null,
          pillTone: "",
        };
      }
      if (parsedCommittedMonth.isAll) {
        return {
          text: "All Months",
          hasValue: true,
          pill: typeof count === "number" ? String(count) : null,
          pillTone:
            "bg-neutral-500/10 text-neutral-700 dark:bg-neutral-400/15 dark:text-neutral-300 border-[var(--color-hairline)]",
        };
      }
      if (parsedCommittedMonth.monthNum !== null) {
        const ym = `${parsedCommittedMonth.year}-${String(parsedCommittedMonth.monthNum).padStart(2, "0")}`;
        return {
          text: formatOperationsMonthLabel(ym),
          hasValue: true,
          pill: typeof count === "number" ? String(count) : null,
          pillTone:
            "bg-neutral-500/10 text-neutral-700 dark:bg-neutral-400/15 dark:text-neutral-300 border-[var(--color-hairline)]",
        };
      }
      return {
        text: placeholder || "Select period...",
        hasValue: false,
        pill: null,
        pillTone: "",
      };
    }

    if (committedMode === "range") {
      if (rangeValue?.startDate && rangeValue?.endDate) {
        return {
          text: formatRangeSummary(
            rangeValue.startDate,
            rangeValue.endDate,
            variant === "selector"
          ),
          hasValue: true,
          pill: committedRangeDays > 0 ? `${committedRangeDays}d` : null,
          pillTone:
            "bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300 border-sky-500/25",
        };
      }
      return {
        text: placeholder || "Select date range...",
        hasValue: false,
        pill: null,
        pillTone: "",
      };
    }

    if (effectiveSingleValue) {
      return {
        text: formatTriggerSingleDate(effectiveSingleValue),
        hasValue: true,
        pill: relativeBadge ? relativeBadge.label : null,
        pillTone: relativeBadge ? relativeBadge.colorClass : "",
      };
    }

    return {
      text: placeholder || "Select date...",
      hasValue: false,
      pill: null,
      pillTone: "",
    };
  }, [
    selectionMode,
    committedMode,
    rangeValue?.startDate,
    rangeValue?.endDate,
    committedRangeDays,
    parsedCommittedMonth,
    count,
    placeholder,
    variant,
    effectiveSingleValue,
    relativeBadge,
  ]);

  const modeToggleItems = useMemo(() => {
    if (selectionMode === "single-or-range") {
      return [
        { id: "single" as const, label: "Single Date" },
        { id: "range" as const, label: "Date Range" },
      ];
    }
    if (selectionMode === "month-or-range") {
      return [
        { id: "month" as const, label: "Month" },
        { id: "range" as const, label: "Custom Range" },
      ];
    }
    return [];
  }, [selectionMode]);

  const renderCalendarBody = () => {
    return (
      <div className="flex flex-col select-none">
        {/* Built-in Clean Minimal Mode Switcher (no extra preset bar) */}
        {modeToggleItems.length > 0 && (
          <div className="px-2.5 pt-2.5 pb-1.5 border-b border-[var(--color-hairline)]">
            <SegmentedToggle
              items={modeToggleItems}
              value={draftMode === "month" || draftMode === "range" || draftMode === "single" ? draftMode : modeToggleItems[0].id}
              onChange={(next) => handleModeSwitch(next)}
              layoutIdPrefix={modeToggleId}
              size="xs"
              tone="ink"
              fullWidth
              ariaLabel="Calendar selection mode"
            />
          </div>
        )}

        {/* MONTH GRID VIEW (Month-or-Range: Month Tab) */}
        {draftMode === "month" && (
          <div className="p-3 space-y-3">
            {/* Year Stepper */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={browseMonthYear <= minYear}
                onClick={() => {
                  haptics.tap();
                  setBrowseMonthYear((y) => Math.max(minYear, y - 1));
                }}
                aria-label="Previous year"
                className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="text-sm font-semibold tabular-nums text-[var(--color-ink)]">
                {browseMonthYear}
              </span>
              <button
                type="button"
                disabled={browseMonthYear >= effectiveMaxYear}
                onClick={() => {
                  haptics.tap();
                  setBrowseMonthYear((y) => Math.min(effectiveMaxYear, y + 1));
                }}
                aria-label="Next year"
                className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            {/* 3x4 Month Grid */}
            <div className="grid grid-cols-3 gap-1.5" role="grid" aria-label="Select month">
              {MONTH_SHORT.map((shortName, idx) => {
                const month1Based = idx + 1;
                const isSelected =
                  committedMode === "month" &&
                  !parsedCommittedMonth.isAll &&
                  parsedCommittedMonth.year === browseMonthYear &&
                  parsedCommittedMonth.monthNum === month1Based;
                const isCurrentIstMonth =
                  browseMonthYear === currentIstYear && month1Based === currentIstMonthNum;

                return (
                  <button
                    key={shortName}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`${shortName} — ${MONTH_NAMES[idx]} ${browseMonthYear}`}
                    onClick={() => handleSelectMonthTile(month1Based)}
                    className={cn(
                      "min-h-[38px] rounded-lg px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45",
                      isSelected
                        ? "bg-sky-600 dark:bg-sky-500 text-white font-semibold shadow-xs"
                        : isCurrentIstMonth
                        ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/35 hover:bg-sky-500/15"
                        : "bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border border-[var(--color-hairline)]"
                    )}
                  >
                    {shortName}
                  </button>
                );
              })}
            </div>

            {/* Month Footer */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--color-hairline)]">
              {allowAllMonths ? (
                <button
                  type="button"
                  onClick={handleSelectAllMonths}
                  className={cn(
                    "min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                    committedMode === "month" && parsedCommittedMonth.isAll
                      ? "bg-sky-600 text-white font-semibold"
                      : "text-neutral-600 dark:text-neutral-300 hover:bg-[var(--color-hairline-soft-surface)] border border-[var(--color-hairline)]"
                  )}
                >
                  All Months
                </button>
              ) : (
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Full month roster
                </span>
              )}
              <button
                type="button"
                onClick={handleSelectCurrentMonth}
                className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 transition-colors cursor-pointer"
              >
                Current Month
              </button>
            </div>
          </div>
        )}

        {/* SINGLE OR RANGE DAY CALENDAR VIEW */}
        {draftMode !== "month" && (
          <div className="p-2.5 space-y-2">
            {/* Live Range Readout Strip (only in range mode) */}
            {draftMode === "range" && (
              <div className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-2.5 py-1.5 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--color-ink)] truncate tabular-nums">
                    {draftStart && draftEnd
                      ? formatRangeSummary(draftStart, draftEnd, true)
                      : draftStart
                      ? `${formatShortDate(draftStart, false)} → Pick end date`
                      : "Pick start date"}
                  </span>
                  <span className="shrink-0 text-[11px] font-medium tabular-nums text-neutral-500 dark:text-neutral-400">
                    {draftDayCount > 0
                      ? `${draftDayCount}d${maxRangeDays ? ` / ${maxRangeDays}d max` : ""}`
                      : maxRangeDays
                      ? `Max ${maxRangeDays}d`
                      : ""}
                  </span>
                </div>
                {capNotice && (
                  <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    {capNotice}
                  </p>
                )}
              </div>
            )}

            {/* Calendar Month Navigation Header */}
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => handleStepMonth(-1)}
                aria-label="Previous month"
                className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] transition-colors cursor-pointer"
              >
                <ChevronLeft size={15} />
              </button>

              <button
                type="button"
                onClick={() => {
                  haptics.tap();
                  setShowQuickMonthJump((prev) => !prev);
                }}
                aria-expanded={showQuickMonthJump}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs sm:text-[13px] font-semibold text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)] transition-colors cursor-pointer"
              >
                <span>
                  {MONTH_NAMES[viewMonth0]} {viewYear}
                </span>
                <ChevronDown
                  size={13}
                  className={cn(
                    "text-neutral-500 transition-transform duration-150",
                    showQuickMonthJump && "rotate-180"
                  )}
                />
              </button>

              <button
                type="button"
                onClick={() => handleStepMonth(1)}
                aria-label="Next month"
                className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] transition-colors cursor-pointer"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            {showQuickMonthJump ? (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      haptics.tap();
                      setViewYear((y) => y - 1);
                    }}
                    aria-label="Previous year"
                    className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="text-xs font-semibold tabular-nums text-[var(--color-ink)]">
                    {viewYear}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      haptics.tap();
                      setViewYear((y) => y + 1);
                    }}
                    aria-label="Next year"
                    className="w-8 h-8 rounded-lg flex items-center justify-center border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {MONTH_SHORT.map((shortName, mIdx) => {
                    const isCurrent = mIdx === viewMonth0;
                    return (
                      <button
                        key={shortName}
                        type="button"
                        aria-label={`${shortName} — ${MONTH_NAMES[mIdx]} ${viewYear}`}
                        onClick={() => {
                          haptics.tap();
                          setViewMonth0(mIdx);
                          setShowQuickMonthJump(false);
                        }}
                        className={cn(
                          "min-h-[36px] rounded-lg px-2 py-1 text-xs font-medium transition-colors cursor-pointer",
                          isCurrent
                            ? "bg-sky-600 text-white font-semibold"
                            : "bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] border border-[var(--color-hairline)]"
                        )}
                      >
                        {shortName}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
                {/* Weekday Header */}
                <div className="grid grid-cols-7 text-center">
                  {WEEKDAY_LABELS.map((wd) => (
                    <div
                      key={wd}
                      className="py-1 text-[11px] font-medium text-neutral-500 dark:text-neutral-400"
                    >
                      {wd}
                    </div>
                  ))}
                </div>

                {/* Day Grid */}
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={`${viewYear}-${viewMonth0}`}
                    initial={
                      reducedMotion
                        ? false
                        : { opacity: 0, x: monthNavDirection * 10 }
                    }
                    animate={{ opacity: 1, x: 0 }}
                    exit={
                      reducedMotion
                        ? undefined
                        : { opacity: 0, x: monthNavDirection * -10 }
                    }
                    transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                    className="grid grid-cols-7 gap-y-0.5"
                    role="grid"
                    aria-label={`${MONTH_NAMES[viewMonth0]} ${viewYear}`}
                  >
                    {calendarDays.map((cell) => {
                      const check = isDateDisabled(cell.dateStr);
                      const isToday = cell.dateStr === today;
                      const isSingleSelected =
                        draftMode === "single" && effectiveSingleValue === cell.dateStr;

                      const isRangeStart =
                        draftMode === "range" && previewBounds.start === cell.dateStr;
                      const isRangeEnd =
                        draftMode === "range" && previewBounds.end === cell.dateStr;
                      const isInRange =
                        draftMode === "range" &&
                        Boolean(previewBounds.start && previewBounds.end) &&
                        cell.dateStr >= previewBounds.start &&
                        cell.dateStr <= previewBounds.end;
                      const isSingleDayRange = isRangeStart && isRangeEnd;
                      const isSunday = cell.dayOfWeek === 0;
                      const isSaturday = cell.dayOfWeek === 6;

                      const tooltip = getDayTooltip(
                        cell.dateStr,
                        today,
                        yesterday,
                        tomorrow,
                        check.disabled,
                        check.beforeMin,
                        check.afterMax
                      );

                      const handleCellClick = () => {
                        if (check.disabled) return;
                        if (draftMode === "range") {
                          handleSelectRangeDay(cell.dateStr);
                        } else {
                          handleSelectSingleDate(cell.dateStr);
                        }
                      };

                      return (
                        <div
                          key={cell.dateStr}
                          onMouseEnter={() => {
                            if (draftMode === "range" && draftStart && !draftEnd && !check.disabled) {
                              setHoverDate(cell.dateStr);
                            }
                          }}
                          className={cn(
                            "relative flex items-center justify-center",
                            isInRange && !isSingleDayRange && "bg-sky-500/12 dark:bg-sky-400/18",
                            isInRange && (isRangeStart || isSunday) && "rounded-l-lg",
                            isInRange && (isRangeEnd || isSaturday) && "rounded-r-lg"
                          )}
                        >
                          <button
                            type="button"
                            disabled={check.disabled}
                            aria-disabled={check.disabled}
                            aria-pressed={isSingleSelected || isRangeStart || isRangeEnd}
                            title={tooltip}
                            aria-label={tooltip}
                            onClick={handleCellClick}
                            className={cn(
                              "relative z-10 w-full min-h-[36px] sm:min-h-[32px] flex items-center justify-center text-xs tabular-nums transition-colors rounded-lg",
                              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50",
                              check.disabled
                                ? "text-neutral-300 dark:text-neutral-700 cursor-not-allowed line-through decoration-neutral-300/60"
                                : "cursor-pointer",
                              !check.disabled &&
                                (isSingleSelected || isRangeStart || isRangeEnd) &&
                                "bg-sky-600 dark:bg-sky-500 text-white font-semibold shadow-xs",
                              !check.disabled &&
                                !(isSingleSelected || isRangeStart || isRangeEnd) &&
                                isInRange &&
                                "text-sky-800 dark:text-sky-200 font-medium hover:bg-sky-500/20",
                              !check.disabled &&
                                !isSingleSelected &&
                                !isRangeStart &&
                                !isRangeEnd &&
                                !isInRange &&
                                (cell.isCurrentMonth
                                  ? "text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft-surface)]"
                                  : "text-neutral-400 dark:text-neutral-600 hover:bg-[var(--color-hairline-soft-surface)]"),
                              isToday &&
                                !isSingleSelected &&
                                !isRangeStart &&
                                !isRangeEnd &&
                                "ring-1 ring-inset ring-sky-500/45 font-semibold text-sky-600 dark:text-sky-400"
                            )}
                          >
                            {cell.dayNum}
                          </button>
                        </div>
                      );
                    })}
                  </motion.div>
                </AnimatePresence>
              </>
            )}

            {/* Footer Actions */}
            {draftMode === "single" ? (
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--color-hairline)]">
                <div className="flex items-center gap-1.5">
                  {clearable && effectiveSingleValue && (
                    <button
                      type="button"
                      onClick={handleClear}
                      className="min-h-[34px] px-2 py-1 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-[var(--color-hairline-soft-surface)] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  {showWindowBadge && effectiveMinDate && (
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Window enforced
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isDateDisabled(today).disabled}
                  onClick={handleJumpTodaySingle}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 disabled:opacity-40 cursor-pointer"
                >
                  Today
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--color-hairline)]">
                <div>
                  {(clearable !== false || draftStart || draftEnd) && (
                    <button
                      type="button"
                      disabled={!draftStart && !draftEnd}
                      onClick={handleClear}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-[var(--color-hairline-soft-surface)] disabled:opacity-40 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {mode === "input" && (
                    <button
                      type="button"
                      onClick={closePopover}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!draftStart || !draftEnd}
                    onClick={handleApplyRange}
                    className="min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    Apply Range
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  if (mode === "inline") {
    return (
      <div
        id={id}
        className={cn(
          "rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] shadow-xs overflow-hidden w-full max-w-[340px]",
          className
        )}
      >
        {label && (
          <div className="px-3 py-2 border-b border-[var(--color-hairline)] bg-[var(--color-canvas)]">
            <span
              className={cn(
                "text-xs font-semibold text-[var(--color-ink)]",
                labelClassName
              )}
            >
              {label}
              {required && <span className="text-rose-500 ml-0.5">*</span>}
            </span>
          </div>
        )}
        {renderCalendarBody()}
        {helperText && (
          <div className="px-3 py-2 border-t border-[var(--color-hairline)] text-xs text-neutral-500 dark:text-neutral-400">
            {helperText}
          </div>
        )}
      </div>
    );
  }

  const shouldShowIcon = !hideIcon && showIcon;
  const dialogAriaLabel =
    ariaLabel ||
    (typeof label === "string" ? label : selectorLabel) ||
    "Select date";
  const buttonPrefixLabel =
    variant === "selector"
      ? ariaLabel && ariaLabel !== selectorLabel && ariaLabel !== label
        ? ariaLabel
        : ""
      : ariaLabel || (typeof label === "string" ? label : "Select date");

  const triggerVariantClasses =
    variant === "selector"
      ? "h-[52px] min-h-[52px] px-3 sm:px-3.5 py-1.5 rounded-lg border-neutral-300 dark:border-neutral-700 [html:not(.dark)_&]:border-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600 bg-[var(--color-canvas)]"
      : variant === "toolbar"
      ? "min-h-[44px] sm:min-h-[36px] h-11 sm:h-9 px-3 py-1.5 rounded-lg border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-hairline-soft-surface)]"
      : "min-h-[40px] sm:min-h-[44px] px-3 sm:px-3.5 py-2 sm:py-2.5 rounded-lg border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:bg-[var(--color-hairline-soft-surface)]";

  return (
    <div ref={containerRef} className={cn("w-full min-w-0", className)}>
      {label && variant !== "selector" && (
        <label
          className={cn(
            "block text-[13px] font-semibold text-[var(--color-ink)] mb-1.5",
            labelClassName
          )}
        >
          {label}
          {required && <span className="text-rose-500 ml-0.5">*</span>}
        </label>
      )}

      <div className="relative w-full min-w-0">
        <button
          id={id}
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          onClick={(e) => {
            if (disabled) return;
            suppressWebHapticEvent(e);
            haptics.tap();
            const nextState = !isOpen;
            if (nextState) {
              if (typeof window !== "undefined") {
                setViewportClampWidth(Math.min(320, Math.max(272, window.innerWidth - 16)));
              }
              setMorphOrigin(captureMorphOrigin(e, { fallbackElement: triggerRef.current }));
              updatePosition();
            }
            setIsOpen(nextState);
          }}
          className={cn(
            "w-full min-w-0 flex items-center justify-between gap-2 border text-left transition-colors cursor-pointer",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45",
            "aria-[expanded=true]:border-sky-500 dark:aria-[expanded=true]:border-sky-400",
            disabled && "opacity-55 cursor-not-allowed pointer-events-none",
            triggerVariantClasses,
            triggerClassName
          )}
        >
          {variant === "selector" ? (
            <div className="flex flex-col min-w-0 flex-1">
              {buttonPrefixLabel ? (
                <span className="sr-only">{buttonPrefixLabel}: </span>
              ) : null}
              {(selectorLabel || (typeof label === "string" && label)) && (
                <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 leading-tight truncate">
                  {selectorLabel || label}{" "}
                </span>
              )}
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 mt-0.5">
                {shouldShowIcon && (
                  <Calendar
                    size={14}
                    className="shrink-0 text-neutral-500 dark:text-neutral-400"
                    aria-hidden
                  />
                )}
                <span
                  className={cn(
                    "text-xs sm:text-[13px] font-medium truncate tabular-nums",
                    triggerDisplay.hasValue
                      ? "text-[var(--color-ink)]"
                      : "text-neutral-400 dark:text-neutral-500"
                  )}
                >
                  {triggerDisplay.text}
                </span>
                {triggerDisplay.pill && (
                  <>
                    {" "}
                    <span
                      className={cn(
                        "shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold border leading-none tabular-nums",
                        triggerDisplay.pillTone
                      )}
                    >
                      {triggerDisplay.pill}
                    </span>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              {buttonPrefixLabel ? (
                <span className="sr-only">{buttonPrefixLabel}: </span>
              ) : null}
              {shouldShowIcon && (
                <Calendar
                  size={15}
                  className="shrink-0 text-neutral-500 dark:text-neutral-400"
                  aria-hidden
                />
              )}
              <span
                className={cn(
                  "text-xs sm:text-sm font-medium truncate tabular-nums",
                  triggerDisplay.hasValue
                    ? "text-[var(--color-ink)]"
                    : "text-neutral-400 dark:text-neutral-500"
                )}
              >
                {triggerDisplay.text}
              </span>
              {triggerDisplay.pill && (
                <>
                  {" "}
                  <span
                    className={cn(
                      "shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] font-semibold border leading-none tabular-nums",
                      triggerDisplay.pillTone
                    )}
                  >
                    {triggerDisplay.pill}
                  </span>
                </>
              )}
            </div>
          )}

          <ChevronDown
            size={14}
            className={cn(
              "shrink-0 text-neutral-400 dark:text-neutral-500 transition-transform duration-150",
              isOpen && "rotate-180"
            )}
            aria-hidden
          />
        </button>
      </div>

      {helperText && (
        <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
          {helperText}
        </p>
      )}

      {/* Morph Popover Portal */}
      {mounted &&
        portalTarget &&
        createPortal(
          <AnimatePresence>
            {isOpen && (
              <MorphPopoverSurface
                ref={dropdownRef}
                key="custom-date-picker-popover"
                anchorRef={triggerRef}
                origin={morphOrigin}
                targetBorderRadius={12}
                desiredWidth={viewportClampWidth}
                maxHeight={500}
                preferredPlacement={
                  align === "right" ? "bottom-right" : "bottom-left"
                }
                autoFlip
                offsetPx={6}
                data-portal-dropdown="true"
                role="dialog"
                aria-modal="false"
                aria-label={dialogAriaLabel}
                style={{
                  position: "fixed",
                  zIndex: 99999,
                  pointerEvents: "auto",
                  maxWidth: "calc(100vw - 16px)",
                }}
                className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] shadow-2xl overflow-y-auto overscroll-contain max-h-[min(500px,calc(100vh-24px))]"
              >
                {renderCalendarBody()}
              </MorphPopoverSurface>
            )}
          </AnimatePresence>,
          portalTarget
        )}
    </div>
  );
}

export default CustomDatePicker;

/**
 * ReachInternational Mobile — Unified Geist CustomDatePicker Component
 * 100% Web <-> Native Mobile parity with apps/web/components/ui/CustomDatePicker.tsx.
 *
 * Supports:
 * - selectionMode: "single" | "range" | "single-or-range" | "month-or-range"
 * - presentation: "portal" (Container Transform popover) | "modal" (Dialog) | "inline"
 * - IST-anchored @reachinternational/utils date math & maxRangeDays clamping
 * - 0 raw styling typography overrides (<Text variant="..."> everywhere)
 * - Minimum 44dp touch ergonomics & soft semantic haptics
 */

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { Portal } from '@rn-primitives/portal';
import { radiusNumeric } from '@reachinternational/design-tokens';
import {
  addDaysToDateStr,
  countDateRangeDays,
  formatOperationsMonthLabel,
  getDaysInMonth,
  getISTDateString,
  getOperationsCurrentMonth,
  getOperationsCurrentYear,
  isValidIsoCalendarDate,
} from '@reachinternational/utils';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from './icon';
import {
  MorphPopoverSurface,
  useMorphOrigin,
  useMorphPopoverMotion,
} from './MorphSurface';
import { useOverlayHost } from './overlay/OverlayHost';
import { Dialog } from './overlay/Dialog';
import { SegmentedToggle } from './SegmentedToggle';
import { Text } from './Text';
import { Pressable } from './touch/Pressable';
import { DARK_THEME, useThemeColors } from './ThemeProvider';
import { haptics } from '../../lib/haptics';

export interface DateRange {
  startDate: string;
  endDate: string;
}

export type CustomDatePickerSelectionMode =
  | 'single'
  | 'range'
  | 'single-or-range'
  | 'month-or-range';

export type CustomDatePickerActiveMode = 'single' | 'range' | 'month';

export interface CustomDatePickerProps {
  /** Single-date ISO value ("YYYY-MM-DD"). Required only in standalone single mode. */
  value?: string;
  /** Single-date selection handler. */
  onChange?: (dateStr: string) => void;
  /** Calendar selection behavior. Defaults to "single". */
  selectionMode?: CustomDatePickerSelectionMode;
  /** Controlled active sub-mode for composite modes. */
  activeMode?: CustomDatePickerActiveMode;
  /** Mode change callback. */
  onModeChange?: (mode: CustomDatePickerActiveMode) => void;
  /** Date range value for "range", "single-or-range", or "month-or-range". */
  rangeValue?: DateRange;
  /** Range apply handler. */
  onRangeChange?: (range: DateRange) => void;
  /** Month value ("all" | "MM" | "YYYY-MM") for "month-or-range". */
  monthValue?: string;
  /** Month selection handler (emits "YYYY-MM" or "all"). */
  onMonthChange?: (month: string) => void;
  /** Whether "All Months" is shown inside Month view. Defaults to true. */
  allowAllMonths?: boolean;
  /** Minimum year in Month view. Defaults to 2022. */
  minYear?: number;
  /** Maximum year in Month view. Defaults to current IST year. */
  maxYear?: number;
  /** Optional inclusive maximum days allowed in Custom Range mode. */
  maxRangeDays?: number;
  /** Optional count badge shown on Month view trigger. */
  count?: number;
  label?: string;
  showPrefix?: boolean;
  maxDaysOld?: number;
  allowFutureDays?: number;
  allowAnyPast?: boolean;
  allowAnyFuture?: boolean;
  minDate?: string;
  maxDate?: string;
  outerLabel?: string;
  required?: boolean;
  helperText?: string;
  clearable?: boolean;
  showRelativeBadge?: boolean;
  align?: 'left' | 'right';
  disabled?: boolean;
  placeholder?: string;
  presentation?: 'modal' | 'portal' | 'inline';
  testID?: string;
}

const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function getDayTooltip(
  dateStr: string,
  today: string,
  yesterday: string,
  tomorrow: string,
  isDisabled: boolean,
  isBeforeMin: boolean,
  isAfterMax: boolean
): string {
  const parts = dateStr.split('-');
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
  const [y, m, d] = dateStr.split('-').map(Number);
  return { year: y, month0: m - 1, day: d };
}

function formatTriggerSingleDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

function formatShortDate(dateStr: string, includeYear: boolean): string {
  const parsed = parseIsoParts(dateStr);
  if (!parsed) return dateStr;
  const dd = String(parsed.day).padStart(2, '0');
  const mon = MONTH_SHORT[parsed.month0] ?? '';
  return includeYear ? `${dd} ${mon} ${parsed.year}` : `${dd} ${mon}`;
}

function formatRangeSummary(
  startDate: string,
  endDate: string,
  includeYear: boolean
): string {
  if (!startDate && !endDate) return '';
  if (startDate && !endDate) {
    return `${formatShortDate(startDate, includeYear)} - Pick end`;
  }
  const crossYear = startDate.slice(0, 4) !== endDate.slice(0, 4);
  if (startDate === endDate) {
    return formatShortDate(startDate, includeYear || crossYear);
  }
  return `${formatShortDate(startDate, crossYear)} - ${formatShortDate(
    endDate,
    includeYear || crossYear
  )}`;
}

function normalizeMonthSelection(
  monthValue: string | undefined,
  fallbackYear: number
): { isAll: boolean; year: number; monthNum: number | null } {
  const raw = (monthValue ?? '').trim().toLowerCase();
  if (!raw || raw === 'all') {
    return { isAll: raw === 'all', year: fallbackYear, monthNum: null };
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    const [y, m] = raw.split('-').map(Number);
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

export const CustomDatePicker: React.FC<CustomDatePickerProps> = ({
  value = '',
  onChange,
  selectionMode = 'single',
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
  count,
  label = 'Date',
  showPrefix = false,
  maxDaysOld,
  allowFutureDays,
  allowAnyPast = true,
  allowAnyFuture = false,
  minDate: explicitMinDate,
  maxDate: explicitMaxDate,
  outerLabel,
  required = false,
  helperText,
  clearable = false,
  showRelativeBadge = true,
  align = 'left',
  disabled = false,
  placeholder = 'Select date...',
  presentation = 'portal',
  testID,
}) => {
  const instanceId = useId();
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const colors = useThemeColors();
  const isDark = colors === DARK_THEME.colors;
  const { width: winWidth, height: winHeight } = useWindowDimensions();

  const today = useMemo(() => getISTDateString(), []);
  const yesterday = useMemo(() => addDaysToDateStr(today, -1), [today]);
  const tomorrow = useMemo(() => addDaysToDateStr(today, 1), [today]);
  const currentIstYear = useMemo(() => getOperationsCurrentYear(), []);
  const currentIstMonthNum = useMemo(() => Number(getOperationsCurrentMonth()), []);
  const effectiveMaxYear = Math.max(minYear, maxYearProp ?? Math.max(currentIstYear, 2026));

  const effectiveMinDate = useMemo(() => {
    if (explicitMinDate && isValidIsoCalendarDate(explicitMinDate)) {
      return explicitMinDate;
    }
    if (allowAnyPast && maxDaysOld === undefined) return undefined;
    if (!allowAnyPast || maxDaysOld !== undefined) {
      const days = maxDaysOld !== undefined ? Math.max(0, maxDaysOld) : 6;
      return addDaysToDateStr(today, -days);
    }
    return undefined;
  }, [explicitMinDate, allowAnyPast, maxDaysOld, today]);

  const effectiveMaxDate = useMemo(() => {
    if (explicitMaxDate && isValidIsoCalendarDate(explicitMaxDate)) {
      return explicitMaxDate;
    }
    if (allowAnyFuture && allowFutureDays === undefined) return undefined;
    if (!allowAnyFuture || allowFutureDays !== undefined) {
      const days = allowFutureDays !== undefined ? Math.max(0, allowFutureDays) : 0;
      return addDaysToDateStr(today, days);
    }
    return undefined;
  }, [explicitMaxDate, allowAnyFuture, allowFutureDays, today]);

  const committedMode: CustomDatePickerActiveMode = useMemo(() => {
    if (controlledActiveMode) return controlledActiveMode;
    if (selectionMode === 'single') return 'single';
    if (selectionMode === 'range') return 'range';
    if (selectionMode === 'single-or-range') {
      if (
        rangeValue?.startDate &&
        rangeValue?.endDate &&
        rangeValue.startDate !== rangeValue.endDate
      ) {
        return 'range';
      }
      return 'single';
    }
    if (
      monthValue === 'custom' ||
      (rangeValue?.startDate && rangeValue?.endDate && !monthValue)
    ) {
      return 'range';
    }
    return 'month';
  }, [controlledActiveMode, selectionMode, rangeValue, monthValue]);

  const [open, setOpen] = useState(false);
  const [draftMode, setDraftMode] = useState<CustomDatePickerActiveMode>(committedMode);
  const [showQuickMonthJump, setShowQuickMonthJump] = useState(false);
  const [draftStart, setDraftStart] = useState<string>(rangeValue?.startDate || '');
  const [draftEnd, setDraftEnd] = useState<string>(rangeValue?.endDate || '');
  const [capNotice, setCapNotice] = useState<string | null>(null);

  const parsedAnchor = useMemo(
    () => parseIsoParts(value || rangeValue?.startDate || today) ?? parseIsoParts(today)!,
    [value, rangeValue?.startDate, today]
  );

  const [viewYear, setViewYear] = useState<number>(parsedAnchor.year);
  const [viewMonth0, setViewMonth0] = useState<number>(parsedAnchor.month0);
  const [browseMonthYear, setBrowseMonthYear] = useState<number>(() => {
    const parsedMonth = normalizeMonthSelection(monthValue, currentIstYear);
    return Math.min(effectiveMaxYear, Math.max(minYear, parsedMonth.year));
  });

  const syncDraftsFromProps = useCallback(() => {
    setDraftMode(committedMode);
    setShowQuickMonthJump(false);
    setCapNotice(null);

    if (committedMode === 'range') {
      setDraftStart(rangeValue?.startDate || '');
      setDraftEnd(rangeValue?.endDate || '');
      const anchor =
        parseIsoParts(rangeValue?.startDate || rangeValue?.endDate || value || today) ??
        parseIsoParts(today)!;
      setViewYear(anchor.year);
      setViewMonth0(anchor.month0);
    } else if (committedMode === 'month') {
      const parsedMonth = normalizeMonthSelection(monthValue, currentIstYear);
      setBrowseMonthYear(Math.min(effectiveMaxYear, Math.max(minYear, parsedMonth.year)));
      const anchorRange = parseIsoParts(rangeValue?.startDate || '');
      if (anchorRange) {
        setViewYear(anchorRange.year);
        setViewMonth0(anchorRange.month0);
      } else {
        setViewYear(parsedMonth.year);
        setViewMonth0((parsedMonth.monthNum ?? currentIstMonthNum) - 1);
      }
      setDraftStart(rangeValue?.startDate || '');
      setDraftEnd(rangeValue?.endDate || '');
    } else {
      const anchor = parseIsoParts(value || today) ?? parseIsoParts(today)!;
      setViewYear(anchor.year);
      setViewMonth0(anchor.month0);
      setDraftStart(rangeValue?.startDate || '');
      setDraftEnd(rangeValue?.endDate || '');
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
    if (!open || presentation === 'inline') {
      syncDraftsFromProps();
    }
  }, [open, presentation, syncDraftsFromProps]);

  const triggerMorph = useMorphOrigin({ borderRadius: radiusNumeric.md });
  const desiredMenuWidth = Math.min(340, Math.max(276, winWidth - 16));

  const {
    mounted: menuMounted,
    portalRootRef,
    popoverRef,
    onPopoverLayout,
    containerAnimatedStyle,
    contentAnimatedStyle,
    backdropAnimatedStyle,
  } = useMorphPopoverMotion(open && presentation === 'portal', {
    anchorAnimatedRef: triggerMorph.animatedRef,
    origin: triggerMorph.origin,
    desiredWidth: desiredMenuWidth,
    estimatedHeight: selectionMode === 'single' ? 390 : 450,
    preferredPlacement: align === 'right' ? 'bottom-right' : 'bottom-left',
    autoFlip: true,
    offsetPx: 6,
    backgroundColor: colors.canvasElevated,
    borderColor: colors.hairline,
    targetBorderRadius: radiusNumeric.md,
  });

  useEffect(() => {
    if (open && presentation !== 'inline') {
      registerOverlay({ id: `date-picker-${instanceId}`, onDismiss: () => setOpen(false) });
    } else {
      unregisterOverlay(`date-picker-${instanceId}`);
    }
    return () => unregisterOverlay(`date-picker-${instanceId}`);
  }, [open, presentation, instanceId, registerOverlay, unregisterOverlay]);

  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const isDateDisabled = useCallback(
    (dateStr: string): { isDisabled: boolean; isBeforeMin: boolean; isAfterMax: boolean } => {
      const isBeforeMin = Boolean(effectiveMinDate && dateStr < effectiveMinDate);
      const isAfterMax = Boolean(effectiveMaxDate && dateStr > effectiveMaxDate);
      return {
        isDisabled: isBeforeMin || isAfterMax,
        isBeforeMin,
        isAfterMax,
      };
    },
    [effectiveMinDate, effectiveMaxDate]
  );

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
      const dateStr = `${prevYear}-${String(prevMonth0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({
        dateStr,
        dayNum: d,
        isCurrentMonth: false,
        dayOfWeek: cells.length % 7,
      });
    }

    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dateStr = `${viewYear}-${String(viewMonth0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({
        dateStr,
        dayNum: d,
        isCurrentMonth: true,
        dayOfWeek: cells.length % 7,
      });
    }

    let nextDay = 1;
    while (cells.length < totalCells) {
      const dateStr = `${nextYear}-${String(nextMonth0 + 1).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`;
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

  const calendarWeeks = useMemo(() => {
    const weeks: Array<typeof calendarDays> = [];
    for (let i = 0; i < calendarDays.length; i += 7) {
      weeks.push(calendarDays.slice(i, i + 7));
    }
    return weeks;
  }, [calendarDays]);

  const handleStepMonth = (delta: -1 | 1) => {
    haptics.tap();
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

  const handleSelectSingleDate = (dateStr: string) => {
    if (isDateDisabled(dateStr).isDisabled) return;
    haptics.select();
    if (selectionMode === 'single-or-range') {
      onModeChange?.('single');
    }
    onChange?.(dateStr);
    if (presentation !== 'inline') setOpen(false);
  };

  const handleJumpTodaySingle = () => {
    if (isDateDisabled(today).isDisabled) return;
    haptics.select();
    const parts = parseIsoParts(today);
    if (parts) {
      setViewYear(parts.year);
      setViewMonth0(parts.month0);
    }
    setShowQuickMonthJump(false);
    if (selectionMode === 'single-or-range') {
      setDraftMode('single');
      onModeChange?.('single');
    }
    onChange?.(today);
    if (presentation !== 'inline') setOpen(false);
  };

  const handleSelectRangeDay = (dateStr: string) => {
    if (isDateDisabled(dateStr).isDisabled) return;
    haptics.tap();
    setCapNotice(null);

    if (!draftStart || (draftStart && draftEnd)) {
      setDraftStart(dateStr);
      setDraftEnd('');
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
    onModeChange?.('range');
    onRangeChange?.(finalRange);
    if (presentation !== 'inline') setOpen(false);
  };

  const handleClear = () => {
    haptics.tap();
    setCapNotice(null);
    if (draftMode === 'range') {
      setDraftStart('');
      setDraftEnd('');
      if (selectionMode === 'range') {
        onRangeChange?.({ startDate: '', endDate: '' });
      }
      return;
    }
    if (selectionMode === 'single') {
      onChange?.('');
      if (presentation !== 'inline') setOpen(false);
    }
  };

  const handleSelectMonthTile = (month1Based: number) => {
    haptics.select();
    const ym = `${browseMonthYear}-${String(month1Based).padStart(2, '0')}`;
    onModeChange?.('month');
    onMonthChange?.(ym);
    if (presentation !== 'inline') setOpen(false);
  };

  const handleSelectAllMonths = () => {
    haptics.select();
    onModeChange?.('month');
    onMonthChange?.('all');
    if (presentation !== 'inline') setOpen(false);
  };

  const handleSelectCurrentMonth = () => {
    haptics.select();
    setBrowseMonthYear(currentIstYear);
    const ym = `${currentIstYear}-${String(currentIstMonthNum).padStart(2, '0')}`;
    onModeChange?.('month');
    onMonthChange?.(ym);
    if (presentation !== 'inline') setOpen(false);
  };

  const handleModeSwitch = (next: CustomDatePickerActiveMode) => {
    if (next === draftMode) return;
    haptics.toggle();
    setShowQuickMonthJump(false);
    setCapNotice(null);
    setDraftMode(next);
    if (next === 'range' && !draftStart && value && selectionMode === 'single-or-range') {
      setDraftStart(value);
      setDraftEnd(value);
    }
    if (next === 'month') {
      const parsedMonth = normalizeMonthSelection(monthValue, currentIstYear);
      setBrowseMonthYear(Math.min(effectiveMaxYear, Math.max(minYear, parsedMonth.year)));
    }
  };

  const previewBounds = useMemo(() => {
    if (draftMode !== 'range') return { start: '', end: '' };
    if (draftStart && draftEnd) {
      return {
        start: draftStart <= draftEnd ? draftStart : draftEnd,
        end: draftStart <= draftEnd ? draftEnd : draftStart,
      };
    }
    if (draftStart) {
      return { start: draftStart, end: draftStart };
    }
    return { start: '', end: '' };
  }, [draftMode, draftStart, draftEnd]);

  const draftDayCount = useMemo(() => {
    if (!draftStart) return 0;
    if (!draftEnd) return 1;
    return countDateRangeDays(draftStart, draftEnd);
  }, [draftStart, draftEnd]);

  const effectiveSingleValue =
    value || (committedMode === 'single' ? rangeValue?.startDate || '' : '');

  const relativeBadge = useMemo(() => {
    if (!showRelativeBadge || committedMode !== 'single' || !effectiveSingleValue) return null;
    if (effectiveSingleValue === today) {
      return {
        label: 'Today',
        bg: isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(2, 132, 199, 0.10)',
        text: isDark ? '#38bdf8' : '#0284c7',
      };
    }
    if (effectiveSingleValue === yesterday) {
      return {
        label: 'Yesterday',
        bg: isDark ? 'rgba(245, 166, 35, 0.16)' : 'rgba(245, 166, 35, 0.12)',
        text: isDark ? '#fbbf24' : '#b45309',
      };
    }
    if (effectiveSingleValue === tomorrow) {
      return {
        label: 'Tomorrow',
        bg: isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(16, 185, 129, 0.12)',
        text: isDark ? '#34d399' : '#047857',
      };
    }
    return null;
  }, [showRelativeBadge, committedMode, effectiveSingleValue, today, yesterday, tomorrow, isDark]);

  const committedRangeDays = useMemo(() => {
    if (committedMode !== 'range' || !rangeValue?.startDate || !rangeValue?.endDate) {
      return 0;
    }
    return countDateRangeDays(rangeValue.startDate, rangeValue.endDate);
  }, [committedMode, rangeValue?.startDate, rangeValue?.endDate]);

  const parsedCommittedMonth = useMemo(
    () => normalizeMonthSelection(monthValue, currentIstYear),
    [monthValue, currentIstYear]
  );

  const triggerDisplay = useMemo(() => {
    if (selectionMode === 'month-or-range') {
      if (committedMode === 'range') {
        if (rangeValue?.startDate && rangeValue?.endDate) {
          return {
            text: formatRangeSummary(rangeValue.startDate, rangeValue.endDate, true),
            hasValue: true,
            pill: committedRangeDays > 0 ? `${committedRangeDays}d` : null,
            pillBg: isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(2, 132, 199, 0.10)',
            pillText: isDark ? '#38bdf8' : '#0284c7',
          };
        }
        return {
          text: placeholder || 'Select date range...',
          hasValue: false,
          pill: null,
          pillBg: '',
          pillText: '',
        };
      }
      if (parsedCommittedMonth.isAll) {
        return {
          text: 'All Months',
          hasValue: true,
          pill: typeof count === 'number' ? String(count) : null,
          pillBg: colors.canvas,
          pillText: colors.mute,
        };
      }
      if (parsedCommittedMonth.monthNum !== null) {
        const ym = `${parsedCommittedMonth.year}-${String(parsedCommittedMonth.monthNum).padStart(2, '0')}`;
        return {
          text: formatOperationsMonthLabel(ym),
          hasValue: true,
          pill: typeof count === 'number' ? String(count) : null,
          pillBg: colors.canvas,
          pillText: colors.mute,
        };
      }
      return {
        text: placeholder || 'Select period...',
        hasValue: false,
        pill: null,
        pillBg: '',
        pillText: '',
      };
    }

    if (committedMode === 'range') {
      if (rangeValue?.startDate && rangeValue?.endDate) {
        return {
          text: formatRangeSummary(rangeValue.startDate, rangeValue.endDate, false),
          hasValue: true,
          pill: committedRangeDays > 0 ? `${committedRangeDays}d` : null,
          pillBg: isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(2, 132, 199, 0.10)',
          pillText: isDark ? '#38bdf8' : '#0284c7',
        };
      }
      return {
        text: placeholder || 'Select date range...',
        hasValue: false,
        pill: null,
        pillBg: '',
        pillText: '',
      };
    }

    if (effectiveSingleValue) {
      return {
        text: formatTriggerSingleDate(effectiveSingleValue),
        hasValue: true,
        pill: relativeBadge ? relativeBadge.label : null,
        pillBg: relativeBadge ? relativeBadge.bg : '',
        pillText: relativeBadge ? relativeBadge.text : '',
      };
    }

    return {
      text: placeholder || 'Select date...',
      hasValue: false,
      pill: null,
      pillBg: '',
      pillText: '',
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
    effectiveSingleValue,
    relativeBadge,
    isDark,
    colors.canvas,
    colors.mute,
  ]);

  const modeToggleOptions = useMemo(() => {
    if (selectionMode === 'single-or-range') {
      return [
        { id: 'single' as const, label: 'Single Date' },
        { id: 'range' as const, label: 'Date Range' },
      ];
    }
    if (selectionMode === 'month-or-range') {
      return [
        { id: 'month' as const, label: 'Month' },
        { id: 'range' as const, label: 'Custom Range' },
      ];
    }
    return [];
  }, [selectionMode]);

  const brandSolid = isDark ? '#0ea5e9' : '#0284c7';
  const brandTint = isDark ? 'rgba(56, 189, 248, 0.18)' : 'rgba(2, 132, 199, 0.12)';
  const brandRangeText = isDark ? '#7dd3fc' : '#0369a1';
  const todayRingBorder = isDark ? 'rgba(56, 189, 248, 0.55)' : 'rgba(2, 132, 199, 0.45)';

  const renderCalendarContent = () => (
    <View style={styles.calendarShell}>
      {/* Built-in Clean Minimal Mode Switcher */}
      {modeToggleOptions.length > 0 ? (
        <View style={[styles.modeSwitcherWrap, { borderBottomColor: colors.hairline }]}>
          <SegmentedToggle
            options={modeToggleOptions}
            value={draftMode}
            onChange={(next) => handleModeSwitch(next)}
            size="xs"
            tone="ink"
            fullWidth
            accessibilityLabel="Calendar selection mode"
          />
        </View>
      ) : null}

      {/* MONTH GRID VIEW */}
      {draftMode === 'month' ? (
        <View style={styles.bodyPad}>
          <View style={styles.headerNavRow}>
            <Pressable
              variant="outline"
              hitSlopToMin48
              disabled={browseMonthYear <= minYear}
              onPress={() => {
                haptics.tap();
                setBrowseMonthYear((y) => Math.max(minYear, y - 1));
              }}
              style={[
                styles.navIconBtn,
                { borderColor: colors.hairline, backgroundColor: colors.canvas },
              ]}
              accessibilityLabel="Previous year"
            >
              <ChevronLeft size={16} color={colors.ink} />
            </Pressable>

            <Text variant="label" style={{ color: colors.ink }}>
              {browseMonthYear}
            </Text>

            <Pressable
              variant="outline"
              hitSlopToMin48
              disabled={browseMonthYear >= effectiveMaxYear}
              onPress={() => {
                haptics.tap();
                setBrowseMonthYear((y) => Math.min(effectiveMaxYear, y + 1));
              }}
              style={[
                styles.navIconBtn,
                { borderColor: colors.hairline, backgroundColor: colors.canvas },
              ]}
              accessibilityLabel="Next year"
            >
              <ChevronRight size={16} color={colors.ink} />
            </Pressable>
          </View>

          <View style={styles.monthGrid}>
            {MONTH_SHORT.map((shortName, idx) => {
              const month1Based = idx + 1;
              const isSelected =
                committedMode === 'month' &&
                !parsedCommittedMonth.isAll &&
                parsedCommittedMonth.year === browseMonthYear &&
                parsedCommittedMonth.monthNum === month1Based;
              const isCurrentIstMonth =
                browseMonthYear === currentIstYear && month1Based === currentIstMonthNum;

              return (
                <Pressable
                  key={shortName}
                  variant={isSelected ? 'primary' : 'outline'}
                  haptic="select"
                  onPress={() => handleSelectMonthTile(month1Based)}
                  style={[
                    styles.monthTile,
                    isSelected
                      ? { backgroundColor: brandSolid, borderColor: brandSolid }
                      : isCurrentIstMonth
                      ? { backgroundColor: brandTint, borderColor: todayRingBorder }
                      : { backgroundColor: colors.canvas, borderColor: colors.hairline },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`${shortName} — ${MONTH_NAMES[idx]} ${browseMonthYear}`}
                  accessibilityState={{ selected: isSelected }}
                >
                  <Text
                    variant="caption"
                    style={{
                      color: isSelected
                        ? '#ffffff'
                        : isCurrentIstMonth
                        ? brandRangeText
                        : colors.ink,
                    }}
                  >
                    {shortName}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[styles.footerRow, { borderTopColor: colors.hairline }]}>
            {allowAllMonths ? (
              <Pressable
                variant={committedMode === 'month' && parsedCommittedMonth.isAll ? 'primary' : 'outline'}
                haptic="select"
                onPress={handleSelectAllMonths}
                style={[
                  styles.footerActionBtn,
                  committedMode === 'month' && parsedCommittedMonth.isAll
                    ? { backgroundColor: brandSolid, borderColor: brandSolid }
                    : { backgroundColor: colors.canvas, borderColor: colors.hairline },
                ]}
              >
                <Text
                  variant="caption"
                  style={{
                    color:
                      committedMode === 'month' && parsedCommittedMonth.isAll
                        ? '#ffffff'
                        : colors.ink,
                  }}
                >
                  All Months
                </Text>
              </Pressable>
            ) : (
              <Text variant="micro" style={{ color: colors.mute }}>
                Full month roster
              </Text>
            )}

            <Pressable
              variant="ghost"
              haptic="select"
              onPress={handleSelectCurrentMonth}
              style={styles.footerTextBtn}
            >
              <Text variant="caption" style={{ color: brandSolid }}>
                Current Month
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        /* SINGLE OR RANGE CALENDAR VIEW */
        <View style={styles.bodyPad}>
          {draftMode === 'range' ? (
            <View
              style={[
                styles.rangeReadoutCard,
                { borderColor: colors.hairline, backgroundColor: colors.canvas },
              ]}
            >
              <View style={styles.rangeReadoutTop}>
                <Text variant="caption" style={{ color: colors.ink, flexShrink: 1 }} numberOfLines={1}>
                  {draftStart && draftEnd
                    ? formatRangeSummary(draftStart, draftEnd, true)
                    : draftStart
                    ? `${formatShortDate(draftStart, false)} -> Pick end date`
                    : 'Pick start date'}
                </Text>
                <Text variant="micro" style={{ color: colors.mute }}>
                  {draftDayCount > 0
                    ? `${draftDayCount}d${maxRangeDays ? ` / ${maxRangeDays}d max` : ''}`
                    : maxRangeDays
                    ? `Max ${maxRangeDays}d`
                    : ''}
                </Text>
              </View>
              {capNotice ? (
                <Text variant="micro" style={{ color: isDark ? '#fbbf24' : '#b45309' }}>
                  {capNotice}
                </Text>
              ) : null}
            </View>
          ) : null}

          {/* Month Header */}
          <View style={styles.headerNavRow}>
            <Pressable
              variant="outline"
              hitSlopToMin48
              onPress={() => handleStepMonth(-1)}
              style={[
                styles.navIconBtn,
                { borderColor: colors.hairline, backgroundColor: colors.canvas },
              ]}
              accessibilityLabel="Previous month"
            >
              <ChevronLeft size={16} color={colors.ink} />
            </Pressable>

            <Pressable
              variant="ghost"
              haptic="tap"
              onPress={() => setShowQuickMonthJump((prev) => !prev)}
              style={styles.monthTitleBtn}
              accessibilityRole="button"
              accessibilityState={{ expanded: showQuickMonthJump }}
            >
              <Text variant="label" style={{ color: colors.ink }}>
                {MONTH_NAMES[viewMonth0]} {viewYear}
              </Text>
              <ChevronDown size={13} color={colors.mute} />
            </Pressable>

            <Pressable
              variant="outline"
              hitSlopToMin48
              onPress={() => handleStepMonth(1)}
              style={[
                styles.navIconBtn,
                { borderColor: colors.hairline, backgroundColor: colors.canvas },
              ]}
              accessibilityLabel="Next month"
            >
              <ChevronRight size={16} color={colors.ink} />
            </Pressable>
          </View>

          {showQuickMonthJump ? (
            <View style={styles.quickJumpWrap}>
              <View style={styles.headerNavRow}>
                <Pressable
                  variant="outline"
                  hitSlopToMin48
                  onPress={() => {
                    haptics.tap();
                    setViewYear((y) => y - 1);
                  }}
                  style={[
                    styles.navIconBtn,
                    { borderColor: colors.hairline, backgroundColor: colors.canvas },
                  ]}
                  accessibilityLabel="Previous year"
                >
                  <ChevronLeft size={15} color={colors.ink} />
                </Pressable>
                <Text variant="caption" style={{ color: colors.ink }}>
                  {viewYear}
                </Text>
                <Pressable
                  variant="outline"
                  hitSlopToMin48
                  onPress={() => {
                    haptics.tap();
                    setViewYear((y) => y + 1);
                  }}
                  style={[
                    styles.navIconBtn,
                    { borderColor: colors.hairline, backgroundColor: colors.canvas },
                  ]}
                  accessibilityLabel="Next year"
                >
                  <ChevronRight size={15} color={colors.ink} />
                </Pressable>
              </View>

              <View style={styles.monthGrid}>
                {MONTH_SHORT.map((shortName, mIdx) => {
                  const isCurrent = mIdx === viewMonth0;
                  return (
                    <Pressable
                      key={shortName}
                      variant={isCurrent ? 'primary' : 'outline'}
                      haptic="tap"
                      onPress={() => {
                        setViewMonth0(mIdx);
                        setShowQuickMonthJump(false);
                      }}
                      style={[
                        styles.monthTile,
                        isCurrent
                          ? { backgroundColor: brandSolid, borderColor: brandSolid }
                          : { backgroundColor: colors.canvas, borderColor: colors.hairline },
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`${shortName} — ${MONTH_NAMES[mIdx]} ${viewYear}`}
                    >
                      <Text
                        variant="caption"
                        style={{ color: isCurrent ? '#ffffff' : colors.ink }}
                      >
                        {shortName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : (
            <>
              {/* Weekdays */}
              <View style={styles.weekRow}>
                {WEEKDAY_LABELS.map((wd) => (
                  <View key={wd} style={styles.weekdayCell}>
                    <Text variant="micro" style={{ color: colors.mute }}>
                      {wd}
                    </Text>
                  </View>
                ))}
              </View>

              {/* Calendar Weeks */}
              <View style={styles.daysGrid}>
                {calendarWeeks.map((week, wIdx) => (
                  <View key={`week-${wIdx}`} style={styles.weekRow}>
                    {week.map((cell) => {
                      const check = isDateDisabled(cell.dateStr);
                      const isToday = cell.dateStr === today;
                      const isSingleSelected =
                        draftMode === 'single' && effectiveSingleValue === cell.dateStr;
                      const isRangeStart =
                        draftMode === 'range' && previewBounds.start === cell.dateStr;
                      const isRangeEnd =
                        draftMode === 'range' && previewBounds.end === cell.dateStr;
                      const isInRange =
                        draftMode === 'range' &&
                        Boolean(previewBounds.start && previewBounds.end) &&
                        cell.dateStr >= previewBounds.start &&
                        cell.dateStr <= previewBounds.end;
                      const isSingleDayRange = isRangeStart && isRangeEnd;
                      const isEndpoint = isSingleSelected || isRangeStart || isRangeEnd;
                      const tooltip = getDayTooltip(
                        cell.dateStr,
                        today,
                        yesterday,
                        tomorrow,
                        check.isDisabled,
                        check.isBeforeMin,
                        check.isAfterMax
                      );

                      return (
                        <View
                          key={cell.dateStr}
                          style={[
                            styles.dayCellOuter,
                            isInRange && !isSingleDayRange
                              ? { backgroundColor: brandTint }
                              : null,
                            isInRange && (isRangeStart || cell.dayOfWeek === 0)
                              ? styles.rangeCapLeft
                              : null,
                            isInRange && (isRangeEnd || cell.dayOfWeek === 6)
                              ? styles.rangeCapRight
                              : null,
                          ]}
                        >
                          <Pressable
                            variant="ghost"
                            disabled={check.isDisabled}
                            haptic={draftMode === 'range' ? 'tap' : 'select'}
                            onPress={() => {
                              if (draftMode === 'range') {
                                handleSelectRangeDay(cell.dateStr);
                              } else {
                                handleSelectSingleDate(cell.dateStr);
                              }
                            }}
                            style={[
                              styles.dayCellBtn,
                              isEndpoint ? { backgroundColor: brandSolid } : null,
                              !isEndpoint && isToday
                                ? { borderWidth: 1, borderColor: todayRingBorder }
                                : null,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={tooltip}
                            accessibilityState={{
                              selected: isEndpoint,
                              disabled: check.isDisabled,
                            }}
                          >
                            <Text
                              variant="caption"
                              style={{
                                color: check.isDisabled
                                  ? colors.hairline
                                  : isEndpoint
                                  ? '#ffffff'
                                  : isInRange
                                  ? brandRangeText
                                  : cell.isCurrentMonth
                                  ? colors.ink
                                  : colors.mute,
                                opacity: check.isDisabled ? 0.55 : cell.isCurrentMonth ? 1 : 0.65,
                              }}
                            >
                              {cell.dayNum}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </>
          )}

          {/* Calendar Footer */}
          {draftMode === 'single' ? (
            <View style={[styles.footerRow, { borderTopColor: colors.hairline }]}>
              <View style={styles.footerLeftGroup}>
                {clearable && effectiveSingleValue ? (
                  <Pressable
                    variant="outline"
                    haptic="tap"
                    onPress={handleClear}
                    style={[
                      styles.footerActionBtn,
                      { borderColor: colors.hairline, backgroundColor: colors.canvas },
                    ]}
                  >
                    <Text variant="caption" style={{ color: colors.mute }}>
                      Clear
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                variant="ghost"
                disabled={isDateDisabled(today).isDisabled}
                haptic="select"
                onPress={handleJumpTodaySingle}
                style={styles.footerTextBtn}
              >
                <Text variant="caption" style={{ color: brandSolid }}>
                  Today
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={[styles.footerRow, { borderTopColor: colors.hairline }]}>
              <Pressable
                variant="outline"
                disabled={!draftStart && !draftEnd}
                haptic="tap"
                onPress={handleClear}
                style={[
                  styles.footerActionBtn,
                  { borderColor: colors.hairline, backgroundColor: colors.canvas },
                ]}
              >
                <Text variant="caption" style={{ color: colors.mute }}>
                  Clear
                </Text>
              </Pressable>

              <View style={styles.footerRightGroup}>
                {presentation !== 'inline' ? (
                  <Pressable
                    variant="outline"
                    haptic="tap"
                    onPress={() => setOpen(false)}
                    style={[
                      styles.footerActionBtn,
                      { borderColor: colors.hairline, backgroundColor: colors.canvas },
                    ]}
                  >
                    <Text variant="caption" style={{ color: colors.ink }}>
                      Cancel
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  variant="primary"
                  disabled={!draftStart || !draftEnd}
                  haptic="select"
                  onPress={handleApplyRange}
                  style={[
                    styles.footerApplyBtn,
                    {
                      backgroundColor: brandSolid,
                      opacity: !draftStart || !draftEnd ? 0.45 : 1,
                    },
                  ]}
                >
                  <Text variant="caption" style={{ color: '#ffffff' }}>
                    Apply Range
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      )}
    </View>
  );

  if (presentation === 'inline') {
    return (
      <View
        testID={testID}
        style={[
          styles.inlineContainer,
          {
            backgroundColor: colors.canvasElevated,
            borderColor: colors.hairline,
          },
        ]}
      >
        {outerLabel ? (
          <View style={[styles.inlineHeader, { borderBottomColor: colors.hairline }]}>
            <Text variant="label" style={{ color: colors.ink }}>
              {outerLabel}
              {required ? ' *' : ''}
            </Text>
          </View>
        ) : null}
        {renderCalendarContent()}
        {helperText ? (
          <View style={[styles.inlineFooterHint, { borderTopColor: colors.hairline }]}>
            <Text variant="micro" style={{ color: colors.mute }}>
              {helperText}
            </Text>
          </View>
        ) : null}
      </View>
    );
  }

  const measureAndOpen = () => {
    if (disabled) return;
    haptics.tap();
    if (open) {
      setOpen(false);
      return;
    }
    triggerMorph.captureOrigin();
    setOpen(true);
  };

  const overlayPortalContent = (
    <Animated.View
      ref={portalRootRef}
      collapsable={false}
      style={[
        styles.portalRoot,
        Platform.OS === 'web' ? ({ position: 'fixed' } as any) : null,
      ]}
      pointerEvents="box-none"
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => setOpen(false)}
        accessibilityLabel="Close calendar"
      >
        <Animated.View style={[StyleSheet.absoluteFill, backdropAnimatedStyle]} />
      </Pressable>

      <MorphPopoverSurface
        popoverRef={popoverRef}
        onLayout={onPopoverLayout}
        animatedStyle={containerAnimatedStyle}
        contentAnimatedStyle={contentAnimatedStyle}
        style={styles.popoverShadowShell}
        contentStyle={styles.popoverContent}
      >
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: Math.max(260, Math.min(520, winHeight - 48)) }}
        >
          {renderCalendarContent()}
        </ScrollView>
      </MorphPopoverSurface>
    </Animated.View>
  );

  const activeBorderColor =
    open || (committedMode === 'range' && Boolean(rangeValue?.startDate && rangeValue?.endDate))
      ? brandSolid
      : colors.hairline;

  return (
    <View style={styles.container} testID={testID}>
      {outerLabel ? (
        <Text variant="label" style={[styles.outerLabel, { color: colors.ink }]}>
          {outerLabel}
          {required ? ' *' : ''}
        </Text>
      ) : null}

      <Animated.View ref={triggerMorph.animatedRef} collapsable={false}>
        <Pressable
          variant="outline"
          hitSlopToMin48
          disabled={disabled}
          onPressIn={triggerMorph.onPressIn}
          onPress={measureAndOpen}
          style={[
            styles.triggerBtn,
            {
              backgroundColor: colors.canvas,
              borderColor: activeBorderColor,
              opacity: disabled ? 0.5 : 1,
            },
          ]}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${outerLabel || label || 'Select date'}: ${triggerDisplay.text}${triggerDisplay.pill ? ` ${triggerDisplay.pill}` : ''}`}
        >
          <View style={styles.triggerLeft}>
            <Calendar size={15} color={colors.mute} />
            {showPrefix ? (
              <Text variant="caption" style={{ color: colors.mute }}>
                {label}:
              </Text>
            ) : null}
            <Text
              variant="caption"
              style={[
                styles.triggerValue,
                { color: triggerDisplay.hasValue ? colors.ink : colors.mute },
              ]}
              numberOfLines={1}
            >
              {triggerDisplay.text}
            </Text>
            {triggerDisplay.pill ? (
              <View style={[styles.triggerPill, { backgroundColor: triggerDisplay.pillBg }]}>
                <Text variant="micro" style={{ color: triggerDisplay.pillText }}>
                  {triggerDisplay.pill}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.triggerRight}>
            {clearable &&
            selectionMode === 'range' &&
            rangeValue?.startDate &&
            rangeValue?.endDate ? (
              <Pressable
                variant="ghost"
                hitSlopToMin48
                haptic="tap"
                onPress={() => onRangeChange?.({ startDate: '', endDate: '' })}
                style={styles.clearIconBtn}
                accessibilityLabel="Clear date range"
              >
                <X size={13} color={colors.mute} />
              </Pressable>
            ) : null}
            <ChevronDown size={14} color={colors.mute} />
          </View>
        </Pressable>
      </Animated.View>

      {helperText ? (
        <Text variant="micro" style={[styles.helperText, { color: colors.mute }]}>
          {helperText}
        </Text>
      ) : null}

      {presentation === 'modal' ? (
        <Dialog
          visible={open}
          onClose={() => setOpen(false)}
          origin={triggerMorph.origin}
          contentStyle={[styles.modalDialogCard, { maxWidth: desiredMenuWidth }]}
        >
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: Math.max(260, Math.min(540, winHeight - 64)) }}
          >
            {renderCalendarContent()}
          </ScrollView>
        </Dialog>
      ) : menuMounted ? (
        <Portal name={`custom-date-picker-${instanceId}`}>{overlayPortalContent}</Portal>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  outerLabel: {
    marginBottom: 6,
  },
  helperText: {
    marginTop: 6,
  },
  triggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    gap: 8,
  },
  triggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  triggerValue: {
    flexShrink: 1,
  },
  triggerPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  triggerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  clearIconBtn: {
    padding: 4,
    borderRadius: 999,
  },
  inlineContainer: {
    width: '100%',
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  inlineHeader: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  inlineFooterHint: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  portalRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9995,
  },
  popoverShadowShell: {
    zIndex: 99999,
    ...Platform.select({
      web: {
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.14)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.18,
        shadowRadius: 14,
        elevation: 16,
      },
    }),
  },
  popoverContent: {
    padding: 0,
  },
  modalDialogCard: {
    width: '100%',
    padding: 0,
    overflow: 'hidden',
  },
  calendarShell: {
    width: '100%',
  },
  modeSwitcherWrap: {
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
  },
  bodyPad: {
    padding: 12,
    gap: 10,
  },
  rangeReadoutCard: {
    borderWidth: 1,
    borderRadius: radiusNumeric.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  rangeReadoutTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  navIconBtn: {
    width: 36,
    height: 36,
    minHeight: 36,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthTitleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    borderRadius: radiusNumeric.md,
  },
  quickJumpWrap: {
    gap: 10,
  },
  monthGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  monthTile: {
    width: '31.5%',
    flexGrow: 1,
    minHeight: 40,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  weekRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  weekdayCell: {
    width: '14.2857%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  daysGrid: {
    gap: 2,
  },
  dayCellOuter: {
    width: '14.2857%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rangeCapLeft: {
    borderTopLeftRadius: radiusNumeric.md,
    borderBottomLeftRadius: radiusNumeric.md,
  },
  rangeCapRight: {
    borderTopRightRadius: radiusNumeric.md,
    borderBottomRightRadius: radiusNumeric.md,
  },
  dayCellBtn: {
    width: '100%',
    minHeight: 40,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  footerLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  footerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  footerActionBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerApplyBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerTextBtn: {
    minHeight: 36,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default CustomDatePicker;

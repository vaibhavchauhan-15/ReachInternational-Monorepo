"use client";

import { haptics } from "@/lib/haptics";

import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
  useSyncExternalStore,
} from "react";

const emptySubscribe = () => () => {};
import { createPortal } from "react-dom";
import { Clock } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AnimatedAlertTriangle, AnimatedClock } from "./animated-icons";
import { cn } from "@/lib/utils";

export interface CustomTimePickerProps {
  value?: string;
  onChange: (value: string) => void;
  onErrorChange?: (hasError: boolean) => void;
  label?: React.ReactNode;
  labelClassName?: string;
  required?: boolean;
  placeholder?: string;
  iconColor?: string;
  className?: string;
  disabled?: boolean;
  error?: string;
  isInvalid?: boolean;
  hideErrorMessage?: boolean;
  helperText?: string;
  /** Whether to hide the clock icon in the label. Defaults to false. */
  hideIcon?: boolean;
  /** Whether to show the clock icon in the label. Defaults to true. */
  showIcon?: boolean;
  /** Layout orientation for the AM/PM toggle buttons. Defaults to "horizontal". */
  toggleOrientation?: "horizontal" | "vertical";
  /** Layout placement for the AM/PM toggle relative to time picker box. Defaults to "side-by-side". */
  toggleLayout?: "stacked" | "side-by-side";
  /** Whether to show the AM/PM period toggle. If false, behaves as duration or 24-hour picker. Defaults to true. */
  showPeriod?: boolean;
  /** Whether to render the clickable interactive radial Clock icon button inside the box. Defaults to `showPeriod`. */
  showClockPicker?: boolean;
  /** Maximum allowable hours (e.g. 744 for month maintenance allowance, 23 for 24h, 12 for 12h). Defaults to 12 if showPeriod=true, else 744. */
  maxHours?: number;
  /** Minimum allowable hours. Defaults to 1 if showPeriod=true, else 0. */
  minHours?: number;
  /** Custom hour placeholder (defaults to "08" if showPeriod=true, else "00"). */
  hourPlaceholder?: string;
  /** Custom minute placeholder (defaults to "00"). */
  minutePlaceholder?: string;
  /** Custom hour input aria-label. */
  hourAriaLabel?: string;
  /** Custom minute input aria-label. */
  minuteAriaLabel?: string;
  /** Custom clock dial button aria-label. */
  clockAriaLabel?: string;
  /** Background surface token for the input shell. */
  surface?: "canvas" | "elevated";
  /** Compact inline table-cell sizing preserving full AM/PM + radial clock picker functionality. */
  compact?: boolean;
  /** Stretch compact input + period toggle to fill grid column width cleanly. */
  fullWidth?: boolean;
  /** Output format passed to onChange ("12h" default e.g. "09:00 AM", or "24h" e.g. "09:00" / "19:30"). */
  valueFormat?: "12h" | "24h";
}

export type TimeInputProps = CustomTimePickerProps;

// Radial clock dial geometry & labels (12 o'clock top clockwise)
const DIAL_HOURS_DISPLAY = ["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];
const DIAL_HOURS_PADDED = ["12", "01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11"];
const DIAL_MINUTES = ["00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55"];

const DIAL_SIZE = 240;
const DIAL_CENTER = DIAL_SIZE / 2;
const DIAL_RADIUS = 88;

/**
 * Parses any incoming time string into `{ hour, minute, period }`
 */
function parseTimeString(
  timeStr?: string | null,
  showPeriod: boolean = true
): {
  hour: string;
  minute: string;
  period: "AM" | "PM";
} {
  if (!timeStr || !timeStr.trim()) {
    return { hour: "", minute: "", period: "AM" };
  }

  const clean = timeStr.trim().toUpperCase();

  // Duration / 24-hour strings like "12:00", "720:30", "0:0", "12"
  if (!showPeriod) {
    const durMatch = clean.match(/^(\d{1,4})(?::(\d{1,2}))?$/);
    if (durMatch) {
      const rawH = parseInt(durMatch[1], 10);
      const rawM = durMatch[2] !== undefined ? parseInt(durMatch[2], 10) : 0;
      return {
        hour: isNaN(rawH) ? "" : String(rawH).padStart(2, "0"),
        minute: isNaN(rawM) ? "00" : String(rawM).padStart(2, "0"),
        period: "AM",
      };
    }
  }

  // 12-hour format with explicit AM/PM (e.g. "08:00 AM", "8:30PM")
  const ampmMatch = clean.match(/^(\d{1,3}):(\d{1,3})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampmMatch) {
    const rawH = parseInt(ampmMatch[1], 10);
    const rawM = parseInt(ampmMatch[2], 10);
    const p = (ampmMatch[3] || "AM").toUpperCase() as "AM" | "PM";

    let hStr = "";
    if (!isNaN(rawH)) {
      hStr = rawH >= 1 && rawH <= 12 ? String(rawH).padStart(2, "0") : String(rawH);
    }

    let mStr = "00";
    if (!isNaN(rawM)) {
      mStr = rawM >= 0 && rawM <= 59 ? String(rawM).padStart(2, "0") : String(rawM);
    }

    return { hour: hStr, minute: mStr, period: p === "PM" ? "PM" : "AM" };
  }

  // Fallback 24-hour format (e.g. "14:30", "06:00:00")
  const match24 = clean.match(/^(\d{1,3}):(\d{1,3})(?::\d{2})?$/);
  if (match24) {
    let hours = parseInt(match24[1], 10);
    const rawM = parseInt(match24[2], 10);
    if (!showPeriod) {
      return {
        hour: String(hours).padStart(2, "0"),
        minute: String(isNaN(rawM) ? 0 : rawM).padStart(2, "0"),
        period: "AM",
      };
    }
    const period: "AM" | "PM" = hours >= 12 ? "PM" : "AM";
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return {
      hour: String(hours).padStart(2, "0"),
      minute: String(isNaN(rawM) ? 0 : rawM).padStart(2, "0"),
      period,
    };
  }

  return { hour: "", minute: "", period: "AM" };
}

/**
 * Resolves clean digits when user types or pastes into a bounded numeric input box
 * so full boxes like "08" cleanly transition to the newly typed digit instead of getting stuck.
 */
function resolveTypedDigits(rawValue: string, previousDigits: string, maxDigits: number): string {
  const digits = rawValue.replace(/\D/g, "");
  if (digits === "") return "";
  if (digits.length <= maxDigits) return digits;

  // User appended 1 digit at the end of a full box (e.g. "08" + "1" -> "081" -> "1")
  if (digits.length === maxDigits + 1 && previousDigits.length === maxDigits) {
    if (digits.startsWith(previousDigits)) {
      return digits.slice(-1);
    }
    if (digits.endsWith(previousDigits)) {
      return digits.slice(0, 1);
    }
  }

  // General overflow / paste
  return digits.slice(-maxDigits);
}

export function CustomTimePicker({
  value,
  onChange,
  onErrorChange,
  label,
  labelClassName,
  required = false,
  iconColor = "text-sky-500",
  className = "",
  disabled = false,
  error: externalError,
  isInvalid = false,
  hideErrorMessage = false,
  helperText,
  toggleLayout = "side-by-side",
  hideIcon = false,
  showIcon = true,
  showPeriod = true,
  showClockPicker,
  maxHours,
  minHours,
  hourPlaceholder,
  minutePlaceholder,
  hourAriaLabel,
  minuteAriaLabel,
  clockAriaLabel,
  surface = "canvas",
  compact = false,
  fullWidth = false,
  valueFormat = "12h",
}: CustomTimePickerProps) {
  const shouldReduceMotion = useReducedMotion();
  const effectiveMinH = minHours ?? (showPeriod ? 1 : 0);
  const effectiveMaxH = maxHours ?? (showPeriod ? 12 : 744);
  const maxHourDigits = effectiveMaxH > 99 ? 3 : 2;
  const clockEnabled = showClockPicker ?? showPeriod;

  // Parse initial state from value prop
  const initialParsed = useMemo(() => parseTimeString(value, showPeriod), [value, showPeriod]);

  const [hour, setHour] = useState<string>(initialParsed.hour);
  const [minute, setMinute] = useState<string>(initialParsed.minute);
  const [period, setPeriod] = useState<"AM" | "PM">(initialParsed.period);
  const [touched, setTouched] = useState<boolean>(false);

  // Interactive SVG radial clock popover state
  const [isClockOpen, setIsClockOpen] = useState(false);
  const [dialMode, setDialMode] = useState<"hour" | "minute">("hour");
  const [isDraggingDial, setIsDraggingDial] = useState(false);
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number; openAbove: boolean }>({
    top: -9999,
    left: -9999,
    openAbove: false,
  });

  const hourInputRef = useRef<HTMLInputElement>(null);
  const minuteInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const clockSvgRef = useRef<SVGSVGElement>(null);

  // Prevents prop -> state sync from overwriting unpadded user typing ("1" -> "01") mid-keystroke
  const lastEmittedRef = useRef<string | null>(null);

  // Sync internal state ONLY when external value genuinely changes (not from our own onChange echo)
  useEffect(() => {
    const incoming = value ?? "";
    if (lastEmittedRef.current !== null && incoming === lastEmittedRef.current) {
      return;
    }
    lastEmittedRef.current = incoming;
    const current = parseTimeString(incoming, showPeriod);
    setHour(current.hour);
    setMinute(current.minute);
    setPeriod(current.period);
  }, [value, showPeriod]);

  // Validation logic
  const validation = useMemo(() => {
    const trimmedH = hour.trim();
    const trimmedM = minute.trim();

    let hourErr: string | null = null;
    let minuteErr: string | null = null;

    if (!trimmedH) {
      if (required || touched) {
        hourErr = showPeriod
          ? "Hour is required (1–12)"
          : `Hours is required (${effectiveMinH}–${effectiveMaxH})`;
      }
    } else {
      const hNum = parseInt(trimmedH, 10);
      if (isNaN(hNum) || hNum < effectiveMinH || hNum > effectiveMaxH) {
        hourErr = showPeriod
          ? "Hour must be 1–12"
          : `Hours must be ${effectiveMinH}–${effectiveMaxH}`;
      }
    }

    if (trimmedM !== "") {
      const mNum = parseInt(trimmedM, 10);
      if (isNaN(mNum) || mNum < 0 || mNum > 59) {
        minuteErr = "Minutes must be 00–59";
      }
    }

    const hasInternalError = Boolean(hourErr || minuteErr);
    const hasError = hasInternalError || Boolean(externalError) || Boolean(isInvalid);
    const errorMessage = (!hideErrorMessage && (externalError || hourErr || minuteErr)) || null;

    return {
      hourError: hourErr,
      minuteError: minuteErr,
      hasError,
      errorMessage,
    };
  }, [
    hour,
    minute,
    required,
    touched,
    externalError,
    isInvalid,
    hideErrorMessage,
    showPeriod,
    effectiveMinH,
    effectiveMaxH,
  ]);

  useEffect(() => {
    onErrorChange?.(validation.hasError);
  }, [validation.hasError, onErrorChange]);

  // Emit formatted time string while preserving user's raw unpadded digits during active typing
  const emitFormattedTime = useCallback(
    (newHour: string, newMinute: string, newPeriod: "AM" | "PM") => {
      const trimmedH = newHour.trim();
      const trimmedM = newMinute.trim();

      if (!trimmedH) {
        lastEmittedRef.current = "";
        onChange("");
        return;
      }

      const hNum = parseInt(trimmedH, 10);
      if (isNaN(hNum) || hNum < effectiveMinH || hNum > effectiveMaxH) {
        return;
      }

      let mNum = 0;
      if (trimmedM !== "") {
        mNum = parseInt(trimmedM, 10);
        if (isNaN(mNum) || mNum < 0 || mNum > 59) {
          return;
        }
      }

      const formattedH = String(hNum).padStart(2, "0");
      const formattedM = String(mNum).padStart(2, "0");

      let nextFormatted: string;
      if (valueFormat === "24h") {
        let h24 = hNum;
        if (showPeriod) {
          h24 = hNum % 12;
          if (newPeriod === "PM") h24 += 12;
        }
        nextFormatted = `${String(h24).padStart(2, "0")}:${formattedM}`;
      } else {
        nextFormatted = !showPeriod
          ? `${formattedH}:${formattedM}`
          : `${formattedH}:${formattedM} ${newPeriod}`;
      }

      lastEmittedRef.current = nextFormatted;
      onChange(nextFormatted);
    },
    [onChange, showPeriod, valueFormat, effectiveMinH, effectiveMaxH]
  );

  // Set both raw display state & emit cleanly (used by dial, arrows, Now shortcut)
  const commitFormattedTime = useCallback(
    (hStr: string, mStr: string, p: "AM" | "PM") => {
      const hNum = parseInt(hStr, 10);
      const mNum = parseInt(mStr, 10);
      const safeH = !isNaN(hNum)
        ? String(Math.max(effectiveMinH, Math.min(effectiveMaxH, hNum))).padStart(2, "0")
        : showPeriod
        ? "08"
        : "00";
      const safeM = !isNaN(mNum)
        ? String(Math.max(0, Math.min(59, mNum))).padStart(2, "0")
        : "00";

      setTouched(true);
      setHour(safeH);
      setMinute(safeM);
      setPeriod(p);
      emitFormattedTime(safeH, safeM, p);
    },
    [effectiveMinH, effectiveMaxH, showPeriod, emitFormattedTime]
  );

  const handleHourChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTouched(true);
    const sanitized = resolveTypedDigits(e.target.value, hour, maxHourDigits);

    if (sanitized === "") {
      setHour("");
      emitFormattedTime("", minute, period);
      return;
    }

    setHour(sanitized);
    emitFormattedTime(sanitized, minute, period);

    // Advance only after 2 valid digits in standard 12h/24h mode so 1 -> 12 is never interrupted
    if (sanitized.length === maxHourDigits && effectiveMaxH <= 24) {
      const num = parseInt(sanitized, 10);
      if (!isNaN(num) && num >= effectiveMinH && num <= effectiveMaxH) {
        setTimeout(() => {
          minuteInputRef.current?.focus();
          minuteInputRef.current?.select();
        }, 10);
      }
    }
  };

  const handleHourKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === ":" || e.key === "Enter" || (e.key === "ArrowRight" && hour.length > 0)) {
      e.preventDefault();
      minuteInputRef.current?.focus();
      minuteInputRef.current?.select();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setTouched(true);
      const curr = parseInt(hour, 10);
      const base = isNaN(curr) ? (showPeriod ? 12 : 0) : curr;
      const next = base >= effectiveMaxH ? effectiveMinH : base + 1;
      const padded = String(next).padStart(2, "0");
      setHour(padded);
      emitFormattedTime(padded, minute, period);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setTouched(true);
      const curr = parseInt(hour, 10);
      const base = isNaN(curr) ? (showPeriod ? 1 : 0) : curr;
      const prev = base <= effectiveMinH ? effectiveMaxH : base - 1;
      const padded = String(prev).padStart(2, "0");
      setHour(padded);
      emitFormattedTime(padded, minute, period);
    }
  };

  const handleHourBlur = () => {
    setTouched(true);
    const trimmedH = hour.trim();
    if (trimmedH) {
      const hNum = parseInt(trimmedH, 10);
      if (!isNaN(hNum)) {
        if (hNum >= effectiveMinH && hNum <= effectiveMaxH) {
          const padded = String(hNum).padStart(2, "0");
          setHour(padded);
          emitFormattedTime(padded, minute, period);
        } else {
          setHour(trimmedH);
        }
      }
    }
  };

  const handleMinuteChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTouched(true);
    const sanitized = resolveTypedDigits(e.target.value, minute, 2);

    if (sanitized === "") {
      setMinute("");
      emitFormattedTime(hour, "", period);
      return;
    }

    setMinute(sanitized);
    emitFormattedTime(hour, sanitized, period);
  };

  const handleMinuteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && minute === "") {
      e.preventDefault();
      hourInputRef.current?.focus();
      hourInputRef.current?.select();
    } else if (e.key === "ArrowLeft" && (e.currentTarget.selectionStart === 0 || minute === "")) {
      e.preventDefault();
      hourInputRef.current?.focus();
      hourInputRef.current?.select();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setTouched(true);
      const curr = parseInt(minute, 10) || 0;
      const next = (curr + 1) % 60;
      const padded = String(next).padStart(2, "0");
      setMinute(padded);
      emitFormattedTime(hour, padded, period);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setTouched(true);
      const curr = parseInt(minute, 10) || 0;
      const prev = (curr - 1 + 60) % 60;
      const padded = String(prev).padStart(2, "0");
      setMinute(padded);
      emitFormattedTime(hour, padded, period);
    }
  };

  const handleMinuteBlur = () => {
    setTouched(true);
    const trimmedM = minute.trim();
    if (trimmedM === "") {
      setMinute("00");
      emitFormattedTime(hour, "00", period);
    } else {
      const mNum = parseInt(trimmedM, 10);
      if (!isNaN(mNum)) {
        if (mNum >= 0 && mNum <= 59) {
          const padded = String(mNum).padStart(2, "0");
          setMinute(padded);
          emitFormattedTime(hour, padded, period);
        } else {
          setMinute(trimmedM);
        }
      }
    }
  };

  const timePickerId = React.useId();

  const handlePeriodChange = (newPeriod: "AM" | "PM") => {
    if (period !== newPeriod) {
      haptics.select();
    }
    setTouched(true);
    setPeriod(newPeriod);
    emitFormattedTime(hour, minute, newPeriod);
  };

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      e.target === containerRef.current ||
      (e.target as HTMLElement).classList.contains("time-cluster-area")
    ) {
      if (!hour) {
        hourInputRef.current?.focus();
        hourInputRef.current?.select();
      } else {
        minuteInputRef.current?.focus();
        minuteInputRef.current?.select();
      }
    }
  };

  // Normalized values for the SVG radial clock dial preview
  const dialValues = useMemo(() => {
    const hNum = parseInt(hour, 10);
    const mNum = parseInt(minute, 10);
    const safeH = !isNaN(hNum) && hNum >= 1 && hNum <= 12 ? String(hNum).padStart(2, "0") : "08";
    const safeM = !isNaN(mNum) && mNum >= 0 && mNum <= 59 ? String(mNum).padStart(2, "0") : "00";
    return { hour: safeH, minute: safeM, period };
  }, [hour, minute, period]);

  const updatePopoverPosition = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const popoverHeight = popoverRef.current ? popoverRef.current.offsetHeight : 376;
    const popoverWidth = popoverRef.current ? popoverRef.current.offsetWidth : 284;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - rect.bottom;
    const spaceAbove = rect.top;
    const openAbove = spaceBelow < popoverHeight + 14 && spaceAbove > spaceBelow;

    let top = openAbove ? rect.top - popoverHeight - 8 : rect.bottom + 8;
    top = Math.max(12, Math.min(top, vh - popoverHeight - 12));

    let left = rect.left;
    if (left + popoverWidth > vw - 12) {
      left = Math.max(12, vw - popoverWidth - 12);
    }
    if (left < 12) left = 12;
    if (vw < 640) {
      left = Math.max(8, (vw - Math.min(popoverWidth, vw - 16)) / 2);
    }

    setPopoverPos({ top, left, openAbove });
  }, []);

  useLayoutEffect(() => {
    if (isClockOpen) {
      updatePopoverPosition();
    }
  }, [isClockOpen, updatePopoverPosition]);

  useEffect(() => {
    if (!isClockOpen) return;
    const onResizeOrScroll = () => updatePopoverPosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsClockOpen(false);
    };
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isClockOpen, updatePopoverPosition]);

  const getDialAngleIndex = useCallback((clientX: number, clientY: number) => {
    if (!clockSvgRef.current) return 0;
    const rect = clockSvgRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const angleRad = Math.atan2(clientY - cy, clientX - cx);
    let angleDeg = (angleRad * 180) / Math.PI + 90;
    if (angleDeg < 0) angleDeg += 360;
    return Math.round(angleDeg / 30) % 12;
  }, []);

  const applyDialPointer = useCallback(
    (clientX: number, clientY: number, isRelease: boolean) => {
      const idx = getDialAngleIndex(clientX, clientY);
      if (isRelease) {
        haptics.select();
      }
      if (dialMode === "hour") {
        commitFormattedTime(DIAL_HOURS_PADDED[idx], dialValues.minute, dialValues.period);
        if (isRelease) setDialMode("minute");
      } else {
        commitFormattedTime(dialValues.hour, DIAL_MINUTES[idx], dialValues.period);
      }
    },
    [dialMode, dialValues.hour, dialValues.minute, dialValues.period, getDialAngleIndex, commitFormattedTime]
  );

  useEffect(() => {
    if (!isDraggingDial) return;
    const onMove = (e: MouseEvent) => applyDialPointer(e.clientX, e.clientY, false);
    const onUp = (e: MouseEvent) => {
      setIsDraggingDial(false);
      applyDialPointer(e.clientX, e.clientY, true);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) applyDialPointer(e.touches[0].clientX, e.touches[0].clientY, false);
    };
    const onTouchEnd = (e: TouchEvent) => {
      setIsDraggingDial(false);
      if (e.changedTouches[0]) applyDialPointer(e.changedTouches[0].clientX, e.changedTouches[0].clientY, true);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onTouchMove);
    window.addEventListener("touchend", onTouchEnd);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [isDraggingDial, applyDialPointer]);

  const currentDialIndex = useMemo(() => {
    if (dialMode === "hour") {
      const idx = DIAL_HOURS_PADDED.indexOf(dialValues.hour);
      return idx >= 0 ? idx : 8;
    }
    const minNum = parseInt(dialValues.minute, 10) || 0;
    const rounded = (Math.round(minNum / 5) * 5) % 60;
    const idx = DIAL_MINUTES.indexOf(String(rounded).padStart(2, "0"));
    return idx >= 0 ? idx : 0;
  }, [dialMode, dialValues.hour, dialValues.minute]);

  const needleTip = useMemo(() => {
    const angleRad = ((currentDialIndex * 30 - 90) * Math.PI) / 180;
    return {
      x: DIAL_CENTER + DIAL_RADIUS * Math.cos(angleRad),
      y: DIAL_CENTER + DIAL_RADIUS * Math.sin(angleRad),
    };
  }, [currentDialIndex]);

  const handleSetNowIST = useCallback(() => {
    haptics.select();
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    }).formatToParts(now);

    let istH = 0;
    let istM = 0;
    for (const p of parts) {
      if (p.type === "hour") istH = parseInt(p.value, 10) % 24;
      if (p.type === "minute") istM = parseInt(p.value, 10) % 60;
    }

    const nextPeriod: "AM" | "PM" = istH >= 12 ? "PM" : "AM";
    const h12 = istH % 12 || 12;
    commitFormattedTime(String(h12).padStart(2, "0"), String(istM).padStart(2, "0"), nextPeriod);
    setIsClockOpen(false);
  }, [commitFormattedTime]);

  return (
    <div data-hover-parent className={`relative w-full ${className}`}>
      {label && (
        <label
          className={
            labelClassName ||
            "block text-[13px] sm:text-[13.5px] font-semibold text-[var(--color-ink)] mb-1 flex items-center gap-1.5 min-w-0"
          }
        >
          {!hideIcon && showIcon && (
            <AnimatedClock size={15} className={`h-[15px] w-[15px] ${iconColor} shrink-0`} />
          )}
          <span className="truncate">{label}</span>
          {required && <span className="text-rose-500 font-semibold ml-0.5 shrink-0">*</span>}
        </label>
      )}

      {/* Time Picker Controls Container */}
      <div
        className={cn(
          compact && !fullWidth ? "w-auto" : "w-full",
          !showPeriod
            ? "flex items-center"
            : toggleLayout === "stacked"
            ? "flex flex-col gap-1.5"
            : compact
            ? fullWidth
              ? "flex items-center gap-0.5 sm:gap-1 w-full min-w-0"
              : "inline-flex items-center gap-0.5"
            : "flex items-center gap-1.5"
        )}
      >
        {/* 1. Time Input Cluster + Interactive Clock Trigger */}
        <div
          ref={containerRef}
          onClick={handleContainerClick}
          className={cn(
            "group relative flex items-center justify-between border text-[var(--color-ink)] transition-all shadow-2xs cursor-text",
            compact
              ? "h-9 lg:h-8 min-h-[36px] lg:min-h-[32px] px-1 rounded-lg"
              : "min-h-[42px] sm:min-h-[44px] h-[42px] sm:h-[44px] px-2.5 sm:px-3 rounded-lg",
            surface === "elevated" ? "bg-[var(--color-canvas-elevated)]" : "bg-[var(--color-canvas)]",
            compact && !fullWidth
              ? "w-auto shrink-0"
              : !showPeriod
              ? "w-full"
              : toggleLayout === "stacked"
              ? "w-full"
              : "flex-1 min-w-0",
            "focus-within:ring-2 focus-within:ring-sky-500/20 focus-within:border-sky-500 dark:focus-within:ring-sky-400/20 dark:focus-within:border-sky-400",
            validation.hasError || Boolean(externalError)
              ? "border-rose-500 focus-within:ring-rose-500/20 focus-within:border-rose-500 dark:border-rose-500"
              : "border-[var(--color-hairline)] dark:border-[#292C2F] [html:not(.dark)_&]:border-[#E1E5E9] hover:border-neutral-300 dark:hover:border-neutral-700",
            disabled && "opacity-50 pointer-events-none bg-neutral-100 dark:bg-neutral-900 cursor-not-allowed"
          )}
        >
          <div
            className={cn(
              "time-cluster-area flex items-center justify-center min-w-0",
              compact ? (fullWidth ? "flex-1 gap-0.5" : "gap-0") : "flex-1 gap-1 sm:gap-1.5"
            )}
          >
            {/* Hours Input */}
            <input
              ref={hourInputRef}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={hour}
              onChange={handleHourChange}
              onKeyDown={handleHourKeyDown}
              onBlur={handleHourBlur}
              onFocus={(e) => e.target.select()}
              disabled={disabled}
              placeholder={hourPlaceholder || (showPeriod ? "08" : "00")}
              aria-label={hourAriaLabel || (showPeriod ? "Hours (1-12)" : `Hours (${effectiveMinH}-${effectiveMaxH})`)}
              className={cn(
                compact
                  ? effectiveMaxH > 99
                    ? "w-7 min-h-[28px] lg:min-h-[24px] h-7 lg:h-6 text-[11px] font-semibold"
                    : "w-6 min-w-[24px] min-h-[28px] lg:min-h-[24px] h-7 lg:h-6 text-[11px] font-semibold"
                  : cn(
                      effectiveMaxH > 99 ? "w-11 sm:w-12" : "w-8 sm:w-9",
                      "h-8 sm:h-9 text-sm sm:text-base font-bold"
                    ),
                "p-0 text-center font-mono rounded-md bg-transparent hover:bg-neutral-200/50 dark:hover:bg-neutral-800/70 focus:bg-neutral-200/60 dark:focus:bg-neutral-800 text-[var(--color-ink)] focus:outline-none transition-colors select-all tabular-nums"
              )}
            />

            {/* Colon Separator */}
            <span
              className={cn(
                "font-mono font-bold text-[var(--color-mute)] select-none opacity-70 shrink-0",
                compact ? "text-[11px] w-[4px] text-center" : "text-sm sm:text-base"
              )}
            >
              :
            </span>

            {/* Minutes Input */}
            <input
              ref={minuteInputRef}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={minute}
              onChange={handleMinuteChange}
              onKeyDown={handleMinuteKeyDown}
              onBlur={handleMinuteBlur}
              onFocus={(e) => e.target.select()}
              disabled={disabled}
              placeholder={minutePlaceholder || "00"}
              aria-label={minuteAriaLabel || "Minutes (0-59)"}
              className={cn(
                compact
                  ? "w-6 min-w-[24px] min-h-[28px] lg:min-h-[24px] h-7 lg:h-6 text-[11px] font-semibold"
                  : "w-8 sm:w-9 h-8 sm:h-9 text-sm sm:text-base font-bold",
                "p-0 text-center font-mono rounded-md bg-transparent hover:bg-neutral-200/50 dark:hover:bg-neutral-800/70 focus:bg-neutral-200/60 dark:focus:bg-neutral-800 text-[var(--color-ink)] focus:outline-none transition-colors select-all tabular-nums"
              )}
            />
          </div>

          {/* Clickable Clock Picker Icon Trigger */}
          {clockEnabled && (
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                if (!disabled) {
                  haptics.tap();
                  if (!isClockOpen) setDialMode("hour");
                  setIsClockOpen((prev) => !prev);
                }
              }}
              aria-label={clockAriaLabel || "Open visual clock picker"}
              title="Pick time from clock"
              className={cn(
                "flex items-center justify-center transition-colors shrink-0 cursor-pointer",
                compact ? "ml-0.5 min-h-[28px] min-w-[24px] lg:min-h-[24px] h-7 lg:h-6 w-6 rounded-md" : "ml-1 min-h-[32px] min-w-[32px] h-8 w-8 rounded-lg",
                isClockOpen
                  ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                  : "text-[var(--color-mute)] hover:text-sky-600 dark:hover:text-sky-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-800/80"
              )}
            >
              <Clock className={compact ? "h-3 w-3" : "h-4 w-4"} />
            </button>
          )}
        </div>

        {/* 2. AM/PM Segmented Toggle */}
        {showPeriod && (
          <div
            role="radiogroup"
            aria-label="Select AM or PM period"
            className={cn(
              "relative p-0.5 border border-[var(--color-hairline)] bg-[var(--color-hairline-soft)] dark:bg-neutral-900 select-none transition-colors shrink-0",
              toggleLayout === "stacked"
                ? "grid grid-cols-2 gap-1 w-full h-8.5 sm:h-9.5 rounded-lg"
                : compact
                ? "inline-flex items-center gap-0 h-9 lg:h-8 rounded-lg"
                : "inline-flex items-center gap-0.5 h-[42px] sm:h-[44px] rounded-lg",
              disabled && "opacity-50 pointer-events-none cursor-not-allowed"
            )}
          >
            {(["AM", "PM"] as const).map((pOption) => {
              const active = period === pOption;
              return (
                <button
                  key={pOption}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={disabled}
                  onClick={() => handlePeriodChange(pOption)}
                  className={cn(
                    "relative font-bold transition-colors cursor-pointer select-none leading-none z-10 flex items-center justify-center",
                    toggleLayout === "stacked"
                      ? "h-full w-full rounded-lg text-xs font-bold min-h-[30px] sm:min-h-[32px]"
                      : compact
                      ? "h-full min-w-[24px] min-h-[28px] lg:min-h-[24px] px-1 sm:px-1.5 lg:px-1 rounded-md text-[10px] lg:text-[9.5px]"
                      : "h-full min-w-[34px] xs:min-w-[38px] sm:min-w-[42px] px-2 sm:px-2.5 rounded-lg text-xs",
                    active
                      ? "text-white font-extrabold"
                      : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white font-bold"
                  )}
                >
                  {active && (
                    <motion.div
                      layoutId={`ampm-active-${timePickerId}`}
                      className={cn(
                        "absolute inset-0 bg-sky-600 dark:bg-sky-500 shadow-2xs -z-10",
                        compact ? "rounded-md" : "rounded-lg"
                      )}
                      transition={
                        shouldReduceMotion
                          ? { duration: 0.05 }
                          : { type: "spring", stiffness: 500, damping: 35 }
                      }
                    />
                  )}
                  {pOption}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Interactive Radial Clock Popover */}
      {mounted &&
        clockEnabled &&
        createPortal(
          <AnimatePresence>
            {isClockOpen && (
              <>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  className="fixed inset-0 z-[9998] bg-black/15 dark:bg-black/35 backdrop-blur-[1px]"
                  onClick={() => setIsClockOpen(false)}
                />

                <motion.div
                  ref={popoverRef}
                  role="dialog"
                  aria-label="Clock time selector"
                  initial={
                    shouldReduceMotion
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 0.96, y: popoverPos.openAbove ? 6 : -6 }
                  }
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: "easeOut" }}
                  style={{
                    top: `${popoverPos.top}px`,
                    left: `${popoverPos.left}px`,
                  }}
                  className="fixed z-[9999] w-[276px] sm:w-[292px] rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-2xl p-4 space-y-3.5"
                >
                  <div className="flex items-center justify-between text-[10px] font-bold tracking-wider uppercase font-mono text-[var(--color-mute)]">
                    <span>Select Time</span>
                    <span className="text-sky-600 dark:text-sky-400">
                      {dialMode === "hour" ? "Choose Hour" : "Choose Minute"}
                    </span>
                  </div>

                  {/* Interactive Time Summary Header */}
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setDialMode("hour")}
                      className={cn(
                        "flex-1 h-12 rounded-xl flex items-center justify-center cursor-pointer transition-all border font-mono text-2xl font-bold",
                        dialMode === "hour"
                          ? "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/40"
                          : "bg-[var(--color-canvas)] text-[var(--color-ink)] border-[var(--color-hairline)] hover:border-neutral-300 dark:hover:border-neutral-700"
                      )}
                    >
                      {dialValues.hour}
                    </button>

                    <span className="text-xl font-mono font-bold text-[var(--color-mute)] select-none">
                      :
                    </span>

                    <button
                      type="button"
                      onClick={() => setDialMode("minute")}
                      className={cn(
                        "flex-1 h-12 rounded-xl flex items-center justify-center cursor-pointer transition-all border font-mono text-2xl font-bold",
                        dialMode === "minute"
                          ? "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/40"
                          : "bg-[var(--color-canvas)] text-[var(--color-ink)] border-[var(--color-hairline)] hover:border-neutral-300 dark:hover:border-neutral-700"
                      )}
                    >
                      {dialValues.minute}
                    </button>

                    <div className="h-12 w-11 rounded-xl border border-[var(--color-hairline)] flex flex-col overflow-hidden bg-[var(--color-canvas)] shrink-0">
                      {(["AM", "PM"] as const).map((pOpt, i) => (
                        <button
                          key={pOpt}
                          type="button"
                          onClick={() => {
                            haptics.select();
                            commitFormattedTime(dialValues.hour, dialValues.minute, pOpt);
                          }}
                          className={cn(
                            "flex-1 flex items-center justify-center text-[11px] font-bold transition-colors cursor-pointer",
                            i === 1 && "border-t border-[var(--color-hairline)]",
                            dialValues.period === pOpt
                              ? "bg-sky-600 text-white"
                              : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                          )}
                        >
                          {pOpt}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* SVG Radial Clock Dial */}
                  <div className="relative w-48 h-48 mx-auto select-none">
                    <svg
                      ref={clockSvgRef}
                      viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setIsDraggingDial(true);
                        applyDialPointer(e.clientX, e.clientY, false);
                      }}
                      onTouchStart={(e) => {
                        if (e.touches[0]) {
                          setIsDraggingDial(true);
                          applyDialPointer(e.touches[0].clientX, e.touches[0].clientY, false);
                        }
                      }}
                      className="w-full h-full cursor-pointer touch-none"
                    >
                      <circle
                        cx={DIAL_CENTER}
                        cy={DIAL_CENTER}
                        r={DIAL_CENTER - 2}
                        className="fill-[var(--color-canvas)] stroke-[var(--color-hairline)]"
                        strokeWidth="1"
                      />
                      <line
                        x1={DIAL_CENTER}
                        y1={DIAL_CENTER}
                        x2={needleTip.x}
                        y2={needleTip.y}
                        className="stroke-sky-600 dark:stroke-sky-400"
                        strokeWidth="2"
                        strokeLinecap="round"
                        style={{ transition: isDraggingDial ? "none" : "all 0.16s ease-out" }}
                      />
                      <circle cx={DIAL_CENTER} cy={DIAL_CENTER} r="5" className="fill-sky-600 dark:fill-sky-400" />
                      <circle
                        cx={needleTip.x}
                        cy={needleTip.y}
                        r="19"
                        className="fill-sky-600 dark:fill-sky-500"
                        style={{ transition: isDraggingDial ? "none" : "all 0.16s ease-out" }}
                      />
                      <text
                        x={needleTip.x}
                        y={needleTip.y}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#ffffff"
                        fontSize="13.5"
                        fontWeight="700"
                        className="font-mono pointer-events-none"
                      >
                        {dialMode === "hour"
                          ? DIAL_HOURS_DISPLAY[currentDialIndex] || dialValues.hour
                          : dialValues.minute}
                      </text>

                      {(dialMode === "hour" ? DIAL_HOURS_DISPLAY : DIAL_MINUTES).map((val, idx) => {
                        if (currentDialIndex === idx) return null;
                        const angleRad = ((idx * 30 - 90) * Math.PI) / 180;
                        const x = DIAL_CENTER + DIAL_RADIUS * Math.cos(angleRad);
                        const y = DIAL_CENTER + DIAL_RADIUS * Math.sin(angleRad);
                        return (
                          <text
                            key={val}
                            x={x}
                            y={y}
                            textAnchor="middle"
                            dominantBaseline="central"
                            className="fill-[var(--color-ink)] font-mono font-medium text-[13px] pointer-events-none select-none"
                          >
                            {val}
                          </text>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Popover Actions */}
                  <div className="pt-2 border-t border-[var(--color-hairline)] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleSetNowIST}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 transition-colors cursor-pointer min-h-[36px]"
                    >
                      Set Now
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          haptics.tap();
                          setIsClockOpen(false);
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:bg-[var(--color-canvas)] transition-colors cursor-pointer min-h-[36px]"
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          haptics.tap();
                          setIsClockOpen(false);
                        }}
                        className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white transition-colors cursor-pointer min-h-[36px]"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Inline Validation Error Message */}
      {validation.errorMessage && (
        <div className="text-[10px] sm:text-[11px] text-rose-500 dark:text-rose-400 font-medium flex items-center gap-1 mt-1 animate-in fade-in duration-150">
          <AnimatedAlertTriangle size={12} className="shrink-0 text-rose-500" />
          <span>{validation.errorMessage}</span>
        </div>
      )}

      {helperText && !validation.errorMessage && (
        <span className="text-[10px] text-[var(--color-mute)] mt-1 block">
          {helperText}
        </span>
      )}
    </div>
  );
}

export const TimeInput = CustomTimePicker;

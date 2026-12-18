"use client";

import React, { useState, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { Calendar, ChevronDown, Check } from "lucide-react";
import type { DashboardTimeframe } from "@reachinternational/types";
import { DASHBOARD_TIMEFRAMES, DASHBOARD_TIMEFRAME_META } from "@reachinternational/utils";
import { useDynamicDropdownPosition } from "@/lib/hooks/useDynamicDropdownPosition";

export const DASHBOARD_TIMEFRAME_OPTIONS = DASHBOARD_TIMEFRAMES.map(
  (tf) => DASHBOARD_TIMEFRAME_META[tf]
);

export interface TimeframeDropdownProps {
  value: DashboardTimeframe;
  onChange: (value: DashboardTimeframe) => void;
  ariaLabel?: string;
  className?: string;
}

export function TimeframeDropdown({
  value,
  onChange,
  ariaLabel = "Select timeframe",
  className = "",
}: TimeframeDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(() =>
    Math.max(0, DASHBOARD_TIMEFRAME_OPTIONS.findIndex((o) => o.value === value))
  );
  const shouldReduceMotion = useReducedMotion();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const { mounted, position, isPositioned, portalTarget, updatePosition } =
    useDynamicDropdownPosition({
      isOpen,
      triggerRef,
      popoverRef,
      onClose: () => setIsOpen(false),
      minWidth: 168,
      maxHeightCap: 260,
      matchTriggerWidth: false,
      align: "right",
    });

  const selected =
    DASHBOARD_TIMEFRAME_OPTIONS.find((opt) => opt.value === value) ??
    DASHBOARD_TIMEFRAME_OPTIONS[2];

  const syncHighlightedToValue = () => {
    const idx = DASHBOARD_TIMEFRAME_OPTIONS.findIndex((o) => o.value === value);
    if (idx >= 0) setHighlightedIndex(idx);
  };

  const handleToggle = () => {
    const next = !isOpen;
    if (next) {
      syncHighlightedToValue();
      updatePosition();
    }
    setIsOpen(next);
  };

  const handleSelect = (tf: DashboardTimeframe) => {
    onChange(tf);
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        syncHighlightedToValue();
        updatePosition();
        setIsOpen(true);
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      setIsOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % DASHBOARD_TIMEFRAME_OPTIONS.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev - 1 < 0 ? DASHBOARD_TIMEFRAME_OPTIONS.length - 1 : prev - 1
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const opt = DASHBOARD_TIMEFRAME_OPTIONS[highlightedIndex];
      if (opt) handleSelect(opt.value);
    }
  };

  return (
    <div className={`relative inline-flex shrink-0 ${className}`} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`${ariaLabel}: ${selected.label}`}
        data-testid="timeframe-dropdown-trigger"
        className={`inline-flex items-center justify-between gap-1.5 min-h-[44px] sm:min-h-[32px] h-11 sm:h-8 px-2.5 rounded-[var(--radius-sm)] border text-xs sm:text-[11px] font-mono font-semibold select-none touch-manipulation transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-link)] ${
          isOpen
            ? "border-[var(--color-primary)] bg-[var(--color-primary)]/10 text-[var(--color-primary)] ring-2 ring-[var(--color-primary)]/15"
            : "border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] hover:border-[var(--color-ink)]/30 hover:bg-[var(--color-hairline-soft)]"
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-[var(--color-mute)] shrink-0" />
          <span className="tabular-nums">{selected.shortLabel}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 sm:w-3 sm:h-3 text-[var(--color-mute)] shrink-0 transition-transform duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] ${
            isOpen ? "rotate-180 text-[var(--color-primary)]" : ""
          }`}
        />
      </button>

      {mounted &&
        portalTarget &&
        createPortal(
          <AnimatePresence>
            {isOpen && isPositioned && (
              <motion.div
                ref={popoverRef}
                key="dashboard-timeframe-popover"
                data-portal-dropdown="true"
                initial={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: position.placement === "top" ? 6 : -6, scale: 0.96 }
                }
                animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        y: position.placement === "top" ? 6 : -6,
                        scale: 0.96,
                        transition: { duration: 0.15, ease: [0.4, 0, 1, 1] },
                      }
                }
                transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
                style={{
                  position: "fixed",
                  top: position.top !== undefined ? `${position.top}px` : "auto",
                  bottom: position.bottom !== undefined ? `${position.bottom}px` : "auto",
                  left: `${position.left}px`,
                  width: `${position.width}px`,
                  maxHeight: `${position.maxHeight}px`,
                  zIndex: 99999,
                  pointerEvents: "auto",
                  transformOrigin: position.placement === "top" ? "bottom right" : "top right",
                }}
                role="listbox"
                aria-label={ariaLabel}
                className="rounded-[var(--radius-md)] border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] shadow-[var(--shadow-floating)] p-1 overflow-hidden"
              >
                <div className="px-2 py-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-[var(--color-mute)] border-b border-[var(--color-hairline)] mb-1">
                  Timeframe
                </div>
                <div className="flex flex-col gap-0.5">
                  {DASHBOARD_TIMEFRAME_OPTIONS.map((opt, idx) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = idx === highlightedIndex;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-testid={`timeframe-option-${opt.value}`}
                        onClick={() => handleSelect(opt.value)}
                        onMouseEnter={() => setHighlightedIndex(idx)}
                        className={`w-full min-h-[38px] sm:min-h-[32px] flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs text-left transition-colors cursor-pointer touch-manipulation ${
                          isSelected
                            ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)] font-semibold"
                            : isHighlighted
                            ? "bg-[var(--color-hairline-soft)] text-[var(--color-ink)]"
                            : "text-[var(--color-ink)] hover:bg-[var(--color-hairline-soft)]"
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold w-10 shrink-0">
                            {opt.label}
                          </span>
                          <span className="text-[11px] text-[var(--color-mute)] truncate">
                            {opt.description}
                          </span>
                        </span>
                        {isSelected ? (
                          <Check className="w-3.5 h-3.5 text-[var(--color-primary)] shrink-0" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          portalTarget
        )}
    </div>
  );
}

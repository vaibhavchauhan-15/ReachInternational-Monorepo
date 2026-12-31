"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check } from "lucide-react";
import {
  formatShiftSlotName,
  type LogsheetShiftCodeOption,
} from "@reachinternational/utils";
import { useDynamicDropdownPosition } from "@/lib/hooks/useDynamicDropdownPosition";
import { haptics } from "@/lib/haptics";
import { cn } from "@/lib/utils";

export interface LogsheetShiftComboboxProps {
  anchorEl: HTMLElement | null;
  isOpen: boolean;
  selectedShiftCode: string | null;
  shiftOptions: LogsheetShiftCodeOption[];
  onSelect: (shiftCode: string) => void;
  onClose: () => void;
}

export function LogsheetShiftCombobox({
  anchorEl,
  isOpen,
  selectedShiftCode,
  shiftOptions,
  onSelect,
  onClose,
}: LogsheetShiftComboboxProps) {
  const shouldReduceMotion = Boolean(useReducedMotion());
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const { mounted, position, isPositioned, portalTarget, updatePosition } =
    useDynamicDropdownPosition({
      isOpen: isOpen && Boolean(anchorEl),
      triggerRef: anchorRef,
      popoverRef,
      onClose,
      minWidth: 168,
      maxHeightCap: 280,
      matchTriggerWidth: false,
      align: "left",
    });

  useLayoutEffect(() => {
    anchorRef.current = anchorEl;
    if (isOpen && anchorEl) {
      updatePosition();
      const idx = shiftOptions.findIndex(
        (sc) => sc.code.toUpperCase() === (selectedShiftCode ?? "").toUpperCase()
      );
      setHighlightedIdx(idx >= 0 ? idx : 0);
    }
  }, [isOpen, anchorEl, updatePosition, shiftOptions, selectedShiftCode]);

  useEffect(() => {
    if (!isOpen || !anchorEl) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        anchorEl.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightedIdx((prev) =>
          shiftOptions.length > 0 ? (prev + 1) % shiftOptions.length : 0
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightedIdx((prev) =>
          shiftOptions.length > 0
            ? (prev - 1 + shiftOptions.length) % shiftOptions.length
            : 0
        );
      } else if (e.key === "Enter") {
        const picked = shiftOptions[highlightedIdx];
        if (picked) {
          e.preventDefault();
          haptics.select();
          onSelect(picked.code);
          onClose();
          anchorEl.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, anchorEl, shiftOptions, highlightedIdx, onSelect, onClose]);

  if (!mounted || !portalTarget) {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {isOpen && anchorEl && isPositioned && (
        <motion.div
          ref={popoverRef}
          key="logsheet-shift-combobox"
          data-portal-select="true"
          role="listbox"
          aria-label="Select Shift"
          initial={
            shouldReduceMotion
              ? { opacity: 0 }
              : {
                  opacity: 0,
                  scale: 0.96,
                  y: position.placement === "top" ? 6 : -6,
                }
          }
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={
            shouldReduceMotion
              ? { opacity: 0 }
              : {
                  opacity: 0,
                  scale: 0.96,
                  y: position.placement === "top" ? 4 : -4,
                  transition: { duration: 0.14, ease: [0.4, 0, 1, 1] },
                }
          }
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          style={{
            position: "fixed",
            top: position.top !== undefined ? `${position.top}px` : "auto",
            bottom:
              position.bottom !== undefined ? `${position.bottom}px` : "auto",
            left: `${position.left}px`,
            minWidth: "172px",
            maxWidth: `${Math.max(position.width, 240)}px`,
            maxHeight: `${position.maxHeight}px`,
            zIndex: 85,
            transformOrigin:
              position.placement === "top" ? "bottom left" : "top left",
          }}
          className={cn(
            "flex flex-col rounded-xl border border-border bg-card text-foreground shadow-xl",
            "overflow-hidden ring-1 ring-black/5 dark:ring-white/10"
          )}
        >
          <div className="max-h-60 overflow-y-auto p-1 space-y-0.5">
            {shiftOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                No shifts configured
              </div>
            ) : (
              shiftOptions.map((sc, idx) => {
                const isSelected =
                  sc.code.toUpperCase() ===
                  (selectedShiftCode ?? "").toUpperCase();
                const isHighlighted = idx === highlightedIdx;
                return (
                  <button
                    key={sc.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIdx(idx)}
                    onClick={() => {
                      haptics.select();
                      onSelect(sc.code);
                      onClose();
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 lg:py-1.5 text-left text-xs transition-colors cursor-pointer min-h-[40px] lg:min-h-[34px]",
                      isSelected
                        ? "bg-sky-500/12 text-sky-800 dark:text-sky-300 font-semibold"
                        : isHighlighted
                          ? "bg-muted/70 text-foreground"
                          : "text-foreground hover:bg-muted/60"
                    )}
                  >
                    <span className="flex flex-col min-w-0">
                      <span className="truncate">{formatShiftSlotName(sc)}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {sc.start_time} – {sc.end_time}
                      </span>
                    </span>
                    {isSelected && <Check size={13} className="shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    portalTarget
  );
}

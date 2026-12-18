"use client";

import { haptics } from "@/lib/haptics";

import React from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { AnimatedX, AnimatedRotateCcw } from "./animated-icons";

export interface FilterChipItem {
  id: string;
  label: string;
  valueLabel: string;
  onRemove: () => void;
}

export interface FilterChipsProps {
  chips: FilterChipItem[];
  onClearAll?: () => void;
  className?: string;
}

export function FilterChips({ chips, onClearAll, className = "" }: FilterChipsProps) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {chips.length > 0 && (
        <motion.div
          key="filter-chips-bar"
          initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
          className={`flex flex-wrap items-center gap-1.5 pt-1 ${className}`}
        >
          <span className="text-[11px] font-semibold text-[var(--color-mute)] mr-0.5">
            Active Filters:
          </span>

          <AnimatePresence mode="popLayout" initial={false}>
            {chips.map((chip) => (
              <motion.span
                key={chip.id}
                layout={!shouldReduceMotion}
                initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: -2 }}
                animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                exit={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        scale: 0.88,
                        transition: { duration: 0.14, ease: [0.4, 0, 1, 1] },
                      }
                }
                transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-sky-500/10 dark:bg-sky-500/15 border border-sky-500/20 text-sky-700 dark:text-sky-300 text-[11px] font-medium"
              >
                <span className="text-sky-900 dark:text-sky-200 font-semibold">{chip.label}:</span>
                <span className="truncate max-w-[140px]">{chip.valueLabel}</span>
                <button
                  type="button"
                  onClick={() => {
                    haptics.tap();
                    chip.onRemove();
                  }}
                  className="hover:bg-sky-500/20 rounded p-0.5 transition-colors cursor-pointer"
                  aria-label={`Remove ${chip.label} filter`}
                >
                  <AnimatedX size={11} />
                </button>
              </motion.span>
            ))}
          </AnimatePresence>

          {onClearAll && chips.length > 1 && (
            <button
              type="button"
              onClick={() => {
                haptics.tap();
                onClearAll();
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold text-[var(--color-mute)] hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer ml-1"
            >
              <AnimatedRotateCcw size={11} />
              <span>Clear All</span>
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

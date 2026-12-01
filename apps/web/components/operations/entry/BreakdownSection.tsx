"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CustomTimePicker } from "@/components/ui";

interface BreakdownSectionProps {
  isBreakdown: boolean;
  onToggleBreakdown: (val: boolean) => void;
  breakdownStartTime: string;
  breakdownEndTime: string;
  onBreakdownStartTimeChange: (val: string) => void;
  onBreakdownEndTimeChange: (val: string) => void;
  breakdownDurationText?: string;
  breakdownReason: string;
  onBreakdownReasonChange: (val: string) => void;
}

export function BreakdownSection({
  isBreakdown,
  onToggleBreakdown,
  breakdownStartTime,
  breakdownEndTime,
  onBreakdownStartTimeChange,
  onBreakdownEndTimeChange,
  breakdownDurationText,
  breakdownReason,
  onBreakdownReasonChange,
}: BreakdownSectionProps) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <div
      className={`p-3.5 sm:p-4 rounded-xl border transition-colors duration-200 ${
        isBreakdown
          ? "border-rose-500/30 bg-rose-500/5"
          : "border-[var(--color-hairline)] bg-[var(--color-canvas)]/40"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <AlertTriangle
            size={14}
            className={`h-3.5 w-3.5 shrink-0 transition-colors ${
              isBreakdown
                ? "text-rose-600 dark:text-rose-400"
                : "text-[var(--color-mute)]"
            }`}
          />
          <h4 className="text-xs sm:text-sm font-bold text-[var(--color-ink)] leading-none">
            Machine Breakdown
          </h4>
        </div>

        <button
          type="button"
          onClick={() => onToggleBreakdown(!isBreakdown)}
          className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer active:scale-[0.98] ${
            isBreakdown
              ? "bg-rose-600 text-white shadow-xs hover:bg-rose-700"
              : "bg-[var(--color-canvas-elevated)] text-[var(--color-mute)] hover:text-[var(--color-ink)] border border-[var(--color-hairline)] hover:border-neutral-300 dark:hover:border-neutral-700"
          }`}
        >
          {isBreakdown ? "Remove" : "+ Add"}
        </button>
      </div>

      <AnimatePresence initial={false}>
        {isBreakdown && (
          <motion.div
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, height: "auto" }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="mt-3 pt-3 border-t border-rose-500/20 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <CustomTimePicker
                    label={
                      <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                        Breakdown Start
                      </span>
                    }
                    iconColor="text-rose-500 dark:text-rose-400"
                    value={breakdownStartTime}
                    onChange={onBreakdownStartTimeChange}
                    required={isBreakdown}
                  />
                </div>

                <div>
                  <CustomTimePicker
                    label={
                      <span className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                        Breakdown End
                      </span>
                    }
                    iconColor="text-rose-500 dark:text-rose-400"
                    value={breakdownEndTime}
                    onChange={onBreakdownEndTimeChange}
                    required={isBreakdown}
                  />
                </div>
              </div>

              {breakdownDurationText && (
                <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs font-medium text-rose-600 dark:text-rose-400 flex items-center justify-between gap-2 leading-tight">
                  <span className="shrink-0 font-medium">Duration:</span>
                  <span className="font-mono font-semibold truncate text-right">{breakdownDurationText}</span>
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-[var(--color-ink)] mb-1.5 block">
                  Remarks <span className="font-normal text-[var(--color-mute)]">(Optional)</span>
                </label>
                <textarea
                  rows={2}
                  value={breakdownReason}
                  onChange={(e) => onBreakdownReasonChange(e.target.value)}
                  placeholder="Optional remark (leave empty if none)..."
                  className="w-full px-3 py-2 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] text-xs sm:text-[13px] text-[var(--color-ink)] placeholder:text-xs sm:placeholder:text-[13px] placeholder:text-[var(--color-mute)] focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 resize-none transition-all"
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

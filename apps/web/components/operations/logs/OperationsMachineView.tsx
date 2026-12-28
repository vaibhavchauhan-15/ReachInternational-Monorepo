"use client";

import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Badge } from "@/components/ui";
import { ChevronDown, History, Clock, AlertTriangle } from "lucide-react";

export interface OperationsMachineViewProps {
  machine: any;
  isExpanded: boolean;
  onToggleExpand: () => void;
  totalFilteredRunHours: number;
  totalFilteredBreakdowns: number;
  onOpenHistoryModal?: () => void;
}

export const OperationsMachineView = React.memo(function OperationsMachineView({
  machine: activeMachineObj,
  isExpanded,
  onToggleExpand,
  totalFilteredRunHours,
  totalFilteredBreakdowns,
  onOpenHistoryModal,
}: OperationsMachineViewProps) {
  if (!activeMachineObj) return null;

  const model = activeMachineObj.model?.trim() || "";
  const serialNo = activeMachineObj.serial_number?.trim() || "";

  return (
    <div
      onClick={() => {
        if (!isExpanded) {
          onToggleExpand();
        }
      }}
      className={`p-3.5 sm:p-4 rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-sm transition-all duration-200 ${
        !isExpanded ? "cursor-pointer" : ""
      }`}
    >
      <div
        onClick={(e) => {
          e.stopPropagation();
          onToggleExpand();
        }}
        className="flex items-center justify-between gap-2 cursor-pointer select-none"
      >
        <div className="flex items-center gap-2 flex-wrap min-w-0 flex-1">
          <h3 className="text-sm sm:text-base font-extrabold text-[var(--color-ink)] min-w-0 break-words">
            {model && serialNo ? (
              <>
                <span>{model}</span>
                <span className="font-mono text-xs sm:text-sm font-semibold text-[var(--color-mute)] ml-1.5">
                  ({serialNo})
                </span>
              </>
            ) : (
              model || serialNo || "Machine"
            )}
          </h3>
          <Badge
            variant={
              activeMachineObj.status === "active"
                ? "success"
                : activeMachineObj.status === "on_rent"
                ? "info"
                : activeMachineObj.status === "under_maintenance"
                ? "warning"
                : "neutral"
            }
            className="font-bold text-[10px] shrink-0"
          >
            {activeMachineObj.status
              ? activeMachineObj.status.replace("_", " ").toUpperCase()
              : "ACTIVE"}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 text-xs shrink-0">
          {onOpenHistoryModal && (
            <button
              type="button"
              data-hover-parent
              onClick={(e) => {
                e.stopPropagation();
                onOpenHistoryModal();
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] hover:bg-[var(--color-hairline-soft-surface)] text-[var(--color-ink)] font-bold text-xs transition-colors shadow-2xs cursor-pointer"
              title="View machine running history and meter timeline on-demand"
            >
              <History size={14} className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>History</span>
            </button>
          )}
          <div className="p-1 rounded-lg hover:bg-[var(--color-canvas)] text-[var(--color-mute)] transition-colors inline-flex items-center justify-center">
            <ChevronDown
              size={16}
              className={`w-4 h-4 transition-transform duration-300 ${
                isExpanded ? "rotate-180" : ""
              }`}
            />
          </div>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            key="machine-summary-details"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pt-3 mt-3 border-t border-[var(--color-hairline)]">
              <div className="grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-5 gap-2 sm:gap-2.5 text-xs">
                <div className="min-w-0 sm:col-span-2 lg:col-span-1 p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)] flex flex-col justify-between gap-1">
                  <span className="text-[10px] sm:text-xs font-bold tracking-wider text-[var(--color-mute)] uppercase">
                    Manufacturer
                  </span>
                  <span className="font-bold text-xs sm:text-sm text-[var(--color-ink)] break-words">
                    {activeMachineObj.manufacturer || "—"}
                  </span>
                </div>
                <div className="min-w-0 sm:col-span-2 lg:col-span-1 p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)] flex flex-col justify-between gap-1">
                  <span className="text-[10px] sm:text-xs font-bold tracking-wider text-[var(--color-mute)] uppercase">
                    Model
                  </span>
                  <span className="font-bold text-xs sm:text-sm text-[var(--color-ink)] break-words">
                    {activeMachineObj.model || "—"}
                  </span>
                </div>
                <div className="min-w-0 col-span-2 sm:col-span-2 lg:col-span-1 p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)] flex flex-col justify-between gap-1">
                  <span className="text-[10px] sm:text-xs font-bold tracking-wider text-[var(--color-mute)] uppercase">
                    Serial No
                  </span>
                  <span className="font-bold font-mono text-xs sm:text-sm text-[var(--color-ink)] break-words">
                    {activeMachineObj.serial_number || "—"}
                  </span>
                </div>
                <div className="min-w-0 sm:col-span-3 lg:col-span-1 p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)] flex flex-col justify-between gap-1">
                  <div className="flex items-center gap-1.5 text-[var(--color-mute)]">
                    <Clock size={13} className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                    <span className="text-[10px] sm:text-xs font-bold tracking-wider uppercase">
                      Total Running Hours
                    </span>
                  </div>
                  <span className="font-extrabold font-mono text-sm sm:text-base text-sky-700 dark:text-sky-400 tabular-nums">
                    {Math.round(totalFilteredRunHours * 10) / 10}{" "}
                    <span className="text-[11px] font-semibold text-[var(--color-mute)]">
                      hrs
                    </span>
                  </span>
                </div>
                <div className="min-w-0 sm:col-span-3 lg:col-span-1 p-2.5 sm:p-3 rounded-xl bg-[var(--color-hairline-soft-surface)] flex flex-col justify-between gap-1">
                  <div className="flex items-center gap-1.5 text-[var(--color-mute)]">
                    <AlertTriangle size={13} className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <span className="text-[10px] sm:text-xs font-bold tracking-wider uppercase">
                      Breakdown Events
                    </span>
                  </div>
                  <span className="font-extrabold font-mono text-sm sm:text-base text-rose-600 dark:text-rose-400 tabular-nums">
                    {totalFilteredBreakdowns}{" "}
                    <span className="text-[11px] font-semibold text-[var(--color-mute)]">
                      {totalFilteredBreakdowns === 1 ? "Event" : "Events"}
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

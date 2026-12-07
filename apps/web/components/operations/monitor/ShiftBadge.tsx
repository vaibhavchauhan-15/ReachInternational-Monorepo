"use client";

import React from "react";
import { formatShiftLabel, normalizeShiftCode } from "@/lib/operations/monitor-format";

export interface ShiftBadgeProps {
  code?: string | null;
  shiftType?: string | null;
  className?: string;
  /** Render the inline text form instead of the pill (table shift column). */
  variant?: "pill" | "plain";
}

/** Canonical shift label: honors explicit `SHIFT` prefixes and variable shifts. */
export const ShiftBadge = React.memo(function ShiftBadge({
  code,
  shiftType,
  className = "",
  variant = "pill",
}: ShiftBadgeProps) {
  const isVariable = shiftType === "variable" || !normalizeShiftCode(code);
  const normalized = normalizeShiftCode(code);
  const label = isVariable ? (shiftType === "variable" ? "Variable" : "—") : formatShiftLabel(code);
  const isRawShift = normalized && /^SHIFT\b/i.test((code ?? "").trim());

  if (variant === "plain") {
    return <span className={className}>{isVariable ? label : isRawShift ? label : `Shift ${normalized}`}</span>;
  }

  return (
    <span className={className}>
      {isVariable ? label : isRawShift ? label : `Shift ${normalized}`}
    </span>
  );
});

"use client";

import React, { useCallback } from "react";
import { UserPlus, Wrench, Edit2, Phone } from "lucide-react";
import { Button, WhatsAppIcon, useToast } from "@/components/ui";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import type { User } from "@/lib/types/database";
import { buildCallUrl, buildWhatsAppUrl } from "@reachinternational/utils";
import { getMonitorRowFlags, getOperatorPhone, buildMonitorReminderContext } from "@/lib/operations/monitor-format";

export interface MonitorRowMenuProps {
  row: TodayShiftMonitorRow;
  canEnterLog: boolean;
  isAdmin?: boolean;
  selectedDate?: string;
  operators?: User[];
  /** `table` renders the compact desktop cluster; `card` the ≥44px touch cluster. */
  layout?: "table" | "card";
  onInitiateAssign: (row: TodayShiftMonitorRow) => void;
  onEnterLog: (row: TodayShiftMonitorRow) => void;
}

/**
 * Shared row action cluster (call / WhatsApp / assign / enter log).
 * Presentation only: every mutation is delegated to the parent through props.
 */
export const MonitorRowMenu = React.memo(function MonitorRowMenu({
  row,
  canEnterLog,
  isAdmin = false,
  selectedDate,
  operators = [],
  layout = "table",
  onInitiateAssign,
  onEnterLog,
}: MonitorRowMenuProps) {
  const { toast } = useToast();
  const { isUnassigned, isEntered, isBreakdown, isMaintenance } = getMonitorRowFlags(row);
  const operatorPhone = getOperatorPhone(row, operators);
  const dense = layout === "table";
  const iconButton = dense ? "h-7 w-7" : "h-11 min-h-[44px] w-11 min-w-[44px]";
  const actionButton = dense ? "h-7 px-2.5 text-[10px]" : "h-11 min-h-[44px] text-xs sm:text-sm";

  const handleCall = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!operatorPhone) {
        toast(
          "warning",
          "No Phone Number",
          `No contact number is registered for ${row.operator_name || "this operator"}.`
        );
        return;
      }
      const callUrl = buildCallUrl(operatorPhone);
      if (callUrl) window.location.href = callUrl;
    },
    [operatorPhone, row.operator_name, toast]
  );

  const handleWhatsApp = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!operatorPhone) {
        toast(
          "warning",
          "No Phone Number",
          `No contact number is registered for ${row.operator_name || "this operator"}.`
        );
        return;
      }
      const waUrl = buildWhatsAppUrl(
        buildMonitorReminderContext(row, selectedDate, operators)
      );
      if (waUrl) window.open(waUrl, "_blank", "noopener,noreferrer");
    },
    [operatorPhone, operators, row, selectedDate, toast]
  );

  const contactClasses = operatorPhone
    ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 active:scale-95"
    : "border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-muted-foreground/30 cursor-not-allowed opacity-40";

  if (isUnassigned) {
    return (
      <Button
        variant={isBreakdown ? "outline" : "primary"}
        onClick={(e) => {
          e.stopPropagation();
          onInitiateAssign(row);
        }}
        className={`${dense ? "h-7 px-2.5 text-[10px] mx-auto" : "w-full mt-1 text-xs sm:text-sm"} font-semibold flex items-center justify-center gap-1.5 cursor-pointer min-h-[44px] lg:min-h-0 ${
          isBreakdown
            ? "border-rose-500/30 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
            : isMaintenance
              ? "bg-amber-600 hover:bg-amber-500 text-white"
              : "bg-sky-600 hover:bg-sky-500 text-white"
        }`}
      >
        {isBreakdown || isMaintenance ? <Wrench size={dense ? 11 : 15} /> : <UserPlus size={dense ? 11 : 15} />}
        <span>
          {isBreakdown
            ? `Activate & Assign ${row.machine_model || row.machine_code}`
            : isMaintenance
              ? `Activate & Assign ${row.machine_model || row.machine_code}`
              : dense
                ? "Assign"
                : `Assign Operator to ${row.machine_model || row.machine_code}`}
        </span>
      </Button>
    );
  }

  return (
    <div className={`flex items-center ${dense ? "justify-center gap-1.5 whitespace-nowrap" : "gap-2 mt-2 w-full"}`}>
      <button
        type="button"
        onClick={handleCall}
        disabled={!operatorPhone}
        className={`${iconButton} rounded-md flex items-center justify-center transition-all cursor-pointer ${contactClasses}`}
        title={operatorPhone ? `Call ${row.operator_name || "Operator"}: ${operatorPhone}` : "No phone number available"}
        aria-label={`Call ${row.operator_name || "Operator"}`}
      >
        <Phone size={dense ? 12 : 15} className="shrink-0" />
        {!dense && <span className="hidden xs:inline sm:inline">Call</span>}
      </button>

      <button
        type="button"
        onClick={handleWhatsApp}
        disabled={!operatorPhone}
        className={`${iconButton} rounded-md flex items-center justify-center transition-all cursor-pointer ${contactClasses}`}
        title={operatorPhone ? `WhatsApp ${row.operator_name || "Operator"}` : "No phone number available"}
        aria-label={`Send WhatsApp reminder to ${row.operator_name || "Operator"}`}
      >
        <WhatsAppIcon size={dense ? 12 : 15} color="currentColor" />
        {!dense && <span className="hidden xs:inline sm:inline">WhatsApp</span>}
      </button>

      {canEnterLog ? (
        <Button
          variant={isEntered ? "outline" : "primary"}
          onClick={(e) => {
            e.stopPropagation();
            onEnterLog(row);
          }}
          className={`${actionButton} ${dense ? "" : "flex-1"} font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
            isEntered
              ? "border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10"
              : "bg-sky-600 hover:bg-sky-500 text-white"
          }`}
        >
          <Edit2 size={dense ? 11 : 14} className="shrink-0" />
          <span>{isEntered ? (isAdmin ? "Edit Shift" : "Add Shift") : "Enter Shift"}</span>
        </Button>
      ) : row.status === "pending" ? (
        <span className="text-muted-foreground/60 text-[10px] font-medium px-1">Pending</span>
      ) : (
        <span className="text-emerald-600 text-[10px] font-semibold px-1">✓</span>
      )}
    </div>
  );
});

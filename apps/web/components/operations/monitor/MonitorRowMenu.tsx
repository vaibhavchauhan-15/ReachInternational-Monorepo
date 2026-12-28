"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import { Edit2, Phone, UserPlus, Wrench } from "lucide-react";
import {
  ActionDrawer,
  ActionDrawerTrigger,
  Button,
  WhatsAppIcon,
  useToast,
} from "@/components/ui";
import type { TodayShiftMonitorRow } from "@reachinternational/types";
import type { User } from "@/lib/types/database";
import {
  buildCallUrl,
  buildShiftActionDrawerConfig,
  buildWhatsAppUrl,
} from "@reachinternational/utils";
import {
  buildMonitorReminderContext,
  getMonitorRowFlags,
  getOperatorPhone,
} from "@/lib/operations/monitor-format";

export interface MonitorRowMenuProps {
  row: TodayShiftMonitorRow;
  canEnterLog: boolean;
  isAdmin?: boolean;
  selectedDate?: string;
  operators?: User[];
  /**
   * - `table`: compact inline desktop cluster (Call / WhatsApp / Enter|Edit Shift).
   * - `card`: legacy alias (returns null; card actions live in `card-menu`).
   * - `card-menu`: canonical 3-dot `<ActionDrawerTrigger />` beside the status chip,
   *   opening the universal `<ActionDrawer />` (Bottom Sheet on mobile, popover on tablet).
   */
  layout?: "table" | "card" | "card-menu";
  onInitiateAssign: (row: TodayShiftMonitorRow) => void;
  onEnterLog: (row: TodayShiftMonitorRow) => void;
}

/**
 * Shared row action cluster & universal 3-dot ActionDrawer integration.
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const { isUnassigned, isEntered, isBreakdown, isMaintenance } = getMonitorRowFlags(row);
  const operatorPhone = getOperatorPhone(row, operators);
  const dense = layout === "table";
  const isCardMenu = layout === "card-menu";
  const operatorLabel = row.operator_name || "Operator";
  const machineLabel = row.machine_model || row.machine_code || "Machine";

  const drawerConfig = useMemo(
    () =>
      buildShiftActionDrawerConfig(row, {
        canEnterLog,
        isAdmin,
        hasPhone: Boolean(operatorPhone),
      }),
    [row, canEnterLog, isAdmin, operatorPhone]
  );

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

  const handleDrawerAction = useCallback(
    (actionId: string, e: React.MouseEvent) => {
      if (actionId === "call") {
        handleCall(e);
      } else if (actionId === "whatsapp") {
        handleWhatsApp(e);
      } else if (actionId === "primary") {
        e.stopPropagation();
        if (isUnassigned) onInitiateAssign(row);
        else onEnterLog(row);
      }
    },
    [handleCall, handleWhatsApp, isUnassigned, onInitiateAssign, onEnterLog, row]
  );

  const handleCloseDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  if (isCardMenu) {
    return (
      <div
        onTouchStart={() => {
          void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
            m.prefetchAssignDrawer()
          );
        }}
        onMouseEnter={() => {
          void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
            m.prefetchAssignDrawer()
          );
        }}
      >
        <ActionDrawerTrigger
          triggerRef={triggerRef}
          ariaLabel={`More ${drawerConfig.ariaLabel.replace(/^Actions/, "actions")}`}
          expanded={drawerOpen}
          onClick={() => setDrawerOpen((prev) => !prev)}
        />
        <ActionDrawer
          open={drawerOpen}
          onClose={handleCloseDrawer}
          config={drawerConfig}
          onAction={handleDrawerAction}
          anchorRef={triggerRef}
        />
      </div>
    );
  }

  const iconButton = dense ? "h-7 w-7" : "h-11 min-h-[44px] w-11 min-w-[44px]";
  const actionButton = dense ? "h-7 px-2.5 text-[10px]" : "h-11 min-h-[44px] text-xs sm:text-sm";

  const contactClasses = operatorPhone
    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 active:scale-95"
    : "bg-[var(--color-hairline-soft-surface)] text-muted-foreground/40 cursor-not-allowed opacity-50";

  // On card layout, all card actions (assigned & unassigned) live in the header 3-dot drawer (`layout="card-menu"`).
  if (layout === "card") {
    return null;
  }

  if (isUnassigned) {
    return (
      <Button
        variant={isBreakdown ? "ghost" : "primary"}
        onMouseEnter={() => {
          void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
            m.prefetchAssignDrawer()
          );
        }}
        onFocus={() => {
          void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
            m.prefetchAssignDrawer()
          );
        }}
        onClick={(e) => {
          e.stopPropagation();
          onInitiateAssign(row);
        }}
        className={`h-7 px-2.5 text-[10px] mx-auto font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
          isBreakdown
            ? "bg-rose-500/12 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
            : isMaintenance
              ? "bg-amber-600 hover:bg-amber-500 text-white"
              : "bg-sky-600 hover:bg-sky-500 text-white"
        }`}
      >
        {isBreakdown || isMaintenance ? <Wrench size={11} /> : <UserPlus size={11} />}
        <span>
          {isBreakdown || isMaintenance
            ? `Activate & Assign ${machineLabel}`
            : "Assign"}
        </span>
      </Button>
    );
  }

  return (
    <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
      <button
        type="button"
        onClick={handleCall}
        disabled={!operatorPhone}
        className={`${iconButton} rounded-md flex items-center justify-center transition-all cursor-pointer ${contactClasses}`}
        title={operatorPhone ? `Call ${operatorLabel}: ${operatorPhone}` : "No phone number available"}
        aria-label={`Call ${operatorLabel}`}
      >
        <Phone size={12} className="shrink-0" />
      </button>

      <button
        type="button"
        onClick={handleWhatsApp}
        disabled={!operatorPhone}
        className={`${iconButton} rounded-md flex items-center justify-center transition-all cursor-pointer ${contactClasses}`}
        title={operatorPhone ? `WhatsApp ${operatorLabel}` : "No phone number available"}
        aria-label={`Send WhatsApp reminder to ${operatorLabel}`}
      >
        <WhatsAppIcon size={12} color="currentColor" />
      </button>

      {canEnterLog ? (
        <Button
          variant={isEntered ? "ghost" : "primary"}
          onClick={(e) => {
            e.stopPropagation();
            onEnterLog(row);
          }}
          className={`${actionButton} font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
            isEntered
              ? "bg-sky-500/12 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20"
              : "bg-sky-600 hover:bg-sky-500 text-white"
          }`}
        >
          <Edit2 size={11} className="shrink-0" />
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

"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import { Edit2, Phone, Plus, UserPlus, Wrench } from "lucide-react";
import {
  ActionDrawer,
  ActionDrawerTrigger,
  Button,
  WhatsAppIcon,
  captureMorphOrigin,
  useToast,
  type MorphOriginSource,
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
  canEditEntry?: boolean;
  selectedDate?: string;
  operators?: User[];
  /**
   * - `table`: compact inline desktop cluster (Call / WhatsApp / Enter|Edit Shift).
   * - `card`: legacy alias (returns null; card actions live in `card-menu`).
   * - `card-menu`: canonical 3-dot `<ActionDrawerTrigger />` beside the status chip,
   *   opening the universal `<ActionDrawer />` (Bottom Sheet on mobile, popover on tablet).
   */
  layout?: "table" | "card" | "card-menu";
  onInitiateAssign: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onEnterLog: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onAddShift?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onReviewFlag?: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
}

/**
 * Shared row action cluster & universal 3-dot ActionDrawer integration.
 * Presentation only: every mutation is delegated to the parent through props.
 */
export const MonitorRowMenu = React.memo(function MonitorRowMenu({
  row,
  canEnterLog,
  isAdmin = false,
  canEditEntry,
  selectedDate,
  operators = [],
  layout = "table",
  onInitiateAssign,
  onEnterLog,
  onAddShift,
  onReviewFlag,
}: MonitorRowMenuProps) {
  const { toast } = useToast();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerVisualRef = useRef<HTMLSpanElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerOrigin, setDrawerOrigin] = useState<MorphOriginSource | null>(null);

  const { isUnassigned, isEntered, isBreakdown, isMaintenance } = getMonitorRowFlags(row);
  const operatorPhone = getOperatorPhone(row, operators);
  const dense = layout === "table";
  const isCardMenu = layout === "card-menu";
  const operatorLabel = row.operator_name || "Operator";

  const canEdit = canEditEntry ?? isAdmin;
  const drawerConfig = useMemo(
    () =>
      buildShiftActionDrawerConfig(row, {
        canEnterLog,
        isAdmin,
        canEditEntry: canEdit,
        hasPhone: Boolean(operatorPhone),
      }),
    [row, canEnterLog, isAdmin, canEdit, operatorPhone]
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
      } else if (actionId === "fill_shift") {
        e.stopPropagation();
        const origin = captureMorphOrigin(e, {
          fallbackElement: triggerVisualRef.current ?? triggerRef.current,
        });
        onEnterLog(row, origin);
      } else if (actionId === "add_shift") {
        e.stopPropagation();
        const origin = captureMorphOrigin(e, {
          fallbackElement: triggerVisualRef.current ?? triggerRef.current,
        });
        if (onAddShift) {
          onAddShift(row, origin);
        } else {
          onEnterLog({ ...row, status: "pending", log_id: null, shift_code: null }, origin);
        }
      } else if (actionId === "review_log") {
        e.stopPropagation();
        const origin = captureMorphOrigin(e, {
          fallbackElement: triggerVisualRef.current ?? triggerRef.current,
        });
        onReviewFlag?.(row, origin);
      } else if (actionId === "primary") {
        e.stopPropagation();
        const origin = captureMorphOrigin(e, {
          fallbackElement: triggerVisualRef.current ?? triggerRef.current,
        });
        if (isUnassigned) onInitiateAssign(row, origin);
        else onEnterLog(row, origin);
      }
    },
    [handleCall, handleWhatsApp, isUnassigned, onAddShift, onEnterLog, onInitiateAssign, onReviewFlag, row]
  );

  const handleCloseDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  if (isCardMenu) {
    return (
      <div
        onTouchStart={() => {
          if (isUnassigned) {
            void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
              m.prefetchAssignDrawer()
            );
          } else if (canEnterLog) {
            void import("@/lib/operations/prefetch-shift-entry").then((m) =>
              m.prefetchShiftEntryModalAndContext()
            );
          }
        }}
        onMouseEnter={() => {
          if (isUnassigned) {
            void import("@/lib/operations/prefetch-assign-drawer").then((m) =>
              m.prefetchAssignDrawer()
            );
          } else if (canEnterLog) {
            void import("@/lib/operations/prefetch-shift-entry").then((m) =>
              m.prefetchShiftEntryModalAndContext()
            );
          }
        }}
      >
        <ActionDrawerTrigger
          triggerRef={triggerRef}
          visualRef={triggerVisualRef}
          ariaLabel={`More ${drawerConfig.ariaLabel.replace(/^Actions/, "actions")}`}
          expanded={drawerOpen}
          onClick={(e) => {
            const nextOrigin = captureMorphOrigin(triggerVisualRef.current ?? e, {
              fallbackElement: triggerVisualRef.current ?? triggerRef.current,
            });
            setDrawerOrigin(nextOrigin);
            setDrawerOpen((prev) => !prev);
          }}
        />
        <ActionDrawer
          open={drawerOpen}
          onClose={handleCloseDrawer}
          config={drawerConfig}
          onAction={handleDrawerAction}
          anchorRef={triggerRef}
          variant="dialog"
          origin={drawerOrigin}
          suppressExitMorphOnActionIds={["primary"]}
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
      <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
        <Button
          variant={isBreakdown ? "danger-sm" : "primary-sm"}
          size="sm"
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
            onInitiateAssign(row, captureMorphOrigin(e));
          }}
          data-assign-trigger="true"
          className={`h-8 px-3 text-[11px] font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
            isBreakdown
              ? "bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 text-white shadow-xs"
              : isMaintenance
                ? "bg-amber-600 hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500 text-white shadow-xs"
                : "bg-sky-600 hover:bg-sky-500 text-white shadow-xs"
          }`}
        >
          {isBreakdown || isMaintenance ? <Wrench size={12} /> : <UserPlus size={12} />}
          <span>{isBreakdown || isMaintenance ? "Activate & Assign" : "Assign"}</span>
        </Button>
        {canEnterLog && canEdit && !isBreakdown && !isMaintenance && (
          <Button
            variant="ghost"
            size="sm"
            onMouseEnter={() => {
              void import("@/lib/operations/prefetch-shift-entry").then((m) =>
                m.prefetchShiftEntryModalAndContext()
              );
            }}
            onClick={(e) => {
              e.stopPropagation();
              onEnterLog(row, captureMorphOrigin(e));
            }}
            className="h-8 px-2.5 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer bg-sky-500/12 text-sky-800 dark:text-sky-300 hover:bg-sky-500/20"
            title="Fill unassigned shift log (Manager+)"
          >
            <Edit2 size={11} className="shrink-0" />
            <span>Enter Shift</span>
          </Button>
        )}
      </div>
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
        <div className="inline-flex items-center gap-1">
          <Button
            variant={isEntered ? "ghost" : "primary"}
            onMouseEnter={() => {
              void import("@/lib/operations/prefetch-shift-entry").then((m) =>
                m.prefetchShiftEntryModalAndContext()
              );
            }}
            onFocus={() => {
              void import("@/lib/operations/prefetch-shift-entry").then((m) =>
                m.prefetchShiftEntryModalAndContext()
              );
            }}
            onClick={(e) => {
              e.stopPropagation();
              onEnterLog(row, captureMorphOrigin(e));
            }}
            className={`${actionButton} font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
              isEntered
                ? "bg-sky-500/12 text-sky-800 dark:text-sky-300 hover:bg-sky-500/20"
                : "bg-sky-600 hover:bg-sky-500 text-white"
            }`}
          >
            <Edit2 size={11} className="shrink-0" />
            <span>{isEntered ? (canEdit ? "Edit Shift" : "Add Shift") : "Enter Shift"}</span>
          </Button>
          {isEntered && canEdit && onAddShift && (
            <button
              type="button"
              onMouseEnter={() => {
                void import("@/lib/operations/prefetch-shift-entry").then((m) =>
                  m.prefetchShiftEntryModalAndContext()
                );
              }}
              onClick={(e) => {
                e.stopPropagation();
                onAddShift(row, captureMorphOrigin(e));
              }}
              className={`${iconButton} rounded-md border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] hover:border-sky-500/50 hover:text-sky-600 dark:hover:text-sky-400 flex items-center justify-center transition-colors cursor-pointer`}
              title={`Add another shift for ${row.machine_code} on this date`}
              aria-label={`Add another shift for ${row.machine_code}`}
              data-testid={`btn-add-shift-${row.machine_id}-${row.shift_code || "var"}`}
            >
              <Plus size={12} className="shrink-0" />
            </button>
          )}
        </div>
      ) : row.status === "pending" ? (
        <span className="text-muted-foreground/60 text-[10px] font-medium px-1">Pending</span>
      ) : (
        <span className="text-emerald-600 text-[10px] font-semibold px-1">✓</span>
      )}
    </div>
  );
});

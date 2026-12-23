"use client";

import React, { useState, useMemo, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { AnimatedCopy, AnimatedCheck } from "@/components/ui/animated-icons";
import { motion } from "framer-motion";
import {
  ActionDrawer,
  ActionDrawerTrigger,
  Badge,
  useToast,
} from "@/components/ui";
import { Highlight } from "@/components/ui/Highlight";
import { buildMachineActionDrawerConfig } from "@reachinternational/utils";
import type { Machine } from "@/lib/types/database";

export interface MachineCardData {
  id: string;
  machine_id?: string | null;
  machine_code?: string | null;
  model?: string | null;
  machine_name?: string | null;
  serial_number?: string | null;
  manufacturer?: string | null;
  year_of_mfg?: string | number | null;
  status?: string | null;
  health_status?: string | null;
  hour_meter?: number | null;
  supervisors?: Array<{ id?: string; full_name?: string; phone?: string | null }> | null;
  operators?: Array<{ id?: string; full_name?: string; phone?: string | null }> | null;
  current_supervisor?: { id?: string; full_name?: string; phone?: string | null } | null;
  current_operator?: { id?: string; full_name?: string; phone?: string | null } | null;
  assigned_operator_name?: string | null;
  assigned_operator_code?: string | null;
  client?: { company_name?: string | null; code?: string | null } | null;
  customer_name?: string | null;
  worksite_name?: string | null;
  [key: string]: any;
}

export interface MobileMachineCardProps {
  machine: Machine | MachineCardData;
  isAdmin?: boolean;
  isSupervisor?: boolean;
  isOperatorView?: boolean;
  canEditSpecs?: boolean;
  canUpdateStatus?: boolean;
  canAssignSupervisor?: boolean;
  canAssignOperator?: boolean;
  canAssignClient?: boolean;
  canViewAudit?: boolean;
  canDelete?: boolean;
  onLogEntry?: (machine: any) => void;
  searchTerm?: string;
  onEditMachine?: (machine: any) => void;
  onUpdateStatus?: (machine: any) => void;
  onAssignSupervisor?: (machine: any) => void;
  onAssignOperator?: (machine: any) => void;
  onEditPersonnel?: (machine: any) => void;
  onEditClient?: (machine: any) => void;
  onViewAudit?: (machine: any) => void;
  onViewLogs?: (machine: any) => void;
  onDelete?: (machine: any) => void;
  // Fallbacks
  onEdit?: (machine: any) => void;
  onViewAssignments?: (machine: any) => void;
  onViewHistory?: (machine: any) => void;
  onViewDetails?: (machine: any) => void;
  className?: string;
  showActions?: boolean;
}

export function MobileMachineCard({
  machine,
  isAdmin = false,
  isSupervisor = false,
  isOperatorView = false,
  canEditSpecs,
  canUpdateStatus,
  canAssignSupervisor,
  canAssignOperator,
  canAssignClient,
  canViewAudit,
  canDelete,
  onLogEntry,
  searchTerm = "",
  onEditMachine,
  onUpdateStatus,
  onAssignSupervisor,
  onAssignOperator,
  onEditPersonnel,
  onEditClient,
  onViewAudit,
  onViewLogs,
  onDelete,
  onEdit,
  onViewAssignments,
  onViewHistory,
  onViewDetails,
  className = "",
  showActions = true,
}: MobileMachineCardProps) {
  const router = useRouter();
  const { toast } = useToast();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const [copied, setCopied] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const m = machine as MachineCardData;

  const machineId = m.machine_id || m.machine_code || m.id || "—";
  const modelName = m.model || m.machine_name || "";
  const serialNumber = m.serial_number || "";
  const hourMeter = m.hour_meter != null ? m.hour_meter : 0;
  const clientName = m.client?.company_name || m.customer_name || "—";
  const healthStatus = m.health_status || (m.status === "active" ? "active" : undefined);
  const rentalStatus = m.status === "rented" ? "rented" : "available";
  const detailPath = `/machines/${machine.machine_id || machine.id}`;

  const supervisors = useMemo(() => {
    if (Array.isArray(m.supervisors) && m.supervisors.length > 0) {
      return m.supervisors.filter((s: any) => Boolean(s?.full_name));
    }
    if (m.current_supervisor?.full_name) {
      return [m.current_supervisor];
    }
    return [];
  }, [m.supervisors, m.current_supervisor]);

  const operators = useMemo(() => {
    if (Array.isArray(m.operators) && m.operators.length > 0) {
      return m.operators.filter((o: any) => Boolean(o?.full_name));
    }
    if (m.current_operator?.full_name) {
      return [m.current_operator];
    }
    if (m.assigned_operator_name) {
      return [{
        id: "assigned",
        full_name: m.assigned_operator_name,
        code: m.assigned_operator_code,
      }];
    }
    return [];
  }, [m.operators, m.current_operator, m.assigned_operator_name, m.assigned_operator_code]);

  const allowEditSpecs = canEditSpecs ?? Boolean(isAdmin);
  const allowUpdateStatus = Boolean(canUpdateStatus && onUpdateStatus);
  const allowAssignSupervisor = canAssignSupervisor ?? Boolean(isAdmin);
  const allowAssignOperator = canAssignOperator ?? Boolean(isAdmin || isSupervisor);
  const allowAssignClient = canAssignClient ?? Boolean(isAdmin);
  const allowViewAudit = canViewAudit ?? !isOperatorView;
  const allowDelete = canDelete ?? Boolean(isAdmin && onDelete);

  const drawerConfig = useMemo(
    () =>
      buildMachineActionDrawerConfig(m, {
        isOperatorView,
        canEditSpecs: allowEditSpecs,
        canUpdateStatus: allowUpdateStatus,
        canAssignSupervisor: allowAssignSupervisor,
        canAssignOperator: allowAssignOperator,
        canAssignClient: allowAssignClient,
        canViewAudit: allowViewAudit,
        canDelete: allowDelete,
        canLogEntry: Boolean(isOperatorView && onLogEntry),
        hasEditHandler: Boolean(onEditMachine || onEdit),
        hasUpdateStatusHandler: Boolean(onUpdateStatus),
        hasAssignSupervisorHandler: Boolean(onAssignSupervisor || onEditPersonnel || onViewAssignments),
        hasAssignOperatorHandler: Boolean(onAssignOperator || onEditPersonnel || onViewAssignments),
        hasAssignClientHandler: Boolean(onEditClient),
        hasLogsHandler: true,
        hasAuditHandler: allowViewAudit,
        hasDetailsHandler: true,
        hasLogEntryHandler: Boolean(onLogEntry),
        hasDeleteHandler: Boolean(onDelete),
      }),
    [
      m,
      isOperatorView,
      allowEditSpecs,
      allowUpdateStatus,
      allowAssignSupervisor,
      allowAssignOperator,
      allowAssignClient,
      allowViewAudit,
      allowDelete,
      onLogEntry,
      onEditMachine,
      onEdit,
      onUpdateStatus,
      onAssignSupervisor,
      onAssignOperator,
      onEditPersonnel,
      onViewAssignments,
      onEditClient,
      onDelete,
    ]
  );

  const handleDrawerAction = useCallback(
    (actionId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      switch (actionId) {
        case "update_status":
          onUpdateStatus?.(machine);
          break;
        case "edit_machine":
          if (onEditMachine) onEditMachine(machine);
          else if (onEdit) onEdit(machine);
          break;
        case "assign_supervisor":
          if (onAssignSupervisor) onAssignSupervisor(machine);
          else if (onEditPersonnel) onEditPersonnel(machine);
          else if (onViewAssignments) onViewAssignments(machine);
          break;
        case "assign_operator":
          if (onAssignOperator) onAssignOperator(machine);
          else if (onEditPersonnel) onEditPersonnel(machine);
          else if (onViewAssignments) onViewAssignments(machine);
          break;
        case "assign_client":
        case "change_client":
          onEditClient?.(machine);
          break;
        case "log_entry":
          onLogEntry?.(machine);
          break;
        case "view_logs":
          if (onViewLogs) onViewLogs(machine);
          else if (onViewHistory) onViewHistory(machine);
          else router.push(`${detailPath}?tab=running_hours`);
          break;
        case "view_audit":
          if (onViewAudit) onViewAudit(machine);
          else router.push(`${detailPath}?tab=audit_trail`);
          break;
        case "view_details":
          if (onViewDetails) onViewDetails(machine);
          else router.push(detailPath);
          break;
        case "delete_machine":
          onDelete?.(machine);
          break;
      }
    },
    [
      machine,
      detailPath,
      router,
      onUpdateStatus,
      onEditMachine,
      onEdit,
      onAssignSupervisor,
      onAssignOperator,
      onEditPersonnel,
      onViewAssignments,
      onEditClient,
      onLogEntry,
      onViewLogs,
      onViewHistory,
      onViewAudit,
      onViewDetails,
      onDelete,
    ]
  );

  const handleCloseDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);

  const handleCopyCode = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!machineId || machineId === "—") return;
    navigator.clipboard.writeText(machineId);
    setCopied(true);
    toast("success", `Copied ID: ${machineId}`);
    setTimeout(() => setCopied(false), 1800);
  };

  const getAccentBorder = () => {
    if (healthStatus === "breakdown") return "border-l-[3px] border-l-rose-500 dark:border-l-rose-400";
    if (healthStatus === "under_maintenance") return "border-l-[3px] border-l-amber-500 dark:border-l-amber-400";
    if (healthStatus === "spare") return "border-l-[3px] border-l-cyan-500 dark:border-l-cyan-400";
    if (rentalStatus === "rented") return "border-l-[3px] border-l-sky-500 dark:border-l-sky-400";
    return "border-l-[3px] border-l-emerald-500 dark:border-l-emerald-400";
  };

  const handleCardClick = () => {
    if (onViewDetails) onViewDetails(machine);
    else router.push(detailPath);
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      whileTap={{ scale: 0.99 }}
      transition={{ duration: 0.2, type: "spring", stiffness: 350, damping: 25 }}
      onClick={handleCardClick}
      tabIndex={0}
      role="article"
      aria-label={`Machine ${machineId}: ${modelName || "Asset"}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleCardClick();
        }
      }}
      className={`p-3.5 sm:p-4 rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-xs hover:border-[var(--color-ink)]/30 hover:shadow-md transition-all flex flex-col gap-3 relative overflow-hidden group cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${getAccentBorder()} ${className}`}
    >
      {/* Top Hairline Sheen on Hover */}
      <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-sky-500/40 dark:via-sky-400/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />

      {/* Header Row: M/C ID Chip on Left, Health + Rental Badges + Canonical Top-Right 3-Dot Trigger */}
      <div className="flex items-start justify-between gap-2">
        <button
          onClick={handleCopyCode}
          onPointerDown={(e) => e.stopPropagation()}
          type="button"
          className="inline-flex items-center gap-1.5 py-0.5 px-2.5 rounded-full bg-[var(--color-hairline-soft-surface)] hover:bg-[var(--color-hairline)] border border-[var(--color-hairline)] text-xs font-mono font-semibold uppercase text-[var(--color-ink)] hover:text-sky-600 dark:hover:text-sky-400 active:scale-95 transition-all cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-sky-500 shrink-0"
          title="Click to copy Machine ID"
        >
          <span>
            <Highlight text={machineId} query={searchTerm} />
          </span>
          {copied ? (
            <AnimatedCheck size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <AnimatedCopy size={12} className="text-[var(--color-mute)] shrink-0" />
          )}
        </button>

        <div className="flex items-start justify-end gap-1 min-w-0">
          <div className="flex items-center justify-end gap-1.5 flex-wrap min-w-0">
            {healthStatus === "breakdown" && (
              <Badge variant="overdue" dot className="whitespace-nowrap text-xs">
                Breakdown
              </Badge>
            )}
            {healthStatus === "under_maintenance" && (
              <Badge variant="warning" dot className="whitespace-nowrap text-xs">
                Maintenance
              </Badge>
            )}
            {healthStatus === "spare" && (
              <Badge variant="spare" dot className="whitespace-nowrap text-xs">
                Spare
              </Badge>
            )}
            {(!healthStatus || healthStatus === "active") && (
              <Badge variant="success" dot className="whitespace-nowrap text-xs">
                Active
              </Badge>
            )}

            {rentalStatus === "rented" ? (
              <Badge variant="info" dot className="whitespace-nowrap text-xs">
                Rented
              </Badge>
            ) : (
              <Badge variant="neutral" className="whitespace-nowrap text-xs">
                Available
              </Badge>
            )}
          </div>

          {showActions && (
            <>
              <ActionDrawerTrigger
                triggerRef={triggerRef}
                ariaLabel={`More ${drawerConfig.ariaLabel.replace(/^Actions/, "actions")}`}
                expanded={drawerOpen}
                onClick={() => setDrawerOpen((prev) => !prev)}
                className="-mt-0.5 -mr-0.5"
              />
              <ActionDrawer
                open={drawerOpen}
                onClose={handleCloseDrawer}
                config={drawerConfig}
                onAction={handleDrawerAction}
                anchorRef={triggerRef}
              />
            </>
          )}
        </div>
      </div>

      {/* Model · S/N · Manufacturer · Mfg year */}
      {(modelName || serialNumber || m.manufacturer || m.year_of_mfg) && (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0 text-sm leading-snug">
          {modelName && (
            <span
              className="font-bold text-[var(--color-ink)] truncate tracking-tight min-w-0"
              title={modelName}
            >
              <Highlight text={modelName} query={searchTerm} />
            </span>
          )}
          {modelName && (serialNumber || m.manufacturer || m.year_of_mfg) && (
            <span className="text-[var(--color-mute)] shrink-0 text-xs select-none">•</span>
          )}
          {serialNumber && (
            <span
              className="font-mono text-xs text-[var(--color-mute)] truncate max-w-[55%] font-medium"
              title={`S/N: ${serialNumber}`}
            >
              <span className="text-[var(--color-mute)] font-sans">S/N:</span>{" "}
              <Highlight text={serialNumber} query={searchTerm} />
            </span>
          )}
          {serialNumber && m.manufacturer && (
            <span className="text-[var(--color-mute)] shrink-0 text-xs select-none">•</span>
          )}
          {m.manufacturer && (
            <span className="text-xs text-[var(--color-mute)] truncate" title={m.manufacturer}>
              {m.manufacturer}
            </span>
          )}
          {(serialNumber || m.manufacturer) && m.year_of_mfg && (
            <span className="text-[var(--color-mute)] shrink-0 text-xs select-none">•</span>
          )}
          {m.year_of_mfg && (
            <span className="text-xs text-[var(--color-mute)]">Mfg: {m.year_of_mfg}</span>
          )}
        </div>
      )}

      {/* Structured Key Specs Inset Well */}
      <div className="p-3 rounded-xl bg-[var(--color-hairline-soft-surface)] border border-[var(--color-hairline)] text-xs flex flex-col gap-2.5">
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div>
            <span className="text-[var(--color-mute)] font-medium block">Hour Meter (HMR):</span>
            <span className="font-mono font-bold text-xs text-[var(--color-ink)] mt-0.5 block">
              {hourMeter} hrs
            </span>
          </div>
          <div>
            <span className="text-[var(--color-mute)] font-medium block">Assigned Client:</span>
            <span
              className="font-bold text-xs text-[var(--color-ink)] mt-0.5 truncate block"
              title={clientName}
            >
              {clientName}
            </span>
          </div>
        </div>

        {/* Personnel Section */}
        <div className="pt-2 border-t border-[var(--color-hairline)] grid grid-cols-2 gap-2 text-xs">
          <div>
            <div className="mb-0.5">
              <span className="text-[var(--color-mute)] font-medium">Supervisor:</span>
            </div>
            {supervisors.length === 0 ? (
              <span className="text-xs text-[var(--color-mute)] italic">Unassigned</span>
            ) : (
              <div
                className="flex flex-col gap-0.5 min-w-0"
                title={supervisors.map((s: any) => s.full_name).join(", ")}
              >
                {supervisors.slice(0, 3).map((s: any, idx: number, arr) => (
                  <div key={`${s.id || "sup"}-${idx}`} className="flex items-center gap-1 min-w-0">
                    <span className="text-xs font-semibold text-[var(--color-ink)] truncate block">
                      {s.full_name}
                    </span>
                    {idx === arr.length - 1 && supervisors.length > 3 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20 shrink-0">
                        +{supervisors.length - 3}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="mb-0.5">
              <span className="text-[var(--color-mute)] font-medium">Operator (24h):</span>
            </div>
            {operators.length === 0 ? (
              <span className="text-xs text-[var(--color-mute)] italic">Unassigned</span>
            ) : (
              <div
                className="flex flex-col gap-0.5 min-w-0"
                title={operators.map((o: any) => o.full_name).join(", ")}
              >
                {operators.slice(0, 3).map((o: any, idx: number, arr) => (
                  <div key={`${o.id || "op"}-${idx}`} className="flex items-center gap-1 min-w-0">
                    <span className="text-xs font-semibold text-[var(--color-ink)] truncate block">
                      {o.full_name}
                    </span>
                    {idx === arr.length - 1 && operators.length > 3 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 shrink-0">
                        +{operators.length - 3}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

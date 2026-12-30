"use client";

import React from "react";
import { Highlight } from "@/components/ui/Highlight";
import {
  resolveAuditMachineDisplay,
  resolveAuditTargetDisplay,
  nonUuidText,
} from "@reachinternational/utils";
import {
  formatAuditAction,
  getAuditSeverityStyle,
  getAuditLogDescription,
} from "@/lib/audit-helpers";
import type { AuditLogWithUser } from "@/lib/types/database";
import type { AuditTab } from "@/lib/queries/audit-logs";

export function formatAuditTime(dateStr: string, includeSeconds = true): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      second: includeSeconds ? "2-digit" : undefined,
      hour12: true,
    });
  } catch {
    return "—";
  }
}

export function formatAuditDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export function AuditLogMobileSkeletonList({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-2.5" aria-label="Loading audit logs...">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-[var(--radius-md)] p-3.5 shadow-sm space-y-2.5 animate-pulse"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="h-4 w-32 rounded bg-[var(--color-hairline)]" />
            <div className="h-4 w-14 rounded-full bg-[var(--color-hairline)]" />
          </div>
          <div className="h-3 w-48 rounded bg-[var(--color-hairline)]/70" />
          <div className="flex items-center justify-between pt-2 border-t border-[var(--color-hairline)]">
            <div className="h-3 w-28 rounded bg-[var(--color-hairline)]/60" />
            <div className="h-3 w-16 rounded bg-[var(--color-hairline)]/60" />
          </div>
        </div>
      ))}
    </div>
  );
}

export interface AuditLogMobileCardProps {
  log: AuditLogWithUser;
  activeTab: AuditTab;
  currentSearch?: string;
  onSelect: (log: AuditLogWithUser) => void;
}

export const AuditLogMobileCard: React.FC<AuditLogMobileCardProps> = ({
  log,
  activeTab,
  currentSearch = "",
  onSelect,
}) => {
  const severityStyle = getAuditSeverityStyle(log.severity || "info");
  const description = getAuditLogDescription(log);
  const machine = resolveAuditMachineDisplay(log);
  const target = resolveAuditTargetDisplay(log);
  const meta = (log.metadata || {}) as Record<string, any>;
  const actorName = nonUuidText(log.actor_name) || nonUuidText(log.user?.full_name) || "System";

  return (
    <div
      onClick={() => onSelect(log)}
      className="bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-[var(--radius-md)] p-3.5 shadow-sm active:bg-[var(--color-canvas-subtle)] transition-colors min-h-[44px] cursor-pointer"
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(log);
        }
      }}
    >
      {/* Top Bar: Action & Severity */}
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <span className="font-semibold text-xs text-[var(--color-ink)] leading-snug">
          {formatAuditAction(log.action, log.entity_type)}
        </span>
        <span
          className={`shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold uppercase tracking-wider border ${severityStyle.bgClass} ${severityStyle.textClass}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full mr-1 ${severityStyle.dotClass}`}
          />
          {severityStyle.label}
        </span>
      </div>

      {/* Readable Machine Identity: Model, Serial No., Machine ID */}
      {machine.hasAny && (
        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
          {machine.model && (
            <span className="font-semibold text-[var(--color-ink)]">
              <Highlight text={machine.model} query={currentSearch} />
            </span>
          )}
          {machine.serialNumber && (
            <span className="font-mono text-[var(--color-subtle)]">
              SN: <Highlight text={machine.serialNumber} query={currentSearch} />
            </span>
          )}
          {machine.machineId && (
            <span className="font-mono text-[var(--color-mute)]">
              <Highlight text={machine.machineId} query={currentSearch} />
            </span>
          )}
        </div>
      )}

      {/* Domain-specific highlights on mobile */}
      {activeTab === "assignments" && (meta.operatorName || meta.operator_name || meta.supervisorName || meta.supervisor_name) && (
        <div className="text-xs font-medium text-sky-700 dark:text-sky-400 mb-1">
          Assigned:{" "}
          <Highlight
            text={String(meta.operatorName || meta.operator_name || meta.supervisorName || meta.supervisor_name)}
            query={currentSearch}
          />
        </div>
      )}

      {activeTab === "rentals" && (target?.clientName || meta.client_name || meta.company_name) && (
        <div className="text-xs font-medium text-sky-700 dark:text-sky-400 mb-1">
          Client:{" "}
          <Highlight
            text={String(target?.clientName || meta.client_name || meta.company_name)}
            query={currentSearch}
          />
        </div>
      )}

      {/* Human-readable Modification Details */}
      {description && (
        <p className="text-xs text-[var(--color-subtle)] line-clamp-2 leading-relaxed mb-2">
          <Highlight text={description} query={currentSearch} />
        </p>
      )}

      {/* Meta Strip */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--color-mute)] pt-2 border-t border-[var(--color-hairline)]">
        <span className="truncate">
          By: <Highlight text={actorName} query={currentSearch} />
        </span>
        <span suppressHydrationWarning className="font-mono text-[10px] shrink-0">
          {formatAuditDate(log.created_at)} • {formatAuditTime(log.created_at, false)}
        </span>
      </div>
    </div>
  );
};

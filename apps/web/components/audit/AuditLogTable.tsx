"use client";

import React from "react";
import { Highlight } from "@/components/ui/Highlight";
import { AnimatedEye } from "@/components/ui/animated-icons";
import {
  resolveAuditMachineDisplay,
  resolveAuditTargetDisplay,
  formatAuditRole,
  nonUuidText,
  isUuidString,
} from "@reachinternational/utils";
import {
  formatAuditAction,
  getAuditActionStyle,
  getAuditSeverityStyle,
  getAuditCategoryStyle,
  getAuditLogDescription,
} from "@/lib/audit-helpers";
import { deriveAuditCategory } from "@reachinternational/types";
import type { AuditLogWithUser } from "@/lib/types/database";
import type { AuditTab } from "@/lib/queries/audit-logs";
import { formatAuditTime, formatAuditDate } from "./AuditLogMobileCard";

export interface AuditLogTableProps {
  logs: AuditLogWithUser[];
  activeTab: AuditTab;
  currentSearch?: string;
  onSelect: (log: AuditLogWithUser) => void;
}

/** Displays readable Machine Model, Serial Number, and human Machine ID (never raw UUID). */
function MachineIdentityCell({
  log,
  query,
}: {
  log: AuditLogWithUser;
  query: string;
}) {
  const machine = resolveAuditMachineDisplay(log);

  if (!machine.hasAny) {
    return (
      <span className="text-[var(--color-mute)] italic">
        Machine Record
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-0.5 min-w-[160px]">
      {machine.model && (
        <div className="font-semibold text-[var(--color-ink)] text-xs leading-snug">
          <Highlight text={machine.model} query={query} />
        </div>
      )}
      {machine.serialNumber && (
        <div className="text-[11px] font-mono text-[var(--color-subtle)] leading-tight">
          <span className="font-sans text-[var(--color-mute)] mr-1">SN:</span>
          <Highlight text={machine.serialNumber} query={query} />
        </div>
      )}
      {machine.machineId && (
        <div className="text-[10px] font-mono text-[var(--color-mute)] leading-tight">
          <Highlight text={machine.machineId} query={query} />
        </div>
      )}
      {!machine.model && !machine.serialNumber && !machine.machineId && machine.machineName && (
        <div className="font-semibold text-[var(--color-ink)] text-xs">
          <Highlight text={machine.machineName} query={query} />
        </div>
      )}
    </div>
  );
}

/** Resolves readable person name from metadata / enriched map without leaking UUIDs. */
function resolvePersonLabel(
  log: AuditLogWithUser,
  keys: string[],
  fallback: string
): string {
  const meta = (log.metadata || {}) as Record<string, unknown>;
  const details =
    log.details && typeof log.details === "object"
      ? (log.details as Record<string, unknown>)
      : {};
  const names = log.resolved_names || {};

  for (const key of keys) {
    const val = meta[key] ?? details[key];
    const clean = nonUuidText(val);
    if (clean) return clean;
    if (isUuidString(val) && names[val.trim()]) return names[val.trim()];
  }
  return fallback;
}

export const AuditLogTable: React.FC<AuditLogTableProps> = ({
  logs,
  activeTab,
  currentSearch = "",
  onSelect,
}) => {
  return (
    <div className="hidden sm:block overflow-hidden bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] rounded-[var(--radius-md)] shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[var(--color-hairline)] bg-[var(--color-canvas-subtle)] text-[var(--color-subtle)] uppercase tracking-wider font-semibold text-[11px]">
              <th className="py-3 px-4 w-36">Time</th>

              {/* Dynamic Headers based on Active Tab */}
              {activeTab === "assignments" ? (
                <>
                  <th className="py-3 px-4">Machine</th>
                  <th className="py-3 px-4">Assigned Person</th>
                  <th className="py-3 px-4">Assigned / Ended By</th>
                  <th className="py-3 px-4 min-w-[200px]">Modification Details</th>
                  <th className="py-3 px-4">Event</th>
                </>
              ) : activeTab === "rentals" ? (
                <>
                  <th className="py-3 px-4">Machine</th>
                  <th className="py-3 px-4">Client Site</th>
                  <th className="py-3 px-4">Rental Action</th>
                  <th className="py-3 px-4">Action By</th>
                  <th className="py-3 px-4 min-w-[220px]">Modification Details</th>
                </>
              ) : activeTab === "employees" ? (
                <>
                  <th className="py-3 px-4">Target Employee</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Action Taken</th>
                  <th className="py-3 px-4">Approved / Done By</th>
                  <th className="py-3 px-4 min-w-[220px]">Modification Details</th>
                </>
              ) : activeTab === "machine" ? (
                <>
                  <th className="py-3 px-4">Machine</th>
                  <th className="py-3 px-4">Action Taken</th>
                  <th className="py-3 px-4">Changed By</th>
                  <th className="py-3 px-4 min-w-[260px]">Modification Details</th>
                </>
              ) : activeTab === "auth" ? (
                <>
                  <th className="py-3 px-4">User Account</th>
                  <th className="py-3 px-4">Auth Activity</th>
                  <th className="py-3 px-4">User Role</th>
                  <th className="py-3 px-4">IP Origin</th>
                  <th className="py-3 px-4 min-w-[200px]">Details</th>
                </>
              ) : activeTab === "documents" ? (
                <>
                  <th className="py-3 px-4">Action / Event</th>
                  <th className="py-3 px-4">Target Employee</th>
                  <th className="py-3 px-4">Accessed By</th>
                  <th className="py-3 px-4">IP Origin</th>
                  <th className="py-3 px-4 min-w-[220px]">Compliance Details</th>
                </>
              ) : (
                <>
                  <th className="py-3 px-4">Activity</th>
                  <th className="py-3 px-4">Target</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4 min-w-[240px]">Modification Details</th>
                </>
              )}

              <th className="py-3 px-3 text-center w-24">Severity</th>
              <th className="py-3 px-3 text-right w-16">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-hairline)]">
            {logs.map((log) => {
              const actionStyle = getAuditActionStyle(log.action);
              const severityStyle = getAuditSeverityStyle(log.severity || "info");
              const categoryStyle = getAuditCategoryStyle(log.category || deriveAuditCategory(log.action));
              const description = getAuditLogDescription(log);
              const target = resolveAuditTargetDisplay(log);
              const meta = (log.metadata || {}) as Record<string, any>;
              const actorName = nonUuidText(log.actor_name) || nonUuidText(log.user?.full_name) || "System";
              const actorRole = formatAuditRole(log.actor_role || log.user?.role);

              return (
                <tr
                  key={log.id}
                  onClick={() => onSelect(log)}
                  className="hover:bg-[var(--color-canvas-subtle)] cursor-pointer transition-colors group"
                >
                  {/* Timestamp */}
                  <td suppressHydrationWarning className="py-3 px-4 whitespace-nowrap align-top">
                    <div suppressHydrationWarning className="font-mono text-xs text-[var(--color-ink)] font-medium">
                      {formatAuditTime(log.created_at, true)}
                    </div>
                    <div suppressHydrationWarning className="text-[11px] text-[var(--color-mute)]">
                      {formatAuditDate(log.created_at)}
                    </div>
                  </td>

                  {/* ── TAB-CUSTOMIZED DATA CELLS ── */}
                  {activeTab === "assignments" ? (
                    <>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <MachineIdentityCell log={log} query={currentSearch} />
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-semibold text-[var(--color-ink)]">
                          <Highlight
                            text={resolvePersonLabel(
                              log,
                              ["operatorName", "operator_name", "supervisorName", "supervisor_name", "user_name", "operatorId", "operator_id", "supervisorId", "supervisor_id"],
                              "—"
                            )}
                            query={currentSearch}
                          />
                        </div>
                        <div className="text-[10px] text-[var(--color-mute)]">
                          {meta.supervisorName || meta.supervisor_name || meta.supervisorId ? "Supervisor" : "Operator"}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight text={actorName} query={currentSearch} />
                        </div>
                        <div className="text-[10px] text-[var(--color-mute)]">{actorRole}</div>
                      </td>
                      <td className="py-3 px-4 max-w-[280px] text-[var(--color-subtle)] align-top leading-relaxed">
                        <div className="line-clamp-2">
                          <Highlight text={description} query={currentSearch} />
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${actionStyle.bgClass} ${actionStyle.textClass}`}>
                          {formatAuditAction(log.action, log.entity_type)}
                        </span>
                      </td>
                    </>
                  ) : activeTab === "rentals" ? (
                    <>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        {log.action === "machine.client_batch_assigned" ? (
                          <span className="font-medium text-[var(--color-ink)]">
                            {Array.isArray(meta.machine_codes) && meta.machine_codes.length > 0
                              ? meta.machine_codes.join(", ")
                              : `${meta.machine_count || "Multiple"} machines`}
                          </span>
                        ) : (
                          <MachineIdentityCell log={log} query={currentSearch} />
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-semibold text-[var(--color-ink)]">
                          <Highlight
                            text={
                              target?.clientName ||
                              nonUuidText(meta.company_name) ||
                              nonUuidText(meta.client_name) ||
                              nonUuidText(meta.clientName) ||
                              "Client Site"
                            }
                            query={currentSearch}
                          />
                        </div>
                        {(target?.siteName || nonUuidText(meta.location)) && (
                          <div className="text-[10px] text-[var(--color-mute)] truncate max-w-[160px]">
                            <Highlight text={target?.siteName || String(meta.location)} query={currentSearch} />
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${actionStyle.bgClass} ${actionStyle.textClass}`}>
                          {formatAuditAction(log.action, log.entity_type)}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight text={actorName} query={currentSearch} />
                        </div>
                        <div className="text-[10px] text-[var(--color-mute)]">{actorRole}</div>
                      </td>
                      <td className="py-3 px-4 max-w-[300px] text-[var(--color-subtle)] align-top leading-relaxed">
                        <div className="line-clamp-2">
                          <Highlight text={description} query={currentSearch} />
                        </div>
                      </td>
                    </>
                  ) : activeTab === "employees" ? (
                    <>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-semibold text-[var(--color-ink)]">
                          <Highlight
                            text={resolvePersonLabel(
                              log,
                              ["target_user_name", "full_name", "user_name", "requester_name", "target_user_id"],
                              nonUuidText(log.entity_name) || "Employee"
                            )}
                            query={currentSearch}
                          />
                        </div>
                        {nonUuidText(meta.target_user_email || meta.email) && (
                          <div className="text-[10px] text-[var(--color-mute)] truncate max-w-[180px]">
                            <Highlight text={String(meta.target_user_email || meta.email)} query={currentSearch} />
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className="text-xs text-[var(--color-subtle)]">
                          {formatAuditRole(meta.target_user_role || meta.role || meta.new_role)}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${actionStyle.bgClass} ${actionStyle.textClass}`}>
                          {formatAuditAction(log.action, log.entity_type)}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight text={actorName} query={currentSearch} />
                        </div>
                        <div className="text-[10px] text-[var(--color-mute)]">{actorRole}</div>
                      </td>
                      <td className="py-3 px-4 max-w-[300px] text-[var(--color-subtle)] align-top leading-relaxed">
                        <div className="line-clamp-2">
                          <Highlight text={description} query={currentSearch} />
                        </div>
                      </td>
                    </>
                  ) : activeTab === "machine" ? (
                    <>
                      {/* Machine: Model, Serial Number & readable Machine ID */}
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <MachineIdentityCell log={log} query={currentSearch} />
                      </td>
                      {/* Action Taken */}
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${actionStyle.bgClass} ${actionStyle.textClass}`}>
                          {formatAuditAction(log.action, log.entity_type)}
                        </span>
                      </td>
                      {/* Changed By */}
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight text={actorName} query={currentSearch} />
                        </div>
                        <div className="text-[10px] text-[var(--color-mute)]">{actorRole}</div>
                      </td>
                      {/* Proper Readable Modification Details (no raw UUIDs) */}
                      <td className="py-3 px-4 max-w-[360px] text-[var(--color-ink)]/90 align-top leading-relaxed">
                        <div className="line-clamp-2 text-xs">
                          <Highlight text={description} query={currentSearch} />
                        </div>
                      </td>
                    </>
                  ) : activeTab === "auth" ? (
                    <>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-semibold text-[var(--color-ink)]">
                          <Highlight text={actorName} query={currentSearch} />
                        </div>
                        {nonUuidText(log.user?.email) && log.user?.email !== "[Hidden]" && (
                          <div className="text-[10px] text-[var(--color-mute)] truncate max-w-[180px]">
                            <Highlight text={String(log.user?.email)} query={currentSearch} />
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${actionStyle.bgClass} ${actionStyle.textClass}`}>
                          {formatAuditAction(log.action, log.entity_type)}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className="text-xs text-[var(--color-subtle)]">{actorRole}</span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-[var(--color-mute)] align-top">
                        {log.ip_address || "—"}
                      </td>
                      <td className="py-3 px-4 max-w-[260px] text-[var(--color-subtle)] align-top leading-relaxed">
                        <div className="line-clamp-2">
                          <Highlight text={description} query={currentSearch} />
                        </div>
                      </td>
                    </>
                  ) : activeTab === "documents" ? (
                    <>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${actionStyle.bgClass} ${actionStyle.textClass}`}>
                          {formatAuditAction(log.action, log.entity_type)}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight
                            text={resolvePersonLabel(
                              log,
                              ["owner_id", "target_user_id", "target_user_name"],
                              nonUuidText(log.entity_name) || "Employee"
                            )}
                            query={currentSearch}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight text={actorName} query={currentSearch} />
                        </div>
                        <div className="text-[10px] text-[var(--color-mute)]">{actorRole}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-[var(--color-mute)] align-top">
                        {log.ip_address || "—"}
                      </td>
                      <td className="py-3 px-4 max-w-[280px] text-[var(--color-subtle)] align-top leading-relaxed">
                        <div className="line-clamp-2">
                          <Highlight text={description} query={currentSearch} />
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="py-3 px-4 align-top">
                        <div className="font-semibold text-[var(--color-ink)] whitespace-nowrap">
                          {formatAuditAction(log.action, log.entity_type)}
                        </div>
                        <div className="mt-0.5">
                          <span className={`inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-medium border ${categoryStyle.bgClass} ${categoryStyle.textClass}`}>
                            {categoryStyle.label}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        {target?.kind === "machine" && target.machine ? (
                          <MachineIdentityCell log={log} query={currentSearch} />
                        ) : target ? (
                          <div>
                            <div className="font-semibold text-[var(--color-ink)]">
                              <Highlight text={target.primary} query={currentSearch} />
                            </div>
                            <div className="text-[10px] text-[var(--color-mute)]">
                              {target.secondary || target.label}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[var(--color-mute)]">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap align-top">
                        <div className="font-medium text-[var(--color-ink)]">
                          <Highlight text={actorName} query={currentSearch} />
                        </div>
                        <div className="text-[10px] text-[var(--color-mute)]">{actorRole}</div>
                      </td>
                      <td className="py-3 px-4 max-w-[320px] text-[var(--color-subtle)] align-top leading-relaxed">
                        <div className="line-clamp-2">
                          <Highlight text={description} query={currentSearch} />
                        </div>
                      </td>
                    </>
                  )}

                  {/* Severity */}
                  <td className="py-3 px-3 text-center whitespace-nowrap align-top">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border ${severityStyle.bgClass} ${severityStyle.textClass}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full mr-1 ${severityStyle.dotClass}`}
                      />
                      {severityStyle.label}
                    </span>
                  </td>

                  {/* Action View */}
                  <td className="py-3 px-3 text-right align-top">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(log);
                      }}
                      className="p-1.5 text-[var(--color-mute)] hover:text-[var(--color-primary)] hover:bg-[var(--color-canvas)] rounded-md transition-colors cursor-pointer"
                      aria-label={`View details for ${formatAuditAction(log.action, log.entity_type)}`}
                    >
                      <AnimatedEye className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

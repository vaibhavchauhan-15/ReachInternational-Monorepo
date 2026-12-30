import { notFound } from "next/navigation";
import Link from "next/link";
import { requirePermission, requireRole } from "@/lib/dal";
import { tryCreateSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { enrichAuditLogs } from "@/lib/queries/audit-logs";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import {
  AnimatedClock,
  AnimatedUser,
} from "@/components/ui/animated-icons";
import { Globe, Layers, ExternalLink, ArrowRight } from "lucide-react";
import { buildAuditDetailViewModel } from "@reachinternational/utils";
import {
  getAuditSeverityStyle,
  getAuditCategoryStyle,
} from "@/lib/audit-helpers";
import { deriveAuditCategory } from "@reachinternational/types";
import { isValidUuid } from "@/lib/security/http";
import type { AuditLogWithUser } from "@/lib/types/database";

export const metadata = {
  title: "Audit Event Detail | ReachInternational",
  description: "Detailed immutable audit trail event record.",
};

interface AuditDetailPageProps {
  params: Promise<{
    id: string;
  }>;
}

export default async function AuditDetailPage({ params }: AuditDetailPageProps) {
  await requireRole("admin", "manager");
  await requirePermission("audit.view");

  const { id } = await params;
  if (!isValidUuid(id)) {
    notFound();
  }
  const adminClient = tryCreateSupabaseAdminClient();
  const supabase = adminClient || (await createSupabaseServerClient());

  const { data: rawLog, error } = await supabase
    .from("audit_logs")
    .select(
      `id, user_id, action, entity_type, entity_id,
       category, severity,
       metadata, details, before_state, after_state,
       actor_name, actor_role, entity_name,
       ip_address, created_at,
       user:users!audit_logs_user_id_fkey(id, full_name, email, role)`
    )
    .eq("id", id)
    .single();

  if (error) {
    if (error.code === "PGRST116") {
      notFound();
    }
    console.error("[AuditDetailPage] Error fetching audit log:", error.message || error);
    throw new Error(`Failed to load audit event: ${error.message || "Database error"}`);
  }
  if (!rawLog) {
    notFound();
  }

  let log = rawLog as unknown as AuditLogWithUser;
  if (adminClient) {
    const [enriched] = await enrichAuditLogs(adminClient, [log]);
    if (enriched) log = enriched;
  }

  const severityStyle = getAuditSeverityStyle(log.severity || "info");
  const categoryStyle = getAuditCategoryStyle(log.category || deriveAuditCategory(log.action));
  const vm = buildAuditDetailViewModel(log);

  const targetHref =
    vm.target?.linkType === "machine"
      ? vm.target.linkSearch
        ? `/machines?search=${encodeURIComponent(vm.target.linkSearch)}`
        : "/machines"
      : vm.target?.linkType === "client" && vm.target.linkId
        ? `/clients/${vm.target.linkId}`
        : vm.target?.linkType === "user"
          ? "/users"
          : null;

  return (
    <div className="max-w-3xl mx-auto pb-12">
      <Breadcrumb
        items={[
          { label: "Audit Logs", href: "/audit" },
          { label: vm.title },
        ]}
        homeHref="/dashboard"
        className="mb-4"
      />

      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center gap-2 flex-wrap pb-4 border-b border-[var(--color-hairline)]">
          <h1 className="text-xl font-bold tracking-tight text-[var(--color-ink)]">
            {vm.title}
          </h1>
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider border ${severityStyle.bgClass} ${severityStyle.textClass}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${severityStyle.dotClass}`} />
            {severityStyle.label}
          </span>
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${categoryStyle.bgClass} ${categoryStyle.textClass}`}
          >
            {categoryStyle.label}
          </span>
        </div>

        {/* Summary */}
        <div className="p-4 bg-[var(--color-canvas-subtle)] border border-[var(--color-hairline)] rounded-xl">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-mute)] block mb-1">
            Summary
          </span>
          <p className="text-sm sm:text-base font-medium text-[var(--color-ink)] leading-relaxed">
            {vm.summary}
          </p>
        </div>

        {/* Actor & Timestamp */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] space-y-1.5">
            <div className="flex items-center gap-1.5 text-[var(--color-mute)] font-semibold text-[10px] uppercase tracking-wider">
              <AnimatedUser className="w-3.5 h-3.5" />
              <span>Performed By</span>
            </div>
            <div className="text-sm font-semibold text-[var(--color-ink)]">
              {vm.actorName}
            </div>
            <div className="text-xs text-[var(--color-subtle)]">{vm.actorRoleLabel}</div>
            {vm.actorEmail && (
              <div className="text-xs text-[var(--color-mute)] truncate">{vm.actorEmail}</div>
            )}
          </div>

          <div className="p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] space-y-1.5">
            <div className="flex items-center gap-1.5 text-[var(--color-mute)] font-semibold text-[10px] uppercase tracking-wider">
              <AnimatedClock className="w-3.5 h-3.5" />
              <span>Date &amp; Time</span>
            </div>
            <div className="text-sm font-semibold text-[var(--color-ink)] tabular-nums">
              {vm.formattedDateTime}
            </div>
            {vm.ipAddress && (
              <div className="text-xs text-[var(--color-mute)] flex items-center gap-1.5 font-mono">
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>{vm.ipAddress}</span>
              </div>
            )}
          </div>
        </div>

        {/* Target Machine / Entity */}
        {vm.target && (
          <div className="p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[var(--color-mute)] font-semibold text-[10px] uppercase tracking-wider">
                <Layers className="w-3.5 h-3.5" />
                <span>{vm.target.label}</span>
              </div>
              {targetHref && (
                <Link
                  href={targetHref}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline"
                >
                  <span>
                    {vm.target.linkType === "machine"
                      ? "View Machine"
                      : vm.target.linkType === "client"
                        ? "View Client"
                        : "View Users"}
                  </span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              )}
            </div>

            {vm.target.machine ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <span className="text-[10px] text-[var(--color-mute)] uppercase tracking-wider block">
                    Model
                  </span>
                  <span className="font-semibold text-sm text-[var(--color-ink)]">
                    {vm.target.machine.model || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-[var(--color-mute)] uppercase tracking-wider block">
                    Serial No.
                  </span>
                  <span className="font-mono font-semibold text-xs text-[var(--color-ink)] break-all">
                    {vm.target.machine.serialNumber || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-[var(--color-mute)] uppercase tracking-wider block">
                    Machine ID
                  </span>
                  <span className="font-mono font-semibold text-xs text-[var(--color-ink)]">
                    {vm.target.machine.machineId || "—"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-semibold text-sm text-[var(--color-ink)]">
                  {vm.target.primary}
                </span>
                {vm.target.secondary && (
                  <span className="text-xs text-[var(--color-subtle)]">{vm.target.secondary}</span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Changes Made */}
        {vm.changes.length > 0 && (
          <div className="space-y-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-mute)] block">
              Changes Made
            </span>
            <div className="border border-[var(--color-hairline)] rounded-xl overflow-hidden bg-[var(--color-canvas-elevated)] divide-y divide-[var(--color-hairline)]">
              {vm.changes.map((change) => (
                <div
                  key={change.field}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <span className="text-xs font-medium text-[var(--color-subtle)]">
                    {change.label}
                  </span>
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-700 dark:text-rose-400 line-through">
                      {change.before}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--color-mute)] shrink-0" />
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-semibold">
                      {change.after}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Clean Event Details */}
        {vm.details.length > 0 && (
          <div className="space-y-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-mute)] block">
              Event Details
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {vm.details.map((item) => (
                <div
                  key={item.key}
                  className="p-3.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] flex flex-col gap-0.5"
                >
                  <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--color-mute)]">
                    {item.label}
                  </span>
                  <span className="text-sm font-semibold text-[var(--color-ink)] break-words tabular-nums">
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

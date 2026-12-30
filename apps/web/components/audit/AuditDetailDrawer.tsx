"use client";

import { useState } from "react";
import Link from "next/link";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import {
  AnimatedCheck,
  AnimatedCopy,
  AnimatedClock,
  AnimatedUser,
} from "@/components/ui/animated-icons";
import { ExternalLink, Layers, Globe, ArrowRight } from "lucide-react";
import {
  buildAuditDetailViewModel,
  formatAuditDetailPlainText,
} from "@reachinternational/utils";
import { deriveAuditCategory } from "@reachinternational/types";
import {
  getAuditSeverityStyle,
  getAuditCategoryStyle,
} from "@/lib/audit-helpers";
import type { AuditLogWithUser } from "@/lib/types/database";

interface AuditDetailDrawerProps {
  log: AuditLogWithUser | null;
  open: boolean;
  onClose: () => void;
}

/**
 * Centered, responsive Audit Event Detail Dialog.
 * Displays human-readable summary, actor, timestamp, target machine/entity
 * (model, serial number, readable machine ID), field changes, and clean
 * key-value details — zero raw UUIDs or JSON dumps.
 */
export function AuditDetailDrawer({ log, open, onClose }: AuditDetailDrawerProps) {
  const [copied, setCopied] = useState(false);

  if (!log) return null;

  const severityStyle = getAuditSeverityStyle(log.severity || "info");
  const categoryStyle = getAuditCategoryStyle(log.category || deriveAuditCategory(log.action));
  const vm = buildAuditDetailViewModel(log);

  const handleCopySummary = () => {
    void navigator.clipboard.writeText(formatAuditDetailPlainText(vm));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getTargetHref = () => {
    if (!vm.target?.linkType) return null;
    if (vm.target.linkType === "machine") {
      return vm.target.linkSearch
        ? `/machines?search=${encodeURIComponent(vm.target.linkSearch)}`
        : "/machines";
    }
    if (vm.target.linkType === "client" && vm.target.linkId) {
      return `/clients/${vm.target.linkId}`;
    }
    if (vm.target.linkType === "user") {
      return "/users";
    }
    return null;
  };

  const targetHref = getTargetHref();

  const toneClass = (tone?: "default" | "positive" | "warning" | "danger") => {
    switch (tone) {
      case "positive":
        return "text-emerald-700 dark:text-emerald-400";
      case "warning":
        return "text-amber-700 dark:text-amber-400";
      case "danger":
        return "text-rose-700 dark:text-rose-400";
      default:
        return "text-[var(--color-ink)]";
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      from="center"
      size="lg"
      bodyClassName="p-4 sm:p-6"
      title={
        <div className="flex items-center gap-2 flex-wrap text-left">
          <span className="font-bold text-base sm:text-lg text-[var(--color-ink)] tracking-tight">
            {vm.title}
          </span>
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
      }
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 w-full">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopySummary}
            className="text-xs gap-1.5 min-h-[44px] sm:min-h-0 justify-center"
          >
            {copied ? (
              <>
                <AnimatedCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <AnimatedCopy className="w-3.5 h-3.5" />
                <span>Copy Summary</span>
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            className="text-xs min-h-[44px] sm:min-h-0 justify-center"
          >
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-4 sm:space-y-5 text-xs">
        {/* Readable Summary Callout */}
        <div className="p-3.5 sm:p-4 bg-[var(--color-canvas-subtle)] border border-[var(--color-hairline)] rounded-xl">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-mute)] block mb-1">
            Summary
          </span>
          <p className="text-sm font-medium text-[var(--color-ink)] leading-relaxed">
            {vm.summary}
          </p>
        </div>

        {/* Actor & Timestamp Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-1.5">
            <div className="flex items-center gap-1.5 text-[var(--color-mute)] font-semibold text-[10px] uppercase tracking-wider">
              <AnimatedUser className="w-3.5 h-3.5" />
              <span>Performed By</span>
            </div>
            <div className="text-sm font-semibold text-[var(--color-ink)]">
              {vm.actorName}
            </div>
            <div className="text-[11px] text-[var(--color-subtle)]">
              {vm.actorRoleLabel}
            </div>
            {vm.actorEmail && (
              <div className="text-[11px] text-[var(--color-mute)] truncate">
                {vm.actorEmail}
              </div>
            )}
          </div>

          <div className="p-3.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-1.5">
            <div className="flex items-center gap-1.5 text-[var(--color-mute)] font-semibold text-[10px] uppercase tracking-wider">
              <AnimatedClock className="w-3.5 h-3.5" />
              <span>Date &amp; Time</span>
            </div>
            <div className="text-sm font-semibold text-[var(--color-ink)] tabular-nums">
              {vm.formattedDateTime}
            </div>
            {vm.ipAddress && (
              <div className="text-[11px] text-[var(--color-mute)] flex items-center gap-1.5 font-mono">
                <Globe className="w-3 h-3 shrink-0" />
                <span>{vm.ipAddress}</span>
              </div>
            )}
          </div>
        </div>

        {/* Target Machine / Entity Card */}
        {vm.target && (
          <div className="p-3.5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[var(--color-mute)] font-semibold text-[10px] uppercase tracking-wider">
                <Layers className="w-3.5 h-3.5" />
                <span>{vm.target.label}</span>
              </div>
              {targetHref && (
                <Link
                  href={targetHref}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline"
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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-0.5">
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
                  <span className="text-xs text-[var(--color-subtle)]">
                    {vm.target.secondary}
                  </span>
                )}
                {vm.target.tertiary && (
                  <span className="text-xs text-[var(--color-mute)]">
                    {vm.target.tertiary}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Changes Made (Before vs After — genuinely changed fields only) */}
        {vm.changes.length > 0 && (
          <div className="space-y-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-mute)] block">
              Changes Made
            </span>
            <div className="border border-[var(--color-hairline)] rounded-xl overflow-hidden bg-[var(--color-canvas)] divide-y divide-[var(--color-hairline)]">
              {vm.changes.map((change) => (
                <div
                  key={change.field}
                  className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <span className="text-xs font-medium text-[var(--color-subtle)] shrink-0">
                    {change.label}
                  </span>
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-700 dark:text-rose-400 line-through decoration-rose-500/60">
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

        {/* Clean Key-Value Details Grid */}
        {vm.details.length > 0 && (
          <div className="space-y-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--color-mute)] block">
              Event Details
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {vm.details.map((item) => (
                <div
                  key={item.key}
                  className="p-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] flex flex-col gap-0.5"
                >
                  <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--color-mute)]">
                    {item.label}
                  </span>
                  <span className={`text-xs sm:text-sm font-semibold break-words tabular-nums ${toneClass(item.tone)}`}>
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

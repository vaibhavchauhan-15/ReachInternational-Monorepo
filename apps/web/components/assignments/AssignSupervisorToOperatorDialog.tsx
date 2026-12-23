"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { ShieldCheck, X } from "lucide-react";
import { AssignmentDialog } from "./AssignmentDialog";
import { AssignmentSearch } from "./AssignmentSearch";
import {
  AssignmentSelectableList,
  type AssignmentCandidateItem,
} from "./AssignmentSelectableList";
import { AssignmentActions } from "./AssignmentActions";
import { useToast } from "@/components/ui/Toast";
import { haptics } from "@/lib/haptics";
import { updateUserSupervisor } from "@/app/actions/users";
import { getUserInitials } from "@reachinternational/utils";
import type { User } from "@/lib/types/database";

export interface SupervisorCandidateOption {
  value: string;
  label: string;
  description?: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
}

export interface AssignSupervisorToOperatorDialogProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  supervisors: SupervisorCandidateOption[];
  onSuccess?: (patch: {
    supervisor_id: string | null;
    supervisor_ids: string[];
    supervisor: {
      id: string;
      full_name: string;
      email?: string | null;
      phone?: string | null;
    } | null;
    supervisors: Array<{
      id: string;
      full_name: string;
      email?: string | null;
      phone?: string | null;
    }>;
  }) => void;
}

function formatSupervisorRole(role?: string | null, fallback?: string): string {
  const raw = role || fallback || "Supervisor";
  return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Standardized AssignSupervisorToOperatorDialog —
 * Web counterpart to `apps/mobile/components/users/AssignSupervisorModal.tsx`.
 * Assigns, updates, or clears the reporting supervisor for an Operator account.
 */
export function AssignSupervisorToOperatorDialog({
  isOpen,
  onClose,
  user,
  supervisors,
  onSuccess,
}: AssignSupervisorToOperatorDialogProps) {
  const { toast } = useToast();

  const initialSupervisorId = useMemo(
    () => user.supervisor_id || user.supervisor?.id || user.supervisors?.[0]?.id || null,
    [user.supervisor_id, user.supervisor?.id, user.supervisors]
  );

  const [prevOpenKey, setPrevOpenKey] = useState<string | null>(null);
  const openKey = isOpen ? `${user.id}:${initialSupervisorId ?? ""}` : null;

  const [selectedId, setSelectedId] = useState<string | null>(initialSupervisorId);
  const [searchQuery, setSearchQuery] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const savingRef = useRef(false);

  if (openKey !== prevOpenKey) {
    setPrevOpenKey(openKey);
    if (isOpen) {
      setSelectedId(initialSupervisorId);
      setSearchQuery("");
      setIsSaving(false);
      setSubmitError(null);
    }
  }

  useEffect(() => {
    if (isOpen) {
      savingRef.current = false;
    }
  }, [isOpen]);

  const eligibleSupervisors = useMemo(
    () => supervisors.filter((s) => s.value && s.value !== user.id),
    [supervisors, user.id]
  );

  const candidateItems = useMemo<AssignmentCandidateItem[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    return eligibleSupervisors
      .filter((s) => {
        if (!q) return true;
        return (
          s.label.toLowerCase().includes(q) ||
          (s.description && s.description.toLowerCase().includes(q)) ||
          (s.email && s.email.toLowerCase().includes(q)) ||
          (s.phone && s.phone.toLowerCase().includes(q)) ||
          (s.role && s.role.toLowerCase().includes(q))
        );
      })
      .map((s) => ({
        id: s.value,
        title: s.label,
        subtitle: formatSupervisorRole(s.role, s.description),
        phone: s.phone || null,
        email: s.email || null,
        avatarInitials: getUserInitials(s.label),
      }));
  }, [eligibleSupervisors, searchQuery]);

  const selectedSupervisor = useMemo(
    () => eligibleSupervisors.find((s) => s.value === selectedId) || null,
    [eligibleSupervisors, selectedId]
  );

  const hasUnsavedChanges = selectedId !== initialSupervisorId;

  const handleSelectCandidate = useCallback((item: AssignmentCandidateItem) => {
    haptics.select();
    setSelectedId((prev) => (prev === item.id ? null : item.id));
  }, []);

  const handleSave = useCallback(async () => {
    if (savingRef.current || isSaving) return;
    if (selectedId && selectedId === user.id) {
      haptics.reject();
      setSubmitError("A user cannot be assigned as their own reporting supervisor.");
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setSubmitError(null);

    try {
      const res = await updateUserSupervisor(user.id, selectedId ? [selectedId] : []);
      if (res.error) {
        haptics.reject();
        setSubmitError(res.error);
        toast("error", res.error);
        return;
      }

      haptics.confirm();
      toast(
        "success",
        res.message ||
          (selectedSupervisor
            ? `Assigned ${selectedSupervisor.label} as supervisor for ${user.full_name}.`
            : `Removed reporting supervisor for ${user.full_name}.`)
      );

      const supEntry = selectedSupervisor
        ? {
            id: selectedSupervisor.value,
            full_name: selectedSupervisor.label,
            email: selectedSupervisor.email ?? null,
            phone: selectedSupervisor.phone ?? null,
          }
        : null;

      onSuccess?.({
        supervisor_id: supEntry?.id ?? null,
        supervisor_ids: supEntry ? [supEntry.id] : [],
        supervisor: supEntry,
        supervisors: supEntry ? [supEntry] : [],
      });
      onClose();
    } catch (err: unknown) {
      haptics.reject();
      const msg = err instanceof Error ? err.message : "Failed to update reporting supervisor.";
      setSubmitError(msg);
      toast("error", msg);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [isSaving, selectedId, user.id, user.full_name, selectedSupervisor, toast, onSuccess, onClose]);

  return (
    <AssignmentDialog
      open={isOpen}
      onClose={onClose}
      title="Assign Reporting Supervisor"
      description="Designate organizational line manager & reporting supervisor"
      size="md"
      targetEntity={{
        type: "operator",
        title: user.full_name,
        code: user.employee_id || user.id.slice(0, 8),
        subtitle: (user.role || "operator").toUpperCase(),
        statusBadge: (user.status || "active").toUpperCase(),
      }}
      footer={
        <AssignmentActions
          onCancel={onClose}
          onSubmit={handleSave}
          isSaving={isSaving}
          isDirty={hasUnsavedChanges}
          showDirtyNotice={hasUnsavedChanges}
          disabled={isSaving || !hasUnsavedChanges}
          submitLabel={isSaving ? "Saving Supervisor..." : "Save Supervisor"}
          cancelLabel="Cancel"
          errorMessage={submitError}
        />
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] px-3 py-2.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
          <div className="min-w-0">
            <span className="text-[11px] font-medium text-[var(--color-mute)]">Selected: </span>
            <span className="font-semibold text-[var(--color-ink)]">
              {selectedSupervisor ? selectedSupervisor.label : "Unassigned (No supervisor)"}
            </span>
          </div>
        </div>
        {selectedId && (
          <button
            type="button"
            onClick={() => {
              haptics.tap();
              setSelectedId(null);
            }}
            className="inline-flex min-h-[36px] sm:min-h-[28px] items-center gap-1 rounded-md border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-mute)] transition-colors hover:text-[var(--color-ink)] cursor-pointer touch-manipulation"
          >
            <X className="h-3 w-3" />
            Clear
          </button>
        )}
      </div>

      <AssignmentSearch
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Search supervisors by name or role..."
        filteredCount={candidateItems.length}
        totalCount={eligibleSupervisors.length}
      />

      <AssignmentSelectableList
        items={candidateItems}
        selectedIds={selectedId ? [selectedId] : []}
        onSelect={handleSelectCandidate}
        isMultiSelect={false}
        emptyMessage="No active supervisors match your search criteria."
        listMaxHeight="max-h-[300px]"
      />
    </AssignmentDialog>
  );
}

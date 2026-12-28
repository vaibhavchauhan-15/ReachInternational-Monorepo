"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Search,
  Truck,
  Check,
  AlertTriangle,
  MapPin,
  RefreshCw,
  X,
  Building2,
} from "lucide-react";
import {
  Modal,
  Button,
  SearchableSelect,
  Skeleton,
  EmptyState,
  MotionCollapse,
  ConfirmationDialog,
  useToast,
} from "@/components/ui";
import { assignMachinesToClientAction } from "@/app/actions/machines";
import { formatSiteDropdownLabel, filterItemsBySearch } from "@reachinternational/utils";
import type { ClientMachineItem, ClientSite } from "@/lib/data/clients";

export interface AssignableMachineCandidate {
  id: string;
  machine_id: string;
  model: string;
  serial_number: string | null;
  status: string;
  health_status: string;
  client_id: string | null;
  client_name: string | null;
}

export interface AssignClientMachineModalProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: string;
  clientName: string;
  clientCode?: string;
  initialSites?: ClientSite[];
  assignedMachineIds?: string[];
  onSuccess: (assignedMachines: ClientMachineItem[]) => void;
}

type MachineScopeFilter = "available" | "all";

function extractMachineSearchFields(m: AssignableMachineCandidate) {
  return [m.machine_id, m.model, m.serial_number, m.client_name, m.status, m.health_status];
}

function getHealthBadge(healthStatus?: string | null): {
  label: string;
  className: string;
} | null {
  switch (healthStatus) {
    case "breakdown":
      return {
        label: "Breakdown",
        className:
          "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
      };
    case "under_maintenance":
      return {
        label: "Maintenance",
        className:
          "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
      };
    case "spare":
      return {
        label: "Spare",
        className:
          "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/25",
      };
    default:
      return null;
  }
}

export function AssignClientMachineModal({
  isOpen,
  onClose,
  clientId,
  clientName,
  clientCode,
  initialSites = [],
  assignedMachineIds = [],
  onSuccess,
}: AssignClientMachineModalProps) {
  const { toast } = useToast();

  const activeSites = useMemo(
    () => (initialSites || []).filter((s) => s.status === "active" || !s.status),
    [initialSites]
  );

  const defaultSiteId = useMemo(() => {
    if (activeSites.length === 0) return "";
    if (activeSites.length === 1) return activeSites[0].id;
    const def = activeSites.find((s) => s.is_default || s.site_code?.endsWith("-S00"));
    return def?.id || "";
  }, [activeSites]);

  const [machines, setMachines] = useState<AssignableMachineCandidate[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<MachineScopeFilter>("available");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [siteId, setSiteId] = useState<string>(defaultSiteId);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingTransferConfirm, setPendingTransferConfirm] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const fetchAssignableMachines = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setFetchError(null);
    try {
      const res = await fetch("/api/machines/assignable?limit=1000&nocache=1", {
        method: "GET",
        credentials: "same-origin",
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to load fleet equipment.");
      }
      if (!controller.signal.aborted) {
        setMachines(Array.isArray(json?.machines) ? json.machines : []);
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === "AbortError") return;
      const msg = err instanceof Error ? err.message : "Failed to load fleet equipment.";
      setFetchError(msg);
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      return;
    }
    setScopeFilter("available");
    setSearchQuery("");
    setSelectedIds([]);
    setSiteId(defaultSiteId);
    setSubmitError(null);
    setPendingTransferConfirm(false);
    fetchAssignableMachines();

    return () => {
      abortRef.current?.abort();
    };
  }, [isOpen, defaultSiteId, fetchAssignableMachines]);

  const alreadyAssignedSet = useMemo(
    () => new Set(assignedMachineIds),
    [assignedMachineIds]
  );

  const availableCount = useMemo(
    () =>
      machines.filter(
        (m) => !m.client_id && !alreadyAssignedSet.has(m.id)
      ).length,
    [machines, alreadyAssignedSet]
  );

  const scopedMachines = useMemo(() => {
    const base =
      scopeFilter === "available"
        ? machines.filter((m) => !m.client_id && !alreadyAssignedSet.has(m.id))
        : machines;
    if (!searchQuery.trim()) return base;
    return filterItemsBySearch(base, searchQuery, extractMachineSearchFields);
  }, [machines, scopeFilter, searchQuery, alreadyAssignedSet]);

  const selectedMachineMap = useMemo(() => {
    const byId = new Map(machines.map((m) => [m.id, m]));
    return selectedIds
      .map((id) => byId.get(id))
      .filter((m): m is AssignableMachineCandidate => Boolean(m));
  }, [machines, selectedIds]);

  const transferMachines = useMemo(
    () =>
      selectedMachineMap.filter(
        (m) => Boolean(m.client_id) && m.client_id !== clientId
      ),
    [selectedMachineMap, clientId]
  );

  const toggleMachine = useCallback(
    (machine: AssignableMachineCandidate) => {
      if (isSubmitting) return;
      if (machine.client_id === clientId || alreadyAssignedSet.has(machine.id)) return;
      setSubmitError(null);
      setSelectedIds((prev) =>
        prev.includes(machine.id)
          ? prev.filter((id) => id !== machine.id)
          : prev.length >= 50
          ? prev
          : [...prev, machine.id]
      );
    },
    [clientId, alreadyAssignedSet, isSubmitting]
  );

  const executeAssign = useCallback(async () => {
    if (selectedIds.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const resolvedSiteId =
        activeSites.length === 1
          ? activeSites[0].id
          : siteId || null;

      const res = await assignMachinesToClientAction({
        clientId,
        machineIds: selectedIds,
        siteId: resolvedSiteId,
      });

      if (res.error) {
        setSubmitError(res.error);
        toast("error", "Assignment Failed", res.error);
        return;
      }

      const assigned = (res.assignedMachines || []) as ClientMachineItem[];
      const count = assigned.length || selectedIds.length;
      toast(
        "success",
        count === 1 ? "Machine Assigned" : `${count} Machines Assigned`,
        count === 1
          ? `${assigned[0]?.machine_id || "Machine"} deployed to ${clientName}.`
          : `${count} equipment units deployed to ${clientName}.`
      );
      setPendingTransferConfirm(false);
      onSuccess(assigned);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to assign machine(s).";
      setSubmitError(msg);
      toast("error", "Assignment Failed", msg);
    } finally {
      setIsSubmitting(false);
    }
  }, [selectedIds, isSubmitting, activeSites, siteId, clientId, clientName, toast, onSuccess, onClose]);

  const handleSubmitClick = useCallback(() => {
    if (selectedIds.length === 0 || isSubmitting) return;
    if (transferMachines.length > 0) {
      setPendingTransferConfirm(true);
      return;
    }
    executeAssign();
  }, [selectedIds.length, isSubmitting, transferMachines.length, executeAssign]);

  return (
    <>
      <Modal
        open={isOpen && !pendingTransferConfirm}
        onClose={onClose}
        preventClose={isSubmitting}
        title="Assign Machine to Client"
        description={
          <span className="inline-flex items-center gap-1.5 flex-wrap">
            <span>Deploy fleet equipment directly to</span>
            <strong className="font-semibold text-[var(--color-ink)]">{clientName}</strong>
            {clientCode && (
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--color-hairline-soft-surface)] border border-[var(--color-hairline)] text-sky-700 dark:text-sky-400 font-bold">
                {clientCode}
              </span>
            )}
          </span>
        }
        size="lg"
        footer={
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 w-full">
            <div className="text-xs text-[var(--color-mute)] flex items-center gap-2">
              <Truck className="h-3.5 w-3.5 text-sky-700 dark:text-sky-400 shrink-0" />
              <span>
                {selectedIds.length === 0
                  ? "Select one or more machines to assign"
                  : `${selectedIds.length} ${selectedIds.length === 1 ? "unit" : "units"} selected → Status: RENTED`}
              </span>
            </div>

            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 w-full sm:w-auto sm:flex sm:items-center sm:gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={isSubmitting}
                className="w-full sm:w-auto h-11 min-h-[44px] px-2.5 sm:px-4 text-xs sm:text-sm font-medium justify-center"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                loading={isSubmitting}
                disabled={selectedIds.length === 0 || isSubmitting}
                onClick={handleSubmitClick}
                className="w-full sm:w-auto h-11 min-h-[44px] px-2.5 sm:px-4 text-xs sm:text-sm font-semibold justify-center whitespace-nowrap"
              >
                {selectedIds.length > 1
                  ? `Assign ${selectedIds.length} Machines`
                  : "Assign Machine"}
              </Button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Deployment Site Selector / Notice */}
          {activeSites.length > 1 ? (
            <div className="space-y-1.5">
              <SearchableSelect
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Deployment Site</span>
                  </span>
                }
                options={[
                  { value: "", label: "No specific site (Client-wide)" },
                  ...activeSites.map((s) => ({
                    value: s.id,
                    label: formatSiteDropdownLabel(s),
                    description: [s.street, s.city, s.district, s.state_name]
                      .filter(Boolean)
                      .join(", "),
                  })),
                ]}
                value={siteId}
                onChange={(val) => setSiteId(val || "")}
                placeholder="Select deployment site..."
                disabled={isSubmitting}
              />
            </div>
          ) : activeSites.length === 1 ? (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-hairline-soft-surface)]/50 text-xs text-[var(--color-ink)]">
              <MapPin className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="truncate">
                Deployment Site:{" "}
                <strong className="font-semibold">{activeSites[0].site_name}</strong>{" "}
                <span className="font-mono text-[11px] text-[var(--color-mute)]">
                  ({activeSites[0].site_code})
                </span>
              </span>
            </div>
          ) : null}

          {/* Scope Tabs + Search Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div
              className="inline-flex items-center p-1 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] shrink-0"
              role="group"
              aria-label="Filter machinery availability"
            >
              <button
                type="button"
                onClick={() => setScopeFilter("available")}
                className={`min-h-[36px] sm:min-h-[32px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  scopeFilter === "available"
                    ? "bg-[var(--color-ink)] text-[var(--color-canvas)] shadow-2xs"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                }`}
              >
                Available ({availableCount})
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter("all")}
                className={`min-h-[36px] sm:min-h-[32px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  scopeFilter === "all"
                    ? "bg-[var(--color-ink)] text-[var(--color-canvas)] shadow-2xs"
                    : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
                }`}
              >
                All Fleet ({machines.length})
              </button>
            </div>

            <div className="relative flex-1 min-w-0">
              <Search
                className="h-4 w-4 text-[var(--color-mute)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by machine ID, model, serial no..."
                aria-label="Search fleet machinery"
                className="w-full h-10 sm:h-9 pl-9 pr-8 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-xs sm:text-sm text-[var(--color-ink)] placeholder:text-[var(--color-mute)] focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--color-mute)] hover:text-[var(--color-ink)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Machine Selection List */}
          <div
            role="region"
            aria-label="Assignable fleet machinery"
            tabIndex={0}
            className="max-h-[38dvh] sm:max-h-[340px] overflow-y-auto rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] p-2 space-y-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            {isLoading ? (
              <div className="space-y-1.5" aria-busy="true" aria-label="Loading fleet equipment">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-lg border border-[var(--color-hairline)] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <Skeleton className="h-5 w-5 rounded shrink-0" />
                      <div className="space-y-1.5 flex-1">
                        <Skeleton className="h-3.5 w-32 rounded" />
                        <Skeleton className="h-3 w-48 max-w-full rounded" />
                      </div>
                    </div>
                    <Skeleton className="h-5 w-20 rounded-full shrink-0" />
                  </div>
                ))}
              </div>
            ) : fetchError ? (
              <div className="py-8 px-4 text-center space-y-3">
                <AlertTriangle className="h-6 w-6 text-rose-500 mx-auto" />
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {fetchError}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={fetchAssignableMachines}
                  className="min-h-[40px] gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </Button>
              </div>
            ) : scopedMachines.length === 0 ? (
              <EmptyState
                compact
                className="py-4 sm:py-6"
                variant={searchQuery ? "no-results" : "empty"}
                title={
                  searchQuery
                    ? "No Matching Machinery"
                    : scopeFilter === "available"
                    ? "No Available Machines"
                    : "No Fleet Machines Found"
                }
                description={
                  searchQuery
                    ? `No equipment units matched "${searchQuery}".`
                    : scopeFilter === "available"
                    ? "All non-decommissioned machines are currently rented. Switch to All Fleet to transfer a unit."
                    : "No assignable machines are available in the directory."
                }
                actionLabel={
                  !searchQuery && scopeFilter === "available" && machines.length > 0
                    ? "View All Fleet"
                    : undefined
                }
                onAction={
                  !searchQuery && scopeFilter === "available" && machines.length > 0
                    ? () => setScopeFilter("all")
                    : undefined
                }
              />
            ) : (
              scopedMachines.map((m) => {
                const isAlreadyHere =
                  m.client_id === clientId || alreadyAssignedSet.has(m.id);
                const isSelected = selectedIds.includes(m.id);
                const isAtOtherClient = Boolean(m.client_id) && m.client_id !== clientId;
                const healthBadge = getHealthBadge(m.health_status);

                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isAlreadyHere || isSubmitting}
                    onClick={() => toggleMachine(m)}
                    aria-pressed={isSelected}
                    className={`w-full min-h-[52px] px-3 py-2.5 rounded-lg border text-left transition-all flex items-center justify-between gap-3 ${
                      isAlreadyHere
                        ? "opacity-55 cursor-not-allowed border-[var(--color-hairline)] bg-[var(--color-hairline-soft-surface)]/40"
                        : isSelected
                        ? "border-sky-500 bg-sky-500/8 dark:bg-sky-500/12 ring-1 ring-sky-500/30 cursor-pointer"
                        : "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] hover:border-neutral-400 dark:hover:border-neutral-600 cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span
                        className={`h-5 w-5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          isAlreadyHere
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                            : isSelected
                            ? "bg-sky-600 border-sky-600 text-white"
                            : "border-neutral-300 dark:border-neutral-600 bg-[var(--color-canvas)]"
                        }`}
                      >
                        {(isSelected || isAlreadyHere) && (
                          <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-sky-600 dark:text-sky-400">
                            {m.machine_id}
                          </span>
                          <span className="text-xs font-semibold text-[var(--color-ink)] truncate">
                            {m.model || "Equipment"}
                          </span>
                          {healthBadge && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${healthBadge.className}`}
                            >
                              {healthBadge.label}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[var(--color-mute)] font-mono mt-0.5 truncate">
                          <span>S/N: {m.serial_number || "—"}</span>
                          {isAtOtherClient && m.client_name && (
                            <span className="font-sans text-amber-700 dark:text-amber-300 truncate">
                              • Currently at {m.client_name}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {isAlreadyHere ? (
                        <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          Assigned
                        </span>
                      ) : isAtOtherClient ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                          <Building2 className="h-2.5 w-2.5" />
                          Rented
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                          Available
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Transfer Warning (Smooth MotionCollapse) */}
          <MotionCollapse open={transferMachines.length > 0}>
            <div
              role="status"
              className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200"
            >
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  Transferring {transferMachines.length}{" "}
                  {transferMachines.length === 1 ? "machine" : "machines"} from existing client
                </p>
                <p className="text-[11px] opacity-90">
                  {transferMachines
                    .slice(0, 3)
                    .map((m) => `${m.machine_id} (${m.client_name || "Another Client"})`)
                    .join(", ")}
                  {transferMachines.length > 3 ? ` +${transferMachines.length - 3} more` : ""} will
                  be reassigned to {clientName}.
                </p>
              </div>
            </div>
          </MotionCollapse>

          {/* Submit Error (Smooth MotionCollapse) */}
          <MotionCollapse open={Boolean(submitError)}>
            <div
              role="alert"
              className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          </MotionCollapse>
        </div>
      </Modal>

      <ConfirmationDialog
        isOpen={pendingTransferConfirm}
        onClose={() => setPendingTransferConfirm(false)}
        onConfirm={executeAssign}
        title="Transfer Assigned Machinery?"
        description={
          transferMachines.length === 1
            ? `${transferMachines[0].machine_id} is currently assigned to ${transferMachines[0].client_name || "another client"}. Confirming will move it to ${clientName}.`
            : `${transferMachines.length} selected machines are currently assigned to other clients. Confirming will transfer them to ${clientName}.`
        }
        confirmLabel="Transfer & Assign"
        cancelLabel="Back"
        variant="warning"
        loading={isSubmitting}
      />
    </>
  );
}

"use client";

import React, { useMemo } from "react";
import { Building2, MapPin, Truck, CheckCircle2, ChevronDown } from "lucide-react";
import type { OperatorEntryContext } from "@reachinternational/types";
import { MachineSelect, type MachineSelectItem } from "@/components/ui/MachineSelect";

interface OperatorMachineInfoProps {
  machine: OperatorEntryContext["machine"];
  assignedMachine?: OperatorEntryContext["assigned_machine"];
  client: OperatorEntryContext["client"];
  operator?: OperatorEntryContext["operator"];
  siteMachines?: OperatorEntryContext["site_machines"];
  onSelectMachine?: (machineId: string) => void;
  isLoading?: boolean;
}

export function OperatorMachineInfo({
  machine,
  assignedMachine,
  client,
  siteMachines = [],
  onSelectMachine,
  isLoading = false,
}: OperatorMachineInfoProps) {
  const isAssignedSelected = Boolean(
    machine?.id && assignedMachine?.id && machine.id === assignedMachine.id
  );

  // Filter machines strictly to equipment deployed / rented at this worksite (plus formal assignment)
  const machineOptions: MachineSelectItem[] = useMemo(() => {
    const list: any[] = siteMachines && siteMachines.length > 0
      ? siteMachines
      : machine ? [machine] : [];

    // Deduplicate and ensure only site-rented machinery is shown
    const filtered = list.filter(
      (m: any) => (m.status === "rented" || (assignedMachine?.id && m.id === assignedMachine.id))
    );

    // If active machine is selected but somehow missing from siteMachines list, include it
    if (machine?.id && !filtered.some((m: any) => m.id === machine.id)) {
      filtered.unshift({
        id: machine.id,
        machine_id: machine.machine_id,
        model: machine.model,
        serial_number: machine.serial_number,
        hour_meter: (machine as any).hour_meter,
        status: (machine as any).status || "rented",
        site_id: machine.site_id,
        client_id: machine.client_id,
      });
    }

    return filtered.map((m: any) => {
      const isAssigned = Boolean(assignedMachine?.id && m.id === assignedMachine.id);
      return {
        id: m.id,
        machine_id: m.machine_id,
        machine_code: m.machine_id,
        machine_name: m.model ? `${m.model} (${m.machine_id})${isAssigned ? " • Assigned" : ""}` : m.machine_id,
        model: m.model,
        serial_number: m.serial_number,
        status: m.status || "rented",
        client_name: m.client_name || client?.company_name,
        site_name: m.site_name || client?.site,
        city: m.site_city || (client as any)?.city,
        is_assigned: isAssigned,
      };
    });
  }, [siteMachines, machine, assignedMachine, client]);

  return (
    <div className="p-3.5 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 space-y-3">
      {/* Header with section title and assigned status badge */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-[var(--color-mute)] font-mono">
          Operated Equipment &amp; Site Fleet
        </span>
        {isAssignedSelected ? (
          <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-sky-600 dark:text-sky-400 bg-sky-500/10 border border-sky-500/20 px-2 py-0.5 rounded-full font-mono">
            <CheckCircle2 className="h-3 w-3" />
            Assigned Equipment
          </span>
        ) : machine ? (
          <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full font-mono">
            Site Equipment (Unassigned)
          </span>
        ) : null}
      </div>

      {/* Grid: Left Column is Machine & Dropdown Selection; Right Column is Client & Site Card */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4 pt-1">
        {/* Machine Card with Integrated Searchable Dropdown */}
        <div className="p-3 sm:p-3.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] space-y-2.5 shadow-2xs">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                <Truck className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-mono text-[var(--color-mute)] uppercase tracking-wider block">
                  Operated Equipment
                </span>
                <h3 className="text-xs sm:text-sm font-bold text-[var(--color-ink)] truncate leading-tight">
                  {machine?.model ? `${machine.model} (${machine.machine_id})` : machine?.machine_id || "No Machine"}
                </h3>
              </div>
            </div>
            {isAssignedSelected && (
              <span className="text-[9.5px] font-mono text-sky-600 dark:text-sky-400 bg-sky-500/10 px-1.5 py-0.5 rounded shrink-0">
                Assigned
              </span>
            )}
          </div>

          {/* Integrated Machine Selection Dropdown (Only site-rented machinery) */}
          {onSelectMachine && (
            <div className="pt-0.5 space-y-1">
              <MachineSelect
                machines={machineOptions}
                value={machine?.id || ""}
                onChange={(mId) => {
                  if (mId && mId !== "all") {
                    onSelectMachine(mId);
                  }
                }}
                label={null}
                placeholder={isLoading ? "Loading site machinery..." : "Switch machine (site fleet)..."}
                disabled={isLoading || machineOptions.length === 0}
                required
                compact
                count={machineOptions.length}
              />
              <p className="text-[9.5px] sm:text-[10px] text-[var(--color-mute)] font-mono leading-tight">
                {machineOptions.length > 1
                  ? `${machineOptions.length} machines rented at this worksite.`
                  : "Showing machinery rented at your worksite."}
              </p>
            </div>
          )}

          {/* Metadata badges: S/N and Current Hour Meter */}
          {machine && (
            <div className="flex items-center gap-2 pt-1 border-t border-[var(--color-hairline)] text-[10px] font-mono text-[var(--color-mute)]">
              <span>S/N: {machine.serial_number || "—"}</span>
              {(machine as any).hour_meter !== undefined && (machine as any).hour_meter !== null && (
                <>
                  <span>•</span>
                  <span>Meter: {Number((machine as any).hour_meter).toFixed(1)}h</span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Client & Worksite Location Card */}
        <div className="p-3 sm:p-3.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] flex flex-col justify-between shadow-2xs">
          <div className="flex items-start gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
              <Building2 className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-[10px] font-mono text-[var(--color-mute)] uppercase tracking-wider block">
                Deployed Client &amp; Site
              </span>
              <h3 className="text-xs sm:text-sm font-bold text-[var(--color-ink)] truncate leading-tight">
                {client?.company_name || "Internal Yard / Unassigned"}
              </h3>
              <div className="flex items-start gap-1 mt-1 text-[11px] text-[var(--color-mute)]">
                <MapPin className="h-3 w-3 shrink-0 text-rose-500 mt-0.5" />
                <span className="break-words leading-tight" title={client?.site || "Base Yard"}>
                  {client?.site || "Base Yard"}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-2 mt-2 border-t border-[var(--color-hairline)] flex items-center justify-between text-[10px] font-mono text-[var(--color-mute)]">
            <span>Site Status: Active Deployment</span>
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">Verified Rented</span>
          </div>
        </div>
      </div>
    </div>
  );
}

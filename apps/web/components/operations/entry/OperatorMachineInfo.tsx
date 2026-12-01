"use client";

import React, { useMemo } from "react";
import { Building2 } from "lucide-react";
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
  const effectiveMachine = machine || assignedMachine || null;

  // Scope machines to equipment deployed/rented at this worksite (plus formal assignment)
  const machineOptions: MachineSelectItem[] = useMemo(() => {
    const list: any[] =
      siteMachines && siteMachines.length > 0
        ? siteMachines
        : effectiveMachine
        ? [effectiveMachine]
        : [];

    const filtered = list.filter(
      (m: any) =>
        (m.status === "rented" && Boolean(m.client_id)) ||
        (assignedMachine?.id && m.id === assignedMachine.id)
    );

    if (
      effectiveMachine?.id &&
      !filtered.some((m: any) => m.id === effectiveMachine.id) &&
      (((effectiveMachine as any).status === "rented" && Boolean((effectiveMachine as any).client_id)) ||
        (assignedMachine?.id && effectiveMachine.id === assignedMachine.id))
    ) {
      filtered.unshift({
        id: effectiveMachine.id,
        machine_id: effectiveMachine.machine_id,
        model: effectiveMachine.model,
        serial_number: effectiveMachine.serial_number,
        hour_meter: (effectiveMachine as any).hour_meter,
        status: (effectiveMachine as any).status || "rented",
        site_id: (effectiveMachine as any).site_id,
        client_id: (effectiveMachine as any).client_id,
      });
    }

    return filtered.map((m: any) => ({
      id: m.id,
      machine_id: m.machine_id,
      machine_code: m.machine_id,
      machine_name: m.model || m.machine_id,
      model: m.model,
      serial_number: m.serial_number,
      status: m.status || "rented",
      client_name: m.client_name || client?.company_name,
      site_name: m.site_name || client?.site,
      city: m.site_city || (client as any)?.city,
    }));
  }, [siteMachines, effectiveMachine, assignedMachine, client]);

  const selectedMachineItem = useMemo(() => {
    const activeId = effectiveMachine?.id || assignedMachine?.id;
    return machineOptions.find((m) => m.id === activeId) || null;
  }, [machineOptions, effectiveMachine?.id, assignedMachine?.id]);

  const selectedClientName =
    selectedMachineItem?.client_name ||
    (effectiveMachine as any)?.client_name ||
    client?.company_name ||
    null;

  return (
    <div className="p-3.5 sm:p-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 space-y-2.5 transition-colors">
      {/* Header: Section Label + Selected Machine's Client Name */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-[var(--color-mute)] font-mono">
          Select Machine
        </span>

        {selectedClientName && (
          <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-[var(--color-ink)] bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] px-2.5 py-0.5 rounded-full max-w-full">
            <Building2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="truncate">{selectedClientName}</span>
          </span>
        )}
      </div>

      {/* Reusable MachineSelect showing Model, Machine ID, and Serial Number */}
      {onSelectMachine && (
        <MachineSelect
          machines={machineOptions}
          value={effectiveMachine?.id || assignedMachine?.id || ""}
          onChange={(mId) => {
            if (mId && mId !== "all") {
              onSelectMachine(mId);
            }
          }}
          label={null}
          placeholder={isLoading ? "Loading site machinery..." : "Select machine..."}
          disabled={isLoading || machineOptions.length === 0}
          required
          compact={false}
          showClientMeta={false}
          count={machineOptions.length}
        />
      )}
    </div>
  );
}

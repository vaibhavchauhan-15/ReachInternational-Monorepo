"use client";

import React, { useMemo } from "react";
import { Building2, Lock } from "lucide-react";
import type { OperatorEntryContext } from "@reachinternational/types";
import { MachineSelect, type MachineSelectItem } from "@/components/ui/MachineSelect";

interface OperatorMachineInfoProps {
  machine: OperatorEntryContext["machine"];
  assignedMachine?: OperatorEntryContext["assigned_machine"];
  client: OperatorEntryContext["client"];
  operator?: OperatorEntryContext["operator"];
  siteMachines?: OperatorEntryContext["site_machines"];
  assignedMachines?: OperatorEntryContext["assigned_machines"];
  machineType?: "fixed" | "variable";
  isLocked?: boolean;
  lockReason?: string | null;
  onSelectMachine?: (machineId: string) => void;
  isLoading?: boolean;
}

export function OperatorMachineInfo({
  machine,
  assignedMachine,
  client,
  siteMachines = [],
  assignedMachines = [],
  machineType = "fixed",
  isLocked = false,
  lockReason,
  onSelectMachine,
  isLoading = false,
}: OperatorMachineInfoProps) {
  const effectiveMachine = machine || assignedMachine || null;

  // Scope machines strictly by client operating model (Fixed Machine vs Variable Machine)
  const machineOptions: MachineSelectItem[] = useMemo(() => {
    const baseList: any[] =
      siteMachines && siteMachines.length > 0
        ? siteMachines
        : effectiveMachine
        ? [effectiveMachine]
        : [];

    const assignedIdSet = new Set(
      [
        ...(assignedMachines || []).map((am) => am.id),
        ...(assignedMachine?.id ? [assignedMachine.id] : []),
      ].filter(Boolean)
    );

    const filtered = baseList.filter((m: any) => {
      if (machineType === "fixed" && assignedIdSet.size > 0) {
        return assignedIdSet.has(m.id);
      }
      return (
        (m.status === "rented" && Boolean(m.client_id)) ||
        assignedIdSet.has(m.id)
      );
    });

    if (
      effectiveMachine?.id &&
      !filtered.some((m: any) => m.id === effectiveMachine.id) &&
      (machineType !== "fixed" || assignedIdSet.size === 0 || assignedIdSet.has(effectiveMachine.id))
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
  }, [siteMachines, assignedMachines, effectiveMachine, assignedMachine, client, machineType]);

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
      {/* Header: Section Label + Machine Allocation Badge & Client */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] sm:text-[11px] font-bold tracking-wider uppercase text-[var(--color-mute)] font-mono">
            {isLocked ? "Assigned Machine (Locked)" : "Select Machine"}
          </span>
          {isLocked ? (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-[var(--color-canvas-elevated)] border border-[var(--color-hairline)] px-2 py-0.5 text-[10px] font-mono font-semibold text-[var(--color-mute)]"
              title={lockReason || "Fixed-machine clients lock selection to assigned equipment."}
            >
              <Lock className="h-2.5 w-2.5 shrink-0 text-[var(--color-mute)]" />
              <span>Fixed M/C</span>
            </span>
          ) : machineType === "variable" ? (
            <span className="inline-flex items-center rounded-full bg-sky-500/10 border border-sky-500/20 px-2 py-0.5 text-[10px] font-mono font-semibold text-sky-700 dark:text-sky-300">
              Client Fleet
            </span>
          ) : null}
        </div>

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
            if (!isLocked && mId && mId !== "all") {
              onSelectMachine(mId);
            }
          }}
          label={null}
          placeholder={isLoading ? "Loading site machinery..." : "Select machine..."}
          disabled={isLoading || isLocked || machineOptions.length === 0}
          required
          compact={false}
          showClientMeta={false}
          count={machineOptions.length}
        />
      )}

      {isLocked && lockReason && (
        <p className="text-[11px] text-[var(--color-mute)] flex items-center gap-1.5">
          <Lock className="h-3 w-3 shrink-0" />
          <span>{lockReason}</span>
        </p>
      )}
    </div>
  );
}

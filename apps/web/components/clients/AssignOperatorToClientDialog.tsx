"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Clock, Loader2, UserCheck } from "lucide-react";
import { AssignmentDialog } from "@/components/assignments/AssignmentDialog";
import { AssignmentActions } from "@/components/assignments/AssignmentActions";
import { ConfirmationDialog } from "@/components/ui/ConfirmationDialog";
import { UserSelect, type UserSelectItem } from "@/components/ui/UserSelect";
import { Select } from "@/components/ui/Select";
import { useToast } from "@/components/ui/Toast";
import {
  assignClientOperatorAction,
  getAvailableOperatorsAction,
} from "@/app/actions/client-operators";
import { getClientShiftCodesAction } from "@/app/actions/clients";
import type { CandidateOperatorItem, ClientOperatorItem } from "@/lib/data/clients";
import type { ClientShiftCode } from "@reachinternational/types";
import { formatEmployeeId } from "@reachinternational/utils";

export interface AssignOperatorToClientDialogProps {
  isOpen: boolean;
  onClose: () => void;
  clientId: string;
  clientName: string;
  clientShiftType?: "fixed" | "variable" | null;
  clientMachineType?: "fixed" | "variable" | null;
  onSuccess: (newAssignment: ClientOperatorItem) => void;
  onError?: (errorMessage: string) => void;
}

export function AssignOperatorToClientDialog({
  isOpen,
  onClose,
  clientId,
  clientName,
  clientShiftType = "fixed",
  clientMachineType = "fixed",
  onSuccess,
  onError,
}: AssignOperatorToClientDialogProps) {
  const { toast } = useToast();

  const [candidates, setCandidates] = useState<CandidateOperatorItem[]>([]);
  const [shiftCodes, setShiftCodes] = useState<ClientShiftCode[]>([]);
  const [selectedOperatorId, setSelectedOperatorId] = useState("");
  const [selectedShiftCode, setSelectedShiftCode] = useState("");
  const [shiftStartTime, setShiftStartTime] = useState("");
  const [shiftEndTime, setShiftEndTime] = useState("");
  const [notes, setNotes] = useState("");
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const isLoadingCandidates = isOpen && Boolean(clientId) && loadedFor !== clientId;
  const isLoadingShifts = isLoadingCandidates;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pendingReassignConfirm, setPendingReassignConfirm] = useState<{
    operatorId: string;
    operatorName: string;
    existingClientName: string;
    machineCodes: string[];
  } | null>(null);

  useEffect(() => {
    if (!isOpen || !clientId) return;

    let mounted = true;

    const load = async () => {
      try {
        const operators = await getAvailableOperatorsAction(clientId);
        if (!mounted) return;
        setCandidates(operators || []);
        setFetchError(null);
      } catch (err: unknown) {
        if (mounted) {
          setFetchError(err instanceof Error ? err.message : "Failed to load eligible operators.");
        }
      }

      let resolvedShifts: ClientShiftCode[] = [];
      try {
        const res = await getClientShiftCodesAction(clientId);
        if (!mounted) return;
        resolvedShifts = res.success ? ((res.data || []) as ClientShiftCode[]) : [];
        setShiftCodes(resolvedShifts);
      } catch {
        if (mounted) setShiftCodes([]);
      }

      if (!mounted) return;
      setSubmitError(null);
      setSelectedOperatorId("");
      if (clientShiftType !== "variable" && resolvedShifts.length > 0) {
        const firstShift = resolvedShifts[0];
        setSelectedShiftCode(firstShift.code);
        setShiftStartTime(firstShift.start_time || "");
        setShiftEndTime(firstShift.end_time || "");
      } else {
        setSelectedShiftCode("");
        setShiftStartTime("");
        setShiftEndTime("");
      }
      setNotes("");
      setLoadedFor(clientId);
    };

    load();

    return () => {
      mounted = false;
    };
  }, [isOpen, clientId]);

  const operatorUsers: UserSelectItem[] = useMemo(() => {
    return candidates.map((c, index) => {
      const empId = c.employee_id
        ? formatEmployeeId(c.employee_id)
        : `EMP-${String(index + 1).padStart(3, "0")}`;
      const hasOtherClient = Boolean(c.assigned_client_id && c.assigned_client_id !== clientId);
      const machineSuffix =
        c.assigned_machines && c.assigned_machines.length > 0
          ? ` (${c.assigned_machines.join(", ")})`
          : "";
      return {
        id: c.id,
        full_name: c.full_name || "Operator",
        name: c.full_name,
        employee_id: empId,
        emp_id: empId,
        phone: c.phone || null,
        email: c.email || null,
        role: "operator",
        status: "active",
        badge: hasOtherClient ? `On ${c.assigned_client_name || "Other Client"}` : "Eligible",
        badgeVariant: hasOtherClient ? "warning" : "success",
        subtitle: hasOtherClient
          ? `Currently assigned to ${c.assigned_client_name || "another client"}${machineSuffix} — reassigning unassigns older client`
          : "Available (Unassigned)",
      };
    });
  }, [candidates, clientId]);

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.id === selectedOperatorId) || null,
    [candidates, selectedOperatorId]
  );

  const selectedHasOtherClient = Boolean(
    selectedCandidate?.assigned_client_id && selectedCandidate.assigned_client_id !== clientId
  );

  const shiftOptions = useMemo(() => {
    if (shiftCodes.length === 0) {
      return [{ value: "S1", label: "S1 • Default Fixed Shift (06:00 – 14:00)" }];
    }
    return shiftCodes.map((shift) => ({
      value: shift.code,
      label: `${shift.code} • ${shift.start_time?.slice(0, 5)} – ${shift.end_time?.slice(0, 5)}`,
    }));
  }, [shiftCodes]);

  const handleShiftChange = useCallback(
    (value: string) => {
      setSelectedShiftCode(value);
      setSubmitError(null);
      const shift = shiftCodes.find((s) => s.code === value);
      setShiftStartTime(shift?.start_time || "");
      setShiftEndTime(shift?.end_time || "");
    },
    [shiftCodes]
  );

  const isButtonDisabled =
    !selectedOperatorId || isSubmitting || candidates.length === 0 || isLoadingCandidates;

  const executeSubmit = useCallback(
    async (unassignOtherClients = false) => {
      if (!selectedOperatorId || isSubmitting) return;

      const candidate = candidates.find((c) => c.id === selectedOperatorId);
      if (!candidate) return;

      setIsSubmitting(true);
      setSubmitError(null);

      try {
        const res = await assignClientOperatorAction({
          clientId,
          operatorId: selectedOperatorId,
          shiftCode: selectedShiftCode || null,
          shiftStartTime: shiftStartTime || null,
          shiftEndTime: shiftEndTime || null,
          notes: notes.trim() || null,
          unassignOtherClients,
        });

        if (res.error) {
          if (res.code === "OPERATOR_OTHER_CLIENT_ASSIGNED" && !unassignOtherClients) {
            setPendingReassignConfirm({
              operatorId: selectedOperatorId,
              operatorName: candidate.full_name || "Operator",
              existingClientName: res.existingClientName || candidate.assigned_client_name || "another client",
              machineCodes: (res.conflictingMachines || []).map((m) => m.machine_code || "").filter(Boolean),
            });
            return;
          }
          setSubmitError(res.error);
          onError?.(res.error);
          toast("error", "Failed to assign operator", res.error);
          return;
        }

        if (res.data) {
          setPendingReassignConfirm(null);
          toast(
            "success",
            "Operator assigned",
            clientMachineType === "variable"
              ? `${candidate.full_name} can now log shifts across operational rented machines of ${clientName}.`
              : `${candidate.full_name} assigned to ${clientName}. Assign specific machine(s) for Fixed Machine logging.`
          );
          onSuccess(res.data);
          onClose();
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to assign operator to client.";
        setSubmitError(msg);
        onError?.(msg);
        toast("error", "Assignment failed", msg);
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      selectedOperatorId,
      isSubmitting,
      candidates,
      clientId,
      clientName,
      selectedShiftCode,
      shiftStartTime,
      shiftEndTime,
      notes,
      onSuccess,
      onError,
      onClose,
      toast,
      clientMachineType,
    ]
  );

  const handleSubmit = useCallback(async () => {
    if (!selectedOperatorId || isSubmitting) return;
    const candidate = candidates.find((c) => c.id === selectedOperatorId);
    if (!candidate) return;

    if (candidate.assigned_client_id && candidate.assigned_client_id !== clientId) {
      setPendingReassignConfirm({
        operatorId: candidate.id,
        operatorName: candidate.full_name || "Operator",
        existingClientName: candidate.assigned_client_name || "another client",
        machineCodes: candidate.assigned_machines || [],
      });
      return;
    }

    await executeSubmit(false);
  }, [selectedOperatorId, isSubmitting, candidates, clientId, executeSubmit]);

  const isVariable = clientShiftType === "variable";

  return (
    <AssignmentDialog
      open={isOpen}
      onClose={onClose}
      title="Assign Client Operator"
      showCodeInHeader={false}
      size="md"
      footer={
        <AssignmentActions
          onCancel={onClose}
          onSubmit={handleSubmit}
          isSaving={isSubmitting}
          isDirty={false}
          showDirtyNotice={false}
          disabled={isButtonDisabled}
          submitLabel={isSubmitting ? "Assigning Operator..." : "Assign Operator"}
          cancelLabel="Cancel"
          errorMessage={submitError}
        />
      }
    >
      {fetchError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{fetchError}</span>
        </div>
      )}

      <div className="space-y-4">
        <div className="rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40 p-3 text-[11px] text-sky-800 dark:text-sky-200 leading-relaxed">
          <p className="font-semibold mb-1">One client at a time</p>
          <p>
            {clientMachineType === "variable"
              ? `An operator can be assigned to only one client. Because ${clientName} uses Variable Machine mode, once assigned here they can log shifts for any operational rented machine of ${clientName}.`
              : `An operator can be assigned to only one client. Because ${clientName} uses Fixed Machine mode, operators can only log on machines explicitly assigned to them.`}
          </p>
        </div>

        {isLoadingCandidates ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-[var(--color-mute)]">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--color-primary)]" />
            <span>Loading eligible active operators...</span>
          </div>
        ) : candidates.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--color-mute)] space-y-1.5 rounded-xl border border-dashed border-[var(--color-hairline)] bg-[var(--color-hairline-soft-surface)]/30 p-3">
            <UserCheck className="h-7 w-7 mx-auto text-emerald-500 mb-1" />
            <p className="font-semibold text-sm text-[var(--color-ink)]">
              No Eligible Operators Available
            </p>
            <p className="max-w-xs mx-auto text-[11px]">
              Every active operator is already assigned to a client. Remove an existing client
              assignment first to free the operator.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--color-ink)] flex items-center justify-between">
                <span>Operator</span>
                <span className="text-[10px] text-[var(--color-mute)] font-normal">
                  {candidates.length} eligible operator{candidates.length === 1 ? "" : "s"}
                </span>
              </label>
              <UserSelect
                users={operatorUsers}
                value={selectedOperatorId}
                onChange={(userId) => {
                  setSelectedOperatorId(userId);
                  setSubmitError(null);
                }}
                placeholder="Search and select operator..."
                disabled={isSubmitting}
                required
              />
              {selectedHasOtherClient && selectedCandidate && (
                <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-2.5 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
                  <strong>Existing Client Assignment:</strong> {selectedCandidate.full_name} is currently assigned to{" "}
                  <strong>{selectedCandidate.assigned_client_name || "another client"}</strong>
                  {selectedCandidate.assigned_machines?.length
                    ? ` (${selectedCandidate.assigned_machines.join(", ")})`
                    : ""}
                  . Assigning here will unassign their older client assignment cleanly.
                </div>
              )}
            </div>

            {isVariable ? (
              <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-canvas)] p-3 text-[11px] text-[var(--color-mute)]">
                This client runs variable hours. The operator will enter the actual start and end
                times when logging any rented machine.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[var(--color-ink)] flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-[var(--color-mute)]" />
                    <span>Assigned Fixed Shift</span>
                  </label>
                  <Select
                    value={selectedShiftCode}
                    onChange={(val) => {
                      const next = typeof val === "string" ? val : val?.target?.value || "";
                      handleShiftChange(next);
                    }}
                    options={shiftOptions}
                    placeholder={isLoadingShifts ? "Loading shift codes..." : "Select fixed shift..."}
                    disabled={isLoadingShifts || isSubmitting}
                  />
                  <p className="text-[11px] text-[var(--color-mute)]">
                    {clientMachineType === "variable"
                      ? "Operators on Variable Machine + Fixed Shift can switch rented equipment while keeping this assigned shift locked."
                      : "Operators on Fixed Shift clients are locked to their supervisor-assigned shift when submitting logs."}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[var(--color-ink)]">Start Time</label>
                    <input
                      type="time"
                      value={shiftStartTime ? shiftStartTime.slice(0, 5) : ""}
                      onChange={(e) => {
                        setShiftStartTime(e.target.value ? `${e.target.value}:00` : "");
                        setSubmitError(null);
                      }}
                      className="w-full min-h-[44px] h-[44px] px-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] font-mono text-sm focus:outline-hidden focus:border-sky-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[var(--color-ink)]">End Time</label>
                    <input
                      type="time"
                      value={shiftEndTime ? shiftEndTime.slice(0, 5) : ""}
                      onChange={(e) => {
                        setShiftEndTime(e.target.value ? `${e.target.value}:00` : "");
                        setSubmitError(null);
                      }}
                      className="w-full min-h-[44px] h-[44px] px-3 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] font-mono text-sm focus:outline-hidden focus:border-sky-500"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--color-ink)]">Notes (optional)</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder="e.g. Roster confirmed by site manager"
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-canvas)] text-[var(--color-ink)] text-xs focus:outline-hidden focus:border-sky-500 resize-none"
              />
            </div>
          </div>
        )}
      </div>

      <ConfirmationDialog
        isOpen={Boolean(pendingReassignConfirm)}
        onClose={() => {
          if (!isSubmitting) setPendingReassignConfirm(null);
        }}
        onConfirm={async () => {
          setPendingReassignConfirm(null);
          await executeSubmit(true);
        }}
        title="Reassign Operator From Current Client?"
        description={
          pendingReassignConfirm
            ? `${pendingReassignConfirm.operatorName} is currently assigned to ${pendingReassignConfirm.existingClientName}${
                pendingReassignConfirm.machineCodes.length > 0
                  ? ` (${pendingReassignConfirm.machineCodes.join(", ")})`
                  : ""
              }. Each operator can only be assigned to one client at a time. Proceed to unassign them from ${pendingReassignConfirm.existingClientName} (preserving all history) and assign to ${clientName}?`
            : ""
        }
        confirmLabel="Proceed & Unassign"
        cancelLabel="Cancel"
        variant="warning"
        loading={isSubmitting}
      />
    </AssignmentDialog>
  );
}

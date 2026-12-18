/**
 * ReachInternational Mobile — Assign Machine to Operator Modal
 *
 * Dedicated operator-centric assignment modal for deploying equipment to an operator.
 * Enforces workforce scheduling invariants:
 * - Maximum 3 active shifts (24h) for the operator across the fleet
 * - Disjoint interval overlap validation across equipment
 * - Equipment selection with Model, Machine ID, S/N, and Client details
 * - Client shift code resolution per selected machinery
 * - TanStack Query cache updates with reliable snapshot rollback
 *
 * Invariants:
 * - Minimum 44px touch targets
 * - Zero raw typography properties in StyleSheet.create
 * - Vercel Geist design tokens and Light/Dark theme synchronization
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  View,
  StyleSheet,
} from 'react-native';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { AssignmentBottomSheet, TargetEntityDetails } from './AssignmentBottomSheet';
import { AssignmentSearchInput } from './AssignmentSearchInput';
import { AssignmentSelectableList, AssignmentCandidateItem } from './AssignmentSelectableList';
import { AssignmentShiftPicker } from './AssignmentShiftPicker';
import {
  AssignmentSelectionSummary,
  SelectedAssignmentSummaryItem,
} from './AssignmentSelectionSummary';
import { AssignmentActionBar } from './AssignmentActionBar';
import { Text } from '../ui/Text';
import { CustomDatePicker, ConfirmDialog } from '../ui';
import { useTheme } from '../ui/ThemeProvider';
import { useToast } from '../ui';
import { haptics } from '../../lib/haptics';
import { supabase } from '../../lib/supabase';
import { broadcastMobileAssignmentChanged } from '../../lib/realtime-roster';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { useAuth } from '../../lib/auth/useAuth';
import {
  formatTo12Hour,
  shiftToMinuteRanges,
  doRangesOverlap,
  getAssignmentDateWindow,
  resolveAssignmentDate,
  ASSIGNMENT_DATE_WINDOW_PAST_DAYS,
  ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS,
  getISTDateString,
} from '@reachinternational/utils';
import {
  useAssignPersonnelMachines,
  useClientShiftCodes,
  useFleetClientOperatorAssignments,
  MachineOptionItem,
  DEFAULT_MODAL_SHIFTS,
} from '../../lib/hooks/useAssignPersonnelModalData';
import { Plus, Truck, X, Calendar } from '../ui/icon';
import { Pressable } from '../ui/touch/Pressable';

export interface OperatorMachineItem {
  machineId: string;
  machineCode: string;
  machineModel?: string;
  clientId?: string | null;
  clientName?: string | null;
  shiftCode: string;
  shiftStartTime: string;
  shiftEndTime: string;
  shiftName?: string | null;
  shiftTiming?: string | null;
  assignmentId?: string;
  isVariable?: boolean;
}

export interface AssignMachineToOperatorModalProps {
  visible: boolean;
  onClose: () => void;
  operator: {
    id: string;
    full_name?: string;
    employee_id?: string | null;
    role?: string;
  } | null;
  onSuccess?: (assignedMachines?: OperatorMachineItem[]) => void;
}

function to24HourTime(str?: string | null, fallback = '08:00:00'): string {
  if (!str) return fallback;
  const clean = str.trim().toUpperCase();
  if (clean === 'FLEXIBLE' || clean === 'VARIABLE') return fallback;
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/);
  if (!match) {
    if (/^\d{2}:\d{2}(:\d{2})?$/.test(clean)) {
      return clean.length === 5 ? `${clean}:00` : clean;
    }
    return fallback;
  }
  let hours = parseInt(match[1], 10);
  const minutes = match[2];
  const modifier = match[3];

  if (modifier) {
    if (modifier === 'PM' && hours < 12) hours += 12;
    if (modifier === 'AM' && hours === 12) hours = 0;
  }
  return `${hours.toString().padStart(2, '0')}:${minutes}:00`;
}

export const AssignMachineToOperatorModal: React.FC<AssignMachineToOperatorModalProps> = ({
  visible,
  onClose,
  operator,
  onSuccess,
}) => {
  const { theme, isDark } = useTheme();
  const { toast } = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const operatorId = operator?.id;

  // Date-based assignment (today .. today + 7 days, IST) — defaults to today
  const [assignmentDate, setAssignmentDate] = useState<string>(() => getAssignmentDateWindow().today);
  const todayIst = getISTDateString();
  const isTodayAssignment = assignmentDate === todayIst;
  const isPastAssignment = assignmentDate < todayIst;
  const isFuturePlan = assignmentDate > todayIst;

  // Active machines query
  const { data: machines = [], isLoading: isLoadingMachines } = useAssignPersonnelMachines({
    visible,
    isSupervisorRole: (user?.role || '').toLowerCase() === 'supervisor',
    supervisorId: user?.id,
    search: '',
  });

  // Current assignments for this operator on the selected assignment date
  const { data: activeAssignments = [], isLoading: isLoadingAssignments } = useQuery<any[]>({
    queryKey: ['assign-machine-operator-modal', 'assignments', operatorId, assignmentDate],
    enabled: Boolean(visible && operatorId),
    staleTime: 30_000,
    queryFn: async () => {
      if (!operatorId) return [];
      let q = supabase
        .from('operator_machine_assignments')
        .select('id, machine_id, shift_code, shift_start_time, shift_end_time, is_active, valid_from, valid_to, machine:machines(id, machine_id, model, serial_number, client_id, client:clients(id, company_name, shift_type))')
        .eq('operator_id', operatorId)
        .lte('valid_from', assignmentDate)
        .or(`valid_to.is.null,valid_to.gte.${assignmentDate}`);

      if (!isPastAssignment) {
        q = q.eq('is_active', true);
      }

      const { data, error } = await q;
      if (error) return [];
      return data || [];
    },
  });

  // Local roster of equipment assigned to this operator
  const [roster, setRoster] = useState<OperatorMachineItem[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState<OperatorMachineItem[]>([]);

  const [isAddingMachine, setIsAddingMachine] = useState(false);
  const [selectedMachineId, setSelectedMachineId] = useState<string>('');
  const [selectedShiftCode, setSelectedShiftCode] = useState<string>('S1');
  const [machineSearchQuery, setMachineSearchQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [unassignOtherClientsConfirmed, setUnassignOtherClientsConfirmed] = useState(false);
  const [pendingClientSwitch, setPendingClientSwitch] = useState<{
    newItem: OperatorMachineItem;
    previousClientName: string;
    previousMachineCodes: string[];
  } | null>(null);
  const [pendingSaveConflict, setPendingSaveConflict] = useState<{
    message: string;
    existingClientName: string;
  } | null>(null);

  const { data: activeClientRoster = [] } = useFleetClientOperatorAssignments(Boolean(visible && operatorId));

  const savingRef = useRef(false);

  // Selected candidate machine object
  const selectedCandidateMachine = useMemo(() => {
    return machines.find((m) => m.id === selectedMachineId) || null;
  }, [machines, selectedMachineId]);

  // Shifts for selected candidate machine's client
  const { data: candidateMachineShifts = DEFAULT_MODAL_SHIFTS } = useClientShiftCodes(
    selectedCandidateMachine?.client_id,
    Boolean(selectedCandidateMachine)
  );

  // Initialize or reset on open (assignment date always defaults back to today)
  useEffect(() => {
    if (!visible || !operatorId) return;

    savingRef.current = false;
    setIsSaving(false);
    setSubmitError(null);
    setIsAddingMachine(false);
    setSelectedMachineId('');
    setSelectedShiftCode('S1');
    setMachineSearchQuery('');
    setAssignmentDate(getAssignmentDateWindow().today);
    setUnassignOtherClientsConfirmed(false);
    setPendingClientSwitch(null);
    setPendingSaveConflict(null);
  }, [visible, operatorId]);

  useEffect(() => {
    if (!visible || !operatorId) return;

    const mapped: OperatorMachineItem[] = activeAssignments.map((a) => {
      const isVariable = (a.machine?.client as any)?.shift_type === 'variable';
      return {
        machineId: a.machine_id,
        machineCode: a.machine?.machine_id || 'Machine',
        machineModel: a.machine?.model || 'Equipment',
        clientId: a.machine?.client_id || null,
        clientName: a.machine?.client?.company_name || null,
        shiftCode: isVariable ? '' : (a.shift_code || 'S1').toUpperCase(),
        shiftStartTime: isVariable ? '' : (formatTo12Hour(a.shift_start_time) || a.shift_start_time || '06:00 AM'),
        shiftEndTime: isVariable ? '' : (formatTo12Hour(a.shift_end_time) || a.shift_end_time || '02:00 PM'),
        assignmentId: a.id,
        isVariable,
      };
    });

    setRoster(mapped);
    setInitialSnapshot(mapped);
  }, [visible, operatorId, activeAssignments]);

  // Candidate machines list
  const candidateMachineItems = useMemo((): AssignmentCandidateItem[] => {
    const q = machineSearchQuery.trim().toLowerCase();

    return machines
      .filter((m) => {
        if (!q) return true;
        const matchCode = m.machine_id?.toLowerCase().includes(q);
        const matchModel = m.model?.toLowerCase().includes(q);
        const matchSN = m.serial_number?.toLowerCase().includes(q);
        return Boolean(matchCode || matchModel || matchSN);
      })
      .map((m) => {
        const isVarMach = m.client?.shift_type === 'variable';
        const shiftsOnThisMach = roster.filter((r) => r.machineId === m.id).length;
        const isMaxShiftsOnMach = isVarMach ? shiftsOnThisMach >= 1 : shiftsOnThisMach >= 3;
        const isAlreadyAssigned = shiftsOnThisMach > 0;
        const isOperatorFull = roster.length >= 3;
        const clientCompany = m.client?.company_name || null;

        let subtitle = `S/N: ${m.serial_number || 'N/A'}${clientCompany ? ` • ${clientCompany}` : ''}`;
        if (isVarMach && isAlreadyAssigned) {
          subtitle = `Already assigned to this operator • S/N: ${m.serial_number || 'N/A'}`;
        } else if (isMaxShiftsOnMach) {
          subtitle = `3/3 shifts assigned to this operator • S/N: ${m.serial_number || 'N/A'}`;
        } else if (shiftsOnThisMach > 0) {
          subtitle = `${shiftsOnThisMach}/3 shifts assigned to this operator • S/N: ${m.serial_number || 'N/A'}`;
        }

        return {
          id: m.id,
          title: m.model || 'Equipment',
          code: m.machine_id,
          subtitle,
          entityType: 'machine',
          isAlreadyAssigned: isMaxShiftsOnMach,
          disabled: isMaxShiftsOnMach || isOperatorFull,
        };
      });
  }, [machines, machineSearchQuery, roster]);

  // Shift conflict warning
  const shiftConflictWarning = useMemo(() => {
    if (!selectedMachineId || !selectedShiftCode) return null;
    if (selectedCandidateMachine?.client?.shift_type === 'variable') return null;

    const targetShift = candidateMachineShifts.find(
      (s) => s.code.toUpperCase() === selectedShiftCode.toUpperCase()
    );
    if (!targetShift) return null;

    const candRanges = shiftToMinuteRanges(targetShift.start_time, targetShift.end_time);
    const targetClientId = selectedCandidateMachine?.client_id || null;

    // Check overlap with existing roster shifts for this operator (same client only; switching clients prompts confirm)
    for (const existing of roster) {
      if (targetClientId && existing.clientId && existing.clientId !== targetClientId) continue;
      if (existing.isVariable || targetShift.start_time === 'Flexible' || existing.shiftStartTime === 'Flexible') continue;
      const existingRanges = shiftToMinuteRanges(existing.shiftStartTime, existing.shiftEndTime);
      if (doRangesOverlap(candRanges, existingRanges)) {
        return `Shift interval collides with existing assignment on ${existing.machineCode} (Shift ${existing.shiftCode}).`;
      }
    }

    return null;
  }, [selectedMachineId, selectedShiftCode, candidateMachineShifts, roster, selectedCandidateMachine]);

  // Add machine to operator's roster
  const handleAddMachineToRoster = useCallback(() => {
    if (!selectedCandidateMachine) return;

    const isVar = selectedCandidateMachine.client?.shift_type === 'variable';
    if (!isVar && !selectedShiftCode) return;

    let shiftCode = selectedShiftCode;
    let shiftStartTime = '08:00 AM';
    let shiftEndTime = '04:00 PM';

    if (isVar) {
      shiftCode = '';
      shiftStartTime = '';
      shiftEndTime = '';
    } else {
      const shiftObj = candidateMachineShifts.find(
        (s) => s.code.toUpperCase() === selectedShiftCode.toUpperCase()
      ) || DEFAULT_MODAL_SHIFTS[0];
      shiftCode = shiftObj.code.toUpperCase();
      shiftStartTime = shiftObj.start_time;
      shiftEndTime = shiftObj.end_time;
    }

    const newItem: OperatorMachineItem = {
      machineId: selectedCandidateMachine.id,
      machineCode: selectedCandidateMachine.machine_id,
      machineModel: selectedCandidateMachine.model || 'Equipment',
      clientId: selectedCandidateMachine.client_id,
      clientName: selectedCandidateMachine.client?.company_name || null,
      shiftCode: shiftCode.toUpperCase(),
      shiftStartTime,
      shiftEndTime,
      isVariable: isVar,
    };

    const targetClientId = selectedCandidateMachine.client_id || null;
    const conflictingRows = targetClientId
      ? roster.filter((r) => Boolean(r.clientId) && r.clientId !== targetClientId)
      : [];
    const conflictingClientAss = targetClientId
      ? activeClientRoster.find(
          (c) => c.operator_id === operatorId && c.client_id && c.client_id !== targetClientId
        )
      : undefined;

    if (conflictingRows.length > 0 || conflictingClientAss) {
      const clObj = conflictingClientAss?.client;
      const resolvedClientObj = Array.isArray(clObj) ? clObj[0] : clObj;
      setPendingClientSwitch({
        newItem,
        previousClientName: conflictingRows[0]?.clientName || resolvedClientObj?.company_name || 'previous client',
        previousMachineCodes: Array.from(new Set(conflictingRows.map((r) => r.machineCode).filter(Boolean))),
      });
      return;
    }

    if (roster.length >= 3) {
      toast('warning', 'Limit Reached', 'An operator can have a maximum of 3 active shifts (24h) across the fleet.');
      return;
    }

    if (isVar && roster.some((r) => r.machineId === selectedCandidateMachine.id)) {
      toast('warning', 'Already Assigned', `${selectedCandidateMachine.machine_id} is already in this operator's roster.`);
      return;
    }
    if (!isVar && shiftConflictWarning) {
      haptics.reject();
      toast('error', 'Schedule Conflict', shiftConflictWarning);
      return;
    }

    haptics.confirm();
    setRoster((prev) => [...prev, newItem]);
    setSelectedMachineId('');
    setIsAddingMachine(false);
    setSubmitError(null);
  }, [selectedCandidateMachine, selectedShiftCode, roster, activeClientRoster, operatorId, shiftConflictWarning, candidateMachineShifts, toast]);

  // Remove machine from roster
  const handleRemoveMachine = useCallback((item: SelectedAssignmentSummaryItem) => {
    const normShift = item.shiftCode ? item.shiftCode.trim().toUpperCase() : null;
    setRoster((prev) =>
      prev.filter((r) => {
        if (r.machineId !== item.id) return true;
        if (!normShift) return false;
        return r.shiftCode.trim().toUpperCase() !== normShift;
      })
    );
    setSubmitError(null);
  }, []);

  // Has unsaved changes check
  const hasUnsavedChanges = useMemo(() => {
    if (roster.length !== initialSnapshot.length) return true;
    for (let i = 0; i < roster.length; i++) {
      if (roster[i].machineId !== initialSnapshot[i]?.machineId || roster[i].shiftCode !== initialSnapshot[i]?.shiftCode) {
        return true;
      }
    }
    return false;
  }, [roster, initialSnapshot]);

  // Save mutations with optimistic updates and rollback
  const handleSaveAssignments = async (overrideUnassignOtherClients?: boolean) => {
    if (savingRef.current || isSaving) return;
    if (!operatorId) return;
    const effectiveUnassignOtherClients =
      typeof overrideUnassignOtherClients === 'boolean'
        ? overrideUnassignOtherClients
        : unassignOtherClientsConfirmed;

    savingRef.current = true;
    setIsSaving(true);
    setSubmitError(null);

    const previousAssignments = queryClient.getQueryData(['assign-machine-operator-modal', 'assignments', operatorId, assignmentDate]);
    const previousUserDetail = queryClient.getQueryData(['userDetail', operatorId]);

    try {
      const currentUserId = user?.id || null;

      // 1. Relieve assignments removed from the roster, as of the selected assignment date
      for (const initAss of initialSnapshot) {
        const stillPresent = roster.some(
          (m) =>
            m.machineId === initAss.machineId &&
            m.shiftCode.toUpperCase() === initAss.shiftCode.toUpperCase()
        );

        if (!stillPresent && initAss.assignmentId) {
          // Date-aware relief: truncates the covered range and re-opens the continuation
          // the day after the edited date, so back-dating never wipes today's coverage.
          const { error: endErr } = await supabase.rpc('end_assignment_on_date_atomic', {
            p_assignment_id: initAss.assignmentId,
            p_effective_date: assignmentDate,
            p_caller_id: currentUserId,
            p_end_reason: 'reassigned',
            p_reopen_continuation: true,
          });

          if (endErr) {
            throw new Error(endErr.message || 'Failed to relieve previous assignment.');
          }
        }
      }

      // 2. Assign added equipment in the roster for the selected date
      for (const rItem of roster) {
        const alreadyActive = initialSnapshot.some(
          (a) =>
            a.machineId === rItem.machineId &&
            a.shiftCode.toUpperCase() === rItem.shiftCode.toUpperCase() &&
            Boolean(a.assignmentId)
        );

        if (!alreadyActive) {
          const { data: rpcRes, error: rpcErr } = await supabase.rpc('assign_operator_machine_on_date_atomic', {
            p_machine_id: rItem.machineId,
            p_operator_id: operatorId,
            p_shift_start_time: rItem.isVariable ? '08:00:00' : to24HourTime(rItem.shiftStartTime),
            p_shift_end_time: rItem.isVariable ? '16:00:00' : to24HourTime(rItem.shiftEndTime),
            p_shift_code: rItem.isVariable ? null : rItem.shiftCode,
            p_assigned_by: currentUserId,
            p_notes: rItem.isVariable ? 'Variable machinery assignment' : 'Assigned via mobile operator equipment dialog',
            p_assignment_date: assignmentDate,
            p_unassign_other_clients: effectiveUnassignOtherClients,
          });

          if (rpcErr) {
            let msg = rpcErr.message;
            if (rpcErr.code === 'P0002' || msg.includes('MAX_OPERATOR_SHIFTS_REACHED')) {
              msg = 'Operator has reached maximum of 3 active shifts (24h) across the fleet.';
            } else if (msg.includes('OVERLAPPING_SHIFT_FOR_OPERATOR') || msg.includes('overlap')) {
              msg = `Shift collides with existing assignment on ${rItem.machineCode}.`;
            }
            throw new Error(msg);
          }

          if (rpcRes && typeof rpcRes === 'object' && (rpcRes as any).success === false) {
            const err = new Error((rpcRes as any).error || 'Failed to assign operator to machine.') as Error & {
              code?: string;
              existingClientName?: string;
            };
            err.code = (rpcRes as any).code;
            err.existingClientName = (rpcRes as any).existing_client_name;
            throw err;
          }
        }
      }

      // Realtime broadcast
      broadcastMobileAssignmentChanged({
        action: 'assigned',
        operatorId,
        machineId: roster[0]?.machineId || '',
        shiftCode: roster[0]?.shiftCode || '',
      });

      // Surgical cache invalidation
      queryClient.invalidateQueries({ queryKey: ['assign-machine-operator-modal', 'assignments', operatorId] });
      queryClient.invalidateQueries({ queryKey: ['userDetail', operatorId] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail'] });
      queryClient.invalidateQueries({ queryKey: ['eligibleClientOperators'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data'] });

      haptics.confirm();
      toast(
        'success',
        isTodayAssignment ? 'Equipment Assigned' : isPastAssignment ? `Past Roster Updated` : `Plan Saved for ${assignmentDate}`,
        !isTodayAssignment
          ? `Shift plan stored for ${assignmentDate}. Today's assignments stay untouched.`
          : `Updated machinery assignments for ${operator?.full_name || 'operator'}.`
      );
      onSuccess?.(roster);
      onClose();
    } catch (err: any) {
      // Rollback
      if (previousAssignments) {
        queryClient.setQueryData(['assign-machine-operator-modal', 'assignments', operatorId, assignmentDate], previousAssignments);
      }
      if (previousUserDetail) {
        queryClient.setQueryData(['userDetail', operatorId], previousUserDetail);
      }

      if (err?.code === 'OPERATOR_OTHER_CLIENT_ASSIGNED' && !effectiveUnassignOtherClients) {
        setPendingSaveConflict({
          message: err.message || 'Operator is currently assigned to another client.',
          existingClientName: err.existingClientName || 'another client',
        });
        return;
      }

      haptics.reject();
      const msg = err?.message || 'Failed to update equipment assignments.';
      setSubmitError(msg);
      toast('error', 'Assignment Failed', msg);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const targetEntity: TargetEntityDetails = {
    type: 'operator',
    title: operator?.full_name || 'Operator',
    code: operator?.employee_id || 'OPERATOR',
    subtitle: (operator?.role || 'operator').toUpperCase(),
    capacityLabel: `${roster.length}/3 Shifts`,
  };

  return (
    <AssignmentBottomSheet
      visible={visible}
      onClose={onClose}
      title="Assign Machinery to Operator"
      description="Designate operational equipment and shift rotations"
      targetEntity={targetEntity}
      footer={
        <AssignmentActionBar
          onSave={() => handleSaveAssignments()}
          onCancel={onClose}
          isSaving={isSaving}
          hasUnsavedChanges={hasUnsavedChanges}
          error={submitError}
          disabled={isSaving}
        />
      }
    >
      {/* 0. Assignment Date (today .. today + 7 days, IST) */}
      <View
        style={[
          styles.dateSection,
          { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
        ]}
      >
        <View style={styles.dateHeaderRow}>
          <View style={styles.dateLabelRow}>
            <Calendar size={13} color="#0284c7" />
            <Text variant="micro" style={{ color: theme.colors.mute }}>
              ASSIGNMENT DATE
            </Text>
            <Text variant="micro" style={{ color: '#ef4444' }}>
              *
            </Text>
          </View>
          {isFuturePlan && (
            <Pressable
              variant="ghost"
              onPress={() => {
                setAssignmentDate(todayIst);
                setSubmitError(null);
              }}
              style={{ paddingVertical: 4, paddingHorizontal: 8 }}
            >
              <Text variant="caption" style={{ color: '#0284c7' }}>
                Back to today
              </Text>
            </Pressable>
          )}
        </View>

        <CustomDatePicker
          label="Date"
          showPrefix={false}
          value={assignmentDate}
          onChange={(nextDate) => {
            if (!nextDate) return;
            haptics.select();
            setSubmitError(null);
            setAssignmentDate(resolveAssignmentDate(nextDate));
          }}
          maxDaysOld={ASSIGNMENT_DATE_WINDOW_PAST_DAYS}
          allowFutureDays={ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS}
          showRelativeBadge
          disabled={isSaving}
        />

        <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 6 }}>
          {isPastAssignment
            ? `Correcting equipment shifts for ${assignmentDate}. Today's and tomorrow's assignments stay untouched.`
            : isFuturePlan
            ? `Planning tomorrow's equipment shifts (${assignmentDate}). Today's assignments stay untouched.`
            : 'Applies from today and carries forward until changed.'}
        </Text>
      </View>

      {/* 1. Current Equipment Assignments Summary */}
      <AssignmentSelectionSummary
        items={roster.map((r) => ({
          id: r.machineId,
          title: r.machineModel || r.machineCode,
          code: r.machineCode,
          subtitle: r.clientName ? `Client: ${r.clientName}` : 'Yard Equipment',
          shiftCode: r.isVariable ? undefined : r.shiftCode,
          shiftStartTime: r.isVariable ? undefined : r.shiftStartTime,
          shiftEndTime: r.isVariable ? undefined : r.shiftEndTime,
          shiftName: r.isVariable ? undefined : (r.shiftName || `Shift ${r.shiftCode}`),
          shiftTiming: !r.isVariable && r.shiftStartTime && r.shiftEndTime ? `${r.shiftStartTime} – ${r.shiftEndTime}` : undefined,
          entityType: 'machine',
          assignmentId: r.assignmentId,
        }))}
        onRemove={handleRemoveMachine}
        maxCapacity={3}
        title="ASSIGNED EQUIPMENT & SHIFTS"
        disabled={isSaving}
      />

      {/* 2. Add Machinery Accordion / Selector */}
      {roster.length < 3 && (
        <View style={styles.addSectionContainer}>
          {!isAddingMachine ? (
            <Pressable
              onPress={() => {
                haptics.select();
                setIsAddingMachine(true);
              }}
              style={[
                styles.addMachineTrigger,
                {
                  backgroundColor: theme.colors.canvasElevated,
                  borderColor: theme.colors.hairline,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Add equipment assignment to this operator"
            >
              <Plus size={16} color={theme.colors.primary} />
              <Text variant="body" weight="semibold" style={{ color: theme.colors.primary }}>
                + Assign Machinery Equipment
              </Text>
            </Pressable>
          ) : (
            <View
              style={[
                styles.accordionCard,
                {
                  backgroundColor: theme.colors.canvasElevated,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <View style={styles.accordionHeader}>
                <View style={styles.accordionTitleRow}>
                  <Truck size={16} color={theme.colors.primary} />
                  <Text variant="subheading" weight="semibold" style={{ color: theme.colors.ink }}>
                    Select Machinery & Shift
                  </Text>
                </View>
                <Pressable
                  onPress={() => setIsAddingMachine(false)}
                  hitSlop={10}
                  accessibilityRole="button"
                >
                  <X size={16} color={theme.colors.mute} />
                </Pressable>
              </View>

              {/* Machinery Search & Selectable List */}
              <AssignmentSearchInput
                value={machineSearchQuery}
                onChange={setMachineSearchQuery}
                placeholder="Search equipment by code, model, S/N..."
                count={candidateMachineItems.length}
                totalCount={machines.length}
              />

              <AssignmentSelectableList
                candidates={candidateMachineItems}
                selectedIds={selectedMachineId ? [selectedMachineId] : []}
                onSelect={(id) => setSelectedMachineId(id)}
                selectionMode="single"
                isLoading={isLoadingMachines}
                emptyTitle="No equipment available"
                emptyDescription="No machinery units match your search."
              />

              {/* Shift Picker for Selected Machine */}
              {selectedCandidateMachine && selectedCandidateMachine.client?.shift_type !== 'variable' ? (
                <AssignmentShiftPicker
                  shifts={candidateMachineShifts}
                  selectedShiftCode={selectedShiftCode}
                  onSelectShift={setSelectedShiftCode}
                  conflictWarning={shiftConflictWarning}
                  disabled={isSaving}
                />
              ) : null}

              {/* Confirm Add Button */}
              {Boolean(selectedMachineId) ? (
                <Pressable
                  onPress={handleAddMachineToRoster}
                  disabled={Boolean(shiftConflictWarning)}
                  style={[
                    styles.confirmAddBtn,
                    {
                      backgroundColor: shiftConflictWarning ? theme.colors.hairline : theme.colors.primary,
                    },
                  ]}
                  accessibilityRole="button"
                >
                  <Text variant="body" weight="bold" style={{ color: '#ffffff' }}>
                    Assign {selectedCandidateMachine?.machine_id}
                    {selectedCandidateMachine?.client?.shift_type === 'variable'
                      ? ''
                      : ` (Shift ${selectedShiftCode})`}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
      )}

      <ConfirmDialog
        visible={Boolean(pendingClientSwitch)}
        onClose={() => setPendingClientSwitch(null)}
        onConfirm={() => {
          if (!pendingClientSwitch) return;
          const { newItem } = pendingClientSwitch;
          setRoster((prev) => [
            ...prev.filter((r) => !(r.clientId && newItem.clientId && r.clientId !== newItem.clientId)),
            newItem,
          ]);
          setUnassignOtherClientsConfirmed(true);
          setSelectedMachineId('');
          setIsAddingMachine(false);
          setSubmitError(null);
          setPendingClientSwitch(null);
          haptics.confirm();
          toast('info', 'Client Reassigned', `Replaced older client assignment with ${newItem.machineCode}. Save to confirm.`);
        }}
        title="Unassign Operator From Previous Client?"
        message={
          pendingClientSwitch
            ? `${operator?.full_name || 'This operator'} is currently assigned to ${pendingClientSwitch.previousClientName}${
                pendingClientSwitch.previousMachineCodes.length > 0
                  ? ` (${pendingClientSwitch.previousMachineCodes.join(', ')})`
                  : ''
              }. Each operator can only be assigned to one client at a time. Proceed to unassign them from ${pendingClientSwitch.previousClientName} and assign ${pendingClientSwitch.newItem.machineCode}?`
            : ''
        }
        confirmText="Proceed & Unassign"
        cancelText="Cancel"
        variant="warning"
      />

      <ConfirmDialog
        visible={Boolean(pendingSaveConflict)}
        onClose={() => {
          if (!isSaving) setPendingSaveConflict(null);
        }}
        onConfirm={async () => {
          setPendingSaveConflict(null);
          setUnassignOtherClientsConfirmed(true);
          await handleSaveAssignments(true);
        }}
        title="Confirm Unassigning Previous Client"
        message={
          pendingSaveConflict
            ? `${pendingSaveConflict.message} Proceed to unassign active assignment(s) under ${pendingSaveConflict.existingClientName} and save?`
            : ''
        }
        confirmText="Proceed & Unassign"
        cancelText="Cancel"
        variant="warning"
        isLoading={isSaving}
      />
    </AssignmentBottomSheet>
  );
};

const styles = StyleSheet.create({
  dateSection: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: spacingNumeric.md,
    marginBottom: spacingNumeric.xs,
  },
  dateHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  dateLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  addSectionContainer: {
    marginTop: spacingNumeric.xs,
  },
  addMachineTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacingNumeric.md,
    borderRadius: radiusNumeric.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    minHeight: 48,
    gap: spacingNumeric.sm,
  },
  accordionCard: {
    borderRadius: radiusNumeric.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacingNumeric.md,
    gap: spacingNumeric.md,
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  accordionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
  },
  confirmAddBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacingNumeric.md,
    borderRadius: radiusNumeric.md,
    minHeight: 44,
  },
});

/**
 * ReachInternational Mobile — Canonical Assign Operator Drawer
 *
 * Reuses the canonical UI-thread overlay primitives directly (zero centered AppModal):
 * - Mobile (< 640px): `Sheet` (smooth translateY bottom sheet with drag-to-dismiss)
 * - Tablet/Desktop (>= 640px): `Drawer` (smooth translateX right slide-over drawer)
 *
 * Maintains 100% Web parity across:
 * - Date-based assignment (`today - 7 .. today + 1`, IST)
 * - Fixed vs variable client shift schedules (zero duplicate shift names)
 * - Machine operational status guards (breakdown/maintenance/spare/inactive/decommissioned) + Mark Active
 * - Supervisor RBAC scoping + active-only operators + minimal PII projections
 * - Single-client reassignment conflict confirmation (`Proceed & Unassign`)
 * - Synchronous `savingRef` mutex, 3-shift fleet cap, disjoint shifts, overlap check
 * - Atomic `save_machine_roster_on_date_atomic` RPC + realtime broadcast + TanStack invalidations
 * - Zero raw typography properties in StyleSheet.create
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  FlatList,
  Platform,
  useWindowDimensions,
  KeyboardAvoidingView,
  Keyboard,
  LayoutAnimation,
  UIManager,
  type LayoutChangeEvent,
  type ListRenderItem,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import {
  useTheme,
  ShiftCardSelector,
  SearchInput,
  Text,
  Badge,
  Skeleton,
  Sheet,
  Drawer,
  CustomDatePicker,
  MotionCollapsible,
  useRetainedValue,
  showToast,
} from '../ui';
import { Dialog } from '../ui/overlay/Dialog';
import type { MorphOriginSource } from '../ui/MorphSurface';
import { haptics } from '../../lib/haptics';
import { Pressable } from '../ui/touch/Pressable';
import { PRESS } from '../../lib/motion/tokens';
import { supabase } from '../../lib/supabase';
import { broadcastMobileAssignmentChanged } from '../../lib/realtime-roster';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { useAuth } from '../../lib/auth/useAuth';
import { isManagerOrAbove } from '@reachinternational/permissions';
import {
  X,
  Check,
  CheckCircle2,
  Clock,
  Truck,
  AlertCircle,
  AlertTriangle,
  Wrench,
  Info,
  ChevronDown,
  Users,
  Trash2,
  Plus,
  Search,
  Shield,
  Lock,
} from '../ui/icon';
import {
  formatTo12Hour,
  parseTimeToMinutes,
  getUserInitials,
  resolveAssignmentDate,
  ASSIGNMENT_DATE_WINDOW_PAST_DAYS,
  ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS,
  getISTDateString,
  findOperatorOtherClientConflicts,
  type OperatorOtherClientConflict,
  type OperatorClientAssignmentRef,
} from '@reachinternational/utils';
import {
  useAssignPersonnelModalData,
  useClientShiftCodes,
  MachineOptionItem,
  SupervisorItem,
  OperatorOptionItem,
  DEFAULT_MODAL_SHIFTS,
  ClientShiftOption,
} from '../../lib/hooks/useAssignPersonnelModalData';
import { normalizeMobile24HourTime } from './assign-drawer-utils';
import { AssignOperatorConflictDialogs } from './AssignOperatorConflictDialogs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const EMPTY_ARRAY: any[] = Object.freeze([]) as any;
const MODAL_BODY_SPACERS: ReadonlyArray<{ id: string }> = Object.freeze([]);
const renderModalBodySpacer = () => null;
const keyExtractorByItemId = (item: { id: string }) => item.id;

const DROPDOWN_INITIAL_NUM_TO_RENDER = 10;
const DROPDOWN_MAX_TO_RENDER_PER_BATCH = 10;
const DROPDOWN_WINDOW_SIZE = 5;
const DROPDOWN_UPDATE_CELLS_BATCHING_PERIOD = 50;

const SKELETON_PRIMARY_WIDTHS: ReadonlyArray<`${number}%`> = ['56%', '44%', '62%', '48%'];

function computeDropdownSkeletonCount(
  isLoading: boolean,
  loadedCount: number,
  expectedCount?: number | null,
  fallbackCount: number = 3
): number {
  if (!isLoading) return 0;
  if (typeof expectedCount === 'number' && expectedCount >= 0) {
    const remaining = expectedCount - loadedCount;
    if (remaining <= 0) return loadedCount === 0 ? fallbackCount : 0;
    return Math.min(remaining, 4);
  }
  return fallbackCount;
}

const DropdownOptionSkeletonRows: React.FC<{
  variant: 'machine' | 'supervisor' | 'operator';
  count: number;
  backgroundColor: string;
  borderColor: string;
}> = React.memo(({ variant, count, backgroundColor, borderColor }) => {
  if (count <= 0) return null;
  return (
    <View
      accessibilityState={{ busy: true }}
      accessibilityLabel={`Loading ${variant} options`}
    >
      {Array.from({ length: count }).map((_, idx) => {
        const primaryWidth = SKELETON_PRIMARY_WIDTHS[idx % SKELETON_PRIMARY_WIDTHS.length];
        if (variant === 'machine') {
          return (
            <View
              key={`machine-skel-${idx}`}
              style={[styles.machineDropdownItem, { backgroundColor, borderColor }]}
            >
              <View style={styles.skeletonCol}>
                <View style={styles.skeletonMetaRow}>
                  <Skeleton width={primaryWidth} height={13} borderRadius={4} />
                  <Skeleton width="24%" height={11} borderRadius={4} />
                </View>
                <Skeleton width={68} height={18} borderRadius={9999} />
              </View>
            </View>
          );
        }
        if (variant === 'supervisor') {
          return (
            <View
              key={`supervisor-skel-${idx}`}
              style={[styles.staffCardItem, { backgroundColor, borderColor }]}
            >
              <View style={styles.skeletonMetaRow}>
                <Skeleton width={primaryWidth} height={13} borderRadius={4} />
                <Skeleton width={56} height={18} borderRadius={9999} />
              </View>
              <Skeleton width={20} height={20} borderRadius={10} />
            </View>
          );
        }
        return (
          <View
            key={`operator-skel-${idx}`}
            style={[styles.operatorCandidateItem, { borderBottomColor: borderColor }]}
          >
            <View style={styles.skeletonMetaRow}>
              <Skeleton width={primaryWidth} height={13} borderRadius={4} />
              <Skeleton width={58} height={11} borderRadius={4} />
              {idx % 2 === 0 && <Skeleton width={24} height={11} borderRadius={4} />}
            </View>
          </View>
        );
      })}
    </View>
  );
});
DropdownOptionSkeletonRows.displayName = 'DropdownOptionSkeletonRows';

export interface AssignOperatorDrawerProps {
  visible: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  initialMachineId?: string;
  machines?: MachineOptionItem[];
  lockMachinesToProp?: boolean;
  initialOperatorId?: string;
  initialSupervisorId?: string;
  targetUser?: {
    id: string;
    full_name?: string;
    role?: string;
    phone?: string | null;
    email?: string | null;
    employee_id?: string | null;
  } | null;
  userRole?: string;
  /**
   * Preferred assignment date when the drawer opens (YYYY-MM-DD, IST).
   * Clamped into the canonical window [today - 7 .. today + 1]; defaults to today.
   */
  initialAssignmentDate?: string | null;
  onSuccess?: (assignedOperators?: OperatorAssignmentRow[], assignmentDate?: string) => void;
}

export type ClientShiftItem = ClientShiftOption;

export interface OperatorAssignmentRow {
  operatorId: string;
  operatorName: string;
  employeeId?: string | null;
  phone?: string | null;
  email?: string | null;
  shiftCode: string;
  shiftStartTime: string;
  shiftEndTime: string;
  assignmentId?: string;
}

function shiftToMinuteRanges(startStr?: string | null, endStr?: string | null): Array<[number, number]> {
  if (!startStr || !endStr) return [];
  const s = parseTimeToMinutes(startStr);
  const e = parseTimeToMinutes(endStr);
  if (s === null || e === null || s === e) return [];
  if (e <= s) return [[s, 1440], [0, e]];
  return [[s, e]];
}

function doRangesOverlap(rangesA: Array<[number, number]>, rangesB: Array<[number, number]>): boolean {
  for (const [sA, eA] of rangesA) {
    for (const [sB, eB] of rangesB) {
      if (Math.max(sA, sB) < Math.min(eA, eB)) return true;
    }
  }
  return false;
}

function to24HourTime(str?: string | null, fallback = '08:00:00'): string {
  if (!str) return fallback;
  const trimmed = str.trim();
  if (trimmed.toLowerCase() === 'flexible' || trimmed.toLowerCase() === 'variable') {
    return fallback;
  }
  const mins = parseTimeToMinutes(str);
  if (mins === null) {
    if (/^\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
      return trimmed.length === 5 ? `${trimmed}:00` : trimmed;
    }
    return fallback;
  }
  const h = Math.floor(mins / 60).toString().padStart(2, '0');
  const m = (mins % 60).toString().padStart(2, '0');
  return `${h}:${m}:00`;
}

const AssignOperatorDrawerSkeleton: React.FC = () => {
  const { theme } = useTheme();
  return (
    <View style={styles.scrollContent}>
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
        ]}
      >
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionLabelWithIcon}>
            <Skeleton width={14} height={14} borderRadius={3} />
            <Skeleton width={140} height={12} borderRadius={4} />
          </View>
          <Skeleton width={48} height={20} borderRadius={9999} />
        </View>
        <Skeleton width="100%" height={44} borderRadius={radiusNumeric.md} style={{ marginTop: 8 }} />
      </View>

      <View
        style={[
          styles.sectionCard,
          { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
        ]}
      >
        <View style={styles.sectionHeaderRow}>
          <Skeleton width={130} height={12} borderRadius={4} />
        </View>
        <Skeleton width="100%" height={44} borderRadius={radiusNumeric.md} style={{ marginTop: 8 }} />
      </View>

      <View
        style={[
          styles.sectionCard,
          { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
        ]}
      >
        <View style={styles.sectionHeaderRow}>
          <Skeleton width={150} height={12} borderRadius={4} />
          <Skeleton width={80} height={18} borderRadius={9999} />
        </View>
        <View
          style={[
            styles.operatorCard,
            {
              backgroundColor: theme.colors.canvasElevated,
              borderColor: theme.colors.hairline,
              marginTop: 8,
            },
          ]}
        >
          <View style={styles.operatorCardHeader}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <Skeleton width={28} height={28} borderRadius={14} />
              <View style={{ gap: 4 }}>
                <Skeleton width={120} height={14} borderRadius={4} />
                <Skeleton width={80} height={10} borderRadius={4} />
              </View>
            </View>
            <Skeleton width={56} height={18} borderRadius={9999} />
          </View>
        </View>
      </View>
    </View>
  );
};

const AssignOperatorDrawerBase: React.FC<AssignOperatorDrawerProps> = ({
  visible,
  onClose,
  origin,
  initialMachineId,
  machines: propMachines,
  lockMachinesToProp = false,
  initialOperatorId,
  initialSupervisorId,
  targetUser,
  userRole,
  initialAssignmentDate,
  onSuccess,
}) => {
  const { theme, isDark } = useTheme();
  const queryClient = useQueryClient();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isSideDrawer = windowWidth >= 640;
  const { user: authUser, role: authRole } = useAuth();
  const effectiveRole = (userRole || authRole || '').toLowerCase();
  const isSupervisorRole = effectiveRole === 'supervisor';
  const canEditSupervisor = (!effectiveRole || isManagerOrAbove(effectiveRole as any)) && !isSupervisorRole;

  const [selectedMachineId, setSelectedMachineId] = useState<string>(initialMachineId || '');
  const [selectedSupervisorIds, setSelectedSupervisorIds] = useState<string[]>([]);
  const [machineOperators, setMachineOperators] = useState<OperatorAssignmentRow[]>([]);

  const [assignmentDate, setAssignmentDate] = useState<string>(() =>
    resolveAssignmentDate(initialAssignmentDate)
  );
  const todayIst = useMemo(() => getISTDateString(), []);
  const isTodayAssignment = assignmentDate === todayIst;
  const isPastAssignment = assignmentDate < todayIst;
  const isFuturePlan = assignmentDate > todayIst;

  const [isMachineDropdownOpen, setIsMachineDropdownOpen] = useState(false);
  const [hasOpenedMachineDropdown, setHasOpenedMachineDropdown] = useState(false);
  const [isSupervisorDropdownOpen, setIsSupervisorDropdownOpen] = useState(false);
  const [isAddOperatorOpen, setIsAddOperatorOpen] = useState(false);
  const [isOperatorDropdownOpen, setIsOperatorDropdownOpen] = useState(false);
  const [candidateLimit, setCandidateLimit] = useState(60);
  const [selectedAddShiftCode, setSelectedAddShiftCode] = useState<string>('S1');

  const [machineSearchQuery, setMachineSearchQuery] = useState('');
  const [supervisorSearchQuery, setSupervisorSearchQuery] = useState('');
  const [operatorSearchQuery, setOperatorSearchQuery] = useState('');

  const [debouncedMachineSearch, setDebouncedMachineSearch] = useState('');
  const [debouncedSupervisorSearch, setDebouncedSupervisorSearch] = useState('');
  const [debouncedOperatorSearch, setDebouncedOperatorSearch] = useState('');

  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const [visibleMachineLimit, setVisibleMachineLimit] = useState(25);
  const [visibleSupervisorLimit, setVisibleSupervisorLimit] = useState(25);
  const [visibleOperatorLimit, setVisibleOperatorLimit] = useState(25);

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSavingRoster, setIsSavingRoster] = useState(false);
  const [isActivatingMachine, setIsActivatingMachine] = useState(false);
  const [activatedOverrideIds, setActivatedOverrideIds] = useState<Record<string, boolean>>({});
  const [unassignOtherClientsConfirmed, setUnassignOtherClientsConfirmed] = useState(false);
  const [relievedClientIds, setRelievedClientIds] = useState<Set<string>>(() => new Set());
  const [pendingCandidateConflict, setPendingCandidateConflict] = useState<{
    conflict: OperatorOtherClientConflict;
    operator: any;
  } | null>(null);
  const [pendingSaveConflict, setPendingSaveConflict] = useState<{
    message: string;
    existingClientName: string;
  } | null>(null);

  const [initialDbAssignments, setInitialDbAssignments] = useState<any[]>([]);
  const initializedSupervisorMachineIdRef = useRef<string | null>(null);
  const hasInitializedRosterMachineIdRef = useRef<string | null>(null);
  const savingRef = useRef(false);

  // Keyboard listeners for dynamic dropdown height
  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => setKeyboardHeight(e.endCoordinates.height)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardHeight(0)
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const maxDropdownListHeight = useMemo(() => {
    if (keyboardHeight > 0) {
      return Math.max(130, Math.min(190, windowHeight - keyboardHeight - 280));
    }
    return 230;
  }, [windowHeight, keyboardHeight]);

  const animateLayout = useCallback(() => {
    if (Platform.OS !== 'web') {
      try {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      } catch {}
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      initializedSupervisorMachineIdRef.current = null;
      hasInitializedRosterMachineIdRef.current = null;
      setActivatedOverrideIds({});
      setSubmitError(null);
      setIsMachineDropdownOpen(false);
      setHasOpenedMachineDropdown(false);
      setIsSupervisorDropdownOpen(false);
      setIsAddOperatorOpen(false);
      setIsOperatorDropdownOpen(false);
      setCandidateLimit(60);
      setUnassignOtherClientsConfirmed(false);
      setRelievedClientIds(new Set());
      setPendingCandidateConflict(null);
      setPendingSaveConflict(null);
    } else {
      initializedSupervisorMachineIdRef.current = null;
      hasInitializedRosterMachineIdRef.current = null;
      setActivatedOverrideIds({});
      setSubmitError(null);
      setIsMachineDropdownOpen(false);
      setHasOpenedMachineDropdown(false);
      setIsSupervisorDropdownOpen(false);
      setIsAddOperatorOpen(false);
      setIsOperatorDropdownOpen(false);
      setCandidateLimit(60);
      setAssignmentDate(resolveAssignmentDate(initialAssignmentDate));
    }
  }, [visible, initialAssignmentDate]);

  // Only fetch specific operator user records when an initial target operator isn't already in joined roster
  const relevantOperatorIds = useMemo(() => {
    const effectiveOpId = targetUser?.role === 'operator' ? targetUser.id : initialOperatorId;
    if (!effectiveOpId || targetUser?.id === effectiveOpId) return EMPTY_ARRAY as string[];
    return [effectiveOpId];
  }, [targetUser?.role, targetUser?.id, initialOperatorId]);

  const {
    data: modalData,
    isLoading: loadingData,
    isLoadingRoster,
    isBootstrapLoading,
    isFetching: isFetchingModalData,
    isLoadingMachines: isLoadingMachinesDropdown,
    isLoadingSupervisors,
    isLoadingOperators: isLoadingOperatorsDropdown,
    isOperatorsPlaceholderData,
    candidatesHasMore,
    candidatesTotalCount,
    bootstrapShifts,
    bootstrapShiftType,
  } = useAssignPersonnelModalData({
    visible,
    isSupervisorRole,
    supervisorId: authUser?.id,
    isMachineDropdownOpen,
    isSupervisorDropdownOpen,
    isAddOperatorOpen,
    isOperatorDropdownOpen,
    hasOpenedMachineDropdown,
    machineSearch: debouncedMachineSearch,
    supervisorSearch: debouncedSupervisorSearch,
    operatorSearch: debouncedOperatorSearch,
    candidateLimit,
    userRole: effectiveRole,
    relevantSupervisorIds: selectedSupervisorIds,
    relevantOperatorIds,
    initialMachineId,
    selectedMachineId,
    seedMachines: propMachines,
    lockMachinesToProp,
    assignmentDate,
  });

  const machines = modalData?.machines ?? EMPTY_ARRAY;
  const machineRoster = modalData?.machineRoster ?? EMPTY_ARRAY;
  const machineTotalCount = modalData?.machineTotalCount ?? machines.length;
  const allSupervisors = modalData?.supervisors ?? EMPTY_ARRAY;
  const allOperators = modalData?.operators ?? EMPTY_ARRAY;
  const fleetAssignments = modalData?.fleetAssignments ?? EMPTY_ARRAY;
  const clientAssignments = modalData?.clientAssignments ?? EMPTY_ARRAY;

  const activeMachine = useMemo((): MachineOptionItem | null => {
    if (!machines.length) return null;
    const found = machines.find((m) => m.id === selectedMachineId) || machines[0] || null;
    if (!found) return null;
    if (activatedOverrideIds[found.id]) {
      return {
        ...found,
        health_status: 'active',
        status: found.client_id ? 'rented' : 'active',
      };
    }
    return found;
  }, [machines, selectedMachineId, activatedOverrideIds]);

  const machineRestriction = useMemo(() => {
    if (!activeMachine) return null;
    const code = activeMachine.machine_id || 'This equipment';
    if (activeMachine.status === 'decommissioned' || activeMachine.status === 'scrapped') {
      return {
        kind: 'decommissioned' as const,
        label: 'Decommissioned',
        badgeVariant: 'error' as const,
        canQuickActivate: false,
        title: `Machinery ${code} is Decommissioned`,
        message: `Cannot assign operators: ${code} has been permanently decommissioned.`,
      };
    }
    if (activeMachine.status === 'inactive') {
      return {
        kind: 'inactive' as const,
        label: 'Inactive',
        badgeVariant: 'error' as const,
        canQuickActivate: false,
        title: `Machinery ${code} is Inactive`,
        message: `Cannot assign operators while ${code} is Inactive. Reactivate it from Machinery Management first.`,
      };
    }
    if (activeMachine.health_status === 'breakdown') {
      return {
        kind: 'breakdown' as const,
        label: 'Breakdown',
        badgeVariant: 'error' as const,
        canQuickActivate: true,
        title: `Machinery ${code} is in Breakdown`,
        message: `Operators cannot be assigned while ${code} is logged under Breakdown. Mark it Active first before assigning operators.`,
      };
    }
    if (activeMachine.health_status === 'under_maintenance' || activeMachine.status === 'under_maintenance') {
      return {
        kind: 'under_maintenance' as const,
        label: 'Maintenance',
        badgeVariant: 'warning' as const,
        canQuickActivate: true,
        title: `Machinery ${code} is Under Maintenance`,
        message: `Operators cannot be assigned while ${code} is under maintenance. Complete maintenance and mark it Active first.`,
      };
    }
    if (activeMachine.health_status === 'spare') {
      return {
        kind: 'spare' as const,
        label: 'Spare',
        badgeVariant: 'info' as const,
        canQuickActivate: true,
        title: `Machinery ${code} is Marked as Spare`,
        message: `Operators cannot be assigned while ${code} is on Spare standby. Switch status to Active before assigning an operator.`,
      };
    }
    return null;
  }, [activeMachine]);

  const activeMachineRestriction = !isPastAssignment ? machineRestriction : null;
  const retainedMachineRestriction = useRetainedValue(activeMachineRestriction);
  const retainedSubmitError = useRetainedValue(submitError);

  const clientShiftType =
    bootstrapShiftType ||
    activeMachine?.client?.shift_type ||
    (activeMachine as any)?.client_shift_type ||
    'fixed';
  const isVariableClient = clientShiftType === 'variable';

  const hasBootstrapShifts = Array.isArray(bootstrapShifts) && bootstrapShifts.length > 0;
  const { data: fallbackClientShiftsData } = useClientShiftCodes(
    activeMachine?.client_id,
    visible &&
      !isBootstrapLoading &&
      !isVariableClient &&
      Boolean(activeMachine?.client_id) &&
      !hasBootstrapShifts &&
      bootstrapShifts === null,
    clientShiftType === 'variable' ? 'variable' : clientShiftType === 'fixed' ? 'fixed' : null
  );
  const clientShifts = useMemo(
    () => (isVariableClient ? [] : (bootstrapShifts ?? fallbackClientShiftsData) || []),
    [isVariableClient, bootstrapShifts, fallbackClientShiftsData]
  );
  const hasConfiguredShifts = !isVariableClient && Boolean(activeMachine?.client_id) && clientShifts.length > 0;

  useEffect(() => {
    if (!visible) return;
    if (!machines.length) {
      if (lockMachinesToProp && selectedMachineId) {
        setSelectedMachineId('');
      }
      return;
    }
    if (lockMachinesToProp && selectedMachineId && !machines.some((m) => m.id === selectedMachineId)) {
      setSelectedMachineId(initialMachineId && machines.some((m) => m.id === initialMachineId) ? initialMachineId : machines[0]?.id || '');
      return;
    }
    let targetMachId = initialMachineId;
    if (!targetMachId && targetUser?.id) {
      const targetAss = fleetAssignments.find((a) => a.operator_id === targetUser.id);
      if (targetAss?.machine_id && machines.some((m) => m.id === targetAss.machine_id)) {
        targetMachId = targetAss.machine_id;
      }
    }
    if (!targetMachId) {
      targetMachId = selectedMachineId || machines[0]?.id || '';
    }
    if (targetMachId && targetMachId !== selectedMachineId) {
      setSelectedMachineId(targetMachId);
    }
  }, [visible, initialMachineId, targetUser?.id, machines, fleetAssignments, selectedMachineId, lockMachinesToProp]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedMachineSearch(machineSearchQuery);
      setVisibleMachineLimit(25);
    }, 150);
    return () => clearTimeout(t);
  }, [machineSearchQuery]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSupervisorSearch(supervisorSearchQuery);
      setVisibleSupervisorLimit(25);
    }, 150);
    return () => clearTimeout(t);
  }, [supervisorSearchQuery]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedOperatorSearch(operatorSearchQuery);
      setVisibleOperatorLimit(25);
    }, 150);
    return () => clearTimeout(t);
  }, [operatorSearchQuery]);

  const triggerHaptic = useCallback(
    (type: 'selection' | 'impact' | 'success' | 'warning' | 'error' = 'selection') => {
      if (type === 'selection') haptics.select();
      else if (type === 'impact') haptics.tap();
      else if (type === 'success') haptics.confirm();
      else if (type === 'warning') haptics.warning();
      else haptics.reject();
    },
    []
  );

  // Sync supervisors & roster on activeMachine / date change
  useEffect(() => {
    if (!visible || !activeMachine) return;

    const hasExplicitMachineSups =
      Array.isArray(activeMachine.supervisor_ids) ||
      Boolean(activeMachine.current_supervisor_id);

    if (initializedSupervisorMachineIdRef.current !== activeMachine.id) {
      if (!hasExplicitMachineSups && isBootstrapLoading) return;
      initializedSupervisorMachineIdRef.current = activeMachine.id;
      const supIds: string[] = Array.isArray(activeMachine.supervisor_ids)
        ? [...activeMachine.supervisor_ids]
        : activeMachine.current_supervisor_id
          ? [activeMachine.current_supervisor_id]
          : allSupervisors.map((s) => s.id);
      const effectiveSupId = targetUser?.role === 'supervisor' ? targetUser.id : initialSupervisorId;
      if (effectiveSupId && !supIds.includes(effectiveSupId)) supIds.push(effectiveSupId);
      setSelectedSupervisorIds((prev) =>
        prev.length === supIds.length && prev.every((id, idx) => id === supIds[idx]) ? prev : supIds
      );
    }

    const activeOnThisMachine = machineRoster;
    setInitialDbAssignments((prev) =>
      prev.length === activeOnThisMachine.length &&
      prev.every((item, idx) => item.id === activeOnThisMachine[idx]?.id)
        ? prev
        : activeOnThisMachine
    );

    const rosterKey = `${activeMachine.id}:${assignmentDate}`;
    if (hasInitializedRosterMachineIdRef.current !== rosterKey) {
      if (isFetchingModalData) return;
      hasInitializedRosterMachineIdRef.current = rosterKey;

      const mapped: OperatorAssignmentRow[] = activeOnThisMachine.map((r) => {
        const joinedOp = Array.isArray(r.operator) ? r.operator[0] : r.operator;
        const opInfo = joinedOp || allOperators.find((o) => o.id === r.operator_id);
        return {
          assignmentId: r.id,
          operatorId: r.operator_id,
          operatorName: opInfo?.full_name || 'Operator',
          employeeId: opInfo?.employee_id || null,
          phone: null,
          email: null,
          shiftCode: isVariableClient ? '' : (r.shift_code || 'S1').toUpperCase(),
          shiftStartTime: isVariableClient
            ? ''
            : formatTo12Hour(r.shift_start_time) || r.shift_start_time || '06:00 AM',
          shiftEndTime: isVariableClient
            ? ''
            : formatTo12Hour(r.shift_end_time) || r.shift_end_time || '02:00 PM',
        };
      });

      const effectiveOpId = targetUser?.role === 'operator' ? targetUser.id : initialOperatorId;
      if (effectiveOpId && !mapped.some((m) => m.operatorId === effectiveOpId) && mapped.length < 3) {
        const opObj =
          allOperators.find((u) => u.id === effectiveOpId) ||
          (targetUser?.id === effectiveOpId ? targetUser : null);
        if (opObj) {
          const usedCodes = new Set(mapped.map((m) => m.shiftCode.toUpperCase()));
          const nextShift =
            clientShifts.find((s) => !usedCodes.has(s.code.toUpperCase())) ||
            clientShifts[0] ||
            DEFAULT_MODAL_SHIFTS[0];
          mapped.push({
            operatorId: opObj.id,
            operatorName: opObj.full_name || 'Operator',
            employeeId: (opObj as any).employee_id || (targetUser as any)?.employee_id || null,
            phone: null,
            email: null,
            shiftCode: isVariableClient ? '' : nextShift.code.toUpperCase(),
            shiftStartTime: isVariableClient ? '' : nextShift.start_time,
            shiftEndTime: isVariableClient ? '' : nextShift.end_time,
          });
        }
      }

      setMachineOperators(mapped);
    } else if (allOperators.length > 0) {
      setMachineOperators((prev) => {
        let hasDiff = false;
        const updated = prev.map((row) => {
          if (row.operatorName === 'Operator' || !row.employeeId) {
            const op = allOperators.find((o) => o.id === row.operatorId);
            if (op && (op.full_name !== row.operatorName || op.employee_id !== row.employeeId)) {
              hasDiff = true;
              return {
                ...row,
                operatorName: op.full_name || row.operatorName,
                employeeId: op.employee_id ?? row.employeeId,
              };
            }
          }
          return row;
        });
        return hasDiff ? updated : prev;
      });
    }
  }, [
    visible,
    activeMachine,
    machineRoster,
    allOperators,
    allSupervisors,
    isBootstrapLoading,
    initialOperatorId,
    initialSupervisorId,
    targetUser,
    clientShifts,
    assignmentDate,
    isFetchingModalData,
    isVariableClient,
  ]);

  const openClientShifts = useMemo((): ClientShiftItem[] => {
    const assignedCodes = new Set(machineOperators.map((o) => o.shiftCode.toUpperCase()));
    const open = clientShifts.filter((s) => !assignedCodes.has(s.code.toUpperCase()));
    return open.length > 0 ? open : clientShifts;
  }, [machineOperators, clientShifts]);

  const nextAvailableShift = useMemo((): ClientShiftItem => {
    const assignedCodes = new Set(machineOperators.map((o) => o.shiftCode.toUpperCase()));
    return (
      clientShifts.find((s) => !assignedCodes.has(s.code.toUpperCase())) ||
      clientShifts[0] ||
      DEFAULT_MODAL_SHIFTS[0]
    );
  }, [machineOperators, clientShifts]);

  const effectiveSelectedAddShift = useMemo((): ClientShiftItem => {
    if (isVariableClient || !clientShifts.length) return nextAvailableShift;
    const assignedCodes = new Set(machineOperators.map((o) => o.shiftCode.toUpperCase()));
    const chosen = clientShifts.find(
      (s) =>
        s.code.toUpperCase() === selectedAddShiftCode.toUpperCase() &&
        !assignedCodes.has(s.code.toUpperCase())
    );
    return chosen || nextAvailableShift;
  }, [clientShifts, isVariableClient, machineOperators, nextAvailableShift, selectedAddShiftCode]);

  const filteredMachines = useMemo(() => {
    const q = debouncedMachineSearch.trim().toLowerCase();
    if (!q) return machines;
    return machines.filter((m) => {
      return (
        (m.machine_id || '').toLowerCase().includes(q) ||
        (m.model || '').toLowerCase().includes(q) ||
        (m.serial_number || '').toLowerCase().includes(q) ||
        (m.client?.company_name || '').toLowerCase().includes(q)
      );
    });
  }, [machines, debouncedMachineSearch]);

  const displayedMachines = useMemo(
    () => filteredMachines.slice(0, visibleMachineLimit),
    [filteredMachines, visibleMachineLimit]
  );

  const filteredSupervisors = useMemo(() => {
    const q = debouncedSupervisorSearch.trim().toLowerCase();
    if (!q) return allSupervisors;
    return allSupervisors.filter(
      (s) =>
        (s.full_name || '').toLowerCase().includes(q) ||
        (s.employee_id || '').toLowerCase().includes(q)
    );
  }, [allSupervisors, debouncedSupervisorSearch]);

  const displayedSupervisors = useMemo(
    () => filteredSupervisors.slice(0, visibleSupervisorLimit),
    [filteredSupervisors, visibleSupervisorLimit]
  );

  const combinedClientRefs = useMemo<OperatorClientAssignmentRef[]>(() => {
    const refs: OperatorClientAssignmentRef[] = [];
    for (const a of fleetAssignments) {
      const mClientRaw = a.machine?.client;
      const mClient = Array.isArray(mClientRaw) ? mClientRaw[0] : mClientRaw;
      const cId = a.machine?.client_id ?? mClient?.id ?? null;
      if (cId && relievedClientIds.has(`${a.operator_id}:${cId}`)) continue;
      refs.push({
        operatorId: a.operator_id,
        clientId: cId,
        clientName: mClient?.company_name ?? null,
        machineId: a.machine_id,
        machineCode: a.machine?.machine_id ?? null,
        shiftCode: a.shift_code ?? null,
        source: 'machine',
      });
    }
    for (const ca of clientAssignments) {
      if (ca.client_id && relievedClientIds.has(`${ca.operator_id}:${ca.client_id}`)) continue;
      const cObj = Array.isArray(ca.client) ? ca.client[0] : ca.client;
      refs.push({
        operatorId: ca.operator_id,
        clientId: ca.client_id,
        clientName: cObj?.company_name ?? null,
        shiftCode: ca.shift_code ?? null,
        source: 'client',
      });
    }
    return refs;
  }, [fleetAssignments, clientAssignments, relievedClientIds]);

  const availableOperators = useMemo(() => {
    const q = debouncedOperatorSearch.trim().toLowerCase();
    const activeClientId = activeMachine?.client_id || null;
    return allOperators.filter((op) => {
      if (op.role && op.role !== 'operator') return false;
      if (op.status !== 'active') return false;
      const otherSameClient = fleetAssignments.filter((a) => {
        if (a.operator_id !== op.id || a.machine_id === selectedMachineId) return false;
        const mClientRaw = a.machine?.client;
        const mClient = Array.isArray(mClientRaw) ? mClientRaw[0] : mClientRaw;
        const cId = a.machine?.client_id ?? mClient?.id ?? null;
        if (!activeClientId || !cId) return true;
        return cId === activeClientId;
      });
      const isAlreadyOnThisMach = machineOperators.filter((a) => a.operatorId === op.id).length;
      if (isVariableClient && isAlreadyOnThisMach >= 1) return false;
      if (isAlreadyOnThisMach >= 3 || isAlreadyOnThisMach + otherSameClient.length >= 3) return false;
      if (!q) return true;
      return (
        (op.full_name || '').toLowerCase().includes(q) ||
        (op.employee_id || '').toLowerCase().includes(q)
      );
    });
  }, [
    allOperators,
    fleetAssignments,
    machineOperators,
    debouncedOperatorSearch,
    selectedMachineId,
    activeMachine?.client_id,
    isVariableClient,
  ]);

  const isSearchingOperatorsStale = Boolean(
    isLoadingOperatorsDropdown &&
      isOperatorsPlaceholderData &&
      debouncedOperatorSearch.trim()
  );

  const displayedOperators = useMemo(
    () => (isSearchingOperatorsStale ? EMPTY_ARRAY : availableOperators.slice(0, visibleOperatorLimit)),
    [availableOperators, isSearchingOperatorsStale, visibleOperatorLimit]
  );

  const toggleMachineDropdown = () => {
    triggerHaptic('selection');
    animateLayout();
    setIsMachineDropdownOpen((prev) => {
      const next = !prev;
      if (next) setHasOpenedMachineDropdown(true);
      return next;
    });
    setIsSupervisorDropdownOpen(false);
    setMachineSearchQuery('');
  };

  const toggleSupervisorDropdown = () => {
    if (!canEditSupervisor) return;
    triggerHaptic('selection');
    animateLayout();
    setIsSupervisorDropdownOpen((prev) => !prev);
    setIsMachineDropdownOpen(false);
    setSupervisorSearchQuery('');
  };

  const toggleAddOperator = () => {
    if (!isAddOperatorOpen && machineRestriction && !isPastAssignment) {
      triggerHaptic('error');
      setSubmitError(machineRestriction.message);
      showToast('error', machineRestriction.title, machineRestriction.message);
      return;
    }
    triggerHaptic('selection');
    animateLayout();
    setIsAddOperatorOpen((prev) => {
      const next = !prev;
      if (!next) {
        setIsOperatorDropdownOpen(false);
        setOperatorSearchQuery('');
      } else {
        setSelectedAddShiftCode(nextAvailableShift.code);
      }
      return next;
    });
  };

  const toggleOperatorDropdown = () => {
    triggerHaptic('selection');
    animateLayout();
    setIsOperatorDropdownOpen((prev) => !prev);
  };

  const handleActivateCurrentMachine = async () => {
    if (!activeMachine?.id || isActivatingMachine) return;
    setIsActivatingMachine(true);
    setSubmitError(null);
    triggerHaptic('selection');
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('activate_machine_for_assignment', {
        p_machine_id: activeMachine.id,
        p_actor_id: authUser?.id || null,
      });
      if (rpcErr) throw new Error(rpcErr.message || 'Failed to activate equipment.');
      if (rpcRes && typeof rpcRes === 'object' && (rpcRes as any).success === false) {
        throw new Error((rpcRes as any).error || 'Failed to activate equipment.');
      }

      setActivatedOverrideIds((prev) => ({ ...prev, [activeMachine.id]: true }));
      triggerHaptic('success');
      showToast(
        'success',
        'Machine Activated',
        `${activeMachine.machine_id || 'Equipment'} is now Active and ready for operator assignment.`
      );
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['machineDetail', activeMachine.id] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data', 'bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data', 'machines'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (err: any) {
      triggerHaptic('error');
      const msg = err?.message || 'Could not activate machine.';
      setSubmitError(msg);
      showToast('error', 'Activation Failed', msg);
    } finally {
      setIsActivatingMachine(false);
    }
  };

  const toggleSupervisor = useCallback((supId: string) => {
    triggerHaptic('selection');
    setSubmitError(null);
    setSelectedSupervisorIds((prev) =>
      prev.includes(supId) ? prev.filter((id) => id !== supId) : [...prev, supId]
    );
  }, [triggerHaptic]);

  const removeSupervisor = (supId: string) => {
    triggerHaptic('impact');
    animateLayout();
    setSubmitError(null);
    setSelectedSupervisorIds((prev) => prev.filter((id) => id !== supId));
  };

  const clearAllSupervisors = () => {
    triggerHaptic('impact');
    animateLayout();
    setSubmitError(null);
    setSelectedSupervisorIds([]);
  };

  const appendOperatorRow = useCallback((op: any) => {
    const shift = effectiveSelectedAddShift;
    const newRow: OperatorAssignmentRow = {
      operatorId: op.id,
      operatorName: op.full_name,
      employeeId: op.employee_id || null,
      phone: null,
      email: null,
      shiftCode: isVariableClient ? '' : shift.code.toUpperCase(),
      shiftStartTime: isVariableClient ? '' : shift.start_time,
      shiftEndTime: isVariableClient ? '' : shift.end_time,
    };

    setMachineOperators((prev) => {
      const next = [...prev, newRow];
      if (next.length >= 3) {
        setIsAddOperatorOpen(false);
        setIsOperatorDropdownOpen(false);
      }
      return next;
    });
    setOperatorSearchQuery('');
  }, [effectiveSelectedAddShift, isVariableClient]);

  const handleAddOperator = useCallback((op: any) => {
    if (machineRestriction && !isPastAssignment) {
      triggerHaptic('error');
      setSubmitError(machineRestriction.message);
      showToast('error', machineRestriction.title, machineRestriction.message);
      return;
    }
    if (op.status && op.status !== 'active') {
      triggerHaptic('error');
      const msg = `${op.full_name || 'Operator'} is ${op.status}. Only active operators can be assigned.`;
      setSubmitError(msg);
      showToast('error', 'Operator Not Active', msg);
      return;
    }
    triggerHaptic('selection');
    animateLayout();
    setSubmitError(null);
    if (machineOperators.length >= 3) return;

    const activeClientId = activeMachine?.client_id || null;
    const isAlreadyOnThisMach = machineOperators.filter((a) => a.operatorId === op.id).length;
    const otherSameClient = fleetAssignments.filter((a) => {
      if (a.operator_id !== op.id || a.machine_id === selectedMachineId) return false;
      const mClientRaw = a.machine?.client;
      const mClient = Array.isArray(mClientRaw) ? mClientRaw[0] : mClientRaw;
      const cId = a.machine?.client_id ?? mClient?.id ?? null;
      if (!activeClientId || !cId) return true;
      return cId === activeClientId;
    });

    if (isVariableClient && isAlreadyOnThisMach >= 1) {
      showToast('warning', 'Already Assigned', `${op.full_name} is already assigned to this machine.`);
      return;
    }

    if (activeClientId) {
      const clientConflict = findOperatorOtherClientConflicts({
        operatorIds: [op.id],
        targetClientId: activeClientId,
        activeAssignments: combinedClientRefs,
        excludeMachineIds: selectedMachineId ? [selectedMachineId] : [],
      })[0];

      if (clientConflict) {
        setPendingCandidateConflict({
          conflict: { ...clientConflict, operatorName: op.full_name || clientConflict.operatorName },
          operator: op,
        });
        return;
      }
    }

    if (isAlreadyOnThisMach >= 3) {
      showToast('warning', 'Shift Limit Reached', `${op.full_name} is already assigned to all 3 shifts on this machine.`);
      return;
    }
    if (isAlreadyOnThisMach + otherSameClient.length >= 3) {
      showToast('warning', 'Shift Limit Reached', `${op.full_name} is already assigned to 3 active shifts (24h maximum).`);
      return;
    }

    appendOperatorRow(op);
  }, [
    machineRestriction,
    isPastAssignment,
    triggerHaptic,
    animateLayout,
    machineOperators,
    activeMachine?.client_id,
    fleetAssignments,
    selectedMachineId,
    isVariableClient,
    combinedClientRefs,
    appendOperatorRow,
  ]);

  const handleRemoveOperator = (index: number) => {
    triggerHaptic('impact');
    animateLayout();
    setSubmitError(null);
    setMachineOperators((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleChangeOperatorShift = (
    index: number,
    shift: { code: string; start_time?: string; end_time?: string }
  ) => {
    triggerHaptic('selection');
    setSubmitError(null);
    setMachineOperators((prev) => {
      const copy = [...prev];
      copy[index] = {
        ...copy[index],
        shiftCode: shift.code.toUpperCase(),
        shiftStartTime: shift.start_time || '06:00 AM',
        shiftEndTime: shift.end_time || '02:00 PM',
      };
      return copy;
    });
  };

  const handleSaveAssignments = async (overrideUnassignOtherClients?: boolean) => {
    if (!activeMachine?.id) return;
    if (savingRef.current) return;
    const effectiveUnassignOtherClients =
      typeof overrideUnassignOtherClients === 'boolean'
        ? overrideUnassignOtherClients
        : unassignOtherClientsConfirmed;
    savingRef.current = true;
    triggerHaptic('selection');
    setSubmitError(null);

    if (isVariableClient) {
      const seenOps = new Set<string>();
      for (const o of machineOperators) {
        if (seenOps.has(o.operatorId)) {
          triggerHaptic('error');
          setSubmitError(`${o.operatorName} is listed multiple times on this machine.`);
          savingRef.current = false;
          return;
        }
        seenOps.add(o.operatorId);
      }
    } else {
      const shiftCodes = machineOperators.map((o) => (o.shiftCode || 'S1').trim().toUpperCase());
      const duplicateShifts = shiftCodes.filter((item, index) => shiftCodes.indexOf(item) !== index);
      if (duplicateShifts.length > 0) {
        triggerHaptic('error');
        setSubmitError(
          `Shift ${duplicateShifts[0]} is assigned to multiple operators on this equipment. Each operator must have a distinct shift.`
        );
        savingRef.current = false;
        return;
      }
    }

    const activeClientId = activeMachine?.client_id || null;
    for (const op of machineOperators) {
      const otherActive = fleetAssignments.filter((a) => {
        if (a.operator_id !== op.operatorId || a.machine_id === activeMachine.id) return false;
        if (!isPastAssignment && a.is_active === false) return false;
        const otherClientRaw = (a as any).machine?.client;
        const otherClient = Array.isArray(otherClientRaw) ? otherClientRaw[0] : otherClientRaw;
        const otherClientId = (a as any).machine?.client_id ?? otherClient?.id ?? null;
        if (activeClientId && otherClientId && otherClientId !== activeClientId) return false;
        return true;
      });
      if (otherActive.length >= 3) {
        triggerHaptic('error');
        setSubmitError(
          `${op.operatorName} has already reached the maximum limit of 3 active shifts (24h) across the fleet.`
        );
        savingRef.current = false;
        return;
      }
      if (
        op.shiftStartTime === 'Flexible' ||
        !hasConfiguredShifts ||
        (activeMachine as any)?.client?.shift_type === 'variable'
      ) {
        continue;
      }
      const opRanges = shiftToMinuteRanges(op.shiftStartTime, op.shiftEndTime);
      for (const other of otherActive) {
        const otherClientRaw = (other as any).machine?.client;
        const otherClient = Array.isArray(otherClientRaw) ? otherClientRaw[0] : otherClientRaw;
        if (
          otherClient?.shift_type === 'variable' ||
          !other.shift_code ||
          !other.shift_start_time ||
          !other.shift_end_time
        ) {
          continue;
        }
        const otherRanges = shiftToMinuteRanges(other.shift_start_time, other.shift_end_time);
        if (doRangesOverlap(opRanges, otherRanges)) {
          triggerHaptic('error');
          const otherMachCode = other.machine?.machine_id || 'another equipment';
          const opTimes = `${formatTo12Hour(op.shiftStartTime) || op.shiftStartTime} – ${formatTo12Hour(op.shiftEndTime) || op.shiftEndTime}`;
          const otherTimes = `${formatTo12Hour(other.shift_start_time) || other.shift_start_time} – ${formatTo12Hour(other.shift_end_time) || other.shift_end_time}`;
          setSubmitError(
            `${op.operatorName}'s Shift ${op.shiftCode} (${opTimes}) collides with active shift on ${otherMachCode} (${otherTimes}). An operator cannot work overlapping shifts.`
          );
          savingRef.current = false;
          return;
        }
      }
    }

    if (machineRestriction && !isPastAssignment && machineOperators.length > 0) {
      triggerHaptic('error');
      setSubmitError(machineRestriction.message);
      showToast('error', machineRestriction.title, machineRestriction.message);
      savingRef.current = false;
      return;
    }

    const currentRosterSnapshot = [...machineOperators];
    const targetMachineSnapshot = { ...activeMachine };
    const selectedSupervisorsSnapshot = [...selectedSupervisorIds];
    setIsSavingRoster(true);

    try {
      const currentUserId = authUser?.id || null;

      const operatorsPayload = currentRosterSnapshot.map((opItem) => ({
        operatorId: opItem.operatorId,
        shiftCode: isVariableClient ? null : opItem.shiftCode,
        shiftStartTime: isVariableClient ? '08:00:00' : normalizeMobile24HourTime(opItem.shiftStartTime),
        shiftEndTime: isVariableClient ? '16:00:00' : normalizeMobile24HourTime(opItem.shiftEndTime),
        notes: isVariableClient ? 'Variable shift assignment' : 'Assigned via operator drawer',
      }));

      const { data: rpcRes, error: rpcErr } = await supabase.rpc('save_machine_roster_on_date_atomic', {
        p_machine_id: targetMachineSnapshot.id,
        p_operators: operatorsPayload,
        p_supervisor_ids: canEditSupervisor ? selectedSupervisorsSnapshot : null,
        p_activate_machine: false,
        p_caller_id: currentUserId,
        p_assignment_date: assignmentDate,
        p_unassign_other_clients: effectiveUnassignOtherClients,
      });

      const rpcErrMsg = (rpcErr as any)?.message || '';
      const rpcErrCode = (rpcErr as any)?.code || '';
      const isDateRpcMissing =
        Boolean(rpcErr) &&
        (rpcErrCode === 'PGRST202' ||
          rpcErrCode === '42883' ||
          rpcErrMsg.includes('save_machine_roster_on_date_atomic') ||
          rpcErrMsg.includes('schema cache') ||
          rpcErrMsg.includes('Could not find the function'));

      if (isDateRpcMissing) {
        throw new Error(
          'Date-based assignment is not available on this deployment yet. Please run the latest database migration.'
        );
      }
      if (rpcErr) throw rpcErr;
      if (rpcRes && typeof rpcRes === 'object' && (rpcRes as any).success === false) {
        const err = new Error((rpcRes as any).error || 'Failed to save machine roster') as Error & {
          code?: string;
          existingClientName?: string;
        };
        err.code = (rpcRes as any).code;
        err.existingClientName = (rpcRes as any).existing_client_name;
        throw err;
      }

      broadcastMobileAssignmentChanged({
        action: 'assigned',
        machineId: targetMachineSnapshot.id,
        operatorId: currentRosterSnapshot[0]?.operatorId || '',
        shiftCode: currentRosterSnapshot[0]?.shiftCode || '',
      });

      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['machineDetail', targetMachineSnapshot.id] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail'] });
      queryClient.invalidateQueries({ queryKey: ['eligibleClientOperators'] });
      queryClient.invalidateQueries({ queryKey: ['userDetail'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data', 'bootstrap'] });
      queryClient.invalidateQueries({
        queryKey: ['assign-personnel-modal-data', 'machine-roster', targetMachineSnapshot.id],
      });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data', 'candidates-rpc'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data', 'fleet-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data', 'client-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });

      triggerHaptic('success');
      showToast(
        'success',
        isTodayAssignment
          ? 'Assignment Saved'
          : isPastAssignment
            ? 'Past Roster Updated'
            : 'Roster Planned',
        isTodayAssignment
          ? 'Operator assignment saved for today.'
          : isPastAssignment
            ? `Corrected the roster for ${assignmentDate}. Today's assignments are untouched.`
            : `Operator assignment planned for ${assignmentDate}.`
      );
      onSuccess?.(currentRosterSnapshot, assignmentDate);
      onClose();
    } catch (err: any) {
      if (err?.code === 'OPERATOR_OTHER_CLIENT_ASSIGNED' && !effectiveUnassignOtherClients) {
        setPendingSaveConflict({
          message: err?.message || 'Operator is currently assigned to another client.',
          existingClientName: err?.existingClientName || 'another client',
        });
        return;
      }
      triggerHaptic('error');
      let msg = err?.message || 'Failed to save assignments to server.';
      if (
        err?.code === 'P0002' ||
        err?.code === 'OPERATOR_CAPACITY_EXCEEDED' ||
        msg.includes('MAX_OPERATOR_SHIFTS_REACHED') ||
        msg.includes('3 active shifts')
      ) {
        msg = 'Operator is already assigned to the maximum limit of 3 active shifts (24h) across the fleet.';
      } else if (err?.code === 'SHIFT_OVERLAP_CONFLICT' || msg.includes('OVERLAPPING_SHIFT_FOR_OPERATOR')) {
        msg = msg || 'Shift schedule conflicts with another active assignment for this operator.';
      }
      setSubmitError(msg);
      showToast('error', 'Unable to Save Roster', msg);
    } finally {
      setIsSavingRoster(false);
      savingRef.current = false;
    }
  };

  // Virtualized dropdown layout measurement
  const [machineRowHeight, setMachineRowHeight] = useState(0);
  const [supervisorRowHeight, setSupervisorRowHeight] = useState(0);

  const handleMachineRowLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    setMachineRowHeight((prev) => (prev === next ? prev : next));
  }, []);

  const handleSupervisorRowLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    setSupervisorRowHeight((prev) => (prev === next ? prev : next));
  }, []);

  const getMachineRowLayout = useMemo(() => {
    if (machineRowHeight <= 0) return undefined;
    return (_data: ArrayLike<MachineOptionItem> | null | undefined, index: number) => ({
      length: machineRowHeight,
      offset: machineRowHeight * index,
      index,
    });
  }, [machineRowHeight]);

  const getSupervisorRowLayout = useMemo(() => {
    if (supervisorRowHeight <= 0) return undefined;
    return (_data: ArrayLike<SupervisorItem> | null | undefined, index: number) => ({
      length: supervisorRowHeight,
      offset: supervisorRowHeight * index,
      index,
    });
  }, [supervisorRowHeight]);

  const dropdownStyles = useMemo(() => {
    const selectedBackground = isDark ? '#082f49' : '#f0f9ff';
    const selectedBorderColor = isDark ? '#38bdf8' : '#bae6fd';
    return {
      machineRow: [
        styles.machineDropdownItem,
        { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
      ],
      machineRowSelected: [
        styles.machineDropdownItem,
        { backgroundColor: selectedBackground, borderColor: selectedBorderColor },
      ],
      machineTitle: { flex: 1, color: theme.colors.ink },
      machineTitleSelected: { flex: 1, color: '#0284c7' },
      machineSerial: { marginTop: 2, color: theme.colors.mute },
      staffRow: [
        styles.staffCardItem,
        { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
      ],
      staffRowSelected: [
        styles.staffCardItem,
        { backgroundColor: theme.colors.canvas, borderColor: '#0284c7' },
      ],
      supervisorName: { flexShrink: 1, color: theme.colors.ink },
      radioIdle: [styles.radioCircle, { borderColor: theme.colors.hairline, backgroundColor: 'transparent' }],
      radioSelected: [styles.radioCircle, { borderColor: '#0284c7', backgroundColor: '#0284c7' }],
      operatorRow: [styles.operatorCandidateItem, { borderBottomColor: theme.colors.hairline }],
      operatorName: { color: theme.colors.ink },
      emptyIcon: { opacity: 0.6 },
      emptyText: { color: theme.colors.mute },
      accentText: { color: '#0284c7' },
      clearSearchButton: { marginTop: 4, paddingVertical: 4, paddingHorizontal: 8 },
    };
  }, [isDark, theme.colors.canvas, theme.colors.hairline, theme.colors.ink, theme.colors.mute]);

  const machineOperatorCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of machineOperators) counts.set(a.operatorId, (counts.get(a.operatorId) || 0) + 1);
    return counts;
  }, [machineOperators]);

  const fleetOtherOperatorCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of fleetAssignments) {
      if (a.machine_id === selectedMachineId) continue;
      counts.set(a.operator_id, (counts.get(a.operator_id) || 0) + 1);
    }
    return counts;
  }, [fleetAssignments, selectedMachineId]);

  const activeMachineId = activeMachine?.id;

  const renderMachineRow = useCallback<ListRenderItem<MachineOptionItem>>(
    ({ item: m, index }) => {
      const isSelected = m.id === activeMachineId;
      const isResolvedActive = Boolean(activatedOverrideIds[m.id]);
      const mHealth = isResolvedActive ? 'active' : m.health_status;
      const mStatus = isResolvedActive ? (m.client_id ? 'rented' : 'active') : m.status;
      const itemStatusBadge =
        mStatus === 'inactive'
          ? ({ label: 'Inactive', variant: 'error' } as const)
          : mHealth === 'breakdown'
            ? ({ label: 'Breakdown', variant: 'error' } as const)
            : mHealth === 'under_maintenance' || mStatus === 'under_maintenance'
              ? ({ label: 'Maintenance', variant: 'warning' } as const)
              : mHealth === 'spare'
                ? ({ label: 'Spare', variant: 'info' } as const)
                : null;

      return (
        <Pressable
          variant="listRow"
          haptic="select"
          pressScale={PRESS.scale}
          onLayout={index === 0 ? handleMachineRowLayout : undefined}
          onPress={() => {
            setSelectedMachineId(m.id);
            setIsMachineDropdownOpen(false);
            setMachineSearchQuery('');
            setSubmitError(null);
          }}
          style={isSelected ? dropdownStyles.machineRowSelected : dropdownStyles.machineRow}
        >
          <View style={styles.flexMinWidthZero}>
            <View style={styles.machineItemTopRow}>
              <Text
                variant="body"
                style={isSelected ? dropdownStyles.machineTitleSelected : dropdownStyles.machineTitle}
                numberOfLines={1}
              >
                {m.model || 'Equipment'}
              </Text>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                ·
              </Text>
              <Text variant="caption" style={[dropdownStyles.machineSerial, { flexShrink: 1 }]} numberOfLines={1}>
                {m.serial_number || '—'}
              </Text>
              {itemStatusBadge && (
                <Badge variant={itemStatusBadge.variant} size="sm" label={itemStatusBadge.label} />
              )}
            </View>
            <View
              style={[
                styles.machineIdChip,
                {
                  backgroundColor: theme.colors.hairlineSoft,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <Text
                variant="micro"
                weight="medium"
                style={{ color: isDark ? 'rgba(212, 212, 212, 0.75)' : 'rgba(82, 82, 82, 0.8)' }}
              >
                {m.machine_id}
              </Text>
            </View>
          </View>
          {isSelected && (
            <View style={styles.checkIconWrap}>
              <Check size={13} color="#ffffff" />
            </View>
          )}
        </Pressable>
      );
    },
    [activeMachineId, activatedOverrideIds, dropdownStyles, handleMachineRowLayout]
  );

  const renderSupervisorRow = useCallback<ListRenderItem<SupervisorItem>>(
    ({ item: staff, index }) => {
      const isSelected = selectedSupervisorIds.includes(staff.id);
      return (
        <Pressable
          variant="listRow"
          haptic="select"
          pressScale={PRESS.scale}
          onLayout={index === 0 ? handleSupervisorRowLayout : undefined}
          onPress={() => toggleSupervisor(staff.id)}
          style={isSelected ? dropdownStyles.staffRowSelected : dropdownStyles.staffRow}
        >
          <View style={styles.flexMinWidthZero}>
            <View style={styles.staffCardTopRow}>
              <Text variant="label" style={dropdownStyles.supervisorName} numberOfLines={1}>
                {staff.full_name}
              </Text>
              {Boolean(staff.employee_id) && (
                <Badge variant="outline" size="sm" label={staff.employee_id || ''} />
              )}
            </View>
          </View>
          <View style={isSelected ? dropdownStyles.radioSelected : dropdownStyles.radioIdle}>
            {isSelected && <Check size={12} color="#ffffff" />}
          </View>
        </Pressable>
      );
    },
    [dropdownStyles, handleSupervisorRowLayout, selectedSupervisorIds, toggleSupervisor]
  );

  const renderOperatorRow = useCallback<ListRenderItem<OperatorOptionItem>>(
    ({ item: op }) => {
      const alreadyOnMach = machineOperatorCounts.get(op.id) || 0;
      const otherFleetCount = fleetOtherOperatorCounts.get(op.id) || 0;
      const totalAssignedCount = Math.min(alreadyOnMach + otherFleetCount, 3);
      const activeClientId = activeMachine?.client_id || null;
      const clientConflict = activeClientId
        ? findOperatorOtherClientConflicts({
            operatorIds: [op.id],
            targetClientId: activeClientId,
            activeAssignments: combinedClientRefs,
            excludeMachineIds: selectedMachineId ? [selectedMachineId] : [],
          })[0] || null
        : null;

      return (
        <Pressable
          variant="listRow"
          haptic="select"
          pressScale={PRESS.scale}
          onPress={() => handleAddOperator(op)}
          style={dropdownStyles.operatorRow}
          accessibilityHint={
            clientConflict
              ? `Currently assigned to ${clientConflict.existingClientName}`
              : totalAssignedCount > 0
                ? `${totalAssignedCount}/3 active assignments`
                : undefined
          }
        >
          <View style={styles.operatorRowInner}>
            <View style={styles.candidateNameRow}>
              <Text variant="label" style={[dropdownStyles.operatorName, { flexShrink: 1 }]} numberOfLines={1}>
                {op.full_name}
              </Text>
              {Boolean(op.employee_id) && (
                <>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    ·
                  </Text>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    {op.employee_id}
                  </Text>
                </>
              )}
              {totalAssignedCount > 0 && (
                <>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    ·
                  </Text>
                  <Text
                    variant="caption"
                    weight="semibold"
                    style={{
                      color:
                        totalAssignedCount >= 3
                          ? isDark ? '#fbbf24' : '#b45309'
                          : theme.colors.mute,
                    }}
                  >
                    {`${totalAssignedCount}/3`}
                  </Text>
                </>
              )}
            </View>
          </View>
        </Pressable>
      );
    },
    [
      activeMachine?.client_id,
      combinedClientRefs,
      dropdownStyles,
      fleetOtherOperatorCounts,
      handleAddOperator,
      isDark,
      machineOperatorCounts,
      selectedMachineId,
      theme.colors.mute,
    ]
  );

  const renderMachineEmpty = useCallback(
    () =>
      isLoadingMachinesDropdown ? (
        <DropdownOptionSkeletonRows
          variant="machine"
          count={computeDropdownSkeletonCount(true, 0, machineTotalCount, 3) || 3}
          backgroundColor={theme.colors.canvas}
          borderColor={theme.colors.hairline}
        />
      ) : (
      <View style={styles.dropdownEmptyRow}>
        <Search size={16} color={theme.colors.mute} style={dropdownStyles.emptyIcon} />
        <Text variant="caption" style={dropdownStyles.emptyText}>
          {machineSearchQuery
            ? `No equipment matching "${machineSearchQuery}"`
            : 'No equipment available'}
        </Text>
        {Boolean(machineSearchQuery) && (
          <Pressable
            variant="ghost"
            haptic="tap"
            onPress={() => setMachineSearchQuery('')}
            style={dropdownStyles.clearSearchButton}
          >
            <Text variant="caption" style={dropdownStyles.accentText}>Clear search</Text>
          </Pressable>
        )}
      </View>
      ),
    [
      dropdownStyles,
      isLoadingMachinesDropdown,
      machineSearchQuery,
      machineTotalCount,
      theme.colors.canvas,
      theme.colors.hairline,
      theme.colors.mute,
    ]
  );

  const renderSupervisorEmpty = useCallback(
    () =>
      isLoadingSupervisors ? (
        <DropdownOptionSkeletonRows
          variant="supervisor"
          count={3}
          backgroundColor={theme.colors.canvas}
          borderColor={theme.colors.hairline}
        />
      ) : (
      <View style={styles.dropdownEmptyRow}>
        <Search size={16} color={theme.colors.mute} style={dropdownStyles.emptyIcon} />
        <Text variant="caption" style={dropdownStyles.emptyText}>
          {supervisorSearchQuery
            ? `No supervisors matching "${supervisorSearchQuery}"`
            : 'No supervisors available'}
        </Text>
        {Boolean(supervisorSearchQuery) && (
          <Pressable
            variant="ghost"
            haptic="tap"
            onPress={() => setSupervisorSearchQuery('')}
            style={dropdownStyles.clearSearchButton}
          >
            <Text variant="caption" style={dropdownStyles.accentText}>Clear search</Text>
          </Pressable>
        )}
      </View>
      ),
    [dropdownStyles, isLoadingSupervisors, supervisorSearchQuery, theme.colors.canvas, theme.colors.hairline, theme.colors.mute]
  );

  const renderOperatorEmpty = useCallback(
    () =>
      isLoadingOperatorsDropdown ? (
        <DropdownOptionSkeletonRows
          variant="operator"
          count={computeDropdownSkeletonCount(true, 0, candidatesTotalCount, 3) || 3}
          backgroundColor={theme.colors.canvas}
          borderColor={theme.colors.hairline}
        />
      ) : (
      <View style={styles.dropdownEmptyRow}>
        <Search size={16} color={theme.colors.mute} style={dropdownStyles.emptyIcon} />
        <Text variant="caption" style={dropdownStyles.emptyText}>
          {operatorSearchQuery
            ? `No operators matching "${operatorSearchQuery}"`
            : 'All operators currently assigned'}
        </Text>
        {Boolean(operatorSearchQuery) && (
          <Pressable
            variant="ghost"
            haptic="tap"
            onPress={() => setOperatorSearchQuery('')}
            style={dropdownStyles.clearSearchButton}
          >
            <Text variant="caption" style={dropdownStyles.accentText}>Clear search</Text>
          </Pressable>
        )}
      </View>
      ),
    [
      candidatesTotalCount,
      dropdownStyles,
      isLoadingOperatorsDropdown,
      operatorSearchQuery,
      theme.colors.canvas,
      theme.colors.hairline,
      theme.colors.mute,
    ]
  );

  const renderMachineFooter = useCallback(() => {
    const remainingSkel =
      isLoadingMachinesDropdown && displayedMachines.length > 0
        ? computeDropdownSkeletonCount(
            true,
            machineSearchQuery.trim() ? machines.length : displayedMachines.length,
            machineTotalCount,
            3
          )
        : 0;
    const hasMoreLocal = filteredMachines.length > visibleMachineLimit;
    if (remainingSkel === 0 && !hasMoreLocal) return null;
    return (
      <View>
        {remainingSkel > 0 && (
          <DropdownOptionSkeletonRows
            variant="machine"
            count={remainingSkel}
            backgroundColor={theme.colors.canvas}
            borderColor={theme.colors.hairline}
          />
        )}
        {hasMoreLocal && (
          <Pressable
            variant="ghost"
            haptic="tap"
            onPress={() => setVisibleMachineLimit((prev) => prev + 25)}
            style={styles.showMoreRow}
          >
            <Text variant="caption" style={dropdownStyles.accentText}>
              Show more ({filteredMachines.length - visibleMachineLimit} remaining)
            </Text>
          </Pressable>
        )}
      </View>
    );
  }, [
    displayedMachines.length,
    dropdownStyles.accentText,
    filteredMachines.length,
    isLoadingMachinesDropdown,
    machineSearchQuery,
    machineTotalCount,
    machines.length,
    theme.colors.canvas,
    theme.colors.hairline,
    visibleMachineLimit,
  ]);

  const renderSupervisorFooter = useCallback(() => {
    const showLoadingTail = isLoadingSupervisors && displayedSupervisors.length > 0;
    const hasMoreLocal = filteredSupervisors.length > visibleSupervisorLimit;
    if (!showLoadingTail && !hasMoreLocal) return null;
    return (
      <View>
        {showLoadingTail && (
          <DropdownOptionSkeletonRows
            variant="supervisor"
            count={2}
            backgroundColor={theme.colors.canvas}
            borderColor={theme.colors.hairline}
          />
        )}
        {hasMoreLocal && (
          <Pressable
            variant="ghost"
            haptic="tap"
            onPress={() => setVisibleSupervisorLimit((prev) => prev + 25)}
            style={styles.showMoreRow}
          >
            <Text variant="caption" style={dropdownStyles.accentText}>
              Show more ({filteredSupervisors.length - visibleSupervisorLimit} remaining)
            </Text>
          </Pressable>
        )}
      </View>
    );
  }, [
    displayedSupervisors.length,
    dropdownStyles.accentText,
    filteredSupervisors.length,
    isLoadingSupervisors,
    theme.colors.canvas,
    theme.colors.hairline,
    visibleSupervisorLimit,
  ]);

  const renderOperatorFooter = useCallback(() => {
    const isLoadingTail =
      isLoadingOperatorsDropdown &&
      displayedOperators.length > 0 &&
      !isSearchingOperatorsStale;
    const hasMoreLocal = availableOperators.length > visibleOperatorLimit;
    if (!isLoadingTail && !hasMoreLocal && !candidatesHasMore) return null;
    return (
      <View>
        {isLoadingTail && (
          <DropdownOptionSkeletonRows
            variant="operator"
            count={2}
            backgroundColor={theme.colors.canvas}
            borderColor={theme.colors.hairline}
          />
        )}
        {hasMoreLocal ? (
          <Pressable
            variant="ghost"
            haptic="tap"
            onPress={() => setVisibleOperatorLimit((prev) => prev + 25)}
            style={styles.showMoreRow}
          >
            <Text variant="caption" style={dropdownStyles.accentText}>
              Show more ({availableOperators.length - visibleOperatorLimit} remaining)
            </Text>
          </Pressable>
        ) : candidatesHasMore ? (
          <Pressable
            variant="ghost"
            haptic="tap"
            disabled={isLoadingOperatorsDropdown}
            onPress={() => setCandidateLimit((prev) => prev + 60)}
            style={styles.showMoreRow}
          >
            <Text variant="caption" style={dropdownStyles.accentText}>
              {isLoadingOperatorsDropdown
                ? 'Loading more operators...'
                : typeof candidatesTotalCount === 'number'
                  ? `Load more operators (${allOperators.length} of ${candidatesTotalCount})`
                  : 'Load more operators'}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  }, [
    allOperators.length,
    availableOperators.length,
    candidatesHasMore,
    candidatesTotalCount,
    displayedOperators.length,
    dropdownStyles.accentText,
    isLoadingOperatorsDropdown,
    isSearchingOperatorsStale,
    theme.colors.canvas,
    theme.colors.hairline,
    visibleOperatorLimit,
  ]);

  const drawerTitle = targetUser
    ? targetUser.role === 'operator'
      ? 'Assign Machine Operator'
      : 'Assign Machinery'
    : hasConfiguredShifts
      ? 'Assign Operator to Shift'
      : 'Assign Operator to Machinery';

  const drawerSubtitle = targetUser?.full_name
    ? `${targetUser.full_name} • ${(targetUser.role || 'operator').toUpperCase()}`
    : 'Configure equipment shifts and operators';

  const drawerBody = (
    <View style={[styles.drawerContainer, { backgroundColor: theme.colors.canvasElevated }]}>
      {/* Pinned Header */}
      <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
        <View style={styles.headerTitleWrap}>
          <Text variant="heading" weight="bold" style={{ color: theme.colors.ink }} numberOfLines={1}>
            {drawerTitle}
          </Text>
          <Text
            variant="caption"
            style={[styles.headerSubtitle, { color: theme.colors.mute }]}
            numberOfLines={1}
          >
            {drawerSubtitle}
          </Text>
        </View>

        <Pressable
          variant="iconButton"
          haptic="tap"
          hitSlopToMin48
          onPress={onClose}
          disabled={isSavingRoster}
          style={[
            styles.closeBtn,
            {
              backgroundColor: theme.colors.canvas,
              borderColor: theme.colors.hairline,
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Close drawer"
        >
          <X size={15} color={theme.colors.body} />
        </Pressable>
      </View>

      {/* Scrollable Body */}
      {loadingData ? (
        <ScrollView style={styles.scrollArea} contentContainerStyle={styles.scrollContent}>
          <AssignOperatorDrawerSkeleton />
        </ScrollView>
      ) : (
        <FlatList
          style={styles.scrollArea}
          data={MODAL_BODY_SPACERS}
          renderItem={renderModalBodySpacer}
          keyExtractor={keyExtractorByItemId}
          keyboardShouldPersistTaps="handled"
          removeClippedSubviews={false}
          ListHeaderComponent={
            <View style={styles.scrollContent}>
              <View>
                <MotionCollapsible
                  expanded={Boolean(submitError)}
                  spacingBottom={spacingNumeric.sm + 2}
                >
                  {retainedSubmitError ? (
                    <View
                      accessibilityRole="alert"
                      style={[
                        styles.errorBanner,
                        {
                          backgroundColor: isDark ? '#450a0a' : '#fef2f2',
                          borderColor: isDark ? '#991b1b' : '#fecaca',
                        },
                      ]}
                    >
                      <AlertCircle size={15} color="#ef4444" style={{ marginTop: 1 }} />
                      <Text variant="caption" style={styles.errorText}>{retainedSubmitError}</Text>
                    </View>
                  ) : null}
                </MotionCollapsible>

                {/* SECTION 1: EQUIPMENT */}
              <View
                style={[
                  styles.sectionCard,
                  { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
                ]}
                {...({ 'data-dropdown-container': 'true' } as any)}
              >
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionLabelWithIcon}>
                    <Truck size={13} color="#0284c7" />
                    <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute }}>
                      SELECT MACHINERY EQUIPMENT
                    </Text>
                    <Text variant="micro" style={{ color: '#ef4444' }}>*</Text>
                  </View>
                  <Badge variant="outline" size="sm" label={`${machineTotalCount} Total`} />
                </View>

                <Pressable
                  variant="card"
                  haptic="select"
                  pressScale={PRESS.scale}
                  disabled={Boolean(lockMachinesToProp && machines.length === 0)}
                  onPress={toggleMachineDropdown}
                  style={[
                    styles.selectTriggerBtn,
                    {
                      backgroundColor: theme.colors.canvasElevated,
                      borderColor: isMachineDropdownOpen ? '#0284c7' : theme.colors.hairline,
                      opacity: lockMachinesToProp && machines.length === 0 ? 0.65 : 1,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Select machine"
                >
                  <View style={styles.triggerValueCol}>
                    {lockMachinesToProp && machines.length === 0 ? (
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        No machines assigned to this client
                      </Text>
                    ) : (
                      <>
                        <View style={styles.machineItemTopRow}>
                          {activeMachine?.model && (
                            <Text variant="body" weight="semibold" style={{ color: theme.colors.ink, flexShrink: 1 }} numberOfLines={1}>
                              {activeMachine.model}
                            </Text>
                          )}
                          {activeMachine?.model && (
                            <Text variant="caption" style={{ color: theme.colors.mute }}>
                              ·
                            </Text>
                          )}
                          <Text
                            variant="caption"
                            style={{ color: theme.colors.mute, flexShrink: 1 }}
                            numberOfLines={1}
                          >
                            {activeMachine?.serial_number || '—'}
                          </Text>
                          {machineRestriction && (
                            <Badge variant={machineRestriction.badgeVariant} size="sm" label={machineRestriction.label} />
                          )}
                        </View>
                        {activeMachine?.machine_id ? (
                          <View
                            style={[
                              styles.machineIdChip,
                              {
                                backgroundColor: theme.colors.hairlineSoft,
                                borderColor: theme.colors.hairline,
                              },
                            ]}
                          >
                            <Text
                              variant="micro"
                              weight="medium"
                              style={{ color: isDark ? 'rgba(212, 212, 212, 0.75)' : 'rgba(82, 82, 82, 0.8)' }}
                            >
                              {activeMachine.machine_id}
                            </Text>
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>
                  <ChevronDown
                    size={15}
                    color={isMachineDropdownOpen ? '#0284c7' : theme.colors.mute}
                    style={{ transform: [{ rotate: isMachineDropdownOpen ? '180deg' : '0deg' }] }}
                  />
                </Pressable>
                {lockMachinesToProp && machines.length === 0 && (
                  <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 6 }}>
                    Assign a machine to this client first before assigning operators.
                  </Text>
                )}

                {isMachineDropdownOpen && (
                  <View
                    style={[
                      styles.dropdownInlinePanel,
                      { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
                    ]}
                  >
                    <SearchInput
                      placeholder="Search by Model, Code, S/N..."
                      value={machineSearchQuery}
                      onChangeText={setMachineSearchQuery}
                      autoFocus
                      containerStyle={styles.searchBoxOverride}
                    />
                    <FlatList
                      style={[styles.dropdownListScroll, { maxHeight: maxDropdownListHeight }]}
                      contentContainerStyle={styles.dropdownListScrollContent}
                      keyboardShouldPersistTaps="handled"
                      nestedScrollEnabled
                      data={displayedMachines}
                      renderItem={renderMachineRow}
                      keyExtractor={keyExtractorByItemId}
                      getItemLayout={getMachineRowLayout}
                      initialNumToRender={DROPDOWN_INITIAL_NUM_TO_RENDER}
                      maxToRenderPerBatch={DROPDOWN_MAX_TO_RENDER_PER_BATCH}
                      windowSize={DROPDOWN_WINDOW_SIZE}
                      updateCellsBatchingPeriod={DROPDOWN_UPDATE_CELLS_BATCHING_PERIOD}
                      removeClippedSubviews={Platform.OS === 'android'}
                      ListEmptyComponent={renderMachineEmpty}
                      ListFooterComponent={renderMachineFooter}
                    />
                  </View>
                )}
              </View>
              </View>

              {/* SECTION 2: ASSIGNMENT DATE */}
              <View>
              <View
                style={[
                  styles.sectionCard,
                  { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
                ]}
              >
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionLabelWithIcon}>
                    <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute }}>
                      ASSIGNMENT DATE
                    </Text>
                    <Text variant="micro" style={{ color: '#ef4444' }}>*</Text>
                  </View>
                  {!isTodayAssignment && (
                    <Pressable
                      variant="ghost"
                      haptic="tap"
                      onPress={() => {
                        setAssignmentDate(todayIst);
                        setSubmitError(null);
                      }}
                      style={{ paddingVertical: 4, paddingHorizontal: 8 }}
                    >
                      <Text variant="caption" weight="semibold" style={{ color: '#0284c7' }}>
                        Today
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
                    triggerHaptic('selection');
                    setSubmitError(null);
                    setAssignmentDate(resolveAssignmentDate(nextDate));
                  }}
                  maxDaysOld={ASSIGNMENT_DATE_WINDOW_PAST_DAYS}
                  allowFutureDays={ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS}
                  showRelativeBadge
                  disabled={savingRef.current || isSavingRoster}
                />
              </View>

              {/* MACHINE RESTRICTION BANNER — smooth UI-thread grow/shrink (zero gap snap) */}
              <MotionCollapsible
                expanded={Boolean(activeMachineRestriction)}
                spacingTop={spacingNumeric.sm + 2}
              >
                {retainedMachineRestriction ? (
                  <View
                    accessibilityRole="alert"
                    style={[
                      styles.maintenanceWarningBanner,
                      {
                        backgroundColor:
                          retainedMachineRestriction.kind === 'under_maintenance'
                            ? isDark ? '#451a03' : '#fffbeb'
                            : retainedMachineRestriction.kind === 'spare'
                              ? isDark ? '#083344' : '#ecfeff'
                              : isDark ? '#450a0a' : '#fef2f2',
                        borderColor:
                          retainedMachineRestriction.kind === 'under_maintenance'
                            ? isDark ? '#92400e' : '#fcd34d'
                            : retainedMachineRestriction.kind === 'spare'
                              ? isDark ? '#155e75' : '#a5f3fc'
                              : isDark ? '#991b1b' : '#fca5a5',
                      },
                    ]}
                  >
                    {retainedMachineRestriction.kind === 'under_maintenance' ? (
                      <Wrench size={16} color={isDark ? '#fbbf24' : '#d97706'} style={{ marginTop: 2 }} />
                    ) : retainedMachineRestriction.kind === 'spare' ? (
                      <Info size={16} color={isDark ? '#22d3ee' : '#0891b2'} style={{ marginTop: 2 }} />
                    ) : (
                      <AlertTriangle size={16} color={isDark ? '#f87171' : '#dc2626'} style={{ marginTop: 2 }} />
                    )}
                    <View style={{ flex: 1, gap: 6 }}>
                      <View style={styles.restrictionTitleRow}>
                        <Text
                          variant="label"
                          style={{
                            color:
                              retainedMachineRestriction.kind === 'under_maintenance'
                                ? isDark ? '#fcd34d' : '#92400e'
                                : retainedMachineRestriction.kind === 'spare'
                                  ? isDark ? '#a5f3fc' : '#155e75'
                                  : isDark ? '#fca5a5' : '#991b1b',
                            flexShrink: 1,
                          }}
                        >
                          {retainedMachineRestriction.title}
                        </Text>
                        <Badge
                          variant={retainedMachineRestriction.badgeVariant}
                          size="sm"
                          label={retainedMachineRestriction.label}
                        />
                      </View>
                      <Text
                        variant="caption"
                        style={{
                          color:
                            retainedMachineRestriction.kind === 'under_maintenance'
                              ? isDark ? '#fde68a' : '#b45309'
                              : retainedMachineRestriction.kind === 'spare'
                                ? isDark ? '#cffafe' : '#0e7490'
                                : isDark ? '#fecaca' : '#b91c1c',
                        }}
                      >
                        {retainedMachineRestriction.message}
                      </Text>
                      {retainedMachineRestriction.canQuickActivate && (
                        <Pressable
                          variant="primary"
                          haptic="select"
                          disabled={isActivatingMachine || isSavingRoster}
                          onPress={handleActivateCurrentMachine}
                          style={styles.activateBtn}
                        >
                          <CheckCircle2 size={14} color="#ffffff" />
                          <Text variant="caption" weight="semibold" style={{ color: '#ffffff' }}>
                            {isActivatingMachine ? 'Activating...' : 'Mark Active'}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                ) : null}
              </MotionCollapsible>
              </View>

              {/* SECTION 3: ASSIGNED SUPERVISORS (Name & Employee ID only — zero PII) */}
              <View
                style={[
                  styles.sectionCard,
                  { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
                ]}
                {...({ 'data-dropdown-container': 'true' } as any)}
              >
                <View style={styles.sectionHeaderRow}>
                  <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute }}>
                    ASSIGNED SUPERVISORS
                  </Text>
                  {!canEditSupervisor && <Badge variant="outline" size="sm" label="Read Only" />}
                </View>

                {!canEditSupervisor && (
                  <View
                    style={[
                      styles.supervisorReadOnlyBanner,
                      { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#f3f4f6' },
                    ]}
                  >
                    <Shield size={12} color={theme.colors.mute} />
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      Supervisors cannot reassign machine supervisors.
                    </Text>
                  </View>
                )}

                <Pressable
                  variant="card"
                  haptic="select"
                  pressScale={PRESS.scale}
                  disabled={!canEditSupervisor}
                  onPress={toggleSupervisorDropdown}
                  style={[
                    styles.supervisorTriggerBtn,
                    {
                      backgroundColor: theme.colors.canvasElevated,
                      borderColor: isSupervisorDropdownOpen ? '#0284c7' : theme.colors.hairline,
                      opacity: !canEditSupervisor ? 0.85 : 1,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Select supervisors"
                >
                  <View style={styles.supervisorChipsContainer}>
                    {selectedSupervisorIds.length === 0 ? (
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {canEditSupervisor ? 'Search & assign supervisors...' : 'No supervisors assigned'}
                      </Text>
                    ) : (
                      selectedSupervisorIds.map((sId) => {
                        const sup = allSupervisors.find((s) => s.id === sId);
                        const name = sup?.full_name || 'Supervisor';
                        return (
                          <View
                            key={sId}
                            style={[
                              styles.supervisorChip,
                              { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
                            ]}
                          >
                            <Text variant="label" style={{ color: theme.colors.ink }}>{name}</Text>
                            {Boolean(sup?.employee_id) && (
                              <Badge variant="outline" size="sm" label={sup?.employee_id || ''} />
                            )}
                            {canEditSupervisor && (
                              <Pressable
                                variant="iconButton"
                                haptic="tap"
                                hitSlopToMin48
                                onPress={(e) => {
                                  // @ts-ignore
                                  e?.stopPropagation?.();
                                  removeSupervisor(sId);
                                }}
                                style={styles.chipRemoveBtn}
                                accessibilityLabel={`Remove ${name}`}
                              >
                                <X size={12} color={theme.colors.mute} />
                              </Pressable>
                            )}
                          </View>
                        );
                      })
                    )}
                  </View>

                  <View style={styles.supervisorTriggerRightActions}>
                    {canEditSupervisor && selectedSupervisorIds.length > 0 && (
                      <Pressable
                        variant="ghost"
                        haptic="tap"
                        hitSlopToMin48
                        onPress={(e) => {
                          // @ts-ignore
                          e?.stopPropagation?.();
                          clearAllSupervisors();
                        }}
                      >
                        <Text variant="caption" style={{ color: theme.colors.mute }}>Clear</Text>
                      </Pressable>
                    )}
                    {canEditSupervisor ? (
                      <ChevronDown
                        size={15}
                        color={isSupervisorDropdownOpen ? '#0284c7' : theme.colors.mute}
                        style={{ transform: [{ rotate: isSupervisorDropdownOpen ? '180deg' : '0deg' }] }}
                      />
                    ) : (
                      <Lock size={13} color={theme.colors.mute} />
                    )}
                  </View>
                </Pressable>

                {isSupervisorDropdownOpen && (
                  <View
                    style={[
                      styles.dropdownInlinePanel,
                      { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
                    ]}
                  >
                    <SearchInput
                      placeholder="Search supervisors by name or ID..."
                      value={supervisorSearchQuery}
                      onChangeText={setSupervisorSearchQuery}
                      autoFocus
                      containerStyle={styles.searchBoxOverride}
                    />
                    <View style={[styles.supervisorSubHeader, { borderBottomColor: theme.colors.hairline }]}>
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {selectedSupervisorIds.length} of {allSupervisors.length} selected
                      </Text>
                      <Pressable variant="ghost" haptic="tap" hitSlopToMin48 onPress={clearAllSupervisors}>
                        <Text variant="caption" style={{ color: '#0284c7' }}>
                          {selectedSupervisorIds.length > 0 ? 'Deselect All' : 'Select'}
                        </Text>
                      </Pressable>
                    </View>
                    <FlatList
                      style={[styles.dropdownListScroll, { maxHeight: maxDropdownListHeight }]}
                      contentContainerStyle={styles.dropdownListScrollContent}
                      keyboardShouldPersistTaps="handled"
                      nestedScrollEnabled
                      data={displayedSupervisors}
                      renderItem={renderSupervisorRow}
                      keyExtractor={keyExtractorByItemId}
                      getItemLayout={getSupervisorRowLayout}
                      initialNumToRender={DROPDOWN_INITIAL_NUM_TO_RENDER}
                      maxToRenderPerBatch={DROPDOWN_MAX_TO_RENDER_PER_BATCH}
                      windowSize={DROPDOWN_WINDOW_SIZE}
                      updateCellsBatchingPeriod={DROPDOWN_UPDATE_CELLS_BATCHING_PERIOD}
                      removeClippedSubviews={Platform.OS === 'android'}
                      ListEmptyComponent={renderSupervisorEmpty}
                      ListFooterComponent={renderSupervisorFooter}
                    />
                  </View>
                )}
              </View>

              {/* SECTION 4: ASSIGNED OPERATORS */}
              <View
                style={[
                  styles.sectionCard,
                  { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline },
                ]}
              >
                <View style={styles.sectionHeaderRow}>
                  <Text variant="micro" weight="semibold" style={{ color: theme.colors.mute }}>
                    {hasConfiguredShifts
                      ? isTodayAssignment
                        ? 'ASSIGNED OPERATORS (24H)'
                        : `ASSIGNED OPERATORS · ${assignmentDate}`
                      : isTodayAssignment
                        ? 'ASSIGNED EQUIPMENT OPERATORS'
                        : `ASSIGNED EQUIPMENT OPERATORS · ${assignmentDate}`}
                  </Text>
                  <Badge
                    variant={machineOperators.length > 0 ? 'success' : 'outline'}
                    size="sm"
                    label={
                      hasConfiguredShifts
                        ? `${machineOperators.length}/3 Shifts`
                        : `${machineOperators.length}/3 Assigned`
                    }
                  />
                </View>

                <View style={styles.operatorsListContainer}>
                  {isLoadingRoster ? (
                    <View style={{ gap: 8 }}>
                      <Skeleton width="100%" height={56} borderRadius={radiusNumeric.md} />
                    </View>
                  ) : machineOperators.length === 0 ? (
                    <View
                      style={[
                        styles.emptyOperatorsWell,
                        { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
                      ]}
                    >
                      <Users size={22} color={theme.colors.mute} style={{ opacity: 0.6 }} />
                      <Text variant="label" weight="semibold" style={{ color: theme.colors.ink, marginTop: 4 }}>
                        {isPastAssignment
                          ? 'No Operators Assigned on that Date'
                          : isFuturePlan
                            ? 'No Operators Planned for Tomorrow'
                            : 'No Operators Assigned to this Machine'}
                      </Text>
                      <Text variant="caption" style={{ color: theme.colors.mute, textAlign: 'center' }}>
                        {hasConfiguredShifts
                          ? 'Tap below to assign a shift operator.'
                          : 'Tap below to assign an operator.'}
                      </Text>
                    </View>
                  ) : (
                    machineOperators.map((item, idx) => (
                      <View
                        key={`${item.operatorId}-${item.shiftCode}-${idx}`}
                        style={[
                          styles.operatorCard,
                          { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
                        ]}
                      >
                        <View style={styles.operatorCardHeader}>
                          <View style={styles.operatorCardLeftInfo}>
                            <View
                              style={[
                                styles.avatarCircle,
                                { backgroundColor: isDark ? '#ffffff' : '#171717' },
                              ]}
                            >
                              <Text
                                variant="micro"
                                weight="bold"
                                style={{ color: isDark ? '#171717' : '#ffffff' }}
                              >
                                {getUserInitials(item.operatorName)}
                              </Text>
                            </View>

                            <View style={styles.flexMinWidthZero}>
                              <View style={styles.operatorNameAndBadgeRow}>
                                <Text
                                  variant="label"
                                  weight="semibold"
                                  style={{ color: theme.colors.ink, flexShrink: 1 }}
                                  numberOfLines={1}
                                >
                                  {item.operatorName}
                                </Text>
                                {hasConfiguredShifts && (
                                  <Badge variant="info" size="sm" label={`SHIFT ${item.shiftCode}`} />
                                )}
                              </View>
                              {(Boolean(item.employeeId) ||
                                (hasConfiguredShifts && Boolean(item.shiftStartTime && item.shiftEndTime))) && (
                                <View style={styles.operatorMetaRow}>
                                  {Boolean(item.employeeId) && (
                                    <Text variant="caption" style={{ color: theme.colors.mute }} numberOfLines={1}>
                                      {item.employeeId}
                                    </Text>
                                  )}
                                  {hasConfiguredShifts && Boolean(item.shiftStartTime && item.shiftEndTime) && (
                                    <Text variant="caption" style={{ color: theme.colors.ink }} numberOfLines={1}>
                                      {item.employeeId ? '• ' : ''}
                                      {item.shiftStartTime} – {item.shiftEndTime}
                                    </Text>
                                  )}
                                </View>
                              )}
                            </View>
                          </View>

                          <Pressable
                            variant="iconButton"
                            haptic="tap"
                            hitSlopToMin48
                            onPress={() => handleRemoveOperator(idx)}
                            style={styles.trashBtn}
                            accessibilityLabel={`Remove ${item.operatorName}`}
                          >
                            <Trash2 size={16} color="#ef4444" />
                          </Pressable>
                        </View>

                        {hasConfiguredShifts && (
                          <View style={[styles.shiftSelectorSection, { borderTopColor: theme.colors.hairline }]}>
                            <View style={styles.shiftSelectorLabelRow}>
                              <Clock size={11} color="#0284c7" />
                              <Text variant="micro" style={{ color: theme.colors.mute }}>
                                SELECT ASSIGNED SHIFT:
                              </Text>
                            </View>
                            <ShiftCardSelector
                              shiftCodes={clientShifts}
                              selectedCode={item.shiftCode}
                              onSelect={(sc) =>
                                handleChangeOperatorShift(idx, {
                                  ...sc,
                                  start_time: sc.start_time || '06:00 AM',
                                  end_time: sc.end_time || '02:00 PM',
                                })
                              }
                            />
                          </View>
                        )}
                      </View>
                    ))
                  )}
                </View>

                {machineOperators.length < 3 ? (
                  <View style={styles.addOperatorSection}>
                    <Pressable
                      variant="card"
                      haptic="select"
                      pressScale={PRESS.scale}
                      disabled={!activeMachine?.id || isSavingRoster || isLoadingRoster}
                      onPress={toggleAddOperator}
                      style={[
                        styles.addOperatorAccordionTrigger,
                        {
                          backgroundColor: theme.colors.canvasElevated,
                          borderColor: theme.colors.hairline,
                          opacity: !activeMachine?.id || isSavingRoster || isLoadingRoster ? 0.5 : 1,
                        },
                      ]}
                      accessibilityRole="button"
                    >
                      <View style={styles.addOperatorTriggerLeft}>
                        <Plus size={14} color="#0284c7" />
                        <Text variant="label" weight="medium" style={{ color: theme.colors.ink, flexShrink: 1 }}>
                          {hasConfiguredShifts
                            ? 'Assign Operator to Shift'
                            : 'Assign Operator to Machinery'}
                        </Text>
                      </View>
                      <ChevronDown
                        size={14}
                        color={theme.colors.mute}
                        style={{ transform: [{ rotate: isAddOperatorOpen ? '180deg' : '0deg' }] }}
                      />
                    </Pressable>

                    <MotionCollapsible expanded={isAddOperatorOpen} spacingTop={8}>
                      <View
                        style={[
                          styles.addOperatorExpandedPanel,
                          { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
                        ]}
                      >
                        {hasConfiguredShifts && (
                          <View style={styles.addOperatorShiftStepWrap}>
                            <View style={styles.shiftSelectorLabelRow}>
                              <Clock size={11} color="#0284c7" />
                              <Text variant="micro" style={{ color: theme.colors.mute }}>
                                SELECT SHIFT SCHEDULE:
                              </Text>
                            </View>
                            <ShiftCardSelector
                              shiftCodes={openClientShifts}
                              selectedCode={effectiveSelectedAddShift.code}
                              onSelect={(sc) => setSelectedAddShiftCode(sc.code)}
                            />
                          </View>
                        )}

                        <Pressable
                          variant="card"
                          haptic="select"
                          pressScale={PRESS.scale}
                          onPress={toggleOperatorDropdown}
                          style={[
                            styles.operatorDropdownTrigger,
                            {
                              backgroundColor: theme.colors.canvas,
                              borderColor: isOperatorDropdownOpen ? '#0284c7' : theme.colors.hairline,
                            },
                          ]}
                          accessibilityRole="button"
                        >
                          <View style={styles.addOperatorTriggerLeft}>
                            <Search size={14} color="#0284c7" />
                            <Text variant="label" weight="medium" style={{ color: theme.colors.ink }} numberOfLines={1}>
                              {hasConfiguredShifts
                                ? `Select Operator for Shift ${effectiveSelectedAddShift.code}`
                                : 'Select Operator'}
                            </Text>
                          </View>
                          <View style={styles.operatorTriggerMetaWrap}>
                            <Text variant="micro" style={{ color: theme.colors.mute }}>
                              {isLoadingOperatorsDropdown
                                ? 'Loading...'
                                : isOperatorDropdownOpen
                                  ? `${availableOperators.length}`
                                  : 'Tap to load'}
                            </Text>
                            <ChevronDown
                              size={14}
                              color={theme.colors.mute}
                              style={{ transform: [{ rotate: isOperatorDropdownOpen ? '180deg' : '0deg' }] }}
                            />
                          </View>
                        </Pressable>

                        {isOperatorDropdownOpen && (
                          <View style={styles.operatorListPanel}>
                            <SearchInput
                              placeholder="Search active operator by name or ID..."
                              value={operatorSearchQuery}
                              onChangeText={setOperatorSearchQuery}
                              autoFocus
                              containerStyle={styles.searchBoxOverride}
                            />
                            <FlatList
                              style={[styles.addOperatorListScroll, { maxHeight: maxDropdownListHeight }]}
                              contentContainerStyle={styles.addOperatorListScrollContent}
                              keyboardShouldPersistTaps="handled"
                              nestedScrollEnabled
                              data={displayedOperators}
                              renderItem={renderOperatorRow}
                              keyExtractor={keyExtractorByItemId}
                              initialNumToRender={DROPDOWN_INITIAL_NUM_TO_RENDER}
                              maxToRenderPerBatch={DROPDOWN_MAX_TO_RENDER_PER_BATCH}
                              windowSize={DROPDOWN_WINDOW_SIZE}
                              updateCellsBatchingPeriod={DROPDOWN_UPDATE_CELLS_BATCHING_PERIOD}
                              removeClippedSubviews={Platform.OS === 'android'}
                              ListEmptyComponent={renderOperatorEmpty}
                              ListFooterComponent={renderOperatorFooter}
                            />
                          </View>
                        )}
                      </View>
                    </MotionCollapsible>
                  </View>
                ) : (
                  <View
                    style={[
                      styles.fullCoverageBanner,
                      {
                        backgroundColor: isDark ? '#022c22' : '#f0fdf4',
                        borderColor: isDark ? '#065f46' : '#bbf7d0',
                      },
                    ]}
                  >
                    <Check size={14} color="#10b981" />
                    <Text variant="caption" style={{ color: '#10b981' }}>
                      Full coverage roster (3/3 assigned).
                    </Text>
                  </View>
                )}
              </View>
            </View>
          }
        />
      )}

      {/* Sticky Footer */}
      <View
        style={[
          styles.footer,
          {
            borderTopColor: theme.colors.hairline,
            backgroundColor: theme.colors.canvas,
            paddingBottom: Math.max(12, isSideDrawer ? insets.bottom : 12),
          },
        ]}
      >
        <Pressable
          variant="outline"
          haptic="tap"
          onPress={onClose}
          disabled={isSavingRoster}
          style={[
            styles.cancelBtn,
            { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        >
          <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
            Cancel
          </Text>
        </Pressable>

        <Pressable
          variant="primary"
          haptic="none"
          onPress={() => handleSaveAssignments()}
          disabled={!activeMachine?.id || isSavingRoster || isActivatingMachine}
          style={[
            styles.saveAssignmentsBtn,
            {
              backgroundColor:
                !activeMachine?.id || isSavingRoster || isActivatingMachine ? '#94a3b8' : '#0284c7',
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            isTodayAssignment ? 'Save Shift Roster' : `Save Roster for ${assignmentDate}`
          }
        >
          <Text variant="label" weight="semibold" style={{ color: '#ffffff' }}>
            {isSavingRoster
              ? 'Saving Roster...'
              : isTodayAssignment
                ? 'Save Shift Roster'
                : `Save Roster for ${assignmentDate}`}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const isConflictDialogOpen = Boolean(pendingCandidateConflict || pendingSaveConflict);

  const conflictDialogs = (
    <AssignOperatorConflictDialogs
      pendingCandidateConflict={pendingCandidateConflict}
      pendingSaveConflict={pendingSaveConflict}
      targetClientName={activeMachine?.client?.company_name || null}
      isSavingRoster={isSavingRoster}
      onDismissCandidateConflict={() => setPendingCandidateConflict(null)}
      onConfirmCandidateConflict={() => {
        if (!pendingCandidateConflict) return;
        const { operator, conflict } = pendingCandidateConflict;
        setUnassignOtherClientsConfirmed(true);
        setRelievedClientIds((prev) => {
          const next = new Set(prev);
          next.add(`${operator.id}:${conflict.existingClientId}`);
          return next;
        });
        setPendingCandidateConflict(null);
        haptics.confirm();
        appendOperatorRow(operator);
      }}
      onDismissSaveConflict={() => setPendingSaveConflict(null)}
      onConfirmSaveConflict={() => {
        setPendingSaveConflict(null);
        setUnassignOtherClientsConfirmed(true);
        void handleSaveAssignments(true);
      }}
    />
  );

  const dialogBodyHeight = useMemo(
    () =>
      Math.max(
        360,
        Math.min(
          Math.round(
            (windowHeight - Math.max(insets.top, 8) - Math.max(insets.bottom, 8) - 24) * 0.88
          ),
          760
        )
      ),
    [windowHeight, insets.top, insets.bottom]
  );

  // Container Transform Dialog morph when opened from an explicit origin trigger
  if (origin) {
    return (
      <>
        <Dialog
          visible={visible}
          suspended={isConflictDialogOpen}
          onClose={onClose}
          origin={origin}
          persistent={isSavingRoster}
          contentStyle={[
            styles.dialogContainerOverride,
            { maxWidth: isSideDrawer ? 560 : 480, height: dialogBodyHeight },
          ]}
          testID="assign-operator-drawer"
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.flexOne}
          >
            {drawerBody}
          </KeyboardAvoidingView>
        </Dialog>
        {conflictDialogs}
      </>
    );
  }

  // Reuse canonical Drawer on tablet/desktop (>= 640px) and canonical Sheet on mobile (< 640px)
  if (isSideDrawer) {
    return (
      <>
        <Drawer
          visible={visible}
          suspended={isConflictDialogOpen}
          onClose={onClose}
          persistent={isSavingRoster}
          maxPixelWidth={520}
          widthRatio={0.92}
          testID="assign-operator-drawer"
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.flexOne}
          >
            {drawerBody}
          </KeyboardAvoidingView>
        </Drawer>
        {conflictDialogs}
      </>
    );
  }

  return (
    <>
      <Sheet
        visible={visible}
        suspended={isConflictDialogOpen}
        onClose={onClose}
        persistent={isSavingRoster}
        maxHeightRatio={0.92}
        style={styles.sheetPanelOverride}
        testID="assign-operator-drawer"
      >
        {drawerBody}
      </Sheet>
      {conflictDialogs}
    </>
  );
};

export const AssignOperatorDrawer = React.memo(AssignOperatorDrawerBase);
AssignOperatorDrawer.displayName = 'AssignOperatorDrawer';

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  flexMinWidthZero: {
    flex: 1,
    minWidth: 0,
  },
  dialogContainerOverride: {
    width: '100%',
  },
  sheetPanelOverride: {
    height: '90%',
  },
  drawerContainer: {
    width: '100%',
    flex: 1,
    flexDirection: 'column',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.sm + 2,
    borderBottomWidth: 1,
  },
  headerTitleWrap: {
    flex: 1,
    paddingRight: spacingNumeric.sm,
  },
  headerSubtitle: {
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: spacingNumeric.md,
    gap: spacingNumeric.sm + 2,
    paddingBottom: 24,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  errorText: {
    color: '#ef4444',
    flex: 1,
  },
  sectionCard: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: 12,
    position: 'relative',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionLabelWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  selectTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  triggerValueCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    paddingRight: 8,
  },
  machineItemLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  machineIdChip: {
    alignSelf: 'flex-start',
    marginTop: 2,
    paddingHorizontal: 8,
    paddingVertical: 1.5,
    borderRadius: 9999,
    borderWidth: 1,
    flexShrink: 0,
  },
  supervisorTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  supervisorChipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  supervisorChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  chipRemoveBtn: {
    padding: 2,
  },
  supervisorTriggerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 6,
  },
  supervisorReadOnlyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    marginBottom: 8,
  },
  dropdownInlinePanel: {
    marginTop: 10,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  searchBoxOverride: {
    marginBottom: 4,
  },
  checkIconWrap: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#0284c7',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  dropdownListScroll: {
    maxHeight: 230,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        scrollbarWidth: 'thin',
        scrollbarGutter: 'stable',
      },
    }),
  },
  dropdownListScrollContent: {
    paddingRight: 10,
    paddingLeft: 2,
    paddingVertical: 2,
  },
  dropdownEmptyRow: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  operatorRowInner: {
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },
  skeletonCol: {
    flex: 1,
    gap: 6,
  },
  skeletonMetaRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  machineDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
    marginBottom: 4,
  },
  machineItemTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  supervisorSubHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingBottom: 8,
    marginBottom: 6,
    borderBottomWidth: 1,
  },
  staffCardItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 6,
  },
  staffCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  operatorsListContainer: {
    gap: 10,
  },
  emptyOperatorsWell: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    padding: 20,
    alignItems: 'center',
    gap: 4,
  },
  operatorCard: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    padding: 12,
  },
  operatorCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  operatorCardLeftInfo: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  avatarCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  operatorNameAndBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  operatorMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 2,
  },
  trashBtn: {
    padding: 4,
    marginLeft: 6,
  },
  shiftSelectorSection: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  shiftSelectorLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 6,
  },
  addOperatorSection: {
    marginTop: 10,
  },
  addOperatorAccordionTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    paddingHorizontal: 12,
  },
  addOperatorTriggerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  addOperatorExpandedPanel: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    padding: 10,
    gap: 10,
  },
  addOperatorShiftStepWrap: {
    paddingBottom: 2,
  },
  operatorDropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    gap: 8,
  },
  operatorTriggerMetaWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  operatorListPanel: {
    marginTop: 2,
  },
  addOperatorListScroll: {
    maxHeight: 180,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        scrollbarWidth: 'thin',
        scrollbarGutter: 'stable',
      },
    }),
  },
  addOperatorListScrollContent: {
    paddingRight: 12,
    paddingLeft: 2,
    paddingVertical: 2,
  },
  operatorCandidateItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingLeft: 4,
    paddingRight: 6,
    borderBottomWidth: 1,
  },
  candidateNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  showMoreRow: {
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullCoverageBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 10,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    marginTop: 6,
  },
  maintenanceWarningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  restrictionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexWrap: 'wrap',
  },
  activateBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#0284c7',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacingNumeric.md,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  cancelBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveAssignmentsBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

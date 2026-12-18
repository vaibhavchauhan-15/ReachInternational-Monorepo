/**
 * ReachInternational Mobile — Canonical Assign Machine Operator Dialog Box
 * 
 * 1. Modal Header: "Assign Machine Operator", Machine ID badge, Model & S/N subtitle, close (X).
 * 2. Section 1: "SELECT MACHINERY EQUIPMENT *" with canonical Badge count, pill trigger,
 *    and clean search dropdown popover (Model, Code pill, S/N, selected checkmark).
 * 3. Section 2: "ASSIGNED SUPERVISORS" with multi-select chips, Clear button,
 *    and clean search popover showing strictly SUPERVISOR role employees with full_name & employee_id.
 * 4. Section 3: "ASSIGNED OPERATORS (24H)" with "{count}/3 Shifts Assigned" Badge,
 *    operator cards (amber index, name, employee_id, shift badge, trash button,
 *    and S1/S2/S3 shift selector buttons), plus "+ Assign Operator" accordion search.
 * 5. Action Footer: "Cancel" & "Save Assignments" buttons with 44px min touch targets.
 * 6. Performance, Animations & UX:
 *    - Skeleton loading for smooth upward slide
 *    - Smooth LayoutAnimation transitions on dropdown expansion & contraction
 *    - Keyboard awareness with dynamic viewport sizing preventing menu clipping
 *    - Contained scroll containers with dedicated gutter padding preventing scrollbar overlap
 *    - Optimistic UI: instant haptic, toast, callback and downward slide on save
 *    - Lazy loading: Queries execute when selectors open with 30-60s cache TTL
 *    - 100% Geist Design System typography & zero raw typography properties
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
import { useQueryClient, useQuery } from '@tanstack/react-query';
import {
  useTheme,
  ShiftCardSelector,
  SearchInput,
  Text,
  Badge,
  Skeleton,
  AppModal,
  CustomDatePicker,
  ConfirmDialog,
  showToast,
} from '../ui';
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
  ShieldCheck,
  Lock,
  Calendar,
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
  formatOperatorClientConflictMessage,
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
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  interpolate,
  runOnJS,
  Easing,
  useReducedMotion,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const EMPTY_ARRAY: any[] = Object.freeze([]) as any;

/**
 * Windowing configuration for the three dropdown panels. Rows are uniform and cheap, so a
 * small initial window keeps panel open time flat while 50ms batching absorbs fast scrolling.
 */
const DROPDOWN_INITIAL_NUM_TO_RENDER = 10;
const DROPDOWN_MAX_TO_RENDER_PER_BATCH = 10;
const DROPDOWN_WINDOW_SIZE = 5;
const DROPDOWN_UPDATE_CELLS_BATCHING_PERIOD = 50;

/** Fixed-identity key extractors: every dropdown row is identified by its record id. */
const keyExtractorByItemId = (item: { id: string }) => item.id;

/**
 * The dialog body is a single non-scrolling block inside a windowed container. Keeping the
 * container virtualized stops React Native from warning about nested VirtualizedLists and
 * keeps the inner dropdown FlatLists able to window on Android.
 */
const MODAL_BODY_SPACERS: ReadonlyArray<{ id: string }> = Object.freeze([]);
const renderModalBodySpacer = () => null;

/**
 * 60fps Reanimated Collapsible Dropdown for Butter-Smooth Mobile Expansion & Contraction
 */
interface DropdownCollapsibleProps {
  isOpen: boolean;
  maxHeight?: number;
  duration?: number;
  children: React.ReactNode;
}

const DropdownCollapsible: React.FC<DropdownCollapsibleProps> = ({
  isOpen,
  maxHeight = 360,
  duration = 220,
  children,
}) => {
  const reduceMotion = useReducedMotion();
  const [mounted, setMounted] = useState(isOpen);
  const progress = useSharedValue(isOpen ? 1 : 0);

  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      if (reduceMotion) {
        progress.value = 1;
      } else {
        progress.value = withTiming(1, {
          duration,
          easing: Easing.bezier(0.2, 0, 0, 1),
        });
      }
    } else {
      if (reduceMotion) {
        progress.value = 0;
        setMounted(false);
      } else {
        progress.value = withTiming(
          0,
          {
            duration: Math.max(150, duration - 50),
            easing: Easing.bezier(0.3, 0, 0.8, 0.15),
          },
          (finished) => {
            if (finished) {
              runOnJS(setMounted)(false);
            }
          }
        );
      }
    }
  }, [isOpen, duration, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      maxHeight: interpolate(progress.value, [0, 1], [0, maxHeight]),
      opacity: interpolate(progress.value, [0, 0.3, 1], [0, 0.6, 1]),
      transform: [
        {
          translateY: interpolate(progress.value, [0, 1], [-6, 0]),
        },
      ],
      overflow: 'hidden',
    };
  });

  if (!mounted) return null;

  return (
    <Animated.View style={animatedStyle}>
      {children}
    </Animated.View>
  );
};

interface AnimatedChevronProps {
  isOpen: boolean;
  color?: string;
  size?: number;
}

const AnimatedChevron: React.FC<AnimatedChevronProps> = ({
  isOpen,
  color,
  size = 16,
}) => {
  const reduceMotion = useReducedMotion();
  const rotation = useSharedValue(isOpen ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      rotation.value = isOpen ? 1 : 0;
    } else {
      rotation.value = withTiming(isOpen ? 1 : 0, {
        duration: 200,
        easing: Easing.bezier(0.2, 0, 0, 1),
      });
    }
  }, [isOpen, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    const deg = interpolate(rotation.value, [0, 1], [0, 180]);
    return {
      transform: [{ rotate: `${deg}deg` }],
    };
  });

  return (
    <Animated.View style={animatedStyle}>
      <ChevronDown size={size} color={color} />
    </Animated.View>
  );
};

export interface MobileAssignPersonnelModalProps {
  visible: boolean;
  onClose: () => void;
  initialMachineId?: string;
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
   * Preferred assignment date when the sheet opens (YYYY-MM-DD, IST).
   * Clamped into the canonical window [today - 7 .. today + 1]; defaults to today.
   * The shift monitor passes the date it is displaying so editing a historical or
   * next-day roster row opens on that same date (Web parity).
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
  if (e <= s) {
    return [[s, 1440], [0, e]];
  }
  return [[s, e]];
}

function doRangesOverlap(rangesA: Array<[number, number]>, rangesB: Array<[number, number]>): boolean {
  for (const [sA, eA] of rangesA) {
    for (const [sB, eB] of rangesB) {
      if (Math.max(sA, sB) < Math.min(eA, eB)) {
        return true;
      }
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

/**
 * High-fidelity Skeleton loader matching exact modal layout and height
 * Ensures the bottom sheet slides up smoothly to its final height without layout shift.
 */
const AssignPersonnelModalSkeleton: React.FC = () => {
  const { theme } = useTheme();

  return (
    <View style={styles.scrollContent}>
      {/* Section 1 Skeleton */}
      <View
        style={[
          styles.sectionCard,
          {
            backgroundColor: theme.colors.canvas,
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        <View style={styles.sectionHeaderRow}>
          <View style={styles.sectionLabelWithIcon}>
            <Skeleton width={14} height={14} borderRadius={3} />
            <Skeleton width={160} height={12} borderRadius={4} />
          </View>
          <Skeleton width={52} height={20} borderRadius={9999} />
        </View>
        <Skeleton
          width="100%"
          height={44}
          borderRadius={radiusNumeric.md}
          style={{ marginTop: 8 }}
        />
      </View>

      {/* Section 2 Skeleton */}
      <View
        style={[
          styles.sectionCard,
          {
            backgroundColor: theme.colors.canvas,
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        <View style={styles.sectionHeaderRow}>
          <Skeleton width={140} height={12} borderRadius={4} />
        </View>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
          <Skeleton width={110} height={32} borderRadius={6} />
          <Skeleton width={90} height={32} borderRadius={6} />
        </View>
      </View>

      {/* Section 3 Skeleton */}
      <View
        style={[
          styles.sectionCard,
          {
            backgroundColor: theme.colors.canvas,
            borderColor: theme.colors.hairline,
          },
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
              <Skeleton width={22} height={22} borderRadius={6} />
              <View style={{ gap: 4 }}>
                <Skeleton width={120} height={14} borderRadius={4} />
                <Skeleton width={80} height={10} borderRadius={4} />
              </View>
            </View>
            <Skeleton width={60} height={18} borderRadius={9999} />
          </View>
          <View style={{ marginTop: 12, gap: 6 }}>
            <Skeleton width={110} height={10} borderRadius={4} />
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Skeleton width="31%" height={46} borderRadius={8} />
              <Skeleton width="31%" height={46} borderRadius={8} />
              <Skeleton width="31%" height={46} borderRadius={8} />
            </View>
          </View>
        </View>
      </View>
    </View>
  );
};

const MobileAssignPersonnelModalBase: React.FC<MobileAssignPersonnelModalProps> = ({
  visible,
  onClose,
  initialMachineId,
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
  const isDesktop = windowWidth >= 640;
  const { user: authUser, role: authRole } = useAuth();
  const effectiveRole = (userRole || authRole || '').toLowerCase();
  const isSupervisorRole = effectiveRole === 'supervisor';
  const canEditSupervisor = (!effectiveRole || isManagerOrAbove(effectiveRole as any)) && !isSupervisorRole;

  // Active form state
  const [selectedMachineId, setSelectedMachineId] = useState<string>(initialMachineId || '');
  const [selectedSupervisorIds, setSelectedSupervisorIds] = useState<string[]>([]);
  const [machineOperators, setMachineOperators] = useState<OperatorAssignmentRow[]>([]);
  const [initialDbAssignments, setInitialDbAssignments] = useState<any[]>([]);

  // Date-based assignment target — 7 past days + today + tomorrow (IST).
  const [assignmentDate, setAssignmentDate] = useState<string>(() =>
    resolveAssignmentDate(initialAssignmentDate),
  );
  const todayIst = useMemo(() => getISTDateString(), []);
  const isTodayAssignment = assignmentDate === todayIst;
  const isPastAssignment = assignmentDate < todayIst;
  const isFuturePlan = assignmentDate > todayIst;

  // Dropdown open states
  const [isMachineDropdownOpen, setIsMachineDropdownOpen] = useState(false);
  const [isSupervisorDropdownOpen, setIsSupervisorDropdownOpen] = useState(false);
  const [isAddOperatorOpen, setIsAddOperatorOpen] = useState(false);

  // Search queries
  const [machineSearchQuery, setMachineSearchQuery] = useState('');
  const [supervisorSearchQuery, setSupervisorSearchQuery] = useState('');
  const [operatorSearchQuery, setOperatorSearchQuery] = useState('');

  // Debounced search queries for smooth typing & zero stutter
  const [debouncedMachineSearch, setDebouncedMachineSearch] = useState('');
  const [debouncedSupervisorSearch, setDebouncedSupervisorSearch] = useState('');
  const [debouncedOperatorSearch, setDebouncedOperatorSearch] = useState('');

  // Keyboard height awareness for dynamic dropdown positioning
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // Sliced display limits for lazy rendering of large rosters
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

  // Keyboard listeners for dynamic height calculation
  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => {
        setKeyboardHeight(e.endCoordinates.height);
      }
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setKeyboardHeight(0);
      }
    );
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Compute dynamic max height for dropdown scroll containers
  const maxDropdownListHeight = useMemo(() => {
    if (keyboardHeight > 0) {
      return Math.max(130, Math.min(190, windowHeight - keyboardHeight - 280));
    }
    return 230;
  }, [windowHeight, keyboardHeight]);

  // Smooth layout animation helper
  const animateLayout = useCallback(() => {
    if (Platform.OS !== 'web') {
      try {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      } catch {}
    }
  }, []);

  // Initialization tracking refs to prevent re-entrant loops and preserve user edits
  const initializedSupervisorMachineIdRef = useRef<string | null>(null);
  const hasInitializedRosterMachineIdRef = useRef<string | null>(null);

  // Reset initialization tracking when modal visibility closes
  useEffect(() => {
    if (!visible) {
      initializedSupervisorMachineIdRef.current = null;
      hasInitializedRosterMachineIdRef.current = null;
      setActivatedOverrideIds({});
      setSubmitError(null);
      setUnassignOtherClientsConfirmed(false);
      setRelievedClientIds(new Set());
      setPendingCandidateConflict(null);
      setPendingSaveConflict(null);
    } else {
      // Opening the modal always starts from the caller's preferred (in-window) date
      initializedSupervisorMachineIdRef.current = null;
      hasInitializedRosterMachineIdRef.current = null;
      setActivatedOverrideIds({});
      setSubmitError(null);
      setAssignmentDate(resolveAssignmentDate(initialAssignmentDate));
    }
  }, [visible, initialAssignmentDate]);

  // Derive relevant operator IDs on the active equipment to eagerly resolve metadata
  const relevantOperatorIdsKey = useMemo(() => {
    if (!selectedMachineId || !initialDbAssignments.length) return '';
    const ids = initialDbAssignments
      .filter((a) => a.machine_id === selectedMachineId && a.is_active !== false)
      .map((a) => a.operator_id);
    const effectiveOpId = targetUser?.role === 'operator' ? targetUser.id : initialOperatorId;
    if (effectiveOpId && !ids.includes(effectiveOpId)) {
      ids.push(effectiveOpId);
    }
    return [...ids].sort().join(',');
  }, [selectedMachineId, initialDbAssignments, targetUser?.role, targetUser?.id, initialOperatorId]);

  const relevantOperatorIds = useMemo(() => {
    return relevantOperatorIdsKey ? relevantOperatorIdsKey.split(',') : (EMPTY_ARRAY as string[]);
  }, [relevantOperatorIdsKey]);

  // 1. TanStack Query: Lazy data loading on modal open with 30-60s cache TTL
  const {
    data: modalData,
    isLoading: loadingData,
    isFetching: isFetchingModalData,
  } = useAssignPersonnelModalData({
    visible,
    isSupervisorRole,
    supervisorId: authUser?.id,
    isMachineDropdownOpen,
    isSupervisorDropdownOpen,
    isAddOperatorOpen,
    machineSearch: debouncedMachineSearch,
    supervisorSearch: debouncedSupervisorSearch,
    operatorSearch: debouncedOperatorSearch,
    relevantSupervisorIds: selectedSupervisorIds,
    relevantOperatorIds,
    initialMachineId,
    assignmentDate,
  });

  const machines = modalData?.machines ?? EMPTY_ARRAY;
  const allSupervisors = modalData?.supervisors ?? EMPTY_ARRAY;
  const allOperators = modalData?.operators ?? EMPTY_ARRAY;
  const fleetAssignments = modalData?.fleetAssignments ?? EMPTY_ARRAY;
  const clientAssignments = modalData?.clientAssignments ?? EMPTY_ARRAY;

  // Active Machine resolution (applying optimistic local activation override when user taps Mark Active)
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

  const clientShiftType =
    activeMachine?.client?.shift_type ||
    (activeMachine as any)?.client_shift_type ||
    'fixed';
  const isVariableClient = clientShiftType === 'variable';

  // 2. Fetch client shift codes cached per client_id with 60s TTL
  const { data: clientShiftsData } = useClientShiftCodes(activeMachine?.client_id, visible);
  const clientShifts = useMemo(() => (isVariableClient ? [] : (clientShiftsData || [])), [isVariableClient, clientShiftsData]);
  const hasConfiguredShifts = !isVariableClient && Boolean(activeMachine?.client_id) && clientShifts.length > 0;

  // Resolve initial target machine
  useEffect(() => {
    if (!visible || !machines.length) return;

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
  }, [visible, initialMachineId, targetUser?.id, machines, fleetAssignments, selectedMachineId]);

  // Debounced search queries
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedMachineSearch(machineSearchQuery);
      setVisibleMachineLimit(25);
    }, 150);
    return () => clearTimeout(timer);
  }, [machineSearchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSupervisorSearch(supervisorSearchQuery);
      setVisibleSupervisorLimit(25);
    }, 150);
    return () => clearTimeout(timer);
  }, [supervisorSearchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedOperatorSearch(operatorSearchQuery);
      setVisibleOperatorLimit(25);
    }, 150);
    return () => clearTimeout(timer);
  }, [operatorSearchQuery]);

  // Haptic feedback trigger helper
  const triggerHaptic = useCallback((type: 'selection' | 'impact' | 'success' | 'warning' | 'error' = 'selection') => {
    if (type === 'selection') haptics.select();
    else if (type === 'impact') haptics.tap();
    else if (type === 'success') haptics.confirm();
    else if (type === 'warning') haptics.warning();
    else if (type === 'error') haptics.reject();
  }, []);

  // Web outside-click dismissal
  useEffect(() => {
    if (Platform.OS !== 'web' || (!isMachineDropdownOpen && !isSupervisorDropdownOpen)) return;

    const handleWebClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest?.('[data-dropdown-container]')) {
        return;
      }
      setIsMachineDropdownOpen(false);
      setIsSupervisorDropdownOpen(false);
    };

    const handleWebKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMachineDropdownOpen(false);
        setIsSupervisorDropdownOpen(false);
        setIsAddOperatorOpen(false);
      }
    };

    document.addEventListener('click', handleWebClick);
    document.addEventListener('keydown', handleWebKeyDown);

    return () => {
      document.removeEventListener('click', handleWebClick);
      document.removeEventListener('keydown', handleWebKeyDown);
    };
  }, [isMachineDropdownOpen, isSupervisorDropdownOpen]);

  // Synchronize supervisors and operator roster when activeMachine changes
  useEffect(() => {
    if (!visible || !activeMachine) return;

    // 1. Sync supervisor IDs only when initializing for a new active machine
    if (initializedSupervisorMachineIdRef.current !== activeMachine.id) {
      initializedSupervisorMachineIdRef.current = activeMachine.id;
      const supIds: string[] = Array.isArray(activeMachine.supervisor_ids)
        ? [...activeMachine.supervisor_ids]
        : activeMachine.current_supervisor_id
        ? [activeMachine.current_supervisor_id]
        : [];
      const effectiveSupId = targetUser?.role === 'supervisor' ? targetUser.id : initialSupervisorId;
      if (effectiveSupId && !supIds.includes(effectiveSupId)) {
        supIds.push(effectiveSupId);
      }
      setSelectedSupervisorIds((prev) => {
        if (
          prev.length === supIds.length &&
          prev.every((id, idx) => id === supIds[idx])
        ) {
          return prev;
        }
        return supIds;
      });
    }

    // 2. Derive active operator assignments for this machine from fleet assignments (Zero extra network call)
    const activeOnThisMachine = fleetAssignments.filter(
      (a) => a.machine_id === activeMachine.id && a.is_active !== false
    );
    setInitialDbAssignments((prev) => {
      if (
        prev.length === activeOnThisMachine.length &&
        prev.every((item, idx) => item.id === activeOnThisMachine[idx]?.id)
      ) {
        return prev;
      }
      return activeOnThisMachine;
    });

    const isNewMachineForRoster = hasInitializedRosterMachineIdRef.current !== `${activeMachine.id}:${assignmentDate}`;
    if (isNewMachineForRoster) {
      // Wait until the date-scoped fleet assignments have actually arrived so the roster
      // is never seeded from the previously selected date's placeholder data.
      if (isFetchingModalData) return;
      hasInitializedRosterMachineIdRef.current = `${activeMachine.id}:${assignmentDate}`;

      const mapped: OperatorAssignmentRow[] = activeOnThisMachine.map((r) => {
        const opInfo = allOperators.find((o) => o.id === r.operator_id);
        return {
          assignmentId: r.id,
          operatorId: r.operator_id,
          operatorName: opInfo?.full_name || 'Operator',
          employeeId: opInfo?.employee_id || null,
          phone: null,
          email: null,
          shiftCode: isVariableClient ? '' : (r.shift_code || 'S1').toUpperCase(),
          shiftStartTime: isVariableClient ? '' : (formatTo12Hour(r.shift_start_time) || r.shift_start_time || '06:00 AM'),
          shiftEndTime: isVariableClient ? '' : (formatTo12Hour(r.shift_end_time) || r.shift_end_time || '02:00 PM'),
        };
      });

      // If targetUser or initialOperatorId was passed, pre-add if capacity permits
      const effectiveOpId = targetUser?.role === 'operator' ? targetUser.id : initialOperatorId;
      if (effectiveOpId && !mapped.some((m) => m.operatorId === effectiveOpId) && mapped.length < 3) {
        const opObj = allOperators.find((u) => u.id === effectiveOpId) || (targetUser?.id === effectiveOpId ? targetUser : null);
        if (opObj) {
          const usedCodes = new Set(mapped.map((m) => m.shiftCode.toUpperCase()));
          const nextShift = clientShifts.find((s) => !usedCodes.has(s.code.toUpperCase())) || clientShifts[0] || DEFAULT_MODAL_SHIFTS[0];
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
    } else {
      // Machine is same, but allOperators metadata might have resolved: hydrate missing operatorName/employeeId
      if (allOperators.length > 0) {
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
    }
  }, [
    visible,
    activeMachine?.id,
    activeMachine?.current_supervisor_id,
    activeMachine?.supervisor_ids,
    fleetAssignments,
    allOperators,
    initialOperatorId,
    initialSupervisorId,
    targetUser,
    clientShifts,
    assignmentDate,
    isFetchingModalData,
  ]);

  // Compute next available shift code
  const nextAvailableShift = useMemo((): ClientShiftItem => {
    const assignedCodes = new Set(machineOperators.map((o) => o.shiftCode.toUpperCase()));
    return clientShifts.find((s) => !assignedCodes.has(s.code.toUpperCase())) || clientShifts[0] || DEFAULT_MODAL_SHIFTS[0];
  }, [machineOperators, clientShifts]);

  // Filtered Machines for Machinery Dropdown
  const filteredMachines = useMemo(() => {
    const q = debouncedMachineSearch.trim().toLowerCase();
    if (!q) return machines;
    return machines.filter((m) => {
      const codeMatch = (m.machine_id || '').toLowerCase().includes(q);
      const modelMatch = (m.model || '').toLowerCase().includes(q);
      const serialMatch = (m.serial_number || '').toLowerCase().includes(q);
      const clientMatch = (m.client?.company_name || '').toLowerCase().includes(q);
      return codeMatch || modelMatch || serialMatch || clientMatch;
    });
  }, [machines, debouncedMachineSearch]);

  const displayedMachines = useMemo(() => {
    return filteredMachines.slice(0, visibleMachineLimit);
  }, [filteredMachines, visibleMachineLimit]);

  // Filtered Supervisors for Supervisor Dropdown (Strictly role = 'supervisor', show only name & employee_id)
  const filteredSupervisors = useMemo(() => {
    const q = debouncedSupervisorSearch.trim().toLowerCase();
    if (!q) return allSupervisors;
    return allSupervisors.filter((s) => {
      const nameMatch = (s.full_name || '').toLowerCase().includes(q);
      const idMatch = (s.employee_id || '').toLowerCase().includes(q);
      return nameMatch || idMatch;
    });
  }, [allSupervisors, debouncedSupervisorSearch]);

  const displayedSupervisors = useMemo(() => {
    return filteredSupervisors.slice(0, visibleSupervisorLimit);
  }, [filteredSupervisors, visibleSupervisorLimit]);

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

  // Filtered Operators for "+ Assign Operator" list (strictly role = 'operator' && status = 'active')
  const availableOperators = useMemo(() => {
    const q = debouncedOperatorSearch.trim().toLowerCase();
    const activeMachId = selectedMachineId;
    const activeClientId = activeMachine?.client_id || null;
    return allOperators.filter((op) => {
      if (op.role && op.role !== 'operator') return false;
      if (op.status !== 'active') return false;
      const otherSameClient = fleetAssignments.filter((a) => {
        if (a.operator_id !== op.id || a.machine_id === activeMachId) return false;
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
      const nameMatch = (op.full_name || '').toLowerCase().includes(q);
      const idMatch = (op.employee_id || '').toLowerCase().includes(q);
      return nameMatch || idMatch;
    });
  }, [allOperators, fleetAssignments, machineOperators, debouncedOperatorSearch, selectedMachineId, activeMachine?.client_id, isVariableClient]);

  const displayedOperators = useMemo(() => {
    return availableOperators.slice(0, visibleOperatorLimit);
  }, [availableOperators, visibleOperatorLimit]);

  // Dropdown toggle handlers with smooth LayoutAnimation
  const toggleMachineDropdown = () => {
    triggerHaptic('selection');
    animateLayout();
    setIsMachineDropdownOpen((prev) => !prev);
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
    setIsAddOperatorOpen((prev) => !prev);
    setOperatorSearchQuery('');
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
      if (rpcErr) {
        throw new Error(rpcErr.message || 'Failed to activate equipment.');
      }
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
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data'] });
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

  // Handlers for Supervisor Selection
  const toggleSupervisor = (supId: string) => {
    triggerHaptic('selection');
    setSubmitError(null);
    setSelectedSupervisorIds((prev) =>
      prev.includes(supId) ? prev.filter((id) => id !== supId) : [...prev, supId]
    );
  };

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

  const deselectAllSupervisors = () => {
    triggerHaptic('selection');
    setSubmitError(null);
    setSelectedSupervisorIds([]);
  };

  // Handlers for Operator Roster
  const handleAddOperator = (op: any) => {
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

    const activeMachId = selectedMachineId;
    const activeClientId = activeMachine?.client_id || null;
    const isAlreadyOnThisMach = machineOperators.filter((a) => a.operatorId === op.id).length;
    const otherSameClient = fleetAssignments.filter((a) => {
      if (a.operator_id !== op.id || a.machine_id === activeMachId) return false;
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
        excludeMachineIds: activeMachId ? [activeMachId] : [],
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
  };

  const appendOperatorRow = (op: any) => {
    const shift = nextAvailableShift;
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

    setMachineOperators((prev) => [...prev, newRow]);
    setOperatorSearchQuery('');

    if (machineOperators.length + 1 >= 3) {
      setIsAddOperatorOpen(false);
    }
  };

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

  // ═════════════════════════════════════════════════════════════════════════
  // Optimistic UI Save Handler
  // 1. Performs instant client-side validation
  // 2. Immediately triggers success haptic, fires toast, invokes onSuccess,
  //    and smoothly closes the modal downward (0ms lag, zero blocking spinner)
  // 3. Executes database mutations and RPCs asynchronously in the background
  // 4. In case of background error: alerts with toast and rolls back cache
  // ═════════════════════════════════════════════════════════════════════════
  const savingRef = useRef(false);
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
      // 1. Local validation: Duplicate shifts on the same equipment (fixed clients only)
      const shiftCodes = machineOperators.map((o) => (o.shiftCode || 'S1').trim().toUpperCase());
      const duplicateShifts = shiftCodes.filter((item, index) => shiftCodes.indexOf(item) !== index);
      if (duplicateShifts.length > 0) {
        triggerHaptic('error');
        setSubmitError(`Shift ${duplicateShifts[0]} is assigned to multiple operators on this equipment. Each operator must have a distinct shift.`);
        savingRef.current = false;
        return;
      }
    }

    // 2. Local validation: Operator shift overlap & 3-shift (24h) cap across same-client fleet
    const activeClientId = activeMachine?.client_id || null;
    for (const op of machineOperators) {
      const otherActive = fleetAssignments.filter((a) => {
        if (a.operator_id !== op.operatorId || a.machine_id === activeMachine.id) return false;
        if (!isPastAssignment && a.is_active === false) return false;
        const otherClientRaw = (a as any).machine?.client;
        const otherClient = Array.isArray(otherClientRaw) ? otherClientRaw[0] : otherClientRaw;
        const otherClientId = (a as any).machine?.client_id ?? otherClient?.id ?? null;
        if (activeClientId && otherClientId && otherClientId !== activeClientId) {
          return false;
        }
        return true;
      });
      if (otherActive.length >= 3) {
        triggerHaptic('error');
        setSubmitError(`${op.operatorName} has already reached the maximum limit of 3 active shifts (24h) across the fleet.`);
        savingRef.current = false;
        return;
      }
      if (op.shiftStartTime === 'Flexible' || !hasConfiguredShifts || (activeMachine as any)?.client?.shift_type === 'variable') {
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
          setSubmitError(`${op.operatorName}'s Shift ${op.shiftCode} (${opTimes}) collides with active shift on ${otherMachCode} (${otherTimes}). An operator cannot work overlapping shifts.`);
          savingRef.current = false;
          return;
        }
      }
    }

    // Guard against assigning operators onto restricted machinery (Breakdown, Maintenance, Spare, Inactive, Decommissioned)
    if (machineRestriction && !isPastAssignment && machineOperators.length > 0) {
      triggerHaptic('error');
      setSubmitError(machineRestriction.message);
      showToast('error', machineRestriction.title, machineRestriction.message);
      savingRef.current = false;
      return;
    }

    // ═══════════════════════════════════════════════════════════════════════
    // ATOMIC SERVER VALIDATION & SAVE (Zero phantom success on DB rejection)
    // ═══════════════════════════════════════════════════════════════════════
    const currentRosterSnapshot = [...machineOperators];
    const targetMachineSnapshot = { ...activeMachine };
    const selectedSupervisorsSnapshot = [...selectedSupervisorIds];

    setIsSavingRoster(true);

    try {
      const { data: userAuth } = await supabase.auth.getUser();
      const currentUserId = userAuth?.user?.id || null;

      const operatorsPayload = currentRosterSnapshot.map((opItem) => ({
        operatorId: opItem.operatorId,
        shiftCode: isVariableClient ? null : opItem.shiftCode,
        shiftStartTime: isVariableClient ? '08:00:00' : to24HourTime(opItem.shiftStartTime),
        shiftEndTime: isVariableClient ? '16:00:00' : to24HourTime(opItem.shiftEndTime),
        notes: isVariableClient ? 'Variable shift assignment' : 'Assigned via mobile personnel dialog',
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
      if (rpcErr) {
        throw rpcErr;
      }
      if (rpcRes && typeof rpcRes === 'object' && (rpcRes as any).success === false) {
        const err = new Error((rpcRes as any).error || 'Failed to save machine roster') as Error & {
          code?: string;
          existingClientName?: string;
        };
        err.code = (rpcRes as any).code;
        err.existingClientName = (rpcRes as any).existing_client_name;
        throw err;
      }

      // Real-time broadcast for instant synchronization across all connected clients
      broadcastMobileAssignmentChanged({
        action: 'assigned',
        machineId: targetMachineSnapshot.id,
        operatorId: currentRosterSnapshot[0]?.operatorId || '',
        shiftCode: currentRosterSnapshot[0]?.shiftCode || '',
      });

      // Targeted cache invalidation with canonical matching query keys
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
      queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
      queryClient.invalidateQueries({ queryKey: ['machines'] });
      queryClient.invalidateQueries({ queryKey: ['machineDetail', targetMachineSnapshot.id] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
      queryClient.invalidateQueries({ queryKey: ['clientDetail'] });
      queryClient.invalidateQueries({ queryKey: ['eligibleClientOperators'] });
      queryClient.invalidateQueries({ queryKey: ['userDetail'] });
      queryClient.invalidateQueries({ queryKey: ['assign-personnel-modal-data'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });

      triggerHaptic('success');
      showToast(
        'success',
        isTodayAssignment ? 'Assignment Saved' : isPastAssignment ? 'Past Roster Updated' : 'Roster Planned',
        isTodayAssignment
          ? 'Operator assignment saved for today.'
          : isPastAssignment
          ? `Corrected the roster for ${assignmentDate}. Today's assignments are untouched.`
          : `Operator assignment planned for ${assignmentDate}.`
      );
      if (onSuccess) onSuccess(currentRosterSnapshot, assignmentDate);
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
      if (err?.code === 'P0002' || err?.code === 'OPERATOR_CAPACITY_EXCEEDED' || msg.includes('MAX_OPERATOR_SHIFTS_REACHED') || msg.includes('3 active shifts')) {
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

  // ── Virtualized dropdown lists ─────────────────────────────────────────────
  // Rows were previously rendered with ScrollView + .map(): every match mounted at once and
  // the whole panel re-rendered on each keystroke. The three panels are now windowed
  // FlatLists; row styles are precomputed once per theme (never allocated per row) and the
  // row height is measured from the first laid-out row because the design system scales
  // <Text> with the accessibility type scale — a hardcoded pixel height would clip text.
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
      radioIdle: [
        styles.radioCircle,
        { borderColor: theme.colors.hairline, backgroundColor: 'transparent' },
      ],
      radioSelected: [
        styles.radioCircle,
        { borderColor: '#0284c7', backgroundColor: '#0284c7' },
      ],
      operatorRow: [
        styles.operatorCandidateItem,
        { borderBottomColor: theme.colors.hairline },
      ],
      operatorName: { color: theme.colors.ink },
      emptyIcon: { opacity: 0.6 },
      emptyText: { color: theme.colors.mute },
      accentText: { color: '#0284c7' },
      clearSearchButton: { marginTop: 4, paddingVertical: 4, paddingHorizontal: 8 },
    };
  }, [
    isDark,
    theme.colors.canvas,
    theme.colors.hairline,
    theme.colors.ink,
    theme.colors.mute,
  ]);

  // Per-operator counters are derived once per fleet change instead of scanning the
  // assignment arrays inside every row render.
  const machineOperatorCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const assignment of machineOperators) {
      counts.set(assignment.operatorId, (counts.get(assignment.operatorId) || 0) + 1);
    }
    return counts;
  }, [machineOperators]);

  const fleetOperatorCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const assignment of fleetAssignments) {
      counts.set(assignment.operator_id, (counts.get(assignment.operator_id) || 0) + 1);
    }
    return counts;
  }, [fleetAssignments]);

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
              <Badge variant="info" size="sm" label={m.machine_id} />
              {itemStatusBadge && (
                <Badge variant={itemStatusBadge.variant} size="sm" label={itemStatusBadge.label} />
              )}
            </View>
            <Text variant="caption" style={dropdownStyles.machineSerial} numberOfLines={1}>
              S/N: {m.serial_number || 'N/A'}
            </Text>
          </View>

          {isSelected && (
            <View style={styles.checkIconWrap}>
              <Check size={13} color="#ffffff" />
            </View>
          )}
        </Pressable>
      );
    },
    [
      activeMachineId,
      activatedOverrideIds,
      dropdownStyles,
      handleMachineRowLayout,
      setSubmitError,
    ]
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
      const fleetCount = fleetOperatorCounts.get(op.id) || 0;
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
        >
          <View style={styles.operatorRowInner}>
            <View style={styles.candidateNameRow}>
              <Text variant="label" style={dropdownStyles.operatorName} numberOfLines={1}>
                {op.full_name}
              </Text>
              {Boolean(op.employee_id) && (
                <Badge variant="outline" size="sm" label={op.employee_id || ''} />
              )}
              {alreadyOnMach > 0 ? (
                <Badge variant="info" size="sm" label={'Already on machine (' + alreadyOnMach + '/3)'} />
              ) : clientConflict ? (
                <Badge variant="warning" size="sm" label={'On ' + clientConflict.existingClientName} />
              ) : fleetCount > 0 ? (
                <Badge variant="warning" size="sm" label={fleetCount + '/3 Shifts'} />
              ) : (
                <Badge variant="success" size="sm" label="Available" />
              )}
            </View>
          </View>

          <Badge
            variant="info"
            size="sm"
            label={hasConfiguredShifts ? '+ Shift ' + nextAvailableShift.code : '+ Assign'}
          />
        </Pressable>
      );
    },
    [
      activeMachine?.client_id,
      combinedClientRefs,
      dropdownStyles,
      fleetOperatorCounts,
      handleAddOperator,
      hasConfiguredShifts,
      machineOperatorCounts,
      nextAvailableShift,
      selectedMachineId,
    ]
  );

  const renderMachineEmpty = useCallback(
    () => (
      <View style={styles.dropdownEmptyRow}>
        <Search size={16} color={theme.colors.mute} style={dropdownStyles.emptyIcon} />
        <Text variant="caption" style={dropdownStyles.emptyText}>
          {machineSearchQuery
            ? 'No equipment matching "' + machineSearchQuery + '"'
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
      machineSearchQuery,
      setMachineSearchQuery,
      theme.colors.mute,
    ]
  );

  const renderSupervisorEmpty = useCallback(
    () => (
      <View style={styles.dropdownEmptyRow}>
        <Search size={16} color={theme.colors.mute} style={dropdownStyles.emptyIcon} />
        <Text variant="caption" style={dropdownStyles.emptyText}>
          {supervisorSearchQuery
            ? 'No supervisors matching "' + supervisorSearchQuery + '"'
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
    [
      dropdownStyles,
      setSupervisorSearchQuery,
      supervisorSearchQuery,
      theme.colors.mute,
    ]
  );

  const renderOperatorEmpty = useCallback(
    () => (
      <View style={styles.dropdownEmptyRow}>
        <Search size={16} color={theme.colors.mute} style={dropdownStyles.emptyIcon} />
        <Text variant="caption" style={dropdownStyles.emptyText}>
          {operatorSearchQuery
            ? 'No operators matching "' + operatorSearchQuery + '"'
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
      dropdownStyles,
      operatorSearchQuery,
      setOperatorSearchQuery,
      theme.colors.mute,
    ]
  );

  const renderMachineFooter = useCallback(() => {
    if (filteredMachines.length <= visibleMachineLimit) return null;
    return (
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
    );
  }, [dropdownStyles.accentText, filteredMachines.length, setVisibleMachineLimit, visibleMachineLimit]);

  const renderSupervisorFooter = useCallback(() => {
    if (filteredSupervisors.length <= visibleSupervisorLimit) return null;
    return (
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
    );
  }, [
    dropdownStyles.accentText,
    filteredSupervisors.length,
    setVisibleSupervisorLimit,
    visibleSupervisorLimit,
  ]);

  const renderOperatorFooter = useCallback(() => {
    if (availableOperators.length <= visibleOperatorLimit) return null;
    return (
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
    );
  }, [
    availableOperators.length,
    dropdownStyles.accentText,
    setVisibleOperatorLimit,
    visibleOperatorLimit,
  ]);

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      variant={isDesktop ? 'center' : 'bottom'}
      panelStyle={
        isDesktop
          ? {
              maxWidth: 580,
              width: '100%',
              alignSelf: 'center',
              borderRadius: radiusNumeric.lg,
              overflow: 'hidden',
            }
          : {
              height: '88%',
              maxHeight: '92%',
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              overflow: 'hidden',
            }
      }
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ width: '100%', flex: 1 }}
      >
        <View
          style={[
            styles.drawerContainer,
            {
              backgroundColor: theme.colors.canvasElevated,
            },
            isDesktop && {
              borderRadius: radiusNumeric.lg,
              borderWidth: 1,
              borderColor: theme.colors.hairline,
              maxWidth: 580,
              width: '100%',
              alignSelf: 'center',
              overflow: 'hidden',
            },
          ]}
        >
          {/* ═══════════════════════════════════════════════════════ */}
          {/* HEADER (Clean & Compact)                                */}
          {/* ═══════════════════════════════════════════════════════ */}
          <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
            <View style={styles.headerTitleWrap}>
              <Text variant="heading" style={{ color: theme.colors.ink }}>
                {targetUser
                  ? targetUser.role === 'operator'
                    ? 'Assign Machine Operator'
                    : 'Assign Machinery'
                  : hasConfiguredShifts
                  ? 'Assign Operator to Shift'
                  : 'Assign Operator to Machinery'}
              </Text>
              <Text
                variant="caption"
                style={[styles.headerSubtitle, { color: theme.colors.mute }]}
                numberOfLines={1}
              >
                {targetUser?.full_name
                  ? `${targetUser.full_name} • ${(targetUser.role || 'operator').toUpperCase()}`
                  : 'Configure equipment shifts and operators'}
              </Text>
            </View>

            <Pressable
              variant="iconButton"
              haptic="tap"
              hitSlopToMin48
              onPress={onClose}
              style={[
                styles.closeBtn,
                {
                  backgroundColor: theme.colors.canvas,
                  borderColor: theme.colors.hairline,
                  borderWidth: 1,
                },
              ]}
              accessibilityLabel="Close dialog"
            >
              <X size={16} color={theme.colors.mute} />
            </Pressable>
          </View>

          {loadingData ? (
            <ScrollView
              style={styles.scrollArea}
              contentContainerStyle={styles.scrollContent}
            >
              <AssignPersonnelModalSkeleton />
            </ScrollView>
          ) : (
            /* The dialog body is a single virtualized item: FlatList supplies the list
               context that keeps the three nested dropdown FlatLists windowing on Android
               and avoids the nested-VirtualizedList dev warning a plain ScrollView causes. */
            <FlatList
              style={styles.scrollArea}
              data={MODAL_BODY_SPACERS}
              renderItem={renderModalBodySpacer}
              keyExtractor={keyExtractorByItemId}
              keyboardShouldPersistTaps="handled"
              removeClippedSubviews={false}
              ListHeaderComponent={
                <View style={styles.scrollContent}>
              {/* Error Alert */}
              {Boolean(submitError) && (
                <View
                  style={[
                    styles.errorBanner,
                    {
                      backgroundColor: isDark ? '#450a0a' : '#fef2f2',
                      borderColor: isDark ? '#991b1b' : '#fecaca',
                    },
                  ]}
                >
                  <AlertCircle size={15} color="#ef4444" style={{ marginTop: 1 }} />
                  <Text variant="caption" style={styles.errorText}>{submitError}</Text>
                </View>
              )}

              {/* ═══════════════════════════════════════════════════════ */}
              {/* SECTION 1: SELECT MACHINERY EQUIPMENT                   */}
              {/* ═══════════════════════════════════════════════════════ */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.hairline,
                  },
                ]}
                {...({ 'data-dropdown-container': 'true' } as any)}
              >
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionLabelWithIcon}>
                    <Truck size={13} color="#0284c7" />
                    <Text variant="micro" style={{ color: theme.colors.mute }}>
                      SELECT MACHINERY EQUIPMENT
                    </Text>
                    <Text variant="micro" style={{ color: '#ef4444' }}>*</Text>
                  </View>
                  <Badge
                    variant="outline"
                    size="sm"
                    label={`${machines.length} Total`}
                  />
                </View>

                {/* Trigger Button */}
                <Pressable
                  variant="card"
                  haptic="select"
                  pressScale={PRESS.scale}
                  onPress={toggleMachineDropdown}
                  style={[
                    styles.selectTriggerBtn,
                    {
                      backgroundColor: theme.colors.canvasElevated,
                      borderColor: isMachineDropdownOpen ? '#0284c7' : theme.colors.hairline,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Select machine"
                >
                  <View style={styles.triggerValueRow}>
                    <Badge
                      variant="info"
                      size="sm"
                      label={activeMachine?.machine_id || 'M/C-0001'}
                    />
                    {activeMachine?.model && (
                      <Text variant="body" style={{ color: theme.colors.ink, flexShrink: 1 }} numberOfLines={1}>
                        {activeMachine.model}
                      </Text>
                    )}
                    {machineRestriction && (
                      <Badge
                        variant={machineRestriction.badgeVariant}
                        size="sm"
                        label={machineRestriction.label}
                      />
                    )}
                    <Text
                      variant="caption"
                      style={{ color: theme.colors.mute, flexShrink: 1 }}
                      numberOfLines={1}
                    >
                      (S/N: {activeMachine?.serial_number || 'N/A'})
                    </Text>
                  </View>
                  <ChevronDown
                    size={15}
                    color={isMachineDropdownOpen ? '#0284c7' : theme.colors.mute}
                    style={{
                      transform: [{ rotate: isMachineDropdownOpen ? '180deg' : '0deg' }],
                    }}
                  />
                </Pressable>

                {/* Machinery Dropdown Inline Panel */}
                {isMachineDropdownOpen && (
                  <View
                    style={[
                      styles.dropdownInlinePanel,
                      {
                        backgroundColor: theme.colors.canvasElevated,
                        borderColor: theme.colors.hairline,
                      },
                    ]}
                  >
                    <SearchInput
                      placeholder="Search by Model, Code, S/N..."
                      value={machineSearchQuery}
                      onChangeText={setMachineSearchQuery}
                      autoFocus
                      containerStyle={styles.searchBoxOverride}
                    />

                    {/* Machine List — virtualized; row height measured once, then getItemLayout */}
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

              {/* ═══════════════════════════════════════════════════════ */}
              {/* SECTION 1b: ASSIGNMENT DATE (7 past days + today + tomorrow) */}
              {/* ═══════════════════════════════════════════════════════ */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.hairline,
                  },
                ]}
              >
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionLabelWithIcon}>
                    <Calendar size={13} color="#0284c7" />
                    <Text variant="micro" style={{ color: theme.colors.mute }}>
                      ASSIGNMENT DATE
                    </Text>
                    <Text variant="micro" style={{ color: '#ef4444' }}>*</Text>
                  </View>
                  {isFuturePlan && (
                    <Pressable
                      variant="ghost"
                      haptic="tap"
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
                    triggerHaptic('selection');
                    setSubmitError(null);
                    setAssignmentDate(resolveAssignmentDate(nextDate));
                  }}
                  maxDaysOld={ASSIGNMENT_DATE_WINDOW_PAST_DAYS}
                  allowFutureDays={ASSIGNMENT_DATE_WINDOW_FUTURE_DAYS}
                  showRelativeBadge
                  disabled={savingRef.current}
                />

                <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 6 }}>
                  {isPastAssignment
                    ? `Correcting the roster for ${assignmentDate}. Today's and tomorrow's assignments stay untouched.`
                    : isFuturePlan
                    ? `Planning tomorrow's roster (${assignmentDate}). Today's assignments stay untouched.`
                    : 'Applies from today and carries forward until changed.'}
                </Text>
              </View>

              {/* Breakdown / Under Maintenance / Spare / Inactive Warning Banner */}
              {machineRestriction && !isPastAssignment && (
                <View
                  style={[
                    styles.maintenanceWarningBanner,
                    {
                      backgroundColor:
                        machineRestriction.kind === 'under_maintenance'
                          ? isDark ? '#451a03' : '#fffbeb'
                          : machineRestriction.kind === 'spare'
                          ? isDark ? '#083344' : '#ecfeff'
                          : isDark ? '#450a0a' : '#fef2f2',
                      borderColor:
                        machineRestriction.kind === 'under_maintenance'
                          ? isDark ? '#92400e' : '#fcd34d'
                          : machineRestriction.kind === 'spare'
                          ? isDark ? '#155e75' : '#a5f3fc'
                          : isDark ? '#991b1b' : '#fca5a5',
                    },
                  ]}
                >
                  {machineRestriction.kind === 'under_maintenance' ? (
                    <Wrench size={16} color={isDark ? '#fbbf24' : '#d97706'} style={{ marginTop: 2 }} />
                  ) : machineRestriction.kind === 'spare' ? (
                    <Info size={16} color={isDark ? '#22d3ee' : '#0891b2'} style={{ marginTop: 2 }} />
                  ) : (
                    <AlertTriangle size={16} color={isDark ? '#f87171' : '#dc2626'} style={{ marginTop: 2 }} />
                  )}
                  <View style={{ flex: 1, gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                      <Text
                        variant="label"
                        style={{
                          color:
                            machineRestriction.kind === 'under_maintenance'
                              ? isDark ? '#fcd34d' : '#92400e'
                              : machineRestriction.kind === 'spare'
                              ? isDark ? '#a5f3fc' : '#155e75'
                              : isDark ? '#fca5a5' : '#991b1b',
                          flexShrink: 1,
                        }}
                      >
                        {machineRestriction.title}
                      </Text>
                      <Badge
                        variant={machineRestriction.badgeVariant}
                        size="sm"
                        label={machineRestriction.label}
                      />
                    </View>
                    <Text
                      variant="caption"
                      style={{
                        color:
                          machineRestriction.kind === 'under_maintenance'
                            ? isDark ? '#fde68a' : '#b45309'
                            : machineRestriction.kind === 'spare'
                            ? isDark ? '#cffafe' : '#0e7490'
                            : isDark ? '#fecaca' : '#b91c1c',
                      }}
                    >
                      {machineRestriction.message}
                    </Text>
                    {machineRestriction.canQuickActivate && (
                      <Pressable
                        variant="primary"
                        haptic="select"
                        disabled={isActivatingMachine || isSavingRoster}
                        onPress={handleActivateCurrentMachine}
                        style={{
                          alignSelf: 'flex-start',
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          minHeight: 36,
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 8,
                          backgroundColor: '#0284c7',
                        }}
                      >
                        <CheckCircle2 size={14} color="#ffffff" />
                        <Text variant="caption" weight="semibold" style={{ color: '#ffffff' }}>
                          {isActivatingMachine ? 'Activating...' : 'Mark Active'}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              )}

              {/* ═══════════════════════════════════════════════════════ */}
              {/* SECTION 2: ASSIGNED SUPERVISORS (Role = Supervisor Only) */}
              {/* Shows only supervisor name and employee ID               */}
              {/* ═══════════════════════════════════════════════════════ */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.hairline,
                  },
                ]}
                {...({ 'data-dropdown-container': 'true' } as any)}
              >
                <View style={styles.sectionHeaderRow}>
                  <Text variant="micro" style={{ color: theme.colors.mute }}>
                    ASSIGNED SUPERVISORS
                  </Text>
                  {!canEditSupervisor && (
                    <Badge variant="outline" size="sm" label="Read Only" />
                  )}
                </View>

                {!canEditSupervisor && (
                  <View
                    style={[
                      styles.supervisorReadOnlyBanner,
                      {
                        backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#f3f4f6',
                      },
                    ]}
                  >
                    <Shield size={12} color={theme.colors.mute} />
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      Supervisors cannot reassign machine supervisors.
                    </Text>
                  </View>
                )}
                {/* Supervisor Multi-Select Trigger */}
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
                        {canEditSupervisor


                          ? 'Search & assign supervisors...'
                          : 'No supervisors assigned'}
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
                              {
                                backgroundColor: theme.colors.canvas,
                                borderColor: theme.colors.hairline,
                              },
                            ]}
                          >
                            <Text variant="label" style={{ color: theme.colors.ink }}>
                              {name}
                            </Text>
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
                        <Text variant="caption" style={{ color: theme.colors.mute }}>
                          Clear
                        </Text>
                      </Pressable>
                    )}
                    {canEditSupervisor ? (
                      <ChevronDown
                        size={15}
                        color={isSupervisorDropdownOpen ? '#0284c7' : theme.colors.mute}
                        style={{
                          transform: [{ rotate: isSupervisorDropdownOpen ? '180deg' : '0deg' }],
                        }}
                      />
                    ) : (
                      <Lock size={13} color={theme.colors.mute} />
                    )}
                  </View>
                </Pressable>

                {/* Supervisor Inline Dropdown Panel (Only role = supervisor, name & employee_id) */}
                {isSupervisorDropdownOpen && (
                  <View
                    style={[
                      styles.dropdownInlinePanel,
                      {
                        backgroundColor: theme.colors.canvasElevated,
                        borderColor: theme.colors.hairline,
                      },
                    ]}
                  >
                    <SearchInput
                      placeholder="Search supervisors by name or ID..."
                      value={supervisorSearchQuery}
                      onChangeText={setSupervisorSearchQuery}
                      autoFocus
                      containerStyle={styles.searchBoxOverride}
                    />

                    {/* Subheader: Selected Count + Deselect All */}
                    <View
                      style={[
                        styles.supervisorSubHeader,
                        { borderBottomColor: theme.colors.hairline },
                      ]}
                    >
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {selectedSupervisorIds.length} of {allSupervisors.length} selected
                      </Text>
                      <Pressable variant="ghost" haptic="tap" hitSlopToMin48 onPress={deselectAllSupervisors}>
                        <Text variant="caption" style={{ color: '#0284c7' }}>
                          {selectedSupervisorIds.length > 0 ? 'Deselect All' : 'Select'}
                        </Text>
                      </Pressable>
                    </View>

                    {/* Staff List with contained scrollbar padding — virtualized */}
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

              {/* ═══════════════════════════════════════════════════════ */}
              {/* SECTION 3: ASSIGNED OPERATORS (24H)                      */}
              {/* Shows only operator name and employee ID                 */}
              {/* ═══════════════════════════════════════════════════════ */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.hairline,
                  },
                ]}
              >
                <View style={styles.sectionHeaderRow}>
                  <Text variant="micro" style={{ color: theme.colors.mute }}>
                    {hasConfiguredShifts
                      ? (!isTodayAssignment
                        ? `ASSIGNED OPERATORS · ${assignmentDate}`
                        : 'ASSIGNED OPERATORS (24H)')
                      : 'ASSIGNED EQUIPMENT OPERATORS'}
                  </Text>
                  <Badge
                    variant={machineOperators.length > 0 ? 'success' : 'outline'}
                    size="sm"
                    label={
                      hasConfiguredShifts
                        ? `${machineOperators.length}/3 Shifts Assigned`
                        : `${machineOperators.length} Assigned`
                    }
                  />
                </View>

                {/* Operator Cards List */}
                <View style={styles.operatorsListContainer}>
                  {machineOperators.length === 0 ? (
                    <View
                      style={[
                        styles.emptyOperatorsWell,
                        {
                          backgroundColor: theme.colors.canvasElevated,
                          borderColor: theme.colors.hairline,
                        },
                      ]}
                    >
                      <Users size={22} color={theme.colors.mute} style={{ opacity: 0.6 }} />
                      <Text variant="label" style={{ color: theme.colors.ink, marginTop: 4 }}>
                        {!isTodayAssignment ? 'No Operators Assigned on this Date' : 'No Operators Assigned'}
                      </Text>
                      <Text variant="caption" style={{ color: theme.colors.mute, textAlign: 'center' }}>
                        {hasConfiguredShifts
                          ? 'Assign operators below to designate 24h equipment coverage.'
                          : 'Assign operators below to assign to this machinery.'}
                      </Text>
                    </View>
                  ) : (
                    machineOperators.map((item, idx) => {
                      return (
                        <View
                          key={`${item.operatorId}-${item.shiftCode}-${idx}`}
                          style={[
                            styles.operatorCard,
                            {
                              backgroundColor: theme.colors.canvasElevated,
                              borderColor: theme.colors.hairline,
                            },
                          ]}
                        >
                          {/* Card Top Row: Number badge, Name, Employee ID, Shift badge, Trash button */}
                          <View style={styles.operatorCardHeader}>
                            <View style={styles.operatorCardLeftInfo}>
                              {/* Amber index badge */}
                              <View
                                style={[
                                  styles.operatorIndexCircle,
                                  {
                                    backgroundColor: isDark ? '#451a03' : '#fef3c7',
                                  },
                                ]}
                              >
                                <Text variant="caption" style={{ color: '#d97706' }}>
                                  {idx + 1}
                                </Text>
                              </View>

                              {/* Monochromatic Initials Avatar Token */}
                              <View
                                style={{
                                  width: 28,
                                  height: 28,
                                  borderRadius: 14,
                                  backgroundColor: isDark ? '#ffffff' : '#171717',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  marginRight: 4,
                                }}
                              >
                                <Text
                                  variant="micro"
                                  weight="bold"
                                  style={{ color: isDark ? '#171717' : '#ffffff' }}
                                >
                                  {getUserInitials(item.operatorName)}
                                </Text>
                              </View>

                              <View style={{ flex: 1, minWidth: 0 }}>
                                <View style={styles.operatorNameAndBadgeRow}>
                                  <Text
                                    variant="label"
                                    style={{ color: theme.colors.ink, flexShrink: 1 }}
                                    numberOfLines={1}
                                  >
                                    {item.operatorName}
                                  </Text>
                                  {hasConfiguredShifts && (
                                    <Badge
                                      variant="info"
                                      size="sm"
                                      label={`SHIFT ${item.shiftCode}`}
                                    />
                                  )}
                                </View>

                                {/* Employee ID and Shift Timings (duplicate shift name omitted when badge shown) */}
                                {(Boolean(item.employeeId) || (hasConfiguredShifts && Boolean(item.shiftStartTime && item.shiftEndTime))) && (
                                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                                    {Boolean(item.employeeId) && (
                                      <Text
                                        variant="caption"
                                        style={{ color: theme.colors.mute }}
                                        numberOfLines={1}
                                      >
                                        {item.employeeId}
                                      </Text>
                                    )}
                                    {hasConfiguredShifts && Boolean(item.shiftStartTime && item.shiftEndTime) && (
                                      <Text
                                        variant="caption"
                                        style={{ color: theme.colors.ink }}
                                        numberOfLines={1}
                                      >
                                        {item.employeeId ? '• ' : ''}{item.shiftStartTime} – {item.shiftEndTime}
                                      </Text>
                                    )}
                                  </View>
                                )}
                              </View>
                            </View>

                            {/* Trash Relieve Button */}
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

                          {/* Shift Selection Section - Only for fixed shift clients with configured shifts */}
                          {hasConfiguredShifts && (
                            <View
                              style={[
                                styles.shiftSelectorSection,
                                { borderTopColor: theme.colors.hairline },
                              ]}
                            >
                              <View style={styles.shiftSelectorLabelRow}>
                                <Clock size={11} color="#0284c7" />
                                <Text variant="micro" style={{ color: theme.colors.mute }}>
                                  SELECT ASSIGNED SHIFT:
                                </Text>
                              </View>

                              {/* Shift Cards Grow & Shrink Selector */}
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
                      );
                    })
                  )}
                </View>

                {/* + Assign Operator Accordion / Search */}
                {machineOperators.length < 3 ? (
                  <View style={styles.addOperatorSection}>
                    <Pressable
                      variant="card"
                      haptic="select"
                      pressScale={PRESS.scale}
                      onPress={toggleAddOperator}
                      style={[
                        styles.addOperatorAccordionTrigger,
                        {
                          backgroundColor: theme.colors.canvasElevated,
                          borderColor: theme.colors.hairline,
                        },
                      ]}
                      accessibilityRole="button"
                    >
                      <View style={styles.addOperatorTriggerLeft}>
                        <Plus size={14} color="#0284c7" />
                        <Text
                          variant="label"
                          style={{ color: theme.colors.ink, flexShrink: 1 }}
                        >
                          {hasConfiguredShifts
                            ? `Assign Operator (${machineOperators.length}/3) — Next Shift: ${nextAvailableShift.code}`
                            : `Assign Operator (${machineOperators.length}/3)`}
                        </Text>
                      </View>
                      <ChevronDown
                        size={14}
                        color={theme.colors.mute}
                        style={{
                          transform: [{ rotate: isAddOperatorOpen ? '180deg' : '0deg' }],
                        }}
                      />
                    </Pressable>

                    {/* Expandable Operator Search & List */}
                    {isAddOperatorOpen && (
                      <View
                        style={[
                          styles.addOperatorExpandedPanel,
                          {
                            backgroundColor: theme.colors.canvasElevated,
                            borderColor: theme.colors.hairline,
                          },
                        ]}
                      >
                        <SearchInput
                          placeholder="Search active operator by name or ID..."
                          value={operatorSearchQuery}
                          onChangeText={setOperatorSearchQuery}
                          autoFocus
                          containerStyle={styles.searchBoxOverride}
                        />

                        {/* Operators List with contained scrollbar padding — virtualized */}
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
                      Full shift coverage roster (3/3 shifts assigned).
                    </Text>
                  </View>
                )}
              </View>
                </View>
              }
            />
          )}

          {/* ═══════════════════════════════════════════════════════ */}
          {/* FOOTER ACTIONS                                          */}
          {/* ═══════════════════════════════════════════════════════ */}
          <View style={[styles.footer, { borderTopColor: theme.colors.hairline, paddingBottom: Math.max(14, insets.bottom) }]}>
            <Pressable
              variant="outline"
              haptic="tap"
              onPress={onClose}
              style={[
                styles.cancelBtn,
                {
                  backgroundColor: theme.colors.canvas,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <Text variant="label" style={{ color: theme.colors.ink }}>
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
                  backgroundColor: !activeMachine?.id || isSavingRoster || isActivatingMachine ? '#94a3b8' : '#0284c7',
                },
              ]}
            >
              <Text variant="label" style={{ color: '#ffffff' }}>
                {isSavingRoster ? 'Saving...' : 'Save Assignments'}
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      <ConfirmDialog
        visible={Boolean(pendingCandidateConflict)}
        onClose={() => setPendingCandidateConflict(null)}
        onConfirm={() => {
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
        title="Reassign Operator From Current Client?"
        message={
          pendingCandidateConflict
            ? formatOperatorClientConflictMessage(pendingCandidateConflict.conflict, activeMachine?.client?.company_name || null)
            : ''
        }
        confirmText="Proceed & Unassign"
        cancelText="Cancel"
        variant="warning"
      />

      <ConfirmDialog
        visible={Boolean(pendingSaveConflict)}
        onClose={() => {
          if (!isSavingRoster) setPendingSaveConflict(null);
        }}
        onConfirm={async () => {
          setPendingSaveConflict(null);
          setUnassignOtherClientsConfirmed(true);
          await handleSaveAssignments(true);
        }}
        title="Confirm Unassigning Previous Client"
        message={
          pendingSaveConflict
            ? `${pendingSaveConflict.message} Proceed to unassign the conflicting assignment(s) under ${pendingSaveConflict.existingClientName} and save?`
            : ''
        }
        confirmText="Proceed & Unassign"
        cancelText="Cancel"
        variant="warning"
        isLoading={isSavingRoster}
      />
    </AppModal>
  );
};

/**
 * Memoized: this modal stays mounted while closed (so the shared Sheet keeps its exit
 * animation) — memo prevents the ~2.6k-line tree from re-rendering on every
 * Operations parent render.
 */
export const MobileAssignPersonnelModal = React.memo(MobileAssignPersonnelModalBase);

const styles = StyleSheet.create({
  drawerContainer: {
    width: '100%',
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
  },

  /* Header */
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
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Scroll Area */
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: spacingNumeric.md,
    gap: spacingNumeric.md,
    paddingBottom: 28,
  },

  /* Error Banner */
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

  /* Section Card */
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

  /* Triggers */
  selectTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  triggerValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },

  /* Supervisor Multi-Select Trigger */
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
    paddingVertical: 3.5,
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

  /* Anchored Popover Menus */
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

  /* Shared dropdown row content wrappers */
  flexMinWidthZero: {
    flex: 1,
    minWidth: 0,
  },
  operatorRowInner: {
    flex: 1,
    minWidth: 0,
    paddingRight: 8,
  },

  /* Machine Items inside Popover */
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
    gap: 6,
  },

  /* Supervisor Items inside Popover */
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

  /* Section 3: Operator Roster */
  operatorsListContainer: {
    gap: 10,
  },
  emptyOperatorsWell: {
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    padding: 24,
    alignItems: 'center',
    gap: 4,
  },

  /* Operator Card */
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
  operatorIndexCircle: {
    width: 22,
    height: 22,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  operatorNameAndBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trashBtn: {
    padding: 4,
    marginLeft: 6,
  },

  /* Shift Selection inside Operator Card */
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

  /* Add Operator Accordion */
  addOperatorSection: {
    marginTop: 10,
  },
  addOperatorAccordionTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 42,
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
    marginTop: 8,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    padding: 10,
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
    gap: 6,
    flexWrap: 'wrap',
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
    marginBottom: 4,
  },

  /* Footer */
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveAssignmentsBtn: {
    flex: 1,
    height: 44,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      web: {
        boxShadow: '0 2px 6px rgba(2, 132, 199, 0.25)',
      },
      default: {
        shadowColor: '#0284c7',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.25,
        shadowRadius: 4,
        elevation: 3,
      },
    }),
  },
});

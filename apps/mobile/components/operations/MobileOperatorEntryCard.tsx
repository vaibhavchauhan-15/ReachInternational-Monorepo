/**
 * Reach International Mobile — Operator Entry Card Component
 * 100% Visual and Behavioral Parity with Web OperatorEntryClient (Screenshots 1, 2, 3).
 * Features:
 * - Title Block: "Daily Machine Log Entry", "Fill in your shift meters and operational status"
 * - Section 1: "ASSIGNED MACHINE & SITE" with Sky Truck & Emerald Building cards, S/N badge, MapPin
 * - Section 2: "HMR" with Live RT chip, Start Meter Synced/Manual toggle, End Meter Min constraint
 * - Section 3: "LAST SHIFT" Mint-green card with Last Recorded Date, Shift End Time, Last Entry By
 * - Section 4: "SHIFT" with Shift A pill, Manual mode toggle, duration badge, Date dropdown picker,
 *   ShiftCardSelector (A/B/C grow & shrink pills), and "Assigned to Shift A only" warning
 * - Section 5: "Machine Breakdown" Collapsible card (+ Add / Remove), Time inputs with AM/PM toggle,
 *   Duration Window pink pill badge, and reason textarea
 * - Footer: "Draft is auto-saved on this device.", "Save Draft" outline button, and "Submit Daily Log" blue CTA
 * - Local draft persistence via AsyncStorage, TanStack cache invalidation, and Offline Queue support
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Platform,
  LayoutAnimation,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Pressable } from '../ui/touch/Pressable';
import { haptics } from '../../lib/haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../ui/ThemeProvider';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import {
  Truck,
  Building2,
  MapPin,
  Lock,
  Unlock,
  AlertTriangle,
  SlidersHorizontal,
  Calendar,
  Clock,
  Send,
  CheckCircle2,
  ChevronDown,
  UserCheck,
  Check,
  X,
  AlertCircle,
  PauseCircle,
  Coffee,
} from '../ui/icon';
import {
  computeShiftTiming,
  computeBreakdownDuration,
  getISTDateString,
  formatTo12Hour,
  formatDate,
  addDaysToDateStr,
  resolveDefaultOperatorShift,
  calculateEffectiveShiftDurationHours,
  estimateShiftHoursAndOvertime,
  parseOperationalErrorMessage,
  isShiftCodeEqual,
  resolveOperatorEntryConstraints,
  STANDBY_REASONS,
  DEFAULT_STANDBY_REASON,
  type ShiftMatchTarget,
} from '@reachinternational/utils';
import { useToast, EmptyState, ErrorState, FormError, Skeleton, SearchableSelect, Badge, type SelectOption } from '../ui';
import type { OperatorEntryContext, ClientShiftCode } from '@reachinternational/types';
import { CreateHourLogSchema } from '@reachinternational/validation';
import { supabase } from '../../lib/supabase';
import { useNetworkStatus } from '../../lib/offline/useNetworkStatus';
import { offlineQueueManager } from '../../lib/offline/OfflineQueueManager';
import { notifyLogEntryCreated, notifyMachineStatusChanged, postNotification } from '../../lib/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../lib/auth/useAuth';
import { Text, useTypeStyle } from '../ui/Text';
import { Input } from '../ui/Input';
import { Textarea } from '../ui/Textarea';
import { TimeInput } from '../ui/TimeInput';
import { ShiftCardSelector, formatCompactShiftRange, getShiftDisplayTitle, type ShiftCardItem } from '../ui/ShiftCardSelector';
import { OperatorEntrySkeleton } from './OperationsSkeleton';
import {
  useOperationsMachinesLazy,
  useOperationsClientsLazy,
  useOperationsClientShifts,
  useOperatorEntryContext,
  type LazyMachineOption,
  type LazyClientOption,
} from '../../lib/hooks/useOperationsData';

const DRAFT_STORAGE_KEY = '@reach_operator_log_draft';
export { STANDBY_REASONS };

export const DEFAULT_CLIENT_SHIFTS: ClientShiftCode[] = [
  {
    id: 'default-s1',
    client_id: '',
    code: 'Shift A',
    name: 'Shift A',
    start_time: '06:00 AM',
    end_time: '02:00 PM',
    raw_start_time: '06:00 AM',
    raw_end_time: '02:00 PM',
    scheduled_minutes: 480,
    normal_minutes: 480,
    crosses_midnight: false,
    display_order: 1,
    is_active: true,
  },
  {
    id: 'default-s2',
    client_id: '',
    code: 'Shift B',
    name: 'Shift B',
    start_time: '02:00 PM',
    end_time: '10:00 PM',
    raw_start_time: '02:00 PM',
    raw_end_time: '10:00 PM',
    scheduled_minutes: 480,
    normal_minutes: 480,
    crosses_midnight: false,
    display_order: 2,
    is_active: true,
  },
  {
    id: 'default-s3',
    client_id: '',
    code: 'Shift C',
    name: 'Shift C',
    start_time: '10:00 PM',
    end_time: '06:00 AM',
    raw_start_time: '10:00 PM',
    raw_end_time: '06:00 AM',
    scheduled_minutes: 480,
    normal_minutes: 480,
    crosses_midnight: true,
    display_order: 3,
    is_active: true,
  },
];

export interface MobileOperatorEntryCardProps {
  /** False while the Shift Entry surface is inactive: pauses the lazy fleet/client reads. */
  isActive?: boolean;
  entryContext: OperatorEntryContext | null | undefined;
  isLoading?: boolean;
  isError?: boolean;
  error?: unknown;
  onRetry?: () => void;
  onSuccess?: () => void | Promise<void>;
  initialShift?: string;
  initialMachine?: string;
  initialDate?: string;
}

export const MobileOperatorEntryCard: React.FC<MobileOperatorEntryCardProps> = React.memo(
  function MobileOperatorEntryCard({
    isActive = true,
    entryContext,
    isLoading = false,
    isError = false,
    error,
    onRetry,
    onSuccess,
    initialShift,
    initialMachine,
    initialDate,
  }) {
  const { theme, isDark } = useTheme();
  const { toast } = useToast();
  const { isOffline } = useNetworkStatus();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const monoTypeStyle = useTypeStyle('mono');
  const microTypeStyle = useTypeStyle('micro');

  const [logDate, setLogDate] = useState<string>(() => initialDate || getISTDateString());
  const effectiveOperatorId = entryContext?.operator?.id || user?.id;

  // Machine and Client Selection State (default to formally assigned machine first)
  const [selectedMachineId, setSelectedMachineId] = useState<string>(
    () => initialMachine || entryContext?.assigned_machine?.id || entryContext?.machine?.id || ''
  );
  const [selectedClientId, setSelectedClientId] = useState<string>(() => entryContext?.client?.id || '');
  const [hasOpenedMachineSelect, setHasOpenedMachineSelect] = useState<boolean>(false);
  const [hasOpenedClientSelect, setHasOpenedClientSelect] = useState<boolean>(false);

  // Only re-fetch context if parent didn't pass one or date/machine diverged from initial SSR/hook context
  const initialDefaultDate = useMemo(() => initialDate || getISTDateString(), [initialDate]);
  const initialDefaultMachineId = useMemo(
    () => initialMachine || entryContext?.assigned_machine?.id || entryContext?.machine?.id || '',
    [initialMachine, entryContext?.assigned_machine?.id, entryContext?.machine?.id]
  );
  const shouldFetchDateContext =
    !entryContext ||
    logDate !== initialDefaultDate ||
    (Boolean(selectedMachineId) && selectedMachineId !== initialDefaultMachineId);

  const { data: dateContext } = useOperatorEntryContext(
    effectiveOperatorId,
    logDate,
    selectedMachineId,
    isActive && shouldFetchDateContext
  );
  const currentContext = dateContext !== undefined ? dateContext : entryContext;

  // 1. Initial State from context
  const initialHmrStr =
    currentContext?.last_hmr !== undefined && currentContext?.last_hmr !== null
      ? String(currentContext.last_hmr)
      : '0';

  const [startMeter, setStartMeter] = useState<string>(() => initialHmrStr);
  const [endMeter, setEndMeter] = useState<string>(() => initialHmrStr);

  // Sync state whenever dateContext updates
  useEffect(() => {
    if (dateContext) {
      if (dateContext.last_hmr !== undefined && dateContext.last_hmr !== null) {
        const val = String(dateContext.last_hmr);
        setStartMeter(val);
        setEndMeter(val);
      }
      const preferredMachineId = dateContext.assigned_machine?.id || dateContext.machine?.id;
      if (preferredMachineId && !selectedMachineId) {
        setSelectedMachineId(preferredMachineId);
      }
      if (dateContext.client?.id && !selectedClientId) {
        setSelectedClientId(dateContext.client.id);
      }
      const effShifts = (dateContext.shift_codes && dateContext.shift_codes.length > 0) ? dateContext.shift_codes : availableShifts;
      const nextConstraints = resolveOperatorEntryConstraints({
        clientShiftType: dateContext.client_shift_type ?? (dateContext.client as any)?.shift_type,
        clientMachineType: dateContext.client_machine_type ?? (dateContext.client as any)?.machine_type,
        assignedMachineCount: dateContext.assigned_machines?.length ?? (dateContext.assigned_machine?.id ? 1 : 0),
        siteMachineCount: dateContext.site_machines?.length ?? 0,
        assignedShiftCodes: dateContext.assigned_shift_codes || (dateContext.assigned_shift_code ? [dateContext.assigned_shift_code] : []),
        isAssistedOverride: ['super_admin', 'admin', 'manager', 'supervisor'].includes(user?.role || ''),
      });
      const resolved = resolveDefaultOperatorShift(dateContext, effShifts);
      const logged = dateContext.today_logged_shift_codes || [];
      const allowedPool = nextConstraints.isShiftLocked && nextConstraints.allowedShiftCodes.length > 0
        ? effShifts.filter((s) => nextConstraints.allowedShiftCodes.some((ac) => isShiftCodeEqual(ac, s.code)))
        : effShifts;
      const isAssignedLogged = resolved ? logged.some((lc: string) => isShiftCodeEqual(lc, resolved.code)) : false;
      let targetCode = resolved?.code || dateContext.assigned_shift_code || allowedPool[0]?.code || 'S1';
      if (isAssignedLogged) {
        const unlogged = allowedPool.find((s) => !logged.some((lc: string) => isShiftCodeEqual(lc, s.code)));
        if (unlogged) targetCode = unlogged.code;
      }
      setSelectedShiftCode(targetCode);
    }
  }, [dateContext, selectedMachineId, selectedClientId, user?.role]);

  const isSupervisorOrAdmin = ['super_admin', 'admin', 'manager', 'supervisor'].includes(user?.role || '');

  // Lazy loading queries: ONLY supervisors/admins ever load fleet-wide machines/clients;
  // operators remain strictly scoped to rented machines within their assigned client.
  const shouldFetchMachines =
    isActive && isSupervisorOrAdmin && (!currentContext?.machine?.id || hasOpenedMachineSelect);
  const shouldFetchClients =
    isActive && isSupervisorOrAdmin && (!currentContext?.client?.id || hasOpenedClientSelect);
  const { data: lazyMachines, isLoading: isLoadingMachines } = useOperationsMachinesLazy(shouldFetchMachines);
  const { data: lazyClients, isLoading: isLoadingClients } = useOperationsClientsLazy(shouldFetchClients);

  // Active machine & active client resolution (prefer assigned machine by default)
  const activeMachine = useMemo(() => {
    if (selectedMachineId) {
      const siteMatch = (currentContext?.site_machines || []).find((m) => m.id === selectedMachineId);
      if (siteMatch) return siteMatch as any;
      if (isSupervisorOrAdmin) {
        const match = (lazyMachines || []).find((m) => m.id === selectedMachineId);
        if (match) return match;
      }
    }
    return currentContext?.assigned_machine || currentContext?.machine || null;
  }, [selectedMachineId, currentContext?.site_machines, isSupervisorOrAdmin, lazyMachines, currentContext?.assigned_machine, currentContext?.machine]);

  const activeClient = useMemo(() => {
    if (selectedClientId && isSupervisorOrAdmin) {
      const match = (lazyClients || []).find((c) => c.id === selectedClientId);
      if (match) return match;
    }
    if (selectedClientId && currentContext?.site_machines) {
      const sm = currentContext.site_machines.find((m) => m.client_id === selectedClientId);
      if (sm && (sm as any).client_name) {
        return {
          id: sm.client_id,
          company_name: (sm as any).client_name,
          site: (sm as any).site_name || (sm as any).site_city || '',
          shift_type: (sm as any).client_shift_type || 'fixed',
          machine_type: (sm as any).client_machine_type || 'fixed',
        };
      }
    }
    return currentContext?.client || null;
  }, [selectedClientId, isSupervisorOrAdmin, lazyClients, currentContext?.site_machines, currentContext?.client]);

  // Effective rented client ID from client selector, machine's client link, or entry context
  const effectiveClientId =
    selectedClientId ||
    (activeMachine as any)?.client_id ||
    currentContext?.client?.id ||
    '';

  // Assigned machine IDs & 2x2 Operating Model Constraints (Machine Allocation × Shift Timing)
  const allowedMachineIds = useMemo<string[]>(() => {
    const ids = [
      ...(currentContext?.assigned_machines || []).map((am) => am.id),
      ...(currentContext?.assigned_machine?.id ? [currentContext.assigned_machine.id] : []),
    ].filter(Boolean);
    return Array.from(new Set(ids));
  }, [currentContext?.assigned_machines, currentContext?.assigned_machine?.id]);

  const entryConstraints = useMemo(
    () =>
      resolveOperatorEntryConstraints({
        clientShiftType: (activeClient as any)?.shift_type ?? currentContext?.client_shift_type ?? (currentContext?.client as any)?.shift_type,
        clientMachineType: (activeClient as any)?.machine_type ?? currentContext?.client_machine_type ?? (currentContext?.client as any)?.machine_type,
        assignedMachineCount: allowedMachineIds.length,
        siteMachineCount: currentContext?.site_machines?.length ?? 0,
        assignedShiftCodes: currentContext?.assigned_shift_codes || (currentContext?.assigned_shift_code ? [currentContext.assigned_shift_code] : []),
        isAssistedOverride: isSupervisorOrAdmin,
      }),
    [
      activeClient,
      currentContext?.client_shift_type,
      currentContext?.client_machine_type,
      currentContext?.client,
      currentContext?.site_machines?.length,
      currentContext?.assigned_shift_codes,
      currentContext?.assigned_shift_code,
      allowedMachineIds.length,
      isSupervisorOrAdmin,
    ]
  );

  // Variable shift detection from client operating model
  const isVariableShift = entryConstraints.shiftType === 'variable';

  // Fetch client shift times ONLY if not already supplied by currentContext for this client
  const hasContextShiftCodes = Boolean(
    effectiveClientId &&
      currentContext?.client?.id === effectiveClientId &&
      currentContext?.shift_codes &&
      currentContext.shift_codes.length > 0
  );
  const { data: clientShiftsData } = useOperationsClientShifts(
    effectiveClientId,
    isActive && !isVariableShift && !hasContextShiftCodes
  );

  // Available shifts for this rented client (Fixed clients read created shifts; Variable clients have NO shift slots)
  const availableShifts = useMemo<ClientShiftCode[]>(() => {
    if (isVariableShift) return [];
    if (clientShiftsData && clientShiftsData.length > 0) {
      return clientShiftsData;
    }
    if (currentContext?.shift_codes && currentContext.shift_codes.length > 0) {
      return currentContext.shift_codes;
    }
    return effectiveClientId ? [] : DEFAULT_CLIENT_SHIFTS;
  }, [isVariableShift, clientShiftsData, currentContext?.shift_codes, effectiveClientId]);

  // Assigned shifts for this operator
  const assignedShiftCodes = useMemo<string[]>(() => {
    if (currentContext?.assigned_shift_codes && currentContext.assigned_shift_codes.length > 0) {
      return currentContext.assigned_shift_codes;
    }
    if (currentContext?.assigned_shift_code) {
      return [currentContext.assigned_shift_code];
    }
    return [];
  }, [currentContext?.assigned_shift_codes, currentContext?.assigned_shift_code]);

  // Resolve default shift
  const resolvedInitialShift = useMemo(() => {
    return currentContext ? resolveDefaultOperatorShift(currentContext, availableShifts) : null;
  }, [currentContext, availableShifts]);

  const [selectedShiftCode, setSelectedShiftCode] = useState<string>(
    resolvedInitialShift?.code || currentContext?.assigned_shift_code || 'S1'
  );

  const [startTime, setStartTime] = useState<string>(() => {
    const raw =
      resolvedInitialShift?.start_time ||
      resolvedInitialShift?.raw_start_time ||
      currentContext?.operator?.shift_start;
    return (raw ? formatTo12Hour(raw) : '') || '06:00 AM';
  });
  const [endTime, setEndTime] = useState<string>(() => {
    const raw =
      resolvedInitialShift?.end_time ||
      resolvedInitialShift?.raw_end_time ||
      currentContext?.operator?.shift_end;
    return (raw ? formatTo12Hour(raw) : '') || '02:00 PM';
  });
  const [overtimeHours, setOvertimeHours] = useState<string>(
    resolvedInitialShift?.default_ot_minutes && resolvedInitialShift.default_ot_minutes > 0
      ? (resolvedInitialShift.default_ot_minutes / 60).toString()
      : '0'
  );

  // Breakdown State
  const [isBreakdown, setIsBreakdown] = useState<boolean>(false);
  const [breakdownStartTime, setBreakdownStartTime] = useState<string>('02:00 PM');
  const [breakdownEndTime, setBreakdownEndTime] = useState<string>('03:00 PM');
  const [breakdownReason, setBreakdownReason] = useState<string>('');

  // Standby State (isVariableShift declared above availableShifts)
  const [isStandby, setIsStandby] = useState<boolean>(false);
  const [standbyReason, setStandbyReason] = useState<string>(DEFAULT_STANDBY_REASON);
  const [standbyMinutes, setStandbyMinutes] = useState<number>(0);

  // Submission State
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const submittingRef = useRef<boolean>(false);

  // Sync with currentContext when loaded
  useEffect(() => {
    if (currentContext) {
      if (currentContext.machine?.id && !selectedMachineId) {
        setSelectedMachineId(currentContext.machine.id);
      }
      if (currentContext.client?.id && !selectedClientId) {
        setSelectedClientId(currentContext.client.id);
      }
      if (currentContext.last_hmr !== undefined && currentContext.last_hmr !== null) {
        const hmrStr = String(currentContext.last_hmr);
        setStartMeter(hmrStr);
        setEndMeter((prev) => (prev === '' || prev === '0' ? hmrStr : prev));
      }

      if (resolvedInitialShift) {
        const logged = currentContext.today_logged_shift_codes || [];
        const allowedPool =
          entryConstraints.isShiftLocked && entryConstraints.allowedShiftCodes.length > 0
            ? availableShifts.filter((s) =>
                entryConstraints.allowedShiftCodes.some((ac) => isShiftCodeEqual(ac, s.code))
              )
            : availableShifts;
        const isAssignedLogged = logged.some((lc: string) => isShiftCodeEqual(lc, resolvedInitialShift.code));
        let targetShift = resolvedInitialShift;
        if (isAssignedLogged) {
          const unlogged = allowedPool.find((s) => !logged.some((lc: string) => isShiftCodeEqual(lc, s.code)));
          if (unlogged) targetShift = unlogged;
        }
        setSelectedShiftCode(targetShift.code);
        const s = formatTo12Hour(targetShift.start_time || (targetShift as any).raw_start_time);
        if (s) setStartTime(s);
        const e = formatTo12Hour(targetShift.end_time || (targetShift as any).raw_end_time);
        if (e) setEndTime(e);
        if ((targetShift as any).default_ot_minutes && (targetShift as any).default_ot_minutes > 0) {
          setOvertimeHours(((targetShift as any).default_ot_minutes / 60).toString());
        }
      }
    }
  }, [currentContext, resolvedInitialShift, selectedMachineId, selectedClientId]);

  // Auto-sync start and end times whenever available shifts change (fixed clients only)
  useEffect(() => {
    if (isVariableShift) {
      if (selectedShiftCode !== '') setSelectedShiftCode('');
      return;
    }
    if (availableShifts && availableShifts.length > 0) {
      let match = availableShifts.find((s) => {
        const sNorm = s.code.replace(/^shift\s*/i, '').trim().toUpperCase();
        const selNorm = selectedShiftCode.replace(/^shift\s*/i, '').trim().toUpperCase();
        return s.code.toUpperCase() === selectedShiftCode.toUpperCase() || (selNorm !== '' && sNorm === selNorm);
      });

      // Only fall back when the selected shift does not exist for the active machine/client
      // (allows operators to pick any open shift on client-scoped rented machinery)
      if (!match) {
        if (resolvedInitialShift) {
          match = resolvedInitialShift;
        } else if (assignedShiftCodes.length > 0) {
          match = availableShifts.find((s) => {
            const sNorm = s.code.replace(/^shift\s*/i, '').trim().toUpperCase();
            return assignedShiftCodes.some((ac) => ac.replace(/^shift\s*/i, '').trim().toUpperCase() === sNorm);
          }) || availableShifts[0];
        } else {
          match = availableShifts[0];
        }
      } else if (entryConstraints.isShiftLocked && entryConstraints.allowedShiftCodes.length > 0) {
        const isAllowedMatch = entryConstraints.allowedShiftCodes.some((ac) => isShiftCodeEqual(ac, match!.code));
        if (!isAllowedMatch) {
          match =
            availableShifts.find((s) =>
              entryConstraints.allowedShiftCodes.some((ac) => isShiftCodeEqual(ac, s.code))
            ) || match;
        }
      }

      if (match) {
        if (match.code !== selectedShiftCode) {
          setSelectedShiftCode(match.code);
        }
        const s = formatTo12Hour(match.start_time || (match as any).raw_start_time);
        if (s) setStartTime(s);
        const e = formatTo12Hour(match.end_time || (match as any).raw_end_time);
        if (e) setEndTime(e);
        if ((match as any).default_ot_minutes && (match as any).default_ot_minutes > 0) {
          setOvertimeHours(((match as any).default_ot_minutes / 60).toString());
        }
      }
    }
  }, [availableShifts, resolvedInitialShift, assignedShiftCodes]);

  const handleSelectMachine = useCallback((machineId: string) => {
    setSelectedMachineId(machineId);
    const sm = currentContext?.site_machines?.find((x) => x.id === machineId);
    if (sm) {
      if (typeof (sm as any).hour_meter === 'number') {
        const hmrStr = String((sm as any).hour_meter);
        setStartMeter(hmrStr);
        setEndMeter(hmrStr);
      }
      if (sm.client_id) {
        setSelectedClientId(sm.client_id);
      }
      return;
    }
    const m = (lazyMachines || []).find((x) => x.id === machineId) || (currentContext?.machine?.id === machineId ? (currentContext.machine as any) : null);
    if (m) {
      if (typeof (m as any).hour_meter === 'number') {
        const hmrStr = String((m as any).hour_meter);
        setStartMeter(hmrStr);
        setEndMeter(hmrStr);
      }
      if ((m as any).client_id) {
        setSelectedClientId((m as any).client_id);
      }
    }
  }, [currentContext?.site_machines, currentContext?.machine, lazyMachines]);

  const handleSelectClient = useCallback((clientId: string) => {
    setSelectedClientId(clientId);
  }, []);

  const handleToggleBreakdown = useCallback(() => {
    haptics.toggle(!isBreakdown);
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setIsBreakdown((prev) => !prev);
  }, [isBreakdown]);

  const machineSelectOptions = useMemo<SelectOption[]>(() => {
    const list: SelectOption[] = [];
    const seenIds = new Set<string>();

    const formatMachineOption = (m: any): SelectOption => {
      const model = m.model || m.machine_name || m.machine_id;
      const serial = `S/N: ${m.serial_number || '—'}`;

      return {
        value: m.id,
        label: model,
        code: m.machine_id,
        description: serial,
      };
    };

    // 1. Scope strictly by client operating model (Fixed Machine: assigned only; Variable Machine: any client rented unit)
    if (currentContext?.site_machines && currentContext.site_machines.length > 0) {
      currentContext.site_machines.forEach((sm) => {
        const isDirectAssigned =
          (currentContext.assigned_machine?.id && sm.id === currentContext.assigned_machine.id) ||
          allowedMachineIds.includes(sm.id);
        const isAllowedMachine =
          isSupervisorOrAdmin ||
          (entryConstraints.machineType === 'fixed' && allowedMachineIds.length > 0
            ? isDirectAssigned
            : (sm.status === 'rented' && Boolean(sm.client_id)) || isDirectAssigned);
        if (isAllowedMachine && !seenIds.has(sm.id)) {
          seenIds.add(sm.id);
          list.push(formatMachineOption(sm));
        }
      });
      return list;
    }

    // 2. Fallback: active machine if rented/assigned (lazy fleet only for supervisors/admins)
    if (
      currentContext?.machine?.id &&
      (isSupervisorOrAdmin ||
        ((currentContext.machine as any).status === 'rented' && Boolean(currentContext.machine.client_id)) ||
        Boolean(currentContext.assigned_machine?.id && currentContext.machine.id === currentContext.assigned_machine.id))
    ) {
      seenIds.add(currentContext.machine.id);
      list.push(formatMachineOption(currentContext.machine));
    }

    if (isSupervisorOrAdmin) {
      (lazyMachines || []).forEach((m) => {
        if (!seenIds.has(m.id)) {
          seenIds.add(m.id);
          list.push(formatMachineOption(m));
        }
      });
    }

    return list;
  }, [currentContext?.site_machines, currentContext?.assigned_machine, currentContext?.machine, isSupervisorOrAdmin, lazyMachines, entryConstraints.machineType, allowedMachineIds]);

  const clientSelectOptions = useMemo<SelectOption[]>(() => {
    const list: SelectOption[] = [];
    const seenIds = new Set<string>();

    const formatClientOption = (c: any, isAssigned: boolean): SelectOption => {
      const city = c.city || c.site || undefined;
      return {
        value: c.id,
        label: c.company_name,
        code: c.code || undefined,
        description: city,
        badge: isAssigned ? 'ASSIGNED' : 'UNASSIGNED',
        badgeVariant: isAssigned ? 'success' : 'neutral',
      };
    };

    if (currentContext?.client?.id) {
      seenIds.add(currentContext.client.id);
      list.push(formatClientOption(currentContext.client, true));
    }

    if (isSupervisorOrAdmin) {
      (lazyClients || []).forEach((c) => {
        if (!seenIds.has(c.id)) {
          seenIds.add(c.id);
          list.push(formatClientOption(c, false));
        }
      });
    }

    return list;
  }, [currentContext?.client, isSupervisorOrAdmin, lazyClients]);

  // Load auto-saved draft from AsyncStorage on mount
  useEffect(() => {
    const loadDraft = async () => {
      try {
        const saved = await AsyncStorage.getItem(DRAFT_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.logDate === getISTDateString()) {
            if (parsed.endMeter) setEndMeter(parsed.endMeter);
            if (parsed.selectedShiftCode) {
              const draftNorm = parsed.selectedShiftCode.replace(/^shift\s*/i, '').trim().toUpperCase();
              const isValidCode =
                availableShifts.length === 0 ||
                availableShifts.some((s) => s.code.replace(/^shift\s*/i, '').trim().toUpperCase() === draftNorm);
              if (isValidCode) {
                setSelectedShiftCode(parsed.selectedShiftCode);
              }
            }
            if (parsed.startTime) setStartTime(parsed.startTime);
            if (parsed.endTime) setEndTime(parsed.endTime);
            if (parsed.overtimeHours) setOvertimeHours(parsed.overtimeHours);
            if (parsed.isBreakdown !== undefined) setIsBreakdown(parsed.isBreakdown);
            if (parsed.breakdownStartTime) setBreakdownStartTime(parsed.breakdownStartTime);
            if (parsed.breakdownEndTime) setBreakdownEndTime(parsed.breakdownEndTime);
            if (parsed.breakdownReason) setBreakdownReason(parsed.breakdownReason);
          }
        }
      } catch (err) {
        console.warn('[Draft] Failed to load draft from storage:', err);
      }
    };
    loadDraft();
  }, []);

  // Auto-save draft on changes (debounced)
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        await AsyncStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            logDate,
            endMeter,
            selectedShiftCode,
            startTime,
            endTime,
            overtimeHours,
            isBreakdown,
            breakdownStartTime,
            breakdownEndTime,
            breakdownReason,
            savedAt: new Date().toISOString(),
          })
        );
      } catch {
        // Non-blocking draft save error
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [
    logDate,
    endMeter,
    selectedShiftCode,
    startTime,
    endTime,
    overtimeHours,
    isBreakdown,
    breakdownStartTime,
    breakdownEndTime,
    breakdownReason,
  ]);

  // Start meter change handler
  const handleStartMeterChange = (val: string) => {
    setStartMeter(val);
    if (endMeter === startMeter || endMeter === '') {
      setEndMeter(val);
    }
  };

  // Switch Shift
  const handleSelectShift = (sc: ShiftCardItem | ClientShiftCode) => {
    haptics.select();
    setSelectedShiftCode(sc.code);

    if (!isVariableShift) {
      const s = formatTo12Hour(sc.start_time || (sc as any).raw_start_time);
      if (s) setStartTime(s);
      const e = formatTo12Hour(sc.end_time || (sc as any).raw_end_time);
      if (e) setEndTime(e);

      const otHours =
        (sc as any).default_ot_minutes && (sc as any).default_ot_minutes > 0
          ? ((sc as any).default_ot_minutes / 60).toString()
          : '0';
      setOvertimeHours(otHours);
    }
  };

  // Auto-select initial shift when passed via navigation params
  useEffect(() => {
    if (initialShift && availableShifts.length > 0) {
      const match = availableShifts.find((s) => {
        const sNorm = s.code.replace(/^shift\s*/i, '').trim().toUpperCase();
        const initNorm = initialShift.replace(/^shift\s*/i, '').trim().toUpperCase();
        return s.code.toUpperCase() === initialShift.toUpperCase() || (initNorm !== '' && sNorm === initNorm);
      });
      if (match) {
        handleSelectShift(match);
      }
    }
  }, [initialShift, availableShifts]);

  // Sync initialMachine and initialDate if passed via navigation params
  useEffect(() => {
    if (initialMachine && initialMachine !== selectedMachineId) {
      handleSelectMachine(initialMachine);
    }
  }, [initialMachine, selectedMachineId, handleSelectMachine]);

  useEffect(() => {
    if (initialDate && initialDate !== logDate) {
      setLogDate(initialDate);
    }
  }, [initialDate, logDate]);

  // Derived Meters and Running Hours
  const startNum = parseFloat(startMeter) || 0;
  const endNum = parseFloat(endMeter) || 0;
  const runningHours = useMemo(() => {
    if (isStandby) return 0;
    if (endMeter === '' || isNaN(endNum) || endNum < startNum) return 0;
    return Math.max(0, Math.round((endNum - startNum) * 10) / 10);
  }, [isStandby, startNum, endNum, endMeter]);

  const isMeterRegressed = !isStandby && endMeter !== '' && !isNaN(endNum) && endNum < startNum;
  const isOver24Hours = !isStandby && runningHours > 24;

  // Breakdown duration calculation
  const breakdownStats = useMemo(() => {
    if (isStandby || !isBreakdown || !breakdownStartTime || !breakdownEndTime) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isStandby, isBreakdown, breakdownStartTime, breakdownEndTime]);

  // Active shift resolution for duration calculation
  const activeShift = useMemo(() => {
    return availableShifts.find((s) => {
      const sNorm = s.code.replace(/^shift\s+/i, '').trim().toUpperCase();
      const selNorm = (selectedShiftCode || '').replace(/^shift\s+/i, '').trim().toUpperCase();
      return s.code.toUpperCase() === (selectedShiftCode || '').toUpperCase() || (selNorm !== '' && sNorm === selNorm);
    });
  }, [availableShifts, selectedShiftCode]);

  // Live calculation of duration, cumulative daily overtime, and mechanical plausibility
  const shiftEstimate = useMemo(() => {
    if (isStandby) {
      return {
        durationMinutes: 0,
        durationHours: 0,
        regularMinutes: 0,
        regularHours: 0,
        overtimeMinutes: 0,
        overtimeHours: 0,
        isOvernight: false,
        isMechanicalPlausible: true,
        mechanicalWarning: null,
      };
    }

    const existingTodayMinutes = (currentContext?.today_logs || []).reduce((acc: number, l: any) => {
      return acc + (Number(l.running_hours) || 0) * 60;
    }, 0);

    const bkdMin = !isStandby && isBreakdown && breakdownStats ? breakdownStats.totalMinutes : 0;

    return estimateShiftHoursAndOvertime({
      startTime,
      endTime,
      existingShiftsTodayMinutes: existingTodayMinutes,
      standardDailyMinutes: 480,
      breakdownMinutes: bkdMin,
      standbyMinutes,
      startMeter: startNum,
      endMeter: endNum,
    });
  }, [isStandby, startTime, endTime, currentContext?.today_logs, isBreakdown, breakdownStats, standbyMinutes, startNum, endNum]);

  const shiftDurationHours = useMemo(() => {
    if (isStandby) return 0;
    if (isVariableShift) return shiftEstimate.durationHours;
    return calculateEffectiveShiftDurationHours({
      startTime,
      endTime,
      scheduledMinutes: activeShift?.scheduled_minutes,
      normalMinutes: activeShift?.normal_minutes,
      overtimeHours,
    });
  }, [isStandby, isVariableShift, shiftEstimate.durationHours, startTime, endTime, activeShift, overtimeHours]);

  const shiftTiming = useMemo(() => {
    return computeShiftTiming({
      logDate,
      startTime,
      endTime,
    });
  }, [logDate, startTime, endTime]);

  const isFutureShift = Boolean(
    !isStandby &&
    shiftTiming?.endDateTime &&
    shiftTiming.endDateTime.getTime() > Date.now() + 60 * 1000
  );

  // Unassigned shift warning check
  const isCurrentShiftUnassigned = Boolean(
    activeShift &&
      assignedShiftCodes &&
      assignedShiftCodes.length > 0 &&
      !assignedShiftCodes.some(
        (c) =>
          c.replace(/^shift\s*/i, '').trim().toUpperCase() ===
          activeShift.code.replace(/^shift\s*/i, '').trim().toUpperCase()
      )
  );

  // Manual Draft Save
  const handleSaveDraft = async () => {
    try {
      await AsyncStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          logDate,
          endMeter,
          selectedShiftCode,
          startTime,
          endTime,
          overtimeHours,
          isBreakdown,
          breakdownStartTime,
          breakdownEndTime,
          breakdownReason,
          savedAt: new Date().toISOString(),
        })
      );
      haptics.confirm();
      postNotification({
        category: 'log_entry',
        title: 'Draft Saved',
        body: 'Draft saved locally on this device.',
        severity: 'success',
      });
      toast('success', 'Draft Saved', 'Draft saved locally on this device.');
    } catch {
      haptics.reject();
      postNotification({
        category: 'log_entry',
        title: 'Save Failed',
        body: 'Could not save draft.',
        severity: 'error',
      });
      toast('error', 'Save Failed', 'Could not save draft.');
    }
  };

  // Submit Handler
  const handleSubmit = async () => {
    if (submittingRef.current || isSubmitting) return;

    if (!currentContext?.operator?.id && !user?.id) {
      haptics.reject();
      const err = { title: 'Operator Profile Missing', message: 'Operator profile not found.' };
      postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
      toast('error', err.title, err.message);
      return;
    }

    const effectiveMachine = activeMachine || currentContext?.machine;

    if (!effectiveMachine?.id) {
      haptics.reject();
      const err = { title: 'Select a Machine', message: 'Select a machine before submitting.' };
      postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
      toast('error', err.title, err.message);
      return;
    }

    if (!isVariableShift && (!selectedShiftCode || !selectedShiftCode.trim())) {
      haptics.reject();
      const err = { title: 'Select a Shift', message: 'Select a shift slot before submitting.' };
      postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
      toast('error', err.title, err.message);
      return;
    }

    if (
      !isVariableShift &&
      entryConstraints.isShiftLocked &&
      entryConstraints.allowedShiftCodes.length > 0 &&
      !entryConstraints.allowedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode))
    ) {
      haptics.reject();
      const err = {
        title: 'Shift Locked',
        message: `You can only log your assigned shift (Shift ${entryConstraints.allowedShiftCodes.join(', ')}).`,
      };
      postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
      toast('error', err.title, err.message);
      return;
    }

    if (
      entryConstraints.isMachineLocked &&
      allowedMachineIds.length > 0 &&
      !allowedMachineIds.includes(effectiveMachine.id)
    ) {
      haptics.reject();
      const err = {
        title: 'Machine Locked',
        message: 'You can only log shifts on your assigned machine.',
      };
      postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
      toast('error', err.title, err.message);
      return;
    }

    // Shift Conflict Prevention: Check against today's logged shifts on this machine (fixed shifts only)
    if (!isVariableShift && !isStandby) {
      const todayLogged = currentContext?.today_logged_shift_codes || [];
      if (todayLogged.some((c) => isShiftCodeEqual(c, selectedShiftCode))) {
        haptics.reject();
        const err = {
          title: 'Shift Conflict',
          message: `Shift ${selectedShiftCode} is already logged on ${effectiveMachine.machine_id || 'this machine'} for ${formatDate(logDate)}.`,
        };
        postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
        toast('error', err.title, err.message);
        return;
      }
    }

    if (isStandby) {
      if (startNum !== endNum) {
        haptics.reject();
        const err = {
          title: 'Invalid Standby Meter',
          message: 'Start and end meters must match on standby.',
        };
        postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
        toast('error', err.title, err.message);
        return;
      }
      if (!standbyReason) {
        haptics.reject();
        const err = { title: 'Standby Reason Required', message: 'Select why the machine was idle.' };
        postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
        toast('error', err.title, err.message);
        return;
      }
    } else {
      if (!endMeter.trim() || isNaN(endNum) || endNum < startNum) {
        haptics.reject();
        const err = {
          title: 'Meter Reading Error',
          message: `End meter cannot be lower than start meter (${startNum.toFixed(1)}).`,
        };
        postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
        toast('error', err.title, err.message);
        return;
      }

      if (runningHours > 24) {
        haptics.reject();
        const err = { title: 'Too Many Hours', message: 'A single shift cannot exceed 24 hours.' };
        postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
        toast('error', err.title, err.message);
        return;
      }

      if (isBreakdown) {
        if (!breakdownStartTime || !breakdownEndTime) {
          haptics.reject();
          const err = { title: 'Breakdown Time Required', message: 'Enter both breakdown start and end times.' };
          postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
          toast('error', err.title, err.message);
          return;
        }
        const maxAllowed = shiftDurationHours > 0 ? shiftDurationHours : 24;
        if (breakdownStats && breakdownStats.durationDecimalHours > maxAllowed) {
          haptics.reject();
          const err = {
            title: 'Breakdown Too Long',
            message: `Breakdown (${breakdownStats.durationDecimalHours}h) exceeds shift (${maxAllowed}h).`,
          };
          postNotification({ category: 'log_entry', title: err.title, body: err.message, severity: 'error' });
          toast('error', err.title, err.message);
          return;
        }
      }
    }

    const effectiveOperatorId = entryContext?.operator?.id || user?.id;
    let prevHistory: any = null;
    let prevContext: any = null;
    let shiftTiming: any = null;
    let logPayload: any = null;

    try {
      submittingRef.current = true;
      setIsSubmitting(true);

      if (effectiveOperatorId) {
        prevHistory = queryClient.getQueryData(['operator', 'history-logs', effectiveOperatorId]);
        prevContext = queryClient.getQueryData(['operator', 'entry-context', effectiveOperatorId]);
      }

      shiftTiming = computeShiftTiming({
        logDate,
        startTime,
        endTime,
      });

      // Future Shift End Validation (Shift is in progress)
      // 1-minute grace margin accommodates minor client-server clock drift
      const nowWithGrace = Date.now() + 60 * 1000;
      if (!isStandby && shiftTiming?.endDateTime && shiftTiming.endDateTime.getTime() > nowWithGrace) {
        const formattedEndTime = formatTo12Hour(endTime) || endTime;
        const errTitle = 'Shift In Progress';
        const errMessage = `Shift ends at ${formattedEndTime}. Submit after it finishes.`;
        haptics.reject();
        postNotification({
          category: 'log_entry',
          title: errTitle,
          body: errMessage,
          severity: 'error',
        });
        toast('error', errTitle, errMessage);
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (!isStandby && shiftTiming && !shiftTiming.isValid) {
        const parsedTiming = parseOperationalErrorMessage(
          new Error(shiftTiming.errorMessage || 'End time must be after start time.'),
          {
            logDate,
            startTime,
            endTime,
            machineCode: effectiveMachine.machine_id,
          }
        );
        haptics.reject();
        postNotification({
          category: 'log_entry',
          title: parsedTiming.title,
          body: parsedTiming.message,
          severity: 'error',
        });
        toast('error', parsedTiming.title, parsedTiming.message);
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      const effectiveClient = activeClient || currentContext?.client;
      const effectiveLocation = (effectiveClient as any)?.site || (effectiveClient as any)?.city || (effectiveClient as any)?.address || null;
      const effectiveDate = shiftTiming?.resolvedStartDate || logDate;
      const effectiveShift = isVariableShift
        ? ''
        : (selectedShiftCode || 'S1').replace(/^shift\s*/i, '').trim().toUpperCase();
      const idempotencyKey = isStandby
        ? `ihl_op_${effectiveMachine.id}_${effectiveOperatorId}_${effectiveDate}_standby`
        : isVariableShift
        ? `ihl_op_${effectiveMachine.id}_${effectiveOperatorId}_${effectiveDate}_var_${(startTime || '').replace(/\s+/g, '')}_${(endTime || '').replace(/\s+/g, '')}`
        : `ihl_op_${effectiveMachine.id}_${effectiveOperatorId}_${effectiveDate}_${effectiveShift}_${(startTime || '').replace(/\s+/g, '')}`;

      // Pre-queue duplicate validation against local offline queue and cached server records
      if (!isVariableShift && !isStandby) {
        const cachedOperatorLogs = queryClient.getQueryData<any[]>(['operator', 'history-logs', effectiveOperatorId]) || [];
        const dupCheck = offlineQueueManager.checkDuplicateShiftLog({
          machineId: effectiveMachine.id,
          operatorId: effectiveOperatorId,
          logDate: effectiveDate,
          shiftCode: effectiveShift,
          isVariableShift,
          existingLogs: cachedOperatorLogs,
        });

        if (dupCheck.isDuplicate) {
          haptics.reject();
          const dupTitle = 'Shift Already Logged';
          const dupMessage = dupCheck.reason || `A log for Shift ${effectiveShift} on ${effectiveDate} has already been recorded or queued.`;
          postNotification({
            category: 'log_entry',
            title: dupTitle,
            body: dupMessage,
            severity: 'warning',
          });
          toast('warning', dupTitle, dupMessage);
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }
      }

      // Resolve exact machine + shift-matched assignment ID (never cross-link across machines or fixed shifts)
      const selectedNorm = (selectedShiftCode || '').replace(/^shift\s*/i, '').trim().toUpperCase();
      const matchedAss = isVariableShift
        ? currentContext?.assigned_shifts?.find((s: any) => s.machine_id === effectiveMachine.id)
        : currentContext?.assigned_shifts?.find(
            (s: any) =>
              s.machine_id === effectiveMachine.id &&
              (s.shift_code || '').replace(/^shift\s*/i, '').trim().toUpperCase() === selectedNorm
          );
      const effectiveAssignmentId = matchedAss?.assignment_id || null;

      const trimmedBreakdownRemark = breakdownReason.trim();
      const finalRemarks = !isStandby && isBreakdown && trimmedBreakdownRemark ? trimmedBreakdownRemark : null;

      const rpcParams = {
        p_assignment_id: effectiveAssignmentId,
        p_machine_id: effectiveMachine.id,
        p_operator_id: effectiveOperatorId,
        p_client_id: effectiveClient?.id || null,
        p_shift_code: isVariableShift ? null : (selectedShiftCode || null),
        p_log_date: shiftTiming.resolvedStartDate || logDate,
        p_end_date: isStandby ? (shiftTiming.resolvedStartDate || logDate) : (shiftTiming.resolvedEndDate || logDate),
        p_start_datetime: isStandby ? null : (shiftTiming.startDateTime?.toISOString() || null),
        p_end_datetime: isStandby ? null : (shiftTiming.endDateTime?.toISOString() || null),
        p_start_meter: startNum,
        p_end_meter: isStandby ? startNum : endNum,
        p_start_time: isStandby ? null : startTime.trim(),
        p_end_time: isStandby ? null : endTime.trim(),
        p_overtime_hours: isStandby ? 0 : (isVariableShift ? shiftEstimate.overtimeHours : (parseFloat(overtimeHours) || shiftTiming.overtimeHours || 0)),
        p_normal_working_hours: isStandby ? 0 : (shiftTiming.normalWorkingHours || 8),
        p_is_breakdown: isStandby ? false : isBreakdown,
        p_breakdown_start_time: !isStandby && isBreakdown ? breakdownStartTime : null,
        p_breakdown_end_time: !isStandby && isBreakdown ? breakdownEndTime : null,
        p_breakdown_duration: !isStandby && isBreakdown && breakdownStats?.isValid ? breakdownStats.fullBreakdownString : null,
        p_breakdown_hours: !isStandby && isBreakdown && breakdownStats ? breakdownStats.durationDecimalHours : 0,
        p_shift: isVariableShift ? null : (selectedShiftCode ? `Shift ${selectedShiftCode}` : null),
        p_machine_condition: isStandby ? 'good' : (isBreakdown ? 'breakdown' : 'good'),
        p_location: effectiveLocation,
        p_remarks: finalRemarks,
        p_idempotency_key: idempotencyKey,
        p_entered_by: user?.id || effectiveOperatorId,
        p_is_standby: isStandby,
        p_standby_reason: isStandby ? standbyReason : null,
        p_standby_minutes: isStandby ? 0 : standbyMinutes,
        p_replaces_log_id: null,
      };

      logPayload = {
        assignment_id: effectiveAssignmentId,
        machine_id: effectiveMachine.id,
        shift_code: isVariableShift ? null : selectedShiftCode,
        client_id: effectiveClient?.id || null,
        location: effectiveLocation,
        start_meter: startNum,
        end_meter: isStandby ? startNum : endNum,
        start_time: isStandby ? null : startTime.trim(),
        end_time: isStandby ? null : endTime.trim(),
        overtime_hours: isStandby ? 0 : (isVariableShift ? shiftEstimate.overtimeHours : (parseFloat(overtimeHours) || shiftTiming.overtimeHours || 0)),
        normal_working_hours: isStandby ? 0 : (shiftTiming.normalWorkingHours || 8),
        is_breakdown: isStandby ? false : isBreakdown,
        breakdown_start_time: !isStandby && isBreakdown ? breakdownStartTime : null,
        breakdown_end_time: !isStandby && isBreakdown ? breakdownEndTime : null,
        breakdown_duration: !isStandby && isBreakdown && breakdownStats?.isValid ? breakdownStats.fullBreakdownString : null,
        breakdown_hours: !isStandby && isBreakdown && breakdownStats ? breakdownStats.durationDecimalHours : 0,
        shift: isVariableShift ? null : (selectedShiftCode ? `Shift ${selectedShiftCode}` : null),
        machine_condition: isStandby ? 'good' : (isBreakdown ? 'breakdown' : 'good'),
        remarks: finalRemarks,
        operator_id: effectiveOperatorId,
        entered_by: user?.id || effectiveOperatorId,
        entry_source: 'operator',
        log_date: shiftTiming.resolvedStartDate || logDate,
        end_date: isStandby ? (shiftTiming.resolvedStartDate || logDate) : (shiftTiming.resolvedEndDate || logDate),
        start_datetime: isStandby ? null : shiftTiming.startDateTime?.toISOString(),
        end_datetime: isStandby ? null : shiftTiming.endDateTime?.toISOString(),
        idempotency_key: idempotencyKey,
        is_standby: isStandby,
        standby_reason: isStandby ? standbyReason : null,
        standby_minutes: isStandby ? 0 : standbyMinutes,
        replaces_log_id: null,
      };

      // Canonical shared Zod validation guard (@reachinternational/validation)
      const valResult = CreateHourLogSchema.safeParse(logPayload);
      if (!valResult.success) {
        haptics.reject();
        const firstError = valResult.error.issues[0]?.message || 'Invalid shift log payload.';
        const parsedValidation = parseOperationalErrorMessage(new Error(firstError), {
          logDate: shiftTiming.resolvedStartDate || logDate,
          startTime,
          endTime,
          shiftCode: effectiveShift,
          machineCode: effectiveMachine.machine_id,
          startMeter: startNum,
          endMeter: endNum,
          assignedShifts: assignedShiftCodes,
        });
        postNotification({ category: 'log_entry', title: parsedValidation.title, body: parsedValidation.message, severity: 'error' });
        toast('error', parsedValidation.title, parsedValidation.message);
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      const optimisticHistoryRow = {
        id: idempotencyKey,
        client_mutation_id: idempotencyKey,
        machine_id: effectiveMachine.id,
        log_date: shiftTiming.resolvedStartDate || logDate,
        start_meter: startNum,
        end_meter: endNum,
        running_hours: runningHours,
        overtime_hours: shiftTiming.overtimeHours,
        shift_code: selectedShiftCode,
        is_breakdown: isBreakdown,
        sync_status: isOffline ? 'queued' : 'pending',
        syncState: isOffline ? 'queued' : 'pending',
        machine: effectiveMachine,
      };

      if (effectiveOperatorId) {
        queryClient.setQueriesData<any[]>({ queryKey: ['operator', 'history-logs', effectiveOperatorId] }, (old: any) => {
          return [optimisticHistoryRow, ...(old || [])];
        });
        queryClient.setQueriesData<any>({ queryKey: ['operator', 'entry-context', effectiveOperatorId] }, (old: any) => {
          if (!old) return old;
          return {
            ...old,
            start_meter: endNum,
            machine: old.machine ? { ...old.machine, hour_meter: endNum } : old.machine,
          };
        });
      }

      if (isOffline) {
        await offlineQueueManager.enqueue('SUBMIT_HOUR_LOG', logPayload);
        notifyLogEntryCreated(effectiveMachine.machine_id || 'Machine', runningHours, shiftTiming.overtimeHours);
        if (isBreakdown) {
          notifyMachineStatusChanged(effectiveMachine.machine_id || 'Machine', 'breakdown');
        }
        await AsyncStorage.removeItem(DRAFT_STORAGE_KEY);
        haptics.confirm();
        postNotification({
          category: 'log_entry',
          title: 'Shift Log Queued',
          body: 'Shift log saved locally! Will sync automatically when back online.',
          severity: 'info',
        });
        toast('info', 'Shift Log Queued', 'Shift log saved locally! Will sync automatically when back online.');
        setStartMeter(String(endNum));
        setEndMeter(String(endNum));
        if (onSuccess) onSuccess();
        return;
      }

      // 1. Try atomic PostgreSQL RPC execution first (syncs machines.hour_meter, current_operator_id, health_status, and audit_logs in 1 transaction)
      let rpcSucceeded = false;
      try {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('submit_operator_hour_log_atomic', rpcParams);
        if (!rpcErr && rpcRes && (rpcRes as any).success) {
          rpcSucceeded = true;
          if ((rpcRes as any).already_logged) {
            toast('info', 'Shift Already Recorded', 'This shift log was already recorded with identical meter readings.');
          }
        } else if (rpcErr) {
          const rpcMsg = (rpcErr.message || '').toLowerCase();
          const isMissingRpc =
            rpcErr.code === '42883' ||
            rpcErr.code === 'PGRST202' ||
            rpcErr.code === 'PGRST203' ||
            rpcMsg.includes('could not find the function') ||
            rpcMsg.includes('schema cache');
          if (!isMissingRpc) {
            throw rpcErr;
          }
        }
      } catch (rpcCatchErr: any) {
        const catchMsg = (rpcCatchErr?.message || '').toLowerCase();
        const isMissingRpc =
          rpcCatchErr?.code === '42883' ||
          rpcCatchErr?.code === 'PGRST202' ||
          rpcCatchErr?.code === 'PGRST203' ||
          catchMsg.includes('could not find the function') ||
          catchMsg.includes('schema cache');
        if (!isMissingRpc) {
          throw rpcCatchErr;
        }
      }

      // 2. Resilient direct table insert fallback if RPC is unavailable
      if (!rpcSucceeded) {
        const { error: insertErr } = await supabase.from('machine_hour_logs').insert(logPayload);
        if (insertErr) throw insertErr;

        // Update machine hour_meter (NON-REGRESSING GREATEST) and health_status
        await supabase
          .from('machines')
          .update({
            hour_meter: Math.max(Number((effectiveMachine as any)?.hour_meter) || 0, endNum),
            current_operator_id: effectiveOperatorId,
            health_status: isBreakdown ? 'breakdown' : 'active',
            updated_at: new Date().toISOString(),
          })
          .eq('id', effectiveMachine.id);
      }

      // Optimistic update for operator dashboard
      queryClient.setQueriesData({ queryKey: ['dashboard'] }, (old: any) => {
        if (!old || !old.today) return old;
        const newSubmittedCount = (old.today.submittedCount || 0) + 1;
        const totalAssigned = old.today.totalAssignedCount || (old.assigned_shifts?.length || 1);
        const updatedShifts = (old.assigned_shifts || []).map((s: any) => {
          if (s.code === selectedShiftCode || (!selectedShiftCode && !s.is_logged_today)) {
            return {
              ...s,
              is_logged_today: true,
              running_hours_today: runningHours,
              end_meter_today: endNum,
            };
          }
          return s;
        });

        return {
          ...old,
          today: {
            ...old.today,
            submittedCount: newSubmittedCount,
            totalRunningHoursToday: Number(((old.today.totalRunningHoursToday || 0) + runningHours).toFixed(1)),
            entryStatus: newSubmittedCount >= totalAssigned ? 'submitted' : 'partial',
            lastHmr: endNum,
          },
          assigned_shifts: updatedShifts,
        };
      });

      // Invalidate relevant queries
      queryClient.invalidateQueries({
        queryKey: ['operator', 'entry-context', effectiveOperatorId],
      });
      queryClient.invalidateQueries({
        queryKey: ['operator', 'history-logs', effectiveOperatorId],
      });
      queryClient.invalidateQueries({
        queryKey: ['operations', 'logs'],
      });
      queryClient.invalidateQueries({
        queryKey: ['operations', 'today-shift-monitor'],
      });
      queryClient.invalidateQueries({
        queryKey: ['machines'],
      });
      queryClient.invalidateQueries({
        queryKey: ['dashboard'],
      });

      await AsyncStorage.removeItem(DRAFT_STORAGE_KEY);
      haptics.confirm();

      const successTitle = 'Daily Log Submitted';
      const successBody = `Log recorded successfully! (${runningHours} operating hours)`;

      postNotification({
        category: 'log_entry',
        title: successTitle,
        body: successBody,
        severity: 'success',
      });
      toast('success', successTitle, successBody);

      // Advance start meter
      setStartMeter(String(endNum));
      setEndMeter(String(endNum));
      setIsBreakdown(false);
      setBreakdownReason('');

      if (onSuccess) {
        onSuccess();
      }
    } catch (err: any) {
      const errMsg = (err?.message || '').toLowerCase();
      const isNetworkDrop =
        errMsg.includes('failed to fetch') ||
        errMsg.includes('network request failed') ||
        errMsg.includes('network error') ||
        errMsg.includes('request dropped') ||
        errMsg.includes('timeout') ||
        errMsg.includes('aborted') ||
        errMsg.includes('connection');

      if (isNetworkDrop && logPayload) {
        try {
          await offlineQueueManager.enqueue('SUBMIT_HOUR_LOG', logPayload);
          notifyLogEntryCreated(effectiveMachine?.machine_id || 'Machine', runningHours, shiftTiming?.overtimeHours || 0);
          if (isBreakdown) {
            notifyMachineStatusChanged(effectiveMachine?.machine_id || 'Machine', 'breakdown');
          }
          await AsyncStorage.removeItem(DRAFT_STORAGE_KEY);
          haptics.confirm();
          postNotification({
            category: 'log_entry',
            title: 'Saved Offline',
            body: 'Network lost. Shift log saved locally and will sync when back online.',
            severity: 'info',
          });
          toast('info', 'Saved Offline', 'Network lost: Shift log saved locally! Will sync automatically when back online.');
          setStartMeter(String(endNum));
          setEndMeter(String(endNum));
          setIsBreakdown(false);
          setBreakdownReason('');
          if (onSuccess) onSuccess();
          return;
        } catch (enqueueErr) {
          console.warn('[OperatorEntry] Failed to fallback enqueue:', enqueueErr);
        }
      }

      console.error('[SubmitLog] Error:', err);
      if (effectiveOperatorId && prevHistory) {
        queryClient.setQueryData(['operator', 'history-logs', effectiveOperatorId], prevHistory);
      }
      if (effectiveOperatorId && prevContext) {
        queryClient.setQueryData(['operator', 'entry-context', effectiveOperatorId], prevContext);
      }

      const parsedErr = parseOperationalErrorMessage(err, {
        logDate: shiftTiming?.resolvedStartDate || logDate,
        startTime,
        endTime,
        shiftCode: isVariableShift
          ? undefined
          : (selectedShiftCode || 'S1').replace(/^shift\s*/i, '').trim().toUpperCase(),
        machineCode: effectiveMachine?.machine_id,
        startMeter: startNum,
        endMeter: endNum,
        assignedShifts: assignedShiftCodes,
      });

      haptics.reject();
      postNotification({
        category: 'log_entry',
        title: parsedErr.title,
        body: parsedErr.message,
        severity: 'error',
      });
      toast('error', parsedErr.title, parsedErr.message);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Generate selectable dates for past 7 days
  const selectableDates = useMemo(() => {
    const today = getISTDateString();
    const dates = [];
    for (let i = 0; i <= 7; i++) {
      const d = addDaysToDateStr(today, -i);
      let label = formatDate(d);
      let badge = '';
      if (i === 0) badge = 'Today';
      else if (i === 1) badge = 'Yesterday';
      else badge = `${i} days ago`;
      dates.push({ date: d, label, badge, isToday: i === 0 });
    }
    return dates;
  }, []);

  // Popover date select options for SearchableSelect
  const dateSelectOptions = useMemo<SelectOption[]>(() => {
    return selectableDates.map((item) => ({
      value: item.date,
      label: item.label,
      badge: item.badge || undefined,
      badgeVariant: item.isToday ? 'success' : 'neutral',
      icon: <Calendar size={14} color="#0284c7" />,
    }));
  }, [selectableDates]);

  if ((isError && !entryContext) || (isError && !currentContext)) {
    return (
      <View
        style={[
          styles.outerCard,
          {
            backgroundColor: theme.colors.canvasElevated,
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        <ErrorState
          error={error}
          onRetry={onRetry || onSuccess}
          title="Failed to Load Shift Context"
          message="Could not retrieve your operator assignments or machine settings. Check your network and try again."
          retryLabel="Retry Loading"
        />
      </View>
    );
  }

  // Progressive skeleton gate: show "No Equipment" state only once we know for certain
  // there is no assignment and no site fleet available. While loading, fall through to the
  // full form so the static shell is instantly visible with inline skeleton placeholders.
  const hasAvailableMachines = Boolean(
    machineSelectOptions.length > 0 ||
    (isSupervisorOrAdmin && currentContext?.machine && currentContext.machine.id)
  );
  if (!isLoading && !hasAvailableMachines) {
    return (
      <View
        style={[
          styles.outerCard,
          {
            backgroundColor: theme.colors.canvasElevated,
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        <View style={styles.titleBlock}>
          <Text variant="heading" style={[styles.mainHeading, { color: theme.colors.ink }]}>
            Daily Machine Log Entry
          </Text>
          <Text variant="caption" style={[styles.mainSubtitle, { color: theme.colors.mute }]}>
            Fill in your shift meters and operational status
          </Text>
        </View>

        <View style={[styles.titleDivider, { backgroundColor: theme.colors.hairline }]} />

        <EmptyState
          variant="empty"
          title="No Equipment Assigned"
          description="You do not have any machine assigned, and no machinery is rented at your worksite for this date. Please contact your site supervisor."
          actionLabel="Refresh Assignment"
          onAction={onSuccess || onRetry}
          icon={<Truck size={28} color={theme.colors.mute} />}
        />
      </View>
    );
  }

  const { machine, client, last_log } = currentContext || {};

  return (
    <View
      style={[
        styles.outerCard,
        {
          backgroundColor: theme.colors.canvasElevated,
          borderColor: theme.colors.hairline,
        },
      ]}
    >
      {/* Title Block (Screenshot 1) */}
      <View style={styles.titleBlock}>
        <Text variant="heading" style={[styles.mainHeading, { color: theme.colors.ink }]}>
          Daily Machine Log Entry
        </Text>
        <Text variant="caption" style={[styles.mainSubtitle, { color: theme.colors.mute }]}>
          Fill in your shift meters and operational status
        </Text>
      </View>

      <View style={[styles.titleDivider, { backgroundColor: theme.colors.hairline }]} />

      {/* 1. SELECT MACHINE SECTION */}
      <View
        style={[
          styles.sectionBox,
          {
            backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.01)',
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text variant="mono" style={[styles.sectionLabel, { color: theme.colors.mute, marginBottom: 0 }]}>
              {entryConstraints.isMachineLocked ? 'ASSIGNED MACHINE' : 'SELECT MACHINE'}
            </Text>
            {entryConstraints.isMachineLocked ? (
              <Badge
                variant="neutral"
                size="sm"
                shape="pill"
                icon={<Lock size={10} color={theme.colors.mute} />}
                label="Fixed M/C"
              />
            ) : entryConstraints.machineType === 'variable' ? (
              <Badge variant="info" size="sm" shape="pill" label="Client Fleet" />
            ) : null}
          </View>
          {Boolean(activeClient?.company_name || (activeMachine as any)?.client_name || currentContext?.client?.company_name) && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 10,
                paddingVertical: 3,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: theme.colors.hairline,
                backgroundColor: theme.colors.canvasElevated,
                maxWidth: '58%',
              }}
            >
              <Building2 size={12} color={isDark ? '#4ade80' : '#16a34a'} />
              <Text
                variant="caption"
                weight="semibold"
                numberOfLines={1}
                style={{ color: theme.colors.ink, flexShrink: 1 }}
              >
                {activeClient?.company_name || (activeMachine as any)?.client_name || currentContext?.client?.company_name}
              </Text>
            </View>
          )}
        </View>

        {/* Machine Dropdown Selection Scoped by Client Operating Model */}
        <SearchableSelect
          required
          disabled={entryConstraints.isMachineLocked}
          options={machineSelectOptions}
          value={selectedMachineId || activeMachine?.id || ''}
          onChange={(val) => {
            if (!entryConstraints.isMachineLocked) {
              handleSelectMachine(val);
            }
          }}
          onDropdownOpen={() => setHasOpenedMachineSelect(true)}
          placeholder={isLoadingMachines ? 'Loading machinery...' : 'Select machine...'}
          leftIcon={<Truck size={16} color={isDark ? '#38bdf8' : '#0284c7'} />}
          presentation="dropdown"
          searchable={true}
          compactText={true}
          searchPlaceholder="Search machine ID, model, serial..."
        />
        {entryConstraints.isMachineLocked && entryConstraints.ruleDescription ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
            <Lock size={11} color={theme.colors.mute} />
            <Text variant="caption" style={{ color: theme.colors.mute, flex: 1 }}>
              {entryConstraints.ruleDescription}
            </Text>
          </View>
        ) : null}
      </View>

      {/* 2. HMR SECTION (Screenshot 1) */}
      <View
        style={[
          styles.sectionBox,
          {
            backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.01)',
            borderColor: theme.colors.hairline,
            marginTop: 12,
          },
        ]}
      >
        <View style={styles.sectionHeaderRow}>
          <Text variant="mono" style={[styles.sectionLabel, { color: theme.colors.mute }]}>
            HMR
          </Text>

          {/* Running Hours Dynamic Pill */}
          {isMeterRegressed ? (
            <Badge variant="error" size="sm" shape="pill" label="Invalid Meter" />
          ) : isOver24Hours ? (
            <Badge variant="warning" size="sm" shape="pill" label=">24 hrs" />
          ) : runningHours > 0 ? (
            <Badge variant="success" size="sm" shape="pill" label={`${runningHours.toFixed(1)} hrs`} />
          ) : (
            <Badge variant="outline" size="sm" shape="pill" label="0.0 hrs" />
          )}
        </View>

        <View style={styles.meterRow}>
          {/* Start Meter Field */}
          <View style={[styles.meterField, styles.meterColumn]}>
          <View style={styles.meterLabelRow}>
            <Text variant="label" style={[styles.inputLabel, { color: theme.colors.ink }]}>
              Start <Text style={{ color: '#ef4444' }}>*</Text>
            </Text>
          </View>

          {/* Progressive: skeleton while HMR value is fetching, real input once ready */}
          {isLoading ? (
            <Skeleton width="100%" height={48} borderRadius={12} animate style={{ marginTop: 2 }} />
          ) : (
            <Input
              name="start_meter_val"
              id="start_meter_val"
              keyboardType="decimal-pad"
              inputMode="decimal"
              autoComplete={Platform.OS === 'web' ? ('one-time-code' as any) : 'off'}
              textContentType="none"
              importantForAutofill="no"
              autoCorrect={false}
              spellCheck={false}
              aria-autocomplete="none"
              value={startMeter}
              onChangeText={handleStartMeterChange}
              editable={true}
              style={[
                styles.meterInput,
                monoTypeStyle,
                {
                  backgroundColor: theme.colors.canvasElevated,
                  borderColor: theme.colors.hairline,
                  color: theme.colors.ink,
                },
              ]}
            />
          )}
        </View>

          {/* End Meter Field */}
          <View style={[styles.meterField, styles.meterColumn]}>
          <View style={styles.meterLabelRow}>
            <Text variant="label" style={[styles.inputLabel, { color: theme.colors.ink }]}>
              End <Text style={{ color: '#ef4444' }}>*</Text>
            </Text>
            <Text variant="mono" style={{ color: theme.colors.mute }}>
              Min: {startNum.toFixed(1)}
            </Text>
          </View>

          <Input
            name="end_meter_val"
            id="end_meter_val"
            keyboardType="decimal-pad"
            inputMode="decimal"
            autoComplete={Platform.OS === 'web' ? ('one-time-code' as any) : 'off'}
            textContentType="none"
            importantForAutofill="no"
            autoCorrect={false}
            spellCheck={false}
            aria-autocomplete="none"
            value={isStandby ? startMeter : endMeter}
            onChangeText={isStandby ? undefined : setEndMeter}
            editable={!isStandby}
            error={isMeterRegressed}
            style={[
              styles.meterInput,
              monoTypeStyle,
              {
                backgroundColor: isStandby ? (isDark ? 'rgba(255,255,255,0.05)' : '#f8fafc') : theme.colors.canvasElevated,
                borderColor: isMeterRegressed ? '#ef4444' : theme.colors.hairline,
                color: theme.colors.ink,
              },
            ]}
          />
          {isStandby && (
            <Text variant="caption" style={[styles.helperText, { color: theme.colors.mute }]}>
              Meters locked identical for machine idle standby.
            </Text>
          )}
          {isMeterRegressed && (
            <FormError message={`End meter must be ≥ ${startNum.toFixed(1)}.`} />
          )}
          {isOver24Hours && (
            <FormError message="Running hours cannot exceed 24 hours per shift." />
          )}
          </View>
        </View>
      </View>

      {/* 3. LAST SHIFT SECTION (Screenshot 1 & 2) */}
      <View
        style={[
          styles.lastShiftCard,
          {
            backgroundColor: isDark ? '#022c22' : '#f0fdf4',
            borderColor: isDark ? '#065f46' : '#bbf7d0',
          },
        ]}
      >
        <View style={styles.lastShiftHeader}>
          <Text variant="mono" style={[styles.lastShiftLabel, { color: isDark ? '#6ee7b7' : '#047857' }]}>
            LAST SHIFT
          </Text>
          {last_log?.entry_source && last_log.entry_source !== 'operator' && (
            <Badge
              variant="info"
              size="sm"
              icon={<UserCheck size={11} color={isDark ? '#38bdf8' : '#0284c7'} />}
              label="Assisted Entry"
            />
          )}
        </View>

        {/* Progressive skeleton rows while last_log fetches, real values once resolved */}
        {isLoading ? (
          <View style={[styles.lastShiftRows, { gap: 8 }]}>
            {/* Row 1: Last Recorded Date */}
            <View style={styles.lastShiftRow}>
              <Text variant="caption" style={[styles.lastShiftRowLabel, { color: isDark ? '#a7f3d0' : '#065f46' }]}>
                Last Recorded Date
              </Text>
              <Skeleton width={100} height={14} borderRadius={4} animate />
            </View>
            {/* Row 2: Shift End Time */}
            <View style={styles.lastShiftRow}>
              <Text variant="caption" style={[styles.lastShiftRowLabel, { color: isDark ? '#a7f3d0' : '#065f46' }]}>
                Shift End Time
              </Text>
              <Skeleton width={80} height={14} borderRadius={4} animate />
            </View>
            {/* Row 3: Last Entry By */}
            <View style={styles.lastShiftRow}>
              <Text variant="caption" style={[styles.lastShiftRowLabel, { color: isDark ? '#a7f3d0' : '#065f46' }]}>
                Last Entry By
              </Text>
              <Skeleton width={90} height={14} borderRadius={4} animate />
            </View>
          </View>
        ) : last_log ? (
          <View style={styles.lastShiftRows}>
            <View style={styles.lastShiftRow}>
              <Text variant="caption" style={[styles.lastShiftRowLabel, { color: isDark ? '#a7f3d0' : '#065f46' }]}>
                Last Recorded Date
              </Text>
              <Text variant="mono" style={[styles.lastShiftRowValue, { color: isDark ? '#ecfdf5' : '#064e3b' }]}>
                {formatDate(last_log.log_date)}
              </Text>
            </View>

            <View style={styles.lastShiftRow}>
              <Text variant="caption" style={[styles.lastShiftRowLabel, { color: isDark ? '#a7f3d0' : '#065f46' }]}>
                Shift End Time
              </Text>
              <Text variant="mono" style={[styles.lastShiftRowValue, { color: isDark ? '#ecfdf5' : '#064e3b' }]}>
                {formatTo12Hour(last_log.end_time) || last_log.end_time || '—'}
              </Text>
            </View>

            <View style={styles.lastShiftRow}>
              <Text variant="caption" style={[styles.lastShiftRowLabel, { color: isDark ? '#a7f3d0' : '#065f46' }]}>
                Last Entry By
              </Text>
              <Text variant="mono" style={[styles.lastShiftRowValue, { color: isDark ? '#ecfdf5' : '#064e3b' }]}>
                {last_log.entered_by_name || last_log.operator_name || 'Rohit Singh'}
              </Text>
            </View>
          </View>
        ) : (
          <Text variant="caption" style={{ color: isDark ? '#a7f3d0' : '#065f46', marginTop: 4 }}>
            No previous shift log recorded for this machine yet. First Entry
          </Text>
        )}
      </View>

      {/* 4. SHIFT SECTION (Screenshot 2 & 3) */}
      <View
        style={[
          styles.sectionBox,
          {
            backgroundColor: isStandby
              ? isDark ? 'rgba(245, 158, 11, 0.08)' : '#fffbeb'
              : isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.01)',
            borderColor: isStandby
              ? isDark ? 'rgba(245, 158, 11, 0.4)' : '#fde68a'
              : theme.colors.hairline,
            marginTop: 12,
          },
        ]}
      >
        {/* Shift Header Row */}
        <View style={styles.shiftHeaderRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text variant="mono" style={[styles.sectionLabel, { color: theme.colors.mute }]}>
              {isStandby ? 'STANDBY MODE' : 'SHIFT'}
            </Text>
            {isVariableShift ? (
              <Badge variant="info" size="sm" shape="pill" label="Variable Shift" />
            ) : null}
          </View>

          {/* Shift Duration Pill */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {shiftDurationHours > 0 && (
              <Badge variant="neutral" size="sm" shape="pill" label={`${shiftDurationHours.toFixed(1)} hrs`} />
            )}
          </View>
        </View>

        {/* Date Selector Popover (SearchableSelect Dropdown) */}
        <View style={{ marginTop: 10 }}>
          <SearchableSelect
            label={isStandby ? 'Standby Date' : 'Select Date'}
            required
            options={dateSelectOptions}
            value={logDate}
            onChange={(val) => setLogDate(val)}
            placeholder="Select shift date..."
            leftIcon={<Calendar size={15} color="#0284c7" />}
            presentation="dropdown"
            searchable={false}
          />
        </View>

        {isStandby ? (
          /* Standby Reasons Section */
          <View style={{ marginTop: 12, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <PauseCircle size={15} color={isDark ? '#fbbf24' : '#d97706'} />
              <Text variant="label" style={[styles.inputLabel, { color: theme.colors.ink }]}>
                Select Standby Reason <Text style={{ color: '#ef4444' }}>*</Text>
              </Text>
            </View>

            <View style={{ gap: 6 }}>
              {STANDBY_REASONS.map((r) => {
                const isSelected = standbyReason === r.id;
                return (
                  <Pressable
                    key={r.id}
                    haptic="select"
                    onPress={() => {
                      haptics.select();
                      setStandbyReason(r.id);
                    }}
                    style={{
                      minHeight: 44,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: 8,
                      borderWidth: 1,
                      backgroundColor: isSelected
                        ? isDark ? 'rgba(245, 158, 11, 0.2)' : '#fef3c7'
                        : isDark ? 'rgba(255,255,255,0.03)' : '#ffffff',
                      borderColor: isSelected
                        ? isDark ? '#f59e0b' : '#d97706'
                        : theme.colors.hairline,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Text
                      variant="body"
                      weight={isSelected ? 'semibold' : 'regular'}
                      style={{
                        color: isSelected
                          ? isDark ? '#fbbf24' : '#92400e'
                          : theme.colors.ink,
                      }}
                    >
                      {r.label}
                    </Text>
                    {isSelected ? (
                      <CheckCircle2 size={16} color={isDark ? '#fbbf24' : '#d97706'} />
                    ) : (
                      <View
                        style={{
                          width: 16,
                          height: 16,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: theme.colors.hairline,
                        }}
                      />
                    )}
                  </Pressable>
                );
              })}
            </View>

            <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 4 }}>
              Machine idle log preserves operator attendance and customer contract availability. Operating meters remain unchanged (0.0 running hours). This entry will be submitted for supervisor review.
            </Text>
          </View>
        ) : isVariableShift ? (
          /* Variable Shift Timings: Clean Start & End Clock Times (No Shift Codes) */
          <View style={{ marginTop: 12, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Clock size={14} color="#0284c7" />
                <Text variant="label" style={[styles.inputLabel, { color: theme.colors.ink }]}>
                  Shift Timings
                </Text>
              </View>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                Enter real start & end times
              </Text>
            </View>

            {/* Shift Start Time */}
            <TimeInput
              label="Shift Start Time"
              value={startTime}
              onChangeText={setStartTime}
              toggleLayout="side-by-side"
              required
            />

            {/* Shift End Time */}
            <View style={{ marginTop: 4 }}>
              <TimeInput
                label="Shift End Time"
                value={endTime}
                onChangeText={setEndTime}
                toggleLayout="side-by-side"
                required
              />
            </View>

            {/* Mechanical Plausibility Warning */}
            {shiftEstimate.mechanicalWarning && (
              <View
                style={[
                  styles.unassignedWarningBanner,
                  {
                    backgroundColor: isDark ? '#451a03' : '#fffbeb',
                    borderColor: isDark ? '#92400e' : '#fde68a',
                    marginTop: 4,
                  },
                ]}
              >
                <AlertTriangle size={14} color={isDark ? '#fbbf24' : '#d97706'} />
                <Text
                  variant="caption"
                  style={{
                    color: isDark ? '#fbbf24' : '#92400e',
                    flex: 1,
                  }}
                >
                  {shiftEstimate.mechanicalWarning}
                </Text>
              </View>
            )}
          </View>
        ) : (
          /* Normal Fixed Shift Selection */
          <View style={{ marginTop: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
              {entryConstraints.isShiftLocked ? (
                <Lock size={14} color="#0284c7" />
              ) : (
                <Clock size={15} color="#0284c7" />
              )}
              <Text variant="label" style={[styles.inputLabel, { color: theme.colors.ink }]}>
                {entryConstraints.isShiftLocked ? 'Assigned Shift Slot' : 'Select Shift Slot'} <Text style={{ color: '#ef4444' }}>*</Text>
              </Text>
            </View>

            {availableShifts.length > 0 ? (
              <ShiftCardSelector
                shiftCodes={availableShifts as unknown as ShiftCardItem[]}
                selectedCode={selectedShiftCode}
                onSelect={handleSelectShift}
                todayLoggedShiftCodes={currentContext?.today_logged_shift_codes || []}
                allowedCodes={entryConstraints.allowedShiftCodes}
                isLocked={entryConstraints.isShiftLocked}
              />
            ) : (
              <View style={[styles.unassignedWarningBanner, { backgroundColor: isDark ? '#171717' : '#f8fafc', borderColor: theme.colors.hairline }]}>
                <AlertTriangle size={14} color={theme.colors.mute} />
                <Text variant="caption" style={{ color: theme.colors.mute, flex: 1 }}>
                  No fixed shifts configured for this client yet. Create shifts in Client &rarr; Shifts.
                </Text>
              </View>
            )}

            {/* Informative notice if operator has no formal assignment on selected work date */}
            {!currentContext?.assigned_machine?.id && (
              <View
                style={[
                  styles.unassignedWarningBanner,
                  {
                    backgroundColor: isDark ? '#451a03' : '#fffbeb',
                    borderColor: isDark ? '#92400e' : '#fde68a',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    marginTop: 8,
                  },
                ]}
              >
                <AlertTriangle size={14} color={isDark ? '#fbbf24' : '#d97706'} />
                <Text
                  variant="micro"
                  style={{
                    color: isDark ? '#fbbf24' : '#92400e',
                    flex: 1,
                  }}
                >
                  Unassigned Shift Entry: No formal assignment recorded for {formatDate(logDate)}. You can select an operated machine from your worksite and log your shift.
                </Text>
              </View>
            )}

            {entryConstraints.isShiftLocked && entryConstraints.allowedShiftCodes.length > 0 ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
                <Lock size={12} color={theme.colors.mute} />
                <Text variant="caption" style={{ color: theme.colors.mute, flex: 1 }}>
                  Locked to supervisor-assigned shift ({entryConstraints.allowedShiftCodes.join(', ')}).
                </Text>
              </View>
            ) : null}

            {/* Optional notice if another shift was assigned (non-locked overrides only) */}
            {!entryConstraints.isShiftLocked && isCurrentShiftUnassigned && (
              <View
                style={[
                  styles.unassignedWarningBanner,
                  {
                    backgroundColor: isDark ? '#1e293b' : '#f8fafc',
                    borderColor: isDark ? '#334155' : '#e2e8f0',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginTop: 8,
                  },
                ]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <AlertCircle size={13} color={isDark ? '#94a3b8' : '#64748b'} />
                  <Text
                    variant="micro"
                    style={{
                      color: theme.colors.mute,
                      flex: 1,
                    }}
                  >
                    Assigned: Shift {assignedShiftCodes.join(', ')} · Logging: Shift {selectedShiftCode} (Client Scope)
                  </Text>
                </View>
                {resolvedInitialShift && (
                  <Pressable
                    haptic="select"
                    onPress={() => handleSelectShift(resolvedInitialShift)}
                    style={{
                      backgroundColor: isDark ? '#334155' : '#e2e8f0',
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 6,
                    }}
                  >
                    <Text variant="caption" weight="medium" style={{ color: theme.colors.ink }}>
                      Switch to Shift {assignedShiftCodes.join(', ')}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}

            {/* In-progress shift advisory banner */}
            {isFutureShift && (
              <View
                style={[
                  styles.unassignedWarningBanner,
                  {
                    backgroundColor: isDark ? '#082f49' : '#f0f9ff',
                    borderColor: isDark ? '#0284c7' : '#bae6fd',
                    marginTop: 8,
                  },
                ]}
              >
                <Clock size={11} color={isDark ? '#38bdf8' : '#0284c7'} />
                <Text
                  variant="micro"
                  style={{
                    color: isDark ? '#38bdf8' : '#0369a1',
                    flex: 1,
                  }}
                >
                  Shift in progress · Submit logs after {formatTo12Hour(endTime) || endTime}.
                </Text>
              </View>
            )}
          </View>
        )}
      </View>

      {/* 5. MACHINE BREAKDOWN SECTION (Hidden in Standby mode) */}
      {!isStandby && (
        <View
          style={[
            styles.breakdownCard,
            {
              backgroundColor: isBreakdown
                ? isDark ? '#450a0a' : '#fff1f2'
                : theme.colors.canvas,
              borderColor: isBreakdown
                ? isDark ? '#991b1b' : '#fecdd3'
                : theme.colors.hairline,
              marginTop: 12,
            },
          ]}
        >
          <View style={styles.breakdownHeaderRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={15} color={isBreakdown ? '#e11d48' : theme.colors.mute} />
              <Text variant="subheading" style={[styles.breakdownTitle, { color: theme.colors.ink }]}>
                Machine Breakdown
              </Text>
            </View>

            <Pressable
              variant="buttonDanger"
              haptic="toggle"
              onPress={handleToggleBreakdown}
              style={[
                styles.breakdownToggleBtn,
                {
                  backgroundColor: isBreakdown ? '#e11d48' : '#0284c7',
                  borderColor: isBreakdown ? '#e11d48' : '#0284c7',
                },
              ]}
            >
              <Text
                variant="label"
                style={{
                  color: '#ffffff',
                }}
              >
                {isBreakdown ? 'Remove' : '+ Add'}
              </Text>
            </Pressable>
          </View>

          {/* Expanded Breakdown Fields with Smooth Animation */}
          {isBreakdown && (
            <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={styles.breakdownExpandedContent}>
              {/* Breakdown Start */}
              <TimeInput
                label="Breakdown Start"
                value={breakdownStartTime}
                onChangeText={setBreakdownStartTime}
                toggleLayout="side-by-side"
                required
              />

              {/* Breakdown End */}
              <View style={{ marginTop: 8 }}>
                <TimeInput
                  label="Breakdown End"
                  value={breakdownEndTime}
                  onChangeText={setBreakdownEndTime}
                  toggleLayout="side-by-side"
                  required
                />
              </View>

              {breakdownStats && (
                <View
                  style={[
                    styles.durationWindowBadge,
                    {
                      backgroundColor: isDark ? '#450a0a' : '#ffe4e6',
                      borderColor: isDark ? '#991b1b' : '#fecdd3',
                    },
                  ]}
                >
                  <Text
                    variant="mono"
                    style={{
                      color: isDark ? '#fb7185' : '#e11d48',
                    }}
                  >
                    Duration: {breakdownStats.fullBreakdownString || `${breakdownStartTime} - ${breakdownEndTime} (${breakdownStats.durationDecimalHours} hrs)`}
                  </Text>
                </View>
              )}

              {/* Optional Remarks Textarea */}
              <View style={{ marginTop: 8 }}>
                <Text variant="label" style={[styles.inputLabel, { color: theme.colors.ink, marginBottom: 4 }]}>
                  Remarks (Optional)
                </Text>
                <Textarea
                  numberOfLines={2}
                  value={breakdownReason}
                  onChangeText={setBreakdownReason}
                  placeholder="Optional remark (leave empty if none)..."
                  placeholderTextColor={theme.colors.mute}
                  style={[
                    styles.reasonInput,
                    microTypeStyle,
                    {
                      backgroundColor: theme.colors.canvasElevated,
                      borderColor: theme.colors.hairline,
                      color: theme.colors.ink,
                    },
                  ]}
                />
              </View>
            </Animated.View>
          )}
        </View>
      )}

      {/* Footer Auto-save Notice & CTAs (Screenshot 2 & 3) */}
      <Text variant="caption" style={[styles.draftNotice, { color: theme.colors.mute }]}>
        Draft is auto-saved on this device.
      </Text>

      <View style={styles.actionButtonsRow}>
        {/* Save Draft Button */}
        <Pressable
          variant="buttonSecondary"
          haptic={false}
          onPress={handleSaveDraft}
          style={[
            styles.saveDraftBtn,
            {
              backgroundColor: theme.colors.canvasElevated,
              borderColor: theme.colors.hairline,
            },
          ]}
        >
          <Text variant="label" style={[styles.saveDraftBtnText, { color: theme.colors.ink }]}>
            Save Draft
          </Text>
        </Pressable>

        {/* Submit Daily Log CTA */}
        <Pressable
          variant="fab"
          onPress={handleSubmit}
          disabled={isSubmitting || !activeMachine?.id || isMeterRegressed || isOver24Hours}
          style={[
            styles.submitBtn,
            (!activeMachine?.id || isMeterRegressed || isOver24Hours) && { opacity: 0.5 },
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <>
              <Send size={15} color="#ffffff" style={{ marginRight: 6 }} />
              <Text variant="label" style={styles.submitBtnText}>
                {isStandby ? 'Submit Standby Log' : 'Submit Daily Log'}
              </Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  outerCard: {
    marginHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
    marginBottom: 110,
  },
  loadingCard: {
    marginHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    marginBottom: 10,
  },
  mainHeading: {
  },
  mainSubtitle: {
    marginTop: 2,
  },
  titleDivider: {
    height: 1,
    marginBottom: 12,
  },
  sectionBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  sectionLabel: {
    marginBottom: 8,
  },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 10,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoContent: {
    flex: 1,
  },
  infoTitle: {
  },
  serialBadge: {
    marginTop: 4,
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    alignSelf: 'flex-start',
  },
  serialBadgeText: {
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 3,
  },
  locationText: {
    flex: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  rtChip: {
    borderRadius: 9999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  meterField: {
    marginTop: 2,
  },
  meterRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginTop: 2,
  },
  meterColumn: {
    flex: 1,
  },
  meterLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  inputLabel: {
  },
  lockToggleBtn: {
    padding: 2,
  },
  lockRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  meterInput: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  helperText: {
    marginTop: 4,
  },
  lastShiftCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginTop: 12,
  },
  lastShiftHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  lastShiftLabel: {
  },
  assistedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: '#e0f2fe',
  },
  lastShiftRows: {
    gap: 4,
  },
  lastShiftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  lastShiftRowLabel: {
  },
  lastShiftRowValue: {
  },
  shiftHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  manualToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
  },
  durationBadge: {
  },
  datePickerBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  datePickerText: {
  },
  todayBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 14,
    borderWidth: 1,
  },
  unassignedWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    marginTop: 6,
  },
  breakdownCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  breakdownHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  breakdownTitle: {
  },
  breakdownToggleBtn: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1,
  },
  breakdownExpandedContent: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(244, 63, 94, 0.2)',
  },
  durationWindowBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    marginTop: 8,
  },
  reasonInput: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 46,
    textAlignVertical: 'top',
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 10,
  },
  draftNotice: {
    marginTop: 12,
    marginBottom: 8,
  },
  actionButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  saveDraftBtn: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveDraftBtnText: {
  },
  submitBtn: {
    flex: 1.4,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#0284c7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: {
    color: '#ffffff',
  },
  selectionMetaRow: {
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  metaBadgeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    marginBottom: 6,
  },
  dateSelectItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderRadius: 8,
  },
  dateBadgePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
});

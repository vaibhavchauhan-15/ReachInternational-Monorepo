import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Button, Input, TimeInput, CustomDatePicker, useTheme, SearchableSelect, type SelectOption, ShiftCardSelector, Text, useTypeStyle, Touchable, AppModal, Switch, Badge, MotionCollapsible, showToast } from '../ui';
import type { MorphOriginSource } from '../ui/MorphSurface';
import { haptics } from '@/lib/haptics';
import { supabase } from '../../lib/supabase';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { useQueryClient } from '@tanstack/react-query';
import { X, Clock, AlertTriangle, User, CheckCircle2, Building2, Lock, Unlock, Truck } from '../ui/icon';
import { validateMobileClipboardInput } from '../../lib/security/clipboard';
import { HmrSchema, CreateHourLogSchema } from '@reachinternational/validation';
import { isManagerOrAbove } from '@reachinternational/permissions';
import type { MachineHmrBounds } from '@reachinternational/types';
import {
  computeShiftTiming,
  computeBreakdownDuration,
  findLatestMachineLogTimeline,
  formatTo12Hour,
  formatDate,
  formatShiftOverrideWarning,
  formatShiftSlotName,
  addDaysToDateStr,
  getISTDateString,
  resolveDefaultOperatorShift,
  parseOperationalErrorMessage,
  estimateShiftHoursAndOvertime,
  isShiftCodeEqual,
  checkCandidateMachineShiftOverlap,
  validateHmrEntryBounds,
  isZeroRunningHoursEntry,
  parseStrictHmrInput,
  stripBreakdownPrefixForRemarks,
  type ShiftLogOverlapCandidate,
  STANDBY_REASONS,
  DEFAULT_STANDBY_REASON,
} from '@reachinternational/utils';
import { useNetworkStatus } from '../../lib/offline/useNetworkStatus';
import { offlineQueueManager } from '../../lib/offline/OfflineQueueManager';
import { notifyLogEntryCreated, notifyMachineStatusChanged, notifyAssistedShiftLogged } from '../../lib/notifications';
import {
  fetchClientShiftConfigRpc,
  invalidateMachineHmrBoundsQueries,
  useMachineHmrBounds,
  useShiftEntryFleetContext,
  type MobileShiftEntryFleetMachine,
} from '../../lib/hooks/useOperationsData';
import { MobileHmrValidationBlock } from '../operations/MobileHmrValidationBlock';

export interface MeterLogModalProps {
  visible: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  machineId?: string;
  machineCode?: string;
  model?: string;
  serialNumber?: string;
  onSubmit?: (log?: any) => void;
  existingLog?: any;
  editingLogId?: string;
  targetOperatorId?: string;
  targetOperatorName?: string;
  targetOperatorEmployeeId?: string;
  currentUserId?: string;
  currentUserRole?: string;
  currentUserName?: string;
  initialShiftCode?: string;
  initialClientId?: string;
  initialClientShiftType?: 'fixed' | 'variable';
  initialStartMeter?: number | string;
  initialLogDate?: string;
  initialAssignedShiftCodes?: string[];
}

export const MeterLogModal: React.FC<MeterLogModalProps> = ({
  visible,
  onClose,
  origin,
  machineId = '',
  machineCode = '',
  model = '',
  serialNumber = '',
  onSubmit,
  existingLog,
  editingLogId,
  targetOperatorId,
  targetOperatorName,
  targetOperatorEmployeeId,
  currentUserId,
  currentUserRole,
  currentUserName,
  initialShiftCode,
  initialClientId,
  initialClientShiftType,
  initialStartMeter,
  initialLogDate,
  initialAssignedShiftCodes,
}) => {
  const { theme } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const { isOffline } = useNetworkStatus();
  const queryClient = useQueryClient();
  const monoTypeStyle = useTypeStyle('mono');

  const canFullOverride = isManagerOrAbove(currentUserRole);
  const activeLogId: string | null = existingLog?.id || editingLogId || null;
  const isEditMode = Boolean(canFullOverride && activeLogId);

  const [selectedMachineId, setSelectedMachineId] = useState<string>(() => machineId || existingLog?.machine_id || '');
  const prevEnterMachineIdRef = useRef<string | null>(null);
  const prevAppliedClientIdRef = useRef<string | null>(initialClientId || existingLog?.client_id || null);
  const hasManualOvertimeRef = useRef<boolean>(false);
  const hasUserEditedShiftRef = useRef<boolean>(false);
  const hasUserEditedMetersRef = useRef<boolean>(false);
  const hasUserEditedDateRef = useRef<boolean>(false);
  const isPrivilegedCaller = ['super_admin', 'admin', 'manager', 'supervisor', 'site_supervisor'].includes(
    (currentUserRole || '').toLowerCase().trim().replace(/[\s-]/g, '_')
  );

  const {
    data: shiftEntryContext,
    isLoading: loadingShiftEntryContext,
  } = useShiftEntryFleetContext({
    enabled: visible && isPrivilegedCaller,
    userRole: currentUserRole,
  });

  const fleetMachines = React.useMemo<MobileShiftEntryFleetMachine[]>(() => {
    if (!canFullOverride) return [];
    return shiftEntryContext?.machines ?? [];
  }, [canFullOverride, shiftEntryContext?.machines]);
  const loadingFleetMachines = Boolean(canFullOverride && loadingShiftEntryContext && fleetMachines.length === 0);
  const [overlapMachineLogs, setOverlapMachineLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [overlapOperatorLogs, setOverlapOperatorLogs] = useState<ShiftLogOverlapCandidate[]>([]);

  const activeTargetMachineId = canFullOverride && selectedMachineId ? selectedMachineId : machineId;
  const activeFleetMachine = React.useMemo(
    () => fleetMachines.find((m) => m.id === activeTargetMachineId) || null,
    [fleetMachines, activeTargetMachineId]
  );
  const displayMachineCode = activeFleetMachine?.machine_id || machineCode;
  const displayModel = activeFleetMachine?.model ?? model;
  const displaySerialNumber = activeFleetMachine?.serial_number ?? serialNumber;

  const [logDate, setLogDate] = useState(() => getISTDateString());
  const [startMeter, setStartMeter] = useState('0');
  const [endMeter, setEndMeter] = useState('');
  const [isStartMeterLocked, setIsStartMeterLocked] = useState(true);
  const [zeroHmrConfirmed, setZeroHmrConfirmed] = useState(false);
  const [startTime, setStartTime] = useState('06:00 AM');
  const [endTime, setEndTime] = useState('02:00 PM');
  const [overtimeHours, setOvertimeHours] = useState('0');
  const [location, setLocation] = useState('');
  const [remarks, setRemarks] = useState('');
  const [isBreakdown, setIsBreakdown] = useState(false);
  const [breakdownStartTime, setBreakdownStartTime] = useState('02:30 PM');
  const [breakdownEndTime, setBreakdownEndTime] = useState('03:25 PM');
  const [isStandby, setIsStandby] = useState(false);
  const [standbyReason, setStandbyReason] = useState<string>(DEFAULT_STANDBY_REASON);

  const needsOperatorPicker = Boolean(!isEditMode && isPrivilegedCaller && !targetOperatorId && !existingLog?.operator_id);
  const [selectedOperatorId, setSelectedOperatorId] = useState<string>('');
  const [hydratedOperatorId, setHydratedOperatorId] = useState<string>('');
  const [operatorList, setOperatorList] = useState<Array<{ id: string; full_name: string; employee_id?: string | null }>>([]);
  const isAssistedMode = Boolean(isPrivilegedCaller && (targetOperatorId || selectedOperatorId || needsOperatorPicker));

  useEffect(() => {
    if (visible) {
      prevEnterMachineIdRef.current = machineId || existingLog?.machine_id || '';
      prevAppliedClientIdRef.current = initialClientId || existingLog?.client_id || null;
      hasManualOvertimeRef.current = Boolean(isEditMode && existingLog?.overtime_hours != null);
      setSelectedMachineId(machineId || existingLog?.machine_id || '');
      setHydratedOperatorId(existingLog?.operator_id || targetOperatorId || '');
      setSelectedOperatorId(existingLog?.operator_id || targetOperatorId || '');
    }
  }, [visible, machineId, existingLog?.machine_id, existingLog?.operator_id, existingLog?.client_id, existingLog?.overtime_hours, targetOperatorId, initialClientId, isEditMode]);

  useEffect(() => {
    if (visible && existingLog) {
      if (existingLog.log_date) setLogDate(existingLog.log_date.split('T')[0]);
      if (existingLog.start_meter !== undefined) setStartMeter(String(existingLog.start_meter));
      if (existingLog.end_meter !== undefined) setEndMeter(String(existingLog.end_meter));
      if (existingLog.start_time) setStartTime(formatTo12Hour(existingLog.start_time) || existingLog.start_time);
      if (existingLog.end_time) setEndTime(formatTo12Hour(existingLog.end_time) || existingLog.end_time);
      if (existingLog.overtime_hours !== undefined) setOvertimeHours(String(existingLog.overtime_hours));
      if (existingLog.location) setLocation(existingLog.location);
      const bkd = Boolean(existingLog.is_breakdown);
      setIsBreakdown(bkd);
      if (existingLog.remarks) {
        setRemarks(stripBreakdownPrefixForRemarks(String(existingLog.remarks)));
      } else {
        setRemarks('');
      }
      if (existingLog.breakdown_start_time) {
        setBreakdownStartTime(formatTo12Hour(existingLog.breakdown_start_time) || existingLog.breakdown_start_time);
      }
      if (existingLog.breakdown_end_time) {
        setBreakdownEndTime(formatTo12Hour(existingLog.breakdown_end_time) || existingLog.breakdown_end_time);
      }
      if (existingLog.client_id) setSelectedClientId(existingLog.client_id);
      if (existingLog.shift_code) setSelectedShiftCode(existingLog.shift_code);
    }
  }, [visible, existingLog]);

  useEffect(() => {
    if (!visible || !isEditMode || !activeLogId) return;
    let active = true;
    void (async () => {
      try {
        const { data } = await supabase
          .from('machine_hour_logs')
          .select('id, machine_id, operator_id, client_id, log_date, start_time, end_time, start_meter, end_meter, overtime_hours, is_breakdown, breakdown_start_time, breakdown_end_time, location, remarks, shift_code')
          .eq('id', activeLogId)
          .maybeSingle();
        if (!active || !data) return;
        if (data.machine_id) setSelectedMachineId(data.machine_id);
        if (data.operator_id) {
          setHydratedOperatorId(data.operator_id);
          setSelectedOperatorId(data.operator_id);
        }
        if (data.client_id) setSelectedClientId(data.client_id);
        if (data.log_date && !hasUserEditedDateRef.current) setLogDate(String(data.log_date).split('T')[0]);
        if (!hasUserEditedMetersRef.current) {
          if (data.start_meter != null) setStartMeter(String(data.start_meter));
          if (data.end_meter != null) setEndMeter(String(data.end_meter));
        }
        if (!hasUserEditedShiftRef.current) {
          if (data.start_time) setStartTime(formatTo12Hour(data.start_time) || data.start_time);
          if (data.end_time) setEndTime(formatTo12Hour(data.end_time) || data.end_time);
          if (data.overtime_hours != null) {
            setOvertimeHours(String(data.overtime_hours));
            hasManualOvertimeRef.current = true;
          }
          if (data.shift_code) setSelectedShiftCode(data.shift_code);
        }
        if (data.location) setLocation(data.location);
        const bkd = Boolean(data.is_breakdown);
        setIsBreakdown(bkd);
        if (data.breakdown_start_time) {
          setBreakdownStartTime(formatTo12Hour(data.breakdown_start_time) || data.breakdown_start_time);
        }
        if (data.breakdown_end_time) {
          setBreakdownEndTime(formatTo12Hour(data.breakdown_end_time) || data.breakdown_end_time);
        }
        if (data.remarks) {
          setRemarks(stripBreakdownPrefixForRemarks(String(data.remarks)));
        } else {
          setRemarks('');
        }
      } catch {
        // Initial monitor row fields remain intact
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, isEditMode, activeLogId]);

  const machineSelectOptions = React.useMemo<SelectOption[]>(() => {
    const mapped: SelectOption[] = fleetMachines.map((m) => {
      const badgeLabel =
        m.health_status === 'under_maintenance' || m.status === 'under_maintenance'
          ? 'Maintenance'
          : m.health_status === 'breakdown'
          ? 'Breakdown'
          : m.status === 'inactive'
          ? 'Inactive'
          : undefined;
      return {
        value: m.id,
        label: m.model ? `${m.machine_id} — ${m.model}` : m.machine_id,
        code: m.machine_id,
        description: [m.client_name || 'Unassigned Client', m.serial_number ? `S/N: ${m.serial_number}` : null]
          .filter(Boolean)
          .join(' • '),
        badge: badgeLabel,
        badgeVariant: badgeLabel ? 'warning' : undefined,
      };
    });
    if (machineId && !mapped.some((m) => m.value === machineId)) {
      mapped.unshift({
        value: machineId,
        label: model ? `${machineCode || machineId} — ${model}` : (machineCode || machineId),
        code: machineCode || undefined,
        description: serialNumber ? `S/N: ${serialNumber}` : undefined,
      });
    }
    return mapped;
  }, [fleetMachines, machineId, machineCode, model, serialNumber]);

  useEffect(() => {
    if (!visible || !needsOperatorPicker) return;
    let active = true;
    void (async () => {
      try {
        const { data } = await supabase
          .from('users')
          .select('id, full_name, employee_id')
          .eq('role', 'operator')
          .eq('status', 'active')
          .order('full_name', { ascending: true });
        if (active && data) setOperatorList(data as any);
      } catch {
        if (active) setOperatorList([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, needsOperatorPicker, canFullOverride]);

  const effectiveOperatorIdUi = selectedOperatorId || hydratedOperatorId || targetOperatorId || '';

  const operatorOptions = React.useMemo<SelectOption[]>(() => {
    const mapped: SelectOption[] = operatorList.map((op) => ({
      value: op.id,
      label: op.full_name,
      code: op.employee_id || undefined,
    }));
    const seedOpId = hydratedOperatorId || targetOperatorId;
    if (seedOpId && !mapped.some((o) => o.value === seedOpId)) {
      mapped.unshift({
        value: seedOpId,
        label: targetOperatorName && targetOperatorName !== 'Unassigned' ? targetOperatorName : 'Assigned Operator',
      });
    }
    return mapped;
  }, [operatorList, hydratedOperatorId, targetOperatorId, targetOperatorName]);

  const hasAssignedOperator = Boolean(
    existingLog?.operator_id || hydratedOperatorId || targetOperatorId
  );

  const resolvedOperatorDisplayName = React.useMemo(() => {
    const currentId = selectedOperatorId || hydratedOperatorId || targetOperatorId;
    if (currentId) {
      const picked = operatorList.find((o) => o.id === currentId);
      if (picked?.full_name) return picked.full_name;
    }
    if (existingLog?.operator?.full_name) return existingLog.operator.full_name;
    if (targetOperatorName && targetOperatorName !== 'Unassigned') return targetOperatorName;
    return '';
  }, [selectedOperatorId, hydratedOperatorId, targetOperatorId, targetOperatorName, operatorList, existingLog?.operator?.full_name]);

  const resolvedOperatorEmployeeId = React.useMemo(() => {
    const currentId = selectedOperatorId || hydratedOperatorId || targetOperatorId;
    if (currentId) {
      const picked = operatorList.find((o) => o.id === currentId);
      if (picked?.employee_id) return picked.employee_id;
    }
    return targetOperatorEmployeeId || existingLog?.operator?.employee_id || null;
  }, [selectedOperatorId, hydratedOperatorId, targetOperatorId, operatorList, targetOperatorEmployeeId, existingLog?.operator?.employee_id]);

  const breakdownStats = React.useMemo(() => {
    if (isStandby || !isBreakdown) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isStandby, isBreakdown, breakdownStartTime, breakdownEndTime]);

  const pastDates = React.useMemo(() => {
    const dates = [];
    const todayStr = getISTDateString();
    const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    for (let i = 0; i <= 7; i++) {
      const str = i === 0 ? todayStr : addDaysToDateStr(todayStr, -i);
      const [y, m, dNum] = str.split('-').map(Number);
      const weekday = WEEKDAY_SHORT[new Date(Date.UTC(y, m - 1, dNum)).getUTCDay()];
      const monthShort = MONTH_SHORT[m - 1] || '';
      dates.push({
        str,
        label: i === 0 ? 'Today' : i === 1 ? 'Yesterday' : `${i}d ago`,
        subLabel: `${weekday}, ${dNum} ${monthShort}`,
      });
    }
    if (isEditMode && logDate && !dates.some((d) => d.str === logDate)) {
      dates.unshift({
        str: logDate,
        label: 'Logged Date',
        subLabel: formatDate(logDate),
      });
    }
    return dates;
  }, [isEditMode, logDate]);

  const [clients, setClients] = useState<Array<{ id: string; name: string; client_name?: string; shift_type?: 'fixed' | 'variable'; machine_type?: 'fixed' | 'variable'; street?: string; address?: string; city?: string; district?: string; state?: string; pincode?: string }>>([]);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [clientShiftType, setClientShiftType] = useState<'fixed' | 'variable'>('fixed');
  const [clientMachineType, setClientMachineType] = useState<'fixed' | 'variable'>('fixed');
  const isVariableShift = clientShiftType === 'variable';

  React.useEffect(() => {
    if (!visible || !shiftEntryContext?.clientShifts) return;
    const contextClients = Object.values(shiftEntryContext.clientShifts).map((cfg) => ({
      id: cfg.clientId,
      name: cfg.companyName || 'Client',
      client_name: cfg.companyName || 'Client',
      shift_type: cfg.shiftType,
      machine_type: cfg.machineType || 'fixed',
      street: cfg.street || undefined,
      city: cfg.city || undefined,
      district: cfg.district || undefined,
      state: cfg.state || undefined,
      pincode: cfg.pincode || undefined,
    }));
    contextClients.sort((a, b) => a.name.localeCompare(b.name));
    setClients(contextClients);

    const activeId = selectedClientId || initialClientId;
    const matched = activeId ? contextClients.find((c) => c.id === activeId) : null;
    if (matched && !location) {
      const fullAddr = [matched.street, matched.city, matched.district, matched.state, matched.pincode]
        .filter(Boolean)
        .map((s: any) => String(s).trim())
        .filter(Boolean)
        .join(', ');
      if (fullAddr) setLocation(fullAddr);
    }
  }, [visible, shiftEntryContext?.clientShifts, selectedClientId, initialClientId]);

  const clientOptions = React.useMemo<SelectOption[]>(() => {
    return clients.map((c) => {
      const parts = [c.street, c.city, c.district, c.state, c.pincode]
        .filter(Boolean)
        .map((s) => String(s).trim())
        .filter(Boolean);
      const loc = parts.length > 0 ? parts.join(', ') : (c.address ? String(c.address).trim() : '');
      return {
        value: c.id,
        label: c.name || c.client_name || 'Client',
        description: loc || undefined,
      };
    });
  }, [clients]);

  const [shiftCodes, setShiftCodes] = useState<any[]>([]);
  const [loadingShifts, setLoadingShifts] = useState<boolean>(false);
  const [selectedShiftCode, setSelectedShiftCode] = useState<string | null>(null);
  const [assignedShiftCodes, setAssignedShiftCodes] = useState<string[]>(() => initialAssignedShiftCodes || []);
  const [assignedShiftRecords, setAssignedShiftRecords] = useState<Array<{ id: string; shift_code: string | null }>>([]);
  const [todayLoggedCodes, setTodayLoggedCodes] = useState<string[]>([]);
  const [todayLogs, setTodayLogs] = useState<Array<{ id: string; shift_code: string; start_meter?: number; end_meter: number; running_hours: number; is_standby?: boolean; end_time?: string | null }>>([]);
  const [hasStandbyToday, setHasStandbyToday] = useState(false);
  const isOperatorShiftLocked = Boolean(!isPrivilegedCaller && !isVariableShift && assignedShiftCodes.length > 0);

  const hmrBoundsQuery = useMachineHmrBounds(
    {
      machineId: activeTargetMachineId,
      logDate,
      startTime,
      shiftCode: isVariableShift ? null : selectedShiftCode,
      excludeLogId: isEditMode ? activeLogId : null,
      operatorId: effectiveOperatorIdUi || null,
    },
    Boolean(visible && activeTargetMachineId && logDate)
  );
  const hmrBounds: MachineHmrBounds | null = hmrBoundsQuery.data?.bounds ?? null;

  useEffect(() => {
    if (!visible || !activeTargetMachineId) {
      setOverlapMachineLogs([]);
      setOverlapOperatorLogs([]);
      setTodayLoggedCodes([]);
      setTodayLogs([]);
      setHasStandbyToday(false);
      return;
    }
    const bundle = hmrBoundsQuery.data;
    if (!bundle) return;

    const candidateMap = new Map<string, ShiftLogOverlapCandidate>();
    const pushCand = (item: any) => {
      if (!item || !item.id || (activeLogId && item.id === activeLogId)) return;
      candidateMap.set(item.id, {
        id: item.id,
        machine_id: activeTargetMachineId,
        log_date: item.log_date ?? '',
        start_time: item.start_time ?? undefined,
        end_time: item.end_time ?? undefined,
        start_datetime: item.start_datetime ?? undefined,
        end_datetime: item.end_datetime ?? undefined,
        shift_code: item.shift_code ?? undefined,
        is_standby: Boolean(item.is_standby),
      });
    };

    pushCand(bundle.bounds?.prev_log);
    for (const d of bundle.bounds?.day_logs || []) pushCand(d);
    pushCand(bundle.bounds?.next_log);

    setOverlapMachineLogs(Array.from(candidateMap.values()));
    setOverlapOperatorLogs((bundle.operatorOverlapLogs || []) as unknown as ShiftLogOverlapCandidate[]);

    const validDayRows = (bundle.bounds?.day_logs || []).filter(
      (d) => !activeLogId || d.id !== activeLogId
    );
    const codes = validDayRows
      .filter((d) => !d.is_standby && d.shift_code)
      .map((d) => String(d.shift_code));
    setTodayLoggedCodes(codes);
    setTodayLogs(validDayRows as any);
    setHasStandbyToday(validDayRows.some((d) => Boolean(d.is_standby)));

    if (!isEditMode && bundle.bounds) {
      setIsStartMeterLocked(bundle.bounds.min_start_meter !== null);
      if (!hasUserEditedMetersRef.current) {
        if (bundle.bounds.min_start_meter !== null) {
          setStartMeter(String(bundle.bounds.min_start_meter));
        } else if (bundle.bounds.recommended_start_meter !== null) {
          setStartMeter(String(bundle.bounds.recommended_start_meter));
        } else {
          setStartMeter('');
        }
      }
    }
  }, [visible, activeTargetMachineId, activeLogId, isEditMode, hmrBoundsQuery.data]);

  const fetchTodayLogs = async (): Promise<string[]> => {
    const res = await hmrBoundsQuery.refetch();
    const validDayRows = (res.data?.bounds?.day_logs || []).filter(
      (d) => !activeLogId || d.id !== activeLogId
    );
    return validDayRows
      .filter((d) => !d.is_standby && d.shift_code)
      .map((d) => String(d.shift_code));
  };

  const fetchAssignedShifts = async (mId?: string, opId?: string, dateOverride?: string): Promise<string[]> => {
    const activeMachine = mId || activeTargetMachineId;
    const targetDateStr = dateOverride || logDate || getISTDateString();
    const todayIst = getISTDateString();
    let activeOpId = opId || targetOperatorId || (needsOperatorPicker ? selectedOperatorId : undefined);
    if (!activeOpId && !needsOperatorPicker) {
      try {
        const { data: authData } = await supabase.auth.getUser();
        activeOpId = authData?.user?.id;
      } catch {
        // Non-blocking
      }
    }
    if (!activeMachine || !activeOpId) {
      setAssignedShiftCodes([]);
      setAssignedShiftRecords([]);
      return [];
    }
    try {
      let query = supabase
        .from('operator_machine_assignments')
        .select('id, shift_code')
        .eq('machine_id', activeMachine)
        .eq('operator_id', activeOpId)
        .lte('valid_from', targetDateStr)
        .or(`valid_to.is.null,valid_to.gte.${targetDateStr}`);
      if (targetDateStr >= todayIst) {
        query = query.eq('is_active', true);
      }
      const { data, error } = await query;
      if (!error && data) {
        setAssignedShiftRecords(data as any);
        const codes = data.map((r: any) => r.shift_code).filter(Boolean);
        setAssignedShiftCodes(codes);
        return codes;
      }
    } catch {
      // Non-blocking fallback
    }
    return [];
  };

  const shiftFetchSeqRef = useRef<number>(0);

  const applyClientShiftConfig = (
    cId: string,
    resolvedType: 'fixed' | 'variable',
    resolvedMachineType: 'fixed' | 'variable',
    data: any[],
    currentAssignedCodes?: string[],
    currentLoggedCodes?: string[]
  ) => {
    setClientShiftType(resolvedType);
    setClientMachineType(resolvedMachineType);

    const didSwitchClient = Boolean(
      canFullOverride && cId !== prevAppliedClientIdRef.current
    );

    if (resolvedType === 'variable') {
      if (didSwitchClient) {
        prevAppliedClientIdRef.current = cId;
        hasManualOvertimeRef.current = false;
        const est = estimateShiftHoursAndOvertime({
          startTime,
          endTime,
          existingShiftsTodayMinutes: 0,
          standardDailyMinutes: 480,
          startMeter: parseFloat(startMeter) || 0,
          endMeter: parseFloat(endMeter) || 0,
        });
        setOvertimeHours(est.overtimeHours.toString());
      }
      setShiftCodes([]);
      setSelectedShiftCode(null);
      setLoadingShifts(false);
      return;
    }

    if (data && data.length > 0) {
      setShiftCodes(data);
      const effectiveAssigned = currentAssignedCodes !== undefined ? currentAssignedCodes : assignedShiftCodes;
      const effectiveLogged = currentLoggedCodes !== undefined ? currentLoggedCodes : todayLoggedCodes;
      const assignedMatch = effectiveAssigned.length > 0
        ? data.find((sc: any) => effectiveAssigned.some((ac) => isShiftCodeEqual(ac, sc.code)))
        : null;
      let match = assignedMatch || resolveDefaultOperatorShift({ assigned_shift_code: initialShiftCode }, data);
      if (match && effectiveLogged.some((lc) => isShiftCodeEqual(lc, match!.code))) {
        const allowedSet = !isPrivilegedCaller && effectiveAssigned.length > 0 ? data.filter((sc: any) => effectiveAssigned.some((ac) => isShiftCodeEqual(ac, sc.code))) : data;
        const nextOpen = allowedSet.find((sc: any) => !effectiveLogged.some((lc) => isShiftCodeEqual(lc, sc.code)));
        if (nextOpen) match = nextOpen;
      }
      const target = match || (!selectedShiftCode ? data[0] : null);
      if (didSwitchClient) {
        prevAppliedClientIdRef.current = cId;
        const matchingExisting = data.find((sc: any) => isShiftCodeEqual(sc.code, selectedShiftCode));
        const switchedTarget = matchingExisting || data[0];
        if (switchedTarget) {
          setSelectedShiftCode(switchedTarget.code);
          const s = formatTo12Hour(switchedTarget.start_time) || switchedTarget.start_time;
          const e = formatTo12Hour(switchedTarget.end_time) || switchedTarget.end_time;
          if (s) setStartTime(s);
          if (e) setEndTime(e);
          const targetOt = (switchedTarget as any).default_ot_minutes;
          setOvertimeHours(targetOt ? String(targetOt / 60) : '0');
        }
      } else if (target) {
        if (isEditMode) {
          if (!selectedShiftCode || !data.some((sc: any) => isShiftCodeEqual(sc.code, selectedShiftCode))) {
            setSelectedShiftCode(target.code);
          }
        } else {
          setSelectedShiftCode(target.code);
          const s = formatTo12Hour(target.start_time) || target.start_time;
          const e = formatTo12Hour(target.end_time) || target.end_time;
          if (s) setStartTime(s);
          if (e) setEndTime(e);
          const targetOt = (target as any).default_ot_minutes;
          const defaultOt = targetOt ? String(targetOt / 60) : '0';
          setOvertimeHours(defaultOt);
        }
      }
    } else {
      if (didSwitchClient) {
        prevAppliedClientIdRef.current = cId;
      }
      setShiftCodes([]);
    }
    setLoadingShifts(false);
  };

  const fetchShiftCodes = async (cId: string, currentAssignedCodes?: string[], currentLoggedCodes?: string[]) => {
    const reqSeq = ++shiftFetchSeqRef.current;

    const cachedCfg = shiftEntryContext?.clientShifts?.[cId];
    if (cachedCfg) {
      applyClientShiftConfig(
        cId,
        cachedCfg.shiftType,
        cachedCfg.machineType || 'fixed',
        cachedCfg.shiftCodes,
        currentAssignedCodes,
        currentLoggedCodes
      );
      return;
    }

    setLoadingShifts(true);
    try {
      const cfg = await fetchClientShiftConfigRpc(cId);
      if (reqSeq !== shiftFetchSeqRef.current) return;

      if (!cfg) {
        setShiftCodes([]);
        setLoadingShifts(false);
        return;
      }

      applyClientShiftConfig(
        cId,
        cfg.shiftType,
        cfg.machineType || 'fixed',
        cfg.shiftCodes,
        currentAssignedCodes,
        currentLoggedCodes
      );
    } catch {
      if (reqSeq === shiftFetchSeqRef.current) {
        setShiftCodes([]);
      }
    } finally {
      if (reqSeq === shiftFetchSeqRef.current) {
        setLoadingShifts(false);
      }
    }
  };

  const fetchMachineDeployment = async () => {
    if (!activeTargetMachineId) return;
    if (activeFleetMachine) {
      setClientMachineType(activeFleetMachine.client_machine_type === 'variable' ? 'variable' : 'fixed');
      if (activeFleetMachine.client_shift_type === 'variable') {
        setClientShiftType('variable');
        setShiftCodes([]);
        setSelectedShiftCode(null);
      } else {
        setClientShiftType('fixed');
      }
      if (!activeFleetMachine.client_id) {
        shiftFetchSeqRef.current += 1;
        setSelectedClientId(null);
        setClientShiftType('fixed');
        setShiftCodes([]);
        setSelectedShiftCode(null);
        setLoadingShifts(false);
      } else if (activeFleetMachine.client_id !== selectedClientId) {
        setSelectedClientId(activeFleetMachine.client_id);
        void fetchShiftCodes(activeFleetMachine.client_id);
      } else {
        void fetchShiftCodes(activeFleetMachine.client_id);
      }
      return;
    }
    try {
      const { data, error } = await supabase
        .from('machines')
        .select('client_id, client:clients!machines_client_id_fkey(shift_type, machine_type)')
        .eq('id', activeTargetMachineId)
        .single();
      const cl: any = Array.isArray((data as any)?.client) ? (data as any).client[0] : (data as any)?.client;
      if (cl?.machine_type === 'variable' || cl?.machine_type === 'fixed') setClientMachineType(cl.machine_type);
      if (cl?.shift_type === 'variable') {
        setClientShiftType('variable');
        setShiftCodes([]);
        setSelectedShiftCode(null);
      } else if (cl?.shift_type === 'fixed') {
        setClientShiftType('fixed');
      }
      if (!error && !data?.client_id) {
        shiftFetchSeqRef.current += 1;
        setSelectedClientId(null);
        setClientShiftType('fixed');
        setShiftCodes([]);
        setSelectedShiftCode(null);
        setLoadingShifts(false);
      } else if (!error && data?.client_id && data.client_id !== selectedClientId) {
        setSelectedClientId(data.client_id);
        fetchShiftCodes(data.client_id);
      }
    } catch {
      // Non-blocking fallback
    }
  };

  useEffect(() => {
    if (selectedClientId) {
      fetchShiftCodes(selectedClientId);
    } else if (visible) {
      shiftFetchSeqRef.current += 1;
      setShiftCodes([]);
      setSelectedShiftCode(null);
      setLoadingShifts(false);
    }
  }, [visible, selectedClientId, shiftEntryContext?.clientShifts]);

  useEffect(() => {
    if (!visible || !activeTargetMachineId) return;
    fetchMachineDeployment();
  }, [
    visible,
    activeTargetMachineId,
    activeFleetMachine?.client_id,
    activeFleetMachine?.client_shift_type,
  ]);

  useEffect(() => {
    if (!visible || !activeTargetMachineId) return;

    Promise.all([
      fetchAssignedShifts(activeTargetMachineId, hydratedOperatorId || targetOperatorId || selectedOperatorId, logDate),
      fetchTodayLogs(),
    ]).then(([codes, loggedCodes]) => {
      if (selectedClientId) {
        fetchShiftCodes(selectedClientId, codes, loggedCodes);
      }
    });

    const realtimeChannel = supabase
      .channel(`rt-meter-log-${activeTargetMachineId}-${Date.now()}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'operator_machine_assignments',
          filter: `machine_id=eq.${activeTargetMachineId}`,
        },
        async () => {
          const freshCodes = await fetchAssignedShifts(activeTargetMachineId, hydratedOperatorId || targetOperatorId || selectedOperatorId, logDate);
          if (selectedClientId) {
            fetchShiftCodes(selectedClientId, freshCodes);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'machine_hour_logs',
          filter: `machine_id=eq.${activeTargetMachineId}`,
        },
        async () => {
          void fetchTodayLogs();
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'machines',
          filter: `id=eq.${activeTargetMachineId}`,
        },
        (payload: any) => {
          if (payload.new?.client_id && payload.new.client_id !== selectedClientId) {
            setSelectedClientId(payload.new.client_id);
            fetchShiftCodes(payload.new.client_id);
          }
        }
      )
      .subscribe();

    const rosterBroadcastChannel = supabase
      .channel('operations-roster')
      .on('broadcast', { event: 'assignment_changed' }, async (eventPayload: any) => {
        if (eventPayload?.payload?.machineId === activeTargetMachineId) {
          const freshCodes = await fetchAssignedShifts(activeTargetMachineId, hydratedOperatorId || targetOperatorId || selectedOperatorId, logDate);
          if (selectedClientId) {
            fetchShiftCodes(selectedClientId, freshCodes);
          }
        }
      })
      .on('broadcast', { event: 'deployment_changed' }, (eventPayload: any) => {
        if (eventPayload?.payload?.machineId === activeTargetMachineId && eventPayload?.payload?.clientId) {
          setSelectedClientId(eventPayload.payload.clientId);
          fetchShiftCodes(eventPayload.payload.clientId);
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(realtimeChannel);
      supabase.removeChannel(rosterBroadcastChannel);
    };
  }, [visible, activeTargetMachineId, targetOperatorId, selectedClientId]);

  const handleSelectShift = (shift: any) => {
    hasUserEditedShiftRef.current = true;
    setSelectedShiftCode(shift.code);
    setZeroHmrConfirmed(false);
    const s = formatTo12Hour(shift.start_time) || shift.start_time;
    const e = formatTo12Hour(shift.end_time) || shift.end_time;
    if (s) setStartTime(s);
    if (e) setEndTime(e);
    const defaultOt = shift.default_ot_minutes ? String(shift.default_ot_minutes / 60) : '0';
    setOvertimeHours(defaultOt);
  };

  const latestTimeline = React.useMemo(() => {
    if (!hmrBounds?.prev_log || !activeTargetMachineId) return null;
    const timeline = findLatestMachineLogTimeline(
      [{ ...hmrBounds.prev_log, machine_id: activeTargetMachineId }],
      activeTargetMachineId,
      isEditMode ? activeLogId ?? undefined : undefined
    );
    return timeline.latestLog ? timeline : null;
  }, [hmrBounds?.prev_log, activeTargetMachineId, isEditMode, activeLogId]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef<boolean>(false);
  const [submitError, setSubmitError] = useState<{ title?: string; message: string } | null>(null);

  useEffect(() => {
    setSubmitError((prev) => (prev ? null : prev));
  }, [visible, startMeter, endMeter, remarks, isBreakdown, isStandby, logDate, selectedShiftCode, activeTargetMachineId]);

  const reportError = (msg: string, title = 'Check Shift Details') => {
    if (msg) {
      setSubmitError({ title, message: msg });
      haptics.reject();
      showToast('error', title, msg);
    }
  };

  const reportSuccess = (msg: string, desc?: string) => {
    showToast('success', msg, desc);
  };

  const [currentTick, setCurrentTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const shiftStats = React.useMemo(() => {
    const ot = parseFloat(overtimeHours);
    return computeShiftTiming({
      logDate,
      startTime,
      endTime,
      manualOvertime: isNaN(ot) ? undefined : ot,
      disallowFutureEnd: true,
      currentTimestamp: currentTick,
    });
  }, [logDate, startTime, endTime, overtimeHours, currentTick]);

  const sequencingError = React.useMemo(() => {
    if (isEditMode || isStandby || !latestTimeline || !latestTimeline.endDateTime || !shiftStats.isValid || !shiftStats.startDateTime) {
      return null;
    }
    const prevEndMs = latestTimeline.endDateTime.getTime();
    const currentStartMs = shiftStats.startDateTime.getTime();
    if (currentStartMs < prevEndMs) {
      return {
        isInvalid: true,
        message: `Start (${formatTo12Hour(startTime)}) cannot precede prev shift end (${latestTimeline.formattedEndDate}, ${latestTimeline.formattedEndTime}).`,
        recommendedTime: latestTimeline.formattedEndTime,
        recommendedDate: latestTimeline.latestLog?.end_date || latestTimeline.latestLog?.log_date || logDate,
      };
    }
    return null;
  }, [isEditMode, isStandby, latestTimeline, shiftStats.isValid, shiftStats.startDateTime, startTime, logDate]);

  const isSelectedFixedShiftAlreadyLogged = React.useMemo(() => {
    if (isVariableShift || isStandby || !selectedShiftCode) return false;
    return todayLoggedCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode));
  }, [isVariableShift, isStandby, selectedShiftCode, todayLoggedCodes]);

  const isShiftUnassigned = React.useMemo(() => {
    if (isVariableShift || isStandby || !selectedShiftCode) return false;
    if (isOperatorShiftLocked) return false;
    if (!(selectedOperatorId || hydratedOperatorId || targetOperatorId || !canFullOverride)) return false;
    if (assignedShiftCodes.length === 0) return Boolean(canFullOverride || isPrivilegedCaller);
    return !assignedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode));
  }, [
    isVariableShift,
    isStandby,
    selectedShiftCode,
    isOperatorShiftLocked,
    selectedOperatorId,
    hydratedOperatorId,
    targetOperatorId,
    canFullOverride,
    isPrivilegedCaller,
    assignedShiftCodes,
  ]);

  const isShiftSlotConflicting = React.useCallback(
    (code: string) => {
      if (!activeTargetMachineId || !logDate || isStandby || isVariableShift) return false;
      const sc = shiftCodes.find((c: any) => isShiftCodeEqual(c.code, code));
      const candStart = sc ? (formatTo12Hour(sc.start_time || sc.raw_start_time) || startTime) : startTime;
      const candEnd = sc ? (formatTo12Hour(sc.end_time || sc.raw_end_time) || endTime) : endTime;
      return checkCandidateMachineShiftOverlap({
        machineLogs: overlapMachineLogs,
        operatorLogs: overlapOperatorLogs,
        targetMachineId: activeTargetMachineId,
        targetMachineCode: displayMachineCode,
        excludeLogId: isEditMode ? activeLogId : null,
        startDate: logDate,
        startTime: candStart,
        endTime: candEnd,
        shiftCode: code,
        isVariableShift: false,
      }).hasOverlap;
    },
    [
      activeTargetMachineId,
      logDate,
      isStandby,
      isVariableShift,
      shiftCodes,
      startTime,
      endTime,
      overlapMachineLogs,
      overlapOperatorLogs,
      displayMachineCode,
      isEditMode,
      activeLogId,
    ]
  );

  const machineOverlapCheck = React.useMemo(() => {
    if (!activeTargetMachineId || !logDate || isStandby) {
      return { hasOverlap: false as const };
    }
    return checkCandidateMachineShiftOverlap({
      machineLogs: overlapMachineLogs,
      operatorLogs: overlapOperatorLogs,
      targetMachineId: activeTargetMachineId,
      targetMachineCode: displayMachineCode,
      excludeLogId: isEditMode ? activeLogId : null,
      startDate: logDate,
      startTime,
      endDate: shiftStats.resolvedEndDate || logDate,
      endTime,
      shiftCode: isVariableShift ? null : selectedShiftCode,
      isVariableShift,
    });
  }, [
    activeTargetMachineId,
    displayMachineCode,
    overlapMachineLogs,
    overlapOperatorLogs,
    isEditMode,
    activeLogId,
    logDate,
    startTime,
    endTime,
    shiftStats.resolvedEndDate,
    isVariableShift,
    selectedShiftCode,
    isStandby,
  ]);

  const fetchTargetUserShift = async () => {
    try {
      const opId = targetOperatorId || selectedOperatorId || (await supabase.auth.getUser()).data?.user?.id;
      if (!opId) return;
      const { data: uData } = await supabase
        .from('users')
        .select('shift_start_time, shift_end_time')
        .eq('id', opId)
        .single();
      if (uData) {
        let s = uData.shift_start_time ? formatTo12Hour(uData.shift_start_time) : '';
        let e = uData.shift_end_time ? formatTo12Hour(uData.shift_end_time) : '';
        if (s && !initialShiftCode) setStartTime(s);
        if (e && !initialShiftCode) setEndTime(e);
      }
    } catch {
      // Non-blocking fallback to defaults
    }
  };

  useEffect(() => {
    if (visible) {
      hasUserEditedShiftRef.current = false;
      hasUserEditedMetersRef.current = false;
      hasUserEditedDateRef.current = false;
      const initSt = (existingLog as any)?.client_shift_type || initialClientShiftType || 'fixed';
      setClientShiftType(initSt);
      setIsStandby(false);
      setStandbyReason(DEFAULT_STANDBY_REASON);
      setZeroHmrConfirmed(false);
      setIsStartMeterLocked(!isEditMode);
      if (initSt === 'variable') {
        setShiftCodes([]);
        setSelectedShiftCode(null);
      } else if (initialShiftCode) {
        setSelectedShiftCode(initialShiftCode);
      }
      if (initialLogDate) setLogDate(initialLogDate);
      if (initialClientId) setSelectedClientId(initialClientId);
      const isInitDateToday = !initialLogDate || initialLogDate === getISTDateString();
      if (!isEditMode && isInitDateToday && initialStartMeter !== undefined && initialStartMeter !== null && initialStartMeter !== '') {
        setStartMeter(String(initialStartMeter));
      } else if (!isEditMode) {
        setStartMeter('');
      }
      if (!isEditMode) {
        setEndMeter('');
      }
      fetchTargetUserShift();
      if (!isPrivilegedCaller) {
        fetchClients();
      }
    }
  }, [visible, machineId, targetOperatorId, initialLogDate, initialShiftCode, initialClientId, initialClientShiftType, initialStartMeter, isEditMode]);

  useEffect(() => {
    if (!visible || !canFullOverride || isEditMode || !activeTargetMachineId) return;
    if (prevEnterMachineIdRef.current !== null && prevEnterMachineIdRef.current !== activeTargetMachineId) {
      prevEnterMachineIdRef.current = activeTargetMachineId;
      hasUserEditedMetersRef.current = false;
      setEndMeter('');
      setZeroHmrConfirmed(false);
    }
  }, [visible, canFullOverride, isEditMode, activeTargetMachineId]);

  const fetchClients = async () => {
    try {
      const { data } = await supabase
        .from('clients')
        .select('id, company_name, shift_type, machine_type, street, city, district, state, pincode')
        .order('company_name');
      if (data) {
        const clientItems = data.map((c: any) => ({
          id: c.id,
          name: c.company_name || c.client_name || 'Client',
          client_name: c.company_name || c.client_name,
          shift_type: (c.shift_type === 'variable' ? 'variable' : 'fixed') as 'fixed' | 'variable',
          machine_type: (c.machine_type === 'variable' ? 'variable' : 'fixed') as 'fixed' | 'variable',
          street: c.street,
          city: c.city,
          district: c.district,
          state: c.state,
          pincode: c.pincode,
        }));
        setClients(clientItems);
        const activeId = selectedClientId || initialClientId;
        const matched = activeId ? clientItems.find((c) => c.id === activeId) : null;
        if (matched?.shift_type === 'variable') {
          setClientShiftType('variable');
          setShiftCodes([]);
          setSelectedShiftCode(null);
        }
        if (matched && !location) {
          const fullAddr = [matched.street, matched.city, matched.district, matched.state, matched.pincode].filter(Boolean).map((s: any) => String(s).trim()).filter(Boolean).join(', ');
          if (fullAddr) setLocation(fullAddr);
        }
      }
    } catch (e) {
      console.warn('Error fetching clients:', e);
    }
  };

  const handleSelectClient = (c: { id: string; name: string; shift_type?: 'fixed' | 'variable'; street?: string; address?: string; city?: string; district?: string; state?: string; pincode?: string }) => {
    setSelectedClientId(c.id);
    if (c.shift_type === 'variable') {
      setClientShiftType('variable');
      setShiftCodes([]);
      setSelectedShiftCode(null);
    } else if (c.shift_type === 'fixed') {
      setClientShiftType('fixed');
    }
    const fullAddr = [c.street, c.city, c.district, c.state, c.pincode].filter(Boolean).map((s: any) => String(s).trim()).filter(Boolean).join(', ');
    if (fullAddr) {
      setLocation(fullAddr);
    }
  };

  const handleStartMeterChange = (val: string) => {
    hasUserEditedMetersRef.current = true;
    const res = validateMobileClipboardInput(val, HmrSchema);
    setStartMeter(res.sanitizedValue);
    setZeroHmrConfirmed(false);
    if (isStandby) {
      setEndMeter(res.sanitizedValue);
    }
  };

  const handleEndMeterChange = (val: string) => {
    hasUserEditedMetersRef.current = true;
    const res = validateMobileClipboardInput(val, HmrSchema);
    setEndMeter(res.sanitizedValue);
    setZeroHmrConfirmed(false);
  };

  const startState = parseStrictHmrInput(startMeter);
  const endState = parseStrictHmrInput(endMeter);
  const startTrimmed = startState.trimmed;
  const endTrimmed = endState.trimmed;
  const startParsed = startState.value;
  const endParsed = endState.value;
  const isStartNegative = startState.isNegative;
  const isStartInvalid = startState.isInvalid;
  const isStartOverMax = startState.isOverMax;
  const isEndNegative = !isStandby && endState.isNegative;
  const isEndInvalid = !isStandby && endState.isInvalid;
  const isEndOverMax = !isStandby && endState.isOverMax;
  const startVal = !Number.isNaN(startParsed) ? startParsed : 0;
  const endVal = isStandby ? startVal : (!Number.isNaN(endParsed) ? endParsed : 0);
  const hasStartMeterIssue = isStartNegative || isStartInvalid || isStartOverMax;
  const isStandbyMismatch =
    isStandby &&
    !hasStartMeterIssue &&
    !endState.isEmpty &&
    !endState.isInvalid &&
    Math.abs(endParsed - startVal) >= 0.0001;
  const isMeterRegressed =
    !isStandby &&
    endTrimmed !== '' &&
    !hasStartMeterIssue &&
    !isEndNegative &&
    !isEndInvalid &&
    endVal < startVal;
  const hasEndMeterIssue =
    isEndNegative || isEndInvalid || isEndOverMax || isMeterRegressed || isStandbyMismatch;
  const runningHours = isStandby ? 0 : Math.max(0, Math.round((endVal - startVal) * 10) / 10);
  const isOver24Hours = !isStandby && !hasStartMeterIssue && !hasEndMeterIssue && runningHours > 24;

  const hmrValidation = React.useMemo(() => {
    if (!startTrimmed || (!isStandby && !endTrimmed)) return null;
    if (isStartInvalid || (!isStandby && isEndInvalid)) {
      return {
        isValid: false as const,
        blockingCode: 'INVALID_METER' as const,
        blockingTitle: 'Meter Reading Error',
        blockingError: 'Enter valid numeric Start and End HMR.',
        gapHours: null,
        nextGapHours: null,
        isGapOverriddenByStaff: false,
        isZeroRunningHours: false,
      };
    }
    return validateHmrEntryBounds({
      startMeter: startVal,
      endMeter: isStandby ? startVal : endVal,
      isStandby,
      isBreakdown,
      remarks,
      isStaffRole: isPrivilegedCaller,
      bounds: hmrBounds,
    });
  }, [
    startTrimmed,
    endTrimmed,
    isStartInvalid,
    isEndInvalid,
    startVal,
    endVal,
    isStandby,
    isBreakdown,
    remarks,
    isPrivilegedCaller,
    hmrBounds,
  ]);

  const shiftEstimate = React.useMemo(() => {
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
    const existingTodayMinutes = todayLogs.reduce((acc, l) => acc + (Number(l.running_hours) || 0) * 60, 0);
    const bkdMin = isBreakdown && breakdownStats ? breakdownStats.totalMinutes : 0;
    return estimateShiftHoursAndOvertime({
      startTime,
      endTime,
      existingShiftsTodayMinutes: existingTodayMinutes,
      standardDailyMinutes: 480,
      breakdownMinutes: bkdMin,
      standbyMinutes: 0,
      startMeter: startVal,
      endMeter: endVal,
    });
  }, [isStandby, todayLogs, startTime, endTime, isBreakdown, breakdownStats, startVal, endVal]);

  useEffect(() => {
    if (!visible || !isVariableShift || isStandby || hasManualOvertimeRef.current) return;
    setOvertimeHours(shiftEstimate.overtimeHours.toString());
  }, [visible, isVariableShift, isStandby, shiftEstimate.overtimeHours]);

  const handleSubmit = async () => {
    if (submittingRef.current || isSubmitting) return;

    if (activeLogId && !canFullOverride) {
      reportError('Only Super Admin, Admin, or Manager can edit submitted shift logs.', 'Management Access Required');
      return;
    }

    if (startState.isEmpty || startState.isInvalid) {
      reportError('Enter a valid numeric Start HMR.', 'Meter Reading Error');
      return;
    }
    if (isStartNegative || isStartOverMax) {
      reportError(
        isStartOverMax ? 'Start HMR cannot exceed 1,000,000 hrs.' : 'Start HMR must be 0 or greater.',
        isStartOverMax ? 'HMR Above Limit' : 'Meter Reading Error'
      );
      return;
    }
    const parsedStart = startState.value;

    const parsedEnd = isStandby ? parsedStart : endState.value;
    if (!isStandby) {
      if (endState.isEmpty || endState.isInvalid) {
        reportError('Enter a valid numeric End HMR.', 'Meter Reading Error');
        return;
      }
      if (isEndNegative || isEndOverMax) {
        reportError(
          isEndOverMax ? 'End HMR cannot exceed 1,000,000 hrs.' : 'End HMR must be 0 or greater.',
          isEndOverMax ? 'HMR Above Limit' : 'Meter Reading Error'
        );
        return;
      }
      if (parsedEnd < parsedStart) {
        reportError(`End meter must be ≥ ${parsedStart.toFixed(1)}.`, 'Meter Reading Error');
        return;
      }
      if (parsedEnd - parsedStart > 24) {
        reportError('Running hours cannot exceed 24h.', 'Too Many Hours');
        return;
      }
    }

    if (!isStandby && isOperatorShiftLocked && selectedShiftCode && !assignedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode))) {
      reportError(`You can only log your assigned shift (Shift ${assignedShiftCodes.join(', ')}).`, 'Shift Locked');
      return;
    }
    if (!isStandby && !isVariableShift && shiftCodes.length > 0 && (!selectedShiftCode || !selectedShiftCode.trim())) {
      reportError('Select a shift slot before submitting.', 'Select a Shift');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);

    let userId = currentUserId;
    if (!userId) {
      const { data: userData } = await supabase.auth.getUser();
      userId = userData?.user?.id;
    }

    if ((needsOperatorPicker || canFullOverride) && !(selectedOperatorId || hydratedOperatorId || targetOperatorId)) {
      reportError('Select the operator for this shift.', 'Select an Operator');
      submittingRef.current = false;
      setIsSubmitting(false);
      return;
    }

    const effectiveOperatorId = selectedOperatorId || hydratedOperatorId || targetOperatorId || userId;
    const isAssisted = Boolean(effectiveOperatorId && userId && effectiveOperatorId !== userId);
    const effectiveEntrySource = isAssisted ? (currentUserRole || 'admin') : 'operator';

    const isUnassigned = !isVariableShift && !isStandby && assignedShiftCodes.length > 0 && selectedShiftCode && !assignedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode));

    const effectiveShiftCode = isVariableShift || isStandby
      ? ''
      : (selectedShiftCode || 'S1').replace(/^shift\s*/i, '').trim().toUpperCase();

    if (isStandby) {
      if (hasStandbyToday) {
        reportError(`Standby is already logged for this machine on ${formatDate(logDate)}.`, 'Standby Already Entered');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }
      if (todayLogs.some((l) => !l.is_standby)) {
        reportError(`Regular shifts already exist on ${formatDate(logDate)}. Standby cannot be added.`, 'Shifts Already Entered');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }
      if (!standbyReason) {
        reportError('Select why the machine was idle.', 'Standby Reason Required');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }
    } else {
      if (hasStandbyToday) {
        reportError(`Standby is already logged for this machine on ${formatDate(logDate)}.`, 'Standby Already Entered');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (machineOverlapCheck.hasOverlap && machineOverlapCheck.errorMessage) {
        reportError(machineOverlapCheck.errorMessage, 'Shift Overlap Detected');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (!isVariableShift && todayLoggedCodes.some((code) => isShiftCodeEqual(code, effectiveShiftCode))) {
        reportError(`Shift ${effectiveShiftCode} is already logged on this machine for ${formatDate(logDate)}.`, 'Shift Already Entered');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (shiftStats.isFutureEnd) {
        reportError(`Shift ends at ${formatTo12Hour(endTime) || endTime}. Submit after it finishes.`, 'Shift In Progress');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (!shiftStats.isValid) {
        const parsedTimingErr = parseOperationalErrorMessage(
          new Error(shiftStats.errorMessage || 'End time must be after start time.'),
          { logDate, startTime, endTime, machineCode: displayMachineCode }
        );
        reportError(parsedTimingErr.message, parsedTimingErr.title);
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (sequencingError?.isInvalid) {
        reportError(sequencingError.message, 'Shift Time Conflict');
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (isBreakdown) {
        if (!breakdownStats?.isValid) {
          const parsedBkdErr = parseOperationalErrorMessage(
            new Error(breakdownStats?.errorMessage || 'Enter both breakdown start and end times.'),
            { logDate, startTime, endTime, machineCode: displayMachineCode }
          );
          reportError(parsedBkdErr.message, parsedBkdErr.title);
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }
        const maxAllowedDuration = (isVariableShift ? shiftEstimate.durationHours : shiftStats.durationHours) > 0
          ? (isVariableShift ? shiftEstimate.durationHours : shiftStats.durationHours)
          : 24;
        if ((isVariableShift ? shiftEstimate.durationHours > 0 : shiftStats.isValid) && breakdownStats.durationDecimalHours > maxAllowedDuration) {
          reportError('Breakdown time cannot exceed the shift duration.', 'Breakdown Too Long');
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }
      }

      const boundsCheck = validateHmrEntryBounds({
        startMeter: parsedStart,
        endMeter: parsedEnd,
        isStandby: false,
        isBreakdown,
        remarks,
        isStaffRole: isPrivilegedCaller,
        bounds: hmrBounds,
      });
      if (!boundsCheck.isValid) {
        reportError(
          boundsCheck.blockingError || 'Check your HMR readings.',
          boundsCheck.blockingTitle || 'Meter Validation Failed'
        );
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (boundsCheck.isZeroRunningHours && !zeroHmrConfirmed) {
        reportError(
          'Confirm the Start & End HMR checkbox above.',
          'Confirm 0.0h Reading'
        );
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }
    }

    let logPayload: Record<string, any> | null = null;

    try {
      if (isAssisted && userId) {
        const callerRole = currentUserRole || (await supabase.from('users').select('role').eq('id', userId).single()).data?.role;
        if (callerRole && !['super_admin', 'admin', 'manager', 'supervisor'].includes(callerRole)) {
          reportError('You do not have permission to enter logs for another operator.', 'Access Denied');
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }

        // Supervisor scope is enforced in-database by submit_operator_hour_log_atomic
// (ERRCODE 42501, DETAIL FORBIDDEN_SUPERVISOR_SCOPE). The previous client-side
// fail-open pre-check issued up to 5 sequential queries and permitted submission
// whenever any of them errored, so it has been removed.
}

      let bkdDurationFormatted = '';
      let bkdStart = '';
      let bkdEnd = '';
      let bkdDecimalHours = 0;
      if (!isStandby && isBreakdown && breakdownStats?.isValid) {
        bkdDurationFormatted = breakdownStats.fullBreakdownString;
        bkdStart = breakdownStartTime.trim();
        bkdEnd = breakdownEndTime.trim();
        bkdDecimalHours = breakdownStats.durationDecimalHours;
      }

      let remarksPayload = stripBreakdownPrefixForRemarks(remarks);

      const effectiveDate = shiftStats.resolvedStartDate || logDate;
      const effectiveShift = isVariableShift ? 'var' : (selectedShiftCode || 'S1');

      if (isEditMode && activeLogId) {
        if (isOffline) {
          reportError('Shift edits require an active internet connection to check machine availability.', 'Internet Required');
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }

        const effectiveOvertime = isVariableShift
          ? (canFullOverride ? (parseFloat(overtimeHours) || 0) : shiftEstimate.overtimeHours)
          : (parseFloat(overtimeHours) || shiftStats.overtimeHours || 0);
        const { data: editRes, error: editErr } = await supabase.rpc('admin_edit_shift_hour_log', {
          p_log_id: activeLogId,
          p_machine_id: activeTargetMachineId || null,
          p_log_date: effectiveDate,
          p_end_date: shiftStats.resolvedEndDate,
          p_start_datetime: shiftStats.startDateTime?.toISOString() || null,
          p_end_datetime: shiftStats.endDateTime?.toISOString() || null,
          p_start_meter: parsedStart,
          p_end_meter: parsedEnd,
          p_start_time: startTime.trim(),
          p_end_time: endTime.trim(),
          p_overtime_hours: effectiveOvertime,
          p_normal_working_hours: shiftStats.normalWorkingHours,
          p_shift_code: isVariableShift ? null : (selectedShiftCode || null),
          p_shift: isVariableShift ? null : (selectedShiftCode ? `Shift ${selectedShiftCode}` : null),
          p_is_breakdown: isBreakdown,
          p_breakdown_start_time: bkdStart || null,
          p_breakdown_end_time: bkdEnd || null,
          p_breakdown_duration: bkdDurationFormatted || null,
          p_breakdown_hours: bkdDecimalHours,
          p_machine_condition: isBreakdown ? 'breakdown' : 'good',
          p_location: location.trim() || null,
          p_remarks: remarksPayload || null,
          p_actor_id: userId || null,
          p_operator_id: effectiveOperatorId || null,
        });

        if (editErr || !(editRes as any)?.success) {
          throw editErr || new Error('Failed to update shift log.');
        }

        try {
          const rosterChannel = supabase.channel('operations-roster');
          rosterChannel.subscribe((status) => {
            if (status === 'SUBSCRIBED') {
              rosterChannel.send({
                type: 'broadcast',
                event: 'roster_updated',
                payload: {
                  machineId: activeTargetMachineId,
                  previousMachineId: machineId,
                  operatorId: effectiveOperatorId,
                  logId: activeLogId,
                  logDate: effectiveDate,
                },
              });
            }
          });
        } catch {
          // Non-blocking broadcast
        }

        haptics.confirm();
        void invalidateMachineHmrBoundsQueries(queryClient, activeTargetMachineId);
        if (machineId && machineId !== activeTargetMachineId) {
          void invalidateMachineHmrBoundsQueries(queryClient, machineId);
        }
        reportSuccess(
          'Shift Log Updated',
          activeTargetMachineId !== machineId
            ? `Shift entry moved to ${displayMachineCode || 'selected machine'} and saved.`
            : `Updated shift entry for ${displayMachineCode || 'Machine'}.`
        );
        setTimeout(() => {
          if (onSubmit) onSubmit(editRes);
          onClose();
        }, 400);
        return;
      }

      const submitMachineId = activeTargetMachineId || machineId || '';
      const submitMachineCode = displayMachineCode || machineCode || 'Equipment';
      const submitModel = displayModel || model || '';
      const submitSerial = displaySerialNumber || serialNumber || '';
      const submitClientId = activeFleetMachine ? (activeFleetMachine.client_id || null) : (selectedClientId || null);

      const idempotencyKey = isStandby
        ? `ihl_m_${submitMachineId || 'unknown'}_${effectiveOperatorId || 'unknown'}_${effectiveDate}_standby`
        : isVariableShift
        ? `ihl_m_${submitMachineId || 'unknown'}_${effectiveOperatorId || 'unknown'}_${effectiveDate}_var_${startTime.replace(/\s+/g, '')}_${endTime.replace(/\s+/g, '')}`
        : `ihl_m_${submitMachineId || 'unknown'}_${effectiveOperatorId || 'unknown'}_${effectiveDate}_${effectiveShift}`;

      const effectiveOvertime = isStandby
        ? 0
        : isVariableShift
        ? (canFullOverride ? (parseFloat(overtimeHours) || 0) : shiftEstimate.overtimeHours)
        : (parseFloat(overtimeHours) || shiftStats.overtimeHours || 0);

      const matchedAssignment = isVariableShift
        ? assignedShiftRecords[0]
        : assignedShiftRecords.find((r) => isShiftCodeEqual(r.shift_code, effectiveShiftCode));
      const effectiveAssignmentId = matchedAssignment?.id || null;

      logPayload = {
        assignment_id: effectiveAssignmentId,
        machine_id: submitMachineId || null,
        machine_code: submitMachineCode,
        model: submitModel,
        serial_number: submitSerial,
        client_id: submitClientId,
        shift_code: isVariableShift || isStandby ? null : (selectedShiftCode || null),
        location: location.trim() || null,
        start_meter: parsedStart,
        end_meter: parsedEnd,
        running_hours: isStandby ? 0 : Math.max(0, parsedEnd - parsedStart),
        start_time: isStandby ? null : startTime.trim(),
        end_time: isStandby ? null : endTime.trim(),
        overtime_hours: effectiveOvertime,
        normal_working_hours: isStandby ? 0 : shiftStats.normalWorkingHours,
        is_breakdown: isStandby ? false : isBreakdown,
        breakdown_start_time: bkdStart || null,
        breakdown_end_time: bkdEnd || null,
        breakdown_duration: bkdDurationFormatted || null,
        breakdown_hours: bkdDecimalHours,
        shift: isVariableShift || isStandby ? null : (selectedShiftCode ? `Shift ${selectedShiftCode}` : null),
        machine_condition: isStandby ? 'good' : (isBreakdown ? 'breakdown' : 'good'),
        remarks: remarksPayload || null,
        operator_id: effectiveOperatorId || null,
        entered_by: userId || null,
        entry_source: effectiveEntrySource,
        log_date: effectiveDate,
        end_date: isStandby ? effectiveDate : shiftStats.resolvedEndDate,
        start_datetime: isStandby ? null : shiftStats.startDateTime?.toISOString(),
        end_datetime: isStandby ? null : shiftStats.endDateTime?.toISOString(),
        idempotency_key: idempotencyKey,
        is_standby: isStandby,
        standby_reason: isStandby ? standbyReason : null,
        standby_minutes: 0,
        replaces_log_id: null,
      };

      const valResult = CreateHourLogSchema.safeParse(logPayload);
      if (!valResult.success) {
        const firstError = valResult.error.issues[0]?.message || 'Invalid shift log payload.';
        const parsedValidation = parseOperationalErrorMessage(new Error(firstError), {
          logDate: isStandby ? logDate : (shiftStats.resolvedStartDate || logDate),
          startTime,
          endTime,
          shiftCode: isVariableShift ? undefined : (selectedShiftCode || 'S1'),
          machineCode: submitMachineCode,
          startMeter: parsedStart,
          endMeter: parsedEnd,
          assignedShifts: assignedShiftCodes,
        });
        reportError(parsedValidation.message, parsedValidation.title);
        submittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      if (!isVariableShift && !isStandby) {
        const dupCheck = offlineQueueManager.checkDuplicateShiftLog({
          machineId: submitMachineId,
          operatorId: effectiveOperatorId,
          logDate: effectiveDate,
          shiftCode: effectiveShift,
          isVariableShift,
          existingLogs: todayLogs,
        });

        if (dupCheck.isDuplicate) {
          reportError(dupCheck.reason || `Shift ${effectiveShift} is already recorded or queued for ${effectiveDate}.`, 'Shift Already Entered');
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }
      }

      if (isOffline) {
        const queuedItem = await offlineQueueManager.enqueue('SUBMIT_HOUR_LOG', logPayload);
        notifyLogEntryCreated(submitMachineCode || 'Machine', runningHours, effectiveOvertime);
        if (!isStandby && isBreakdown) {
          notifyMachineStatusChanged(submitMachineCode || 'Machine', 'breakdown');
        }
        reportSuccess('Working Offline', 'Shift log queued locally for auto-sync.');
        setTimeout(() => {
          if (onSubmit) {
            onSubmit({
              ...logPayload,
              id: queuedItem.id,
              machine_code: submitMachineCode || 'M-OFFLINE',
              is_offline_draft: true,
              sync_status: 'pending',
              queued_item: queuedItem,
              machine: {
                machine_id: submitMachineCode || 'M-OFFLINE',
                model: submitModel,
                serial_number: submitSerial,
              },
            });
          }
          onClose();
        }, 800);
        return;
      }

      let rpcSucceeded = false;
      try {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: submitMachineId,
          p_operator_id: effectiveOperatorId,
          p_client_id: submitClientId,
          p_shift_code: isVariableShift || isStandby ? null : (selectedShiftCode || null),
          p_log_date: effectiveDate,
          p_end_date: isStandby ? effectiveDate : shiftStats.resolvedEndDate,
          p_start_datetime: isStandby ? null : (shiftStats.startDateTime?.toISOString() || null),
          p_end_datetime: isStandby ? null : (shiftStats.endDateTime?.toISOString() || null),
          p_start_meter: parsedStart,
          p_end_meter: parsedEnd,
          p_start_time: isStandby ? null : startTime.trim(),
          p_end_time: isStandby ? null : endTime.trim(),
          p_overtime_hours: effectiveOvertime,
          p_normal_working_hours: isStandby ? 0 : shiftStats.normalWorkingHours,
          p_is_breakdown: isStandby ? false : isBreakdown,
          p_breakdown_start_time: bkdStart || null,
          p_breakdown_end_time: bkdEnd || null,
          p_breakdown_duration: bkdDurationFormatted || null,
          p_breakdown_hours: bkdDecimalHours,
          p_shift: isVariableShift || isStandby ? null : (selectedShiftCode ? `Shift ${selectedShiftCode}` : null),
          p_machine_condition: isStandby ? 'good' : (isBreakdown ? 'breakdown' : 'good'),
          p_location: location.trim() || null,
          p_remarks: remarksPayload || null,
          p_idempotency_key: idempotencyKey,
          p_entered_by: userId || null,
          p_assignment_id: effectiveAssignmentId,
          p_is_standby: isStandby,
          p_standby_reason: isStandby ? standbyReason : null,
          p_standby_minutes: 0,
          p_replaces_log_id: null,
        });

        if (!rpcErr && rpcRes && (rpcRes as any).success) {
          rpcSucceeded = true;
          if ((rpcRes as any).already_logged) {
            showToast('info', 'Shift Already Recorded', 'This shift log was already recorded with identical meter readings.');
          }
        } else if (rpcErr) {
          const rpcMsg = (rpcErr.message || '').toLowerCase();
          const isMissingRpc =
            rpcErr.code === '42883' ||
            rpcErr.code === 'PGRST202' ||
            rpcErr.code === 'PGRST203' ||
            rpcMsg.includes('could not find the function') ||
            rpcMsg.includes('schema cache');
          if (!isMissingRpc || rpcMsg.includes('standby') || rpcMsg.includes('client scope') || rpcMsg.includes('immutable')) {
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

      if (!rpcSucceeded) {
        const { error: insertErr } = await supabase
          .from('machine_hour_logs')
          .insert([logPayload]);

        if (insertErr) throw insertErr;
      }

      if (isAssisted && resolvedOperatorDisplayName) {
        notifyAssistedShiftLogged(resolvedOperatorDisplayName, submitMachineCode || 'Equipment', runningHours);
        if (effectiveOperatorId) {
          try {
            const alertChannel = supabase.channel(`operator-alerts:${effectiveOperatorId}`);
            alertChannel.subscribe((status) => {
              if (status === 'SUBSCRIBED') {
                alertChannel.send({
                  type: 'broadcast',
                  event: 'assisted_shift_logged',
                  payload: {
                    title: 'Shift Logged on Your Behalf',
                    body: `${currentUserName || 'A manager/admin'} recorded your shift on equipment ${submitMachineCode || 'Equipment'} (${runningHours}h).`,
                    operatorId: effectiveOperatorId,
                    machineCode: submitMachineCode || 'Equipment',
                    runningHours,
                    logDate: effectiveDate,
                  },
                });
              }
            });
          } catch {
            // Non-blocking broadcast
          }
        }
      } else {
        notifyLogEntryCreated(submitMachineCode || 'Machine', runningHours, effectiveOvertime);
      }
      if (!isStandby && isBreakdown) {
        notifyMachineStatusChanged(submitMachineCode || 'Machine', 'breakdown');
      }

      try {
        const rosterChannel = supabase.channel('operations-roster');
        rosterChannel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            rosterChannel.send({
              type: 'broadcast',
              event: 'log_entered',
              payload: {
                machineId: submitMachineId,
                previousMachineId: machineId,
                operatorId: effectiveOperatorId,
                shiftCode: isVariableShift || isStandby ? null : (selectedShiftCode || null),
                startMeter: parsedStart,
                endMeter: parsedEnd,
                runningHours,
                logDate: effectiveDate,
              },
            });
          }
        });
      } catch {
        // Non-blocking broadcast
      }

      const submittedLogRecord = {
        ...logPayload,
        id: idempotencyKey,
        sync_status: 'synced',
        machine_changed: Boolean(submitMachineId && machineId && submitMachineId !== machineId),
        machine: {
          machine_id: submitMachineCode || '',
          model: submitModel,
          serial_number: submitSerial,
        },
      };

      reportSuccess(
        isStandby ? 'Standby Recorded' : 'Daily Machine Log Recorded',
        isStandby
          ? `Marked ${submitMachineCode || 'Machine'} on standby for ${formatDate(effectiveDate)}.`
          : `Logged ${runningHours} running hours for ${submitMachineCode || 'Machine'}.`
      );
      setTimeout(() => {
        if (onSubmit) onSubmit(submittedLogRecord);
        onClose();
      }, 500);
      void invalidateMachineHmrBoundsQueries(queryClient, submitMachineId);
    } catch (err: any) {
      let displayErr = err;
      const errMsg = err?.message || 'Failed to submit meter log.';

      const isNetworkErr =
        errMsg.toLowerCase().includes('network') ||
        errMsg.toLowerCase().includes('fetch') ||
        errMsg.toLowerCase().includes('timeout') ||
        errMsg.toLowerCase().includes('connection') ||
        err?.name === 'TypeError';

      if (isNetworkErr && logPayload) {
        try {
          const queuedItem = await offlineQueueManager.enqueue('SUBMIT_HOUR_LOG', logPayload);
          reportSuccess('Working Offline', 'Connection lost: Shift log saved to offline queue.');
          setTimeout(() => {
            if (onSubmit) {
              onSubmit({
                ...logPayload,
                id: queuedItem.id,
                machine_code: machineCode || 'M-OFFLINE',
                is_offline_draft: true,
                sync_status: 'pending',
                queued_item: queuedItem,
                machine: {
                  machine_id: machineCode || 'M-OFFLINE',
                  model: model || '',
                  serial_number: serialNumber || '',
                },
              });
            }
            onClose();
          }, 500);
          return;
        } catch (queueErr: any) {
          console.warn('[MeterLogModal] Fallback enqueue failed:', queueErr);
          if (queueErr?.code === 'QUEUE_FULL') {
            displayErr = queueErr;
          }
        }
      }

      const parsedErr = parseOperationalErrorMessage(displayErr, {
        logDate: isStandby ? logDate : (shiftStats.resolvedStartDate || logDate),
        startTime,
        endTime,
        shiftCode: isVariableShift ? undefined : (selectedShiftCode || 'S1'),
        machineCode: displayMachineCode,
        startMeter: startVal,
        endMeter: endVal,
        assignedShifts: assignedShiftCodes,
      });
      reportError(parsedErr.message, parsedErr.title);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const activeShiftObj = React.useMemo(() => {
    if (!shiftCodes || shiftCodes.length === 0 || !selectedShiftCode) return null;
    return shiftCodes.find((s) => isShiftCodeEqual(s.code, selectedShiftCode)) || null;
  }, [shiftCodes, selectedShiftCode]);

  const effectiveClientName = React.useMemo(() => {
    if (canFullOverride && activeFleetMachine) {
      return activeFleetMachine.client_name || null;
    }
    const c = clients.find((item) => item.id === selectedClientId);
    return c?.name || c?.client_name || activeFleetMachine?.client_name || null;
  }, [canFullOverride, activeFleetMachine, clients, selectedClientId]);

  const mobileShiftBadgeLabel = React.useMemo(() => {
    if (isStandby) return 'Full-Day Standby';
    if (isVariableShift) return 'Variable Shift';
    const code = activeShiftObj?.code || selectedShiftCode || initialShiftCode || 'S1';
    return formatShiftSlotName({
      code,
      name: activeShiftObj?.name,
    });
  }, [isStandby, isVariableShift, activeShiftObj?.code, activeShiftObj?.name, selectedShiftCode, initialShiftCode]);

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      origin={origin}
      variant={origin ? 'center' : 'bottom'}
      panelStyle={
        origin
          ? [styles.dialogPanelOverride, { maxWidth: windowWidth >= 640 ? 540 : 480 }]
          : undefined
      }
    >
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
        <View style={styles.headerLeft}>
          <View style={[styles.iconWrap, { backgroundColor: theme.colors.canvas }]}>
            <Clock size={18} color={theme.colors.link} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text variant="heading" style={{ color: theme.colors.ink }}>
              {isEditMode ? 'Edit Shift Entry' : isPrivilegedCaller ? 'Assisted Shift Entry' : 'Log Machine Running Hours'}
            </Text>
            {!canFullOverride && (
              <Text variant="caption" style={[styles.subtitle, { color: theme.colors.mute }]} numberOfLines={1}>
                {resolvedOperatorDisplayName ? `Operator: ${resolvedOperatorDisplayName} • ` : ''}
                {displayModel || displayMachineCode} {displaySerialNumber ? `• S/N: ${displaySerialNumber}` : ''}
              </Text>
            )}
          </View>
        </View>

        <Touchable preset="icon" onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close">
          <X size={20} color={theme.colors.mute} />
        </Touchable>
      </View>

      {Boolean(!canFullOverride && resolvedOperatorDisplayName) && (
        <View
          style={{
            marginHorizontal: spacingNumeric.sm,
            marginTop: spacingNumeric.xs,
            paddingVertical: 6,
            paddingHorizontal: 10,
            borderRadius: radiusNumeric.sm,
            backgroundColor: theme.colors.link + '15',
            borderWidth: 1,
            borderColor: theme.colors.link + '30',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <User size={14} color={theme.colors.link} />
          <Text variant="caption" style={{ color: theme.colors.link, flex: 1 }}>
            Logging shift on behalf of {resolvedOperatorDisplayName}
          </Text>
        </View>
      )}

      {Boolean(activeLogId) && !canFullOverride && (
        <View style={[styles.alertBox, { backgroundColor: theme.colors.error + '14', borderColor: theme.colors.error }]}>
          <Text variant="caption" style={{ color: theme.colors.error }}>
            Only Super Admin, Admin, or Manager users are permitted to edit entered shift entries.
          </Text>
        </View>
      )}

      <ScrollView
        style={[styles.formScroll, origin ? styles.formScrollDialog : null]}
        contentContainerStyle={{ gap: spacingNumeric.xs }}
      >
        {/* Full-Override Context Card (SuperAdmin / Admin / Manager: Enter & Edit Shift Entry) */}
        {canFullOverride && (
          <View
            style={[
              styles.overrideContextCard,
              {
                backgroundColor: theme.colors.canvas,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            {/* Row 1: Operator Name (Static when assigned; picker only if unassigned row has no operator) */}
            {hasAssignedOperator ? (
              <View testID="mobile-static-operator-row" style={styles.staticOperatorRow}>
                <View style={styles.staticOperatorLeft}>
                  <User size={15} color={theme.colors.link} />
                  <Text
                    variant="subheading"
                    weight="semibold"
                    numberOfLines={1}
                    style={{ color: theme.colors.ink, flexShrink: 1 }}
                  >
                    {resolvedOperatorDisplayName || 'Assigned Operator'}
                  </Text>
                </View>
                {resolvedOperatorEmployeeId ? (
                  <Text variant="mono" style={{ color: theme.colors.mute }}>
                    {resolvedOperatorEmployeeId}
                  </Text>
                ) : null}
              </View>
            ) : (
              <SearchableSelect
                label="Operator *"
                options={operatorOptions}
                value={effectiveOperatorIdUi}
                onChange={(val) => {
                  if (val) setSelectedOperatorId(val);
                }}
                placeholder="Search or select operator..."
                modalTitle="Select Operating Personnel"
                leftIcon={<User size={15} color={theme.colors.link} />}
                compactText
                containerStyle={{ marginBottom: 4 }}
              />
            )}

            {/* Row 2: Shift Name & Shift Time on ONE single row below the user name */}
            <View style={styles.shiftContextRow}>
              <View style={styles.shiftBadgeWrap}>
                <Badge
                  variant={isStandby ? 'warning' : 'info'}
                  size="sm"
                  shape="pill"
                  label={mobileShiftBadgeLabel}
                />
              </View>
              <View style={styles.shiftTimeInline}>
                <Clock size={12} color={theme.colors.mute} />
                <Text
                  variant="mono"
                  numberOfLines={1}
                  style={{ color: theme.colors.mute, fontVariant: ['tabular-nums'] }}
                >
                  {isStandby ? '0h Idle Standby' : `${startTime} – ${endTime}`}
                </Text>
              </View>
            </View>

            {/* Row 3: Machine Selector with Rented Client pill directly above */}
            <View style={[styles.overrideMachineDivider, { borderTopColor: theme.colors.hairlineSoft }]}>
              <SearchableSelect
                label="Machine *"
                rightElement={
                  <View
                    testID="mobile-machine-rented-client-badge"
                    style={[
                      styles.rentedClientPill,
                      {
                        backgroundColor: effectiveClientName ? 'rgba(2, 132, 199, 0.12)' : theme.colors.hairlineSoft,
                        borderColor: effectiveClientName ? 'rgba(2, 132, 199, 0.28)' : theme.colors.hairline,
                      },
                    ]}
                  >
                    <Building2 size={11} color={effectiveClientName ? theme.colors.link : theme.colors.mute} />
                    <Text
                      variant="caption"
                      numberOfLines={1}
                      style={{
                        color: effectiveClientName ? theme.colors.link : theme.colors.mute,
                        flexShrink: 1,
                      }}
                    >
                      {effectiveClientName ? `Rented: ${effectiveClientName}` : 'Not Rented'}
                    </Text>
                  </View>
                }
                options={machineSelectOptions}
                value={activeTargetMachineId}
                onChange={(val) => {
                  if (val) {
                    setSelectedMachineId(val);
                    const chosen = fleetMachines.find((m) => m.id === val);
                    if (chosen) {
                      setSelectedClientId(chosen.client_id || null);
                      if (chosen.client_id) {
                        setClientShiftType(chosen.client_shift_type === 'variable' ? 'variable' : 'fixed');
                      } else {
                        setClientShiftType('fixed');
                        setShiftCodes([]);
                        setSelectedShiftCode(null);
                      }
                    }
                  }
                }}
                isLoading={loadingFleetMachines}
                placeholder={loadingFleetMachines ? 'Loading operational machines...' : 'Select machine...'}
                modalTitle="Select Machine"
                leftIcon={<Truck size={15} color={theme.colors.link} />}
                compactText
                error={machineOverlapCheck.hasOverlap ? 'Shift overlap conflict' : undefined}
                containerStyle={{ marginBottom: 0 }}
              />
            </View>
          </View>
        )}

        {/* Log Date Selector (Unrestricted CustomDatePicker for Manager+; 7-day strip otherwise) */}
        <View style={styles.inputGroup}>
          {canFullOverride ? (
            <CustomDatePicker
              label="Date"
              outerLabel="Select Date *"
              value={logDate}
              onChange={setLogDate}
              allowAnyPast={true}
              allowFutureDays={0}
              presentation="modal"
            />
          ) : (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text variant="label" style={[styles.fieldLabel, { color: theme.colors.ink, marginBottom: 0 }]}>Select Date *</Text>
                <Text variant="caption" style={{ color: theme.colors.link }}>Allowed: 7 days window</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingBottom: 2 }}>
                {pastDates.map((item) => {
                  const isSelected = item.str === logDate;
                  return (
                    <Touchable
                      key={item.str}
                      preset="card"
                      haptic="select"
                      onPress={() => setLogDate(item.str)}
                      style={[
                        styles.dateChip,
                        {
                          backgroundColor: isSelected ? theme.colors.primary : theme.colors.hairlineSoft,
                        },
                      ]}
                    >
                      <Text variant="label" style={{ color: isSelected ? theme.colors.onPrimary : theme.colors.ink }}>
                        {item.label}
                      </Text>
                      <Text variant="caption" style={[styles.dateChipSub, { color: isSelected ? 'rgba(255,255,255,0.85)' : theme.colors.mute }]}>
                        {item.subLabel}
                      </Text>
                    </Touchable>
                  );
                })}
              </ScrollView>
            </>
          )}
        </View>

        {/* Active Operator Selector for Supervisor when machine is unassigned */}
        {!canFullOverride && needsOperatorPicker && (
          <SearchableSelect
            label="Operating Personnel *"
            options={operatorOptions}
            value={selectedOperatorId}
            onChange={(val) => setSelectedOperatorId(val || '')}
            placeholder="Select active operator..."
            modalTitle="Select Operating Personnel"
            leftIcon={<User size={15} color={theme.colors.mute} />}
            containerStyle={{ marginBottom: 10 }}
          />
        )}

        {/* Client Selector for non-override roles (Manager+ gets rented client dynamically from Machine) */}
        {!canFullOverride && (
          <SearchableSelect
            label="Client / Customer Site"
            options={clientOptions}
            value={selectedClientId || ''}
            onChange={(val) => {
              const found = clients.find((c) => c.id === val);
              if (found) {
                handleSelectClient(found);
              } else {
                setSelectedClientId(val || null);
              }
            }}
            placeholder="Select assigned client..."
            modalTitle="Select Customer / Client"
            leftIcon={<Building2 size={15} color={theme.colors.mute} />}
            containerStyle={{ marginBottom: 14 }}
          />
        )}

        <Input
          label="Site Location / Address"
          placeholder="e.g. Jhajjar, Haryana"
          value={location}
          onChangeText={setLocation}
          name="site_location_input"
          id="site_location_input"
          autoComplete={Platform.OS === 'web' ? ('one-time-code' as any) : 'off'}
          textContentType="none"
          importantForAutofill="no"
          autoCorrect={false}
          spellCheck={false}
          aria-autocomplete="none"
        />

        {/* Meter Inputs */}
        <View style={[styles.rowInputs, windowWidth < 360 && styles.rowInputsStacked]}>
          <View style={windowWidth < 360 ? { width: '100%' } : { flex: 1, minWidth: 0 }}>
            <View style={styles.meterHeaderRow}>
              <Text variant="label" style={{ color: theme.colors.ink }}>
                Start Meter (hrs) *
              </Text>
              {hmrBounds?.min_start_meter !== null && hmrBounds?.min_start_meter !== undefined && (
                isPrivilegedCaller ? (
                  <Touchable
                    preset="button"
                    onPress={() => {
                      haptics.select();
                      setIsStartMeterLocked(!isStartMeterLocked);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={isStartMeterLocked ? 'Unlock Opening HMR' : 'Lock Opening HMR'}
                    style={[
                      styles.hmrLockChip,
                      {
                        backgroundColor: isStartMeterLocked ? theme.colors.canvasElevated : theme.colors.warning + '18',
                        borderColor: isStartMeterLocked ? theme.colors.hairline : theme.colors.warning,
                      },
                    ]}
                  >
                    {isStartMeterLocked ? (
                      <Lock size={10} color={theme.colors.mute} />
                    ) : (
                      <Unlock size={10} color={theme.colors.warning} />
                    )}
                    <Text
                      variant="mono"
                      style={{ color: isStartMeterLocked ? theme.colors.mute : theme.colors.warning }}
                    >
                      {isStartMeterLocked ? 'Locked' : 'Unlocked'}
                    </Text>
                  </Touchable>
                ) : (
                  isStartMeterLocked && (
                    <View
                      style={[
                        styles.hmrLockChip,
                        { backgroundColor: theme.colors.canvasElevated, borderColor: theme.colors.hairline },
                      ]}
                    >
                      <Lock size={10} color={theme.colors.mute} />
                      <Text variant="mono" style={{ color: theme.colors.mute }}>
                        Prev {Number(hmrBounds.min_start_meter).toFixed(1)}
                      </Text>
                    </View>
                  )
                )
              )}
            </View>
            <Input
              value={startMeter}
              onChangeText={handleStartMeterChange}
              editable={!isStartMeterLocked}
              keyboardType="numeric"
              inputMode="decimal"
              error={
                hasStartMeterIssue ||
                hmrValidation?.blockingCode === 'HMR_CONTINUITY_REGRESSION' ||
                hmrValidation?.blockingCode === 'HMR_CONTINUITY_MISMATCH'
              }
              name="start_meter_val"
              id="start_meter_val"
              autoComplete={Platform.OS === 'web' ? ('one-time-code' as any) : 'off'}
              textContentType="none"
              importantForAutofill="no"
              autoCorrect={false}
              spellCheck={false}
              aria-autocomplete="none"
            />
          </View>
          <View style={windowWidth < 360 ? { width: '100%' } : { flex: 1, minWidth: 0 }}>
            <View style={styles.meterHeaderRow}>
              <Text variant="label" style={{ color: theme.colors.ink }}>
                End Meter (hrs) *
              </Text>
              <Text variant="mono" style={{ color: theme.colors.mute }}>
                Min {startVal.toFixed(1)}
                {hmrBounds && !hmrBounds.has_legacy_chain_inversion && hmrBounds.max_end_meter != null
                  ? ` · Max ${Number(hmrBounds.max_end_meter).toFixed(1)}`
                  : ''}
              </Text>
            </View>
            <Input
              value={isStandby ? startMeter : endMeter}
              onChangeText={isStandby ? undefined : handleEndMeterChange}
              editable={!isStandby}
              placeholder={startTrimmed ? `> ${startVal.toFixed(1)}` : 'Enter End HMR'}
              keyboardType="numeric"
              inputMode="decimal"
              error={hasEndMeterIssue || hmrValidation?.blockingCode === 'HMR_NEXT_SHIFT_OVERLAP'}
              name="end_meter_val"
              id="end_meter_val"
              autoComplete={Platform.OS === 'web' ? ('one-time-code' as any) : 'off'}
              textContentType="none"
              importantForAutofill="no"
              autoCorrect={false}
              spellCheck={false}
              aria-autocomplete="none"
            />
          </View>
        </View>

        {/* Full-width responsive chronological continuity, zero-HMR confirmation & remarks */}
        <MobileHmrValidationBlock
          startMeter={startMeter}
          endMeter={isStandby ? startMeter : endMeter}
          bounds={hmrBounds}
          isStaffRole={isPrivilegedCaller}
          isStandby={isStandby}
          isBreakdown={isBreakdown}
          remarks={remarks}
          onRemarksChange={setRemarks}
          zeroHmrConfirmed={zeroHmrConfirmed}
          onZeroHmrConfirmChange={setZeroHmrConfirmed}
          serverError={submitError}
        />

        {/* Calculated Running Hours Box */}
        <View style={[styles.calcBox, { backgroundColor: theme.colors.hairlineSoft }]}>
          <Text variant="label" style={{ color: theme.colors.mute }}>
            {isStandby ? 'Full-Day Standby (0h):' : 'Calculated Running Hours:'}
          </Text>
          <Text variant="heading" style={[{ fontVariant: ['tabular-nums'], color: isStandby ? theme.colors.warning : theme.colors.link }]}>
            {runningHours.toFixed(1)} hrs
          </Text>
        </View>

        {/* Shift Section */}
        <View style={{ gap: 8, marginTop: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text variant="label" style={[styles.fieldLabel, { color: theme.colors.ink, marginBottom: 0 }]}>
                Shift
              </Text>
              {isVariableShift && (
                <Badge variant="info" size="sm" shape="pill" label="Variable Shift" />
              )}
            </View>
          </View>

          {isStandby ? (
            <View style={{ gap: 6, marginVertical: 4 }}>
              <Text variant="label" style={{ color: theme.colors.ink }}>
                Select Standby Reason *
              </Text>
              {STANDBY_REASONS.map((r) => {
                const isSelected = standbyReason === r.id;
                return (
                  <Touchable
                    key={r.id}
                    preset="card"
                    haptic="select"
                    onPress={() => {
                      haptics.select();
                      setStandbyReason(r.id);
                    }}
                    style={{
                      minHeight: 44,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      borderRadius: radiusNumeric.sm,
                      borderWidth: isSelected ? 1 : 0,
                      borderColor: isSelected ? theme.colors.warning : 'transparent',
                      backgroundColor: isSelected ? theme.colors.warning + '18' : theme.colors.hairlineSoft,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Text variant="body" weight={isSelected ? 'semibold' : 'regular'} style={{ color: theme.colors.ink }}>
                      {r.label}
                    </Text>
                    {isSelected && <CheckCircle2 size={16} color={theme.colors.warning} />}
                  </Touchable>
                );
              })}
            </View>
          ) : (
            <>
              {!isVariableShift && (
                <View style={{ marginVertical: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      Select Shift Slot *
                    </Text>
                  </View>
                  {loadingShifts && shiftCodes.length === 0 ? (
                    <View
                      style={{
                        paddingVertical: 14,
                        paddingHorizontal: 12,
                        borderRadius: radiusNumeric.sm,
                        borderWidth: 1,
                        borderColor: theme.colors.hairline,
                        backgroundColor: theme.colors.canvasElevated,
                      }}
                    >
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        Loading client shift slots...
                      </Text>
                    </View>
                  ) : shiftCodes.length > 0 ? (
                    <ShiftCardSelector
                      shiftCodes={shiftCodes}
                      selectedCode={selectedShiftCode || undefined}
                      onSelect={(s) => handleSelectShift(s)}
                      todayLoggedShiftCodes={todayLoggedCodes}
                      isConflicting={isShiftSlotConflicting}
                      allowedCodes={assignedShiftCodes}
                      isLocked={isOperatorShiftLocked}
                    />
                  ) : (
                    <View
                      style={{
                        paddingVertical: 10,
                        paddingHorizontal: 12,
                        borderRadius: radiusNumeric.sm,
                        borderWidth: 1,
                        borderStyle: 'dashed',
                        borderColor: theme.colors.hairline,
                        backgroundColor: theme.colors.canvasElevated,
                      }}
                    >
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        No fixed shifts have been created for this client yet. Create shifts in Client → Shifts.
                      </Text>
                    </View>
                  )}
                  {isOperatorShiftLocked && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6, gap: 6 }}>
                      <Lock size={12} color={theme.colors.mute} />
                      <Text variant="caption" style={{ color: theme.colors.mute, flex: 1 }}>
                        Locked to assigned shift ({assignedShiftCodes.join(', ')}) · {clientMachineType === 'variable' ? 'Variable Machine' : 'Fixed Machine'}
                      </Text>
                    </View>
                  )}
                </View>
              )}

              {latestTimeline?.latestLog && (
                <View style={{
                  padding: 10,
                  borderRadius: radiusNumeric.sm,
                  backgroundColor: 'rgba(14, 165, 233, 0.08)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                }}>
                  <Clock size={14} color={theme.colors.link} />
                  <Text variant="caption" style={{ color: theme.colors.ink, flex: 1 }}>
                    Handover from{' '}
                    <Text variant="mono">
                      {latestTimeline.formattedEndDate}, {latestTimeline.formattedEndTime}
                    </Text>
                  </Text>
                </View>
              )}

              {isVariableShift && (
                <View style={styles.rowInputs}>
                  <View style={{ flex: 1 }}>
                    <TimeInput
                      label="Start Time *"
                      required
                      value={startTime}
                      onChangeText={(val) => {
                        hasManualOvertimeRef.current = false;
                        setStartTime(val);
                      }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TimeInput
                      label="End Time *"
                      required
                      value={endTime}
                      onChangeText={(val) => {
                        hasManualOvertimeRef.current = false;
                        setEndTime(val);
                      }}
                      isInvalid={shiftStats.isFutureEnd}
                    />
                  </View>
                </View>
              )}

              {isVariableShift && (
                <View style={[styles.calcBox, { backgroundColor: theme.colors.hairlineSoft }]}>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    Regular: {shiftEstimate.regularHours.toFixed(1)}h • Daily OT (&gt;8h): {shiftEstimate.overtimeHours.toFixed(1)}h
                  </Text>
                  <Text variant="mono" style={{ color: theme.colors.link, fontVariant: ['tabular-nums'] }}>
                    {shiftEstimate.durationHours.toFixed(1)}h window
                  </Text>
                </View>
              )}

              {/* Unified Shift-Related Errors & Warnings Slot */}
              {(machineOverlapCheck.hasOverlap ||
                (!isVariableShift && !isStandby && isSelectedFixedShiftAlreadyLogged) ||
                sequencingError?.isInvalid ||
                !shiftStats.isValid ||
                (isVariableShift && Boolean(shiftEstimate.mechanicalWarning)) ||
                (!isVariableShift && !isStandby && isShiftUnassigned)) && (
                <View style={styles.hmrAlertsStack} accessibilityLiveRegion="polite">
                  {machineOverlapCheck.hasOverlap && machineOverlapCheck.errorMessage && (
                    <View
                      style={[
                        styles.hmrAlertBanner,
                        {
                          backgroundColor: theme.colors.error + '14',
                          borderColor: theme.colors.error + '50',
                        },
                      ]}
                    >
                      <AlertTriangle size={14} color={theme.colors.error} />
                      <Text variant="caption" weight="medium" style={{ color: theme.colors.error, flex: 1 }}>
                        {machineOverlapCheck.errorMessage}
                      </Text>
                    </View>
                  )}

                  {!isVariableShift && !isStandby && isSelectedFixedShiftAlreadyLogged && !machineOverlapCheck.hasOverlap && (
                    <View
                      style={[
                        styles.hmrAlertBanner,
                        {
                          backgroundColor: theme.colors.error + '14',
                          borderColor: theme.colors.error + '50',
                        },
                      ]}
                    >
                      <AlertTriangle size={14} color={theme.colors.error} />
                      <Text variant="caption" weight="medium" style={{ color: theme.colors.error, flex: 1 }}>
                        Shift {selectedShiftCode} already logged on {displayMachineCode || 'this machine'} ({logDate}).
                      </Text>
                    </View>
                  )}

                  {sequencingError?.isInvalid && (
                    <View
                      style={[
                        styles.hmrAlertBanner,
                        {
                          backgroundColor: theme.colors.error + '14',
                          borderColor: theme.colors.error + '50',
                          flexDirection: 'column',
                        },
                      ]}
                    >
                      <Text variant="caption" weight="medium" style={{ color: theme.colors.error }}>
                        {sequencingError.message}
                      </Text>
                      <Touchable
                        preset="button"
                        onPress={() => {
                          if (sequencingError.recommendedTime) setStartTime(sequencingError.recommendedTime);
                          if (sequencingError.recommendedDate) setLogDate(sequencingError.recommendedDate);
                        }}
                        style={{
                          minHeight: 44,
                          backgroundColor: theme.colors.error,
                          borderRadius: 8,
                          justifyContent: 'center',
                          alignItems: 'center',
                          paddingHorizontal: 12,
                          alignSelf: 'flex-start',
                        }}
                      >
                        <Text variant="label" style={{ color: '#ffffff' }}>
                          Align to {sequencingError.recommendedTime}
                        </Text>
                      </Touchable>
                    </View>
                  )}

                  {!shiftStats.isValid && !sequencingError?.isInvalid && (
                    <View
                      style={[
                        styles.hmrAlertBanner,
                        {
                          backgroundColor: shiftStats.isFutureEnd ? 'rgba(2, 132, 199, 0.10)' : theme.colors.error + '14',
                          borderColor: shiftStats.isFutureEnd ? 'rgba(2, 132, 199, 0.35)' : theme.colors.error + '50',
                        },
                      ]}
                    >
                      {shiftStats.isFutureEnd ? (
                        <Clock size={14} color={theme.colors.link} />
                      ) : (
                        <AlertTriangle size={14} color={theme.colors.error} />
                      )}
                      <Text
                        variant="caption"
                        weight="medium"
                        style={{
                          color: shiftStats.isFutureEnd ? theme.colors.link : theme.colors.error,
                          flex: 1,
                        }}
                      >
                        {shiftStats.isFutureEnd
                          ? `Shift in progress · ends at ${formatTo12Hour(endTime) || endTime}.`
                          : (shiftStats.errorMessage || 'Shift end time must be after start time.')}
                      </Text>
                    </View>
                  )}

                  {isVariableShift && shiftEstimate.mechanicalWarning && (
                    <View
                      style={[
                        styles.hmrAlertBanner,
                        {
                          backgroundColor: 'rgba(245, 158, 11, 0.10)',
                          borderColor: 'rgba(245, 158, 11, 0.35)',
                        },
                      ]}
                    >
                      <AlertTriangle size={14} color={theme.colors.warning} />
                      <Text variant="caption" weight="medium" style={{ color: theme.colors.warning, flex: 1 }}>
                        {shiftEstimate.mechanicalWarning}
                      </Text>
                    </View>
                  )}

                  {!isVariableShift &&
                    !isStandby &&
                    isShiftUnassigned &&
                    !isSelectedFixedShiftAlreadyLogged &&
                    !machineOverlapCheck.hasOverlap && (
                      <View
                        style={[
                          styles.hmrAlertBanner,
                          {
                            backgroundColor: 'rgba(245, 158, 11, 0.10)',
                            borderColor: 'rgba(245, 158, 11, 0.35)',
                          },
                        ]}
                      >
                        <AlertTriangle size={14} color={theme.colors.warning} />
                        <Text variant="caption" style={{ color: theme.colors.warning, flex: 1 }}>
                          <Text variant="caption" weight="semibold" style={{ color: theme.colors.warning }}>
                            Shift Override:{' '}
                          </Text>
                          {formatShiftOverrideWarning({
                            selectedShiftCode,
                            assignedShiftCodes,
                            logDate,
                          })}
                        </Text>
                      </View>
                    )}
                </View>
              )}

              {isVariableShift && (canFullOverride || isPrivilegedCaller) && (
                <Input
                  label={
                    <View
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                        <Clock size={14} color={theme.colors.link} />
                        <Text variant="label" weight="semibold" numberOfLines={1} style={{ color: theme.colors.ink }}>
                          Overtime Hours
                        </Text>
                      </View>
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {canFullOverride ? 'Optional (0–16 hrs)' : 'Auto (>8h daily)'}
                      </Text>
                    </View>
                  }
                  placeholder="0"
                  value={canFullOverride ? overtimeHours : shiftEstimate.overtimeHours.toFixed(1)}
                  editable={canFullOverride}
                  onChangeText={
                    canFullOverride
                      ? (val) => {
                          hasManualOvertimeRef.current = true;
                          setOvertimeHours(val);
                        }
                      : undefined
                  }
                  keyboardType="numeric"
                  inputMode="decimal"
                  name="overtime_hours_input"
                  id="overtime_hours_input"
                  autoComplete={Platform.OS === 'web' ? ('one-time-code' as any) : 'off'}
                  textContentType="none"
                  importantForAutofill="no"
                  autoCorrect={false}
                  spellCheck={false}
                  aria-autocomplete="none"
                  style={monoTypeStyle}
                />
              )}

              <View
                style={[
                  styles.breakdownRow,
                  {
                    backgroundColor: isBreakdown ? theme.colors.error + '10' : theme.colors.hairlineSoft,
                    borderWidth: isBreakdown ? 1 : 0,
                    borderColor: isBreakdown ? theme.colors.error + '35' : 'transparent',
                  },
                ]}
              >
                <View style={styles.breakdownLeft}>
                  <AlertTriangle size={16} color={isBreakdown ? theme.colors.error : theme.colors.mute} />
                  <View>
                    <Text variant="subheading" style={{ color: theme.colors.ink }}>Equipment Breakdown</Text>
                    <Text variant="caption" style={[styles.breakdownDesc, { color: theme.colors.mute }]}>Did any machine stoppage occur?</Text>
                  </View>
                </View>
                <Switch
                  value={isBreakdown}
                  onValueChange={(val) => {
                    setIsBreakdown(val);
                    if (!val) setRemarks('');
                  }}
                  trackColor={{ false: theme.colors.hairline, true: theme.colors.error }}
                />
              </View>

              <MotionCollapsible expanded={isBreakdown} maxHeight={440}>
                <View style={{
                  gap: 8,
                  marginVertical: 4,
                  paddingTop: 10,
                  borderTopWidth: 1,
                  borderTopColor: theme.colors.error + '25',
                }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' }}>
                    <View style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: radiusNumeric.sm,
                      backgroundColor: theme.colors.error + '14',
                    }}>
                      <Clock size={12} color={theme.colors.error} />
                      <Text variant="mono" style={{ color: theme.colors.error, fontVariant: ['tabular-nums'] }}>
                        Duration: {breakdownStats?.isValid ? (breakdownStats.hours > 0 ? `${breakdownStats.durationFormatted} (${breakdownStats.totalMinutes} min)` : breakdownStats.durationFormatted) : '0 min'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.rowInputs}>
                    <View style={{ flex: 1 }}>
                      <TimeInput
                        label="Breakdown Start *"
                        required
                        value={breakdownStartTime}
                        onChangeText={setBreakdownStartTime}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <TimeInput
                        label="Breakdown End *"
                        required
                        value={breakdownEndTime}
                        onChangeText={setBreakdownEndTime}
                      />
                    </View>
                  </View>

                  {breakdownStats && !breakdownStats.isValid && (
                    <View style={[styles.alertBox, {
                      backgroundColor: theme.colors.warning + '14',
                      borderWidth: 0,
                      padding: 10,
                      borderRadius: radiusNumeric.sm,
                    }]}>
                      <Text variant="caption" style={{ color: theme.colors.warning }}>
                        {breakdownStats.errorMessage || 'Invalid breakdown timing.'}
                      </Text>
                    </View>
                  )}

                  <Input
                    label="Remarks (Optional)"
                    placeholder="Optional remark (leave empty if none)..."
                    value={remarks}
                    onChangeText={setRemarks}
                    multiline
                    name="shift_remarks_input"
                    id="shift_remarks_input"
                    autoComplete={Platform.OS === 'web' ? ('one-time-code' as any) : 'off'}
                    textContentType="none"
                    importantForAutofill="no"
                    autoCorrect={false}
                    spellCheck={false}
                    aria-autocomplete="none"
                  />
                </View>
              </MotionCollapsible>
            </>
          )}
        </View>
      </ScrollView>

      {/* Footer Actions */}
      <View style={[styles.footer, { borderTopColor: theme.colors.hairline, backgroundColor: theme.colors.canvasElevated }]}>
        <Button
          label="Cancel"
          onPress={onClose}
          variant="outline"
          size="md"
          style={{ flex: 1, minHeight: 44 }}
        />
        <Button
          label={isEditMode ? 'Save Changes' : 'Submit'}
          onPress={handleSubmit}
          isLoading={isSubmitting}
          disabled={Boolean(
            (activeLogId && !canFullOverride) ||
            machineOverlapCheck.hasOverlap ||
            isSelectedFixedShiftAlreadyLogged ||
            hasStartMeterIssue ||
            hasEndMeterIssue ||
            (!isStandby && !endTrimmed) ||
            hmrValidation?.isValid === false ||
            (Boolean(
              isZeroRunningHoursEntry({
                startMeter: startVal,
                endMeter: isStandby ? startVal : endVal,
                isStandby,
                isBreakdown,
              })
            ) && !zeroHmrConfirmed) ||
            (canFullOverride && !effectiveOperatorIdUi)
          )}
          variant="primary"
          size="md"
          style={{ flex: 1, minHeight: 44 }}
        />
      </View>
    </AppModal>
  );
};

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.lg,
    paddingVertical: spacingNumeric.md,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.sm,
    flex: 1,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: radiusNumeric.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    marginTop: 1,
  },
  closeBtn: {
    padding: 4,
  },
  alertBox: {
    padding: spacingNumeric.sm,
    marginHorizontal: spacingNumeric.lg,
    marginTop: spacingNumeric.sm,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  formScroll: {
    paddingHorizontal: spacingNumeric.lg,
    paddingVertical: spacingNumeric.sm,
  },
  formScrollDialog: {
    flexShrink: 1,
  },
  dialogPanelOverride: {
    width: '100%',
  },
  inputGroup: {
    marginBottom: spacingNumeric.xs,
  },
  fieldLabel: {
    marginBottom: 6,
  },
  dateChip: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radiusNumeric.md,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 68,
  },
  dateChipSub: {
    marginTop: 1,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  rowInputsStacked: {
    flexDirection: 'column',
  },
  hmrAlertsStack: {
    gap: 6,
    width: '100%',
    marginTop: 4,
  },
  hmrAlertBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
    width: '100%',
  },
  meterHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    marginBottom: 4,
    minHeight: 28,
  },
  hmrLockChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    minHeight: 26,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
  },
  calcBox: {
    padding: 12,
    borderRadius: radiusNumeric.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 4,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: radiusNumeric.md,
    marginVertical: 4,
  },
  breakdownLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  breakdownDesc: {
    marginTop: 1,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacingNumeric.lg,
    paddingVertical: spacingNumeric.md,
    borderTopWidth: 1,
  },
  overrideContextCard: {
    padding: 12,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    gap: 10,
    marginBottom: 4,
  },
  staticOperatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minWidth: 0,
  },
  staticOperatorLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  shiftContextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  shiftBadgeWrap: {
    flexShrink: 1,
    minWidth: 0,
    alignItems: 'flex-start',
  },
  shiftTimeInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  overrideMachineDivider: {
    paddingTop: 10,
    borderTopWidth: 1,
  },
  rentedClientPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 9999,
    borderWidth: 1,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
});

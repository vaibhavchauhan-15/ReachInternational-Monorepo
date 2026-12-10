import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Button, Input, TimeInput, useTheme, SearchableSelect, type SelectOption, ShiftCardSelector, Text, useTypeStyle, Touchable, AppModal, Switch, showToast } from '../ui';
import { haptics } from '@/lib/haptics';
import { supabase } from '../../lib/supabase';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { X, Check, ChevronDown, Clock, AlertTriangle, User, CheckCircle2, Building2, Lock, Truck } from '../ui/icon';
import { validateMobileClipboardInput } from '../../lib/security/clipboard';
import { HmrSchema, CreateHourLogSchema } from '@reachinternational/validation';
import { isAdminRole } from '@reachinternational/permissions';
import {
  computeShiftTiming,
  computeBreakdownDuration,
  findLatestMachineLogTimeline,
  formatTo12Hour,
  parseProfileShiftTime,
  formatDate,
  addDaysToDateStr,
  getISTDateString,
  resolveDefaultOperatorShift,
  getShiftSubtitle,
  parseOperationalErrorMessage,
  estimateShiftHoursAndOvertime,
  isShiftCodeEqual,
  checkCandidateMachineShiftOverlap,
  type ShiftLogOverlapCandidate,
  STANDBY_REASONS,
  DEFAULT_STANDBY_REASON,
} from '@reachinternational/utils';
import { useNetworkStatus } from '../../lib/offline/useNetworkStatus';
import { offlineQueueManager } from '../../lib/offline/OfflineQueueManager';
import { notifyLogEntryCreated, notifyMachineStatusChanged, notifyAssistedShiftLogged } from '../../lib/notifications';

export interface MeterLogModalProps {
  visible: boolean;
  onClose: () => void;
  machineId?: string;
  machineCode?: string;
  model?: string;
  serialNumber?: string;
  onSubmit?: (log?: any) => void;
  existingLog?: any;
  editingLogId?: string;
  targetOperatorId?: string;
  targetOperatorName?: string;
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
  machineId = '',
  machineCode = '',
  model = '',
  serialNumber = '',
  onSubmit,
  existingLog,
  editingLogId,
  targetOperatorId,
  targetOperatorName,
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
  const { isOffline } = useNetworkStatus();
  const monoTypeStyle = useTypeStyle('mono');

  const isAdmin = isAdminRole(currentUserRole);
  const activeLogId: string | null = existingLog?.id || editingLogId || null;
  const isEditMode = Boolean(isAdmin && activeLogId);

  const [selectedMachineId, setSelectedMachineId] = useState<string>(() => machineId || existingLog?.machine_id || '');
  const [fleetMachines, setFleetMachines] = useState<Array<{
    id: string;
    machine_id: string;
    model?: string | null;
    serial_number?: string | null;
    status?: string | null;
    health_status?: string | null;
    client_id?: string | null;
    client_name?: string | null;
    client_shift_type?: 'fixed' | 'variable';
  }>>([]);
  const [overlapMachineLogs, setOverlapMachineLogs] = useState<ShiftLogOverlapCandidate[]>([]);
  const [overlapOperatorLogs, setOverlapOperatorLogs] = useState<ShiftLogOverlapCandidate[]>([]);

  const activeTargetMachineId = isEditMode && selectedMachineId ? selectedMachineId : machineId;
  const activeFleetMachine = React.useMemo(
    () => fleetMachines.find((m) => m.id === activeTargetMachineId) || null,
    [fleetMachines, activeTargetMachineId]
  );
  const displayMachineCode = activeFleetMachine?.machine_id || machineCode;
  const displayModel = activeFleetMachine?.model ?? model;
  const displaySerialNumber = activeFleetMachine?.serial_number ?? serialNumber;

  const [logDate, setLogDate] = useState(() => getISTDateString());
  const [startMeter, setStartMeter] = useState('0');
  const [endMeter, setEndMeter] = useState('0');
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

  const isPrivilegedCaller = ['super_admin', 'admin', 'manager', 'supervisor', 'site_supervisor'].includes(
    (currentUserRole || '').toLowerCase().trim().replace(/[\s-]/g, '_')
  );
  const needsOperatorPicker = Boolean(!isEditMode && isPrivilegedCaller && !targetOperatorId && !existingLog?.operator_id);
  const [selectedOperatorId, setSelectedOperatorId] = useState<string>('');
  const [hydratedOperatorId, setHydratedOperatorId] = useState<string>('');
  const [operatorList, setOperatorList] = useState<Array<{ id: string; full_name: string; employee_id?: string | null }>>([]);
  const isAssistedMode = Boolean(isPrivilegedCaller && (targetOperatorId || selectedOperatorId || needsOperatorPicker));

  useEffect(() => {
    if (visible) {
      setSelectedMachineId(machineId || existingLog?.machine_id || '');
      setHydratedOperatorId(existingLog?.operator_id || targetOperatorId || '');
    }
  }, [visible, machineId, existingLog?.machine_id, existingLog?.operator_id, targetOperatorId]);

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
      if (bkd && existingLog.remarks) {
        setRemarks(existingLog.remarks.replace(/\[Breakdown Duration:\s*[^\]]+\]\s*/gi, '').trim());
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
        if (data.operator_id) setHydratedOperatorId(data.operator_id);
        if (data.client_id) setSelectedClientId(data.client_id);
        if (data.log_date) setLogDate(String(data.log_date).split('T')[0]);
        if (data.start_meter != null) setStartMeter(String(data.start_meter));
        if (data.end_meter != null) setEndMeter(String(data.end_meter));
        if (data.start_time) setStartTime(formatTo12Hour(data.start_time) || data.start_time);
        if (data.end_time) setEndTime(formatTo12Hour(data.end_time) || data.end_time);
        if (data.overtime_hours != null) setOvertimeHours(String(data.overtime_hours));
        if (data.location) setLocation(data.location);
        const bkd = Boolean(data.is_breakdown);
        setIsBreakdown(bkd);
        if (data.breakdown_start_time) {
          setBreakdownStartTime(formatTo12Hour(data.breakdown_start_time) || data.breakdown_start_time);
        }
        if (data.breakdown_end_time) {
          setBreakdownEndTime(formatTo12Hour(data.breakdown_end_time) || data.breakdown_end_time);
        }
        if (bkd && data.remarks) {
          setRemarks(String(data.remarks).replace(/\[Breakdown Duration:\s*[^\]]+\]\s*/gi, '').trim());
        } else {
          setRemarks('');
        }
        if (data.shift_code) setSelectedShiftCode(data.shift_code);
      } catch {
        // Initial monitor row fields remain intact
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, isEditMode, activeLogId]);

  useEffect(() => {
    if (!visible || !isEditMode) {
      setFleetMachines([]);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const { data } = await supabase
          .from('machines')
          .select('id, machine_id, model, serial_number, status, health_status, client_id, client:clients!machines_client_id_fkey(id, company_name, shift_type)')
          .not('status', 'in', '("decommissioned","scrapped")')
          .order('machine_id', { ascending: true });
        if (!active || !data) return;
        setFleetMachines(
          (data as any[]).map((m) => {
            const cl = Array.isArray(m.client) ? m.client[0] : m.client;
            return {
              id: m.id,
              machine_id: m.machine_id,
              model: m.model,
              serial_number: m.serial_number,
              status: m.status,
              health_status: m.health_status,
              client_id: m.client_id,
              client_name: cl?.company_name || null,
              client_shift_type: cl?.shift_type === 'variable' ? 'variable' : 'fixed',
            };
          })
        );
      } catch {
        if (active) setFleetMachines([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [visible, isEditMode]);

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
  }, [visible, needsOperatorPicker]);

  const operatorOptions = React.useMemo<SelectOption[]>(() => {
    return operatorList.map((op) => ({
      value: op.id,
      label: op.full_name,
      code: op.employee_id || undefined,
    }));
  }, [operatorList]);

  const resolvedOperatorDisplayName = React.useMemo(() => {
    if (targetOperatorName && targetOperatorName !== 'Unassigned') return targetOperatorName;
    const picked = operatorList.find((o) => o.id === selectedOperatorId);
    return picked?.full_name || targetOperatorName || '';
  }, [targetOperatorName, operatorList, selectedOperatorId]);

  const breakdownStats = React.useMemo(() => {
    if (isStandby || !isBreakdown) return null;
    return computeBreakdownDuration(breakdownStartTime, breakdownEndTime);
  }, [isStandby, isBreakdown, breakdownStartTime, breakdownEndTime]);

  const pastDates = React.useMemo(() => {
    const dates = [];
    const now = new Date();
    for (let i = 0; i <= 7; i++) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const str = getISTDateString(d);
      const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
      const dayNum = d.getDate();
      const monthShort = d.toLocaleDateString('en-US', { month: 'short' });
      dates.push({
        str,
        label: i === 0 ? 'Today' : i === 1 ? 'Yesterday' : `${i}d ago`,
        subLabel: `${weekday}, ${dayNum} ${monthShort}`,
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
  const [selectedShiftCode, setSelectedShiftCode] = useState<string | null>(null);
  const [assignedShiftCodes, setAssignedShiftCodes] = useState<string[]>(() => initialAssignedShiftCodes || []);
  const [assignedShiftRecords, setAssignedShiftRecords] = useState<Array<{ id: string; shift_code: string | null }>>([]);
  const [todayLoggedCodes, setTodayLoggedCodes] = useState<string[]>([]);
  const [todayLogs, setTodayLogs] = useState<Array<{ id: string; shift_code: string; start_meter?: number; end_meter: number; running_hours: number; is_standby?: boolean; end_time?: string | null }>>([]);
  const [hasStandbyToday, setHasStandbyToday] = useState(false);
  const isOperatorShiftLocked = Boolean(!isPrivilegedCaller && !isVariableShift && assignedShiftCodes.length > 0);

  const fetchTodayLogs = async (mId?: string, dateOverride?: string): Promise<string[]> => {
    const activeMachine = mId || activeTargetMachineId;
    const targetDateStr = dateOverride || logDate || getISTDateString();
    if (!activeMachine) return [];

    try {
      const prevDateStr = addDaysToDateStr(targetDateStr, -1);
      const nextDateStr = addDaysToDateStr(targetDateStr, 1);
      const effectiveOpForOverlap =
        hydratedOperatorId || targetOperatorId || selectedOperatorId || undefined;

      const [windowRes, opRes] = await Promise.all([
        supabase
          .from('machine_hour_logs')
          .select('id, machine_id, shift_code, start_meter, end_meter, running_hours, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date, replaces_log_id')
          .eq('machine_id', activeMachine)
          .gte('log_date', prevDateStr)
          .lte('log_date', nextDateStr)
          .order('start_time', { ascending: true }),
        effectiveOpForOverlap
          ? supabase
              .from('machine_hour_logs')
              .select('id, machine_id, shift_code, start_time, end_time, start_datetime, end_datetime, ot_basis, is_standby, log_date, machine:machines(machine_id)')
              .eq('operator_id', effectiveOpForOverlap)
              .neq('machine_id', activeMachine)
              .gte('log_date', prevDateStr)
              .lte('log_date', nextDateStr)
          : Promise.resolve({ data: [] }),
      ]);

      const windowRows = (windowRes.data || []) as any[];
      const opRows = (opRes.data || []) as any[];
      const ids = Array.from(new Set([...windowRows.map((r) => r.id), ...opRows.map((r) => r.id)]));

      let rejectedIds = new Set<string>();
      let replacedIds = new Set<string>();
      if (ids.length > 0) {
        const [revRes, repRes] = await Promise.all([
          supabase.from('machine_log_reviews').select('log_id').in('log_id', ids).eq('status', 'rejected'),
          supabase.from('machine_hour_logs').select('replaces_log_id').in('replaces_log_id', ids),
        ]);
        rejectedIds = new Set((revRes.data || []).map((r: any) => r.log_id));
        replacedIds = new Set((repRes.data || []).map((r: any) => r.replaces_log_id).filter(Boolean));
      }

      const validWindowRows = windowRows.filter(
        (r) => r.id !== activeLogId && !rejectedIds.has(r.id) && !replacedIds.has(r.id)
      );
      const validOpRows = opRows
        .filter((r) => r.id !== activeLogId && !rejectedIds.has(r.id) && !replacedIds.has(r.id))
        .map((r) => ({
          ...r,
          machine_code: Array.isArray(r.machine) ? r.machine[0]?.machine_id : r.machine?.machine_id,
        }));

      setOverlapMachineLogs(validWindowRows);
      setOverlapOperatorLogs(validOpRows);

      const validDayRows = validWindowRows.filter(
        (r) => String(r.log_date || '').split('T')[0] === targetDateStr
      );

      const codes = validDayRows
        .filter((d) => !d.is_standby && d.shift_code)
        .map((d) => String(d.shift_code));
      setTodayLoggedCodes(codes);
      setTodayLogs(validDayRows as any);
      setHasStandbyToday(validDayRows.some((d) => d.is_standby === true));
      return codes;
    } catch {
      // Non-blocking fallback
    }
    return [];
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

  const fetchShiftCodes = async (cId: string, currentAssignedCodes?: string[], currentLoggedCodes?: string[]) => {
    try {
      const { data: clientRow } = await supabase
        .from('clients')
        .select('shift_type, machine_type')
        .eq('id', cId)
        .maybeSingle();

      const resolvedType: 'fixed' | 'variable' =
        clientRow?.shift_type === 'variable' ? 'variable' : 'fixed';
      setClientShiftType(resolvedType);
      setClientMachineType(clientRow?.machine_type === 'variable' ? 'variable' : 'fixed');

      if (resolvedType === 'variable') {
        setShiftCodes([]);
        setSelectedShiftCode(null);
        return;
      }

      const { data } = await supabase
        .from('client_shift_codes')
        .select('id, client_id, code, name, start_time, end_time, crosses_midnight, scheduled_minutes, normal_minutes, display_order, is_active')
        .eq('client_id', cId)
        .eq('is_active', true)
        .order('display_order', { ascending: true })
        .order('code', { ascending: true });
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
        if (target) {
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
        setShiftCodes([]);
      }
    } catch {
      // Non-blocking fallback
    }
  };

  const fetchMachineDeployment = async () => {
    if (!activeTargetMachineId) return;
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
      if (!error && data?.client_id && data.client_id !== selectedClientId) {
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
    }
  }, [selectedClientId]);

  useEffect(() => {
    if (!visible || !activeTargetMachineId) return;
    fetchTodayLogs(activeTargetMachineId, logDate);
    fetchAssignedShifts(activeTargetMachineId, hydratedOperatorId || targetOperatorId || selectedOperatorId, logDate);
  }, [visible, activeTargetMachineId, logDate, hydratedOperatorId, targetOperatorId, selectedOperatorId]);

  useEffect(() => {
    if (!visible || !activeTargetMachineId) return;

    Promise.all([
      fetchAssignedShifts(activeTargetMachineId, hydratedOperatorId || targetOperatorId || selectedOperatorId, logDate),
      fetchTodayLogs(activeTargetMachineId, logDate),
    ]).then(([codes, loggedCodes]) => {
      if (selectedClientId) {
        fetchShiftCodes(selectedClientId, codes, loggedCodes);
      }
    });
    fetchMachineDeployment();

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
          fetchTodayLogs(activeTargetMachineId, logDate);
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
    setSelectedShiftCode(shift.code);
    const s = formatTo12Hour(shift.start_time) || shift.start_time;
    const e = formatTo12Hour(shift.end_time) || shift.end_time;
    if (s) setStartTime(s);
    if (e) setEndTime(e);
    const defaultOt = shift.default_ot_minutes ? String(shift.default_ot_minutes / 60) : '0';
    setOvertimeHours(defaultOt);

    if (todayLogs.length > 0) {
      const highestEndMeter = Math.max(...todayLogs.map((l) => Number(l.end_meter) || 0));
      if (highestEndMeter > 0) {
        setStartMeter(String(highestEndMeter));
        setEndMeter(String(highestEndMeter));
      }
    }
  };

  const [latestTimeline, setLatestTimeline] = useState<{
    latestLog: any | null;
    endDateTime: Date | null;
    formattedEndTime: string;
    formattedEndDate: string;
  } | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef<boolean>(false);

  const reportError = (msg: string, title = 'Check Shift Details') => {
    if (msg) {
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
      const initSt = (existingLog as any)?.client_shift_type || initialClientShiftType || 'fixed';
      setClientShiftType(initSt);
      setIsStandby(false);
      setStandbyReason(DEFAULT_STANDBY_REASON);
      setSelectedOperatorId('');
      if (initSt === 'variable') {
        setShiftCodes([]);
        setSelectedShiftCode(null);
      } else if (initialShiftCode) {
        setSelectedShiftCode(initialShiftCode);
      }
      if (initialLogDate) setLogDate(initialLogDate);
      if (initialClientId) setSelectedClientId(initialClientId);
      if (initialStartMeter !== undefined && initialStartMeter !== null && initialStartMeter !== '') {
        const smStr = String(initialStartMeter);
        setStartMeter(smStr);
        setEndMeter(smStr);
      }
      fetchTargetUserShift();
      fetchClients();
      if (machineId && !isEditMode) {
        fetchLatestMachineLog();
      } else {
        setLatestTimeline(null);
      }
    }
  }, [visible, machineId, targetOperatorId, initialLogDate, initialShiftCode, initialClientId, initialClientShiftType, initialStartMeter]);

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

  const fetchLatestMachineLog = async () => {
    try {
      const { data } = await supabase
        .from('machine_hour_logs')
        .select('id, machine_id, log_date, end_date, start_time, end_time, start_datetime, end_datetime, end_meter, location, client_id, is_standby')
        .eq('machine_id', machineId)
        .order('log_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(8);

      if (data && data.length > 0) {
        const ids = data.map((d: any) => d.id);
        const [revRes, repRes] = await Promise.all([
          supabase.from('machine_log_reviews').select('log_id').in('log_id', ids).eq('status', 'rejected'),
          supabase.from('machine_hour_logs').select('replaces_log_id').in('replaces_log_id', ids),
        ]);
        const rejectedIds = new Set((revRes.data || []).map((r: any) => r.log_id));
        const replacedIds = new Set((repRes.data || []).map((r: any) => r.replaces_log_id).filter(Boolean));
        const validData = data.filter((d: any) => !rejectedIds.has(d.id) && !replacedIds.has(d.id) && !d.is_standby);

        if (validData.length > 0) {
          const timeline = findLatestMachineLogTimeline(validData, machineId);
          setLatestTimeline(timeline);
          const hasInitMeter = initialStartMeter !== undefined && initialStartMeter !== null && initialStartMeter !== '';
          if (!hasInitMeter && timeline.latestLog?.end_meter != null) {
            setStartMeter(String(timeline.latestLog.end_meter));
            setEndMeter(String(timeline.latestLog.end_meter));
          }
          if (timeline.latestLog?.location && !location) setLocation(timeline.latestLog.location);
          if (!initialClientId && timeline.latestLog?.client_id) setSelectedClientId(timeline.latestLog.client_id);
        }
      }
    } catch {
      // Ignore if no prior log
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
    const res = validateMobileClipboardInput(val, HmrSchema);
    setStartMeter(res.sanitizedValue);
    if (isStandby) {
      setEndMeter(res.sanitizedValue);
    }
  };

  const handleEndMeterChange = (val: string) => {
    const res = validateMobileClipboardInput(val, HmrSchema);
    setEndMeter(res.sanitizedValue);
  };

  const startVal = parseFloat(startMeter) || 0;
  const endVal = isStandby ? startVal : (parseFloat(endMeter) || 0);
  const runningHours = isStandby ? 0 : Math.max(0, endVal - startVal);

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

  const handleSubmit = async () => {
    if (submittingRef.current || isSubmitting) return;

    if (activeLogId && !isAdmin) {
      reportError('Only admins can edit submitted shift logs.', 'Admin Access Required');
      return;
    }

    if (!startMeter.trim()) {
      reportError('Enter a valid start meter reading.', 'Start Meter Required');
      return;
    }
    const parsedStart = parseFloat(startMeter);
    if (isNaN(parsedStart) || parsedStart < 0) {
      reportError('Meter readings cannot be negative.', 'Meter Reading Error');
      return;
    }

    const parsedEnd = isStandby ? parsedStart : parseFloat(endMeter);
    if (!isStandby) {
      if (!endMeter.trim()) {
        reportError('Enter a valid end meter reading.', 'End Meter Required');
        return;
      }
      if (isNaN(parsedEnd) || parsedEnd < 0) {
        reportError('Meter readings cannot be negative.', 'Meter Reading Error');
        return;
      }
      if (parsedEnd < parsedStart) {
        reportError(`End meter cannot be lower than start meter (${parsedStart.toFixed(1)}).`, 'Meter Reading Error');
        return;
      }
      if (parsedEnd - parsedStart > 24) {
        reportError('A single shift cannot exceed 24 hours.', 'Too Many Hours');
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

    if (needsOperatorPicker && !selectedOperatorId) {
      reportError('Select the operator for this shift.', 'Select an Operator');
      submittingRef.current = false;
      setIsSubmitting(false);
      return;
    }

    const effectiveOperatorId = targetOperatorId || (needsOperatorPicker ? selectedOperatorId : userId);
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

      let remarksPayload = isBreakdown ? remarks.trim() : '';

      const effectiveDate = shiftStats.resolvedStartDate || logDate;
      const effectiveShift = isVariableShift ? 'var' : (selectedShiftCode || 'S1');

      if (isEditMode && activeLogId) {
        if (isOffline) {
          reportError('Shift edits require an active internet connection to check machine availability.', 'Internet Required');
          submittingRef.current = false;
          setIsSubmitting(false);
          return;
        }

        const effectiveOvertime = isVariableShift ? shiftEstimate.overtimeHours : shiftStats.overtimeHours;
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

      const idempotencyKey = isStandby
        ? `ihl_m_${machineId || 'unknown'}_${effectiveOperatorId || 'unknown'}_${effectiveDate}_standby`
        : isVariableShift
        ? `ihl_m_${machineId || 'unknown'}_${effectiveOperatorId || 'unknown'}_${effectiveDate}_var_${startTime.replace(/\s+/g, '')}_${endTime.replace(/\s+/g, '')}`
        : `ihl_m_${machineId || 'unknown'}_${effectiveOperatorId || 'unknown'}_${effectiveDate}_${effectiveShift}`;

      const effectiveOvertime = isStandby
        ? 0
        : isVariableShift
        ? shiftEstimate.overtimeHours
        : shiftStats.overtimeHours;

      const matchedAssignment = isVariableShift
        ? assignedShiftRecords[0]
        : assignedShiftRecords.find((r) => isShiftCodeEqual(r.shift_code, effectiveShiftCode));
      const effectiveAssignmentId = matchedAssignment?.id || null;

      logPayload = {
        assignment_id: effectiveAssignmentId,
        machine_id: machineId || null,
        machine_code: machineCode || 'Equipment',
        model: model || '',
        serial_number: serialNumber || '',
        client_id: selectedClientId || null,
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
          machineCode: displayMachineCode,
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
          machineId,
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
        notifyLogEntryCreated(machineCode || 'Machine', runningHours, effectiveOvertime);
        if (!isStandby && isBreakdown) {
          notifyMachineStatusChanged(machineCode || 'Machine', 'breakdown');
        }
        reportSuccess('Working Offline', 'Shift log queued locally for auto-sync.');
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
        }, 800);
        return;
      }

      let rpcSucceeded = false;
      try {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('submit_operator_hour_log_atomic', {
          p_machine_id: machineId,
          p_operator_id: effectiveOperatorId,
          p_client_id: selectedClientId || null,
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
        notifyAssistedShiftLogged(resolvedOperatorDisplayName, machineCode || 'Equipment', runningHours);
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
                    body: `${currentUserName || 'A manager/admin'} recorded your shift on equipment ${machineCode || 'Equipment'} (${runningHours}h).`,
                    operatorId: effectiveOperatorId,
                    machineCode: machineCode || 'Equipment',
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
        notifyLogEntryCreated(machineCode || 'Machine', runningHours, effectiveOvertime);
      }
      if (!isStandby && isBreakdown) {
        notifyMachineStatusChanged(machineCode || 'Machine', 'breakdown');
      }

      try {
        const rosterChannel = supabase.channel('operations-roster');
        rosterChannel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            rosterChannel.send({
              type: 'broadcast',
              event: 'log_entered',
              payload: {
                machineId,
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
        machine: {
          machine_id: machineCode || '',
          model: model || '',
          serial_number: serialNumber || '',
        },
      };

      reportSuccess(
        isStandby ? 'Standby Recorded' : 'Daily Machine Log Recorded',
        isStandby
          ? `Marked ${machineCode || 'Machine'} on standby for ${formatDate(effectiveDate)}.`
          : `Logged ${runningHours} running hours for ${machineCode || 'Machine'}.`
      );
      setTimeout(() => {
        if (onSubmit) onSubmit(submittedLogRecord);
        onClose();
      }, 500);
    } catch (err: any) {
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
        } catch (queueErr) {
          console.warn('[MeterLogModal] Fallback enqueue failed:', queueErr);
        }
      }

      const parsedErr = parseOperationalErrorMessage(err, {
        logDate: isStandby ? logDate : (shiftStats.resolvedStartDate || logDate),
        startTime,
        endTime,
        shiftCode: isVariableShift ? undefined : (selectedShiftCode || 'S1'),
        machineCode: displayMachineCode,
        startMeter: parseFloat(startMeter),
        endMeter: parseFloat(endMeter),
        assignedShifts: assignedShiftCodes,
      });
      haptics.reject();
      showToast('error', parsedErr.title, parsedErr.message);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <AppModal visible={visible} onClose={onClose} variant="bottom">
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
        <View style={styles.headerLeft}>
          <View style={[styles.iconWrap, { backgroundColor: theme.colors.canvas }]}>
            <Clock size={18} color={theme.colors.link} />
          </View>
          <View>
            <Text variant="heading" style={{ color: theme.colors.ink }}>
              {isEditMode ? 'Edit Shift Entry' : isPrivilegedCaller ? 'Assisted Shift Entry' : 'Log Machine Running Hours'}
            </Text>
            <Text variant="caption" style={[styles.subtitle, { color: theme.colors.mute }]}>
              {resolvedOperatorDisplayName ? `Operator: ${resolvedOperatorDisplayName} • ` : ''}
              {displayModel || displayMachineCode} {displaySerialNumber ? `• S/N: ${displaySerialNumber}` : ''}
            </Text>
          </View>
        </View>

        <Touchable preset="icon" onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close">
          <X size={20} color={theme.colors.mute} />
        </Touchable>
      </View>

      {Boolean(resolvedOperatorDisplayName) && (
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

      {Boolean(activeLogId) && !isAdmin && (
        <View style={[styles.alertBox, { backgroundColor: theme.colors.error + '14', borderColor: theme.colors.error }]}>
          <Text variant="caption" style={{ color: theme.colors.error }}>
            Only administrators are permitted to edit entered shift entries.
          </Text>
        </View>
      )}

      <ScrollView style={styles.formScroll} contentContainerStyle={{ gap: spacingNumeric.xs }}>
        {/* Admin-Only Machine Selector when Editing Shift Entry */}
        {isEditMode && isAdmin && (
          <View style={{ marginBottom: 4 }}>
            <SearchableSelect
              label="Machine (Admin Edit)"
              options={machineSelectOptions}
              value={activeTargetMachineId}
              onChange={(val) => {
                if (val) {
                  setSelectedMachineId(val);
                  const chosen = fleetMachines.find((m) => m.id === val);
                  if (chosen) {
                    if (chosen.client_id !== selectedClientId) {
                      setSelectedClientId(chosen.client_id || null);
                    }
                    setClientShiftType(chosen.client_shift_type === 'variable' ? 'variable' : 'fixed');
                  }
                }
              }}
              placeholder="Select machine..."
              modalTitle="Select Machine"
              leftIcon={<Truck size={15} color={theme.colors.link} />}
              error={machineOverlapCheck.hasOverlap ? machineOverlapCheck.errorMessage : undefined}
              containerStyle={{ marginBottom: machineOverlapCheck.hasOverlap ? 6 : 8 }}
            />
            {machineOverlapCheck.hasOverlap && machineOverlapCheck.errorMessage && (
              <View
                style={{
                  padding: 10,
                  borderRadius: 8,
                  backgroundColor: theme.colors.error + '14',
                  borderColor: theme.colors.error,
                  borderWidth: 1,
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 8,
                }}
              >
                <AlertTriangle size={15} color={theme.colors.error} />
                <Text variant="caption" style={{ color: theme.colors.error, flex: 1 }}>
                  {machineOverlapCheck.errorMessage}
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Log Date Selector Strip (Separate Row above Shift Controls) */}
        <View style={styles.inputGroup}>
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
                      backgroundColor: isSelected ? theme.colors.link : theme.colors.canvas,
                      borderColor: isSelected ? theme.colors.link : theme.colors.hairline,
                    },
                  ]}
                >
                  <Text variant="label" style={{ color: isSelected ? '#ffffff' : theme.colors.ink }}>
                    {item.label}
                  </Text>
                  <Text variant="caption" style={[styles.dateChipSub, { color: isSelected ? 'rgba(255,255,255,0.85)' : theme.colors.mute }]}>
                    {item.subLabel}
                  </Text>
                </Touchable>
              );
            })}
          </ScrollView>
        </View>

        {/* Active Operator Selector when machine is unassigned */}
        {needsOperatorPicker && (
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

        {/* Client Selector */}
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
        <View style={styles.rowInputs}>
          <View style={{ flex: 1 }}>
            <Input
              label="Start Meter (hrs) *"
              value={startMeter}
              onChangeText={handleStartMeterChange}
              keyboardType="numeric"
              inputMode="decimal"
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
          <View style={{ flex: 1 }}>
            <Input
              label="End Meter (hrs) *"
              value={isStandby ? startMeter : endMeter}
              onChangeText={isStandby ? undefined : handleEndMeterChange}
              editable={!isStandby}
              keyboardType="numeric"
              inputMode="decimal"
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

        {/* Calculated Running Hours Box */}
        <View style={[styles.calcBox, { backgroundColor: theme.colors.hairlineSoft, borderColor: theme.colors.hairline }]}>
          <Text variant="label" style={{ color: theme.colors.mute }}>
            {isStandby ? 'Full-Day Standby (0h):' : 'Calculated Running Hours:'}
          </Text>
          <Text variant="heading" style={{ color: isStandby ? theme.colors.warning : theme.colors.link }}>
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
                <View style={{
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: 12,
                  backgroundColor: 'rgba(14, 165, 233, 0.12)',
                }}>
                  <Text variant="mono" weight="semibold" style={{ color: '#0284c7' }}>
                    Variable Shift
                  </Text>
                </View>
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
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: isSelected ? theme.colors.warning : theme.colors.hairline,
                      backgroundColor: isSelected ? theme.colors.warning + '18' : theme.colors.canvas,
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
              {!isVariableShift && shiftCodes.length > 0 && (
                <View style={{ marginVertical: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      Select Shift *
                    </Text>
                  </View>
                  <ShiftCardSelector
                    shiftCodes={shiftCodes}
                    selectedCode={selectedShiftCode || undefined}
                    onSelect={(s) => handleSelectShift(s)}
                    todayLoggedShiftCodes={todayLoggedCodes}
                    allowedCodes={assignedShiftCodes}
                    isLocked={isOperatorShiftLocked}
                  />
                  {selectedShiftCode && todayLoggedCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode)) && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        backgroundColor: 'rgba(16, 185, 129, 0.1)',
                        borderColor: 'rgba(16, 185, 129, 0.3)',
                        borderWidth: 1,
                        borderRadius: 8,
                        padding: 8,
                        marginTop: 8,
                        gap: 6,
                      }}
                    >
                      <CheckCircle2 size={15} color="#059669" />
                      <Text variant="caption" style={{ color: '#047857', flex: 1 }}>
                        This shift has already been entered for this date.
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
                  {!isOperatorShiftLocked && assignedShiftCodes.length > 0 && selectedShiftCode && !assignedShiftCodes.some((c) => isShiftCodeEqual(c, selectedShiftCode)) && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        backgroundColor: 'rgba(245, 158, 11, 0.08)',
                        borderColor: 'rgba(245, 158, 11, 0.3)',
                        borderWidth: 1,
                        borderRadius: 8,
                        padding: 8,
                        marginTop: 8,
                        gap: 6,
                      }}
                    >
                      <AlertTriangle size={15} color="#d97706" />
                      <Text variant="caption" style={{ color: '#b45309', flex: 1 }}>
                        {isAssistedMode
                          ? `Shift Override: Logging Shift ${selectedShiftCode} for ${resolvedOperatorDisplayName || 'Operator'} (rostered: ${assignedShiftCodes.join(', ')}).`
                          : `Assigned: Shift ${assignedShiftCodes.join(', ')} · Logging: Shift ${selectedShiftCode} (Client Scope)`}
                      </Text>
                    </View>
                  )}
                </View>
              )}

              {latestTimeline?.latestLog && (
                <View style={{
                  padding: 10,
                  borderRadius: 10,
                  backgroundColor: 'rgba(14, 165, 233, 0.08)',
                  borderColor: 'rgba(14, 165, 233, 0.25)',
                  borderWidth: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                }}>
                  <Clock size={14} color="#0284c7" />
                  <Text variant="caption" style={{ color: theme.colors.ink, flex: 1 }}>
                    Handover from{' '}
                    <Text variant="mono">
                      {latestTimeline.formattedEndDate}, {latestTimeline.formattedEndTime}
                    </Text>
                  </Text>
                </View>
              )}

              {(isVariableShift || shiftCodes.length === 0) && (
                <View style={styles.rowInputs}>
                  <View style={{ flex: 1 }}>
                    <TimeInput
                      label="Start Time *"
                      required
                      value={startTime}
                      onChangeText={setStartTime}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TimeInput
                      label="End Time *"
                      required
                      value={endTime}
                      onChangeText={setEndTime}
                      isInvalid={shiftStats.isFutureEnd}
                    />
                  </View>
                </View>
              )}

              {isVariableShift && (
                <View style={[styles.calcBox, { backgroundColor: theme.colors.canvas, borderColor: theme.colors.hairline }]}>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    Regular: {shiftEstimate.regularHours.toFixed(1)}h • Daily OT (&gt;8h): {shiftEstimate.overtimeHours.toFixed(1)}h
                  </Text>
                  <Text variant="mono" style={{ color: theme.colors.link }}>
                    {shiftEstimate.durationHours.toFixed(1)}h window
                  </Text>
                </View>
              )}

              {isVariableShift && shiftEstimate.mechanicalWarning && (
                <View style={[styles.alertBox, { backgroundColor: theme.colors.warning + '15', borderColor: theme.colors.warning, marginHorizontal: 0 }]}>
                  <Text variant="caption" style={{ color: theme.colors.warning }}>
                    {shiftEstimate.mechanicalWarning}
                  </Text>
                </View>
              )}

              {sequencingError?.isInvalid && (
                <View style={[styles.alertBox, { backgroundColor: theme.colors.error + '1a', borderColor: theme.colors.error, marginVertical: 2, padding: 10, gap: 8 }]}>
                  <Text variant="caption" style={{ color: theme.colors.error }}>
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
                    }}
                  >
                    <Text variant="label" style={{ color: '#ffffff' }}>
                      Align to {sequencingError.recommendedTime}
                    </Text>
                  </Touchable>
                </View>
              )}

              {!shiftStats.isValid && !sequencingError?.isInvalid && (
                <View style={[styles.alertBox, {
                  backgroundColor: theme.colors.error + '14',
                  borderColor: theme.colors.error + '40',
                  borderWidth: 1,
                  marginVertical: 2,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 8,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }]}>
                  <AlertTriangle size={14} color={theme.colors.error} />
                  <Text variant="caption" style={{ color: theme.colors.error, flex: 1 }}>
                    {shiftStats.errorMessage || 'Shift is in progress. Logs can be submitted after shift ends.'}
                  </Text>
                </View>
              )}

              {!isVariableShift && (
                <Input
                  label="Overtime Hours (Optional)"
                  placeholder="e.g. 0.0"
                  value={overtimeHours}
                  onChangeText={setOvertimeHours}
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
                  containerStyle={{ maxWidth: 140 }}
                  style={[monoTypeStyle, { textAlign: 'center' }]}
                />
              )}

              <View style={[styles.breakdownRow, { backgroundColor: theme.colors.canvas, borderColor: isBreakdown ? theme.colors.error : theme.colors.hairline }]}>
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

              {isBreakdown && (
                <View style={{
                  gap: 8,
                  marginVertical: 4,
                  paddingTop: 8,
                  borderTopWidth: 1,
                  borderTopColor: theme.colors.error + '30',
                }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start' }}>
                    <View style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 6,
                      backgroundColor: theme.colors.error + '18',
                      borderWidth: 1,
                      borderColor: theme.colors.error + '35',
                    }}>
                      <Clock size={12} color={theme.colors.error} />
                      <Text variant="mono" style={{ color: theme.colors.error }}>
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
                      borderColor: theme.colors.warning,
                      padding: 8,
                      borderRadius: 8,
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
              )}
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
          disabled={Boolean(activeLogId) && !isAdmin}
          variant="primary"
          size="md"
          style={{ flex: 1, minHeight: 44 }}
        />
      </View>
    </AppModal>
  );
};

const styles = StyleSheet.create({
  sheetWrapper: {
    width: '100%',
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: radiusNumeric.lg,
    borderTopRightRadius: radiusNumeric.lg,
    maxHeight: '90%',
  },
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
  inputGroup: {
    marginBottom: spacingNumeric.xs,
  },
  fieldLabel: {
    marginBottom: 6,
  },
  dateChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 64,
  },
  dateChipSub: {
    marginTop: 1,
  },
  clientSelectTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  calcBox: {
    padding: 10,
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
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
    borderRadius: radiusNumeric.sm,
    borderWidth: 1,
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: radiusNumeric.lg,
    borderTopRightRadius: radiusNumeric.lg,
    borderTopWidth: 1,
    maxHeight: '75%',
    paddingBottom: 24,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacingNumeric.md,
    borderBottomWidth: 1,
  },
  modalListScroll: {
    paddingHorizontal: spacingNumeric.md,
  },
  clientItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    paddingHorizontal: 6,
  },
  clientItemLoc: {
    marginTop: 2,
  },
});

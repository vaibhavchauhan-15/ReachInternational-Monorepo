/**
 * Reach International Mobile — Today's Shift Monitor Component
 * Displays real-time today shift roster for Supervisors, Managers, and Admins.
 * Shows who has entered today's shift log and who is pending, with RBAC scoping
 * and 1-tap Assisted Shift Entry.
 *
 * Implements:
 * - High-performance virtualized FlatList with initialNumToRender={6}, windowSize={5}
 * - Single authoritative day roster fetch via get_today_shift_log_monitor (~5.8ms)
 * - Canonical row dedupe via @reachinternational/utils dedupeShiftMonitorRows
 * - Realtime roster broadcasts patch the TanStack cache, then coalesce into one reconcile
 * - Frame-0 static-first rendering (zero blank screens, non-blocking UI)
 * - 280ms debounced server-side search and server-side filtering
 * - Pure memoized MobileTodayShiftCard leaf components
 * - 100% Geist Design System tokens, 44px touch targets, zero raw typography in StyleSheet
 */

import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  Linking,
  Platform,
  RefreshControl,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  useTheme,
  Skeleton,
  CustomDatePicker,
  type DateRange,
  FilterToolbar,
  FilterSidebar,
  FilterCategoryCard,
  FilterOptionGroup,
  type ActiveFilterChip,
  type FilterOption,
  Text,
  ConfirmDialog,
  ActionDrawer,
  showToast,
  EmptyState,
  ErrorState,
  SlowNetworkBanner,
} from '../ui';
import {
  TodayShiftMonitorKPIStrip,
  type TodayShiftKPIStatus,
  type TodayShiftSummary,
} from './TodayShiftMonitorKPIStrip';
import type { TodayShiftMonitorRow } from '@reachinternational/types';
import {
  useTodayShiftMonitor,
  useOperationsClientsLazy,
  useFlaggedMachineLogReviews,
  patchTodayShiftMonitorRoster,
} from '../../lib/hooks/useOperationsData';
import { ShiftRosterListSkeleton } from './OperationsSkeleton';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import { supabase } from '../../lib/supabase';
import {
  AlertCircle,
  RotateCcw,
  Calendar,
  ShieldAlert,
} from '../ui/icon';
import { MobileTodayShiftCard } from './MobileTodayShiftCard';
import { MobileFlaggedReviewsSheet } from './MobileFlaggedReviewsSheet';
import { useMorphOrigin, type MorphOriginSource } from '../ui/MorphSurface';
import { isAdminRole, isManagerOrAbove, isSupervisorOrAbove } from '@reachinternational/permissions';
import {
  buildCallUrl,
  buildShiftActionDrawerConfig,
  buildShiftReminderMessage,
  buildWhatsAppUrl,
  formatWhatsAppPhone,
  type ShiftReminderContext,
  getISTDateString,
  formatDate,
  addDaysToDateStr,
  clampDateRangeDays,
  countDateRangeDays,
  dedupeShiftMonitorRows,
  filterRoster,
  getEffectiveOperationsStatus,
  getMonitorRangeRowIdentityKey,
  MAX_MONITOR_RANGE_DAYS,
  isRosterRowBreakdown,
  isRosterRowMaintenance,
  summarizeRoster,
  TODAY_SHIFT_KPI_LABELS,
  toTodayShiftSummary,
  parseTimeToMinutes,
  type OperationsStatusFilter,
} from '@reachinternational/utils';
import { useAuth } from '../../lib/auth/useAuth';
import { haptics } from '../../lib/haptics';
import { Pressable } from '../ui/touch/Pressable';
import type { CollapsibleScrollChrome } from '../navigation/ScrollChromeContext';

export interface MobileTodayShiftMonitorTabProps {
  /** False while the roster surface is inactive: stops polling and tears down the realtime channel. */
  isActive?: boolean;
  actorId?: string;
  userRole?: string;
  initialDate?: string;
  onEnterLog: (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  onOpenAssignDrawer?: (
    machineId?: string,
    assignmentDate?: string,
    origin?: MorphOriginSource | null
  ) => void;
  chrome?: CollapsibleScrollChrome;
}

const STATUS_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Status' },
  { id: 'pending', label: TODAY_SHIFT_KPI_LABELS.pending, dotColor: '#f5a623' },
  { id: 'entered', label: TODAY_SHIFT_KPI_LABELS.entered, dotColor: '#10b981' },
  { id: 'flagged', label: 'Flagged for Review', dotColor: '#f5a623' },
  { id: 'unassigned', label: TODAY_SHIFT_KPI_LABELS.unassigned, dotColor: '#ee0000' },
  { id: 'breakdown', label: TODAY_SHIFT_KPI_LABELS.breakdown, dotColor: '#ee0000' },
  { id: 'maintenance', label: TODAY_SHIFT_KPI_LABELS.maintenance, dotColor: '#3b82f6' },
];

const SORT_FILTER_OPTIONS: FilterOption[] = [
  { id: 'time_asc', label: 'Shift Timing (Earliest First)' },
  { id: 'time_desc', label: 'Shift Timing (Latest First)' },
  { id: 'operator_asc', label: 'Operator (A → Z)' },
  { id: 'operator_desc', label: 'Operator (Z → A)' },
  { id: 'machine_asc', label: 'Machine (A → Z)' },
  { id: 'status_pending', label: 'Pending First' },
  { id: 'status_entered', label: 'Entered First' },
];

/**
 * A roster broadcast patches the cache instantly; this debounce only coalesces the
 * follow-up server reconcile, so a burst of assignments from several devices costs one fetch.
 */
const ROSTER_RECONCILE_DEBOUNCE_MS = 1200;

const MobileTodayShiftMonitorTabBase: React.FC<MobileTodayShiftMonitorTabProps> = ({
  isActive = true,
  actorId,
  userRole,
  initialDate,
  onEnterLog,
  onRefresh,
  refreshing = false,
  onOpenAssignDrawer,
  chrome,
}) => {
  const { theme, isDark } = useTheme();
  const queryClient = useQueryClient();
  const { role: authRole, userProfile } = useAuth();
  const effectiveRole = (userRole || authRole || userProfile?.role || '').toLowerCase().replace(/[\s-]/g, '_');
  const canEnterLog = isSupervisorOrAbove(effectiveRole) || ['super_admin', 'admin', 'manager', 'supervisor'].includes(effectiveRole);
  const isAdmin = isAdminRole(effectiveRole);
  const canEditEntry = isManagerOrAbove(effectiveRole);

  const todayStr = useMemo(() => getISTDateString(), []);
  const [selectedDate, setSelectedDate] = useState<string>(() => initialDate || getISTDateString());
  const [selectedEndDate, setSelectedEndDate] = useState<string | undefined>(undefined);
  const isRangeMode = Boolean(selectedEndDate && selectedEndDate > selectedDate);
  const isDateFiltered = selectedDate !== todayStr || isRangeMode;

  useEffect(() => {
    if (initialDate && initialDate !== selectedDate) {
      setSelectedDate(initialDate);
      setSelectedEndDate(undefined);
    }
  }, [initialDate]);

  const handleSingleDateChange = useCallback(
    (newDate: string) => {
      setSelectedDate(newDate);
      setSelectedEndDate(undefined);
    },
    []
  );

  const handleRangeChange = useCallback(
    (range: DateRange) => {
      if (!range.startDate || !range.endDate) {
        setSelectedDate(todayStr);
        setSelectedEndDate(undefined);
        return;
      }
      if (range.startDate === range.endDate) {
        setSelectedDate(range.startDate);
        setSelectedEndDate(undefined);
        return;
      }
      const clamped = clampDateRangeDays(
        range.startDate,
        range.endDate,
        MAX_MONITOR_RANGE_DAYS
      );
      setSelectedDate(clamped.startDate);
      setSelectedEndDate(
        clamped.endDate > clamped.startDate ? clamped.endDate : undefined
      );
    },
    [todayStr]
  );

  const handleResetDate = useCallback(() => {
    setSelectedDate(todayStr);
    setSelectedEndDate(undefined);
  }, [todayStr]);

  // Search & Filter State (0ms instant in-memory search over already-loaded roster)
  const [statusFilter, setStatusFilter] = useState<OperationsStatusFilter>('all');
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [shiftFilter, setShiftFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<string>('time_asc');
  const [searchQuery, setSearchQuery] = useState('');

  // Flagged Reviews Sheet state
  const [reviewSheetVisible, setReviewSheetVisible] = useState(false);
  const [reviewMachineId, setReviewMachineId] = useState<string | null>(null);
  const [reviewMachineCode, setReviewMachineCode] = useState<string | null>(null);
  const [reviewHighlightLogId, setReviewHighlightLogId] = useState<string | null>(null);
  const [reviewOrigin, setReviewOrigin] = useState<MorphOriginSource | null>(null);

  const searchInputRef = useRef<any>(null);
  const [menuRow, setMenuRow] = useState<TodayShiftMonitorRow | null>(null);
  const [menuOrigin, setMenuOrigin] = useState<MorphOriginSource | null>(null);
  const lastMenuRowRef = useRef<TodayShiftMonitorRow | null>(null);
  if (menuRow) lastMenuRowRef.current = menuRow;
  const activeSheetRow = menuRow ?? lastMenuRowRef.current;

  // Filter Drawer state
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);

  const [rowToReactivate, setRowToReactivate] = useState<TodayShiftMonitorRow | null>(null);
  const [reactivateOrigin, setReactivateOrigin] = useState<MorphOriginSource | null>(null);
  const [isReactivating, setIsReactivating] = useState(false);
  const emptyAssignMorph = useMorphOrigin({ borderRadius: radiusNumeric.md });

  const handleOpenAssignModal = useCallback(
    (machineId?: string, origin?: MorphOriginSource | null, targetDate?: string) => {
      onOpenAssignDrawer?.(machineId, targetDate || selectedDate, origin ?? null);
    },
    [onOpenAssignDrawer, selectedDate]
  );

  // Fast authoritative roster via get_today_shift_log_monitor RPC (~5.8ms single-day / <=31d range)
  const {
    data: rawRows,
    isLoading,
    isFetching,
    isError,
    error,
    refetch: refetchMonitor,
  } = useTodayShiftMonitor(actorId, selectedDate, isActive, undefined, selectedEndDate);

  const {
    data: dbClients = [],
    refetch: refetchClients,
  } = useOperationsClientsLazy(isActive);

  const {
    data: flaggedReviewsRes,
    refetch: refetchFlaggedReviews,
  } = useFlaggedMachineLogReviews(actorId, 'flagged', null, isActive && canEnterLog);

  const flaggedByLogId = useMemo(() => {
    const map = new Map<string, { reasons: string[]; notes: string | null }>();
    for (const item of flaggedReviewsRes?.rows ?? []) {
      map.set(item.log_id, {
        reasons: item.flagged_reasons ?? [],
        notes: item.review_notes ?? null,
      });
    }
    return map;
  }, [flaggedReviewsRes]);

  const flatRows = useMemo(() => {
    const deduped = dedupeShiftMonitorRows(rawRows || [], { includeDate: isRangeMode });
    if (flaggedByLogId.size === 0) return deduped;
    return deduped.map((row) => {
      if (!row.log_id) return row;
      const hit = flaggedByLogId.get(row.log_id);
      if (!hit) return row;
      return {
        ...row,
        is_flagged_for_review: true,
        review_status: 'flagged' as const,
        review_reasons: hit.reasons,
        review_notes: hit.notes,
      };
    });
  }, [rawRows, isRangeMode, flaggedByLogId]);
  const rows = flatRows;
  const totalCount = flatRows.length;

  const [isSlowNetwork, setIsSlowNetwork] = useState(false);
  const [isSlowDismissed, setIsSlowDismissed] = useState(false);
  // Spinner is driven strictly by an explicit user refresh (never by background polling)
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (isLoading) {
      timer = setTimeout(() => {
        setIsSlowNetwork(true);
      }, 7000);
    } else {
      setIsSlowNetwork(false);
      setIsSlowDismissed(false);
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isLoading]);

  const broadcastDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refetchMonitorRef = useRef(refetchMonitor);
  refetchMonitorRef.current = refetchMonitor;

  // Real-time roster sync
  useEffect(() => {
    return () => {
      if (broadcastDebounceRef.current) clearTimeout(broadcastDebounceRef.current);
      broadcastDebounceRef.current = null;
    };
  }, []);

  const scheduleRosterReconcile = useCallback(() => {
    if (broadcastDebounceRef.current) clearTimeout(broadcastDebounceRef.current);
    broadcastDebounceRef.current = setTimeout(() => {
      broadcastDebounceRef.current = null;
      void refetchMonitorRef.current?.();
    }, ROSTER_RECONCILE_DEBOUNCE_MS);
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Hold zero realtime subscriptions while the roster surface is inactive.
      if (!isActive) return;
      const rosterChannel = supabase.channel('operations-roster');

      const handleLogEntered = (eventPayload: any) => {
        const payload = eventPayload?.payload || {};
        patchTodayShiftMonitorRoster(queryClient, payload, 'log_entered');
        scheduleRosterReconcile();
      };

      const handleAssignmentChanged = (eventPayload: any) => {
        const payload = eventPayload?.payload || {};
        patchTodayShiftMonitorRoster(queryClient, payload, 'assignment_changed');
        scheduleRosterReconcile();
      };

      rosterChannel
        .on('broadcast', { event: 'assignment_changed' }, handleAssignmentChanged)
        .on('broadcast', { event: 'roster_updated' }, scheduleRosterReconcile)
        .on('broadcast', { event: 'log_entered' }, handleLogEntered)
        .subscribe();

      return () => {
        if (broadcastDebounceRef.current) clearTimeout(broadcastDebounceRef.current);
        broadcastDebounceRef.current = null;
        supabase.removeChannel(rosterChannel);
      };
    }, [queryClient, scheduleRosterReconcile, isActive])
  );

  // Day-wide + client-scoped KPI Summary using shared @reachinternational/utils rules (100% Web parity)
  const summary = useMemo<TodayShiftSummary>(() => {
    const scopedRows = filterRoster(rows, { clientId: clientFilter });
    return toTodayShiftSummary(summarizeRoster(scopedRows));
  }, [rows, clientFilter]);

  const handleKpiStatusSelect = useCallback((nextStatus: TodayShiftKPIStatus) => {
    setStatusFilter(nextStatus);
  }, []);

  // Dynamic Shift filter options derived from loaded rows with exact counts
  const shiftOptions = useMemo<FilterOption[]>(() => {
    const counts = new Map<string, number>();
    rows.forEach((r) => {
      const isVar = r.client_shift_type === 'variable' || !r.shift_code;
      const norm = isVar
        ? 'VARIABLE'
        : (r.shift_code || 'S1').trim().toUpperCase().replace(/^SHIFT\s*/i, '') || 'S1';
      counts.set(norm, (counts.get(norm) || 0) + 1);
    });

    const list: FilterOption[] = [{ id: 'all', label: `All Shifts (${rows.length})` }];
    Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([code, count]) => {
        list.push({
          id: code,
          label: code === 'VARIABLE' ? `Variable Shift (${count})` : `Shift ${code} (${count})`,
        });
      });
    return list;
  }, [rows]);

  // Client filter options backed by all active database clients and merged with loaded roster rows
  const clientOptions = useMemo<FilterOption[]>(() => {
    const clientNames = new Map<string, string>();
    (dbClients || []).forEach((client) => {
      const id = client.id?.trim();
      const name = client.company_name?.trim();
      if (!id || !name || client.status === 'inactive') return;
      clientNames.set(id, name);
    });
    rows.forEach((r) => {
      const key = r.client_id || (r.client_name ? `name:${r.client_name}` : '');
      const cleanName = r.client_name?.trim();
      if (key && cleanName && !clientNames.has(key)) {
        clientNames.set(key, cleanName);
      }
    });

    const list: FilterOption[] = [{ id: 'all', label: `All Clients (${clientNames.size})` }];
    Array.from(clientNames.entries())
      .sort((a, b) => a[1].localeCompare(b[1]))
      .forEach(([id, name]) => {
        list.push({ id, label: name });
      });

    return list;
  }, [dbClients, rows]);

  const dateFlaggedCount = useMemo(
    () => rows.filter((r) => Boolean(r.is_flagged_for_review) || r.review_status === 'flagged').length,
    [rows]
  );
  const crossDateFlaggedCount = flaggedReviewsRes?.counts?.flagged ?? dateFlaggedCount;

  // Dynamic Status filter options with live counts
  const statusOptions = useMemo<FilterOption[]>(
    () => [
      { id: 'all', label: `All Status (${summary.total})` },
      { id: 'pending', label: `${TODAY_SHIFT_KPI_LABELS.pending} (${summary.pending})`, dotColor: '#f5a623' },
      { id: 'entered', label: `${TODAY_SHIFT_KPI_LABELS.entered} (${summary.entered})`, dotColor: '#10b981' },
      { id: 'flagged', label: `Flagged for Review (${dateFlaggedCount})`, dotColor: '#f5a623' },
      { id: 'unassigned', label: `${TODAY_SHIFT_KPI_LABELS.unassigned} (${summary.unassigned})`, dotColor: '#ee0000' },
      { id: 'breakdown', label: `${TODAY_SHIFT_KPI_LABELS.breakdown} (${summary.breakdown})`, dotColor: '#ee0000' },
      { id: 'maintenance', label: `${TODAY_SHIFT_KPI_LABELS.maintenance} (${summary.maintenance})`, dotColor: '#3b82f6' },
    ],
    [summary, dateFlaggedCount]
  );

  // In-memory filtered and sorted day roster (0ms instant search + shared Web/Mobile logic)
  const filtered = useMemo(() => {
    let r = filterRoster(rows, {
      status: statusFilter,
      clientId: clientFilter,
      shift: shiftFilter,
      query: searchQuery,
    });

    // Timing sort by default (time_asc) matching Web; group latest dates first in range mode
    r = [...r].sort((a, b) => {
      if (isRangeMode) {
        const dComp = (b.log_date || '').localeCompare(a.log_date || '');
        if (dComp !== 0) return dComp;
      }
      if (sortBy === 'operator_asc') {
        return (a.operator_name || '').localeCompare(b.operator_name || '');
      }
      if (sortBy === 'operator_desc') {
        return (b.operator_name || '').localeCompare(a.operator_name || '');
      }
      if (sortBy === 'machine_asc') {
        return (a.machine_code || '').localeCompare(b.machine_code || '');
      }
      if (sortBy === 'status_pending') {
        const aPending = getEffectiveOperationsStatus(a) === 'pending';
        const bPending = getEffectiveOperationsStatus(b) === 'pending';
        if (aPending && !bPending) return -1;
        if (!aPending && bPending) return 1;
      }
      if (sortBy === 'status_entered') {
        const aEntered = getEffectiveOperationsStatus(a) === 'entered';
        const bEntered = getEffectiveOperationsStatus(b) === 'entered';
        if (aEntered && !bEntered) return -1;
        if (!aEntered && bEntered) return 1;
      }
      const ta = parseTimeToMinutes(a.shift_start) ?? 9999;
      const tb = parseTimeToMinutes(b.shift_start) ?? 9999;
      if (ta !== tb) {
        return sortBy === 'time_desc' ? tb - ta : ta - tb;
      }
      const mComp = (a.machine_code || '').localeCompare(b.machine_code || '');
      if (mComp !== 0) return mComp;
      return (a.shift_code || '').localeCompare(b.shift_code || '');
    });

    return r;
  }, [rows, statusFilter, clientFilter, shiftFilter, sortBy, searchQuery, isRangeMode]);

  const selectedDateLabel = useMemo(() => {
    if (isRangeMode && selectedEndDate) {
      const daysCount = countDateRangeDays(selectedDate, selectedEndDate);
      return `${formatDate(selectedDate)} – ${formatDate(selectedEndDate)} (${daysCount}d)`;
    }
    if (selectedDate === todayStr) return 'Today';
    const yesterday = addDaysToDateStr(todayStr, -1);
    if (selectedDate === yesterday) return `Yesterday (${formatDate(selectedDate)})`;
    return formatDate(selectedDate);
  }, [selectedDate, selectedEndDate, isRangeMode, todayStr]);

  const currentStatusLabel =
    statusOptions.find((opt) => opt.id === statusFilter)?.label || 'Status';
  const currentClientLabel =
    clientOptions.find((opt) => opt.id === clientFilter)?.label || 'Client';
  const currentShiftLabel =
    shiftOptions.find((opt) => opt.id === shiftFilter)?.label || 'Shift';
  const currentSortLabel =
    SORT_FILTER_OPTIONS.find((opt) => opt.id === sortBy)?.label || 'Sort';

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (isDateFiltered) count++;
    if (statusFilter !== 'all') count++;
    if (clientFilter !== 'all') count++;
    if (shiftFilter !== 'all') count++;
    if (sortBy !== 'time_asc') count++;
    return count;
  }, [isDateFiltered, statusFilter, clientFilter, shiftFilter, sortBy]);

  const handleResetAllFilters = useCallback(() => {
    setSelectedDate(todayStr);
    setSelectedEndDate(undefined);
    setStatusFilter('all');
    setClientFilter('all');
    setShiftFilter('all');
    setSortBy('time_asc');
    setSearchQuery('');
  }, [todayStr]);

  const handleRefresh = useCallback(async () => {
    haptics.threshold();
    setIsManualRefreshing(true);
    try {
      if (onRefresh) {
        // The parent owns the canonical operations refresh cascade (entry context,
        // history, monitor). Reusing it avoids fetching the same roster keys twice.
        await Promise.all([onRefresh(), refetchClients(), refetchFlaggedReviews()]);
      } else {
        await Promise.all([refetchMonitor(), refetchClients(), refetchFlaggedReviews()]);
      }
    } finally {
      setIsManualRefreshing(false);
    }
  }, [refetchMonitor, refetchClients, refetchFlaggedReviews, onRefresh]);

  const handleCardEnterLog = useCallback(
    (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => {
      onEnterLog(
        {
          ...row,
          log_date: row.log_date || selectedDate,
        },
        origin
      );
    },
    [onEnterLog, selectedDate]
  );

  const handleInitiateAssign = useCallback(
    (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => {
      const isBreakdown = row.machine_health_status === 'breakdown';
      const isMaintenance =
        row.machine_health_status === 'under_maintenance' ||
        row.machine_status === 'under_maintenance';
      const isSpare = row.machine_health_status === 'spare';

      if (isBreakdown || isMaintenance || isSpare) {
        setReactivateOrigin(origin ?? null);
        setRowToReactivate(row);
        return;
      }

      handleOpenAssignModal(row.machine_id, origin, row.log_date || selectedDate);
    },
    [handleOpenAssignModal, selectedDate]
  );

  const handleConfirmReactivation = useCallback(async () => {
    if (!rowToReactivate) return;
    const row = rowToReactivate;
    setIsReactivating(true);
    try {
      const { error } = await supabase.rpc('activate_machine_for_assignment', {
        p_machine_id: row.machine_id,
        p_actor_id: actorId || null,
      });
      if (error) {
        showToast('error', 'Activation Failed', error.message);
        return;
      }
      haptics.confirm();
      void refetchMonitor();
      setRowToReactivate(null);
      handleOpenAssignModal(row.machine_id, reactivateOrigin, row.log_date || selectedDate);
    } catch (err: any) {
      showToast('error', 'Activation Error', err?.message || 'Could not reactivate machine');
    } finally {
      setIsReactivating(false);
    }
  }, [rowToReactivate, actorId, refetchMonitor, handleOpenAssignModal, reactivateOrigin, selectedDate]);

  // Stable handler: identity changes would defeat React.memo on the roster cards
  const handleOpenRowMenu = useCallback(
    (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => {
      setMenuOrigin(origin ?? null);
      setMenuRow(row);
    },
    []
  );

  const handleOpenFlaggedReviews = useCallback(
    (row?: TodayShiftMonitorRow | null, origin?: MorphOriginSource | null) => {
      setReviewOrigin(origin ?? null);
      setReviewMachineId(row?.machine_id ?? null);
      setReviewMachineCode(row?.machine_code ?? null);
      setReviewHighlightLogId(row?.log_id ?? null);
      setReviewSheetVisible(true);
    },
    []
  );

  const activeDrawerConfig = useMemo(
    () =>
      activeSheetRow
        ? buildShiftActionDrawerConfig(activeSheetRow, {
            canEnterLog,
            isAdmin,
            canEditEntry,
            hasPhone: Boolean(activeSheetRow.operator_phone),
          })
        : null,
    [activeSheetRow, canEnterLog, isAdmin, canEditEntry]
  );

  const handleDrawerAction = useCallback(
    async (actionId: string, actionOrigin?: MorphOriginSource | null) => {
      const targetRow = activeSheetRow;
      if (!targetRow) return;
      const resolvedOrigin = actionOrigin ?? menuOrigin;
      if (actionId === 'call') {
        const phone = targetRow.operator_phone;
        if (!phone) return;
        const callUrl = buildCallUrl(phone);
        if (callUrl) {
          Linking.openURL(callUrl).catch(() => {
            showToast('error', 'Dialer Error', 'Could not open phone dialer on this device.');
          });
        }
        return;
      }
      if (actionId === 'whatsapp') {
        const phone = targetRow.operator_phone;
        if (!phone) return;
        const reminderCtx: ShiftReminderContext = {
          operatorName: targetRow.operator_name,
          operatorPhone: phone,
          machineCode: targetRow.machine_code,
          machineModel: targetRow.machine_model,
          machineSerialNumber: targetRow.machine_serial_number,
          clientName: targetRow.client_name,
          siteName: targetRow.client_city || targetRow.site_name,
          shiftCode: targetRow.shift_code,
          shiftName: targetRow.shift_name,
          shiftStart: targetRow.shift_start,
          shiftEnd: targetRow.shift_end,
          logDate: targetRow.log_date || selectedDate,
          currentMeter: targetRow.current_meter,
          startMeter: targetRow.start_meter,
          endMeter: targetRow.end_meter,
          runningHours: targetRow.running_hours,
          status: targetRow.status,
        };
        const waUrl = buildWhatsAppUrl(reminderCtx);
        const deepLink = `whatsapp://send?phone=${formatWhatsAppPhone(phone)}&text=${encodeURIComponent(
          buildShiftReminderMessage(reminderCtx)
        )}`;
        try {
          const supported = await Linking.canOpenURL(deepLink);
          await Linking.openURL(supported ? deepLink : waUrl);
        } catch {
          Linking.openURL(waUrl).catch(() => {
            showToast('error', 'WhatsApp Error', 'Could not open WhatsApp on this device.');
          });
        }
        return;
      }
      if (actionId === 'fill_shift') {
        handleCardEnterLog(targetRow, resolvedOrigin);
        return;
      }
      if (actionId === 'add_shift') {
        handleCardEnterLog(
          {
            ...targetRow,
            status: 'pending',
            log_id: null,
            hour_log_id: null,
            shift_code: null,
          },
          resolvedOrigin
        );
        return;
      }
      if (actionId === 'review_log') {
        handleOpenFlaggedReviews(targetRow, resolvedOrigin);
        return;
      }
      if (actionId === 'primary') {
        if (targetRow.status === 'unassigned' || !targetRow.operator_id) {
          handleInitiateAssign(targetRow, resolvedOrigin);
        } else {
          handleCardEnterLog(targetRow, resolvedOrigin);
        }
      }
    },
    [activeSheetRow, selectedDate, handleInitiateAssign, handleCardEnterLog, handleOpenFlaggedReviews, menuOrigin]
  );

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (isDateFiltered) {
      chips.push({
        id: 'date',
        label: `Date: ${selectedDateLabel}`,
        onClear: handleResetDate,
      });
    }
    if (statusFilter !== 'all') {
      const opt = statusOptions.find((o) => o.id === statusFilter);
      chips.push({
        id: 'status',
        label: currentStatusLabel,
        dotColor: opt?.dotColor,
        onClear: () => setStatusFilter('all'),
      });
    }
    if (clientFilter !== 'all') {
      chips.push({
        id: 'client',
        label: `Client: ${currentClientLabel}`,
        onClear: () => setClientFilter('all'),
      });
    }
    if (shiftFilter !== 'all') {
      chips.push({
        id: 'shift',
        label: `Shift: ${currentShiftLabel}`,
        onClear: () => setShiftFilter('all'),
      });
    }
    if (sortBy !== 'time_asc') {
      chips.push({
        id: 'sort',
        label: `Sort: ${currentSortLabel}`,
        onClear: () => setSortBy('time_asc'),
      });
    }
    return chips;
  }, [
    selectedDate,
    todayStr,
    selectedDateLabel,
    statusFilter,
    statusOptions,
    currentStatusLabel,
    clientFilter,
    currentClientLabel,
    shiftFilter,
    currentShiftLabel,
    sortBy,
    currentSortLabel,
  ]);

  // ListHeaderComponent renders static UI immediately on frame 0 (no blocking skeletons)
  const renderHeader = useCallback(
    () => (
      <View style={styles.headerContainer}>
        {/* Slow Network Telemetry Banner */}
        <SlowNetworkBanner
          visible={isSlowNetwork && !isSlowDismissed && isLoading}
          message="Slow network detected. Still retrieving today's shift roster..."
          onRetry={handleRefresh}
          onDismiss={() => setIsSlowDismissed(true)}
          style={{ marginBottom: spacingNumeric.sm }}
        />

        {/* Ambient Cached Data Warning when background refresh fails */}
        {isError && flatRows.length > 0 && (
          <View
            style={[
              styles.cachedErrorBanner,
              {
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#fef2f2',
              },
            ]}
          >
            <AlertCircle size={15} color={isDark ? '#f87171' : '#dc2626'} />
            <Text
              variant="caption"
              style={[styles.cachedErrorText, { color: isDark ? '#fca5a5' : '#b91c1c' }]}
            >
              Displaying cached shift roster. Unable to refresh live status.
            </Text>
            <Pressable
              variant="chip"
              haptic="tap"
              hitSlopToMin48
              onPress={handleRefresh}
              style={[
                styles.cachedRetryChip,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#ffffff',
                },
              ]}
            >
              <RotateCcw size={12} color={isDark ? '#f87171' : '#dc2626'} />
              <Text
                variant="caption"
                weight="semibold"
                style={{ color: isDark ? '#f87171' : '#dc2626' }}
              >
                Retry
              </Text>
            </Pressable>
          </View>
        )}

        {/* Historical Date / Custom Range Notice Banner */}
        {isDateFiltered && (
          <View
            style={[
              styles.historicalBanner,
              {
                backgroundColor: isDark ? 'rgba(14, 165, 233, 0.12)' : '#f0f9ff',
              },
            ]}
          >
            <View style={styles.historicalBannerLeft}>
              <Calendar size={15} color="#0284c7" />
              <View style={styles.historicalBannerTextCol}>
                <Text variant="label" style={{ color: isDark ? '#e0f2fe' : '#0369a1' }}>
                  {isRangeMode && selectedEndDate
                    ? `Date Range: ${formatDate(selectedDate)} – ${formatDate(selectedEndDate)}`
                    : `Historical Date: ${formatDate(selectedDate)}`}
                </Text>
                <Text variant="caption" style={{ color: isDark ? '#7dd3fc' : '#0284c7' }}>
                  {isRangeMode && selectedEndDate
                    ? `Viewing shift roster across ${countDateRangeDays(selectedDate, selectedEndDate)} days.`
                    : `Viewing entered shifts and roster for ${formatDate(selectedDate)}.`}
                </Text>
              </View>
            </View>
            <Pressable
              variant="ghost"
              haptic="tap"
              hitSlopToMin48
              onPress={handleResetDate}
              style={[
                styles.historicalReturnBtn,
                {
                  backgroundColor: isDark ? 'rgba(14, 165, 233, 0.2)' : '#e0f2fe',
                },
              ]}
            >
              <RotateCcw size={12} color={isDark ? '#38bdf8' : '#0284c7'} />
              <Text variant="caption" weight="semibold" style={{ color: isDark ? '#38bdf8' : '#0284c7' }}>
                Today
              </Text>
            </Pressable>
          </View>
        )}

        {/* 1. KPI COUNTER SUMMARY CARDS — Interactive status filter, 100% Web Parity */}
        <TodayShiftMonitorKPIStrip
          summary={summary}
          activeStatus={statusFilter}
          onSelectStatus={handleKpiStatusSelect}
          isLoading={isLoading && flatRows.length === 0}
        />

        {canEnterLog ? (
          <View
            style={[
              styles.flaggedBanner,
              {
                backgroundColor:
                  crossDateFlaggedCount > 0
                    ? isDark ? 'rgba(245, 158, 11, 0.14)' : 'rgba(245, 158, 11, 0.08)'
                    : theme.colors.canvasElevated,
                borderColor:
                  crossDateFlaggedCount > 0
                    ? isDark ? 'rgba(251, 191, 36, 0.35)' : 'rgba(245, 158, 11, 0.35)'
                    : theme.colors.hairline,
              },
            ]}
          >
            <View style={styles.flaggedBannerLeft}>
              <ShieldAlert
                size={15}
                color={
                  crossDateFlaggedCount > 0
                    ? isDark ? '#fbbf24' : '#b45309'
                    : theme.colors.mute
                }
              />
              <Text
                variant="caption"
                weight="semibold"
                style={{
                  color:
                    crossDateFlaggedCount > 0
                      ? isDark ? '#fde68a' : '#78350f'
                      : theme.colors.mute,
                  flex: 1,
                }}
              >
                {crossDateFlaggedCount > 0
                  ? `${crossDateFlaggedCount} flagged HMR shift ${crossDateFlaggedCount === 1 ? 'entry needs' : 'entries need'} review (all dates)`
                  : 'HMR Continuity & Shift Review Queue (all clear)'}
              </Text>
            </View>
            <View style={styles.flaggedBannerActions}>
              {dateFlaggedCount > 0 && statusFilter !== 'flagged' ? (
                <Pressable
                  variant="ghost"
                  haptic="select"
                  onPress={() => setStatusFilter('flagged')}
                  style={[
                    styles.flaggedActionBtn,
                    {
                      backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : 'rgba(245, 158, 11, 0.14)',
                      borderColor: isDark ? 'rgba(251, 191, 36, 0.4)' : 'rgba(245, 158, 11, 0.4)',
                    },
                  ]}
                  accessibilityLabel={`Filter ${dateFlaggedCount} flagged shifts`}
                >
                  <Text variant="caption" weight="semibold" style={{ color: isDark ? '#fde68a' : '#78350f' }}>
                    Filter ({dateFlaggedCount})
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                variant="ghost"
                haptic="select"
                onPress={() => handleOpenFlaggedReviews(null, null)}
                style={[
                  styles.flaggedActionBtn,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor:
                      crossDateFlaggedCount > 0
                        ? isDark ? 'rgba(251, 191, 36, 0.45)' : 'rgba(217, 119, 6, 0.4)'
                        : theme.colors.hairline,
                  },
                ]}
                accessibilityLabel="Open Flagged HMR Reviews"
              >
                <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
                  Review Logs
                </Text>
                {crossDateFlaggedCount > 0 ? (
                  <View
                    style={[
                      styles.flaggedCountPill,
                      {
                        backgroundColor: isDark ? 'rgba(251, 191, 36, 0.22)' : 'rgba(245, 158, 11, 0.2)',
                      },
                    ]}
                  >
                    <Text
                      variant="micro"
                      weight="bold"
                      style={{ color: isDark ? '#fde68a' : '#78350f' }}
                    >
                      {crossDateFlaggedCount}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* 2. CANONICAL SEARCH & FILTER TOOLBAR */}
        <FilterToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          placeholder="Search operator, machine, client..."
          isLoading={isFetching && searchQuery.trim().length > 0}
          activeFilterCount={activeFilterCount}
          activeFilters={activeFilterChips}
          onResetFilters={handleResetAllFilters}
          showFilterToggle
          isFilterOpen={filterPanelOpen}
          onToggleFilter={() => setFilterPanelOpen((prev) => !prev)}
        />

        {/* 3. RESULTS COUNT LINE (100% Web & Machines Page Parity) */}
        <View style={styles.resultsCountRow}>
          {isLoading && flatRows.length === 0 ? (
            <Skeleton width={160} height={14} borderRadius={radiusNumeric.sm} />
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                Showing{' '}
                <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                  {filtered.length}
                </Text>{' '}
                of{' '}
                <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                  {totalCount}
                </Text>{' '}
                shifts
                {activeFilterCount > 0 && totalCount > filtered.length && (
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    {' '}(filtered)
                  </Text>
                )}
              </Text>
            </View>
          )}
        </View>
      </View>
    ),
    [
      isSlowNetwork,
      isSlowDismissed,
      isLoading,
      handleRefresh,
      isError,
      flatRows.length,
      filtered.length,
      totalCount,
      isDark,
      selectedDate,
      todayStr,
      summary,
      statusFilter,
      handleKpiStatusSelect,
      searchQuery,
      isFetching,
      filterPanelOpen,
      activeFilterCount,
      activeFilterChips,
      theme,
      handleResetAllFilters,
      canEnterLog,
      crossDateFlaggedCount,
      dateFlaggedCount,
      handleOpenFlaggedReviews,
    ]
  );

  // ListEmptyComponent renders skeletons on initial load, ErrorState on error, or EmptyState
  const renderEmpty = useCallback(() => {
    if (isLoading && flatRows.length === 0) {
      return (
        <View style={styles.skeletonContainer}>
          <ShiftRosterListSkeleton count={4} />
        </View>
      );
    }

    if (isError && rows.length === 0) {
      return (
        <ErrorState
          error={error}
          onRetry={handleRefresh}
          title="Failed to Load Shift Roster"
          message="Unable to retrieve today's shift roster from the server. Check your connection and try again."
          retryLabel="Retry Shift Roster"
        />
      );
    }

    if (searchQuery.trim() !== '') {
      return (
        <EmptyState
          variant="no-results"
          title="No Matching Shifts"
          description={`No shift assignments found matching "${searchQuery}". Try adjusting your keywords or clearing the search.`}
          actionLabel="Clear Search"
          onAction={() => {
            setSearchQuery('');
          }}
        />
      );
    }

    if (activeFilterCount > 0) {
      return (
        <EmptyState
          variant="filtered"
          title="No Shifts for Active Filters"
          description="No shift assignments match your selected filter criteria. Reset filters to see all shifts."
          actionLabel="Reset Filters"
          onAction={handleResetAllFilters}
        />
      );
    }

    return (
      <EmptyState
        variant="empty"
        title={
          isRangeMode && selectedEndDate
            ? `No Shifts Across ${formatDate(selectedDate)} – ${formatDate(selectedEndDate)}`
            : selectedDate !== todayStr
            ? `No Shifts on ${formatDate(selectedDate)}`
            : 'No Shifts Assigned Today'
        }
        description={
          isRangeMode && selectedEndDate
            ? `No shift records found between ${formatDate(selectedDate)} and ${formatDate(selectedEndDate)}.`
            : selectedDate !== todayStr
            ? `No shift records found for ${formatDate(selectedDate)}.`
            : 'No equipment shifts have been assigned for today.'
        }
        actionLabel={isDateFiltered ? 'Return to Today' : (canEnterLog ? 'Assign Operator' : undefined)}
        actionMorph={!isDateFiltered && canEnterLog ? emptyAssignMorph : undefined}
        onAction={
          isDateFiltered
            ? handleResetDate
            : canEnterLog
              ? () => handleOpenAssignModal(undefined, emptyAssignMorph.captureOrigin())
              : undefined
        }
      />
    );
  }, [
    isLoading,
    rows.length,
    isError,
    error,
    handleRefresh,
    searchQuery,
    activeFilterCount,
    handleResetAllFilters,
    isDateFiltered,
    isRangeMode,
    selectedDate,
    selectedEndDate,
    todayStr,
    canEnterLog,
    handleOpenAssignModal,
    handleResetDate,
  ]);

  // ListFooterComponent keeps a stable bottom spacer for the floating bottom navigation
  const renderFooter = useCallback(
    () => <View style={styles.bottomSpacer} />,
    []
  );

  // Pure memoized renderItem using MobileTodayShiftCard
  const renderItem = useCallback(
    ({ item, index }: { item: TodayShiftMonitorRow; index: number }) => (
      <MobileTodayShiftCard
        row={item}
        index={index}
        searchQuery={searchQuery}
        canEnterLog={canEnterLog}
        isAdmin={isAdmin}
        onInitiateAssign={handleInitiateAssign}
        onEnterLog={handleCardEnterLog}
        onOpenMenu={handleOpenRowMenu}
        onReviewFlag={canEnterLog ? handleOpenFlaggedReviews : undefined}
        selectedDate={item.log_date || selectedDate}
        showDate={isRangeMode}
      />
    ),
    [searchQuery, canEnterLog, isAdmin, handleInitiateAssign, handleCardEnterLog, handleOpenRowMenu, handleOpenFlaggedReviews, selectedDate, isRangeMode]
  );

  const keyExtractor = useCallback(
    (item: TodayShiftMonitorRow) => `mon-${getMonitorRangeRowIdentityKey(item)}`,
    []
  );

  return (
    <View style={styles.container}>
      <FlatList
        {...(chrome?.scrollProps ?? {})}
        data={filtered}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={renderEmpty}
        ListFooterComponent={renderFooter}
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        updateCellsBatchingPeriod={50}
        refreshControl={
          <RefreshControl
            refreshing={refreshing || isManualRefreshing}
            onRefresh={handleRefresh}
            progressViewOffset={chrome?.topInset}
            tintColor={theme.colors.link}
          />
        }
        style={styles.flatList}
        contentContainerStyle={[
          styles.flatListContent,
          chrome ? { paddingTop: chrome.topInset + spacingNumeric.md } : null,
        ]}
      />

      {/* Equipment Reactivation Confirmation Dialog */}
      <ConfirmDialog
        visible={Boolean(rowToReactivate)}
        onClose={() => setRowToReactivate(null)}
        origin={reactivateOrigin}
        onConfirm={handleConfirmReactivation}
        title={
          rowToReactivate
            ? rowToReactivate.machine_health_status === 'breakdown'
              ? 'Equipment in Breakdown'
              : rowToReactivate.machine_health_status === 'spare'
              ? 'Equipment Marked as Spare'
              : 'Equipment in Under Maintenance'
            : 'Equipment Alert'
        }
        message={
          rowToReactivate
            ? `Machine ${rowToReactivate.machine_code} is currently flagged as ${
                rowToReactivate.machine_health_status === 'breakdown'
                  ? 'Breakdown'
                  : rowToReactivate.machine_health_status === 'spare'
                  ? 'Spare (standby)'
                  : 'Under Maintenance'
              }. Reactivating this machinery will set it to Active status and allow assigning an operator. Proceed?`
            : ''
        }
        confirmText="Mark Active & Assign"
        cancelText="Cancel"
        variant="warning"
        isLoading={isReactivating}
      />

      {/* Universal Reusable Action Dialog (Container Transform — 100% Web & Native Parity) */}
      <ActionDrawer
        visible={Boolean(menuRow)}
        config={activeDrawerConfig}
        variant="dialog"
        triggerOrigin={menuOrigin}
        suppressExitMorphOnActionIds={['primary']}
        onClose={() => setMenuRow(null)}
        onAction={handleDrawerAction}
      />

      <MobileFlaggedReviewsSheet
        visible={reviewSheetVisible}
        onClose={() => setReviewSheetVisible(false)}
        origin={reviewOrigin}
        actorId={actorId}
        machineIdFilter={reviewMachineId}
        machineCodeLabel={reviewMachineCode}
        onClearMachineFilter={() => {
          setReviewMachineId(null);
          setReviewMachineCode(null);
          setReviewHighlightLogId(null);
        }}
        highlightLogId={reviewHighlightLogId}
        canEditEntry={canEditEntry}
        onEditShift={(editRow) => {
          setReviewSheetVisible(false);
          onEnterLog(editRow, null);
        }}
        onReviewed={() => {
          void refetchMonitor();
          void refetchFlaggedReviews();
        }}
      />

      {/* FILTER & SORTING REUSABLE SIDEBAR */}
      <FilterSidebar
        visible={filterPanelOpen}
        onClose={() => setFilterPanelOpen(false)}
        title="Filters & Sorting"
        activeFilterCount={activeFilterCount}
        onResetAll={handleResetAllFilters}
        onApply={() => setFilterPanelOpen(false)}
        applyText={`Show ${totalCount} Shift${totalCount === 1 ? '' : 's'}`}
        testID="operations-shift-filter-sidebar"
      >
        <FilterCategoryCard
          title="Shift Date & Range"
          isFiltered={isDateFiltered}
          testID="category-shift-date"
        >
          <CustomDatePicker
            selectionMode="single-or-range"
            activeMode={isRangeMode ? 'range' : 'single'}
            label="Date"
            showPrefix={false}
            presentation="inline"
            value={selectedDate}
            rangeValue={{
              startDate: selectedDate,
              endDate: selectedEndDate || selectedDate,
            }}
            onChange={handleSingleDateChange}
            onRangeChange={handleRangeChange}
            maxRangeDays={MAX_MONITOR_RANGE_DAYS}
            allowAnyPast
            allowFutureDays={0}
          />
        </FilterCategoryCard>

        <FilterCategoryCard
          title="Entry Status"
          isFiltered={statusFilter !== 'all'}
          testID="category-entry-status"
        >
          <FilterOptionGroup
            label="Entry Status"
            mode="chips"
            value={statusFilter}
            options={statusOptions}
            onChange={(id) => setStatusFilter(id as any)}
          />
        </FilterCategoryCard>

        <FilterCategoryCard
          title="Client Allocation"
          isFiltered={clientFilter !== 'all'}
          testID="category-client-allocation"
        >
          <FilterOptionGroup
            label="Client Allocation"
            mode={clientOptions.length > 5 ? 'accordion' : 'chips'}
            searchable={clientOptions.length > 5}
            searchPlaceholder="Search clients..."
            value={clientFilter}
            options={clientOptions}
            onChange={setClientFilter}
          />
        </FilterCategoryCard>

        <FilterCategoryCard
          title="Shift Preset"
          isFiltered={shiftFilter !== 'all'}
          testID="category-shift-preset"
        >
          <FilterOptionGroup
            label="Shift Preset"
            mode={shiftOptions.length > 5 ? 'accordion' : 'chips'}
            searchable={shiftOptions.length > 5}
            searchPlaceholder="Search shifts..."
            value={shiftFilter}
            options={shiftOptions}
            onChange={setShiftFilter}
          />
        </FilterCategoryCard>

        <FilterCategoryCard
          title="Sort By"
          isFiltered={sortBy !== 'time_asc'}
          badgeLabel="Custom"
          last
          testID="category-sorting-order"
        >
          <FilterOptionGroup
            label="Sort By"
            mode="list"
            value={sortBy}
            options={SORT_FILTER_OPTIONS}
            onChange={setSortBy}
          />
        </FilterCategoryCard>
      </FilterSidebar>
    </View>
  );
};

/**
 * Memoized so parent re-renders (pull-to-refresh flags, tab switches, modal state in
 * operations.tsx) never re-render the roster, KPI strip and filter tree.
 */
export const MobileTodayShiftMonitorTab = React.memo(MobileTodayShiftMonitorTabBase);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flatList: {
    flex: 1,
  },
  flatListContent: {
    padding: spacingNumeric.md,
    paddingBottom: 110,
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center',
    gap: spacingNumeric.sm,
  },
  headerContainer: {
    gap: spacingNumeric.sm,
    marginBottom: spacingNumeric.sm,
  },
  skeletonContainer: {
    paddingVertical: spacingNumeric.sm,
  },
  historicalBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: 10,
    borderRadius: radiusNumeric.lg,
    gap: 10,
  },
  historicalBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  historicalBannerTextCol: {
    flex: 1,
    gap: 1,
  },
  historicalReturnBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: radiusNumeric.full,
  },
  resultsCountRow: {
    paddingHorizontal: 2,
    marginTop: 2,
    marginBottom: 2,
  },
  sheetContainer: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.xxs,
    paddingBottom: Platform.OS === 'ios' ? 32 : spacingNumeric.md,
  },
  cachedErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: 10,
    borderRadius: radiusNumeric.md,
    marginBottom: spacingNumeric.sm,
  },
  cachedErrorText: {
    flex: 1,
  },
  cachedRetryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radiusNumeric.full,
  },
  bottomSpacer: {
    height: 40,
  },
  flaggedBanner: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: 10,
    gap: 10,
  },
  flaggedBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  flaggedBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  flaggedActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  flaggedCountPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radiusNumeric.full,
  },
});

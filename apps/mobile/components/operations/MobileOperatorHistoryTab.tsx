/**
 * Reach International Mobile — Operator History Tab Component
 * 100% Visual and Behavioral Parity with Web OperatorHistoryTab (Screenshot 4).
 * Features:
 * - Top Header: "Historical Machine Logs", total count, Export to Excel (CSV) and Print/PDF buttons
 * - Filter Toolbar: Intelligent date search, filter toggle with Date presets, Condition and Sort options
 * - Active filter badges with one-tap clear buttons
 * - Mobile Touch Cards: Exact timestamp date & time, Operating Hours pill badge (+6.5 hrs),
 *   Machine model & serial number, Client & City, HMR progression, Shift Date, Shift Time,
 *   Breakdown summary, and 7-day inline Edit pencil button
 * - Native Excel & PDF export integration via expo-file-system and expo-print / expo-sharing
 * - 44px minimum touch targets and native tactile haptics
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ActivityIndicator,
  Platform,
  RefreshControl,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { haptics } from '../../lib/haptics';
import { Pressable } from '../ui/touch/Pressable';
import {
  showToast,
  EmptyState,
  ErrorState,
  SlowNetworkBanner,
  FilterToolbar,
  FilterSidebar,
  FilterCategoryCard,
  FilterOptionGroup,
  Badge,
  ScrollAreaFlatList,
  useMorphOrigin,
  type MorphPressEvent,
  type ActiveFilterChip,
  type FilterOption,
} from '../ui';
import { useTheme } from '../ui/ThemeProvider';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { OperationLogListSkeleton } from './OperationsSkeleton';
import { SyncStatusBadge } from '../offline/SyncStatusBadge';
import { MobileOperatorHistoryCard } from './MobileOperatorHistoryCard';
import { useOfflineQueue } from '../../lib/offline/useOfflineQueue';

/**
 * Export-only native modules are resolved lazily on first CSV export so browsing the
 * operations history never registers expo-file-system / expo-sharing native modules.
 */
type HistoryExportModules = {
  Sharing: typeof import('expo-sharing');
  FileSystem: typeof import('expo-file-system/legacy');
};

let cachedHistoryExportModules: HistoryExportModules | null = null;

function loadHistoryExportModules(): HistoryExportModules {
  if (!cachedHistoryExportModules) {
    cachedHistoryExportModules = {
      Sharing: require('expo-sharing') as HistoryExportModules['Sharing'],
      FileSystem: require('expo-file-system/legacy') as HistoryExportModules['FileSystem'],
    };
  }
  return cachedHistoryExportModules;
}
import {
  FileSpreadsheet,
  Printer,
  AlertCircle,
  RotateCcw,
} from '../ui/icon';
import {
  formatDate,
  formatTo12Hour,
  formatExactTimestamp,
  parseBreakdownDetails,
  addDaysToDateStr,
  getISTDateString,
  DEFAULT_SEARCH_DEBOUNCE_MS,
} from '@reachinternational/utils';
import { isManagerOrAbove } from '@reachinternational/permissions';
import { Text } from '../ui/Text';
import { useHybridSearch } from '../../lib/hooks/useHybridSearch';
import { useOperatorHistoryInfiniteQuery, type HourLogRecord } from '../../lib/hooks/useOperationsData';
import { fetchOperationsExportLogs } from '../../lib/queries/operationsExport';
import { OperationsExportModal } from './OperationsExportModal';
import { downloadFileOnWeb } from '../../lib/utils/fileExport';
import { OperationsConflictBanner } from './OperationsConflictBanner';
import type { CollapsibleScrollChrome } from '../navigation/ScrollChromeContext';

export interface MobileOperatorHistoryTabProps {
  /** False while the Log History surface is inactive: pausing the infinite query stops polling. */
  isActive?: boolean;
  user: any;
  assignedMachine?: any;
  onEditLog?: (log: HourLogRecord) => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  pendingConflicts?: HourLogRecord[];
  showAllConflicts?: boolean;
  setShowAllConflicts?: (show: boolean | ((prev: boolean) => boolean)) => void;
  onOpenConflictModal?: (log: HourLogRecord) => void;
  chrome?: CollapsibleScrollChrome;
}

export type DateFilterPreset = 'all' | 'today' | 'yesterday' | 'week' | 'month';
export type ConditionFilterPreset = 'all' | 'normal' | 'breakdown';
export type SortPreset =
  | 'date_desc'
  | 'date_asc'
  | 'hours_desc'
  | 'hours_asc'
  | 'meter_desc'
  | 'meter_asc';

const DATE_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Dates' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'Past 7 Days' },
  { id: 'month', label: 'This Month' },
];

const CONDITION_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Logs' },
  { id: 'normal', label: 'Normal (No Faults)', dotColor: '#10b981' },
  { id: 'breakdown', label: 'Breakdown Logged', dotColor: '#ef4444' },
];

const SORT_OPTIONS: FilterOption[] = [
  { id: 'date_desc', label: 'Date: Newest First' },
  { id: 'date_asc', label: 'Date: Oldest First' },
  { id: 'hours_desc', label: 'Hours: High to Low' },
  { id: 'hours_asc', label: 'Hours: Low to High' },
  { id: 'meter_desc', label: 'End Meter: High to Low' },
  { id: 'meter_asc', label: 'End Meter: Low to High' },
];

const HISTORY_MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];
const HISTORY_MONTH_SHORT = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

function extractOperatorHistorySearchFields(log: HourLogRecord): Array<string | null | undefined> {
  const fields: Array<string | null | undefined> = [
    log.machine?.machine_id,
    log.machine_code,
    log.machine?.model,
    log.machine?.serial_number,
    (log.machine as { manufacturer?: string | null } | undefined)?.manufacturer,
    log.client?.company_name,
    (log.client as { name?: string | null } | undefined)?.name,
    log.client?.city,
    log.location,
    log.shift_code,
    log.shift,
    log.remarks,
    (log as { breakdown_reason?: string | null }).breakdown_reason,
    log.breakdown_duration,
    log.is_breakdown ? 'breakdown fault issue' : 'normal working',
  ];

  const rawDateStr = (log.log_date || '').split('T')[0];
  if (rawDateStr) {
    fields.push(rawDateStr, formatDate(log.log_date));
    const istToday = getISTDateString();
    if (rawDateStr === istToday) fields.push('today');
    if (rawDateStr === addDaysToDateStr(istToday, -1)) fields.push('yesterday');

    const [y, m, d] = rawDateStr.split('-');
    const monthNum = parseInt(m || '0', 10);
    const dayNum = parseInt(d || '0', 10);
    if (y && monthNum >= 1 && monthNum <= 12 && dayNum >= 1) {
      const fullMonth = HISTORY_MONTH_NAMES[monthNum - 1] || '';
      const shortMonth = HISTORY_MONTH_SHORT[monthNum - 1] || '';
      fields.push(
        `${d}-${m}-${y}`,
        `${d}/${m}/${y}`,
        `${dayNum}/${monthNum}/${y}`,
        `${dayNum}-${monthNum}-${y}`,
        `${d} ${shortMonth} ${y}`,
        `${d} ${fullMonth} ${y}`,
        `${d} ${shortMonth}`,
        `${shortMonth} ${d}`,
        `${d}-${shortMonth}`,
        `${shortMonth}-${d}`,
        fullMonth,
        shortMonth
      );
    }
  }

  if (log.created_at) {
    fields.push(formatExactTimestamp(log.created_at, false));
  }

  return fields;
}

export const MobileOperatorHistoryTab: React.FC<MobileOperatorHistoryTabProps> = React.memo(
  function MobileOperatorHistoryTab({
    isActive = true,
    user,
    assignedMachine,
    onEditLog,
    refreshing = false,
    onRefresh,
    pendingConflicts,
    showAllConflicts,
    setShowAllConflicts,
    onOpenConflictModal,
    chrome,
  }) {
    const { theme, isDark } = useTheme();
    const [search, setSearch] = useState('');
    const [dateFilter, setDateFilter] = useState<DateFilterPreset>('all');
    const [conditionFilter, setConditionFilter] = useState<ConditionFilterPreset>('all');
    const [sortBy, setSortBy] = useState<SortPreset>('date_desc');
    const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
    const [hasMountedExportModal, setHasMountedExportModal] = useState(false);
    const [showExportModal, setShowExportModal] = useState(false);
    const printMorph = useMorphOrigin({
      borderRadius: radiusNumeric.md,
      ghostLabel: 'Print',
    });
    const [isExportingExcel, setIsExportingExcel] = useState(false);

    const handleOpenPrintModal = useCallback(
      (e?: MorphPressEvent) => {
        printMorph.captureOrigin(e);
        setHasMountedExportModal(true);
        setShowExportModal(true);
      },
      [printMorph]
    );

    // Debounced search input to eliminate per-keystroke querying and UI thread hitching
    const [debouncedSearch, setDebouncedSearch] = useState('');
    useEffect(() => {
      const timer = setTimeout(() => {
        setDebouncedSearch(search);
      }, DEFAULT_SEARCH_DEBOUNCE_MS);
      return () => clearTimeout(timer);
    }, [search]);

    // Server-side virtualized infinite query (12 items/chunk)
    const {
      data: infiniteData,
      fetchNextPage,
      hasNextPage,
      isFetchingNextPage,
      isLoading,
      isFetching,
      isPlaceholderData,
      isError,
      error,
      refetch,
    } = useOperatorHistoryInfiniteQuery({
      operatorId: user?.id,
      fallbackMachine: assignedMachine,
      searchQuery: debouncedSearch,
      dateFilter,
      conditionFilter,
      sortBy,
      pageSize: 12,
      // Zero network while the tab is inactive; React Query resumes automatically on focus.
      enabled: isActive,
    });

    const [isSlowNetwork, setIsSlowNetwork] = useState(false);
    const [isSlowDismissed, setIsSlowDismissed] = useState(false);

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

    const { queue } = useOfflineQueue();

    const queuedShiftLogs = useMemo(() => {
      return queue
        .filter((m) => m.mutation_type === 'SUBMIT_HOUR_LOG')
        .filter((m) => {
          const payload = (m.payload || {}) as Record<string, any>;
          if (user?.id && payload.operator_id && payload.operator_id !== user.id) return false;
          if (assignedMachine?.id && payload.machine_id && payload.machine_id !== assignedMachine.id) return false;
          return true;
        })
        .map((m): HourLogRecord => {
          const payload = (m.payload || {}) as Record<string, any>;
          const startM = Number(payload.start_meter) || 0;
          const endM = Number(payload.end_meter) || startM;
          const runningHrs = payload.running_hours ?? Math.max(0, Math.round((endM - startM) * 10) / 10);
          return {
            id: m.id,
            machine_id: payload.machine_id || assignedMachine?.id || '',
            machine_code: payload.machine_code || assignedMachine?.machine_id || 'Equipment',
            operator_id: payload.operator_id || user?.id || '',
            log_date: payload.log_date || new Date().toISOString().split('T')[0],
            start_time: payload.start_time || '',
            end_time: payload.end_time || '',
            start_meter: startM,
            end_meter: endM,
            running_hours: runningHrs,
            overtime_hours: Number(payload.overtime_hours) || 0,
            client_id: payload.client_id || null,
            location: payload.location || null,
            remarks: payload.remarks || null,
            is_breakdown: Boolean(payload.is_breakdown),
            breakdown_reason: payload.breakdown_reason || null,
            shift_code: payload.shift_code || null,
            machine: assignedMachine || {
              id: payload.machine_id || '',
              machine_id: payload.machine_code || 'Equipment',
              model: assignedMachine?.model || 'Equipment',
              serial_number: assignedMachine?.serial_number || '',
              status: 'active',
            },
            client: payload.client_id
              ? {
                  id: payload.client_id,
                  company_name: payload.client_name || 'Client Site',
                  city: '',
                }
              : null,
            sync_status: m.status,
            created_at: new Date(m.created_at).toISOString(),
          } as HourLogRecord;
        });
    }, [queue, user?.id, assignedMachine]);

    // Flatten pages into linear array
    const serverLogs = useMemo(() => {
      if (!infiniteData?.pages) return [];
      return infiniteData.pages.flatMap((page) => page.logs);
    }, [infiniteData?.pages]);

    // Prepend queued offline shift logs seamlessly
    const combinedLogs = useMemo(() => {
      if (!queuedShiftLogs.length) return serverLogs;
      const existingKeys = new Set(
        serverLogs.map((l) => `${l.machine_id}_${l.log_date}_${(l.shift_code || '').toLowerCase()}`)
      );
      const pendingNonDuplicates = queuedShiftLogs.filter(
        (q) => !existingKeys.has(`${q.machine_id}_${q.log_date}_${(q.shift_code || '').toLowerCase()}`)
      );
      return [...pendingNonDuplicates, ...serverLogs];
    }, [queuedShiftLogs, serverLogs]);

    const historyScopeKey = `${user?.id || ''}:${dateFilter}:${conditionFilter}:${sortBy}`;

    const hybridHistorySearch = useHybridSearch<HourLogRecord>({
      searchQuery: search,
      committedQuery: debouncedSearch,
      baseItems: combinedLogs,
      filterKey: historyScopeKey,
      serverItems: debouncedSearch.trim() ? combinedLogs : null,
      serverQuery: infiniteData?.pages?.[0]?.searchQuery ?? '',
      isPlaceholderData,
      isFetching: isFetching && !isFetchingNextPage,
      extractSearchFields: extractOperatorHistorySearchFields,
      getId: (l) => l.id,
    });

    const filteredLogs = hybridHistorySearch.displayItems;
    const serverTotal = (infiniteData?.pages[0]?.totalCount ?? 0) + queuedShiftLogs.length;
    const totalCount = hybridHistorySearch.isSearchActive
      ? hybridHistorySearch.isShowingServerResults
        ? serverTotal
        : filteredLogs.length
      : serverTotal;

    // Calculate active sidebar filter count
    const activeFilterCount = useMemo(() => {
      let count = 0;
      if (dateFilter !== 'all') count++;
      if (conditionFilter !== 'all') count++;
      if (sortBy !== 'date_desc') count++;
      return count;
    }, [dateFilter, conditionFilter, sortBy]);

    const handleResetFilters = useCallback(() => {
      setSearch('');
      setDateFilter('all');
      setConditionFilter('all');
      setSortBy('date_desc');
    }, []);

    const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
      const chips: ActiveFilterChip[] = [];
      if (dateFilter !== 'all') {
        const opt = DATE_FILTER_OPTIONS.find((o) => o.id === dateFilter);
        chips.push({
          id: 'date',
          label: opt?.label || dateFilter,
          onClear: () => setDateFilter('all'),
        });
      }
      if (conditionFilter !== 'all') {
        const opt = CONDITION_FILTER_OPTIONS.find((o) => o.id === conditionFilter);
        chips.push({
          id: 'condition',
          label: opt?.label || conditionFilter,
          dotColor: opt?.dotColor,
          onClear: () => setConditionFilter('all'),
        });
      }
      if (sortBy !== 'date_desc') {
        const opt = SORT_OPTIONS.find((o) => o.id === sortBy);
        chips.push({
          id: 'sort',
          label: `Sort: ${opt?.label || sortBy}`,
          onClear: () => setSortBy('date_desc'),
        });
      }
      return chips;
    }, [dateFilter, conditionFilter, sortBy]);

    // Summary metrics for export modal and reporting
    const summaryMetrics = useMemo(() => {
      let totalRunningHours = 0;
      let totalOtHours = 0;
      let totalBreakdowns = 0;

      filteredLogs.forEach((log) => {
        totalRunningHours += Number(log.running_hours) || 0;
        totalOtHours += Number(log.overtime_hours) || 0;
        if (log.is_breakdown) totalBreakdowns += 1;
      });

      return {
        totalRunningHours: Math.round(totalRunningHours * 10) / 10,
        totalOtHours: Math.round(totalOtHours * 10) / 10,
        totalBreakdowns,
      };
    }, [filteredLogs]);

    const handleEndReached = useCallback(() => {
      if (hasNextPage && !isFetchingNextPage) {
        fetchNextPage();
      }
    }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

    // Handler: Export filtered logs to CSV / Excel directly with on-demand server fetch
    const handleExportExcel = useCallback(async () => {
      try {
        setIsExportingExcel(true);
        haptics.select();

        // 1. Fetch entire matching dataset from server without loading it into UI list memory
        const exportResult = await fetchOperationsExportLogs({
          viewMode: 'operator',
          operatorId: user?.id,
          search: debouncedSearch.trim() || undefined,
          month: dateFilter,
          condition: conditionFilter,
          sort: sortBy.startsWith('date_asc') ? 'date-asc' : 'date-desc',
        });

        const logsToExport = exportResult.success && exportResult.logs.length > 0
          ? exportResult.logs
          : filteredLogs;

        if (!logsToExport || logsToExport.length === 0) {
          showToast('info', 'No Logs', 'No machine logs found to export for the selected filters.');
          return;
        }

        const headers = [
          'Shift Date',
          'Machine Code',
          'Machine Model',
          'Serial Number',
          'Client',
          'Site Location',
          'Shift',
          'Start Meter',
          'End Meter',
          'Running Hours',
          'Start Time',
          'End Time',
          'Overtime (h)',
          'Breakdown',
          'Breakdown Duration',
          'Remarks',
          'Logged At',
        ];

        const rows = logsToExport.map((log) => [
          `"${formatDate(log.log_date)}"`,
          `"${log.machine_code || log.machine?.machine_id || ''}"`,
          `"${log.machine?.model || ''}"`,
          `"${log.machine?.serial_number || ''}"`,
          `"${log.client?.company_name || 'Base Yard'}"`,
          `"${log.location || log.client?.city || ''}"`,
          `"${log.shift_code || log.shift || ''}"`,
          Number(log.start_meter || 0).toFixed(1),
          Number(log.end_meter || 0).toFixed(1),
          Number(log.running_hours || 0).toFixed(1),
          `"${formatTo12Hour(log.start_time) || ''}"`,
          `"${formatTo12Hour(log.end_time) || ''}"`,
          log.overtime_hours ? String(log.overtime_hours) : '0',
          log.is_breakdown ? 'YES' : 'NO',
          `"${(log as any).breakdown_duration || ''}"`,
          `"${(log.remarks || '').replace(/"/g, '""')}"`,
          `"${log.created_at ? formatExactTimestamp(log.created_at, false) : ''}"`,
        ].join(','));

        const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
        const filename = `Machine_Logs_${getISTDateString()}.csv`;

        if (Platform.OS === 'web') {
          downloadFileOnWeb(csvContent, filename, 'text/csv;charset=utf-8;');
        } else {
          const { Sharing, FileSystem } = loadHistoryExportModules();
          const fileUri = `${FileSystem.documentDirectory}${filename}`;
          await FileSystem.writeAsStringAsync(fileUri, csvContent, {
            encoding: FileSystem.EncodingType.UTF8,
          });
          if (await Sharing.isAvailableAsync()) {
            await Sharing.shareAsync(fileUri, {
              mimeType: 'text/csv',
              dialogTitle: 'Export Machine Logs (CSV/Excel)',
              UTI: 'public.comma-separated-values-text',
            });
          } else {
            showToast('success', 'Export Complete', `Saved to ${fileUri}`);
          }
        }
        haptics.confirm();
      } catch (err: any) {
        console.error('[MobileOperatorHistoryTab] Export Excel error:', err);
        showToast('error', 'Export Error', err?.message || 'Failed to export logs.');
      } finally {
        setIsExportingExcel(false);
      }
    }, [user?.id, debouncedSearch, dateFilter, conditionFilter, sortBy, filteredLogs]);

    const keyExtractor = useCallback((item: HourLogRecord) => item.id, []);

    const renderLogItem = useCallback(
      ({ item }: { item: HourLogRecord }) => (
        <>
          <MobileOperatorHistoryCard
            log={item}
            onEditLog={onEditLog}
            isAdmin={isManagerOrAbove(user?.role)}
            style={styles.historyCardItem}
          />
          {item.sync_status && item.sync_status !== 'synced' ? (
            <SyncStatusBadge status={item.sync_status} />
          ) : null}
        </>
      ),
      [onEditLog]
    );

    const listHeaderElement = useMemo(() => {
      return (
        <View style={styles.headerContainer}>
          {/* Overtime Conflict Alert Banner */}
          {pendingConflicts && pendingConflicts.length > 0 && setShowAllConflicts && onOpenConflictModal && (
            <OperationsConflictBanner
              pendingConflicts={pendingConflicts}
              showAllConflicts={Boolean(showAllConflicts)}
              setShowAllConflicts={setShowAllConflicts}
              onOpenConflictModal={onOpenConflictModal}
            />
          )}

          {/* Slow Network Feedback Banner */}
          <SlowNetworkBanner
            visible={isSlowNetwork && !isSlowDismissed && isLoading}
            message="Slow network detected. Still loading historical shift logs..."
            onRetry={() => {
              void refetch();
            }}
            onDismiss={() => setIsSlowDismissed(true)}
            style={{ marginBottom: spacingNumeric.sm }}
          />

          {/* Ambient Cached Data Warning when background refresh fails */}
          {isError && filteredLogs.length > 0 && (
            <View
              style={[
                styles.cachedErrorBanner,
                {
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : 'rgba(239, 68, 68, 0.08)',
                },
              ]}
            >
              <AlertCircle size={15} color={theme.colors.error} />
              <Text
                variant="caption"
                style={[styles.cachedErrorText, { color: theme.colors.error }]}
              >
                Displaying cached shift logs. Unable to refresh records.
              </Text>
              <Pressable
                variant="buttonSecondary"
                haptic="tap"
                hitSlopToMin48
                onPress={() => {
                  void refetch();
                }}
                style={[
                  styles.cachedRetryChip,
                  {
                    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.18)' : 'rgba(239, 68, 68, 0.12)',
                  },
                ]}
              >
                <RotateCcw size={12} color={theme.colors.error} />
                <Text
                  variant="caption"
                  weight="semibold"
                  style={{ color: theme.colors.error }}
                >
                  Retry
                </Text>
              </Pressable>
            </View>
          )}

          {/* 1. Header & Unified Filter Section (Single-layer, no double card nesting) */}
          <View style={styles.headerBlock}>
            <View style={styles.headerTopRow}>
              <View style={styles.headerTitleWrap}>
                <Text variant="heading" style={[styles.headerTitle, { color: theme.colors.ink }]}>
                  Historical Machine Logs
                </Text>
                <Text variant="caption" style={[styles.headerSubtitle, { color: theme.colors.mute }]}>
                  {filteredLogs.length >= totalCount
                    ? `Showing ${totalCount} total logged shifts`
                    : `Showing ${filteredLogs.length} of ${totalCount} logged shifts`}
                </Text>
              </View>

              {/* Action CTAs: Export to Excel and Print/PDF Tonal Pills (>=44px touch targets) */}
              <View style={styles.headerActionsWrap}>
                <Pressable
                  variant="buttonSecondary"
                  haptic="tap"
                  hitSlopToMin48
                  onPress={handleExportExcel}
                  disabled={isExportingExcel}
                  style={[
                    styles.actionPillBtn,
                    {
                      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(16, 185, 129, 0.10)',
                    },
                  ]}
                  accessibilityLabel="Export Shift Logs to Excel"
                >
                  {isExportingExcel ? (
                    <ActivityIndicator size="small" color={isDark ? '#34d399' : '#059669'} />
                  ) : (
                    <FileSpreadsheet size={15} color={isDark ? '#34d399' : '#059669'} />
                  )}
                  <Text
                    variant="caption"
                    weight="semibold"
                    style={{ color: isDark ? '#34d399' : '#059669' }}
                  >
                    Export
                  </Text>
                </Pressable>

                <Animated.View
                  ref={printMorph.animatedRef}
                  collapsable={false}
                  style={printMorph.sourceAnimatedStyle}
                >
                  <Pressable
                    variant="buttonSecondary"
                    haptic="tap"
                    hitSlopToMin48
                    onPressIn={printMorph.onPressIn}
                    onPress={handleOpenPrintModal}
                    style={[
                      styles.actionPillBtn,
                      {
                        backgroundColor: isDark ? 'rgba(14, 165, 233, 0.14)' : 'rgba(2, 132, 199, 0.10)',
                      },
                    ]}
                    accessibilityLabel="Print or Export Shift Logs to PDF"
                  >
                    <Printer size={15} color={theme.colors.link} />
                    <Text
                      variant="caption"
                      weight="semibold"
                      style={{ color: theme.colors.link }}
                    >
                      Print
                    </Text>
                  </Pressable>
                </Animated.View>
              </View>
            </View>

            {/* 2. Canonical Search & Filter Toolbar */}
            <FilterToolbar
              searchQuery={search}
              onSearchChange={setSearch}
              placeholder="Search date (e.g. 19 Sep, today, remarks)..."
              isLoading={hybridHistorySearch.isAwaitingServerFirstHit}
              activeFilterCount={activeFilterCount}
              activeFilters={activeFilterChips}
              onResetFilters={handleResetFilters}
              showFilterToggle
              isFilterOpen={isFilterModalOpen}
              onToggleFilter={() => setIsFilterModalOpen(true)}
            />
          </View>
        </View>
      );
    }, [
      pendingConflicts,
      showAllConflicts,
      setShowAllConflicts,
      onOpenConflictModal,
      isSlowNetwork,
      isSlowDismissed,
      isLoading,
      refetch,
      isError,
      filteredLogs.length,
      totalCount,
      isDark,
      theme.colors.canvasElevated,
      theme.colors.hairline,
      theme.colors.ink,
      theme.colors.mute,
      theme.colors.link,
      theme.colors.canvas,
      handleExportExcel,
      isExportingExcel,
      printMorph.triggerRef,
      printMorph.onPressIn,
      handleOpenPrintModal,
      search,
      hybridHistorySearch.isAwaitingServerFirstHit,
      activeFilterCount,
      activeFilterChips,
      isFilterModalOpen,
      handleResetFilters,
    ]);

    const listEmptyElement = useMemo(() => {
      if (isLoading || (hybridHistorySearch.isAwaitingServerFirstHit && filteredLogs.length === 0)) {
        return <OperationLogListSkeleton count={4} />;
      }

      if (isError && filteredLogs.length === 0) {
        return (
          <ErrorState
            error={error}
            onRetry={() => {
              void refetch();
            }}
            title="Failed to Load Shift History"
            message="Unable to retrieve historical shift logs from the server. Check your connection and try again."
            retryLabel="Retry Shift Logs"
          />
        );
      }

      if (filteredLogs.length === 0) {
        if (search.trim() !== '') {
          return (
            <EmptyState
              variant="no-results"
              title="No Matching Shift Logs"
              description={`No shift logs match "${search}". Try clearing or modifying your search query.`}
              actionLabel="Clear Search"
              onAction={() => setSearch('')}
            />
          );
        }
        if (activeFilterCount > 0) {
          return (
            <EmptyState
              variant="filtered"
              title="No Logs for Active Filters"
              description="No shift logs match your active filter criteria. Reset filters to see all recorded logs."
              actionLabel="Reset Filters"
              onAction={handleResetFilters}
            />
          );
        }
        return (
          <EmptyState
            variant="empty"
            title="No Shift Logs Recorded"
            description="No shift logs have been recorded for this equipment yet."
          />
        );
      }

      return null;
    }, [
      isLoading,
      hybridHistorySearch.isAwaitingServerFirstHit,
      isError,
      filteredLogs.length,
      search,
      activeFilterCount,
      error,
      refetch,
      handleResetFilters,
    ]);

    const listFooterElement = useMemo(() => {
      if (filteredLogs.length === 0 || isLoading) return null;

      if (isFetchingNextPage) {
        return (
          <View style={styles.listFooter}>
            <ActivityIndicator size="small" color={theme.colors.link} />
            <Text variant="caption" style={[styles.listFooterText, { color: theme.colors.mute }]}>
              Loading more logs... ({filteredLogs.length} of {totalCount})
            </Text>
          </View>
        );
      }

      if (!hasNextPage && filteredLogs.length > 0) {
        return (
          <View style={styles.listEndDivider}>
            <View style={[styles.dividerLine, { backgroundColor: theme.colors.hairline }]} />
            <Text variant="caption" style={[styles.endOfListText, { color: theme.colors.mute }]}>
              All {totalCount} logs loaded
            </Text>
            <View style={[styles.dividerLine, { backgroundColor: theme.colors.hairline }]} />
          </View>
        );
      }

      return null;
    }, [
      filteredLogs.length,
      isLoading,
      isFetchingNextPage,
      hasNextPage,
      totalCount,
      theme.colors.link,
      theme.colors.mute,
      theme.colors.hairline,
    ]);

    return (
      <View style={{ flex: 1 }}>
        <ScrollAreaFlatList<HourLogRecord>
          chrome={chrome}
          data={filteredLogs}
          renderItem={renderLogItem}
          keyExtractor={keyExtractor}
          ListHeaderComponent={listHeaderElement}
          ListEmptyComponent={listEmptyElement || undefined}
          ListFooterComponent={listFooterElement || undefined}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          initialNumToRender={6}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={[
            styles.container,
            { paddingBottom: 120, paddingTop: chrome ? chrome.topInset + spacingNumeric.xs : 0 },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh || (() => void refetch())}
              progressViewOffset={chrome?.topInset}
              tintColor={theme.colors.link}
            />
          }
        />

      {/* 5. Reusable Filter Sidebar */}
      <FilterSidebar
        visible={isFilterModalOpen}
        onClose={() => setIsFilterModalOpen(false)}
        title="Filters & Sorting"
        activeFilterCount={activeFilterCount}
        onResetAll={handleResetFilters}
        onApply={() => setIsFilterModalOpen(false)}
        applyText={`Show ${totalCount} Record${totalCount === 1 ? '' : 's'}`}
        testID="operator-history-filter-sidebar"
      >
        <FilterCategoryCard
          title="Date Range"
          isFiltered={dateFilter !== 'all'}
          testID="category-date-range"
        >
          <FilterOptionGroup
            label="Date Range"
            mode="chips"
            value={dateFilter}
            options={DATE_FILTER_OPTIONS}
            onChange={(id) => setDateFilter(id as DateFilterPreset)}
          />
        </FilterCategoryCard>

        <FilterCategoryCard
          title="Status & Condition"
          isFiltered={conditionFilter !== 'all'}
          testID="category-status-condition"
        >
          <FilterOptionGroup
            label="Condition"
            mode="chips"
            value={conditionFilter}
            options={CONDITION_FILTER_OPTIONS}
            onChange={(id) => setConditionFilter(id as ConditionFilterPreset)}
          />
        </FilterCategoryCard>

        <FilterCategoryCard
          title="Sort By"
          isFiltered={sortBy !== 'date_desc'}
          badgeLabel="Custom"
          last
          testID="category-sorting-order"
        >
          <FilterOptionGroup
            label="Sort By"
            mode="list"
            value={sortBy}
            options={SORT_OPTIONS}
            onChange={(id) => setSortBy(id as SortPreset)}
          />
        </FilterCategoryCard>
      </FilterSidebar>

      {/* 4. Full-Featured Export & Print Modal (Web & Native Resilient) */}
      {hasMountedExportModal && (
        <OperationsExportModal
          visible={showExportModal}
          onClose={() => setShowExportModal(false)}
          origin={printMorph.origin}
          viewMode="operator"
          selectedEntityName={user?.full_name || 'Operator'}
          selectedMonthLabel={
            dateFilter === 'today'
              ? 'Today'
              : dateFilter === 'yesterday'
              ? 'Yesterday'
              : dateFilter === 'week'
              ? 'Past 7 Days'
              : dateFilter === 'month'
              ? 'This Month'
              : 'All Dates'
          }
          selectedMachineLabel={
            assignedMachine?.model
              ? `${assignedMachine.model}${assignedMachine.serial_number ? ` (SN: ${assignedMachine.serial_number})` : ''}`
              : undefined
          }
          totalRunningHours={summaryMetrics.totalRunningHours}
          totalOtHours={summaryMetrics.totalOtHours}
          totalBreakdowns={summaryMetrics.totalBreakdowns}
          supervisorName={user?.full_name || 'Operator'}
          selectedOperatorPhone={user?.phone || null}
          exportedByName={user?.full_name || 'Operator'}
          logs={filteredLogs}
          fetchParams={{
            viewMode: 'operator',
            operatorId: user?.id,
            search,
            month:
              dateFilter === 'today'
                ? 'today'
                : dateFilter === 'yesterday'
                ? 'yesterday'
                : dateFilter === 'week'
                ? 'week'
                : dateFilter === 'month'
                ? 'month'
                : 'all',
            condition: conditionFilter,
            sort: sortBy === 'date_asc' ? 'date-asc' : 'date-desc',
          }}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    paddingBottom: 110,
  },
  headerContainer: {
    marginBottom: 4,
  },
  listFooter: {
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listFooterText: {
    marginTop: 6,
  },
  listEndDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 24,
    marginVertical: 20,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  endOfListText: {},
  headerBlock: {
    marginHorizontal: spacingNumeric.md,
    marginBottom: spacingNumeric.sm,
    paddingTop: spacingNumeric.xs,
    gap: spacingNumeric.sm,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
  },
  headerSubtitle: {
    marginTop: 2,
  },
  headerActionsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionPillBtn: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radiusNumeric.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  historyCardItem: {
    marginHorizontal: spacingNumeric.md,
    marginBottom: 12,
  },
  cachedErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacingNumeric.md,
    paddingHorizontal: 12,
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
    borderRadius: radiusNumeric.sm,
    minHeight: 36,
  },
});

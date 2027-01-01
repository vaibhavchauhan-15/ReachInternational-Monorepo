import React, { startTransition, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import {
  useTheme,
  MobileHeader,
  HeaderActionItem,
  ConfirmDialog,
  SegmentedToggle,
  MotionTabGroup,
  MotionTabPane,
  ScrollArea,
  useToast,
  type MorphOriginSource,
} from '../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../components/navigation';
import { MeterLogModal } from '../../components/work/MeterLogModal';
import { getISTDateString } from '@reachinternational/utils';
import { MobileConflictResolutionModal } from '../../components/operations/MobileConflictResolutionModal';
import { OperationsExportModal } from '../../components/operations/OperationsExportModal';
import { supabase } from '../../lib/supabase';
import { useQueryClient } from '@tanstack/react-query';
import {
  useOperatorEntryContext,
  useOperatorHistoryCount,
  type HourLogRecord,
  type OperatorHistoryPageChunk,
} from '../../lib/hooks/useOperationsData';
import { MobileOperatorEntryCard } from '../../components/operations/MobileOperatorEntryCard';
import { MobileOperatorHistoryTab } from '../../components/operations/MobileOperatorHistoryTab';
import { MobileTodayShiftMonitorTab } from '../../components/operations/MobileTodayShiftMonitorTab';
import { AssignOperatorDrawer } from '../../components/assignments/AssignOperatorDrawer';
import type { TodayShiftMonitorRow } from '@reachinternational/types';
import { useAuth } from '../../lib/auth/useAuth';
import { spacingNumeric } from '@reachinternational/design-tokens';
import {
  formatDate,
  sanitizeDatabaseError,
} from '@reachinternational/utils';
import { useScreenSync } from '../../lib/offline';
import {
  AlertTriangle,
  Printer,
  UserPlus,
} from '../../components/ui/icon';
import {
  isManagerOrAbove,
  isSupervisorOrAbove,
  isRouteAllowedForRole,
  getMobileRoleHomeRoute,
} from '@reachinternational/permissions';

export type OpsTab = 'entry' | 'history' | 'today';
export type { LogsViewMode } from '../../components/operations/types';

export type { HourLogRecord };

/**
 * Module-level constant: an inline `[]` in the render body produces a new identity on every
 * render, which silently defeats React.memo on the memoized child tabs.
 */
const EMPTY_CONFLICTS: HourLogRecord[] = [];

/**
 * Tab visit order. Used only to decide which inactive surfaces can be released once the
 * user has been away from them for a while (see INACTIVE_TAB_UNMOUNT_MS).
 */
const TAB_ORDER: OpsTab[] = ['entry', 'history', 'today'];

/**
 * Inactive tab bodies are released after this window. Keeping a visited tab mounted makes
 * re-entry instant (0ms display toggle), but an indefinitely mounted roster/list would pin
 * its rows in the JS heap for the whole session — so it is dropped once it has been idle.
 */
const INACTIVE_TAB_UNMOUNT_MS = 5 * 60_000;

/**
 * Query-key groups reconciled by a manual/aggregate refresh. Declared at module scope so the
 * array identity is stable and the refresh callback is not recreated on every render.
 */
const ROSTER_REFRESH_KEYS = [
  ['operator', 'entry-context'],
  ['operator', 'history-infinite'],
  ['operator', 'history-count'],
  ['operator', 'history-logs'],
  ['operations', 'today-shift-monitor'],
  ['operations', 'today-shift-monitor-infinite'],
  ['operations', 'today-shift-summary'],
  ['dashboard'],
] as const;

const TAB_INDEX: Record<OpsTab, number> = {
  entry: 0,
  history: 1,
  today: 2,
};

export default function OperationsScreen() {
  const { theme, isDark } = useTheme();
  const { role, user, userProfile } = useAuth();
  const router = useRouter();
  const isAuthorizedForScreen = !role || isRouteAllowedForRole('/operations', role as any);

  useEffect(() => {
    if (role && !isAuthorizedForScreen) {
      router.replace(getMobileRoleHomeRoute(role) as any);
    }
  }, [role, isAuthorizedForScreen, router]);

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const isOperator = (role || '').toLowerCase() === 'operator';
  const userRoleLower = (role || '').toLowerCase();
  const isSuperAdmin = userRoleLower === 'super_admin';
  const isManagerTier = isManagerOrAbove(userRoleLower);
  const canFillShiftEntry = isSupervisorOrAbove(userRoleLower);
  const params = useLocalSearchParams<{ tab?: string; shift?: string; machine?: string; date?: string }>();

  const [activeTab, setActiveTab] = useState<OpsTab>(() => {
    if (params.tab === 'entry' || params.tab === 'history' || params.tab === 'today') {
      return params.tab as OpsTab;
    }
    return isOperator ? 'entry' : 'today';
  });

  // Lazy loading state: History tab & count are only fetched on first user visit
  const [hasLoadedHistory, setHasLoadedHistory] = useState(() => activeTab === 'history');

  // Lazy tab mounting: a surface is mounted only after its first visit. Once mounted it is
  // kept alive behind a 0ms display toggle so switching back is instant, then released after
  // an inactivity window so the JS heap stays flat across long sessions.
  const [mountedTabs, setMountedTabs] = useState<ReadonlySet<OpsTab>>(
    () => new Set<OpsTab>([activeTab])
  );

  useEffect(() => {
    setMountedTabs((prev) => (prev.has(activeTab) ? prev : new Set(prev).add(activeTab)));
  }, [activeTab]);

  const activeTabRef = useRef<OpsTab>(activeTab);
  activeTabRef.current = activeTab;

  useEffect(() => {
    const idleTabs = TAB_ORDER.filter((tab) => tab !== activeTab && mountedTabs.has(tab));
    if (idleTabs.length === 0) return;

    const timer = setTimeout(() => {
      setMountedTabs((prev) => {
        const current = activeTabRef.current;
        let changed = false;
        const next = new Set(prev);
        for (const tab of idleTabs) {
          if (tab !== current && next.has(tab)) {
            next.delete(tab);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, INACTIVE_TAB_UNMOUNT_MS);

    return () => clearTimeout(timer);
  }, [activeTab, mountedTabs]);

  const isScreenFocused = useIsFocused();
  const { width: windowWidth } = useWindowDimensions();
  const isWide = windowWidth > 640;
  const showSegmentedToggle =
    (isOperator || activeTab === 'entry' || activeTab === 'history') && activeTab !== 'today';
  const chrome = useCollapsibleScrollChrome({
    estimatedExtraHeight: showSegmentedToggle ? 67 : 0,
  });

  const {
    data: entryContext,
    isLoading: isEntryLoading,
    isError: isEntryError,
    error: entryError,
    refetch: refetchEntryContext,
  } = useOperatorEntryContext(
    isOperator ? user?.id : undefined,
    typeof params.date === 'string' ? params.date : undefined,
    typeof params.machine === 'string' ? params.machine : undefined,
    isScreenFocused && activeTab === 'entry'
  );

  // Lazy HEAD count query: runs only once the operator opens Log History
  const { data: operatorHistoryCount, isLoading: isHistoryCountLoading } = useOperatorHistoryCount(
    isOperator ? user?.id : undefined,
    isOperator && hasLoadedHistory && isScreenFocused && activeTab === 'history'
  );

  const lastParamTabRef = useRef(params.tab);
  const lastParamShiftRef = useRef(params.shift);

  useEffect(() => {
    const tabChanged = params.tab !== lastParamTabRef.current;
    const shiftChanged = params.shift !== lastParamShiftRef.current;

    lastParamTabRef.current = params.tab;
    lastParamShiftRef.current = params.shift;

    if (!tabChanged && !shiftChanged) return;

    chrome.reset();
    if (params.tab && (params.tab === 'entry' || params.tab === 'history' || params.tab === 'today')) {
      setActiveTab(params.tab as OpsTab);
      if (params.tab === 'history') {
        setHasLoadedHistory(true);
      }
    } else if (params.shift && isOperator) {
      setActiveTab('entry');
    }
  }, [params.tab, params.shift, isOperator, chrome]);

  // Assisted Shift Entry state for Supervisors/Managers/Admins
  const [assistedRow, setAssistedRow] = useState<TodayShiftMonitorRow | null>(null);
  const [assistedOpen, setAssistedOpen] = useState(false);
  const [assistedOrigin, setAssistedOrigin] = useState<MorphOriginSource | null>(null);
  const [hasMountedAssignDrawer, setHasMountedAssignDrawer] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [assignMachineId, setAssignMachineId] = useState<string | undefined>(undefined);
  const [assignOrigin, setAssignOrigin] = useState<MorphOriginSource | null>(null);
  const [assignDate, setAssignDate] = useState<string | undefined>(undefined);

  // Refreshing State
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Modals States
  const [showConflictModal, setShowConflictModal] = useState<boolean>(false);
  const [selectedConflictLog, setSelectedConflictLog] = useState<HourLogRecord | null>(null);
  const [showAllConflicts, setShowAllConflicts] = useState<boolean>(false);
  const [hasMountedExportModal, setHasMountedExportModal] = useState<boolean>(false);
  const [showExportModal, setShowExportModal] = useState<boolean>(false);
  const [exportOrigin, setExportOrigin] = useState<MorphOriginSource | null>(null);

  // Deletion state
  const [logToDelete, setLogToDelete] = useState<HourLogRecord | null>(null);
  const [isDeletingLog, setIsDeletingLog] = useState(false);

  // Edit Log state
  const [editingLogRecord, setEditingLogRecord] = useState<HourLogRecord | null>(null);

  // Single canonical refresh cascade.
  // Every group is marked stale (cheap, cache-only) but only ACTIVE queries are refetched:
  // a tab that is paused or was released for inactivity must never trigger a network read
  // from a refresh the user initiated on another surface. The data is reconciled lazily the
  // next time that tab is focused. invalidateQueries already refetches active queries, so the
  // entry-context query is NOT additionally refetched imperatively — that duplicated the RPC.
  const handleDataRefresh = useCallback(async () => {
    await Promise.all(
      ROSTER_REFRESH_KEYS.map((queryKey) =>
        queryClient.invalidateQueries({ queryKey, refetchType: 'active' })
      )
    );
  }, [queryClient]);

  useScreenSync({
    screen: 'operations',
    onRefresh: handleDataRefresh,
  });

  const handleEditLog = useCallback((log: HourLogRecord) => {
    setEditingLogRecord(log);
  }, []);

  const handleDeleteLog = useCallback(
    (log: HourLogRecord) => {
      if (!isSuperAdmin) {
        toast('error', 'Permission Denied', 'Only Super Admin is authorized to delete daily running hour logs.');
        return;
      }
      setLogToDelete(log);
    },
    [isSuperAdmin, toast]
  );

  const handleConfirmDeleteLog = useCallback(async () => {
    if (!logToDelete) return;
    const log = logToDelete;
    setIsDeletingLog(true);

    // Optimistic removal: drop the row from every cached history surface before the network
    // call so the list responds immediately, then roll back on failure / reconcile on success.
    const historyInfiniteSnapshot = queryClient.getQueriesData<OperatorHistoryPageChunk>({
      queryKey: ['operator', 'history-infinite'],
    });
    const historyListSnapshot = queryClient.getQueriesData<HourLogRecord[]>({
      queryKey: ['operator', 'history-logs'],
    });
    const historyCountSnapshot = queryClient.getQueriesData<number>({
      queryKey: ['operator', 'history-count'],
    });

    const rollback = () => {
      historyInfiniteSnapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));
      historyListSnapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));
      historyCountSnapshot.forEach(([key, data]) => queryClient.setQueryData(key, data));
    };

    queryClient.setQueriesData<OperatorHistoryPageChunk>(
      { queryKey: ['operator', 'history-infinite'] },
      (page) =>
        page
          ? {
              ...page,
              logs: page.logs.filter((l) => l.id !== log.id),
              totalCount: Math.max(0, page.totalCount - 1),
            }
          : page
    );
    queryClient.setQueriesData<HourLogRecord[]>(
      { queryKey: ['operator', 'history-logs'] },
      (logs) => (Array.isArray(logs) ? logs.filter((l) => l.id !== log.id) : logs)
    );
    queryClient.setQueriesData<number>({ queryKey: ['operator', 'history-count'] }, (count) =>
      typeof count === 'number' ? Math.max(0, count - 1) : count
    );

    try {
          // Atomic server-side deletion: re-checks Super Admin authority, deletes the log,
    // recomputes machines.hour_meter and writes the audit row in one transaction.
    const { data: rpcRes, error } = await supabase.rpc('delete_machine_hour_log', {
      p_log_id: log.id,
    });
    if (error) {
      rollback();
      toast('error', 'Delete Failed', sanitizeDatabaseError(error, 'Failed to delete log.').message);
      return;
    }
    if (rpcRes?.success === false) {
      rollback();
      toast('error', 'Delete Failed', rpcRes?.error || 'Failed to delete log.');
      return;
    }
      toast('success', 'Daily Log Deleted', `The running hour log for ${log.machine?.model || log.machine_code || 'equipment'} has been deleted.`);
      setLogToDelete(null);
      await handleDataRefresh();
    } catch (err: any) {
      rollback();
      toast('error', 'Delete Failed', sanitizeDatabaseError(err, 'Failed to delete log.').message);
    } finally {
      setIsDeletingLog(false);
    }
  }, [logToDelete, handleDataRefresh, toast, queryClient]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await handleDataRefresh();
    setRefreshing(false);
  }, [handleDataRefresh]);

  const pendingConflicts = EMPTY_CONFLICTS;

  const handleOpenConflictModal = useCallback((log: HourLogRecord) => {
    setSelectedConflictLog(log);
    setShowConflictModal(true);
  }, []);

  // Stable close handlers: these are passed to always-mounted, memoized modals, so an inline
  // arrow here would re-render the whole modal tree on every Operations render.
  const handleCloseEditLog = useCallback(() => setEditingLogRecord(null), []);
  const handleCloseConflictModal = useCallback(() => setShowConflictModal(false), []);
  const handleOpenExportModal = useCallback((origin?: MorphOriginSource | null) => {
    setExportOrigin(origin ?? null);
    setHasMountedExportModal(true);
    setShowExportModal(true);
  }, []);

  const handleCloseExportModal = useCallback(() => setShowExportModal(false), []);
  const handleCloseAssistedRow = useCallback(() => setAssistedOpen(false), []);
  const handleCloseDeleteDialog = useCallback(() => setLogToDelete(null), []);

  const handleAssignModalSuccess = useCallback(() => {
    // Prefix invalidation also covers the paginated `today-shift-monitor-infinite` roster
    queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-monitor'] });
    queryClient.invalidateQueries({ queryKey: ['operations', 'today-shift-summary'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  }, [queryClient]);

  const handleMonitorEnterLog = useCallback(
    (row: TodayShiftMonitorRow, origin?: MorphOriginSource | null) => {
      if (canFillShiftEntry) {
        setAssistedOrigin(origin ?? null);
        setAssistedRow(row);
        setAssistedOpen(true);
      }
    },
    [canFillShiftEntry]
  );

  const handleOpenAssignModal = useCallback(
    (machineId?: string, date?: string, origin?: MorphOriginSource | null) => {
      setHasMountedAssignDrawer(true);
      setAssignOrigin(origin ?? null);
      setAssignMachineId(machineId);
      setAssignDate(date);
      setIsAssignModalOpen(true);
    },
    []
  );
  const handleCloseAssignModal = useCallback(() => {
    setIsAssignModalOpen(false);
    setAssignMachineId(undefined);
    setAssignDate(undefined);
  }, []);

  const headerActions = useMemo<HeaderActionItem[]>(() => {
    const list: HeaderActionItem[] = [];

    if (!isOperator) {
      list.push({
        id: 'assign-operator',
        label: 'Assign Operator',
        icon: <UserPlus size={16} color={theme.colors.link} />,
        onPress: (origin) => handleOpenAssignModal(undefined, undefined, origin),
      });
    }

    list.push({
      id: 'export-print',
      label: 'Export / Print Report',
      icon: <Printer size={16} color={theme.colors.ink} />,
      onPress: (origin) => handleOpenExportModal(origin),
    });

    return list;
  }, [theme.colors.ink, theme.colors.link, isOperator, handleOpenAssignModal, handleOpenExportModal]);

  const toggleOptions = useMemo(
    () => [
      { id: 'entry' as const, label: 'Shift' },
      {
        id: 'history' as const,
        label: 'Log History',
        count: isOperator && !isHistoryCountLoading && operatorHistoryCount && operatorHistoryCount > 0 ? operatorHistoryCount : undefined,
      },
    ],
    [isOperator, isHistoryCountLoading, operatorHistoryCount]
  );
  const segmentedItems = toggleOptions;

  const pendingParamTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (pendingParamTimerRef.current) {
        clearTimeout(pendingParamTimerRef.current);
      }
    };
  }, []);

  const handleTabChange = useCallback(
    (tab: 'entry' | 'history') => {
      chrome.reset();
      lastParamTabRef.current = tab;
      startTransition(() => {
        setActiveTab(tab);
        if (tab === 'history') {
          setHasLoadedHistory(true);
        }
      });
      if (pendingParamTimerRef.current) {
        clearTimeout(pendingParamTimerRef.current);
      }
      // Defer URL param synchronization until the pill & shared-axis slide settle cleanly
      pendingParamTimerRef.current = setTimeout(() => {
        pendingParamTimerRef.current = null;
        router.setParams({ tab });
      }, 280);
    },
    [router, chrome]
  );

  const activeTabIndex = TAB_INDEX[activeTab] ?? 0;

  if (role && !isAuthorizedForScreen) {
    return null;
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>

      {/* 1. TOP STANDARDIZED MOBILE HEADER + SEGMENTED TOGGLE (AUTO-HIDE ON SCROLL) */}
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title={isOperator ? 'Operations' : "Today's Shift Logs"}
          showBack={true}
          backRoute="/dashboard"
          actions={headerActions}
        />

        {showSegmentedToggle && (
          <View
            style={[
              styles.segmentedToggleWrapper,
              {
                backgroundColor: theme.colors.canvas,
                borderBottomColor: theme.colors.hairline,
              },
            ]}
          >
            <View style={styles.segmentedToggleOuter}>
              <View style={[styles.segmentedToggleInner, isWide && styles.segmentedToggleInnerWide]}>
                <SegmentedToggle<'entry' | 'history'>
                  value={activeTab === 'history' ? 'history' : 'entry'}
                  onChange={handleTabChange}
                  options={segmentedItems}
                  size="md"
                  fullWidth
                  accessibilityLabel="Operations mode switcher"
                />
              </View>
            </View>
          </View>
        )}
      </CollapsibleTopChrome>

      {/* 2. TAB PANES STAGE — Keep visited tabs alive with smooth 60/120fps UI-thread directional glide */}
      <View style={styles.tabStage}>
        <MotionTabGroup activeIndex={activeTabIndex}>
          {(isOperator || mountedTabs.has('entry')) && (
            <MotionTabPane
              key="entry-tab"
              mode="fill"
              active={activeTab === 'entry'}
              index={TAB_INDEX.entry}
              activeIndex={activeTabIndex}
              style={styles.tabContainer}
            >
            <ScrollArea
              chrome={activeTab === 'entry' ? chrome : undefined}
              style={styles.contentScroll}
              contentContainerStyle={[
                styles.contentContainer,
                { paddingHorizontal: 0, paddingTop: chrome.topInset + spacingNumeric.sm },
              ]}
              scrollEventThrottle={16}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={onRefresh}
                  progressViewOffset={chrome.topInset}
                  tintColor={theme.colors.link}
                />
              }
            >
              <MobileOperatorEntryCard
                isActive={isScreenFocused && activeTab === 'entry'}
                entryContext={entryContext}
                isLoading={isEntryLoading}
                isError={isEntryError}
                error={entryError}
                onRetry={refetchEntryContext}
                onSuccess={handleDataRefresh}
                initialShift={typeof params.shift === 'string' ? params.shift : undefined}
                initialMachine={typeof params.machine === 'string' ? params.machine : undefined}
                initialDate={typeof params.date === 'string' ? params.date : undefined}
              />
            </ScrollArea>
          </MotionTabPane>
        )}

        {/* 2.5. TODAY'S SHIFT MONITOR (SUPERVISORS / MANAGERS / ADMINS) */}
        {!isOperator && mountedTabs.has('today') && (
          <MotionTabPane
            key="today-tab"
            mode="fill"
            active={activeTab === 'today'}
            index={TAB_INDEX.today}
            activeIndex={activeTabIndex}
            style={styles.todayContainer}
          >
            <MobileTodayShiftMonitorTab
              isActive={isScreenFocused && activeTab === 'today'}
              actorId={user?.id}
              userRole={role || userProfile?.role}
              onEnterLog={handleMonitorEnterLog}
              onOpenAssignDrawer={handleOpenAssignModal}
              chrome={activeTab === 'today' ? chrome : undefined}
              refreshing={refreshing}
              onRefresh={onRefresh}
            />
          </MotionTabPane>
        )}

        {/* 3. TAB: OPERATOR LOG HISTORY (Lazy loaded on first visit, kept alive for instant re-entry) */}
        {mountedTabs.has('history') && hasLoadedHistory && (
          <MotionTabPane
            key="history-tab"
            mode="fill"
            active={activeTab === 'history'}
            index={TAB_INDEX.history}
            activeIndex={activeTabIndex}
            style={styles.historyContainer}
          >
            <MobileOperatorHistoryTab
              isActive={isScreenFocused && activeTab === 'history'}
              user={user}
              assignedMachine={entryContext?.machine}
              onEditLog={isManagerTier ? handleEditLog : undefined}
              refreshing={refreshing}
              onRefresh={onRefresh}
              pendingConflicts={pendingConflicts}
              showAllConflicts={showAllConflicts}
              setShowAllConflicts={setShowAllConflicts}
              onOpenConflictModal={handleOpenConflictModal}
              chrome={activeTab === 'history' ? chrome : undefined}
            />
          </MotionTabPane>
          )}
        </MotionTabGroup>
      </View>

      {/* Edit Machine Hour Log Modal (SuperAdmin / Admin / Manager) */}
      {editingLogRecord && isManagerTier && (
        <MeterLogModal
          visible={Boolean(editingLogRecord)}
          onClose={handleCloseEditLog}
          existingLog={editingLogRecord}
          machineId={editingLogRecord.machine_id}
          machineCode={editingLogRecord.machine?.machine_id || editingLogRecord.machine_code}
          model={editingLogRecord.machine?.model}
          serialNumber={editingLogRecord.machine?.serial_number}
          targetOperatorName={editingLogRecord.operator?.full_name || undefined}
          targetOperatorEmployeeId={(editingLogRecord.operator as { employee_id?: string | null } | undefined)?.employee_id || undefined}
          currentUserId={user?.id || userProfile?.id}
          currentUserRole={role || userProfile?.role}
          currentUserName={userProfile?.full_name}
          onSubmit={async () => {
            setEditingLogRecord(null);
            await handleDataRefresh();
          }}
        />
      )}

      {/* Review Overtime Conflict Modal */}
      {showConflictModal && selectedConflictLog ? (
        <MobileConflictResolutionModal
        visible={showConflictModal}
        onClose={handleCloseConflictModal}
        log={selectedConflictLog}
        currentUserId={user?.id || ''}
        onSuccess={handleDataRefresh}
      />

      ) : null}

      {/* Export / Print Modal (Loaded strictly on demand with server-side fetch) */}
      {hasMountedExportModal && (
        <OperationsExportModal
          visible={showExportModal}
          onClose={handleCloseExportModal}
          origin={exportOrigin}
          fetchParams={{
            viewMode: isOperator ? 'operator' : 'machine',
            operatorId: isOperator ? user?.id : undefined,
          }}
          viewMode={isOperator ? 'operator' : 'machine'}
          selectedEntityName={isOperator ? (userProfile?.full_name || 'Operator') : 'All Equipment'}
          selectedMonthLabel="All Months"
          supervisorName={userProfile?.full_name || 'Supervisor'}
        />
      )}

      {/* Assisted Shift Entry Modal for Supervisors, Managers & Admins */}
      {assistedRow && canFillShiftEntry && (
        <MeterLogModal
          visible={assistedOpen && Boolean(assistedRow && canFillShiftEntry)}
          onClose={handleCloseAssistedRow}
          origin={assistedOrigin}
          machineId={assistedRow.machine_id}
          machineCode={assistedRow.machine_code}
          model={assistedRow.machine_model || undefined}
          serialNumber={assistedRow.machine_serial_number || undefined}
          targetOperatorId={assistedRow.operator_id || undefined}
          targetOperatorName={assistedRow.operator_name || undefined}
          targetOperatorEmployeeId={assistedRow.operator_employee_id || undefined}
          currentUserId={user?.id || userProfile?.id}
          currentUserRole={role || userProfile?.role}
          currentUserName={userProfile?.full_name}
          initialClientId={assistedRow.client_id || undefined}
          initialClientShiftType={assistedRow.client_shift_type === 'variable' ? 'variable' : 'fixed'}
          initialShiftCode={assistedRow.client_shift_type === 'variable' ? undefined : (assistedRow.shift_code || undefined)}
          initialAssignedShiftCodes={assistedRow.client_shift_type !== 'variable' && assistedRow.shift_code ? [assistedRow.shift_code] : undefined}
          initialStartMeter={
            assistedRow.status === 'entered' && isManagerTier && assistedRow.start_meter != null
              ? assistedRow.start_meter
              : ((!assistedRow.log_date || assistedRow.log_date === getISTDateString())
                  ? (assistedRow.current_meter ?? assistedRow.end_meter ?? assistedRow.start_meter ?? undefined)
                  : undefined)
          }
          initialLogDate={assistedRow.log_date || undefined}
          editingLogId={assistedRow.status === 'entered' && isManagerTier ? (assistedRow.log_id || undefined) : undefined}
          onSubmit={(submittedLog?: any) => {
            const targetAssisted = assistedRow;
            setAssistedOpen(false);
            if (targetAssisted && !(targetAssisted.status === 'entered' && isManagerTier && submittedLog?.machine_changed)) {
              queryClient.setQueriesData<TodayShiftMonitorRow[]>(
                { queryKey: ['operations', 'today-shift-monitor'] },
                (oldRows) => {
                  if (!oldRows) return oldRows;
                  return oldRows.map((r) => {
                    const isMatch =
                      (r.machine_id === targetAssisted.machine_id && r.operator_id === targetAssisted.operator_id) ||
                      (r.machine_id === targetAssisted.machine_id && r.shift_code === targetAssisted.shift_code);
                    if (isMatch) {
                      return {
                        ...r,
                        status: 'entered' as const,
                        start_meter: submittedLog?.start_meter ?? r.start_meter,
                        end_meter: submittedLog?.end_meter ?? r.end_meter,
                        running_hours: submittedLog?.running_hours ?? r.running_hours,
                      };
                    }
                    return r;
                  });
                }
              );
            }
            void handleDataRefresh();
          }}
        />
      )}

      {/* 5. SINGLE CANONICAL ASSIGN OPERATOR DRAWER (LAZY MOUNTED ON FIRST OPEN) */}
      {hasMountedAssignDrawer && (
        <AssignOperatorDrawer
          visible={isAssignModalOpen}
          onClose={handleCloseAssignModal}
          origin={assignOrigin}
          initialMachineId={assignMachineId}
          initialAssignmentDate={assignDate}
          onSuccess={handleAssignModalSuccess}
        />
      )}

      {/* Delete Daily Running Hour Log Confirmation Dialog */}
      <ConfirmDialog
        visible={Boolean(logToDelete)}
        onClose={handleCloseDeleteDialog}
        onConfirm={handleConfirmDeleteLog}
        title="Delete Daily Running Hour Log"
        message={
          logToDelete
            ? `Are you sure you want to permanently delete the ${formatDate(logToDelete.log_date)} running hour log for ${
                logToDelete.machine?.model || logToDelete.machine_code || 'equipment'
              }? The machine hour meter will be recalculated.`
            : ''
        }
        confirmText="Yes, Delete"
        cancelText="Cancel"
        variant="danger"
        isLoading={isDeletingLog}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  tabStage: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  tabContainer: {
    flex: 1,
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
  },
  historyContainer: {
    flex: 1,
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
  },
  todayContainer: {
    flex: 1,
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
  },
  segmentedToggleWrapper: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.xs,
    paddingBottom: spacingNumeric.sm,
    borderBottomWidth: 1,
    width: '100%',
  },
  segmentedToggleOuter: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
  },
  segmentedToggleInner: {
    width: '100%',
  },
  segmentedToggleInnerWide: {
    maxWidth: 420,
  },
  contentScroll: {
    flex: 1,
  },
  contentContainer: {
    padding: spacingNumeric.md,
    paddingBottom: 110,
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center',
  },
});

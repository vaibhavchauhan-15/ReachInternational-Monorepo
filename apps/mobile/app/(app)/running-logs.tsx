import React, { useState, useEffect, useCallback, useMemo, startTransition } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,

  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import Animated from 'react-native-reanimated';
import { Pressable } from '../../components/ui/touch/Pressable';
import {
  useTheme,
  MobileHeader,
  EmptyState,
  ErrorState,
  PermissionDeniedView,
  SegmentedToggle,
  MotionDirectionalContent,
  Text,
  FilterToolbar,
  FilterSidebar,
  FilterCategoryCard,
  FilterOptionGroup,
  CustomDatePicker,
  useMorphOrigin,
  type ActiveFilterChip,
  type FilterOption,
  type MorphOriginSource,
  type MorphPressEvent,
} from '../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../components/navigation';
import {
  MobileConflictResolutionModal,
  OperationsExportModal,
  OperationLogListSkeleton,
  RunningLogShiftCard,
  RunningLogSummaryCard,
  RunningLogMachineHeaderCard,
  type LogsViewMode,
} from '../../components/operations';
import {
  useOperationsMasterData,
  useOperationsLogs,
  type HourLogRecord,
  type MachineWithAssignments,
} from '../../lib/hooks/useOperationsData';
import { useAuth } from '../../lib/auth/useAuth';
import { spacingNumeric, radiusNumeric } from '@reachinternational/design-tokens';
import {
  AlertTriangle,
  Download,
  RotateCcw,
} from '../../components/ui/icon';
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  compareLogsByShiftOrder,
  matchesClientSiteFilter,
  getISTDateString,
  type ClientSiteMatchTarget,
} from '@reachinternational/utils';
import { useHybridSearch } from '../../lib/hooks/useHybridSearch';

function extractRunningLogSearchFields(log: HourLogRecord) {
  return [
    log.machine_code,
    log.machine?.model,
    log.machine?.serial_number,
    log.operator?.full_name,
    (log.operator as any)?.phone,
    log.client?.company_name,
    log.location,
    log.shift,
    (log as any).shift_code,
    log.remarks,
    (log as any).breakdown_reason,
    log.log_date,
  ];
}

export type { HourLogRecord } from '../../lib/hooks/useOperationsData';

// Filter month dictionary (shared by every view mode)
const MONTH_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Months' },
  { id: '01', label: 'January' },
  { id: '02', label: 'February' },
  { id: '03', label: 'March' },
  { id: '04', label: 'April' },
  { id: '05', label: 'May' },
  { id: '06', label: 'June' },
  { id: '07', label: 'July' },
  { id: '08', label: 'August' },
  { id: '09', label: 'September' },
  { id: '10', label: 'October' },
  { id: '11', label: 'November' },
  { id: '12', label: 'December' },
  { id: 'custom', label: 'Custom Range' },
];

type RunningLogSortOption = 'date_desc' | 'date_asc' | 'hours_desc' | 'hours_asc' | 'meter_desc' | 'meter_asc';

const RUNNING_LOG_SORT_OPTIONS: FilterOption[] = [
  { id: 'date_desc', label: 'Date: Newest First' },
  { id: 'date_asc', label: 'Date: Oldest First' },
  { id: 'hours_desc', label: 'Running Hours: High to Low' },
  { id: 'hours_asc', label: 'Running Hours: Low to High' },
  { id: 'meter_desc', label: 'End Meter: High to Low' },
  { id: 'meter_asc', label: 'End Meter: Low to High' },
];

const LOGS_VIEW_ORDER: LogsViewMode[] = ['machine', 'client', 'operator'];
const LOGS_VIEW_OPTIONS: { id: LogsViewMode; label: string }[] = [
  { id: 'machine', label: 'Machine' },
  { id: 'client', label: 'Clients' },
  { id: 'operator', label: 'Operator' },
];

export default function RunningLogsScreen() {
  const { theme, isDark } = useTheme();
  const { role, user, userProfile } = useAuth();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWide = width > 640;

  // Guard: Restrict operator role from accessing Daily Running Logs
  const isOperator = (role || '').toLowerCase() === 'operator';
  const chrome = useCollapsibleScrollChrome({
    estimatedExtraHeight: 67,
    disabled: Boolean(role && isOperator),
  });

  // View Mode: 'machine' | 'client' | 'operator'
  const [logsViewMode, setLogsViewMode] = useState<LogsViewMode>('client');

  const handleLogsViewModeChange = useCallback(
    (mode: LogsViewMode) => {
      chrome.reset();
      startTransition(() => {
        setLogsViewMode(mode);
      });
    },
    [chrome]
  );

  const activeViewIndex = useMemo(() => {
    const idx = LOGS_VIEW_ORDER.indexOf(logsViewMode);
    return idx >= 0 ? idx : 0;
  }, [logsViewMode]);

  const getCurrentMonthValue = (): string => {
    const m = new Date().getMonth() + 1;
    return m < 10 ? `0${m}` : `${m}`;
  };

  // Filter States
  const [selectedMachineId, setSelectedMachineId] = useState<string>('');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [selectedSiteLocation, setSelectedSiteLocation] = useState<string>('');
  const [selectedClientMachineId, setSelectedClientMachineId] = useState<string>('all');
  const [selectedOperatorId, setSelectedOperatorId] = useState<string>('');
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthValue());
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [sortBy, setSortBy] = useState<RunningLogSortOption>('date_desc');

  // Filter drawer visibility (mounted lazily by FilterSidebar)
  const [filterPanelOpen, setFilterPanelOpen] = useState<boolean>(false);

  // Search
  const [search, setSearch] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Modals
  const [showConflictModal, setShowConflictModal] = useState<boolean>(false);
  const [selectedConflictLog, setSelectedConflictLog] = useState<HourLogRecord | null>(null);
  const [showExportModal, setShowExportModal] = useState<boolean>(false);

  // Search debounce
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(handler);
  }, [search]);

  // Master Data Hook
  const {
    data: masterData,
    isError: isMasterError,
    error: masterError,
    refetch: refetchMaster,
  } = useOperationsMasterData();

  const machinesList = useMemo(() => masterData?.machinesList || [], [masterData]);
  const clientsList = useMemo(() => masterData?.clientsList || [], [masterData]);
  const clientSites = useMemo(() => masterData?.clientSites || [], [masterData]);
  const activeOperators = useMemo(() => masterData?.activeOperators || [], [masterData]);

  // Initialize selections once master data arrives
  useEffect(() => {
    if (!masterData) return;
    if (!selectedClientId && masterData.clientsList.length > 0) {
      setSelectedClientId(masterData.clientsList[0].id);
    }
    if (!selectedMachineId && masterData.machinesList.length > 0) {
      setSelectedMachineId(masterData.machinesList[0].id);
    }
    if (!selectedOperatorId && masterData.activeOperators.length > 0) {
      setSelectedOperatorId(masterData.activeOperators[0].id);
    }
  }, [masterData, selectedClientId, selectedMachineId, selectedOperatorId]);

  // Build Normalized Query Filters for TanStack Query
  const logsQueryFilters = useMemo(() => {
    return {
      viewMode: logsViewMode,
      machineId: logsViewMode === 'machine' ? selectedMachineId : undefined,
      clientId: logsViewMode === 'client' ? selectedClientId : undefined,
      operatorId: logsViewMode === 'operator' ? selectedOperatorId : undefined,
      month: selectedMonth,
      customStart: selectedMonth === 'custom' ? customStartDate : undefined,
      customEnd: selectedMonth === 'custom' ? customEndDate : undefined,
      search: debouncedSearch || undefined,
      site: selectedSiteLocation || undefined,
    };
  }, [
    logsViewMode,
    selectedMachineId,
    selectedClientId,
    selectedOperatorId,
    selectedMonth,
    customStartDate,
    customEndDate,
    debouncedSearch,
    selectedSiteLocation,
  ]);

  // Query logs from TanStack Query (wait until masterData resolves initial active entity)
  const {
    data: rawLogsData,
    isLoading: isLogsLoading,
    isFetching: isLogsFetching,
    isPlaceholderData: isLogsPlaceholderData,
    isError: isLogsError,
    error: logsError,
    refetch: refetchLogs,
  } = useOperationsLogs(logsQueryFilters, Boolean(masterData));

  const logs = useMemo<HourLogRecord[]>(() => {
    return (rawLogsData as HourLogRecord[]) || [];
  }, [rawLogsData]);

  // On refresh handler
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refetchMaster(), refetchLogs()]);
    setRefreshing(false);
  }, [refetchMaster, refetchLogs]);

  // Compute Client Machines for selected client (includes historical machines from logs even if reassigned)
  const clientMachines = useMemo<MachineWithAssignments[]>(() => {
    if (!selectedClientId) return [];
    const directMachines = machinesList.filter((m) => m.client_id === selectedClientId);

    const logMachineIds = new Set<string>();
    logs.forEach((l) => {
      if ((l.client_id === selectedClientId || !l.client_id) && l.machine_id) {
        logMachineIds.add(l.machine_id);
      }
    });

    const knownIds = new Set(directMachines.map((m) => m.id));
    const additionalMachines = machinesList.filter(
      (m) => logMachineIds.has(m.id) && !knownIds.has(m.id)
    );
    additionalMachines.forEach((m) => knownIds.add(m.id));

    const synthesizedFromLogs: MachineWithAssignments[] = [];
    logs.forEach((l) => {
      if (l.machine_id && !knownIds.has(l.machine_id)) {
        knownIds.add(l.machine_id);
        const mObj = (l.machine || {}) as any;
        synthesizedFromLogs.push({
          ...mObj,
          id: l.machine_id,
          machine_id: mObj.machine_id || l.machine_code || l.machine_id,
          model: mObj.model || 'Equipment',
          serial_number: mObj.serial_number || null,
          client_id: selectedClientId,
        } as MachineWithAssignments);
      }
    });

    return [...directMachines, ...additionalMachines, ...synthesizedFromLogs];
  }, [selectedClientId, machinesList, logs]);

  // Active Client, Machine, and Operator Objects
  const activeClient = useMemo(() => {
    return clientsList.find((c) => c.id === selectedClientId) || clientsList[0] || null;
  }, [clientsList, selectedClientId]);

  const activeMachine = useMemo(() => {
    return machinesList.find((m) => m.id === selectedMachineId) || machinesList[0] || null;
  }, [machinesList, selectedMachineId]);

  const activeOperator = useMemo(() => {
    return activeOperators.find((o) => o.id === selectedOperatorId) || activeOperators[0] || null;
  }, [activeOperators, selectedOperatorId]);

  // Active selected client_site record & site count for accurate site_id / legacy location filtering
  const currentClientSites = useMemo(
    () => clientSites.filter((s) => !selectedClientId || s.client_id === selectedClientId),
    [clientSites, selectedClientId]
  );

  const selectedSiteRecord = useMemo<ClientSiteMatchTarget | null>(() => {
    if (!selectedSiteLocation) return null;
    return (
      (clientSites.find((s) => s.id === selectedSiteLocation) as unknown as ClientSiteMatchTarget) ||
      null
    );
  }, [clientSites, selectedSiteLocation]);

  // Scope-filter logs (view mode, entity, site, month, custom date range) without search delay
  const scopedLogs = useMemo(() => {
    return logs.filter((log) => {
      // Client view matching
      if (logsViewMode === 'client') {
        if (selectedClientId && log.client_id && log.client_id !== selectedClientId) {
          return false;
        }
        if (selectedSiteLocation) {
          const matchesSite = matchesClientSiteFilter(
            log as any,
            selectedSiteLocation,
            selectedSiteRecord,
            { totalClientSitesCount: currentClientSites.length }
          );
          if (!matchesSite) return false;
        }
        if (selectedClientMachineId && selectedClientMachineId !== 'all') {
          if (log.machine_id !== selectedClientMachineId) return false;
        }
      }

      // Machine view matching
      if (logsViewMode === 'machine') {
        if (selectedMachineId && log.machine_id && log.machine_id !== selectedMachineId) {
          return false;
        }
      }

      // Operator view matching
      if (logsViewMode === 'operator') {
        if (selectedOperatorId && log.operator_id && log.operator_id !== selectedOperatorId) {
          return false;
        }
      }

      // Month matching
      if (selectedMonth && selectedMonth !== 'all' && selectedMonth !== 'custom') {
        const logMonth = log.log_date ? log.log_date.slice(5, 7) : '';
        if (logMonth && logMonth !== selectedMonth) return false;
      }

      // Custom date range matching
      if (selectedMonth === 'custom' && customStartDate && customEndDate) {
        if (log.log_date && (log.log_date < customStartDate || log.log_date > customEndDate)) {
          return false;
        }
      }

      return true;
    });
  }, [
    logs,
    logsViewMode,
    selectedClientId,
    selectedSiteLocation,
    selectedClientMachineId,
    selectedMachineId,
    selectedOperatorId,
    selectedMonth,
    customStartDate,
    customEndDate,
    selectedSiteRecord,
    currentClientSites.length,
  ]);

  const logsFilterScopeKey = `${logsViewMode}:${selectedClientId}:${selectedSiteLocation}:${selectedClientMachineId}:${selectedMachineId}:${selectedOperatorId}:${selectedMonth}:${customStartDate}:${customEndDate}`;

  const hybridLogsSearch = useHybridSearch<HourLogRecord>({
    searchQuery: search,
    committedQuery: debouncedSearch,
    baseItems: scopedLogs,
    filterKey: logsFilterScopeKey,
    serverItems: debouncedSearch.trim() ? scopedLogs : null,
    isPlaceholderData: isLogsPlaceholderData,
    isFetching: isLogsLoading || isLogsFetching,
    extractSearchFields: extractRunningLogSearchFields,
    getId: (l) => l.id,
  });

  const filteredLogs = hybridLogsSearch.displayItems;
  const showLogsSkeleton =
    (isLogsLoading && filteredLogs.length === 0) || hybridLogsSearch.isAwaitingServerFirstHit;

  // Overall summary metrics for active view
  const summaryMetrics = useMemo(() => {
    let totalRunHours = 0;
    let totalWorkingHours = 0;
    let totalBreakdowns = 0;
    const dateSet = new Set<string>();

    filteredLogs.forEach((l) => {
      totalRunHours += Number(l.running_hours) || 0;
      totalWorkingHours +=
        (Number(l.normal_working_hours) || 8) + (Number(l.overtime_hours) || 0);
      if (l.is_breakdown) totalBreakdowns++;
      if (l.log_date) dateSet.add(l.log_date);
    });

    return {
      totalRunHours: Math.round(totalRunHours * 10) / 10,
      totalWorkingHours: Math.round(totalWorkingHours * 10) / 10,
      totalBreakdowns,
      totalDays: dateSet.size,
    };
  }, [filteredLogs]);

  // Group logs by machine for Client View
  const clientMachineGroups = useMemo(() => {
    if (logsViewMode !== 'client') return [];

    const logsByMachId = new Map<string, HourLogRecord[]>();
    filteredLogs.forEach((l) => {
      const mId = l.machine_id || (l.machine as any)?.id || 'unassigned';
      const existing = logsByMachId.get(mId);
      if (existing) {
        existing.push(l);
      } else {
        logsByMachId.set(mId, [l]);
      }
    });

    const targetMachineList: {
      machine: MachineWithAssignments;
      logs: HourLogRecord[];
      totalDays: number;
      totalRunHours: number;
      totalWorkingHours: number;
    }[] = [];

    // Prioritize selected machine if specific machine selected
    if (selectedClientMachineId && selectedClientMachineId !== 'all') {
      const machLogs = logsByMachId.get(selectedClientMachineId) || [];
      const mach =
        clientMachines.find((m) => m.id === selectedClientMachineId) ||
        (machLogs[0]?.machine
          ? ({
              ...machLogs[0].machine,
              id: selectedClientMachineId,
              client_id: selectedClientId,
            } as MachineWithAssignments)
          : undefined);
      if (mach) {
        const dates = new Set(machLogs.map((l) => l.log_date));
        const runH = machLogs.reduce((acc, cur) => acc + (Number(cur.running_hours) || 0), 0);
        const workH = machLogs.reduce(
          (acc, cur) =>
            acc + (Number(cur.normal_working_hours) || 8) + (Number(cur.overtime_hours) || 0),
          0
        );
        targetMachineList.push({
          machine: mach,
          logs: [...machLogs].sort((a, b) => {
            let cmp = 0;
            if (sortBy === 'date_asc') cmp = (a.log_date || '').localeCompare(b.log_date || '');
            else if (sortBy === 'hours_desc') cmp = (Number(b.running_hours) || 0) - (Number(a.running_hours) || 0);
            else if (sortBy === 'hours_asc') cmp = (Number(a.running_hours) || 0) - (Number(b.running_hours) || 0);
            else if (sortBy === 'meter_desc') cmp = (Number(b.end_meter) || 0) - (Number(a.end_meter) || 0);
            else if (sortBy === 'meter_asc') cmp = (Number(a.end_meter) || 0) - (Number(b.end_meter) || 0);
            else cmp = (b.log_date || '').localeCompare(a.log_date || '');
            return cmp !== 0 ? cmp : compareLogsByShiftOrder(a, b);
          }),
          totalDays: dates.size,
          totalRunHours: Math.round(runH * 10) / 10,
          totalWorkingHours: Math.round(workH * 10) / 10,
        });
      }
      return targetMachineList;
    }

    // All machines that belong to client OR appear anywhere in filtered logs
    const coveredIds = new Set<string>();
    const appendGroupForMachine = (mach: MachineWithAssignments, machLogs: HourLogRecord[]) => {
      coveredIds.add(mach.id);
      const dates = new Set(machLogs.map((l) => l.log_date));
      const runH = machLogs.reduce((acc, cur) => acc + (Number(cur.running_hours) || 0), 0);
      const workH = machLogs.reduce(
        (acc, cur) =>
          acc + (Number(cur.normal_working_hours) || 8) + (Number(cur.overtime_hours) || 0),
        0
      );
      targetMachineList.push({
        machine: mach,
        logs: [...machLogs].sort((a, b) => {
          let cmp = 0;
          if (sortBy === 'date_asc') cmp = (a.log_date || '').localeCompare(b.log_date || '');
          else if (sortBy === 'hours_desc') cmp = (Number(b.running_hours) || 0) - (Number(a.running_hours) || 0);
          else if (sortBy === 'hours_asc') cmp = (Number(a.running_hours) || 0) - (Number(b.running_hours) || 0);
          else if (sortBy === 'meter_desc') cmp = (Number(b.end_meter) || 0) - (Number(a.end_meter) || 0);
          else if (sortBy === 'meter_asc') cmp = (Number(a.end_meter) || 0) - (Number(b.end_meter) || 0);
          else cmp = (b.log_date || '').localeCompare(a.log_date || '');
          return cmp !== 0 ? cmp : compareLogsByShiftOrder(a, b);
        }),
        totalDays: dates.size,
        totalRunHours: Math.round(runH * 10) / 10,
        totalWorkingHours: Math.round(workH * 10) / 10,
      });
    };

    clientMachines.forEach((mach) => {
      const machLogs = logsByMachId.get(mach.id) || [];
      if (machLogs.length > 0) {
        appendGroupForMachine(mach, machLogs);
      }
    });

    for (const [mId, machLogs] of logsByMachId.entries()) {
      if (!coveredIds.has(mId) && machLogs.length > 0) {
        const mObj = (machLogs[0]?.machine || {}) as any;
        appendGroupForMachine(
          {
            ...mObj,
            id: mId,
            machine_id: mObj.machine_id || machLogs[0]?.machine_code || mId,
            model: mObj.model || 'Equipment',
            client_id: selectedClientId,
          } as MachineWithAssignments,
          machLogs
        );
      }
    }

    return targetMachineList;
  }, [logsViewMode, filteredLogs, selectedClientMachineId, selectedClientId, clientMachines, sortBy]);

  // Machine / Operator sorted logs list
  const sortedLogs = useMemo(() => {
    return [...filteredLogs].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'date_asc') cmp = (a.log_date || '').localeCompare(b.log_date || '');
      else if (sortBy === 'hours_desc') cmp = (Number(b.running_hours) || 0) - (Number(a.running_hours) || 0);
      else if (sortBy === 'hours_asc') cmp = (Number(a.running_hours) || 0) - (Number(b.running_hours) || 0);
      else if (sortBy === 'meter_desc') cmp = (Number(b.end_meter) || 0) - (Number(a.end_meter) || 0);
      else if (sortBy === 'meter_asc') cmp = (Number(a.end_meter) || 0) - (Number(b.end_meter) || 0);
      else cmp = (b.log_date || '').localeCompare(a.log_date || '');
      return cmp !== 0 ? cmp : compareLogsByShiftOrder(a, b);
    });
  }, [filteredLogs, sortBy]);

  // Direct single Export button in the mobile header (opens PDF/Print & CSV export sheet)
  const exportMorph = useMorphOrigin({
    borderRadius: radiusNumeric.full,
    ghostLabel: 'Export Report',
  });
  const [hasMountedExportModal, setHasMountedExportModal] = useState(false);
  const [exportOrigin, setExportOrigin] = useState<MorphOriginSource | null>(null);

  const handleOpenExportModal = useCallback(
    (e?: MorphPressEvent) => {
      setExportOrigin(exportMorph.captureOrigin(e));
      setHasMountedExportModal(true);
      setShowExportModal(true);
    },
    [exportMorph]
  );

  const handleOpenConflictModal = useCallback((log: HourLogRecord) => {
    setSelectedConflictLog(log);
    setShowConflictModal(true);
  }, []);

  const handleResetFilters = useCallback(() => {
    setSearch('');
    setSelectedMonth(getCurrentMonthValue());
    setSelectedSiteLocation('');
    setSelectedClientMachineId('all');
    setSelectedClientId(clientsList[0]?.id ?? '');
    setSelectedMachineId(machinesList[0]?.id ?? '');
    setSelectedOperatorId(activeOperators[0]?.id ?? '');
    setCustomStartDate('');
    setCustomEndDate('');
    setSortBy('date_desc');
  }, [clientsList, machinesList, activeOperators]);

  // ── Filter option dictionaries: derived once per master-data change ──
  const clientOptions = useMemo<FilterOption[]>(
    () =>
      clientsList.map((c) => ({
        id: c.id,
        label: c.company_name,
        description: c.city || undefined,
      })),
    [clientsList]
  );

  const siteOptions = useMemo<FilterOption[]>(() => {
    const currentClientSites = clientSites.filter((s) => s.client_id === selectedClientId);
    return [
      { id: 'all', label: 'All Sites & Locations' },
      ...currentClientSites.map((s) => ({
        id: s.id,
        label: `${s.code || s.site_code || 'S'} · ${s.site_name}`,
        description: s.address_full || s.city || undefined,
      })),
    ];
  }, [clientSites, selectedClientId]);

  const clientMachineOptions = useMemo<FilterOption[]>(
    () => [
      { id: 'all', label: 'All Machines' },
      ...clientMachines.map((m) => ({
        id: m.id,
        label: m.model || 'Equipment',
        description: m.machine_id ? `Code: ${m.machine_id}` : undefined,
      })),
    ],
    [clientMachines]
  );

  const machineOptions = useMemo<FilterOption[]>(
    () =>
      machinesList.map((m) => ({
        id: m.id,
        label: m.model || 'Equipment',
        description: m.machine_id ? `Code: ${m.machine_id}` : undefined,
      })),
    [machinesList]
  );

  const operatorOptions = useMemo<FilterOption[]>(
    () =>
      activeOperators.map((o) => ({
        id: o.id,
        label: o.full_name,
        description: o.employee_id ? `EMP: ${o.employee_id}` : undefined,
      })),
    [activeOperators]
  );

  // Active filter count excludes auto-selected default entity so count reflects intentional refinements.
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (logsViewMode === 'client') {
      if (selectedClientId && clientsList[0]?.id && selectedClientId !== clientsList[0].id) count += 1;
      if (selectedSiteLocation) count += 1;
      if (selectedClientMachineId && selectedClientMachineId !== 'all') count += 1;
    } else if (logsViewMode === 'machine') {
      if (selectedMachineId && machinesList[0]?.id && selectedMachineId !== machinesList[0].id) count += 1;
    } else if (logsViewMode === 'operator') {
      if (selectedOperatorId && activeOperators[0]?.id && selectedOperatorId !== activeOperators[0].id) count += 1;
    }
    if (selectedMonth !== getCurrentMonthValue()) count += 1;
    if (sortBy !== 'date_desc') count += 1;
    if (search.trim() !== '') count += 1;
    return count;
  }, [
    logsViewMode,
    selectedClientId,
    clientsList,
    selectedSiteLocation,
    selectedClientMachineId,
    selectedMachineId,
    machinesList,
    selectedOperatorId,
    activeOperators,
    selectedMonth,
    sortBy,
    search,
  ]);

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (logsViewMode === 'client') {
      if (selectedSiteLocation) {
        const opt = siteOptions.find((o) => o.id === selectedSiteLocation);
        chips.push({
          id: 'site',
          label: `Site: ${opt?.label || selectedSiteLocation}`,
          onClear: () => setSelectedSiteLocation(''),
        });
      }
      if (selectedClientMachineId && selectedClientMachineId !== 'all') {
        const opt = clientMachineOptions.find((o) => o.id === selectedClientMachineId);
        chips.push({
          id: 'machine',
          label: opt?.label || 'Machine',
          onClear: () => setSelectedClientMachineId('all'),
        });
      }
    }
    if (selectedMonth !== getCurrentMonthValue()) {
      const mOpt = MONTH_OPTIONS.find((o) => o.id === selectedMonth);
      chips.push({
        id: 'month',
        label: `Month: ${mOpt?.label || selectedMonth}`,
        onClear: () => {
          setSelectedMonth(getCurrentMonthValue());
          setCustomStartDate('');
          setCustomEndDate('');
        },
      });
    }
    if (sortBy !== 'date_desc') {
      const sOpt = RUNNING_LOG_SORT_OPTIONS.find((o) => o.id === sortBy);
      chips.push({
        id: 'sort',
        label: `Sort: ${sOpt?.label || sortBy}`,
        onClear: () => setSortBy('date_desc'),
      });
    }
    return chips;
  }, [
    logsViewMode,
    selectedSiteLocation,
    siteOptions,
    selectedClientMachineId,
    clientMachineOptions,
    selectedMonth,
    sortBy,
  ]);

  if (role && isOperator) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <CollapsibleTopChrome chrome={chrome}>
          <MobileHeader
            title="Daily Running Logs"
            showBack={true}
            backRoute="/dashboard"
          />
        </CollapsibleTopChrome>
        <View style={[styles.container, { paddingTop: chrome.topInset }]}>
          <PermissionDeniedView
            featureName="Daily Running Logs"
            currentRole={role}
            requiredRoles={['super_admin', 'admin', 'manager', 'supervisor']}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>


      {/* Main Header + View Mode Tabs (Auto-Hide on Scroll) */}
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Daily Running Logs"
          showBack={true}
          showQuickAccess={false}
          showMoreMenu={false}
          backRoute="/dashboard"
          rightAction={
            <Animated.View
              ref={exportMorph.animatedRef}
              collapsable={false}
              style={exportMorph.sourceAnimatedStyle}
            >
              <Pressable
                variant="plain"
                haptic="select"
                hitSlopToMin48={true}
                onPressIn={exportMorph.onPressIn}
                onPress={handleOpenExportModal}
                style={[
                  styles.headerExportBtn,
                  {
                    backgroundColor: theme.colors.canvasElevated,
                    borderColor: theme.colors.hairline,
                  },
                ]}
                accessibilityLabel="Export Report"
              >
                <Download size={15} color={theme.colors.link} strokeWidth={2} />
              </Pressable>
            </Animated.View>
          }
        />

        {/* 2. Top Navbar: Sliding Pill Segmented Toggle (Machine | Clients | Operator) */}
        <View
          style={[
            styles.segmentedToggleWrapper,
            {
              backgroundColor: theme.colors.canvas,
              borderBottomColor: theme.colors.hairline,
            },
          ]}
        >
          <View style={styles.segmentedToggleContainer}>
            <View style={[styles.segmentedToggleInner, isWide && styles.segmentedToggleInnerWide]}>
              <SegmentedToggle<LogsViewMode>
                value={logsViewMode}
                onChange={handleLogsViewModeChange}
                options={LOGS_VIEW_OPTIONS}
                size="md"
                tone="brand"
                activeColor="#0369a1"
                activeTextColor="#ffffff"
                fullWidth
              />
            </View>
          </View>
        </View>
      </CollapsibleTopChrome>

      {/* Main Scrollable Body */}
      <ScrollView
        {...chrome.scrollProps}
        style={styles.contentScroll}
        contentContainerStyle={[
          styles.contentContainer,
          { paddingTop: chrome.topInset + spacingNumeric.md },
        ]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            progressViewOffset={chrome.topInset}
            tintColor={theme.colors.link}
          />
        }
      >
        {/* Canonical filter toolbar: search + active chips + sidebar trigger */}
        <FilterToolbar
          searchQuery={search}
          onSearchChange={setSearch}
          placeholder="Search model, code, operator, remarks..."
          activeFilterCount={activeFilterCount}
          activeFilters={activeFilterChips}
          onResetFilters={handleResetFilters}
          isLoading={hybridLogsSearch.isSyncing}
          showFilterToggle
          isFilterOpen={filterPanelOpen}
          onToggleFilter={() => setFilterPanelOpen((prev) => !prev)}
          style={{ marginBottom: spacingNumeric.sm }}
        />

        {/* Canonical filter sidebar: one category-per-row right drawer */}
        <FilterSidebar
          visible={filterPanelOpen}
          onClose={() => setFilterPanelOpen(false)}
          title="Filters & Sorting"
          activeFilterCount={activeFilterCount}
          onResetAll={handleResetFilters}
          onApply={() => setFilterPanelOpen(false)}
          applyText={`Show ${filteredLogs.length} Log${filteredLogs.length === 1 ? '' : 's'}`}
          testID="running-logs-filter-sidebar"
        >
          {logsViewMode === 'client' && (
            <>
              <FilterCategoryCard
                title="Client"
                isFiltered={Boolean(selectedClientId && clientsList[0]?.id && selectedClientId !== clientsList[0].id)}
                testID="category-client"
              >
                <FilterOptionGroup
                  label="Client"
                  mode="accordion"
                  searchable
                  searchPlaceholder="Search client..."
                  value={selectedClientId || 'all'}
                  options={[{ id: 'all', label: 'All Clients' }, ...clientOptions]}
                  onChange={(val) => {
                    setSelectedClientId(val === 'all' ? '' : val);
                    setSelectedSiteLocation('');
                    setSelectedClientMachineId('all');
                  }}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="Site & Location"
                isFiltered={Boolean(selectedSiteLocation)}
                testID="category-site"
              >
                <FilterOptionGroup
                  label="Site"
                  mode={siteOptions.length > 6 ? 'accordion' : 'chips'}
                  searchable={siteOptions.length > 6}
                  searchPlaceholder="Search site..."
                  value={selectedSiteLocation || 'all'}
                  options={siteOptions}
                  onChange={(val) => setSelectedSiteLocation(val === 'all' ? '' : val)}
                />
              </FilterCategoryCard>

              <FilterCategoryCard
                title="Machine"
                isFiltered={Boolean(selectedClientMachineId && selectedClientMachineId !== 'all')}
                testID="category-client-machine"
              >
                <FilterOptionGroup
                  label="Machine"
                  mode={clientMachineOptions.length > 6 ? 'accordion' : 'chips'}
                  searchable={clientMachineOptions.length > 6}
                  searchPlaceholder="Search machine..."
                  value={selectedClientMachineId || 'all'}
                  options={clientMachineOptions}
                  onChange={setSelectedClientMachineId}
                />
              </FilterCategoryCard>
            </>
          )}

          {logsViewMode === 'machine' && (
            <FilterCategoryCard
              title="Machine"
              isFiltered={Boolean(selectedMachineId && machinesList[0]?.id && selectedMachineId !== machinesList[0].id)}
              testID="category-machine"
            >
              <FilterOptionGroup
                label="Machine"
                mode="accordion"
                searchable
                searchPlaceholder="Search machine..."
                value={selectedMachineId}
                options={machineOptions}
                onChange={setSelectedMachineId}
              />
            </FilterCategoryCard>
          )}

          {logsViewMode === 'operator' && (
            <FilterCategoryCard
              title="Operator"
              isFiltered={
                Boolean(selectedOperatorId) &&
                selectedOperatorId !== (activeOperators[0]?.id ?? '')
              }
              testID="category-operator"
            >
              <FilterOptionGroup
                label="Operator"
                mode="accordion"
                searchable
                searchPlaceholder="Search operator..."
                value={selectedOperatorId}
                options={operatorOptions}
                onChange={setSelectedOperatorId}
              />
            </FilterCategoryCard>
          )}

          <FilterCategoryCard
            title="Month"
            isFiltered={selectedMonth !== getCurrentMonthValue()}
            testID="category-month"
          >
            <FilterOptionGroup
              label="Month"
              mode="accordion"
              searchable
              searchPlaceholder="Search month..."
              value={selectedMonth}
              options={MONTH_OPTIONS}
              onChange={(val) => {
                setSelectedMonth(val);
                if (val === 'custom') {
                  const todayIst = getISTDateString();
                  if (!customStartDate) setCustomStartDate(`${todayIst.slice(0, 7)}-01`);
                  if (!customEndDate) setCustomEndDate(todayIst);
                }
              }}
            />
          </FilterCategoryCard>

          {selectedMonth === 'custom' && (
            <FilterCategoryCard title="Custom Date Range" testID="category-custom-range">
              <View style={styles.customDateStack}>
                <CustomDatePicker
                  label="Start Date"
                  outerLabel="Start Date"
                  showPrefix={false}
                  presentation="inline"
                  value={customStartDate}
                  onChange={(date) => setCustomStartDate(date)}
                  placeholder="DD-MM-YYYY"
                  allowAnyPast
                  allowAnyFuture
                  clearable
                />
                <CustomDatePicker
                  label="End Date"
                  outerLabel="End Date"
                  showPrefix={false}
                  presentation="inline"
                  value={customEndDate}
                  onChange={(date) => setCustomEndDate(date)}
                  placeholder="DD-MM-YYYY"
                  allowAnyPast
                  allowAnyFuture
                  clearable
                />
              </View>
            </FilterCategoryCard>
          )}

          <FilterCategoryCard
            title="Sort By"
            isFiltered={sortBy !== 'date_desc'}
            last
            testID="category-sort-by"
          >
            <FilterOptionGroup
              label="Sort Order"
              mode="list"
              value={sortBy}
              options={RUNNING_LOG_SORT_OPTIONS}
              onChange={(val) => setSortBy(val as RunningLogSortOption)}
            />
          </FilterCategoryCard>
        </FilterSidebar>

        {/* Smooth Directional Tab Transition Stage (Machine | Clients | Operator) */}
        <View style={styles.tabStageClip}>
          <MotionDirectionalContent activeKey={logsViewMode} index={activeViewIndex}>
            {(isLogsError || isMasterError) && filteredLogs.length > 0 && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  marginBottom: spacingNumeric.sm,
                  borderRadius: radiusNumeric.md,
                  borderWidth: 1,
                  backgroundColor: isDark ? 'rgba(239, 68, 68, 0.10)' : '#fef2f2',
                  borderColor: isDark ? 'rgba(239, 68, 68, 0.3)' : 'rgba(239, 68, 68, 0.25)',
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <AlertTriangle size={15} color={isDark ? '#f87171' : '#dc2626'} />
                  <Text
                    variant="caption"
                    style={{ color: isDark ? '#fca5a5' : '#b91c1c', flex: 1 }}
                    numberOfLines={2}
                  >
                    Displaying cached logs. Unable to refresh live running logs.
                  </Text>
                </View>
                <Pressable
                  variant="chip"
                  haptic="select"
                  hitSlopToMin48
                  onPress={onRefresh}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: radiusNumeric.sm,
                    borderWidth: 1,
                    borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : 'rgba(239, 68, 68, 0.25)',
                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#ffffff',
                  }}
                >
                  <RotateCcw size={12} color={isDark ? '#f87171' : '#dc2626'} />
                  <Text variant="caption" weight="semibold" style={{ color: isDark ? '#f87171' : '#dc2626' }}>
                    Retry
                  </Text>
                </Pressable>
              </View>
            )}

            {/* Results Count Summary */}
            {!isLogsLoading && logs.length > 0 && (
          <View style={styles.resultsCountRow}>
            <Text variant="caption" style={{ color: theme.colors.mute }}>
              Showing{' '}
              <Text variant="caption" weight="bold" style={{ color: theme.colors.ink }}>
                {filteredLogs.length}
              </Text>
              {' '}{filteredLogs.length === 1 ? 'shift log' : 'shift logs'}
            </Text>
          </View>
        )}

        {/* View Mode Content Feeds */}
        {showLogsSkeleton ? (
          <OperationLogListSkeleton count={4} />
        ) : (isLogsError || isMasterError) && filteredLogs.length === 0 ? (
          <ErrorState
            error={logsError || masterError}
            onRetry={onRefresh}
            actionLabel="Retry Loading Logs"
          />
        ) : logs.length === 0 && !search.trim() ? (
          <EmptyState
            title="No Running Logs Found"
            description="No running hour logs have been recorded in the platform."
          />
        ) : (
          <View style={styles.feedWrapper}>
            {/* 1. CLIENT VIEW: Summary Card + Machine Sub-Groups + Shift Cards */}
            {logsViewMode === 'client' && (
              <>
                <RunningLogSummaryCard
                  viewMode="client"
                  client={activeClient}
                  clientMachinesCount={clientMachines.length}
                  totalRunHours={summaryMetrics.totalRunHours}
                  totalWorkingHours={summaryMetrics.totalWorkingHours}
                  totalBreakdowns={summaryMetrics.totalBreakdowns}
                  totalDays={summaryMetrics.totalDays}
                />

                {clientMachineGroups.length === 0 ? (
                  <View
                    style={[
                      styles.quietEmptyCard,
                      {
                        backgroundColor: theme.colors.hairlineSoft,
                      },
                    ]}
                  >
                    <Text variant="body" weight="medium" style={{ color: theme.colors.mute, textAlign: 'center' }}>
                      {search.trim()
                        ? `No daily running hour logs matched "${search.trim()}".`
                        : 'No daily running hour logs found matching active filters.'}
                    </Text>
                  </View>
                ) : (
                  clientMachineGroups.map((group) => (
                    <View key={group.machine.id} style={styles.machineGroupBlock}>
                      <RunningLogMachineHeaderCard
                        model={group.machine.model || 'Equipment'}
                        serialNumber={group.machine.serial_number}
                        machineCode={group.machine.machine_id}
                        totalDays={group.totalDays}
                        totalRunHours={group.totalRunHours}
                        totalWorkingHours={group.totalWorkingHours}
                      />

                      {group.logs.map((log, idx) => (
                        <RunningLogShiftCard
                          key={log.id}
                          log={log}
                          logsViewMode="client"
                          searchTerm={search}
                          onOpenConflictModal={handleOpenConflictModal}
                          isLast={idx === group.logs.length - 1}
                        />
                      ))}
                    </View>
                  ))
                )}
              </>
            )}

            {/* 2. MACHINE VIEW: Summary Card + Shift Cards */}
            {logsViewMode === 'machine' && (
              <>
                <RunningLogSummaryCard
                  viewMode="machine"
                  machine={activeMachine}
                  totalRunHours={summaryMetrics.totalRunHours}
                  totalWorkingHours={summaryMetrics.totalWorkingHours}
                  totalBreakdowns={summaryMetrics.totalBreakdowns}
                  totalDays={summaryMetrics.totalDays}
                  onOpenHistoryModal={() => {
                    if (activeMachine?.id) {
                      router.push(`/machines?search=${activeMachine.machine_id || activeMachine.model}`);
                    }
                  }}
                />

                {sortedLogs.length === 0 ? (
                  <View
                    style={[
                      styles.quietEmptyCard,
                      {
                        backgroundColor: theme.colors.hairlineSoft,
                      },
                    ]}
                  >
                    <Text variant="body" weight="medium" style={{ color: theme.colors.mute, textAlign: 'center' }}>
                      {search.trim()
                        ? `No daily running hour logs matched "${search.trim()}".`
                        : 'No daily running hour logs found matching active filters.'}
                    </Text>
                  </View>
                ) : (
                  sortedLogs.map((log, idx) => (
                    <RunningLogShiftCard
                      key={log.id}
                      log={log}
                      logsViewMode="machine"
                      searchTerm={search}
                      onOpenConflictModal={handleOpenConflictModal}
                      isLast={idx === sortedLogs.length - 1}
                    />
                  ))
                )}
              </>
            )}

            {/* 3. OPERATOR VIEW: Summary Card + Shift Cards */}
            {logsViewMode === 'operator' && (
              <>
                <RunningLogSummaryCard
                  viewMode="operator"
                  operator={activeOperator}
                  totalRunHours={summaryMetrics.totalRunHours}
                  totalWorkingHours={summaryMetrics.totalWorkingHours}
                  totalBreakdowns={summaryMetrics.totalBreakdowns}
                  totalDays={summaryMetrics.totalDays}
                />

                {sortedLogs.length === 0 ? (
                  <View
                    style={[
                      styles.quietEmptyCard,
                      {
                        backgroundColor: theme.colors.hairlineSoft,
                      },
                    ]}
                  >
                    <Text variant="body" weight="medium" style={{ color: theme.colors.mute, textAlign: 'center' }}>
                      {search.trim()
                        ? `No daily running hour logs matched "${search.trim()}".`
                        : 'No daily running hour logs found matching active filters.'}
                    </Text>
                  </View>
                ) : (
                  sortedLogs.map((log, idx) => (
                    <RunningLogShiftCard
                      key={log.id}
                      log={log}
                      logsViewMode="operator"
                      searchTerm={search}
                      onOpenConflictModal={handleOpenConflictModal}
                      isLast={idx === sortedLogs.length - 1}
                    />
                  ))
                )}
              </>
            )}
          </View>
        )}
          </MotionDirectionalContent>
        </View>
      </ScrollView>

      {/* Conflict Resolution Modal */}
      {selectedConflictLog && (
        <MobileConflictResolutionModal
          visible={showConflictModal}
          log={selectedConflictLog as any}
          currentUserId={user?.id || ''}
          onClose={() => {
            setShowConflictModal(false);
            setSelectedConflictLog(null);
          }}
          onSuccess={() => {
            setShowConflictModal(false);
            setSelectedConflictLog(null);
            onRefresh();
          }}
        />
      )}

      {/* Export / Print Report Modal (Lazy mounted with Container Transform from header button) */}
      {hasMountedExportModal && (
        <OperationsExportModal
          visible={showExportModal}
          onClose={() => setShowExportModal(false)}
          origin={exportOrigin ?? exportMorph.origin}
          logs={filteredLogs}
        fetchParams={{
          viewMode: logsViewMode,
          entityId:
            logsViewMode === 'client'
              ? selectedClientId
              : logsViewMode === 'machine'
              ? selectedMachineId
              : selectedOperatorId,
          clientId: logsViewMode === 'client' ? selectedClientId : undefined,
          clientName:
            logsViewMode === 'client' ? activeClient?.company_name : undefined,
          machineId: logsViewMode === 'machine' ? selectedMachineId : undefined,
          operatorId:
            logsViewMode === 'operator' ? selectedOperatorId : undefined,
          site: selectedSiteLocation || undefined,
          clientMachineId:
            logsViewMode === 'client' && selectedClientMachineId !== 'all'
              ? selectedClientMachineId
              : undefined,
          month: selectedMonth,
          customStartDate:
            selectedMonth === 'custom' ? customStartDate : undefined,
          customEndDate: selectedMonth === 'custom' ? customEndDate : undefined,
          search: debouncedSearch || undefined,
          sort: sortBy === 'date_asc' ? 'date-asc' : 'date-desc',
        }}
        viewMode={logsViewMode}
        selectedEntityName={
          logsViewMode === 'client'
            ? activeClient?.company_name || 'All Clients'
            : logsViewMode === 'machine'
            ? activeMachine?.model || 'All Machines'
            : activeOperator?.full_name || 'All Operators'
        }
        selectedMonthLabel={
          selectedMonth === 'all'
            ? 'All Months'
            : selectedMonth === 'custom'
            ? `${customStartDate || 'Start'} to ${customEndDate || 'End'}`
            : MONTH_OPTIONS.find((m) => m.id === selectedMonth)?.label || selectedMonth || 'Selected Month'
        }
        selectedLocationLabel={
          selectedSiteLocation
            ? siteOptions.find((o) => o.id === selectedSiteLocation)?.label || selectedSiteLocation
            : undefined
        }
        clientId={logsViewMode === 'client' ? selectedClientId : undefined}
        selectedClientCity={logsViewMode === 'client' ? activeClient?.city || null : null}
        selectedClientState={logsViewMode === 'client' ? activeClient?.state || null : null}
        selectedSiteCity={
          logsViewMode === 'client' && selectedSiteLocation
            ? clientSites.find((s) => s.id === selectedSiteLocation)?.city || null
            : null
        }
        selectedSiteState={
          logsViewMode === 'client' && selectedSiteLocation
            ? clientSites.find((s) => s.id === selectedSiteLocation)?.state_name || null
            : null
        }
        selectedMachineModel={logsViewMode === 'machine' ? activeMachine?.model || null : null}
        selectedMachineSerial={logsViewMode === 'machine' ? activeMachine?.serial_number || null : null}
        selectedMachineManufacturer={
          logsViewMode === 'machine' ? activeMachine?.manufacturer || null : null
        }
        selectedOperatorPhone={logsViewMode === 'operator' ? activeOperator?.phone || null : null}
        exportedByName={userProfile?.full_name || user?.user_metadata?.full_name || '—'}
        selectedMachineLabel={
          logsViewMode === 'client' && selectedClientMachineId !== 'all'
            ? machinesList.find((m) => m.id === selectedClientMachineId)
                ?.model ||
              machinesList.find((m) => m.id === selectedClientMachineId)
                ?.machine_id ||
              undefined
            : undefined
        }
        totalRunningHours={summaryMetrics.totalRunHours}
        totalBreakdowns={summaryMetrics.totalBreakdowns}
        supervisorName={userProfile?.full_name || 'Operations Supervisor'}
      />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerExportBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentedToggleWrapper: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    width: '100%',
  },
  segmentedToggleContainer: {
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center',
  },
  segmentedToggleInner: {
    width: '100%',
  },
  segmentedToggleInnerWide: {
    maxWidth: 420,
  },
  tabStageClip: {
    overflow: 'hidden',
    width: '100%',
  },
  resultsCountRow: {
    paddingHorizontal: 2,
    marginBottom: spacingNumeric.sm,
  },
  customDateStack: {
    gap: 10,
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
  feedWrapper: {
    gap: spacingNumeric.xs,
    width: '100%',
  },
  machineGroupBlock: {
    marginBottom: spacingNumeric.md,
  },
  quietEmptyCard: {
    padding: spacingNumeric.lg,
    borderRadius: radiusNumeric.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: spacingNumeric.sm,
  },
});

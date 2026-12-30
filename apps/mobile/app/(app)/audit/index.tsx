import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView, ActivityIndicator } from 'react-native';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  formatDateTime,
  getAuditActionLabel,
  resolveAuditMachineDisplay,
  buildAuditModificationSummary,
  formatAuditRole,
  nonUuidText,
} from '@reachinternational/utils';
import { deriveAuditCategory, AUDIT_CATEGORY_LABELS } from '@reachinternational/types';
import { useHybridSearch } from '../../../lib/hooks/useHybridSearch';
import { useAuth } from '../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  Card,
  Badge,
  Text,
  FilterToolbar,
  FilterSidebar,
  FilterCategoryCard,
  FilterOptionGroup,
  ScrollAreaFlatList,
  EmptyState,
  ErrorState,
  PermissionDeniedView,
  Skeleton,
  AppRefreshControl,
  SegmentedToggle,
  type ActiveFilterChip,
  type FilterOption,
} from '../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../components/navigation';
import { Pressable } from '../../../components/ui/touch/Pressable';
import { ShieldCheck, Clock, RefreshCw } from '../../../components/ui/icon';
import { AuditDetailDialog } from '../../../components/audit/AuditDetailDialog';
import {
  useAuditTabCounts,
  useAuditLogsInfinite,
  EMPTY_AUDIT_TAB_COUNTS,
  type AuditTab,
  type AuditLogItem,
  type AuditDateRange,
  type AuditSortOrder,
} from '../../../lib/hooks/useAuditData';
import { useScreenSync } from '../../../lib/offline';

const ALLOWED_AUDIT_ROLES = ['super_admin', 'admin', 'manager', 'supervisor', 'hr'];

const SEVERITY_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Severities' },
  { id: 'info', label: 'Info', dotColor: '#3b82f6' },
  { id: 'warning', label: 'Warning', dotColor: '#f59e0b' },
  { id: 'critical', label: 'Critical', dotColor: '#ef4444' },
];

const ACTOR_ROLE_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Roles' },
  { id: 'super_admin', label: 'Super Admin' },
  { id: 'admin', label: 'Admin' },
  { id: 'manager', label: 'Manager' },
  { id: 'supervisor', label: 'Supervisor' },
  { id: 'hr', label: 'HR' },
  { id: 'operator', label: 'Operator' },
];

const DATE_RANGE_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Time' },
  { id: 'today', label: 'Today' },
  { id: '7days', label: 'Last 7 Days' },
  { id: '30days', label: 'Last 30 Days' },
];

const AUDIT_SORT_OPTIONS: FilterOption[] = [
  { id: 'newest', label: 'Newest First' },
  { id: 'oldest', label: 'Oldest First' },
];

function getSeverityBadgeVariant(severity?: string | null): 'info' | 'warning' | 'error' | 'neutral' {
  const norm = (severity || '').toLowerCase();
  if (norm === 'critical') return 'error';
  if (norm === 'warning') return 'warning';
  if (norm === 'info') return 'info';
  return 'neutral';
}

function extractAuditSearchFields(item: AuditLogItem) {
  return [
    item.action,
    getAuditActionLabel(item.action, item.entity_type),
    item.category,
    item.severity,
    item.actor_name,
    item.actor_role,
    item.entity_type,
    item.entity_id,
    item.entity_name,
    item.machine_info?.machine_id,
    item.machine_info?.model,
    item.machine_info?.serial_number,
    item.client_info?.company_name,
    buildAuditModificationSummary(item),
    item.ip_address,
  ];
}

export default function AuditIndexScreen() {
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessAudit = ALLOWED_AUDIT_ROLES.includes(normalizedRole);

  const [activeTab, setActiveTab] = useState<AuditTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [severity, setSeverity] = useState('all');
  const [actorRole, setActorRole] = useState('all');
  const [dateRange, setDateRange] = useState<AuditDateRange>('all');
  const [sortOrder, setSortOrder] = useState<AuditSortOrder>('newest');
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const {
    data: countsData,
    refetch: refetchCounts,
  } = useAuditTabCounts(canAccessAudit);

  const counts = countsData ?? EMPTY_AUDIT_TAB_COUNTS;

  const {
    data,
    isLoading,
    isFetching,
    isPlaceholderData,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
    refetch,
  } = useAuditLogsInfinite({
    tab: activeTab,
    search: debouncedSearchQuery,
    severity,
    actorRole,
    dateRange,
    sortOrder,
    enabled: canAccessAudit,
  });

  const logs = useMemo(
    () => (data?.pages || []).flatMap((p) => p.items),
    [data]
  );

  const auditScopeKey = `${activeTab}:${severity}:${actorRole}:${dateRange}:${sortOrder}`;

  const hybridAuditSearch = useHybridSearch<AuditLogItem>({
    searchQuery,
    committedQuery: debouncedSearchQuery,
    baseItems: logs,
    filterKey: auditScopeKey,
    serverItems: debouncedSearchQuery.trim() ? logs : null,
    serverQuery: data?.pages?.[0]?.searchQuery ?? '',
    isPlaceholderData,
    isFetching,
    extractSearchFields: extractAuditSearchFields,
    getId: (l) => l.id,
  });

  const displayedLogs = hybridAuditSearch.displayItems;
  const totalCount = hybridAuditSearch.isSearchActive
    ? hybridAuditSearch.isShowingServerResults
      ? data?.pages?.[0]?.total ?? displayedLogs.length
      : displayedLogs.length
    : data?.pages?.[0]?.total ?? 0;
  const showAuditSkeleton =
    (isLoading && displayedLogs.length === 0) || hybridAuditSearch.isAwaitingServerFirstHit;

  const handleRefresh = async () => {
    await Promise.all([refetchCounts(), refetch()]);
  };

  useScreenSync({
    screen: 'audit',
    onRefresh: handleRefresh,
  });

  const tabOptions = useMemo(
    () => [
      { id: 'all' as AuditTab, label: `All (${counts.all})` },
      { id: 'machine' as AuditTab, label: `Machines (${counts.machine})` },
      { id: 'assignments' as AuditTab, label: `Assign (${counts.assignments})` },
      { id: 'rentals' as AuditTab, label: `Rentals (${counts.rentals})` },
      { id: 'employees' as AuditTab, label: `Staff (${counts.employees})` },
      { id: 'auth' as AuditTab, label: `Auth (${counts.auth})` },
      { id: 'documents' as AuditTab, label: `Docs (${counts.documents})` },
      { id: 'others' as AuditTab, label: `Other (${counts.others})` },
    ],
    [counts]
  );

  const activeFilterCount =
    (severity !== 'all' ? 1 : 0) +
    (actorRole !== 'all' ? 1 : 0) +
    (dateRange !== 'all' ? 1 : 0) +
    (sortOrder !== 'newest' ? 1 : 0);

  const handleResetFilters = () => {
    chrome.reset();
    setSearchQuery('');
    setSeverity('all');
    setActorRole('all');
    setDateRange('all');
    setSortOrder('newest');
  };

  const activeFilterChips: ActiveFilterChip[] = useMemo(() => {
    const chips: ActiveFilterChip[] = [];
    if (severity !== 'all') {
      const opt = SEVERITY_OPTIONS.find((o) => o.id === severity);
      chips.push({
        id: 'severity',
        label: opt?.label || severity,
        dotColor: opt?.dotColor,
        onClear: () => setSeverity('all'),
      });
    }
    if (actorRole !== 'all') {
      const opt = ACTOR_ROLE_OPTIONS.find((o) => o.id === actorRole);
      chips.push({
        id: 'role',
        label: `Role: ${opt?.label || actorRole}`,
        onClear: () => setActorRole('all'),
      });
    }
    if (dateRange !== 'all') {
      const opt = DATE_RANGE_OPTIONS.find((o) => o.id === dateRange);
      chips.push({
        id: 'dateRange',
        label: opt?.label || dateRange,
        onClear: () => setDateRange('all'),
      });
    }
    if (sortOrder !== 'newest') {
      chips.push({
        id: 'sortOrder',
        label: 'Oldest First',
        onClear: () => setSortOrder('newest'),
      });
    }
    return chips;
  }, [severity, actorRole, dateRange, sortOrder]);

  if (role && !canAccessAudit) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Audit Trail" showBack={true} backRoute="/dashboard" />
        <PermissionDeniedView
          featureName="Audit Trail & Security Logs"
          currentRole={role}
          requiredRoles={ALLOWED_AUDIT_ROLES}
        />
      </View>
    );
  }

  const controlsSection = (
    <View style={[styles.controlsWrap, { borderBottomColor: theme.colors.hairline }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabsScroll}
      >
        <SegmentedToggle<AuditTab>
          value={activeTab}
          onChange={(next) => {
            chrome.reset();
            setActiveTab(next);
          }}
          options={tabOptions}
          size="sm"
          fullWidth={false}
        />
      </ScrollView>

      <FilterToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        placeholder="Search action, actor, or entity..."
        activeFilterCount={activeFilterCount}
        activeFilters={activeFilterChips}
        onResetFilters={handleResetFilters}
        showFilterToggle={true}
        isFilterOpen={filterOpen}
        onToggleFilter={() => setFilterOpen(true)}
        isLoading={hybridAuditSearch.isSyncing}
      />
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Audit Trail"
          subtitle={`${totalCount} matching events`}
          showBack={true}
          backRoute="/dashboard"
          showQuickAccess={true}
          actions={[
            {
              id: 'refresh-audit',
              label: 'Refresh Audit Logs',
              icon: <RefreshCw size={15} color={theme.colors.ink} />,
              onPress: handleRefresh,
              disabled: isFetching,
            },
          ]}
        />
      </CollapsibleTopChrome>

      {error && displayedLogs.length === 0 && !hybridAuditSearch.isAwaitingServerFirstHit ? (
        <View style={[styles.errorWrap, { paddingTop: chrome.topInset + spacingNumeric.sm }]}>
          {controlsSection}
          <ErrorState error={error} onRetry={handleRefresh} />
        </View>
      ) : (
        <ScrollAreaFlatList<AuditLogItem>
          chrome={chrome}
          data={showAuditSkeleton ? [] : displayedLogs}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={controlsSection}
          contentContainerStyle={[
            styles.listContent,
            { paddingTop: chrome.topInset + spacingNumeric.sm },
          ]}
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) {
              void fetchNextPage();
            }
          }}
          onEndReachedThreshold={0.4}
          refreshControl={
            <AppRefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={handleRefresh}
              progressViewOffset={chrome.topInset}
            />
          }
          ListEmptyComponent={
            showAuditSkeleton ? (
              <View style={styles.skeletonList}>
                {[0, 1, 2, 3, 4].map((idx) => (
                  <Skeleton key={idx} height={116} borderRadius={radiusNumeric.lg} />
                ))}
              </View>
            ) : (
              <EmptyState
                variant={searchQuery.trim() ? 'no-results' : activeFilterCount > 0 ? 'filtered' : 'empty'}
                icon={<ShieldCheck size={28} color={theme.colors.mute} />}
                title={searchQuery.trim() ? 'No matching audit events' : 'No audit logs in this category'}
                description="Try clearing search filters or switching audit categories."
              />
            )
          }
          ListFooterComponent={
            isFetchingNextPage ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={theme.colors.link} />
              </View>
            ) : undefined
          }
          renderItem={({ item }) => {
            const severityVariant = getSeverityBadgeVariant(item.severity);
            const actionLabel = getAuditActionLabel(item.action, item.entity_type);
            const machine = resolveAuditMachineDisplay(item);
            const summary = buildAuditModificationSummary(item);
            const actorLabel = nonUuidText(item.actor_name) || 'System';
            const roleLabel = formatAuditRole(item.actor_role);
            const resolvedCategory = item.category || deriveAuditCategory(item.action);
            const categoryLabel =
              AUDIT_CATEGORY_LABELS[resolvedCategory as keyof typeof AUDIT_CATEGORY_LABELS] ||
              resolvedCategory;
            return (
              <Pressable
                variant="card"
                onPress={() => setSelectedLog(item)}
                style={styles.cardTouchable}
              >
                <Card style={styles.auditCard}>
                  <View style={styles.cardTopRow}>
                    <Badge
                      variant={severityVariant}
                      label={(item.severity || 'info').toUpperCase()}
                      dot
                      size="sm"
                    />
                    <View style={styles.timeRow}>
                      <Clock size={12} color={theme.colors.mute} />
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {formatDateTime(item.created_at)}
                      </Text>
                    </View>
                  </View>

                  <Text
                    variant="subheading"
                    weight="semibold"
                    numberOfLines={1}
                    style={{ color: theme.colors.ink, marginTop: spacingNumeric.xs }}
                  >
                    {actionLabel}
                  </Text>

                  {machine.hasAny ? (
                    <View style={styles.machineMetaRow}>
                      {machine.model ? (
                        <Text
                          variant="caption"
                          weight="semibold"
                          style={{ color: theme.colors.ink }}
                        >
                          {machine.model}
                        </Text>
                      ) : null}
                      {machine.serialNumber ? (
                        <Text variant="mono" style={{ color: theme.colors.body }}>
                          SN: {machine.serialNumber}
                        </Text>
                      ) : null}
                      {machine.machineId ? (
                        <Text variant="mono" style={{ color: theme.colors.mute }}>
                          {machine.machineId}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}

                  <Text
                    variant="caption"
                    numberOfLines={2}
                    style={{ color: theme.colors.body, marginTop: 4 }}
                  >
                    {summary}
                  </Text>

                  <View style={[styles.cardFooterRow, { borderTopColor: theme.colors.hairline }]}>
                    <Text
                      variant="caption"
                      numberOfLines={1}
                      style={{ color: theme.colors.mute, flex: 1 }}
                    >
                      By: {actorLabel} ({roleLabel})
                    </Text>
                    <Badge variant="neutral" label={categoryLabel} size="sm" shape="rounded" />
                  </View>
                </Card>
              </Pressable>
            );
          }}
        />
      )}

      <FilterSidebar
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filters & Sorting"
        activeFilterCount={activeFilterCount}
        onResetAll={handleResetFilters}
        onApply={() => setFilterOpen(false)}
        applyText={`Show ${totalCount} Event${totalCount === 1 ? '' : 's'}`}
      >
        <FilterCategoryCard title="Severity" isFiltered={severity !== 'all'}>
          <FilterOptionGroup
            label="Severity Level"
            mode="chips"
            value={severity}
            options={SEVERITY_OPTIONS}
            onChange={setSeverity}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Actor Role" isFiltered={actorRole !== 'all'}>
          <FilterOptionGroup
            label="Actor Role"
            mode="chips"
            value={actorRole}
            options={ACTOR_ROLE_OPTIONS}
            onChange={setActorRole}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Date Range" isFiltered={dateRange !== 'all'}>
          <FilterOptionGroup
            label="Date Range"
            mode="chips"
            value={dateRange}
            options={DATE_RANGE_OPTIONS}
            onChange={(val) => setDateRange(val as AuditDateRange)}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Sort By" isFiltered={sortOrder !== 'newest'} last>
          <FilterOptionGroup
            label="Sort Order"
            mode="list"
            value={sortOrder}
            options={AUDIT_SORT_OPTIONS}
            onChange={(val) => setSortOrder(val as AuditSortOrder)}
          />
        </FilterCategoryCard>
      </FilterSidebar>
      <AuditDetailDialog
        log={selectedLog}
        visible={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  controlsWrap: {
    paddingBottom: spacingNumeric.sm,
    marginBottom: spacingNumeric.xs,
    borderBottomWidth: 1,
    gap: spacingNumeric.sm,
  },
  tabsScroll: {
    paddingVertical: 2,
  },
  errorWrap: {
    flex: 1,
    padding: spacingNumeric.md,
  },
  listContent: {
    padding: spacingNumeric.md,
    paddingBottom: 120,
    gap: spacingNumeric.sm,
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  skeletonList: {
    gap: spacingNumeric.sm,
  },
  footerLoader: {
    paddingVertical: spacingNumeric.md,
    alignItems: 'center',
  },
  cardTouchable: {
    minHeight: 44,
  },
  auditCard: {
    padding: spacingNumeric.md,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  machineMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
    marginTop: spacingNumeric.sm,
    paddingTop: spacingNumeric.xs + 2,
    borderTopWidth: 1,
  },
});

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import type { RfqListItem } from '@reachinternational/types';
import { useAuth } from '../../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  Card,
  Badge,
  Text,
  Button,
  KPIGrid,
  KPICard,
  SegmentedToggle,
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
  type ActiveFilterChip,
  type FilterOption,
} from '../../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../../components/navigation';
import { Pressable } from '../../../../../components/ui/touch/Pressable';
import {
  FileText,
  Plus,
  Building2,
  Settings,
  Clock,
  AlertCircle,
  CheckCircle2,
  MapPin,
  RefreshCw,
} from '../../../../../components/ui/icon';
import {
  useRfqDashboardStats,
  useRfqListInfinite,
  useRfqSalesUsers,
  type RfqSortOption,
} from '../../../../../lib/hooks/useRfqData';
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  formatDate,
} from '@reachinternational/utils';
import { useHybridSearch } from '../../../../../lib/hooks/useHybridSearch';
import { useScreenSync } from '../../../../../lib/offline';

function extractRfqSearchFields(item: RfqListItem) {
  return [
    item.rfq_number,
    item.company_name,
    item.contact_name,
    item.phone,
    item.email,
    item.project_city,
    item.project_state_code,
    item.headline,
    item.source,
    item.status,
  ];
}

const ALLOWED_RFQ_ROLES = ['super_admin', 'admin', 'sales'];

const SOURCE_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Sources' },
  { id: 'website', label: 'Website' },
  { id: 'equipment_page', label: 'Equipment Page' },
  { id: 'phone', label: 'Phone Call' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'email', label: 'Email' },
  { id: 'walk_in', label: 'Walk-in' },
  { id: 'referral', label: 'Referral' },
];

const PRIORITY_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Priorities' },
  { id: 'urgent', label: 'Urgent', dotColor: '#ef4444' },
  { id: 'high', label: 'High', dotColor: '#f59e0b' },
  { id: 'normal', label: 'Normal', dotColor: '#3b82f6' },
];

const RFQ_SORT_OPTIONS: FilterOption[] = [
  { id: 'last_activity_desc', label: 'Recent Activity First' },
  { id: 'follow_up_asc', label: 'Follow-up Due Soonest' },
  { id: 'created_desc', label: 'Newest Created First' },
  { id: 'rfq_asc', label: 'RFQ Number (Ascending)' },
];

function formatRfqStatus(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function RfqQueueScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessRfq = ALLOWED_RFQ_ROLES.includes(normalizedRole);
  const canEditSettings = ['super_admin', 'admin'].includes(normalizedRole);

  const [statusFilter, setStatusFilter] = useState(params.status || 'all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [assignedFilter, setAssignedFilter] = useState('all');
  const [sortBy, setSortBy] = useState<RfqSortOption>('last_activity_desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const { data: stats, refetch: refetchStats } = useRfqDashboardStats(canAccessRfq);
  const { data: salesUsers = [] } = useRfqSalesUsers(canAccessRfq);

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
  } = useRfqListInfinite({
    status: statusFilter,
    source: sourceFilter,
    priority: priorityFilter,
    assignedTo: assignedFilter,
    sortBy,
    search: debouncedSearchQuery,
    enabled: canAccessRfq,
  });

  const rfqs = useMemo(
    () => (data?.pages || []).flatMap((p) => p.items),
    [data]
  );

  const rfqScopeKey = `${statusFilter}:${sourceFilter}:${priorityFilter}:${assignedFilter}:${sortBy}`;

  const hybridRfqSearch = useHybridSearch<RfqListItem>({
    searchQuery,
    committedQuery: debouncedSearchQuery,
    baseItems: rfqs,
    filterKey: rfqScopeKey,
    serverItems: debouncedSearchQuery.trim() ? rfqs : null,
    serverQuery: data?.pages?.[0]?.searchQuery ?? '',
    isPlaceholderData,
    isFetching,
    extractSearchFields: extractRfqSearchFields,
    getId: (r) => r.id,
  });

  const displayedRfqs = hybridRfqSearch.displayItems;
  const totalCount = hybridRfqSearch.isSearchActive
    ? hybridRfqSearch.isShowingServerResults
      ? data?.pages?.[0]?.total ?? displayedRfqs.length
      : displayedRfqs.length
    : data?.pages?.[0]?.total ?? 0;
  const showRfqSkeleton =
    (isLoading && displayedRfqs.length === 0) || hybridRfqSearch.isAwaitingServerFirstHit;

  const handleRefresh = async () => {
    await Promise.all([refetchStats(), refetch()]);
  };

  useScreenSync({ screen: 'rfq', onRefresh: handleRefresh });

  const assigneeOptions = useMemo<FilterOption[]>(
    () => [
      { id: 'all', label: 'All Owners' },
      { id: 'unassigned', label: 'Unassigned Only' },
      ...salesUsers.map((u) => ({ id: u.id, label: u.full_name })),
    ],
    [salesUsers]
  );

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (sourceFilter !== 'all' ? 1 : 0) +
    (priorityFilter !== 'all' ? 1 : 0) +
    (assignedFilter !== 'all' ? 1 : 0) +
    (sortBy !== 'last_activity_desc' ? 1 : 0);

  const handleResetFilters = () => {
    setStatusFilter('all');
    setSourceFilter('all');
    setPriorityFilter('all');
    setAssignedFilter('all');
    setSortBy('last_activity_desc');
    setSearchQuery('');
  };

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (statusFilter !== 'all') {
      chips.push({
        id: 'status',
        label: `Status: ${formatRfqStatus(statusFilter)}`,
        onClear: () => setStatusFilter('all'),
      });
    }
    if (priorityFilter !== 'all') {
      const opt = PRIORITY_OPTIONS.find((o) => o.id === priorityFilter);
      chips.push({
        id: 'priority',
        label: `Priority: ${opt?.label || priorityFilter}`,
        dotColor: opt?.dotColor,
        onClear: () => setPriorityFilter('all'),
      });
    }
    if (sourceFilter !== 'all') {
      const opt = SOURCE_OPTIONS.find((o) => o.id === sourceFilter);
      chips.push({
        id: 'source',
        label: opt?.label || sourceFilter,
        onClear: () => setSourceFilter('all'),
      });
    }
    if (assignedFilter !== 'all') {
      const opt = assigneeOptions.find((o) => o.id === assignedFilter);
      chips.push({
        id: 'owner',
        label: opt?.label || 'Owner',
        onClear: () => setAssignedFilter('all'),
      });
    }
    if (sortBy !== 'last_activity_desc') {
      const opt = RFQ_SORT_OPTIONS.find((o) => o.id === sortBy);
      chips.push({
        id: 'sort',
        label: `Sort: ${opt?.label || sortBy}`,
        onClear: () => setSortBy('last_activity_desc'),
      });
    }
    return chips;
  }, [statusFilter, priorityFilter, sourceFilter, assignedFilter, assigneeOptions, sortBy]);

  if (role && !canAccessRfq) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Quote Requests" showBack={true} backRoute="/dashboard" />
        <PermissionDeniedView
          featureName="Quote Requests & Sales Pipeline"
          currentRole={role}
          requiredRoles={ALLOWED_RFQ_ROLES}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Quote Requests"
          subtitle={`${stats?.total_active ?? 0} active RFQs`}
          showBack={true}
          backRoute="/dashboard"
          showQuickAccess={true}
          actions={[
            {
              id: 'rfq-new',
              label: 'New Manual RFQ',
              icon: <Plus size={15} color={theme.colors.ink} />,
              onPress: () => router.push('/admin/sales/rfq/new' as any),
            },
            {
              id: 'rfq-clients',
              label: 'RFQ Client Accounts',
              icon: <Building2 size={15} color={theme.colors.ink} />,
              onPress: () => router.push('/admin/sales/rfq/clients' as any),
            },
            ...(canEditSettings
              ? [
                  {
                    id: 'rfq-settings',
                    label: 'Business & GST Settings',
                    icon: <Settings size={15} color={theme.colors.ink} />,
                    onPress: () => router.push('/admin/sales/rfq/settings' as any),
                  },
                ]
              : []),
            {
              id: 'rfq-refresh',
              label: 'Refresh Pipeline',
              icon: <RefreshCw size={15} color={theme.colors.ink} />,
              onPress: handleRefresh,
              disabled: isFetching,
            },
          ]}
        />
      </CollapsibleTopChrome>

      {error && displayedRfqs.length === 0 && !hybridRfqSearch.isAwaitingServerFirstHit ? (
        <View style={[styles.errorWrap, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={handleRefresh} />
        </View>
      ) : (
        <ScrollAreaFlatList<RfqListItem>
          chrome={chrome}
          data={showRfqSkeleton ? [] : displayedRfqs}
          keyExtractor={(item) => item.id}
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
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              <KPIGrid columns={2}>
                <KPICard
                  label="Active Pipeline"
                  value={stats?.total_active ?? 0}
                  icon={FileText}
                  variant="info"
                />
                <KPICard
                  label="New Leads"
                  value={stats?.new_count ?? 0}
                  icon={Clock}
                  variant={(stats?.new_count ?? 0) > 0 ? 'warning' : 'default'}
                />
                <KPICard
                  label="Overdue Follow-ups"
                  value={stats?.overdue_count ?? 0}
                  icon={AlertCircle}
                  variant={(stats?.overdue_count ?? 0) > 0 ? 'error' : 'default'}
                />
                <KPICard
                  label="Converted"
                  value={stats?.converted_count ?? 0}
                  icon={CheckCircle2}
                  variant="success"
                />
              </KPIGrid>

              <View style={styles.quickNavRow}>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Plus size={14} color="#ffffff" />}
                  onPress={() => router.push('/admin/sales/rfq/new' as any)}
                  style={styles.quickNavBtn}
                >
                  New RFQ
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Building2 size={14} color={theme.colors.ink} />}
                  onPress={() => router.push('/admin/sales/rfq/clients' as any)}
                  style={styles.quickNavBtn}
                >
                  Accounts
                </Button>
                {canEditSettings ? (
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Settings size={14} color={theme.colors.ink} />}
                    onPress={() => router.push('/admin/sales/rfq/settings' as any)}
                    style={styles.quickNavBtn}
                  >
                    Settings
                  </Button>
                ) : null}
              </View>

              <SegmentedToggle
                value={statusFilter}
                onChange={setStatusFilter}
                size="sm"
                options={[
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'new', label: 'New' },
                  { id: 'overdue', label: 'Overdue' },
                  { id: 'converted', label: 'Won' },
                ]}
              />

              <FilterToolbar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                placeholder="Search RFQ #, company, contact, phone..."
                activeFilterCount={activeFilterCount}
                activeFilters={activeFilterChips}
                onResetFilters={handleResetFilters}
                showFilterToggle={true}
                isFilterOpen={filterOpen}
                onToggleFilter={() => setFilterOpen(true)}
                isLoading={hybridRfqSearch.isSyncing}
              />
            </View>
          }
          ListEmptyComponent={
            showRfqSkeleton ? (
              <View style={styles.skeletonList}>
                {[0, 1, 2, 3].map((idx) => (
                  <Skeleton key={idx} height={124} borderRadius={radiusNumeric.lg} />
                ))}
              </View>
            ) : (
              <EmptyState
                variant={searchQuery.trim() ? 'no-results' : activeFilterCount > 0 ? 'filtered' : 'empty'}
                icon={<FileText size={28} color={theme.colors.mute} />}
                title="No quote requests found"
                description="Inbound website RFQs and manually recorded enquiries appear here."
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
            const isOverdue =
              item.follow_up_at &&
              !['converted', 'lost', 'spam'].includes(item.status) &&
              new Date(item.follow_up_at).getTime() < Date.now();

            return (
              <Pressable
                variant="card"
                onPress={() => router.push(`/admin/sales/rfq/${item.id}` as any)}
                style={styles.cardTouchable}
              >
                <Card style={styles.rfqCard}>
                  <View style={styles.rowBetween}>
                    <View style={styles.leftBadges}>
                      <Text variant="mono" weight="semibold" style={{ color: theme.colors.link }}>
                        {item.rfq_number}
                      </Text>
                      <Badge
                        variant={
                          item.status === 'converted'
                            ? 'success'
                            : item.status === 'lost' || item.status === 'spam'
                            ? 'error'
                            : item.status === 'new'
                            ? 'warning'
                            : 'info'
                        }
                        label={formatRfqStatus(item.status)}
                        dot
                        size="sm"
                      />
                    </View>
                    {isOverdue ? (
                      <Badge variant="error" label="Overdue" size="sm" shape="rounded" />
                    ) : null}
                  </View>

                  <Text
                    variant="subheading"
                    weight="semibold"
                    numberOfLines={1}
                    style={{ color: theme.colors.ink, marginTop: spacingNumeric.xs }}
                  >
                    {item.company_name || item.contact_name}
                  </Text>

                  <Text variant="caption" numberOfLines={1} style={{ color: theme.colors.mute }}>
                    {item.contact_name} • {item.phone}
                    {item.headline ? ` • ${item.headline}` : ''}
                  </Text>

                  <View style={styles.metaFooter}>
                    <View style={styles.metaChip}>
                      <MapPin size={13} color={theme.colors.mute} />
                      <Text variant="caption" style={{ color: theme.colors.mute }}>
                        {item.project_city}, {item.project_state_code}
                      </Text>
                    </View>
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      {item.item_count} item{item.item_count === 1 ? '' : 's'} •{' '}
                      {formatDate(item.last_activity_at)}
                    </Text>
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
        applyText={`Show ${totalCount} RFQ${totalCount === 1 ? '' : 's'}`}
      >
        <FilterCategoryCard title="Priority" isFiltered={priorityFilter !== 'all'}>
          <FilterOptionGroup
            label="Priority"
            mode="chips"
            value={priorityFilter}
            options={PRIORITY_OPTIONS}
            onChange={setPriorityFilter}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Lead Source" isFiltered={sourceFilter !== 'all'}>
          <FilterOptionGroup
            label="Source"
            mode="accordion"
            searchable
            searchPlaceholder="Search lead source..."
            value={sourceFilter}
            options={SOURCE_OPTIONS}
            onChange={setSourceFilter}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Assigned Owner" isFiltered={assignedFilter !== 'all'}>
          <FilterOptionGroup
            label="Sales Owner"
            mode={assigneeOptions.length > 6 ? 'accordion' : 'chips'}
            searchable={assigneeOptions.length > 6}
            searchPlaceholder="Search owner..."
            value={assignedFilter}
            options={assigneeOptions}
            onChange={setAssignedFilter}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Sort By" isFiltered={sortBy !== 'last_activity_desc'} last>
          <FilterOptionGroup
            label="Sort By"
            mode="list"
            value={sortBy}
            options={RFQ_SORT_OPTIONS}
            onChange={(val) => setSortBy(val as RfqSortOption)}
          />
        </FilterCategoryCard>
      </FilterSidebar>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
  headerBlock: {
    gap: spacingNumeric.md,
    marginBottom: spacingNumeric.xs,
  },
  quickNavRow: {
    flexDirection: 'row',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
  quickNavBtn: {
    flex: 1,
    minHeight: 44,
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
  rfqCard: {
    padding: spacingNumeric.md,
    gap: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  leftBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
  metaFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacingNumeric.xs,
    gap: spacingNumeric.sm,
    flexWrap: 'wrap',
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});

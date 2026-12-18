import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { DEFAULT_SEARCH_DEBOUNCE_MS } from '@reachinternational/utils';
import type { JobPostingListItem } from '@reachinternational/types';
import { useHybridSearch } from '../../../../lib/hooks/useHybridSearch';
import { useAuth } from '../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  Card,
  Badge,
  Text,
  Button,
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
} from '../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../components/navigation';
import { Pressable } from '../../../../components/ui/touch/Pressable';
import { Briefcase, Plus, MapPin, Users, RefreshCw } from '../../../../components/ui/icon';
import {
  useHiringJobsInfinite,
  useHiringTaxonomy,
  type JobSortOption,
} from '../../../../lib/hooks/useHiringData';
import { useScreenSync } from '../../../../lib/offline';

const ALLOWED_HIRING_ROLES = ['super_admin', 'admin', 'hr', 'manager'];

const JOB_SORT_OPTIONS: FilterOption[] = [
  { id: 'newest', label: 'Newest First' },
  { id: 'title_asc', label: 'Title (A to Z)' },
  { id: 'openings_desc', label: 'Most Openings' },
  { id: 'closing_asc', label: 'Apply-By Deadline Soonest' },
];

function extractJobSearchFields(j: JobPostingListItem) {
  return [
    j.title,
    j.job_code,
    j.city,
    j.department_name,
    j.employment_type,
    j.workplace_type,
    j.status,
  ];
}

export default function HiringJobsListScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canViewHiring = ALLOWED_HIRING_ROLES.includes(normalizedRole);
  const canManageHiring = ['super_admin', 'admin', 'hr'].includes(normalizedRole);

  const [status, setStatus] = useState(params.status || 'all');
  const [departmentId, setDepartmentId] = useState('all');
  const [sortBy, setSortBy] = useState<JobSortOption>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const { data: taxonomy } = useHiringTaxonomy(canViewHiring);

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
  } = useHiringJobsInfinite({
    status,
    departmentId,
    sortBy,
    search: debouncedSearchQuery,
    enabled: canViewHiring,
  });

  useScreenSync({ screen: 'hiring', onRefresh: async () => { await refetch(); } });

  const jobs = useMemo(
    () => (data?.pages || []).flatMap((p) => p.items),
    [data]
  );

  const jobsScopeKey = `${status}:${departmentId}:${sortBy}`;

  const hybridJobSearch = useHybridSearch<JobPostingListItem>({
    searchQuery,
    committedQuery: debouncedSearchQuery,
    baseItems: jobs,
    filterKey: jobsScopeKey,
    serverItems: debouncedSearchQuery.trim() ? jobs : null,
    serverQuery: data?.pages?.[0]?.searchQuery ?? '',
    isPlaceholderData,
    isFetching,
    extractSearchFields: extractJobSearchFields,
    getId: (j) => j.id,
  });

  const displayedJobs = hybridJobSearch.displayItems;
  const totalCount = hybridJobSearch.isSearchActive
    ? hybridJobSearch.isShowingServerResults
      ? data?.pages?.[0]?.total ?? displayedJobs.length
      : displayedJobs.length
    : data?.pages?.[0]?.total ?? 0;
  const showJobsSkeleton =
    (isLoading && displayedJobs.length === 0) || hybridJobSearch.isAwaitingServerFirstHit;

  const departmentOptions = useMemo(
    () => [
      { id: 'all', label: 'All Departments' },
      ...(taxonomy?.departments || []).map((d) => ({
        id: String(d.id),
        label: d.name,
      })),
    ],
    [taxonomy?.departments]
  );

  const activeFilterChips: ActiveFilterChip[] = useMemo(() => {
    const chips: ActiveFilterChip[] = [];
    if (status !== 'all') {
      chips.push({
        id: 'status',
        label: `Status: ${status}`,
        onClear: () => setStatus('all'),
      });
    }
    if (departmentId !== 'all') {
      const opt = departmentOptions.find((o) => o.id === departmentId);
      chips.push({
        id: 'department',
        label: opt?.label || 'Department',
        onClear: () => setDepartmentId('all'),
      });
    }
    if (sortBy !== 'newest') {
      const opt = JOB_SORT_OPTIONS.find((o) => o.id === sortBy);
      chips.push({
        id: 'sort',
        label: `Sort: ${opt?.label || sortBy}`,
        onClear: () => setSortBy('newest'),
      });
    }
    return chips;
  }, [status, departmentId, departmentOptions, sortBy]);

  if (role && !canViewHiring) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Job Postings" showBack={true} backRoute="/hiring" />
        <PermissionDeniedView
          featureName="Job Postings"
          currentRole={role}
          requiredRoles={ALLOWED_HIRING_ROLES}
        />
      </View>
    );
  }

  const activeFilterCount =
    (status !== 'all' ? 1 : 0) +
    (departmentId !== 'all' ? 1 : 0) +
    (sortBy !== 'newest' ? 1 : 0);

  const handleResetFilters = () => {
    chrome.reset();
    setStatus('all');
    setDepartmentId('all');
    setSortBy('newest');
    setSearchQuery('');
  };

  const controlsSection = (
    <View style={[styles.controlsWrap, { borderBottomColor: theme.colors.hairline }]}>
      <SegmentedToggle
        value={status}
        onChange={(next) => {
          chrome.reset();
          setStatus(next);
        }}
        size="sm"
        options={[
          { id: 'all', label: 'All' },
          { id: 'published', label: 'Live' },
          { id: 'draft', label: 'Drafts' },
          { id: 'closed', label: 'Closed' },
        ]}
      />

      <FilterToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        placeholder="Search job title, code, or city..."
        activeFilterCount={activeFilterCount}
        activeFilters={activeFilterChips}
        onResetFilters={handleResetFilters}
        showFilterToggle={true}
        isFilterOpen={filterOpen}
        onToggleFilter={() => setFilterOpen(true)}
        isLoading={hybridJobSearch.isSyncing}
        actions={
          canManageHiring ? (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus size={14} color="#ffffff" />}
              onPress={() => router.push('/hiring/jobs/new' as any)}
              style={styles.addBtn}
            >
              New Job
            </Button>
          ) : undefined
        }
      />
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Job Postings"
          subtitle={`${totalCount} positions`}
          showBack={true}
          backRoute="/hiring"
          showQuickAccess={true}
          actions={[
            ...(canManageHiring
              ? [
                  {
                    id: 'new-job',
                    label: 'New Job Posting',
                    icon: <Plus size={15} color={theme.colors.ink} />,
                    onPress: () => router.push('/hiring/jobs/new' as any),
                  },
                ]
              : []),
            {
              id: 'refresh-jobs',
              label: 'Refresh Jobs',
              icon: <RefreshCw size={15} color={theme.colors.ink} />,
              onPress: () => void refetch(),
              disabled: isFetching,
            },
          ]}
        />
      </CollapsibleTopChrome>

      {error && displayedJobs.length === 0 && !hybridJobSearch.isAwaitingServerFirstHit ? (
        <View style={[styles.errorWrap, { paddingTop: chrome.topInset + spacingNumeric.sm }]}>
          {controlsSection}
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : (
        <ScrollAreaFlatList<JobPostingListItem>
          chrome={chrome}
          data={showJobsSkeleton ? [] : displayedJobs}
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
              onRefresh={() => { void refetch(); }}
              progressViewOffset={chrome.topInset}
            />
          }
          ListEmptyComponent={
            showJobsSkeleton ? (
              <View style={styles.skeletonList}>
                {[0, 1, 2, 3].map((idx) => (
                  <Skeleton key={idx} height={116} borderRadius={radiusNumeric.lg} />
                ))}
              </View>
            ) : (
              <EmptyState
                variant={searchQuery.trim() ? 'no-results' : activeFilterCount > 0 ? 'filtered' : 'empty'}
                icon={<Briefcase size={28} color={theme.colors.mute} />}
                title="No job postings found"
                description="Try adjusting your filters or create a new job opening."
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
          renderItem={({ item }) => (
            <Pressable
              variant="card"
              onPress={() => router.push(`/hiring/jobs/${item.id}` as any)}
              style={styles.cardTouchable}
            >
              <Card style={styles.jobCard}>
                <View style={styles.rowBetween}>
                  <Badge status={item.status} dot size="sm" />
                  <Text variant="mono" style={{ color: theme.colors.mute }}>
                    {item.job_code}
                  </Text>
                </View>

                <Text
                  variant="subheading"
                  weight="semibold"
                  numberOfLines={1}
                  style={{ color: theme.colors.ink, marginTop: spacingNumeric.xs }}
                >
                  {item.title}
                </Text>

                <Text variant="caption" style={{ color: theme.colors.mute, marginTop: 2 }}>
                  {item.department_name || 'Operations'} • {item.employment_type.replace(/_/g, ' ')}
                </Text>

                <View style={styles.metaFooter}>
                  <View style={styles.metaChip}>
                    <MapPin size={13} color={theme.colors.mute} />
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      {item.city}
                    </Text>
                  </View>
                  <View style={styles.metaChip}>
                    <Users size={13} color={theme.colors.mute} />
                    <Text variant="caption" style={{ color: theme.colors.mute }}>
                      {item.application_count ?? 0} applicants • {item.openings} opening{item.openings === 1 ? '' : 's'}
                    </Text>
                  </View>
                </View>
              </Card>
            </Pressable>
          )}
        />
      )}

      <FilterSidebar
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filters & Sorting"
        activeFilterCount={activeFilterCount}
        onResetAll={handleResetFilters}
        onApply={() => setFilterOpen(false)}
        applyText={`Show ${totalCount} Job${totalCount === 1 ? '' : 's'}`}
      >
        <FilterCategoryCard title="Department" isFiltered={departmentId !== 'all'}>
          <FilterOptionGroup
            label="Department"
            mode={departmentOptions.length > 7 ? 'accordion' : 'chips'}
            searchable={departmentOptions.length > 7}
            searchPlaceholder="Search department..."
            value={departmentId}
            options={departmentOptions}
            onChange={setDepartmentId}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Sort By" isFiltered={sortBy !== 'newest'} last>
          <FilterOptionGroup
            label="Sort By"
            mode="list"
            value={sortBy}
            options={JOB_SORT_OPTIONS}
            onChange={(val) => setSortBy(val as JobSortOption)}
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
  controlsWrap: {
    paddingBottom: spacingNumeric.sm,
    marginBottom: spacingNumeric.xs,
    borderBottomWidth: 1,
    gap: spacingNumeric.sm,
  },
  addBtn: {
    minHeight: 44,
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
  jobCard: {
    padding: spacingNumeric.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  metaFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacingNumeric.sm,
    gap: spacingNumeric.sm,
    flexWrap: 'wrap',
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator, Linking } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import type { JobApplication, ApplicationStatus } from '@reachinternational/types';
import { DEFAULT_SEARCH_DEBOUNCE_MS, formatDate } from '@reachinternational/utils';
import { useHybridSearch } from '../../../lib/hooks/useHybridSearch';
import { useAuth } from '../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  Card,
  Badge,
  Text,
  Button,
  FilterToolbar,
  FilterSidebar,
  FilterCategoryCard,
  FilterOptionGroup,
  ScrollAreaFlatList,
  ScrollArea,
  AppModal,
  Textarea,
  EmptyState,
  ErrorState,
  PermissionDeniedView,
  Skeleton,
  AppRefreshControl,
  type ActiveFilterChip,
  type FilterOption,
} from '../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../components/navigation';
import { Pressable } from '../../../components/ui/touch/Pressable';
import { Users, Mail, Phone, Download, Star, RefreshCw } from '../../../components/ui/icon';
import {
  useHiringApplicationsInfinite,
  useHiringJobsInfinite,
  useUpdateApplicationMutation,
  getApplicationResumeSignedUrl,
  APPLICATION_TRANSITIONS,
  type ApplicationSortOption,
} from '../../../lib/hooks/useHiringData';
import { useToast } from '../../../components/ui/overlay';
import { useScreenSync } from '../../../lib/offline';
import { haptics } from '../../../lib/haptics';

const ALLOWED_APPLICATION_ROLES = ['super_admin', 'admin', 'hr'];

// Full pipeline stages aligned with web ApplicationListClient.tsx
const APPLICATION_STATUS_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Stages' },
  { id: 'new', label: 'New', dotColor: '#3b82f6' },
  { id: 'screening', label: 'Screening', dotColor: '#8b5cf6' },
  { id: 'shortlisted', label: 'Shortlisted', dotColor: '#0284c7' },
  { id: 'interview', label: 'Interview', dotColor: '#f59e0b' },
  { id: 'offered', label: 'Offered', dotColor: '#06b6d4' },
  { id: 'hired', label: 'Hired', dotColor: '#10b981' },
  { id: 'rejected', label: 'Rejected', dotColor: '#ef4444' },
];

const RATING_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Ratings' },
  { id: '5', label: '5 Stars' },
  { id: '4', label: '4+ Stars' },
  { id: '3', label: '3+ Stars' },
  { id: '2', label: '2+ Stars' },
  { id: '1', label: '1+ Stars' },
];

const APPLICATION_SORT_OPTIONS: FilterOption[] = [
  { id: 'newest', label: 'Newest Applied' },
  { id: 'oldest', label: 'Oldest Applied' },
  { id: 'rating_desc', label: 'Highest Rated First' },
];

function extractApplicationSearchFields(a: JobApplication) {
  return [
    a.full_name,
    a.email,
    a.phone,
    a.application_code,
    a.current_city,
    a.job_title,
    a.status,
  ];
}

export default function HiringApplicationsScreen() {
  const params = useLocalSearchParams<{ job_id?: string; status?: string }>();
  const { theme } = useTheme();
  const { role } = useAuth();
  const { toast } = useToast();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canViewApplications = ALLOWED_APPLICATION_ROLES.includes(normalizedRole);

  const [statusFilter, setStatusFilter] = useState(params.status || 'all');
  const [jobIdFilter, setJobIdFilter] = useState(params.job_id || 'all');
  const [ratingFilter, setRatingFilter] = useState('all');
  const [sortBy, setSortBy] = useState<ApplicationSortOption>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  // Filter drawer visibility (mounted lazily by FilterSidebar).
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);
  const [selectedApp, setSelectedApp] = useState<JobApplication | null>(null);
  const [hrNotesDraft, setHrNotesDraft] = useState('');
  const [ratingDraft, setRatingDraft] = useState<number>(0);

  const { data: jobsData } = useHiringJobsInfinite({
    status: 'all',
    enabled: canViewApplications,
  });

  const jobFilterOptions = useMemo<FilterOption[]>(() => {
    const items = (jobsData?.pages || []).flatMap((p) => p.items);
    return [
      { id: 'all', label: 'All Job Postings' },
      ...items.map((j) => ({ id: j.id, label: j.title, description: j.job_code })),
    ];
  }, [jobsData]);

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
  } = useHiringApplicationsInfinite({
    status: statusFilter,
    jobId: jobIdFilter,
    rating: ratingFilter,
    sortBy,
    search: debouncedSearchQuery,
    enabled: canViewApplications,
  });

  const updateMutation = useUpdateApplicationMutation();

  useScreenSync({ screen: 'hiring', onRefresh: async () => { await refetch(); } });

  const applications = useMemo(
    () => (data?.pages || []).flatMap((p) => p.items),
    [data]
  );

  const appScopeKey = `${statusFilter}:${jobIdFilter}:${ratingFilter}:${sortBy}`;

  const hybridAppSearch = useHybridSearch<JobApplication>({
    searchQuery,
    committedQuery: debouncedSearchQuery,
    baseItems: applications,
    filterKey: appScopeKey,
    serverItems: debouncedSearchQuery.trim() ? applications : null,
    serverQuery: data?.pages?.[0]?.searchQuery ?? '',
    isPlaceholderData,
    isFetching,
    extractSearchFields: extractApplicationSearchFields,
    getId: (a) => a.id,
  });

  const displayedApplications = hybridAppSearch.displayItems;
  const totalCount = hybridAppSearch.isSearchActive
    ? hybridAppSearch.isShowingServerResults
      ? data?.pages?.[0]?.total ?? displayedApplications.length
      : displayedApplications.length
    : data?.pages?.[0]?.total ?? 0;
  const showAppsSkeleton =
    (isLoading && displayedApplications.length === 0) || hybridAppSearch.isAwaitingServerFirstHit;

  const activeFilterChips: ActiveFilterChip[] = useMemo(() => {
    const chips: ActiveFilterChip[] = [];
    if (statusFilter !== 'all') {
      const opt = APPLICATION_STATUS_OPTIONS.find((o) => o.id === statusFilter);
      chips.push({
        id: 'status',
        label: opt?.label || statusFilter,
        dotColor: opt?.dotColor,
        onClear: () => setStatusFilter('all'),
      });
    }
    if (jobIdFilter !== 'all') {
      const opt = jobFilterOptions.find((o) => o.id === jobIdFilter);
      chips.push({
        id: 'job',
        label: opt?.label || 'Job',
        onClear: () => setJobIdFilter('all'),
      });
    }
    if (ratingFilter !== 'all') {
      const opt = RATING_FILTER_OPTIONS.find((o) => o.id === ratingFilter);
      chips.push({
        id: 'rating',
        label: opt?.label || `${ratingFilter}+ Stars`,
        onClear: () => setRatingFilter('all'),
      });
    }
    if (sortBy !== 'newest') {
      const opt = APPLICATION_SORT_OPTIONS.find((o) => o.id === sortBy);
      chips.push({
        id: 'sort',
        label: `Sort: ${opt?.label || sortBy}`,
        onClear: () => setSortBy('newest'),
      });
    }
    return chips;
  }, [statusFilter, jobIdFilter, jobFilterOptions, ratingFilter, sortBy]);

  if (role && !canViewApplications) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Job Applications" showBack={true} backRoute="/hiring" />
        <PermissionDeniedView
          featureName="Candidate Applications"
          currentRole={role}
          requiredRoles={ALLOWED_APPLICATION_ROLES}
        />
      </View>
    );
  }

  const openApplication = (app: JobApplication) => {
    setSelectedApp(app);
    setHrNotesDraft(app.hr_notes || '');
    setRatingDraft(app.rating || 0);
  };

  const handleTransition = async (nextStatus: ApplicationStatus) => {
    if (!selectedApp) return;
    try {
      const updated = await updateMutation.mutateAsync({
        id: selectedApp.id,
        currentStatus: selectedApp.status,
        nextStatus,
      });
      setSelectedApp((prev) => (prev ? { ...prev, status: updated.status as ApplicationStatus } : prev));
      haptics.confirm();
      toast('success', 'Stage Updated', `Candidate moved to ${nextStatus}.`);
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Update Failed', err?.message || 'Unable to transition stage.');
    }
  };

  const handleSaveNotesAndRating = async () => {
    if (!selectedApp) return;
    try {
      const updated = await updateMutation.mutateAsync({
        id: selectedApp.id,
        hrNotes: hrNotesDraft,
        rating: ratingDraft > 0 ? ratingDraft : null,
      });
      setSelectedApp((prev) =>
        prev
          ? {
              ...prev,
              hr_notes: updated.hr_notes,
              rating: updated.rating,
            }
          : prev
      );
      haptics.confirm();
      toast('success', 'Review Saved', 'Candidate notes and rating saved.');
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Save Failed', err?.message || 'Unable to save review notes.');
    }
  };

  const handleOpenResume = async (resumePath: string) => {
    try {
      const url = await getApplicationResumeSignedUrl(resumePath);
      await Linking.openURL(url);
    } catch (err: any) {
      toast('error', 'Resume Unavailable', err?.message || 'Could not open candidate resume.');
    }
  };

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (jobIdFilter !== 'all' ? 1 : 0) +
    (ratingFilter !== 'all' ? 1 : 0) +
    (sortBy !== 'newest' ? 1 : 0);

  const handleResetFilters = () => {
    chrome.reset();
    setStatusFilter('all');
    setJobIdFilter('all');
    setRatingFilter('all');
    setSortBy('newest');
    setSearchQuery('');
  };

  const controlsSection = (
    <>
      {/* ── Canonical filter toolbar: search + Filters trigger ── */}
      <FilterToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        placeholder="Search candidate, phone, or code..."
        activeFilterCount={activeFilterCount}
        activeFilters={activeFilterChips}
        onResetFilters={handleResetFilters}
        isLoading={hybridAppSearch.isSyncing}
        showFilterToggle
        isFilterOpen={filterPanelOpen}
        onToggleFilter={() => setFilterPanelOpen((prev) => !prev)}
      />

      {/* ── Canonical filter sidebar: one category-per-row right drawer ── */}
      <FilterSidebar
        visible={filterPanelOpen}
        onClose={() => setFilterPanelOpen(false)}
        title="Filters & Sorting"
        activeFilterCount={activeFilterCount}
        onResetAll={handleResetFilters}
        onApply={() => setFilterPanelOpen(false)}
        applyText={`Show ${displayedApplications.length} Candidate${displayedApplications.length === 1 ? '' : 's'}`}
        testID="applications-filter-sidebar"
      >
        <FilterCategoryCard
          title="Application Stage"
          isFiltered={statusFilter !== 'all'}
          testID="category-stage"
        >
          <FilterOptionGroup
            label="Application Stage"
            mode="chips"
            value={statusFilter}
            options={APPLICATION_STATUS_OPTIONS}
            onChange={setStatusFilter}
          />
        </FilterCategoryCard>

        {jobFilterOptions.length > 1 && (
          <FilterCategoryCard
            title="Job Posting"
            isFiltered={jobIdFilter !== 'all'}
            testID="category-job"
          >
            <FilterOptionGroup
              label="Job Posting"
              mode={jobFilterOptions.length > 5 ? 'accordion' : 'chips'}
              searchable={jobFilterOptions.length > 5}
              searchPlaceholder="Search job title..."
              value={jobIdFilter}
              options={jobFilterOptions}
              onChange={setJobIdFilter}
            />
          </FilterCategoryCard>
        )}

        <FilterCategoryCard
          title="Candidate Rating"
          isFiltered={ratingFilter !== 'all'}
          testID="category-rating"
        >
          <FilterOptionGroup
            label="Candidate Rating"
            mode="chips"
            value={ratingFilter}
            options={RATING_FILTER_OPTIONS}
            onChange={setRatingFilter}
          />
        </FilterCategoryCard>

        <FilterCategoryCard
          title="Sort By"
          isFiltered={sortBy !== 'newest'}
          last
          testID="category-sort"
        >
          <FilterOptionGroup
            label="Sort By"
            mode="list"
            value={sortBy}
            options={APPLICATION_SORT_OPTIONS}
            onChange={(val) => setSortBy(val as ApplicationSortOption)}
          />
        </FilterCategoryCard>
      </FilterSidebar>
    </>
  );


  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Job Applications"
          subtitle={`${totalCount} candidates`}
          showBack={true}
          backRoute="/hiring"
          showQuickAccess={true}
          actions={[
            {
              id: 'refresh-apps',
              label: 'Refresh Applications',
              icon: <RefreshCw size={15} color={theme.colors.ink} />,
              onPress: () => void refetch(),
              disabled: isFetching,
            },
          ]}
        />
      </CollapsibleTopChrome>

      {error && displayedApplications.length === 0 && !hybridAppSearch.isAwaitingServerFirstHit ? (
        <View style={[styles.errorWrap, { paddingTop: chrome.topInset + spacingNumeric.sm }]}>
          {controlsSection}
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : (
        <ScrollAreaFlatList<JobApplication>
          chrome={chrome}
          data={showAppsSkeleton ? [] : displayedApplications}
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
            showAppsSkeleton ? (
              <View style={styles.skeletonList}>
                {[0, 1, 2, 3].map((idx) => (
                  <Skeleton key={idx} height={116} borderRadius={radiusNumeric.lg} />
                ))}
              </View>
            ) : (
              <EmptyState
                variant={searchQuery.trim() ? 'no-results' : 'empty'}
                icon={<Users size={28} color={theme.colors.mute} />}
                title="No applications match"
                description="Applications submitted from the Careers page will appear here."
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
              onPress={() => openApplication(item)}
              style={styles.cardTouchable}
            >
              <Card style={styles.appCard}>
                <View style={styles.rowBetween}>
                  <Badge status={item.status} dot size="sm" />
                  <Text variant="mono" style={{ color: theme.colors.mute }}>
                    {item.application_code}
                  </Text>
                </View>

                <Text
                  variant="subheading"
                  weight="semibold"
                  numberOfLines={1}
                  style={{ color: theme.colors.ink, marginTop: spacingNumeric.xs }}
                >
                  {item.full_name}
                </Text>

                <Text variant="caption" numberOfLines={1} style={{ color: theme.colors.mute }}>
                  {item.job_title || 'Applied Role'} • {item.current_city} • {item.total_experience_yrs} yrs exp
                </Text>

                <View style={styles.rowBetween}>
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    {formatDate(item.created_at)}
                  </Text>
                  {item.rating ? (
                    <View style={styles.ratingRow}>
                      <Star size={12} color="#f59e0b" />
                      <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
                        {item.rating}/5
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Card>
            </Pressable>
          )}
        />
      )}

      <AppModal
        visible={Boolean(selectedApp)}
        onClose={() => setSelectedApp(null)}
        variant="bottom"
      >
        {selectedApp ? (
          <ScrollArea contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
            <View style={styles.rowBetween}>
              <Badge status={selectedApp.status} dot />
              <Text variant="mono" style={{ color: theme.colors.mute }}>
                {selectedApp.application_code}
              </Text>
            </View>

            <Text variant="title" weight="bold" style={{ color: theme.colors.ink }}>
              {selectedApp.full_name}
            </Text>
            <Text variant="caption" style={{ color: theme.colors.mute }}>
              {selectedApp.job_title || 'Open Role'} • {selectedApp.current_city} •{' '}
              {selectedApp.total_experience_yrs} yrs experience
            </Text>

            <View style={styles.contactButtonsRow}>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Phone size={14} color={theme.colors.ink} />}
                onPress={() => void Linking.openURL(`tel:${selectedApp.phone}`)}
                style={styles.flexBtn}
              >
                Call
              </Button>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Mail size={14} color={theme.colors.ink} />}
                onPress={() => void Linking.openURL(`mailto:${selectedApp.email}`)}
                style={styles.flexBtn}
              >
                Email
              </Button>
              {selectedApp.resume_path ? (
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Download size={14} color="#ffffff" />}
                  onPress={() => void handleOpenResume(selectedApp.resume_path)}
                  style={styles.flexBtn}
                >
                  Resume
                </Button>
              ) : null}
            </View>

            {(APPLICATION_TRANSITIONS[selectedApp.status] || []).length > 0 ? (
              <View style={styles.stageSection}>
                <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                  Move Pipeline Stage
                </Text>
                <View style={styles.transitionGrid}>
                  {(APPLICATION_TRANSITIONS[selectedApp.status] || []).map((next) => (
                    <Button
                      key={next}
                      variant={next === 'rejected' ? 'outline' : 'secondary'}
                      size="sm"
                      onPress={() => void handleTransition(next)}
                      loading={updateMutation.isPending}
                      style={styles.stageBtn}
                    >
                      {next.replace(/_/g, ' ').toUpperCase()}
                    </Button>
                  ))}
                </View>
              </View>
            ) : null}

            <View style={styles.stageSection}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Candidate Rating
              </Text>
              <View style={styles.starsRow}>
                {[1, 2, 3, 4, 5].map((starVal) => (
                  <Pressable
                    key={starVal}
                    variant="buttonSecondary"
                    onPress={() => setRatingDraft(starVal)}
                    style={[
                      styles.starChip,
                      {
                        borderColor:
                          ratingDraft >= starVal ? theme.colors.link : theme.colors.hairline,
                        backgroundColor:
                          ratingDraft >= starVal
                            ? theme.colors.canvasElevated
                            : theme.colors.canvas,
                      },
                    ]}
                  >
                    <Star
                      size={16}
                      color={ratingDraft >= starVal ? '#f59e0b' : theme.colors.mute}
                    />
                    <Text variant="caption" style={{ color: theme.colors.ink }}>
                      {starVal}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <Textarea
              label="HR Notes"
              value={hrNotesDraft}
              onChangeText={setHrNotesDraft}
              placeholder="Add screening comments or interview feedback..."
              numberOfLines={3}
            />

            <Button
              variant="primary"
              onPress={() => void handleSaveNotesAndRating()}
              loading={updateMutation.isPending}
              style={styles.saveReviewBtn}
            >
              Save Notes & Rating
            </Button>
          </ScrollArea>
        ) : null}
      </AppModal>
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
  appCard: {
    padding: spacingNumeric.md,
    gap: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  modalScroll: {
    padding: spacingNumeric.md,
    paddingBottom: spacingNumeric.xl,
    gap: spacingNumeric.sm,
  },
  contactButtonsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.xs,
    marginTop: spacingNumeric.xs,
  },
  flexBtn: {
    flex: 1,
    minHeight: 44,
  },
  stageSection: {
    gap: spacingNumeric.xs,
    marginTop: spacingNumeric.xs,
  },
  transitionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacingNumeric.xs,
  },
  stageBtn: {
    minHeight: 44,
  },
  starsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.xs,
  },
  starChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 48,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: radiusNumeric.md,
    paddingHorizontal: spacingNumeric.xs,
  },
  saveReviewBtn: {
    minHeight: 44,
    marginTop: spacingNumeric.xs,
  },
});

import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator, Linking } from 'react-native';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { DEFAULT_SEARCH_DEBOUNCE_MS, formatDate } from '@reachinternational/utils';
import { useHybridSearch } from '../../../../lib/hooks/useHybridSearch';
import { useAuth } from '../../../../lib/auth/useAuth';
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
import { Mail, Phone, MapPin, RefreshCw } from '../../../../components/ui/icon';
import {
  useMarketingEnquiriesInfinite,
  useMarketingMutations,
  type EquipmentEnquiryItem,
} from '../../../../lib/hooks/useMarketingData';
import { useToast } from '../../../../components/ui/overlay';
import { haptics } from '../../../../lib/haptics';

const ALLOWED_MARKETING_ROLES = ['super_admin', 'admin', 'manager', 'marketing'];

// Enquiry status dictionary surfaced through the canonical filter sidebar (full parity with web).
const ENQUIRY_STATUS_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Statuses' },
  { id: 'new', label: 'New', dotColor: '#3b82f6' },
  { id: 'contacted', label: 'Contacted', dotColor: '#0284c7' },
  { id: 'quoted', label: 'Quoted', dotColor: '#f59e0b' },
  { id: 'closed', label: 'Closed', dotColor: '#10b981' },
  { id: 'rejected', label: 'Rejected', dotColor: '#ef4444' },
];

const ENQUIRY_STATUSES: Array<'new' | 'contacted' | 'quoted' | 'closed' | 'rejected'> = [
  'new',
  'contacted',
  'quoted',
  'closed',
  'rejected',
];

function extractEnquirySearchFields(item: EquipmentEnquiryItem) {
  return [
    item.customer_name,
    item.company_name,
    item.phone,
    item.email,
    item.project_location,
    item.equipment?.model_name,
    item.equipment?.model_number,
    item.requirement_type,
    item.status,
    item.additional_requirements,
  ];
}

export default function MarketingEnquiriesScreen() {
  const { theme } = useTheme();
  const { role } = useAuth();
  const { toast } = useToast();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessMarketing = ALLOWED_MARKETING_ROLES.includes(normalizedRole);

  const [statusFilter, setStatusFilter] = useState('all');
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
  } = useMarketingEnquiriesInfinite({
    status: statusFilter,
    search: debouncedSearchQuery,
    enabled: canAccessMarketing,
  });

  const { updateEnquiryStatus } = useMarketingMutations();

  const enquiries = useMemo(
    () => (data?.pages || []).flatMap((p) => p.items),
    [data]
  );

  const hybridEnquirySearch = useHybridSearch<EquipmentEnquiryItem>({
    searchQuery,
    committedQuery: debouncedSearchQuery,
    baseItems: enquiries,
    filterKey: statusFilter,
    serverItems: debouncedSearchQuery.trim() ? enquiries : null,
    serverQuery: data?.pages?.[0]?.searchQuery ?? '',
    isPlaceholderData,
    isFetching,
    extractSearchFields: extractEnquirySearchFields,
    getId: (e) => e.id,
  });

  const displayedEnquiries = hybridEnquirySearch.displayItems;
  const showEnquiriesSkeleton =
    (isLoading && displayedEnquiries.length === 0) || hybridEnquirySearch.isAwaitingServerFirstHit;

  const activeFilterChips: ActiveFilterChip[] = useMemo(() => {
    if (statusFilter === 'all') return [];
    const opt = ENQUIRY_STATUS_OPTIONS.find((o) => o.id === statusFilter);
    return [
      {
        id: 'status',
        label: opt?.label || statusFilter,
        dotColor: opt?.dotColor,
        onClear: () => setStatusFilter('all'),
      },
    ];
  }, [statusFilter]);

  if (role && !canAccessMarketing) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader
          title="Equipment Enquiries"
          showBack={true}
          backRoute="/marketing/equipment"
        />
        <PermissionDeniedView
          featureName="Marketing Equipment Enquiries"
          currentRole={role}
          requiredRoles={ALLOWED_MARKETING_ROLES}
        />
      </View>
    );
  }

  const handleStatusChange = async (
    id: string,
    nextStatus: 'new' | 'contacted' | 'quoted' | 'closed' | 'rejected'
  ) => {
    try {
      await updateEnquiryStatus.mutateAsync({ id, status: nextStatus });
      haptics.confirm();
      toast('success', 'Enquiry Updated', `Marked as ${nextStatus}.`);
    } catch (err: any) {
      haptics.reject();
      toast('error', 'Update Failed', err?.message || 'Unable to update status.');
    }
  };

  const activeFilterCount = statusFilter !== 'all' ? 1 : 0;

  const handleResetFilters = () => {
    chrome.reset();
    setStatusFilter('all');
    setSearchQuery('');
  };

  const controlsSection = (
    <>
      {/* ── Canonical filter toolbar: search + Filters trigger ── */}
      <FilterToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        placeholder="Search customer, company, city..."
        activeFilterCount={activeFilterCount}
        activeFilters={activeFilterChips}
        onResetFilters={handleResetFilters}
        isLoading={hybridEnquirySearch.isSyncing}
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
        applyText={`Show ${displayedEnquiries.length} Enquir${displayedEnquiries.length === 1 ? 'y' : 'ies'}`}
        testID="enquiries-filter-sidebar"
      >
        <FilterCategoryCard
          title="Enquiry Status"
          isFiltered={statusFilter !== 'all'}
          last
          testID="category-enquiry-status"
        >
          <FilterOptionGroup
            label="Enquiry Status"
            mode="chips"
            value={statusFilter}
            options={ENQUIRY_STATUS_OPTIONS}
            onChange={setStatusFilter}
          />
        </FilterCategoryCard>
      </FilterSidebar>
    </>
  );


  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Equipment Enquiries"
          subtitle="Website Catalog Leads"
          showBack={true}
          backRoute="/marketing/equipment"
          actions={[
            {
              id: 'refresh-enquiries',
              label: 'Refresh Enquiries',
              icon: <RefreshCw size={15} color={theme.colors.ink} />,
              onPress: () => void refetch(),
              disabled: isFetching,
            },
          ]}
        />
      </CollapsibleTopChrome>

      {error && displayedEnquiries.length === 0 && !hybridEnquirySearch.isAwaitingServerFirstHit ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.sm }]}>
          {controlsSection}
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : (
        <ScrollAreaFlatList<EquipmentEnquiryItem>
          chrome={chrome}
          data={showEnquiriesSkeleton ? [] : displayedEnquiries}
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
            showEnquiriesSkeleton ? (
              <View style={styles.skeletonList}>
                {[0, 1, 2].map((idx) => (
                  <Skeleton key={idx} height={130} borderRadius={radiusNumeric.lg} />
                ))}
              </View>
            ) : (
              <EmptyState
                variant={searchQuery.trim() ? 'no-results' : 'empty'}
                icon={<Mail size={28} color={theme.colors.mute} />}
                title="No enquiries found"
                description="Equipment quotation requests submitted on the public site appear here."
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
            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <Badge
                  variant={
                    item.status === 'quoted' || item.status === 'closed'
                      ? 'success'
                      : item.status === 'rejected'
                      ? 'error'
                      : item.status === 'new'
                      ? 'warning'
                      : 'info'
                  }
                  label={item.status.toUpperCase()}
                  dot
                  size="sm"
                />
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {formatDate(item.created_at)}
                </Text>
              </View>

              <Text variant="subheading" weight="semibold" style={{ color: theme.colors.ink }}>
                {item.customer_name}
                {item.company_name ? ` — ${item.company_name}` : ''}
              </Text>

              {item.equipment ? (
                <Text variant="caption" weight="semibold" style={{ color: theme.colors.link }}>
                  {item.equipment.model_name} ({item.equipment.model_number})
                </Text>
              ) : null}

              <View style={styles.metaRow}>
                <MapPin size={13} color={theme.colors.mute} />
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {item.project_location} • {item.requirement_type.toUpperCase()}
                  {item.rental_duration ? ` (${item.rental_duration})` : ''}
                </Text>
              </View>

              <View style={styles.actionsRow}>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Phone size={13} color={theme.colors.ink} />}
                  onPress={() => void Linking.openURL(`tel:${item.phone}`)}
                  style={styles.flexBtn}
                >
                  Call
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Mail size={13} color={theme.colors.ink} />}
                  onPress={() => void Linking.openURL(`mailto:${item.email}`)}
                  style={styles.flexBtn}
                >
                  Email
                </Button>
              </View>

              <View style={styles.statusChips}>
                {ENQUIRY_STATUSES.filter((s) => s !== item.status)
                  .slice(0, 3)
                  .map((next) => (
                    <Button
                      key={next}
                      variant="secondary"
                      size="sm"
                      onPress={() => void handleStatusChange(item.id, next)}
                      style={styles.chipBtn}
                    >
                      Mark {next}
                    </Button>
                  ))}
              </View>
            </Card>
          )}
        />
      )}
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
  padded: {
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
  card: {
    padding: spacingNumeric.md,
    gap: 6,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.xs,
    marginTop: 4,
  },
  flexBtn: {
    flex: 1,
    minHeight: 44,
  },
  statusChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  chipBtn: {
    minHeight: 44,
  },
});

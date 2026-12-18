import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { DEFAULT_SEARCH_DEBOUNCE_MS } from '@reachinternational/utils';
import { useHybridSearch } from '../../../../lib/hooks/useHybridSearch';
import { useAuth } from '../../../../lib/auth/useAuth';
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
} from '../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../components/navigation';
import { Pressable } from '../../../../components/ui/touch/Pressable';
import {
  Globe,
  CheckCircle2,
  Mail,
  Plus,
  Settings,
  SlidersHorizontal,
  RefreshCw,
} from '../../../../components/ui/icon';
import {
  useMarketingSummary,
  useMarketingTaxonomy,
  useMarketingEquipmentInfinite,
  type EquipmentAdminItem,
  type EquipmentSortOption,
} from '../../../../lib/hooks/useMarketingData';
import { useScreenSync } from '../../../../lib/offline';

const ALLOWED_MARKETING_ROLES = ['super_admin', 'admin', 'manager', 'marketing'];

const POWER_FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All Power Sources' },
  { id: 'electric', label: 'Electric', dotColor: '#10b981' },
  { id: 'diesel', label: 'Diesel', dotColor: '#f59e0b' },
  { id: 'hybrid', label: 'Hybrid', dotColor: '#0284c7' },
  { id: 'bi_energy', label: 'Bi-Energy', dotColor: '#8b5cf6' },
  { id: 'manual', label: 'Manual', dotColor: '#737373' },
];

const EQUIPMENT_SORT_OPTIONS: FilterOption[] = [
  { id: 'updated_desc', label: 'Recently Updated' },
  { id: 'name_asc', label: 'Model Name (A to Z)' },
  { id: 'name_desc', label: 'Model Name (Z to A)' },
  { id: 'height_desc', label: 'Working Height (High to Low)' },
  { id: 'capacity_desc', label: 'Platform Capacity (High to Low)' },
];

function extractEquipmentSearchFields(item: EquipmentAdminItem) {
  return [
    item.model_name,
    item.model_number,
    item.slug,
    item.brand_name,
    item.category_name,
    item.power,
    item.status,
  ];
}

export default function MarketingEquipmentCatalogScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ status?: string }>();
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessMarketing = ALLOWED_MARKETING_ROLES.includes(normalizedRole);

  const [statusFilter, setStatusFilter] = useState(params.status || 'all');
  const [categoryId, setCategoryId] = useState('all');
  const [brandId, setBrandId] = useState('all');
  const [powerFilter, setPowerFilter] = useState('all');
  const [sortBy, setSortBy] = useState<EquipmentSortOption>('updated_desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, DEFAULT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const { data: summary, refetch: refetchSummary } = useMarketingSummary(canAccessMarketing);
  const { data: taxonomy } = useMarketingTaxonomy(canAccessMarketing);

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
  } = useMarketingEquipmentInfinite({
    status: statusFilter,
    categoryId,
    brandId,
    power: powerFilter,
    sortBy,
    search: debouncedSearchQuery,
    enabled: canAccessMarketing,
  });

  const models = useMemo(
    () => (data?.pages || []).flatMap((p) => p.items),
    [data]
  );

  const equipmentScopeKey = `${statusFilter}:${categoryId}:${brandId}:${powerFilter}:${sortBy}`;

  const hybridModelSearch = useHybridSearch<EquipmentAdminItem>({
    searchQuery,
    committedQuery: debouncedSearchQuery,
    baseItems: models,
    filterKey: equipmentScopeKey,
    serverItems: debouncedSearchQuery.trim() ? models : null,
    serverQuery: data?.pages?.[0]?.searchQuery ?? '',
    isPlaceholderData,
    isFetching,
    extractSearchFields: extractEquipmentSearchFields,
    getId: (m) => m.id,
  });

  const displayedModels = hybridModelSearch.displayItems;
  const totalCount = hybridModelSearch.isSearchActive
    ? hybridModelSearch.isShowingServerResults
      ? data?.pages?.[0]?.total ?? displayedModels.length
      : displayedModels.length
    : data?.pages?.[0]?.total ?? 0;
  const showModelsSkeleton =
    (isLoading && displayedModels.length === 0) || hybridModelSearch.isAwaitingServerFirstHit;

  const handleRefresh = async () => {
    await Promise.all([refetchSummary(), refetch()]);
  };

  useScreenSync({ screen: 'marketing', onRefresh: handleRefresh });

  const categoryOptions = useMemo<FilterOption[]>(
    () => [
      { id: 'all', label: 'All Categories' },
      ...(taxonomy?.categories || []).map((c) => ({ id: c.id, label: c.name })),
    ],
    [taxonomy?.categories]
  );

  const brandOptions = useMemo<FilterOption[]>(
    () => [
      { id: 'all', label: 'All Brands' },
      ...(taxonomy?.brands || []).map((b) => ({ id: b.id, label: b.name })),
    ],
    [taxonomy?.brands]
  );

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (categoryId !== 'all' ? 1 : 0) +
    (brandId !== 'all' ? 1 : 0) +
    (powerFilter !== 'all' ? 1 : 0) +
    (sortBy !== 'updated_desc' ? 1 : 0);

  const handleResetFilters = () => {
    setStatusFilter('all');
    setCategoryId('all');
    setBrandId('all');
    setPowerFilter('all');
    setSortBy('updated_desc');
    setSearchQuery('');
  };

  const activeFilterChips = useMemo<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (statusFilter !== 'all') {
      chips.push({
        id: 'status',
        label: `Status: ${statusFilter}`,
        onClear: () => setStatusFilter('all'),
      });
    }
    if (categoryId !== 'all') {
      const opt = categoryOptions.find((o) => o.id === categoryId);
      chips.push({
        id: 'category',
        label: opt?.label || 'Category',
        onClear: () => setCategoryId('all'),
      });
    }
    if (brandId !== 'all') {
      const opt = brandOptions.find((o) => o.id === brandId);
      chips.push({
        id: 'brand',
        label: opt?.label || 'Brand',
        onClear: () => setBrandId('all'),
      });
    }
    if (powerFilter !== 'all') {
      const opt = POWER_FILTER_OPTIONS.find((o) => o.id === powerFilter);
      chips.push({
        id: 'power',
        label: opt?.label || powerFilter,
        dotColor: opt?.dotColor,
        onClear: () => setPowerFilter('all'),
      });
    }
    if (sortBy !== 'updated_desc') {
      const opt = EQUIPMENT_SORT_OPTIONS.find((o) => o.id === sortBy);
      chips.push({
        id: 'sort',
        label: `Sort: ${opt?.label || sortBy}`,
        onClear: () => setSortBy('updated_desc'),
      });
    }
    return chips;
  }, [statusFilter, categoryId, categoryOptions, brandId, brandOptions, powerFilter, sortBy]);

  if (role && !canAccessMarketing) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="Marketing Catalog" showBack={true} backRoute="/dashboard" />
        <PermissionDeniedView
          featureName="Marketing Equipment Catalog"
          currentRole={role}
          requiredRoles={ALLOWED_MARKETING_ROLES}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="Marketing Fleet"
          subtitle={`${summary?.published_models ?? 0} published • ${summary?.new_enquiries ?? 0} new enquiries`}
          showBack={true}
          backRoute="/dashboard"
          showQuickAccess={true}
          actions={[
            {
              id: 'mkt-new',
              label: 'Add Equipment Model',
              icon: <Plus size={15} color={theme.colors.ink} />,
              onPress: () => router.push('/marketing/equipment/new' as any),
            },
            {
              id: 'mkt-enquiries',
              label: 'Equipment Enquiries',
              icon: <Mail size={15} color={theme.colors.ink} />,
              onPress: () => router.push('/marketing/equipment/enquiries' as any),
            },
            {
              id: 'mkt-settings',
              label: 'Taxonomy Settings',
              icon: <Settings size={15} color={theme.colors.ink} />,
              onPress: () => router.push('/marketing/equipment/settings' as any),
            },
            {
              id: 'mkt-refresh',
              label: 'Refresh Catalog',
              icon: <RefreshCw size={15} color={theme.colors.ink} />,
              onPress: handleRefresh,
              disabled: isFetching,
            },
          ]}
        />
      </CollapsibleTopChrome>

      {error && displayedModels.length === 0 && !hybridModelSearch.isAwaitingServerFirstHit ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={handleRefresh} />
        </View>
      ) : (
        <ScrollAreaFlatList<EquipmentAdminItem>
          chrome={chrome}
          data={showModelsSkeleton ? [] : displayedModels}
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
                  label="Published Models"
                  value={summary?.published_models ?? 0}
                  subtitle={`${summary?.total_models ?? 0} total`}
                  icon={CheckCircle2}
                  variant="success"
                />
                <KPICard
                  label="Draft Models"
                  value={summary?.draft_models ?? 0}
                  icon={Globe}
                  variant="default"
                />
                <KPICard
                  label="New Enquiries"
                  value={summary?.new_enquiries ?? 0}
                  subtitle={`${summary?.total_enquiries ?? 0} total`}
                  icon={Mail}
                  variant={(summary?.new_enquiries ?? 0) > 0 ? 'warning' : 'info'}
                  href="/marketing/equipment/enquiries"
                />
              </KPIGrid>

              <View style={styles.navBtnsRow}>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Plus size={14} color="#ffffff" />}
                  onPress={() => router.push('/marketing/equipment/new' as any)}
                  style={styles.navBtn}
                >
                  Add Model
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Mail size={14} color={theme.colors.ink} />}
                  onPress={() => router.push('/marketing/equipment/enquiries' as any)}
                  style={styles.navBtn}
                >
                  Enquiries ({summary?.new_enquiries ?? 0})
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<SlidersHorizontal size={14} color={theme.colors.ink} />}
                  onPress={() => router.push('/marketing/equipment/settings' as any)}
                  style={styles.navBtn}
                >
                  Taxonomy
                </Button>
              </View>

              <SegmentedToggle
                value={statusFilter}
                onChange={setStatusFilter}
                size="sm"
                options={[
                  { id: 'all', label: 'All' },
                  { id: 'published', label: 'Published' },
                  { id: 'draft', label: 'Drafts' },
                  { id: 'archived', label: 'Archived' },
                ]}
              />

              <FilterToolbar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                placeholder="Search model name, number, or slug..."
                activeFilterCount={activeFilterCount}
                activeFilters={activeFilterChips}
                onResetFilters={handleResetFilters}
                showFilterToggle={true}
                isFilterOpen={filterOpen}
                onToggleFilter={() => setFilterOpen(true)}
                isLoading={hybridModelSearch.isSyncing}
              />
            </View>
          }
          ListEmptyComponent={
            showModelsSkeleton ? (
              <View style={styles.skeletonList}>
                {[0, 1, 2].map((idx) => (
                  <Skeleton key={idx} height={116} borderRadius={radiusNumeric.lg} />
                ))}
              </View>
            ) : (
              <EmptyState
                variant={searchQuery.trim() ? 'no-results' : activeFilterCount > 0 ? 'filtered' : 'empty'}
                icon={<Globe size={28} color={theme.colors.mute} />}
                title="No catalog models found"
                description="Add an aerial work platform or material handling model to display on the website."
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
              onPress={() => router.push(`/marketing/equipment/${item.id}` as any)}
              style={styles.cardTouchable}
            >
              <Card style={styles.modelCard}>
                <View style={styles.rowBetween}>
                  <View style={styles.leftRow}>
                    <Badge status={item.status} dot size="sm" />
                    {item.is_featured ? (
                      <Badge variant="info" label="Featured" size="sm" shape="rounded" />
                    ) : null}
                  </View>
                  <Text variant="mono" style={{ color: theme.colors.mute }}>
                    {item.model_number}
                  </Text>
                </View>

                <Text
                  variant="subheading"
                  weight="semibold"
                  numberOfLines={1}
                  style={{ color: theme.colors.ink, marginTop: spacingNumeric.xs }}
                >
                  {item.model_name}
                </Text>

                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {item.brand_name} • {item.category_name} • {item.power.toUpperCase()}
                </Text>

                <View style={styles.specsRow}>
                  {item.max_working_height_m ? (
                    <Badge
                      variant="outline"
                      label={`${item.max_working_height_m}m Height`}
                      size="sm"
                      shape="rounded"
                    />
                  ) : null}
                  {item.capacity_kg ? (
                    <Badge
                      variant="outline"
                      label={`${item.capacity_kg} kg`}
                      size="sm"
                      shape="rounded"
                    />
                  ) : null}
                  {item.rental_available ? (
                    <Badge variant="success" label="Rental" size="sm" shape="rounded" />
                  ) : null}
                  {item.purchase_available ? (
                    <Badge variant="info" label="Sale" size="sm" shape="rounded" />
                  ) : null}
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
        applyText={`Show ${totalCount} Model${totalCount === 1 ? '' : 's'}`}
      >
        <FilterCategoryCard title="Category" isFiltered={categoryId !== 'all'}>
          <FilterOptionGroup
            label="Machinery Category"
            mode={categoryOptions.length > 7 ? 'accordion' : 'chips'}
            searchable={categoryOptions.length > 7}
            searchPlaceholder="Search category..."
            value={categoryId}
            options={categoryOptions}
            onChange={setCategoryId}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Brand Partner" isFiltered={brandId !== 'all'}>
          <FilterOptionGroup
            label="Brand"
            mode={brandOptions.length > 7 ? 'accordion' : 'chips'}
            searchable={brandOptions.length > 7}
            searchPlaceholder="Search brand..."
            value={brandId}
            options={brandOptions}
            onChange={setBrandId}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Power Source" isFiltered={powerFilter !== 'all'}>
          <FilterOptionGroup
            label="Power Source"
            mode="chips"
            value={powerFilter}
            options={POWER_FILTER_OPTIONS}
            onChange={setPowerFilter}
          />
        </FilterCategoryCard>

        <FilterCategoryCard title="Sort By" isFiltered={sortBy !== 'updated_desc'} last>
          <FilterOptionGroup
            label="Sort By"
            mode="list"
            value={sortBy}
            options={EQUIPMENT_SORT_OPTIONS}
            onChange={(val) => setSortBy(val as EquipmentSortOption)}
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
  headerBlock: {
    gap: spacingNumeric.md,
    marginBottom: spacingNumeric.xs,
  },
  navBtnsRow: {
    flexDirection: 'row',
    gap: spacingNumeric.xs,
    flexWrap: 'wrap',
  },
  navBtn: {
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
  modelCard: {
    padding: spacingNumeric.md,
    gap: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  leftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  specsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: spacingNumeric.xs,
  },
});

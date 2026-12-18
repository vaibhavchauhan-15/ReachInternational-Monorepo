import React, { useState } from 'react';
import { View, StyleSheet, Linking } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { formatDate } from '@reachinternational/utils';
import { useAuth } from '../../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  Card,
  Badge,
  Text,
  FilterToolbar,
  ScrollAreaFlatList,
  EmptyState,
  ErrorState,
  PermissionDeniedView,
  Skeleton,
  AppRefreshControl,
} from '../../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../../components/navigation';
import { Pressable } from '../../../../../components/ui/touch/Pressable';
import { Building2, MapPin, Phone } from '../../../../../components/ui/icon';
import {
  useRfqCompanies,
  type CompanyWithRfqStats,
} from '../../../../../lib/hooks/useRfqData';
import { useHybridSearch } from '../../../../../lib/hooks/useHybridSearch';

function extractRfqCompanySearchFields(c: CompanyWithRfqStats) {
  return [
    c.name,
    c.gstin,
    c.city,
    c.state_code,
    c.primary_contact?.full_name,
    c.primary_contact?.phone,
    c.primary_contact?.email,
  ];
}

const ALLOWED_RFQ_ROLES = ['super_admin', 'admin', 'sales'];

export default function RfqClientsScreen() {
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessRfq = ALLOWED_RFQ_ROLES.includes(normalizedRole);

  const [searchQuery, setSearchQuery] = useState('');

  const { data: companies = [], isLoading, isFetching, error, refetch } = useRfqCompanies(
    canAccessRfq
  );

  const hybridClientSearch = useHybridSearch<CompanyWithRfqStats>({
    searchQuery,
    committedQuery: searchQuery,
    baseItems: companies,
    serverItems: null,
    isFetching,
    extractSearchFields: extractRfqCompanySearchFields,
    getId: (c) => c.id,
  });

  const filtered = hybridClientSearch.displayItems;

  if (role && !canAccessRfq) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader title="RFQ Client Accounts" showBack={true} backRoute="/admin/sales/rfq" />
        <PermissionDeniedView
          featureName="RFQ Client Accounts"
          currentRole={role}
          requiredRoles={ALLOWED_RFQ_ROLES}
        />
      </View>
    );
  }

  const controlsSection = (
    <View style={[styles.controlsWrap, { borderBottomColor: theme.colors.hairline }]}>
      <FilterToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        placeholder="Search company, city, or contact..."
        activeFilterCount={searchQuery.trim() ? 1 : 0}
        onResetFilters={() => {
          chrome.reset();
          setSearchQuery('');
        }}
      />
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="RFQ Client Accounts"
          subtitle={`${filtered.length} companies`}
          showBack={true}
          backRoute="/admin/sales/rfq"
        />
      </CollapsibleTopChrome>

      {error && companies.length === 0 ? (
        <View style={[styles.padded, { paddingTop: chrome.topInset + spacingNumeric.sm }]}>
          {controlsSection}
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : (
        <ScrollAreaFlatList<CompanyWithRfqStats>
          chrome={chrome}
          data={isLoading && companies.length === 0 ? [] : filtered}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={controlsSection}
          contentContainerStyle={[
            styles.listContent,
            { paddingTop: chrome.topInset + spacingNumeric.sm },
          ]}
          refreshControl={
            <AppRefreshControl
              refreshing={isFetching && !isLoading}
              onRefresh={() => { void refetch(); }}
              progressViewOffset={chrome.topInset}
            />
          }
          ListEmptyComponent={
            isLoading ? (
              <View style={styles.skeletonList}>
                {[0, 1, 2].map((idx) => (
                  <Skeleton key={idx} height={110} />
                ))}
              </View>
            ) : (
              <EmptyState
                variant={searchQuery.trim() ? 'no-results' : 'empty'}
                icon={<Building2 size={28} color={theme.colors.mute} />}
                title="No corporate buyers found"
                description="Companies associated with quote requests will appear here."
              />
            )
          }
          renderItem={({ item }) => (
            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <Text
                  variant="subheading"
                  weight="semibold"
                  numberOfLines={1}
                  style={{ color: theme.colors.ink, flex: 1 }}
                >
                  {item.name}
                </Text>
                <Badge
                  variant="info"
                  label={`${item.rfq_count} RFQ${item.rfq_count === 1 ? '' : 's'}`}
                  size="sm"
                />
              </View>

              {item.primary_contact ? (
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {item.primary_contact.full_name} • {item.primary_contact.email}
                </Text>
              ) : null}

              <View style={styles.footerRow}>
                <View style={styles.chip}>
                  <MapPin size={13} color={theme.colors.mute} />
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    {item.city || 'India'}
                    {item.state_code ? `, ${item.state_code}` : ''}
                  </Text>
                </View>

                {item.primary_contact?.phone ? (
                  <Pressable
                    variant="buttonGhost"
                    onPress={() => void Linking.openURL(`tel:${item.primary_contact?.phone}`)}
                    style={styles.phoneBtn}
                  >
                    <Phone size={13} color={theme.colors.link} />
                    <Text variant="caption" weight="semibold" style={{ color: theme.colors.link }}>
                      {item.primary_contact.phone}
                    </Text>
                  </Pressable>
                ) : null}

                {item.last_rfq_at ? (
                  <Text variant="caption" style={{ color: theme.colors.mute }}>
                    Last: {formatDate(item.last_rfq_at)}
                  </Text>
                ) : null}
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
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacingNumeric.sm,
    marginTop: 4,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  phoneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 6,
  },
});

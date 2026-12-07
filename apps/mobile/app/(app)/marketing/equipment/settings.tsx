import React from 'react';
import { View, StyleSheet } from 'react-native';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { useAuth } from '../../../../lib/auth/useAuth';
import {
  useTheme,
  MobileHeader,
  ScrollArea,
  Card,
  Text,
  Badge,
  Skeleton,
  ErrorState,
  PermissionDeniedView,
} from '../../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../../components/navigation';
import { useMarketingTaxonomy } from '../../../../lib/hooks/useMarketingData';

const ALLOWED_MARKETING_ROLES = ['super_admin', 'admin', 'manager', 'marketing'];

export default function MarketingEquipmentSettingsScreen() {
  const { theme } = useTheme();
  const { role } = useAuth();
  const chrome = useCollapsibleScrollChrome({ hasSubtitle: true });

  const normalizedRole = (role || '').toLowerCase();
  const canAccessMarketing = ALLOWED_MARKETING_ROLES.includes(normalizedRole);

  const { data: taxonomy, isLoading, error, refetch } = useMarketingTaxonomy(canAccessMarketing);

  if (role && !canAccessMarketing) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
        <MobileHeader
          title="Equipment Taxonomy"
          showBack={true}
          backRoute="/marketing/equipment"
        />
        <PermissionDeniedView
          featureName="Equipment Taxonomy Settings"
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
          title="Taxonomy Settings"
          subtitle="Categories, Brands & Specs"
          showBack={true}
          backRoute="/marketing/equipment"
        />
      </CollapsibleTopChrome>

      {isLoading && !taxonomy ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <Skeleton height={160} />
          <Skeleton height={160} />
        </View>
      ) : error ? (
        <View style={[styles.content, { paddingTop: chrome.topInset + spacingNumeric.md }]}>
          <ErrorState error={error} onRetry={() => { void refetch(); }} />
        </View>
      ) : (
        <ScrollArea
          chrome={chrome}
          contentContainerStyle={[
            styles.content,
            { paddingTop: chrome.topInset + spacingNumeric.md },
          ]}
        >
          <Card style={styles.sectionCard}>
            <View style={styles.rowBetween}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Machinery Categories
              </Text>
              <Badge variant="info" label={`${taxonomy?.categories.length ?? 0}`} size="sm" />
            </View>
            {(taxonomy?.categories || []).map((c) => (
              <View key={c.id} style={[styles.itemRow, { borderTopColor: theme.colors.hairline }]}>
                <Text variant="body" weight="medium" style={{ color: theme.colors.ink }}>
                  {c.name}
                </Text>
                <Text variant="mono" style={{ color: theme.colors.mute }}>
                  {c.slug}
                </Text>
              </View>
            ))}
          </Card>

          <Card style={styles.sectionCard}>
            <View style={styles.rowBetween}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Brand Partners
              </Text>
              <Badge variant="info" label={`${taxonomy?.brands.length ?? 0}`} size="sm" />
            </View>
            {(taxonomy?.brands || []).map((b) => (
              <View key={b.id} style={[styles.itemRow, { borderTopColor: theme.colors.hairline }]}>
                <Text variant="body" weight="medium" style={{ color: theme.colors.ink }}>
                  {b.name}
                </Text>
                <Text variant="mono" style={{ color: theme.colors.mute }}>
                  {b.slug}
                </Text>
              </View>
            ))}
          </Card>

          <Card style={styles.sectionCard}>
            <View style={styles.rowBetween}>
              <Text variant="label" weight="semibold" style={{ color: theme.colors.ink }}>
                Spec Definitions
              </Text>
              <Badge
                variant="info"
                label={`${taxonomy?.specDefinitions.length ?? 0}`}
                size="sm"
              />
            </View>
            {(taxonomy?.specDefinitions || []).slice(0, 25).map((s) => (
              <View key={s.id} style={[styles.itemRow, { borderTopColor: theme.colors.hairline }]}>
                <Text variant="body" weight="medium" style={{ color: theme.colors.ink }}>
                  {s.name}
                </Text>
                <Text variant="mono" style={{ color: theme.colors.mute }}>
                  {s.code} {s.unit ? `(${s.unit})` : ''} • {s.group_name}
                </Text>
              </View>
            ))}
          </Card>
        </ScrollArea>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacingNumeric.md,
    paddingBottom: 120,
    gap: spacingNumeric.md,
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
  },
  sectionCard: {
    padding: spacingNumeric.md,
    gap: spacingNumeric.xs,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  itemRow: {
    borderTopWidth: 1,
    paddingTop: spacingNumeric.xs,
    gap: 2,
  },
});

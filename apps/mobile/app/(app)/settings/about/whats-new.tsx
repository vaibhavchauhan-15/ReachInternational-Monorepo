/**
 * ReachInternational Mobile — What's New & Release Notes History Screen
 * Route: /settings/about/whats-new
 *
 * Dedicated screen enabling users to explore current release highlights
 * and browse the verified version changelog on demand.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { Card, useTheme, Text, EmptyState } from '../../../../components/ui';
import { SettingsScreenContainer } from '../../../../components/settings';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { ReleaseBadge, ReleaseHighlightRow } from '../../../../components/whats-new';
import { useWhatsNew } from '../../../../lib/whats-new';
import { History } from '../../../../components/ui/icon';

export default function WhatsNewScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { releaseHistory, getFilteredHighlights } = useWhatsNew();

  const handleBack = () => {
    router.replace('/settings/about' as Href);
  };

  const installedVersion =
    Constants.expoConfig?.version ??
    Constants.manifest2?.extra?.expoClient?.version ??
    '1.6.0';
  const latestRelease = releaseHistory[0];
  const pastReleases = releaseHistory.slice(1);

  return (
    <SettingsScreenContainer
      title="What's New"
      showBack={true}
      backRoute="/settings/about"
      onPressBack={handleBack}
      contentContainerStyle={styles.containerContent}
    >
      {releaseHistory.length === 0 ? (
        <EmptyState
          title="No Release Notes Available"
          description="Release notes for this environment will appear here after the next update."
        />
      ) : null}

      {/* Current Release Banner Card */}
      {latestRelease ? (
        <Card
          variant="elevated"
          style={[
            styles.heroCard,
            {
              backgroundColor: theme.colors.canvasElevated,
              borderColor: theme.colors.hairline,
            },
          ]}
        >
          <View style={styles.heroTop}>
            <View style={styles.heroHeaderRow}>
              <View style={styles.badgeRow}>
                <ReleaseBadge
                  version={latestRelease.version}
                  type={latestRelease.type}
                  isMajor={latestRelease.isMajor}
                />
                {latestRelease.version === installedVersion ? (
                  <View
                    style={[
                      styles.installedPill,
                      {
                        backgroundColor: theme.colors.hairlineSoft,
                        borderColor: theme.colors.hairline,
                      },
                    ]}
                  >
                    <Text variant="micro" weight="medium" style={{ color: theme.colors.mute }}>
                      Installed
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text variant="caption" style={{ color: theme.colors.mute }}>
                {latestRelease.versionCode
                  ? `Build ${latestRelease.versionCode} • ${latestRelease.releaseDate}`
                  : latestRelease.releaseDate}
              </Text>
            </View>

            <Text variant="heading" style={[styles.heroTitle, { color: theme.colors.ink }]}>
              {latestRelease.title}
            </Text>
            {latestRelease.subtitle ? (
              <Text variant="body" style={[styles.heroSubtitle, { color: theme.colors.body }]}>
                {latestRelease.subtitle}
              </Text>
            ) : null}
          </View>

          <View style={[styles.divider, { backgroundColor: theme.colors.hairline }]} />

          <View style={styles.highlightsContainer}>
            {getFilteredHighlights(latestRelease).map((highlight, index, arr) => (
              <ReleaseHighlightRow
                key={highlight.id}
                highlight={highlight}
                isLast={index === arr.length - 1}
              />
            ))}
          </View>
        </Card>
      ) : null}

      {/* Historical Releases Section */}
      {pastReleases.length > 0 ? (
        <View style={styles.historySection}>
          <View style={styles.sectionHeader}>
            <History size={16} color={theme.colors.mute} />
            <Text variant="subheading" style={[styles.sectionTitle, { color: theme.colors.mute }]}>
              Previous Releases
            </Text>
          </View>

          {pastReleases.map((release) => (
            <Card
              key={release.releaseId}
              variant="elevated"
              style={[
                styles.pastCard,
                {
                  backgroundColor: theme.colors.canvasElevated,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <View style={styles.pastHeader}>
                <ReleaseBadge
                  version={release.version}
                  type={release.type}
                  isMajor={release.isMajor}
                />
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {release.versionCode
                    ? `Build ${release.versionCode} • ${release.releaseDate}`
                    : release.releaseDate}
                </Text>
              </View>

              <Text variant="subheading" style={[styles.pastTitle, { color: theme.colors.ink }]}>
                {release.title}
              </Text>
              {release.subtitle ? (
                <Text variant="caption" style={[styles.pastSubtitle, { color: theme.colors.mute }]}>
                  {release.subtitle}
                </Text>
              ) : null}

              <View style={[styles.divider, { backgroundColor: theme.colors.hairline }]} />

              <View style={styles.highlightsContainer}>
                {getFilteredHighlights(release).map((highlight, idx, arr) => (
                  <ReleaseHighlightRow
                    key={highlight.id}
                    highlight={highlight}
                    isLast={idx === arr.length - 1}
                  />
                ))}
              </View>
            </Card>
          ))}
        </View>
      ) : null}
    </SettingsScreenContainer>
  );
}

const styles = StyleSheet.create({
  containerContent: {
    paddingBottom: spacingNumeric['2xl'],
  },
  heroCard: {
    borderRadius: radiusNumeric.lg,
    padding: spacingNumeric.lg,
    borderWidth: 1,
    marginBottom: spacingNumeric.lg,
  },
  heroTop: {
    marginBottom: spacingNumeric.sm,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacingNumeric.xs,
    marginBottom: spacingNumeric.xs,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
  },
  installedPill: {
    paddingHorizontal: spacingNumeric.xs,
    paddingVertical: 2,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
  },
  heroTitle: {
    marginTop: spacingNumeric.xs,
    marginBottom: 4,
  },
  heroSubtitle: {
    marginTop: 2,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: spacingNumeric.sm,
  },
  highlightsContainer: {
    paddingTop: 2,
  },
  historySection: {
    marginTop: spacingNumeric.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    marginBottom: spacingNumeric.sm,
    paddingHorizontal: 4,
  },
  sectionTitle: {
    textTransform: 'uppercase',
  },
  pastCard: {
    borderRadius: radiusNumeric.lg,
    padding: spacingNumeric.lg,
    borderWidth: 1,
    marginBottom: spacingNumeric.md,
  },
  pastHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacingNumeric.xs,
    marginBottom: spacingNumeric.xs,
  },
  pastTitle: {
    marginTop: 2,
  },
  pastSubtitle: {
    marginTop: 4,
  },
});

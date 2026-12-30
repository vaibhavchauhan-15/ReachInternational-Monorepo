/**
 * ReachInternational Mobile — Shared Readable Audit Event Body
 *
 * Used inside both the centered AuditDetailDialog (on /audit list tap)
 * and the /audit/[id] deep-link route.
 * Zero raw UUIDs, zero ISO timestamps, zero JSON blobs.
 * Strictly <Text variant="..."> with zero raw typography in StyleSheet.create.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { buildAuditDetailViewModel } from '@reachinternational/utils';
import { useTheme, Text, Badge } from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import {
  User,
  Clock,
  Globe,
  Layers,
  ExternalLink,
  ArrowRight,
} from '../ui/icon';
import type { AuditLogItem } from '../../lib/hooks/useAuditData';

export interface AuditDetailContentProps {
  log: AuditLogItem;
  onNavigate?: () => void;
}

export function AuditDetailContent({ log, onNavigate }: AuditDetailContentProps) {
  const { theme } = useTheme();
  const router = useRouter();
  const vm = buildAuditDetailViewModel(log);

  const handleOpenTarget = () => {
    if (!vm.target?.linkType) return;
    onNavigate?.();
    if (vm.target.linkType === 'machine' && vm.target.linkId) {
      router.push(`/machines/${vm.target.linkId}` as any);
    } else if (vm.target.linkType === 'client' && vm.target.linkId) {
      router.push(`/clients/${vm.target.linkId}` as any);
    } else if (vm.target.linkType === 'user') {
      router.push('/users' as any);
    }
  };

  const getToneColor = (tone?: 'default' | 'positive' | 'warning' | 'danger') => {
    if (tone === 'positive') return theme.colors.success;
    if (tone === 'warning') return theme.colors.warning;
    if (tone === 'danger') return theme.colors.error;
    return theme.colors.ink;
  };

  return (
    <View style={styles.root}>
      {/* Readable Summary Callout */}
      <View
        style={[
          styles.summaryBox,
          {
            backgroundColor: theme.colors.hairlineSoft,
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        <Text variant="label" style={{ color: theme.colors.mute }}>
          SUMMARY
        </Text>
        <Text
          variant="body"
          weight="medium"
          style={{ color: theme.colors.ink, marginTop: 4 }}
        >
          {vm.summary}
        </Text>
      </View>

      {/* Actor & Date/Time Cards */}
      <View style={styles.twoColRow}>
        <View
          style={[
            styles.infoCard,
            {
              backgroundColor: theme.colors.canvas,
              borderColor: theme.colors.hairline,
            },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <User size={13} color={theme.colors.mute} />
            <Text variant="label" style={{ color: theme.colors.mute }}>
              PERFORMED BY
            </Text>
          </View>
          <Text variant="subheading" weight="semibold" style={{ color: theme.colors.ink }}>
            {vm.actorName}
          </Text>
          <Text variant="caption" style={{ color: theme.colors.body }}>
            {vm.actorRoleLabel}
          </Text>
        </View>

        <View
          style={[
            styles.infoCard,
            {
              backgroundColor: theme.colors.canvas,
              borderColor: theme.colors.hairline,
            },
          ]}
        >
          <View style={styles.sectionHeaderRow}>
            <Clock size={13} color={theme.colors.mute} />
            <Text variant="label" style={{ color: theme.colors.mute }}>
              DATE &amp; TIME
            </Text>
          </View>
          <Text variant="body" weight="semibold" style={{ color: theme.colors.ink }}>
            {vm.formattedDateTime}
          </Text>
          {vm.ipAddress ? (
            <View style={styles.ipRow}>
              <Globe size={12} color={theme.colors.mute} />
              <Text variant="mono" style={{ color: theme.colors.mute }}>
                {vm.ipAddress}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Target Machine / Entity Card */}
      {vm.target ? (
        <View
          style={[
            styles.infoCard,
            {
              backgroundColor: theme.colors.canvas,
              borderColor: theme.colors.hairline,
            },
          ]}
        >
          <View style={styles.targetHeaderRow}>
            <View style={styles.sectionHeaderRow}>
              <Layers size={13} color={theme.colors.mute} />
              <Text variant="label" style={{ color: theme.colors.mute }}>
                {vm.target.label.toUpperCase()}
              </Text>
            </View>

            {vm.target.linkType ? (
              <Pressable
                onPress={handleOpenTarget}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.targetLinkBtn}
              >
                <Text variant="caption" weight="semibold" style={{ color: theme.colors.link }}>
                  {vm.target.linkType === 'machine'
                    ? 'View Machine'
                    : vm.target.linkType === 'client'
                    ? 'View Client'
                    : 'View Users'}
                </Text>
                <ExternalLink size={12} color={theme.colors.link} />
              </Pressable>
            ) : null}
          </View>

          {vm.target.machine ? (
            <View style={styles.machineGrid}>
              <View style={styles.machineField}>
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  MODEL
                </Text>
                <Text variant="body" weight="semibold" style={{ color: theme.colors.ink }}>
                  {vm.target.machine.model || '—'}
                </Text>
              </View>
              <View style={styles.machineField}>
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  SERIAL NO.
                </Text>
                <Text variant="mono" weight="semibold" style={{ color: theme.colors.ink }}>
                  {vm.target.machine.serialNumber || '—'}
                </Text>
              </View>
              <View style={styles.machineField}>
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  MACHINE ID
                </Text>
                <Text variant="mono" weight="semibold" style={{ color: theme.colors.ink }}>
                  {vm.target.machine.machineId || '—'}
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.targetSimpleRow}>
              <Text variant="subheading" weight="semibold" style={{ color: theme.colors.ink }}>
                {vm.target.primary}
              </Text>
              {vm.target.secondary ? (
                <Text variant="caption" style={{ color: theme.colors.body }}>
                  {vm.target.secondary}
                </Text>
              ) : null}
              {vm.target.tertiary ? (
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {vm.target.tertiary}
                </Text>
              ) : null}
            </View>
          )}
        </View>
      ) : null}

      {/* Changes Made (Before vs After) */}
      {vm.changes.length > 0 ? (
        <View style={styles.sectionBlock}>
          <Text variant="label" style={{ color: theme.colors.mute }}>
            CHANGES MADE
          </Text>
          <View
            style={[
              styles.changesCard,
              {
                backgroundColor: theme.colors.canvas,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            {vm.changes.map((change, idx) => (
              <View
                key={change.field}
                style={[
                  styles.changeRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: theme.colors.hairline },
                ]}
              >
                <Text variant="caption" weight="medium" style={{ color: theme.colors.body }}>
                  {change.label}
                </Text>
                <View style={styles.diffPillsRow}>
                  <Badge variant="error" label={change.before} size="sm" shape="rounded" />
                  <ArrowRight size={13} color={theme.colors.mute} />
                  <Badge variant="success" label={change.after} size="sm" shape="rounded" />
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Clean Key-Value Event Details */}
      {vm.details.length > 0 ? (
        <View style={styles.sectionBlock}>
          <Text variant="label" style={{ color: theme.colors.mute }}>
            EVENT DETAILS
          </Text>
          <View style={styles.detailsGrid}>
            {vm.details.map((item) => (
              <View
                key={item.key}
                style={[
                  styles.detailTile,
                  {
                    backgroundColor: theme.colors.canvas,
                    borderColor: theme.colors.hairline,
                  },
                ]}
              >
                <Text variant="caption" style={{ color: theme.colors.mute }}>
                  {item.label}
                </Text>
                <Text
                  variant="body"
                  weight="semibold"
                  style={{ color: getToneColor(item.tone) }}
                >
                  {item.value}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: spacingNumeric.md,
  },
  summaryBox: {
    padding: spacingNumeric.md,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
  },
  twoColRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacingNumeric.sm,
  },
  infoCard: {
    flexGrow: 1,
    flexBasis: 190,
    padding: spacingNumeric.md,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    gap: 4,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  ipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  targetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
    marginBottom: 4,
  },
  targetLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
  },
  machineGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacingNumeric.md,
  },
  machineField: {
    minWidth: 110,
    gap: 2,
  },
  targetSimpleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: spacingNumeric.sm,
  },
  sectionBlock: {
    gap: spacingNumeric.xs,
  },
  changesCard: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  changeRow: {
    padding: spacingNumeric.sm + 4,
    gap: 6,
  },
  diffPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  detailsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacingNumeric.sm,
  },
  detailTile: {
    flexGrow: 1,
    flexBasis: 135,
    padding: spacingNumeric.sm + 4,
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    gap: 2,
  },
});

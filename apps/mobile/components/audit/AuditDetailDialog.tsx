/**
 * ReachInternational Mobile — Centered Responsive Audit Detail Dialog
 *
 * Mirrors Web AuditDetailDrawer (centered Modal) on all native devices
 * (phones, foldables, and tablets).
 * Strictly <Text variant="..."> with zero raw typography in StyleSheet.create.
 */

import React from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import { getAuditActionLabel } from '@reachinternational/utils';
import { deriveAuditCategory, AUDIT_CATEGORY_LABELS } from '@reachinternational/types';
import {
  AppModal,
  useTheme,
  Text,
  Badge,
  Button,
} from '../ui';
import { Pressable } from '../ui/touch/Pressable';
import { X } from '../ui/icon';
import { AuditDetailContent } from './AuditDetailContent';
import type { AuditLogItem } from '../../lib/hooks/useAuditData';

export interface AuditDetailDialogProps {
  log: AuditLogItem | null;
  visible: boolean;
  onClose: () => void;
}

function getSeverityBadgeVariant(severity?: string | null): 'info' | 'warning' | 'error' | 'neutral' {
  const norm = (severity || '').toLowerCase();
  if (norm === 'critical') return 'error';
  if (norm === 'warning') return 'warning';
  if (norm === 'info') return 'info';
  return 'neutral';
}

export function AuditDetailDialog({ log, visible, onClose }: AuditDetailDialogProps) {
  const { theme } = useTheme();
  const { width, height } = useWindowDimensions();

  const isTablet = width >= 768;
  const dialogWidth = Math.min(isTablet ? 640 : width - 24, 680);
  const dialogMaxHeight = Math.min(height * 0.86, 780);

  if (!log) return null;

  const title = getAuditActionLabel(log.action, log.entity_type);
  const severityVariant = getSeverityBadgeVariant(log.severity);
  const resolvedCategory = log.category || deriveAuditCategory(log.action);
  const categoryLabel =
    AUDIT_CATEGORY_LABELS[resolvedCategory as keyof typeof AUDIT_CATEGORY_LABELS] ||
    resolvedCategory;

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      variant="center"
      panelStyle={[
        styles.panel,
        {
          width: dialogWidth,
          maxHeight: dialogMaxHeight,
          backgroundColor: theme.colors.canvasElevated,
          borderColor: theme.colors.hairline,
        },
      ]}
    >
      {/* Dialog Header */}
      <View style={[styles.header, { borderBottomColor: theme.colors.hairline }]}>
        <View style={styles.headerTitleWrap}>
          <Text variant="heading" weight="bold" style={{ color: theme.colors.ink }}>
            {title}
          </Text>
          <View style={styles.headerBadges}>
            <Badge
              variant={severityVariant}
              label={(log.severity || 'info').toUpperCase()}
              dot
              size="sm"
            />
            <Badge variant="neutral" label={categoryLabel} size="sm" shape="rounded" />
          </View>
        </View>

        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close audit event dialog"
          style={[
            styles.closeBtn,
            { backgroundColor: theme.colors.hairlineSoft },
          ]}
        >
          <X size={18} color={theme.colors.ink} />
        </Pressable>
      </View>

      {/* Scrollable Readable Body */}
      <ScrollView
        style={styles.bodyScroll}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={true}
      >
        <AuditDetailContent log={log} onNavigate={onClose} />
      </ScrollView>

      {/* Dialog Footer */}
      <View
        style={[
          styles.footer,
          {
            borderTopColor: theme.colors.hairline,
            backgroundColor: theme.colors.canvas,
          },
        ]}
      >
        <Button
          variant="secondary"
          onPress={onClose}
          style={styles.closeFooterBtn}
        >
          Close
        </Button>
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    overflow: 'hidden',
    padding: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.md,
    borderBottomWidth: 1,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 6,
  },
  headerBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyScroll: {
    flexShrink: 1,
  },
  bodyContent: {
    padding: spacingNumeric.md,
  },
  footer: {
    paddingHorizontal: spacingNumeric.md,
    paddingVertical: spacingNumeric.sm + 2,
    borderTopWidth: 1,
    alignItems: 'stretch',
  },
  closeFooterBtn: {
    minHeight: 44,
  },
});

/**
 * Reach International Mobile — Universal Reusable Action Drawer
 * Single canonical mobile action bottom sheet shared across Operations, Machines,
 * and future pages (Users, Clients, Attendance, Approvals, etc.).
 *
 * Built directly on top of the lightweight UI-thread Reanimated `Sheet` primitive
 * and driven exclusively by the shared `@reachinternational/utils` `ActionDrawerConfig`.
 *
 * Strict Invariants:
 * - Zero duplicated drawer shells or button styles across pages
 * - Zero raw typography properties in StyleSheet (strictly `<Text variant="..." weight="...">`)
 * - 44px+ / 48dp touch targets with tactile haptics via canonical `Pressable`
 * - Memoized item buttons + single Sheet instance per screen/tab
 */

import React, { useCallback, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTheme } from './ThemeProvider';
import { Text } from './Text';
import { Badge } from './Badge';
import { Sheet } from './overlay/Sheet';
import { Dialog } from './overlay/Dialog';
import { Pressable } from './touch/Pressable';
import {
  isMorphOriginHandle,
  measureViewInWindow,
  type MorphAnimatedViewRef,
  type MorphOriginHandle,
  type MorphOriginSource,
} from './MorphSurface';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Edit,
  Edit2,
  ExternalLink,
  History,
  MoreVertical,
  Phone,
  Shield,
  Timer,
  Trash2,
  UserPlus,
  Users,
  WhatsAppIcon,
  Wrench,
  X,
} from './icon';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';
import type {
  ActionDrawerConfig,
  ActionDrawerIconName,
  ActionDrawerItem,
  ActionDrawerSection,
  ActionDrawerTone,
  MorphOriginRect,
} from '@reachinternational/utils';

interface TonePalette {
  bg: string;
  fg: string;
}

function getSoftPalette(tone: ActionDrawerTone, isDark: boolean): TonePalette {
  switch (tone) {
    case 'info':
      return { bg: isDark ? 'rgba(14, 165, 233, 0.2)' : '#e0f2fe', fg: isDark ? '#7dd3fc' : '#0369a1' };
    case 'success':
      return { bg: isDark ? 'rgba(16, 185, 129, 0.2)' : '#d1fae5', fg: isDark ? '#6ee7b7' : '#047857' };
    case 'warning':
      return { bg: isDark ? 'rgba(245, 158, 11, 0.2)' : '#fef3c7', fg: isDark ? '#fcd34d' : '#92400e' };
    case 'error':
      return { bg: isDark ? 'rgba(244, 63, 94, 0.2)' : '#ffe4e6', fg: isDark ? '#fda4af' : '#be123c' };
    case 'spare':
      return { bg: isDark ? 'rgba(6, 182, 212, 0.2)' : '#cffafe', fg: isDark ? '#67e8f9' : '#0e7490' };
    case 'purple':
      return { bg: isDark ? 'rgba(147, 51, 234, 0.2)' : '#f3e8ff', fg: isDark ? '#d8b4fe' : '#7e22ce' };
    case 'teal':
      return { bg: isDark ? 'rgba(20, 184, 166, 0.2)' : '#ccfbf1', fg: isDark ? '#5eead4' : '#0f766e' };
    case 'neutral':
    default:
      return { bg: isDark ? 'rgba(115, 115, 115, 0.22)' : '#f4f4f5', fg: isDark ? '#e5e5e5' : '#404040' };
  }
}

function getSolidPalette(tone: ActionDrawerTone, isDark: boolean): TonePalette {
  switch (tone) {
    case 'info':
      return { bg: '#0284c7', fg: '#ffffff' };
    case 'success':
      return { bg: '#059669', fg: '#ffffff' };
    case 'warning':
      return { bg: '#d97706', fg: '#ffffff' };
    case 'error':
      return { bg: '#e11d48', fg: '#ffffff' };
    case 'spare':
      return { bg: '#0891b2', fg: '#ffffff' };
    case 'purple':
      return { bg: '#9333ea', fg: '#ffffff' };
    case 'teal':
      return { bg: '#0d9488', fg: '#ffffff' };
    case 'neutral':
    default:
      return { bg: isDark ? '#e5e5e5' : '#404040', fg: isDark ? '#171717' : '#ffffff' };
  }
}

function getMetaTextColor(tone: ActionDrawerTone | undefined, isDark: boolean, ink: string): string {
  switch (tone) {
    case 'error':
      return isDark ? '#fb7185' : '#be123c';
    case 'warning':
      return isDark ? '#fcd34d' : '#92400e';
    case 'spare':
      return isDark ? '#22d3ee' : '#0e7490';
    case 'info':
      return isDark ? '#38bdf8' : '#0369a1';
    case 'success':
      return isDark ? '#34d399' : '#047857';
    case 'purple':
      return isDark ? '#d8b4fe' : '#7e22ce';
    case 'teal':
      return isDark ? '#5eead4' : '#0f766e';
    case 'neutral':
    default:
      return ink;
  }
}

function renderDrawerIcon(name: ActionDrawerIconName | undefined, color: string, size = 15) {
  switch (name) {
    case 'alert-circle':
      return <AlertCircle size={size} color={color} />;
    case 'building2':
      return <Building2 size={size} color={color} />;
    case 'check-circle2':
      return <CheckCircle2 size={size} color={color} />;
    case 'edit2':
      return <Edit2 size={size} color={color} />;
    case 'external-link':
      return <ExternalLink size={size} color={color} />;
    case 'history':
      return <History size={size} color={color} />;
    case 'phone':
      return <Phone size={size} color={color} />;
    case 'shield':
      return <Shield size={size} color={color} />;
    case 'square-pen':
      return <Edit size={size} color={color} />;
    case 'timer':
      return <Timer size={size} color={color} />;
    case 'trash2':
      return <Trash2 size={size} color={color} />;
    case 'user-plus':
      return <UserPlus size={size} color={color} />;
    case 'users':
      return <Users size={size} color={color} />;
    case 'whatsapp':
      return <WhatsAppIcon size={size} color={color} />;
    case 'wrench':
      return <Wrench size={size} color={color} />;
    default:
      return <AlertCircle size={size} color={color} />;
  }
}

export interface ActionDrawerTriggerMorph {
  animatedRef: MorphAnimatedViewRef;
  sourceAnimatedStyle: React.ComponentProps<typeof Animated.View>['style'];
  onPressIn?: () => void;
}

export interface ActionDrawerTriggerProps {
  accessibilityLabel: string;
  onPress: () => void;
  morph?: ActionDrawerTriggerMorph;
}

/**
 * Canonical top-right 3-dot trigger (`32x32` hairline button expanded to `48x48dp` via `hitSlopToMin48`).
 */
export const ActionDrawerTrigger = React.memo(function ActionDrawerTrigger({
  accessibilityLabel,
  onPress,
  morph,
}: ActionDrawerTriggerProps) {
  const { theme } = useTheme();
  const button = (
    <Pressable
      variant="iconButton"
      haptic="tap"
      hitSlopToMin48
      onPressIn={morph?.onPressIn}
      onPress={(e) => {
        e?.stopPropagation?.();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.triggerBtn,
        {
          backgroundColor: theme.colors.canvas,
          borderColor: theme.colors.hairline,
        },
      ]}
    >
      <MoreVertical size={16} color={theme.colors.mute} />
    </Pressable>
  );

  if (morph) {
    return (
      <Animated.View
        ref={morph.animatedRef}
        collapsable={false}
        style={morph.sourceAnimatedStyle}
      >
        {button}
      </Animated.View>
    );
  }

  return button;
});

const ActionDrawerTile = React.memo(function ActionDrawerTile({
  item,
  isStack,
  isDark,
  onSelect,
  tileRef,
}: {
  item: ActionDrawerItem;
  isStack: boolean;
  isDark: boolean;
  onSelect: (id: string, label?: string) => void;
  tileRef?: (node: React.ComponentRef<typeof View> | null) => void;
}) {
  const { theme } = useTheme();
  const colors = theme.colors;
  const tone = item.tone ?? 'neutral';
  const isDanger = tone === 'error';
  const palette = isDanger
    ? {
        bg: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.55)',
        fg: isDark ? '#ffe4e6' : '#881337',
      }
    : item.iconVariant === 'solid'
      ? getSolidPalette(tone, isDark)
      : getSoftPalette(tone, isDark);

  return (
    <View
      ref={tileRef}
      collapsable={false}
      style={isStack ? undefined : styles.gridTileFlex}
    >
      <Pressable
        variant="cardSelect"
        haptic={item.haptic ?? 'select'}
        hitSlopToMin48
        disabled={item.disabled}
        onPress={() => onSelect(item.id, item.label)}
      accessibilityRole="button"
      accessibilityLabel={item.label}
      accessibilityHint={item.disabled ? item.disabledReason : undefined}
      style={[
        isStack ? styles.stackCard : styles.gridCard,
        {
          backgroundColor: isDanger
            ? isDark
              ? '#55222b'
              : '#fecdd3'
            : colors.canvasElevated,
          borderColor: isDanger
            ? isDark
              ? '#883b4a'
              : '#fda4af'
            : colors.hairline,
          opacity: item.disabled ? 0.45 : 1,
        },
      ]}
    >
      <View style={[styles.iconCircle, { backgroundColor: palette.bg }]}>
        {renderDrawerIcon(item.icon, palette.fg, 15)}
      </View>
      <Text
        variant="label"
        weight="semibold"
        style={[
          styles.tileLabel,
          { color: isDanger ? (isDark ? '#ffe4e6' : '#881337') : colors.ink },
        ]}
        numberOfLines={2}
      >
        {item.label}
      </Text>
      </Pressable>
    </View>
  );
});

export interface ActionDrawerProps {
  visible: boolean;
  config: ActionDrawerConfig | null;
  onClose: () => void;
  onAction: (actionId: string, origin?: MorphOriginSource | null) => void;
  /**
   * Presentation mode:
   * - `'sheet'` (default): Bottom sheet via `Sheet` (existing callers without dialog variant).
   * - `'dialog'`: Centered Container Transform `Dialog` via `triggerOrigin` (zero bottom-sheet drawer).
   */
  variant?: 'sheet' | 'dialog';
  /** Origin trigger handle (e.g. 3-dot card menu) used as open & exit-morph target. */
  triggerOrigin?: MorphOriginSource | null;
  /** Action IDs that hand off cleanly into a secondary dialog (80ms fade exit instead of reverse morph). */
  suppressExitMorphOnActionIds?: string[];
  testID?: string;
}

/**
 * Universal Native Action Drawer / Container-Transform Dialog (`Sheet` or centered `Dialog`).
 * Retains the last non-null `config` during the closing transition so the overlay
 * never flashes empty while dismissing.
 */
export const ActionDrawer = React.memo(function ActionDrawer({
  visible,
  config,
  onClose,
  onAction,
  variant = 'sheet',
  triggerOrigin,
  suppressExitMorphOnActionIds,
  testID,
}: ActionDrawerProps) {
  const { theme, isDark } = useTheme();
  const colors = theme.colors;
  const { width: winWidth } = useWindowDimensions();
  const isDialogMode = variant === 'dialog';
  const lastConfigRef = useRef<ActionDrawerConfig | null>(null);
  if (config) {
    lastConfigRef.current = config;
  }
  const activeConfig = config ?? lastConfigRef.current;
  const primaryBtnRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const tileRefs = useRef<Record<string, React.ComponentRef<typeof View> | null>>({});
  const handoffExitRef = useRef(false);
  const suppressExitIdsRef = useRef(suppressExitMorphOnActionIds);
  suppressExitIdsRef.current = suppressExitMorphOnActionIds;

  useEffect(() => {
    if (visible) {
      handoffExitRef.current = false;
    }
  }, [visible]);

  const handleClose = useCallback(() => {
    handoffExitRef.current = false;
    onClose();
  }, [onClose]);

  const handleSelectAction = useCallback(
    (actionId: string, label?: string) => {
      const isHandoff = Boolean(suppressExitIdsRef.current?.includes(actionId));
      handoffExitRef.current = isHandoff;
      const targetNode =
        tileRefs.current[actionId] ??
        (actionId === activeConfig?.primaryAction?.id ? primaryBtnRef.current : null);
      const fallbackHandle = isMorphOriginHandle(triggerOrigin) ? triggerOrigin : null;

      let dispatched = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const finishDispatch = (rect: MorphOriginRect | null) => {
        if (dispatched) return;
        dispatched = true;
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        onClose();
        if (rect) {
          const resolvedOrigin: MorphOriginHandle = {
            rect: label ? { ...rect, ghostLabel: label } : rect,
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2,
            fallbackAnimatedRef: fallbackHandle?.animatedRef ?? fallbackHandle?.fallbackAnimatedRef,
            fallbackSourceOpacitySV:
              fallbackHandle?.sourceOpacitySV ?? fallbackHandle?.fallbackSourceOpacitySV,
          };
          onAction(actionId, resolvedOrigin);
          return;
        }
        onAction(actionId, triggerOrigin ?? null);
      };

      if (!targetNode) {
        finishDispatch(null);
        return;
      }

      fallbackTimer = setTimeout(() => finishDispatch(null), 16);
      measureViewInWindow(targetNode as any, finishDispatch, radiusNumeric.md);
    },
    [
      activeConfig?.primaryAction?.id,
      onAction,
      onClose,
      triggerOrigin,
    ]
  );

  const renderSection = (section: ActionDrawerSection) => {
    if (section.items.length === 0) return null;
    const isStack = section.layout === 'stack';

    const content = isStack ? (
      <View style={styles.stackContainer}>
        {section.items.map((item) => (
          <ActionDrawerTile
            key={item.id}
            item={item}
            isStack
            isDark={isDark}
            onSelect={handleSelectAction}
            tileRef={(node) => {
              tileRefs.current[item.id] = node;
            }}
          />
        ))}
      </View>
    ) : (
      (() => {
        const rows: ActionDrawerItem[][] = [];
        for (let i = 0; i < section.items.length; i += 2) {
          rows.push(section.items.slice(i, i + 2));
        }
        return rows.map((pair, rowIdx) => (
          <View key={`${section.id}-row-${rowIdx}`} style={styles.gridRow}>
            {pair.map((item) => (
              <ActionDrawerTile
                key={item.id}
                item={item}
                isStack={false}
                isDark={isDark}
                onSelect={handleSelectAction}
                tileRef={(node) => {
                  tileRefs.current[item.id] = node;
                }}
              />
            ))}
          </View>
        ));
      })()
    );

    return (
      <View key={section.id} style={styles.section}>
        {section.title ? (
          <Text
            variant="micro"
            weight="medium"
            style={[styles.sectionEyebrow, { color: colors.mute }]}
          >
            {section.title.toUpperCase()}
          </Text>
        ) : null}
        {content}
      </View>
    );
  };

  const hasSubtitle = Boolean(activeConfig?.subtitleParts && activeConfig.subtitleParts.length > 0);
  const headerBadges =
    activeConfig?.badges && activeConfig.badges.length > 0
      ? activeConfig.badges
      : activeConfig?.badge
        ? [activeConfig.badge]
        : [];
  const hasEyebrowRow = Boolean(
    activeConfig?.eyebrow || (activeConfig?.titleInlineSubtitle && !activeConfig?.avatar)
  );
  const avatarPalette = activeConfig?.avatar
    ? getSoftPalette(activeConfig.avatar.tone, isDark)
    : getSoftPalette('neutral', isDark);

  const bannerPalette = activeConfig?.banner
    ? activeConfig.banner.tone === 'error'
      ? {
          bg: isDark ? 'rgba(244, 63, 94, 0.14)' : '#fff1f2',
          border: isDark ? 'rgba(251, 113, 133, 0.28)' : '#fecdd3',
          fg: isDark ? '#fda4af' : '#be123c',
        }
      : activeConfig.banner.tone === 'warning'
        ? {
            bg: isDark ? 'rgba(245, 158, 11, 0.14)' : '#fffbeb',
            border: isDark ? 'rgba(251, 191, 36, 0.28)' : '#fde68a',
            fg: isDark ? '#fcd34d' : '#92400e',
          }
        : {
            bg: isDark ? 'rgba(6, 182, 212, 0.14)' : '#ecfeff',
            border: isDark ? 'rgba(34, 211, 238, 0.28)' : '#a5f3fc',
            fg: isDark ? '#67e8f9' : '#155e75',
          }
    : null;

  const primaryBtnBg = isDark ? 'rgba(59, 130, 246, 0.15)' : '#eff6ff';
  const primaryBtnBorder = isDark ? 'rgba(96, 165, 250, 0.25)' : '#bfdbfe';
  const primaryBtnFg = isDark ? '#93c5fd' : '#1d4ed8';

  const cancelBtnBg = isDark ? 'rgba(244, 63, 94, 0.15)' : '#fff1f2';
  const cancelBtnBorder = isDark ? 'rgba(251, 113, 133, 0.25)' : '#fecdd3';
  const cancelBtnFg = isDark ? '#fda4af' : '#be123c';

  const bodyContent = activeConfig ? (
    <ScrollView
      style={isDialogMode ? styles.dialogScroll : undefined}
      showsVerticalScrollIndicator={false}
      bounces={false}
      contentContainerStyle={
        isDialogMode ? styles.dialogScrollContent : styles.scrollContent
      }
    >
          <View style={styles.container}>
            {/* Header: Row 1 inline Model/Serial + Close and Row 2 ID (left) + Badges (right) (Machines),
                or Avatar+Title/Subtitle + Badge+Close row (Operations & general pages). */}
            {hasEyebrowRow ? (
              <View style={[styles.eyebrowHeader, { borderBottomColor: colors.hairline }]}>
                <View style={styles.eyebrowTopRow}>
                  <View style={styles.inlineTitleRow}>
                    <Text
                      variant="heading"
                      weight="bold"
                      style={[styles.inlineTitleText, { color: colors.ink }]}
                      numberOfLines={1}
                    >
                      {activeConfig.title}
                    </Text>
                    {hasSubtitle ? (
                      <Text
                        variant="micro"
                        style={[styles.inlineSubtitleText, { color: colors.mute }]}
                        numberOfLines={1}
                      >
                        {`·  ${activeConfig.subtitleParts!.join(' · ')}`}
                      </Text>
                    ) : null}
                  </View>

                  <Pressable
                    variant="iconButton"
                    haptic="tap"
                    hitSlopToMin48
                    onPress={handleClose}
                    accessibilityRole="button"
                    accessibilityLabel="Close actions"
                    style={[
                      styles.closeBtn,
                      {
                        backgroundColor: colors.hairlineSoft,
                        borderColor: colors.hairline,
                      },
                    ]}
                  >
                    <X size={15} color={colors.body} />
                  </Pressable>
                </View>

                {activeConfig.eyebrow || headerBadges.length > 0 ? (
                  <View style={styles.eyebrowMetaRow}>
                    {activeConfig.eyebrow ? (
                      <View
                        style={[
                          styles.eyebrowChip,
                          {
                            backgroundColor: colors.hairlineSoft,
                            borderColor: colors.hairline,
                          },
                        ]}
                      >
                        <Text variant="micro" weight="semibold" style={{ color: colors.ink }}>
                          {activeConfig.eyebrow}
                        </Text>
                      </View>
                    ) : null}
                    {headerBadges.length > 0 ? (
                      <View style={styles.eyebrowBadgesWrap}>
                        {headerBadges.map((b) => (
                          <Badge
                            key={b.label}
                            status={b.status}
                            variant={
                              !b.status
                                ? b.tone === 'spare' || b.tone === 'purple' || b.tone === 'teal'
                                  ? 'info'
                                  : b.tone
                                : undefined
                            }
                            dot={b.dot}
                            size="sm"
                            label={b.label}
                          />
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View
                style={[
                  styles.header,
                  {
                    borderBottomColor: colors.hairline,
                    alignItems: hasSubtitle ? 'flex-start' : 'center',
                  },
                ]}
              >
                <View
                  style={[
                    styles.headerLeft,
                    { alignItems: hasSubtitle ? 'flex-start' : 'center' },
                  ]}
                >
                  {activeConfig.avatar ? (
                    <View style={[styles.avatar, { backgroundColor: avatarPalette.bg }]}>
                      {activeConfig.avatar.kind === 'initials' ? (
                        <Text variant="label" weight="semibold" style={{ color: avatarPalette.fg }}>
                          {activeConfig.avatar.initials || '?'}
                        </Text>
                      ) : (
                        renderDrawerIcon(activeConfig.avatar.icon, avatarPalette.fg, 18)
                      )}
                    </View>
                  ) : null}

                  <View style={[styles.headerTextCol, hasSubtitle ? styles.headerTextTopOffset : null]}>
                    <Text
                      variant="heading"
                      weight="bold"
                      style={{ color: colors.ink }}
                      numberOfLines={2}
                    >
                      {activeConfig.title}
                    </Text>
                    {hasSubtitle ? (
                      <View style={styles.subtitleWrap}>
                        {activeConfig.subtitleParts!.map((part, idx) => (
                          <Text
                            key={`${part}-${idx}`}
                            variant="micro"
                            style={{ color: colors.mute }}
                            numberOfLines={1}
                          >
                            {part}
                          </Text>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </View>

                <View style={[styles.headerRight, hasSubtitle ? styles.headerRightTopOffset : null]}>
                  {headerBadges.map((b) => (
                    <Badge
                      key={b.label}
                      status={b.status}
                      variant={
                        !b.status
                          ? b.tone === 'spare' || b.tone === 'purple' || b.tone === 'teal'
                            ? 'info'
                            : b.tone
                          : undefined
                      }
                      dot={b.dot}
                      size="sm"
                      label={b.label}
                    />
                  ))}
                  <Pressable
                    variant="iconButton"
                    haptic="tap"
                    hitSlopToMin48
                    onPress={handleClose}
                    accessibilityRole="button"
                    accessibilityLabel="Close actions"
                    style={[
                      styles.closeBtn,
                      {
                        backgroundColor: colors.hairlineSoft,
                        borderColor: colors.hairline,
                      },
                    ]}
                  >
                    <X size={15} color={colors.body} />
                  </Pressable>
                </View>
              </View>
            )}

            {/* Optional Contextual Status Banner */}
            {activeConfig.banner && bannerPalette ? (
              <View
                accessibilityRole="alert"
                style={[
                  styles.banner,
                  {
                    backgroundColor: bannerPalette.bg,
                    borderColor: bannerPalette.border,
                  },
                ]}
              >
                {renderDrawerIcon(
                  activeConfig.banner.icon ?? 'alert-circle',
                  bannerPalette.fg,
                  14
                )}
                <Text
                  variant="caption"
                  weight="medium"
                  style={[styles.bannerText, { color: bannerPalette.fg }]}
                  numberOfLines={2}
                >
                  {activeConfig.banner.text}
                </Text>
              </View>
            ) : null}

            {/* Recessed Metadata Summary Card */}
            {activeConfig.metadata &&
            (activeConfig.metadata.topRow || activeConfig.metadata.bottomRow) ? (
              <View
                style={[
                  styles.infoCard,
                  {
                    backgroundColor: colors.canvas,
                    borderColor: colors.hairline,
                  },
                ]}
              >
                {activeConfig.metadata.topRow ? (
                  <View
                    style={[
                      styles.infoTopRow,
                      activeConfig.metadata.bottomRow
                        ? { borderBottomColor: colors.hairline, borderBottomWidth: 1, paddingBottom: 10 }
                        : null,
                    ]}
                  >
                    {activeConfig.metadata.topRow.map((field) => (
                      <View key={field.label} style={styles.infoCol}>
                        <Text
                          variant="micro"
                          weight="medium"
                          style={[styles.eyebrow, { color: colors.mute }]}
                        >
                          {field.label.toUpperCase()}
                        </Text>
                        {field.values && field.values.length > 0 ? (
                          <View style={styles.metaValuesStack}>
                            {field.values.map((entry, idx) => (
                              <Text
                                key={`${field.label}-${idx}-${entry}`}
                                variant={field.mono ? 'mono' : 'body'}
                                weight="semibold"
                                style={[
                                  field.mono ? styles.tabularNums : null,
                                  { color: getMetaTextColor(field.tone, isDark, colors.ink) },
                                ]}
                              >
                                {entry}
                              </Text>
                            ))}
                          </View>
                        ) : (
                          <Text
                            variant={field.mono ? 'mono' : 'body'}
                            weight="semibold"
                            style={[
                              field.mono ? styles.tabularNums : null,
                              { color: getMetaTextColor(field.tone, isDark, colors.ink) },
                            ]}
                            numberOfLines={2}
                          >
                            {field.value}
                          </Text>
                        )}
                      </View>
                    ))}
                  </View>
                ) : null}

                {activeConfig.metadata.bottomRow ? (
                  <View
                    style={[
                      styles.infoBottomRow,
                      activeConfig.metadata.topRow ? styles.infoBottomTopPad : null,
                    ]}
                  >
                    <Text
                      variant="micro"
                      weight="medium"
                      style={[styles.eyebrow, { color: colors.mute }]}
                    >
                      {activeConfig.metadata.bottomRow.label.toUpperCase()}
                    </Text>
                    <View style={styles.metaValueRow}>
                      <Text
                        variant={activeConfig.metadata.bottomRow.mono ? 'mono' : 'body'}
                        weight="semibold"
                        style={[
                          activeConfig.metadata.bottomRow.mono ? styles.tabularNums : null,
                          {
                            color: getMetaTextColor(
                              activeConfig.metadata.bottomRow.tone,
                              isDark,
                              colors.ink
                            ),
                          },
                        ]}
                      >
                        {activeConfig.metadata.bottomRow.value}
                      </Text>
                      {activeConfig.metadata.bottomRow.secondaryValue ? (
                        <Text variant="mono" style={{ color: colors.mute }}>
                          {activeConfig.metadata.bottomRow.secondaryValue}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Action Sections */}
            {activeConfig.sections.map(renderSection)}

            {/* Primary CTA (Soft Blue-Shaded) + Cancel Button (Soft Red-Shaded) */}
            <View style={styles.actionsStack}>
              {activeConfig.primaryAction ? (
                <View ref={primaryBtnRef} collapsable={false}>
                  <Pressable
                    variant="buttonSecondary"
                    haptic={activeConfig.primaryAction.haptic ?? 'select'}
                    disabled={activeConfig.primaryAction.disabled}
                    onPress={() =>
                      handleSelectAction(
                        activeConfig.primaryAction!.id,
                        activeConfig.primaryAction!.label
                      )
                    }
                    accessibilityRole="button"
                    accessibilityLabel={activeConfig.primaryAction.label}
                    accessibilityHint={
                      activeConfig.primaryAction.disabled
                        ? activeConfig.primaryAction.disabledReason
                        : undefined
                    }
                    style={[
                      styles.primaryBtn,
                      {
                        backgroundColor: primaryBtnBg,
                        borderColor: primaryBtnBorder,
                        opacity: activeConfig.primaryAction.disabled ? 0.45 : 1,
                      },
                    ]}
                  >
                    {renderDrawerIcon(activeConfig.primaryAction.icon, primaryBtnFg, 17)}
                    <Text variant="body" weight="semibold" style={{ color: primaryBtnFg }}>
                      {activeConfig.primaryAction.label}
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {activeConfig.secondaryAction ? (
                <ActionDrawerTile
                  item={activeConfig.secondaryAction}
                  isStack
                  isDark={isDark}
                  onSelect={handleSelectAction}
                  tileRef={(node) => {
                    tileRefs.current[activeConfig.secondaryAction!.id] = node;
                  }}
                />
              ) : null}

              <Pressable
                variant="buttonSecondary"
                haptic="tap"
                onPress={handleClose}
                accessibilityRole="button"
                accessibilityLabel={activeConfig.cancelLabel ?? 'Cancel'}
                style={[
                  styles.cancelBtn,
                  {
                    backgroundColor: cancelBtnBg,
                    borderColor: cancelBtnBorder,
                  },
                ]}
              >
                <Text variant="body" weight="semibold" style={{ color: cancelBtnFg }}>
                  {activeConfig.cancelLabel ?? 'Cancel'}
                </Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
  ) : null;

  if (isDialogMode) {
    return (
      <Dialog
        visible={visible}
        onClose={handleClose}
        origin={triggerOrigin}
        suppressExitMorphRef={handoffExitRef}
        ghostContent={triggerOrigin ? <MoreVertical size={16} color={colors.mute} /> : undefined}
        contentStyle={[
          styles.dialogCardOverride,
          { maxWidth: winWidth >= 640 ? 440 : 400 },
        ]}
        testID={testID}
      >
        {bodyContent}
      </Dialog>
    );
  }

  return (
    <Sheet visible={visible} onClose={handleClose} style={styles.sheetContainer} testID={testID}>
      {bodyContent}
    </Sheet>
  );
});

ActionDrawer.displayName = 'ActionDrawer';

const styles = StyleSheet.create({
  sheetContainer: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.xs,
  },
  dialogCardOverride: {
    padding: 0,
    borderRadius: radiusNumeric.lg,
  },
  dialogScroll: {
    flexShrink: 1,
    flexGrow: 0,
  },
  dialogScrollContent: {
    paddingHorizontal: spacingNumeric.md,
    paddingTop: spacingNumeric.md,
    paddingBottom: spacingNumeric.md,
  },
  scrollContent: {
    paddingBottom: spacingNumeric.sm,
  },
  container: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    gap: spacingNumeric.sm,
  },
  triggerBtn: {
    width: 32,
    height: 32,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
    paddingBottom: spacingNumeric.sm,
    borderBottomWidth: 1,
  },
  eyebrowHeader: {
    paddingBottom: spacingNumeric.sm,
    borderBottomWidth: 1,
    gap: 8,
  },
  eyebrowTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.xs,
  },
  eyebrowMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    rowGap: 6,
  },
  eyebrowBadgesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginLeft: 'auto',
    gap: 6,
  },
  eyebrowChip: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radiusNumeric.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  inlineTitleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  inlineTitleText: {
    flexShrink: 0,
    maxWidth: '58%',
  },
  inlineSubtitleText: {
    flex: 1,
    minWidth: 0,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerTextTopOffset: {
    paddingTop: 1,
  },
  subtitleWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 8,
    rowGap: 2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  headerRightTopOffset: {
    paddingTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  bannerText: {
    flex: 1,
  },
  infoCard: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  infoTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacingNumeric.sm,
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  metaValuesStack: {
    gap: 2,
  },
  infoBottomRow: {
    gap: 2,
  },
  infoBottomTopPad: {
    paddingTop: 10,
  },
  metaValueRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 6,
    rowGap: 2,
  },
  eyebrow: {
    textTransform: 'uppercase',
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
  section: {
    gap: 6,
  },
  sectionEyebrow: {
    textTransform: 'uppercase',
    paddingHorizontal: 2,
  },
  stackContainer: {
    gap: 8,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  gridTileFlex: {
    flex: 1,
    minWidth: 0,
  },
  gridCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    paddingHorizontal: 10,
    paddingVertical: spacingNumeric.xs,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  stackCard: {
    width: '100%',
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacingNumeric.xs,
    paddingHorizontal: 10,
    paddingVertical: spacingNumeric.xs,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tileLabel: {
    flexShrink: 1,
  },
  actionsStack: {
    gap: 8,
    paddingTop: 2,
  },
  primaryBtn: {
    width: '100%',
    minHeight: 48,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacingNumeric.xs,
    paddingHorizontal: spacingNumeric.md,
  },
  cancelBtn: {
    width: '100%',
    minHeight: 46,
    borderRadius: radiusNumeric.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacingNumeric.md,
  },
});

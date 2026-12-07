/**
 * ReachInternational Mobile — In-App Notifications Inbox Screen
 * Keyset-paginated infinite scroll, TanStack Query, offline resilience,
 * 100% design parity with Web, and zero raw typography properties.
 */

import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import Animated, { LinearTransition, Easing } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { useAuth } from '../../lib/auth/useAuth';
import { MobileHeader } from '../../components/ui/MobileHeader';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../components/navigation';
import { Text } from '../../components/ui/Text';
import { Pressable } from '../../components/ui/touch/Pressable';
import { Touchable } from '../../components/ui/Touchable';
import { useTheme } from '../../components/ui/ThemeProvider';
import { Skeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { MobileSwipeToDelete } from '../../components/notifications/MobileSwipeToDelete';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { deleteMotion } from '@reachinternational/design-tokens';
import {
  ChevronRight,
  Check,
} from '../../components/ui/icon';
import {
  useNotificationsInfiniteList,
  useNotificationUnreadCount,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  useDeleteNotification,
} from '../../lib/hooks/useNotificationsData';
import type { NotificationItem } from '@reachinternational/types';
import {
  formatNotificationTimeIST,
  capNotificationCount,
} from '@reachinternational/utils';
import { resolveNotificationNav } from '@reachinternational/permissions';
import { haptics } from '../../lib/haptics';

function getPriorityColor(priority: string | undefined, theme: any): string {
  switch (priority) {
    case 'critical':
      return theme.colors.priorityCritical;
    case 'high':
      return theme.colors.priorityHigh;
    case 'low':
      return theme.colors.priorityLow;
    case 'normal':
    default:
      return theme.colors.priorityNormal;
  }
}

/** Non-visual priority label kept alongside the coloured strip so priority
 *  is never conveyed by colour alone. */
function getPriorityLabel(priority?: string): string {
  switch (priority) {
    case 'critical':
      return 'Critical priority';
    case 'high':
      return 'High priority';
    case 'low':
      return 'Low priority';
    case 'normal':
    default:
      return 'Normal priority';
  }
}

interface NotificationRowProps {
  item: NotificationItem;
  userRole?: string;
  onPress: (item: NotificationItem) => void;
}

const NotificationRow = React.memo(function NotificationRow({
  item,
  userRole,
  onPress,
}: NotificationRowProps) {
  const { theme } = useTheme();
  const isUnread = !item.read_at;
  const timeFormatted = formatNotificationTimeIST(item.created_at);
  const priorityColor = getPriorityColor(item.priority, theme);
  const priorityLabel = getPriorityLabel(item.priority);

  const nav = resolveNotificationNav(
    item.route_key,
    item.route_params,
    userRole
  );

  return (
    <Touchable
      preset="card"
      onPress={() => onPress(item)}
      hitSlopToMin48={true}
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${timeFormatted}. ${isUnread ? 'Unread.' : 'Read.'} ${priorityLabel}.`}
      style={[
        styles.rowItem,
        {
          backgroundColor: isUnread
            ? theme.colors.canvasElevated
            : theme.colors.canvas,
          borderBottomColor: theme.colors.hairline,
        },
      ]}
    >
      {/* Priority thin vertical strip: 4×12–12dp capsule, fully rounded
          (borderRadius 2 = half of the 4dp width) on all four corners.
          Decorative: no pointer events, no press feedback. Priority is also
          conveyed via the accessibilityLabel. */}
      <View
        style={[
          styles.priorityIndicatorBar,
          {
            backgroundColor: priorityColor,
            opacity: isUnread ? 1 : 0.45,
          },
        ]}
        accessibilityElementsHidden={true}
        importantForAccessibility="no"
      />

      {/* Main Body (Category icon removed per specification) */}
      <View style={styles.itemContent}>
        {/* Title and Timestamp Header Row */}
        <View style={styles.headerRow}>
          <Text
            variant={isUnread ? 'heading' : 'body'}
            style={[
              styles.titleText,
              { color: theme.colors.ink },
            ]}
            numberOfLines={1}
          >
            {item.title}
          </Text>

          <View style={styles.timeRow}>
            {item.priority === 'critical' && (
              <View
                style={[
                  styles.urgentDot,
                  { backgroundColor: theme.colors.error },
                ]}
                accessibilityLabel="Urgent"
              />
            )}
            <Text variant="micro" style={{ color: theme.colors.mute }}>
              {timeFormatted}
            </Text>
          </View>
        </View>

        {/* Body Text */}
        {Boolean(item.body) && (
          <Text
            variant="caption"
            style={[styles.bodyText, { color: theme.colors.mute }]}
            numberOfLines={2}
          >
            {item.body}
          </Text>
        )}
      </View>

      {/* Chevron indicator if navigation target exists */}
      {Boolean(nav.mobileRoute) && (
        <View style={styles.chevronContainer}>
          <ChevronRight size={13} color={theme.colors.mute} />
        </View>
      )}
    </Touchable>
  );
});

export default function NotificationsScreen() {
  const router = useRouter();
  const { theme } = useTheme();
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  const chrome = useCollapsibleScrollChrome({ estimatedExtraHeight: 48 });
  const [filter, setFilter] = useState<'all' | 'unread'>('unread');

  // Sibling reflow after a delete: layout animation matching the collapse token.
  // Reduced motion collapses instantly (duration 0).
  const collapseTransition = useMemo(
    () =>
      LinearTransition.duration(
        reduceMotion ? deleteMotion.reduced.collapseMs : deleteMotion.collapse.swipe.durationMs
      ).easing(
        Easing.bezier(
          deleteMotion.collapse.swipe.easing[0],
          deleteMotion.collapse.swipe.easing[1],
          deleteMotion.collapse.swipe.easing[2],
          deleteMotion.collapse.swipe.easing[3]
        )
      ),
    [reduceMotion]
  );

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isRefetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useNotificationsInfiniteList(filter);

  const { data: unreadCount = 0 } = useNotificationUnreadCount();
  const markReadMutation = useMarkNotificationRead();
  const markAllReadMutation = useMarkAllNotificationsRead();
  const deleteMutation = useDeleteNotification();

  // Flattened items from all keyset pages
  const items = useMemo(() => {
    return data?.pages.flatMap((page) => page.items) ?? [];
  }, [data]);

  const totalCount = useMemo(() => {
    return data?.pages[0]?.totalCount ?? items.length;
  }, [data, items.length]);

  const handleItemPress = useCallback(
    (item: NotificationItem) => {
      haptics.select();

      // Mark read if unread
      if (!item.read_at) {
        markReadMutation.mutate([item.id]);
      }

      // Navigate if route is authorized
      const nav = resolveNotificationNav(
        item.route_key,
        item.route_params,
        user?.role
      );

      if (nav.mobileRoute) {
        router.push(nav.mobileRoute as any);
      }
    },
    [markReadMutation, user?.role, router]
  );

  const handleMarkAllRead = useCallback(() => {
    if (unreadCount === 0) return;
    haptics.select();
    markAllReadMutation.mutate();
  }, [unreadCount, markAllReadMutation]);

  const handleDelete = useCallback(
    (itemId: string) => {
      deleteMutation.mutate([itemId]);
    },
    [deleteMutation]
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        {/* Header with Back button */}
        <MobileHeader
          title="Notifications"
          showBack={true}
          showMoreMenu={false}
        />

        {/* Filter Segmented Strip & Mark All Read Action */}
        <View
          style={[
            styles.filterStrip,
            {
              backgroundColor: theme.colors.canvas,
              borderBottomColor: theme.colors.hairline,
            },
          ]}
        >
          <View style={styles.pillContainer}>
            <Pressable
              variant="chip"
              onPress={() => {
                chrome.reset();
                setFilter('unread');
              }}
            hitSlopToMin48={true}
            style={[
              styles.filterPill,
              filter === 'unread'
                ? [styles.activePill, { backgroundColor: theme.colors.ink }]
                : [styles.inactivePill, { borderColor: theme.colors.hairline }],
            ]}
          >
            <Text
              variant="label"
              style={{
                color: filter === 'unread' ? theme.colors.canvas : theme.colors.mute,
              }}
            >
              Unread
            </Text>
            {unreadCount > 0 && (
              <View
                style={[
                  styles.unreadCountBadge,
                  {
                    backgroundColor:
                      filter === 'unread' ? theme.colors.canvas : theme.colors.link,
                  },
                ]}
              >
                <Text
                  variant="micro"
                  style={{
                    color: filter === 'unread' ? theme.colors.ink : '#ffffff',
                  }}
                >
                  {capNotificationCount(unreadCount)}
                </Text>
              </View>
            )}
          </Pressable>

          <Pressable
            variant="chip"
            onPress={() => {
              chrome.reset();
              setFilter('all');
            }}
            hitSlopToMin48={true}
            style={[
              styles.filterPill,
              filter === 'all'
                ? [styles.activePill, { backgroundColor: theme.colors.ink }]
                : [styles.inactivePill, { borderColor: theme.colors.hairline }],
            ]}
          >
            <Text
              variant="label"
              style={{
                color: filter === 'all' ? theme.colors.canvas : theme.colors.mute,
              }}
            >
              All
            </Text>
            {totalCount > 0 && (
              <View
                style={[
                  styles.unreadCountBadge,
                  {
                    backgroundColor:
                      filter === 'all' ? theme.colors.canvas : theme.colors.hairline,
                  },
                ]}
              >
                <Text
                  variant="micro"
                  style={{
                    color: filter === 'all' ? theme.colors.ink : theme.colors.mute,
                  }}
                >
                  {capNotificationCount(totalCount)}
                </Text>
              </View>
            )}
          </Pressable>
        </View>

        {/* Mark All Read Action Button */}
        <Pressable
          variant="plain"
          haptic={false}
          onPress={handleMarkAllRead}
          disabled={unreadCount === 0 || markAllReadMutation.isPending}
          hitSlopToMin48={true}
          style={[
            styles.markAllBtn,
            {
              opacity: unreadCount > 0 ? 1 : 0.4,
            },
          ]}
        >
          <Check size={13} color={theme.colors.link} />
          <Text variant="caption" style={[styles.markAllText, { color: theme.colors.link }]}>
            Mark all read
          </Text>
        </Pressable>
        </View>
      </CollapsibleTopChrome>

      {/* Main Content List */}
      {isLoading ? (
        <View style={[styles.skeletonContainer, { paddingTop: chrome.topInset + 12 }]}>
          {Array.from({ length: 5 }).map((_, i) => (
            <View
              key={i}
              style={[
                styles.skeletonCard,
                { borderBottomColor: theme.colors.hairline },
              ]}
            >
              <View style={styles.skeletonLines}>
                <Skeleton width={80} height={12} borderRadius={4} />
                <Skeleton width="85%" height={16} borderRadius={4} />
                <Skeleton width="60%" height={12} borderRadius={4} />
              </View>
            </View>
          ))}
        </View>
      ) : isError ? (
        <View style={[styles.emptyContainer, { paddingTop: chrome.topInset + 40 }]}>
          <ErrorState
            error={error}
            title="Failed to Load Notifications"
            message={error?.message || 'Unable to connect to the notifications service.'}
            onRetry={() => {
              void refetch();
            }}
          />
        </View>
      ) : items.length === 0 ? (
        <View style={[styles.emptyContainer, { paddingTop: chrome.topInset + 60 }]}>
          <EmptyState
            variant="empty"
            title={filter === 'unread' ? 'All caught up' : 'No notifications'}
            description={
              filter === 'unread'
                ? 'You have reviewed all your notifications.'
                : 'Alerts regarding your shifts, machines, and approvals will appear here.'
            }
          />
        </View>
      ) : (
        <Animated.FlatList
          {...chrome.scrollProps}
          data={items}
          keyExtractor={(item) => item.id}
          itemLayoutAnimation={collapseTransition}
          renderItem={({ item }) => (
            <MobileSwipeToDelete
              onDelete={() => handleDelete(item.id)}
            >
              <NotificationRow
                item={item}
                userRole={user?.role}
                onPress={handleItemPress}
              />
            </MobileSwipeToDelete>
          )}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={() => {
                void refetch();
              }}
              progressViewOffset={chrome.topInset}
              tintColor={theme.colors.link}
            />
          }
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) {
              fetchNextPage();
            }
          }}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            isFetchingNextPage ? (
              <View style={styles.paginationSkeletonContainer}>
                {Array.from({ length: 2 }).map((_, i) => (
                  <View
                    key={i}
                    style={[
                      styles.skeletonCard,
                      { borderBottomColor: theme.colors.hairline },
                    ]}
                  >
                    <View style={styles.skeletonLines}>
                      <Skeleton width={100} height={12} borderRadius={4} />
                      <Skeleton width="75%" height={14} borderRadius={4} />
                    </View>
                  </View>
                ))}
              </View>
            ) : items.length > 5 && !hasNextPage ? (
              <View style={styles.endOfList}>
                <Text variant="micro" style={{ color: theme.colors.mute }}>
                  All notifications loaded
                </Text>
              </View>
            ) : undefined
          }
          contentContainerStyle={[
            styles.listContent,
            { paddingTop: chrome.topInset, paddingBottom: 96 },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  filterStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  pillContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 8,
    justifyContent: 'center',
  },
  activePill: {},
  inactivePill: {
    borderWidth: 1,
  },
  unreadCountBadge: {
    paddingHorizontal: 5,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 8,
  },
  markAllText: {
    textAlign: 'center',
  },
  listContent: {
    flexGrow: 1,
  },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingLeft: 20,
    paddingRight: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 12,
    position: 'relative',
  },
  priorityIndicatorBar: {
    position: 'absolute',
    left: 8,
    top: 12,
    bottom: 12,
    width: 4,
    borderRadius: 2,
    pointerEvents: 'none',
  },
  itemContent: {
    flex: 1,
    gap: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 2,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  urgentDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  titleText: {
    flex: 1,
  },
  bodyText: {
    marginTop: 1,
  },
  chevronContainer: {
    alignSelf: 'center',
    paddingLeft: 4,
  },
  skeletonContainer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 16,
  },
  paginationSkeletonContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 12,
  },
  skeletonCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  skeletonLines: {
    flex: 1,
    gap: 8,
  },
  emptyContainer: {
    flex: 1,
    paddingTop: 60,
  },
  endOfList: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    opacity: 0.6,
  },
});

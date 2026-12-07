import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, Skeleton } from '../ui';
import { radiusNumeric, spacingNumeric } from '@reachinternational/design-tokens';

export interface UserCardSkeletonProps {
  animate?: boolean;
}

export const UserCardSkeleton: React.FC<UserCardSkeletonProps> = ({
  animate = true,
}) => {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.canvasElevated,
          borderColor: theme.colors.hairline,
        },
      ]}
    >
      {/* Left 38x38 tonal avatar placeholder */}
      <Skeleton width={38} height={38} borderRadius={19} animate={animate} />

      {/* Right Content matching compact 3-row UserTouchCard geometry */}
      <View style={styles.content}>
        <View style={styles.topRow}>
          <Skeleton width="52%" height={14} borderRadius={4} animate={animate} />
          <Skeleton width={30} height={30} borderRadius={15} animate={animate} />
        </View>

        <View style={styles.badgeRow}>
          <Skeleton width={68} height={20} borderRadius={999} animate={animate} />
          <Skeleton width={62} height={13} borderRadius={4} animate={animate} />
        </View>

        <View style={styles.metaRow}>
          <Skeleton width={108} height={12} borderRadius={4} animate={animate} />
          <Skeleton width="34%" height={12} borderRadius={4} animate={animate} />
        </View>
      </View>
    </View>
  );
};

export interface UserListSkeletonProps {
  count?: number;
  animate?: boolean;
}

export const UserListSkeleton: React.FC<UserListSkeletonProps> = ({
  count = 5,
  animate = true,
}) => {
  return (
    <View style={styles.listContainer}>
      {Array.from({ length: count }).map((_, idx) => (
        <UserCardSkeleton key={`user-skel-${idx}`} animate={animate} />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  listContainer: {
    width: '100%',
    gap: spacingNumeric.sm + 2,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    paddingHorizontal: spacingNumeric.md + 2,
    paddingVertical: spacingNumeric.md,
    gap: spacingNumeric.md,
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacingNumeric.sm,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 8,
  },
});

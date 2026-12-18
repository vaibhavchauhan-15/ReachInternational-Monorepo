/**
 * Reach International Mobile — My Documents Screen
 *
 * Implements Phase 7:
 * - Direct zero-hop Supabase Storage signed URLs (via 3.2 policy)
 * - 45s TanStack Query cached thumbnails & metadata
 * - Verification status badges (verified, pending, rejected with reason)
 * - Replacement pending review status
 * - Full-screen viewer modal via direct on-demand full signed URL
 * - In-app mobile replacement via Camera / Gallery with adaptive compression
 * - Zero raw typography in StyleSheet.create; min 44px touch targets
 */

import React from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useTheme,
  MobileHeader,
  Text,
} from '../../../components/ui';
import {
  CollapsibleTopChrome,
  useCollapsibleScrollChrome,
} from '../../../components/navigation';
import { Pressable } from '../../../components/ui/touch/Pressable';
import { ChevronLeft } from '../../../components/ui/icon';
import { MobileMyDocumentsSection } from '../../../components/documents/MobileMyDocumentsSection';
import { useMobileMyDocuments } from '../../../lib/hooks/useMobileMyDocuments';
import { haptics } from '../../../lib/haptics';

export default function MyDocumentsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { theme } = useTheme();
  const chrome = useCollapsibleScrollChrome();
  const { isRefetching, refetch } = useMobileMyDocuments();

  const isWide = screenWidth >= 768;

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.canvas }]}>
      <CollapsibleTopChrome chrome={chrome}>
        <MobileHeader
          title="My Documents"
          showBack={true}
          onPressBack={() => {
            haptics.select();
            router.back();
          }}
        />
      </CollapsibleTopChrome>

      <ScrollView
        {...chrome.scrollProps}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: chrome.topInset + 16,
            paddingBottom: insets.bottom + 96,
          },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => {
              haptics.threshold();
              refetch();
            }}
            progressViewOffset={chrome.topInset}
            tintColor={theme.colors.mute}
          />
        }
      >
        <MobileMyDocumentsSection variant="standalone" isWide={isWide} />

        <Pressable
          style={[
            styles.backToProfileButton,
            {
              backgroundColor: theme.colors.canvasElevated,
              borderColor: theme.colors.hairline,
            },
          ]}
          onPress={() => {
            haptics.select();
            router.back();
          }}
          accessibilityLabel="Back to profile"
        >
          <ChevronLeft size={16} color={theme.colors.ink} />
          <Text variant="caption" weight="semibold" style={{ color: theme.colors.ink }}>
            Back to Profile
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 16,
  },
  backToProfileButton: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
  },
});

/**
 * ReachInternational Mobile — UI-Thread Scroll Chrome Provider & Hook
 *
 * Coordinates synchronized hide/unhide animations between `CollapsibleTopChrome`
 * (wrapping `MobileHeader` + optional sub-toolbars) and `MobileBottomNav`.
 *
 * Performance invariants:
 * - React Context holds ONLY the stable Reanimated SharedValue reference (`chromeProgress`)
 *   so scrolling or toggling chrome visibility triggers ZERO screen-level re-renders.
 * - Scroll direction detection runs with hysteresis & overscroll clamping.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Platform,
  StatusBar as RNStatusBar,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  Easing,
  ReduceMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacingNumeric } from '@reachinternational/design-tokens';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import {
  SCROLL_CHROME_MIN_OVERFLOW,
  createInitialScrollTrackerState,
  evaluateScrollChromeTransition,
  getScrollChromeVisibleSnapshot,
  hideScrollChrome,
  lockScrollChrome,
  showScrollChrome,
  unlockScrollChrome,
  useIsOfflineBannerVisible,
  useIsScrollChromeVisible,
} from '../../lib/navigation/scrollChromeStore';
import {
  getMenuOpenSnapshot,
  subscribeMenuOpen,
} from '../../lib/navigation/menuStore';
import {
  getCommandPaletteOpenSnapshot,
  subscribeCommandPalette,
} from '../../lib/navigation/commandPaletteStore';

const SHOW_EASING = Easing.bezier(0.16, 1, 0.3, 1);
const HIDE_EASING = Easing.bezier(0.22, 1, 0.36, 1);
const SHOW_DURATION_MS = 210;
const HIDE_DURATION_MS = 220;

interface ScrollChromeContextValue {
  chromeProgress: SharedValue<number>;
}

const ScrollChromeContext = createContext<ScrollChromeContextValue | null>(null);

export const ScrollChromeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const chromeProgress = useSharedValue(getScrollChromeVisibleSnapshot() ? 1 : 0);
  const isChromeVisible = useIsScrollChromeVisible();
  const isReduced = useReducedMotion();

  useEffect(() => {
    const syncMenuLock = () => {
      if (getMenuOpenSnapshot()) lockScrollChrome('menu');
      else unlockScrollChrome('menu');
    };
    const syncPaletteLock = () => {
      if (getCommandPaletteOpenSnapshot()) lockScrollChrome('palette');
      else unlockScrollChrome('palette');
    };

    syncMenuLock();
    syncPaletteLock();
    const unsubMenu = subscribeMenuOpen(syncMenuLock);
    const unsubPalette = subscribeCommandPalette(syncPaletteLock);
    return () => {
      unsubMenu();
      unsubPalette();
      unlockScrollChrome('menu');
      unlockScrollChrome('palette');
    };
  }, []);

  useEffect(() => {
    if (isReduced) {
      chromeProgress.set(isChromeVisible ? 1 : 0);
      return;
    }

    chromeProgress.set(
      withTiming(isChromeVisible ? 1 : 0, {
        duration: isChromeVisible ? SHOW_DURATION_MS : HIDE_DURATION_MS,
        easing: isChromeVisible ? SHOW_EASING : HIDE_EASING,
        reduceMotion: ReduceMotion.System,
      })
    );
  }, [isChromeVisible, isReduced, chromeProgress]);

  const value = useMemo(() => ({ chromeProgress }), [chromeProgress]);

  return <ScrollChromeContext.Provider value={value}>{children}</ScrollChromeContext.Provider>;
};

export function useScrollChromeProgress(): SharedValue<number> | null {
  const ctx = useContext(ScrollChromeContext);
  return ctx ? ctx.chromeProgress : null;
}

export interface UseCollapsibleScrollChromeOptions {
  /** Extra estimated height (px) for pinned sub-bars inside CollapsibleTopChrome */
  estimatedExtraHeight?: number;
  /** Add ~14px to initial estimate when MobileHeader renders a subtitle */
  hasSubtitle?: boolean;
  /** Disable hiding (keeps chrome pinned visible) */
  disabled?: boolean;
}

export interface CollapsibleScrollChrome {
  /** Total height of the floating top chrome (for content paddingTop & RefreshControl progressViewOffset) */
  topInset: number;
  /** Status bar shield height above sliding header (0 on Web or when OfflineBanner is shown) */
  safeTopInset: number;
  /** Shared Reanimated progress (1 = visible, 0 = hidden) */
  chromeProgress: SharedValue<number>;
  /** Current measured top chrome height shared value for UI-thread translateY */
  chromeHeightSV: SharedValue<number>;
  /** Safe top inset shared value for UI-thread translateY */
  safeTopSV: SharedValue<number>;
  /** Layout callback attached to CollapsibleTopChrome container */
  onChromeLayout: (event: LayoutChangeEvent) => void;
  /** Scroll props to attach to the screen's primary ScrollView / FlatList / ScrollArea */
  scrollProps: {
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    onContentSizeChange: (width: number, height: number) => void;
    onLayout: (event: LayoutChangeEvent) => void;
    scrollEventThrottle: 16;
  };
  /** Immediately reveal header + bottom navbar and reset scroll direction tracking */
  reset: () => void;
}

export function useCollapsibleScrollChrome(
  options: UseCollapsibleScrollChromeOptions = {}
): CollapsibleScrollChrome {
  const { estimatedExtraHeight = 0, hasSubtitle = false, disabled = false } = options;

  const insets = useSafeAreaInsets();
  const isBannerVisible = useIsOfflineBannerVisible();
  const contextProgress = useScrollChromeProgress();
  const fallbackProgress = useSharedValue(1);
  const chromeProgress = contextProgress ?? fallbackProgress;

  const androidStatusBar = Platform.OS === 'android' ? RNStatusBar.currentHeight ?? 24 : 0;
  const safeTopInset =
    Platform.OS === 'web' || isBannerVisible
      ? 0
      : Math.max(insets.top, androidStatusBar, Platform.OS === 'ios' ? 44 : 0);

  const headerTopPadding =
    Platform.OS === 'web' ? spacingNumeric.xs : isBannerVisible ? 6 : safeTopInset + 5;
  const estimatedHeaderHeight =
    headerTopPadding + 42 + (hasSubtitle ? 14 : 0) + 7 + 1 + estimatedExtraHeight;

  const [topInset, setTopInset] = useState<number>(estimatedHeaderHeight);
  const chromeHeightSV = useSharedValue(estimatedHeaderHeight);
  const safeTopSV = useSharedValue(safeTopInset);

  useEffect(() => {
    safeTopSV.set(safeTopInset);
  }, [safeTopInset, safeTopSV]);

  const trackerRef = useRef(createInitialScrollTrackerState());
  const layoutHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    if (disabled) {
      trackerRef.current = createInitialScrollTrackerState();
      showScrollChrome();
    }
  }, [disabled]);

  const onChromeLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextHeight = Math.round(event.nativeEvent.layout.height);
      if (nextHeight <= 0) return;
      chromeHeightSV.set(nextHeight);
      setTopInset((prev) => (Math.abs(prev - nextHeight) > 1 ? nextHeight : prev));
    },
    [chromeHeightSV]
  );

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (disabledRef.current) return;
    const native = event?.nativeEvent;
    if (!native) return;

    const layoutH = native.layoutMeasurement?.height ?? layoutHeightRef.current;
    const contentH = native.contentSize?.height ?? contentHeightRef.current;
    if (layoutH > 0) layoutHeightRef.current = layoutH;
    if (contentH > 0) contentHeightRef.current = contentH;

    const action = evaluateScrollChromeTransition(trackerRef.current, {
      y: native.contentOffset?.y ?? 0,
      contentHeight: contentH,
      layoutHeight: layoutH,
    });

    if (action === 'hide') {
      hideScrollChrome();
    } else if (action === 'show') {
      showScrollChrome();
    }
  }, []);

  const onContentSizeChange = useCallback((_width: number, height: number) => {
    contentHeightRef.current = height;
    if (
      layoutHeightRef.current > 0 &&
      height - layoutHeightRef.current < SCROLL_CHROME_MIN_OVERFLOW
    ) {
      trackerRef.current = createInitialScrollTrackerState();
      showScrollChrome();
    }
  }, []);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    if (height > 0) {
      layoutHeightRef.current = height;
    }
  }, []);

  const reset = useCallback(() => {
    trackerRef.current = createInitialScrollTrackerState();
    showScrollChrome();
  }, []);

  const scrollProps = useMemo(
    () => ({
      onScroll,
      onContentSizeChange,
      onLayout,
      scrollEventThrottle: 16 as const,
    }),
    [onScroll, onContentSizeChange, onLayout]
  );

  return useMemo(
    () => ({
      topInset,
      safeTopInset,
      chromeProgress,
      chromeHeightSV,
      safeTopSV,
      onChromeLayout,
      scrollProps,
      reset,
    }),
    [
      topInset,
      safeTopInset,
      chromeProgress,
      chromeHeightSV,
      safeTopSV,
      onChromeLayout,
      scrollProps,
      reset,
    ]
  );
}

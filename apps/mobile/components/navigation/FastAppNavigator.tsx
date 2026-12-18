/**
 * ReachInternational Mobile — FastAppNavigator
 *
 * High-performance UI-thread hybrid navigator built on Expo Router's `createStandardRouterNavigator` + `TabRouter`:
 * - Completely replaces JS-thread `BottomTabView` / `Animated.parallel` / `ScreenFallback` thrashing
 * - Keeps up to `MAX_WARM_SCENES` visited routes warm & frozen off-canvas (0ms return tab switches)
 * - Runs UI-thread Reanimated 4 transitions (compositor-only `transform` + `opacity` + `zIndex`):
 *   - Peer tabs & top-level menu switches: crisp 145ms cross-fade + 16dp directional micro-glide
 *   - Hierarchical drill-down & details: smooth 210ms shared-axis horizontal push/pop with parallax
 * - Native touch left-edge swipe-back gesture (`Gesture.Pan`) synced 1:1 with underlying parent preview
 * - Full accessibility compliance via `useReducedMotion()` (`ReduceMotion.System`)
 */

import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import {
  TabRouter,
  createStandardRouterNavigator,
  unstable_useReconcileTabHistory,
  type NavigationAction,
  type NavigatorContentProps,
  type RouterFactory,
  type TabNavigationState,
  type TabRouterOptions,
} from 'expo-router';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { showScrollChrome } from '../../lib/navigation/scrollChromeStore';
import { SceneThemeStoreContext, createSceneThemeStore, useThemeColor } from '../../lib/theming/store';
import {
  FAST_TRANSITION_SPEC,
  type FastTransitionKind,
} from '../../lib/motion/navigation';

export interface FastAppScreenOptions {
  title?: string;
  transition?: FastTransitionKind;
  durationMs?: number;
  animation?: string;
  animationDuration?: number;
  gestureEnabled?: boolean;
  lazy?: boolean;
  freezeOnBlur?: boolean;
}

export interface FastAppNavigatorProps {
  backBehavior?: 'firstRoute' | 'initialRoute' | 'order' | 'history' | 'fullHistory' | 'none';
  screenOptions?: FastAppScreenOptions | ((props: { route: any; navigation: any }) => FastAppScreenOptions);
  sceneBackgroundColor?: string;
  tabBar?: () => React.ReactNode;
  children?: React.ReactNode;
}

// Primary horizontal peer order for intuitive directional micro-glide
const PEER_ROUTE_ORDER: readonly string[] = [
  'dashboard',
  'operations',
  'machines',
  'attendance',
  'running-logs',
  'users/index',
  'clients/index',
  'payroll',
  'hiring/index',
  'marketing/index',
  'audit/index',
  'rfq',
  'admin/sales/rfq/index',
  'approvals',
  'notifications',
  'hr',
  'settings/index',
  'profile/index',
];

const PEER_ROUTE_INDEX = new Map<string, number>(
  PEER_ROUTE_ORDER.map((name, index) => [name, index])
);

function getRouteHierarchyDepth(routeName: string): number {
  if (!routeName) return 0;
  const normalized = routeName.replace(/\/index$/, '');
  if (normalized === 'dashboard') return 0;
  if (PEER_ROUTE_INDEX.has(routeName)) return 0;
  // Hierarchical roots that serve as parents of nested sub-routes
  if (
    routeName === 'admin/sales/rfq/index' ||
    routeName === 'hiring/index' ||
    routeName === 'marketing/index' ||
    routeName === 'audit/index' ||
    routeName === 'settings/index' ||
    routeName === 'users/index' ||
    routeName === 'clients/index' ||
    routeName === 'profile/index' ||
    routeName === 'account-deletion/index'
  ) {
    return 0;
  }
  const segments = normalized.split('/').filter(Boolean);
  return Math.max(1, segments.length);
}

function getHierarchicalParentPrefix(routeName: string): string {
  return routeName.replace(/\/index$/, '');
}

function isHierarchicalParent(parentName: string, childName: string): boolean {
  if (!parentName || !childName || parentName === childName) return false;
  const parentPrefix = getHierarchicalParentPrefix(parentName);
  const childClean = getHierarchicalParentPrefix(childName);
  return childClean.startsWith(`${parentPrefix}/`);
}

function serializeParams(params: unknown): string {
  if (!params || typeof params !== 'object') return '';
  try {
    return JSON.stringify(params);
  } catch {
    return '';
  }
}

const TRANSITION_EASING = Easing.bezier(
  FAST_TRANSITION_SPEC.easing[0],
  FAST_TRANSITION_SPEC.easing[1],
  FAST_TRANSITION_SPEC.easing[2],
  FAST_TRANSITION_SPEC.easing[3]
);

const MAX_WARM_SCENES = FAST_TRANSITION_SPEC.maxWarmScenes;
const IDLE_OFF_CANVAS_X = 99999;

// Transition kind codes on UI thread:
// 0 = settled/instant, 1 = peer tab cross-fade + nudge, 2 = push forward, 3 = pop backward
const KIND_NONE = 0;
const KIND_TAB = 1;
const KIND_PUSH = 2;
const KIND_POP = 3;

interface FastSceneSlotProps {
  routeKey: string;
  descriptor: { render: () => React.ReactNode; options?: FastAppScreenOptions };
  isFocused: boolean;
  isVisibleLayer: boolean;
  routeSignature: string;
  incomingKeySV: SharedValue<string>;
  outgoingKeySV: SharedValue<string>;
  backPreviewKeySV: SharedValue<string>;
  progress: SharedValue<number>;
  gestureFraction: SharedValue<number>;
  activeKindSV: SharedValue<number>;
  tabDirSV: SharedValue<number>;
  screenWidthSV: SharedValue<number>;
  sceneBackgroundColor: string;
}

const FastSceneSlot = memo(
  function FastSceneSlot({
    routeKey,
    descriptor,
    isFocused,
    isVisibleLayer,
    routeSignature,
    incomingKeySV,
    outgoingKeySV,
    backPreviewKeySV,
    progress,
    gestureFraction,
    activeKindSV,
    tabDirSV,
    screenWidthSV,
    sceneBackgroundColor,
  }: FastSceneSlotProps) {
    const sceneThemeStore = useMemo(() => createSceneThemeStore(), []);
    const isSceneVisible = isFocused || isVisibleLayer;

    useLayoutEffect(() => {
      sceneThemeStore.setActive(isSceneVisible);
    }, [isSceneVisible, sceneThemeStore]);

    useEffect(() => {
      return () => sceneThemeStore.setActive(false);
    }, [sceneThemeStore]);

    const animatedStyle = useAnimatedStyle(() => {
      'worklet';
      const incoming = incomingKeySV.get();
      const outgoing = outgoingKeySV.get();
      const backPreview = backPreviewKeySV.get();
      const g = gestureFraction.get();
      const width = Math.max(1, screenWidthSV.get());

      // Interactive swipe-back preview mode (active only while dragging left edge back)
      if (g > 0.0001) {
        if (routeKey === incoming) {
          return {
            zIndex: 20,
            opacity: 1 - g * (1 - FAST_TRANSITION_SPEC.push.backdropOpacity),
            transform: [{ translateX: g * width }],
          };
        }
        if (routeKey === backPreview) {
          const parallaxStart = -width * FAST_TRANSITION_SPEC.push.parallaxRatio;
          return {
            zIndex: 10,
            opacity:
              FAST_TRANSITION_SPEC.push.backdropOpacity +
              (1 - FAST_TRANSITION_SPEC.push.backdropOpacity) * g,
            transform: [{ translateX: parallaxStart * (1 - g) }],
          };
        }
        return {
          zIndex: 0,
          opacity: 0,
          transform: [{ translateX: IDLE_OFF_CANVAS_X }],
        };
      }

      const kind = activeKindSV.get();
      const p = progress.get();

      // Settled state — zero transform overhead on idle active route
      if (kind === KIND_NONE || p >= 0.9999) {
        if (routeKey === incoming) {
          return {
            zIndex: 10,
            opacity: 1,
            transform: [{ translateX: 0 }],
          };
        }
        return {
          zIndex: 0,
          opacity: 0,
          transform: [{ translateX: IDLE_OFF_CANVAS_X }],
        };
      }

      // Active UI-thread transition between `outgoing` -> `incoming`
      if (routeKey === incoming) {
        if (kind === KIND_TAB) {
          const dir = tabDirSV.get();
          const startX = dir * FAST_TRANSITION_SPEC.tab.slideDistance;
          const enterOpacity =
            FAST_TRANSITION_SPEC.tab.enterOpacity +
            (1 - FAST_TRANSITION_SPEC.tab.enterOpacity) * p;
          return {
            zIndex: 20,
            opacity: enterOpacity,
            transform: [{ translateX: startX * (1 - p) }],
          };
        }

        if (kind === KIND_PUSH) {
          const startX = width * FAST_TRANSITION_SPEC.push.enterRatio;
          return {
            zIndex: 20,
            opacity: Math.min(1, p * 1.35),
            transform: [{ translateX: startX * (1 - p) }],
          };
        }

        // KIND_POP: returning parent uncovers cleanly from subtle parallax offset
        const parallaxStart = -width * FAST_TRANSITION_SPEC.push.parallaxRatio;
        return {
          zIndex: 10,
          opacity:
            FAST_TRANSITION_SPEC.push.backdropOpacity +
            (1 - FAST_TRANSITION_SPEC.push.backdropOpacity) * p,
          transform: [{ translateX: parallaxStart * (1 - p) }],
        };
      }

      if (routeKey === outgoing) {
        if (kind === KIND_TAB) {
          const dir = tabDirSV.get();
          const exitX = -dir * FAST_TRANSITION_SPEC.tab.slideDistance * 0.5;
          return {
            zIndex: 10,
            opacity: Math.max(0, 1 - p * 1.45),
            transform: [{ translateX: exitX * p }],
          };
        }

        if (kind === KIND_PUSH) {
          const exitX = -width * FAST_TRANSITION_SPEC.push.parallaxRatio;
          return {
            zIndex: 10,
            opacity:
              1 - (1 - FAST_TRANSITION_SPEC.push.backdropOpacity) * p,
            transform: [{ translateX: exitX * p }],
          };
        }

        // KIND_POP: outgoing detail card glides off cleanly on top
        const popExitX = width * FAST_TRANSITION_SPEC.push.enterRatio;
        return {
          zIndex: 20,
          opacity: Math.max(0, 1 - p * 1.15),
          transform: [{ translateX: popExitX * p }],
        };
      }

      // Parked off-canvas warm scenes: outside clip + zero alpha
      return {
        zIndex: 0,
        opacity: 0,
        transform: [{ translateX: IDLE_OFF_CANVAS_X }],
      };
    });

  const routeSig = `${routeKey}:${routeSignature}`;
  return (
    <Animated.View
      pointerEvents={isFocused ? 'box-none' : 'none'}
      accessibilityElementsHidden={!isFocused}
      importantForAccessibility={isFocused ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.sceneContainer,
        { backgroundColor: sceneBackgroundColor },
        animatedStyle,
      ]}
    >
      <SceneThemeStoreContext.Provider value={sceneThemeStore}>
        <FrozenSceneBody
          descriptor={descriptor}
          shouldUpdate={isFocused}
          routeSignature={routeSig}
        />
      </SceneThemeStoreContext.Provider>
    </Animated.View>
  );
  },
  (prev, next) => {
    // Keep non-visible warm scenes completely frozen in background (0 background re-renders!)
    if (!prev.isFocused && !next.isFocused && prev.isVisibleLayer === next.isVisibleLayer) {
      return prev.routeSignature === next.routeSignature;
    }
    return (
      prev.descriptor === next.descriptor &&
      prev.isFocused === next.isFocused &&
      prev.isVisibleLayer === next.isVisibleLayer &&
      prev.routeSignature === next.routeSignature &&
      prev.sceneBackgroundColor === next.sceneBackgroundColor
    );
  }
);

const FrozenSceneBody = memo(
  function FrozenSceneBody({
    descriptor,
  }: {
    descriptor: FastSceneSlotProps['descriptor'];
    shouldUpdate: boolean;
    routeSignature: string;
  }) {
    return <>{descriptor.render()}</>;
  },
  (prev, next) => {
    // Never reconcile background/exiting scenes during blur or background residency
    if (!next.shouldUpdate) return true;
    return (
      prev.descriptor === next.descriptor &&
      prev.routeSignature === next.routeSignature &&
      prev.shouldUpdate === next.shouldUpdate
    );
  }
);

type FastAppNavigatorExtraProps = {
  sceneBackgroundColor?: string;
  tabBar?: () => React.ReactNode;
};

type FastAppNavigatorCreateProps = {
  tabHistory: Array<{ type?: string; key: string; name?: string }>;
  goBack: () => void;
};

type FastAppNavigatorContentProps = NavigatorContentProps<
  FastAppScreenOptions,
  Record<string, never>,
  FastAppNavigatorExtraProps,
  FastAppNavigatorCreateProps
>;

function FastAppNavigatorContent({
  state,
  descriptors,
  sceneBackgroundColor,
  tabBar,
  tabHistory,
  goBack,
}: FastAppNavigatorContentProps) {
  // Reconcile deep-linked tab history inside standard NavigationContent context
  unstable_useReconcileTabHistory();

  const themeCanvasColor = useThemeColor('canvas');
  const resolvedCanvasColor = sceneBackgroundColor ?? themeCanvasColor;
  const reduceMotion = useReducedMotion();
  const { width: windowWidth } = useWindowDimensions();

  const routes = state.routes;
  const focusedRoute = routes[state.index];
  const focusedKey = focusedRoute?.key ?? '';
  const focusedName = focusedRoute?.name ?? '';
  const focusedParamsSig = serializeParams(focusedRoute?.params);
  const focusedRouteSig = `${focusedKey}:${focusedParamsSig}`;

  const historyLen = tabHistory.length > 0 ? tabHistory.length : 1;
  const previousHistoryEntry = tabHistory.length > 1 ? tabHistory[tabHistory.length - 2] : undefined;
  const backPreviewCandidateKey = previousHistoryEntry?.key ?? '';

  // Bounded warm LRU cache + active outgoing key during transitions
  const [warmKeys, setWarmKeys] = useState<string[]>(() => (focusedKey ? [focusedKey] : []));
  const [outgoingKey, setOutgoingKey] = useState<string>('');
  const [backPreviewKey, setBackPreviewKey] = useState<string>('');

  const warmOrderRef = useRef<string[]>(focusedKey ? [focusedKey] : []);
  const prevStateRef = useRef({
    key: focusedKey,
    name: focusedName,
    historyLen,
    paramsSig: focusedParamsSig,
  });
  const transitionTokenRef = useRef(0);
  const pendingRafRef = useRef<number | null>(null);
  const skipNextTransitionRef = useRef(false);
  const pendingSwipePopRef = useRef(false);

  // Reanimated 4 UI-thread shared values
  const screenWidthSV = useSharedValue(windowWidth > 0 ? windowWidth : 390);
  const incomingKeySV = useSharedValue(focusedKey);
  const outgoingKeySV = useSharedValue('');
  const backPreviewKeySV = useSharedValue('');
  const progress = useSharedValue(1);
  const gestureFraction = useSharedValue(0);
  const activeKindSV = useSharedValue(KIND_NONE);
  const tabDirSV = useSharedValue(1);

  useEffect(() => {
    if (windowWidth > 0) {
      screenWidthSV.set(windowWidth);
    }
  }, [windowWidth, screenWidthSV]);

  // Keep LRU cache updated synchronously when focusedKey changes
  useEffect(() => {
    if (!focusedKey) return;
    const prev = warmOrderRef.current.filter((k) => k !== focusedKey);
    prev.push(focusedKey);

    if (prev.length > MAX_WARM_SCENES) {
      const protectedKeys = new Set<string>([focusedKey]);
      if (outgoingKey) protectedKeys.add(outgoingKey);
      if (backPreviewCandidateKey) protectedKeys.add(backPreviewCandidateKey);
      const dashboardRoute = routes.find((r) => r.name === 'dashboard');
      if (dashboardRoute) protectedKeys.add(dashboardRoute.key);

      const pruned: string[] = [];
      for (const k of prev) {
        const overflow = prev.length - pruned.length - MAX_WARM_SCENES;
        if (overflow > 0 && !protectedKeys.has(k)) {
          continue;
        }
        pruned.push(k);
      }
      warmOrderRef.current = pruned;
    } else {
      warmOrderRef.current = prev;
    }

    // Ensure every key still exists in current navigator state
    const validKeySet = new Set(routes.map((r) => r.key));
    const cleaned = warmOrderRef.current.filter((k) => validKeySet.has(k));
    if (!cleaned.includes(focusedKey) && validKeySet.has(focusedKey)) {
      cleaned.push(focusedKey);
    }
    warmOrderRef.current = cleaned;
    setWarmKeys((prevKeys) =>
      prevKeys.length === cleaned.length && prevKeys.every((k, idx) => k === cleaned[idx])
        ? prevKeys
        : cleaned
    );
  }, [focusedKey, outgoingKey, backPreviewCandidateKey, routes]);

  const finalizeTransition = useCallback(
    (token: number) => {
      if (token !== transitionTokenRef.current) return;
      outgoingKeySV.set('');
      activeKindSV.set(KIND_NONE);
      setOutgoingKey('');
    },
    [outgoingKeySV, activeKindSV]
  );

  useEffect(() => {
    return () => {
      if (pendingRafRef.current !== null) {
        cancelAnimationFrame(pendingRafRef.current);
        pendingRafRef.current = null;
      }
    };
  }, []);

  // Trigger UI-thread transition before paint whenever focused route changes
  useLayoutEffect(() => {
    if (!focusedKey) return;

    const prev = prevStateRef.current;
    if (prev.key === focusedKey) {
      if (prev.paramsSig !== focusedParamsSig) {
        showScrollChrome();
      }
      prevStateRef.current = {
        key: focusedKey,
        name: focusedName,
        historyLen,
        paramsSig: focusedParamsSig,
      };
      return;
    }

    const prevKey = prev.key;
    const prevName = prev.name;
    const prevHistLen = prev.historyLen;

    // Ensure header and bottom navbar immediately reveal on every route switch
    showScrollChrome();

    if (pendingRafRef.current !== null) {
      cancelAnimationFrame(pendingRafRef.current);
      pendingRafRef.current = null;
    }

    // Check before warmOrderRef mutates in useEffect: cold first-time mounts wait 1 rAF
    // for Fabric host commit so timing frames don't burn while JS constructs the new screen.
    const wasTargetWarm = warmOrderRef.current.includes(focusedKey);

    prevStateRef.current = {
      key: focusedKey,
      name: focusedName,
      historyLen,
      paramsSig: focusedParamsSig,
    };

    // Only keep backPreviewKey if that route is already warm in memory
    const warmSet = new Set(warmOrderRef.current);
    const resolvedBackPreview =
      backPreviewCandidateKey &&
      backPreviewCandidateKey !== focusedKey &&
      warmSet.has(backPreviewCandidateKey)
        ? backPreviewCandidateKey
        : '';
    backPreviewKeySV.set(resolvedBackPreview);
    setBackPreviewKey(resolvedBackPreview);

    const token = ++transitionTokenRef.current;

    if (skipNextTransitionRef.current || reduceMotion) {
      skipNextTransitionRef.current = false;
      pendingSwipePopRef.current = false;
      cancelAnimation(progress);
      cancelAnimation(gestureFraction);
      gestureFraction.set(0);
      incomingKeySV.set(focusedKey);
      outgoingKeySV.set('');
      activeKindSV.set(KIND_NONE);
      progress.set(1);
      setOutgoingKey('');
      return;
    }

    const nextOpts = (descriptors[focusedKey]?.options ?? {}) as FastAppScreenOptions;
    const prevOpts = (descriptors[prevKey]?.options ?? {}) as FastAppScreenOptions;

    if (nextOpts.transition === 'none') {
      cancelAnimation(progress);
      incomingKeySV.set(focusedKey);
      outgoingKeySV.set('');
      activeKindSV.set(KIND_NONE);
      progress.set(1);
      setOutgoingKey('');
      return;
    }

    const prevOrder = PEER_ROUTE_INDEX.get(prevName) ?? -1;
    const nextOrder = PEER_ROUTE_INDEX.get(focusedName) ?? -1;
    const prevDepth = getRouteHierarchyDepth(prevName);
    const nextDepth = getRouteHierarchyDepth(focusedName);
    const isHistoryPop = historyLen < prevHistLen;

    let kind = KIND_TAB;
    let direction = 1;
    let durationMs: number = FAST_TRANSITION_SPEC.tab.durationMs;

    if (isHistoryPop) {
      if (prevOrder >= 0 && nextOrder >= 0) {
        kind = KIND_TAB;
        direction = nextOrder >= prevOrder ? 1 : -1;
        durationMs = nextOpts.durationMs ?? FAST_TRANSITION_SPEC.tab.durationMs;
      } else {
        kind = KIND_POP;
        durationMs = prevOpts.durationMs ?? FAST_TRANSITION_SPEC.push.durationMs - 20;
      }
    } else if (
      nextOpts.transition === 'push' ||
      isHierarchicalParent(prevName, focusedName) ||
      nextDepth > prevDepth
    ) {
      kind = KIND_PUSH;
      durationMs = nextOpts.durationMs ?? FAST_TRANSITION_SPEC.push.durationMs;
    } else if (
      isHierarchicalParent(focusedName, prevName) ||
      nextDepth < prevDepth
    ) {
      kind = KIND_POP;
      durationMs = prevOpts.durationMs ?? FAST_TRANSITION_SPEC.push.durationMs - 20;
    } else {
      kind = KIND_TAB;
      direction =
        prevOrder >= 0 && nextOrder >= 0 && prevOrder !== nextOrder
          ? nextOrder > prevOrder
            ? 1
            : -1
          : 1;
      durationMs = nextOpts.durationMs ?? FAST_TRANSITION_SPEC.tab.durationMs;
    }

    cancelAnimation(progress);
    cancelAnimation(gestureFraction);
    gestureFraction.set(0);

    setOutgoingKey(prevKey);
    incomingKeySV.set(focusedKey);
    outgoingKeySV.set(prevKey);
    activeKindSV.set(kind);
    tabDirSV.set(direction);
    progress.set(0);

    const startTiming = () => {
      if (token !== transitionTokenRef.current) return;
      progress.set(
        withTiming(
          1,
          {
            duration: durationMs,
            easing: TRANSITION_EASING,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            'worklet';
            if (finished) {
              scheduleOnRN(finalizeTransition, token);
            }
          }
        )
      );
    };

    if (wasTargetWarm) {
      startTiming();
    } else {
      pendingRafRef.current = requestAnimationFrame(() => {
        pendingRafRef.current = null;
        startTiming();
      });
    }
  }, [
    focusedKey,
    focusedName,
    focusedParamsSig,
    historyLen,
    backPreviewCandidateKey,
    descriptors,
    reduceMotion,
    progress,
    gestureFraction,
    incomingKeySV,
    outgoingKeySV,
    backPreviewKeySV,
    activeKindSV,
    tabDirSV,
    finalizeTransition,
  ]);

  // Keep back preview warm for swipe-back
  useLayoutEffect(() => {
    const warmSet = new Set(warmOrderRef.current);
    const resolvedBackPreview =
      backPreviewCandidateKey &&
      backPreviewCandidateKey !== focusedKey &&
      warmSet.has(backPreviewCandidateKey)
        ? backPreviewCandidateKey
        : '';
    backPreviewKeySV.set(resolvedBackPreview);
    setBackPreviewKey(resolvedBackPreview);
  }, [backPreviewCandidateKey, focusedKey, backPreviewKeySV]);

  const focusedOptions = (descriptors[focusedKey]?.options ?? {}) as FastAppScreenOptions;
  const canSwipeBack =
    Platform.OS !== 'web' &&
    !reduceMotion &&
    historyLen > 1 &&
    focusedOptions.gestureEnabled !== false;

  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;

  const commitSwipeBack = useCallback(() => {
    if (pendingSwipePopRef.current) return;
    pendingSwipePopRef.current = true;
    skipNextTransitionRef.current = true;
    goBackRef.current();
    // Safety recovery if navigation back was intercepted (e.g., usePreventRemove)
    setTimeout(() => {
      if (pendingSwipePopRef.current) {
        pendingSwipePopRef.current = false;
        skipNextTransitionRef.current = false;
        gestureFraction.set(
          withTiming(0, {
            duration: 140,
            easing: TRANSITION_EASING,
            reduceMotion: ReduceMotion.System,
          })
        );
      }
    }, 160);
  }, [gestureFraction]);

  const edgeSwipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(canSwipeBack)
        .activeOffsetX(10)
        .failOffsetY([-18, 18])
        .onUpdate((e) => {
          'worklet';
          const w = Math.max(1, screenWidthSV.get());
          const frac = Math.min(1, Math.max(0, e.translationX / w));
          gestureFraction.set(frac);
        })
        .onEnd((e) => {
          'worklet';
          const w = Math.max(1, screenWidthSV.get());
          const frac = Math.min(1, Math.max(0, e.translationX / w));
          const shouldPop =
            frac >= FAST_TRANSITION_SPEC.gesturePopDistanceRatio ||
            e.velocityX >= FAST_TRANSITION_SPEC.gesturePopVelocityThreshold;

          if (shouldPop) {
            gestureFraction.set(
              withTiming(
                1,
                {
                  duration: 135,
                  easing: TRANSITION_EASING,
                  reduceMotion: ReduceMotion.System,
                },
                (finished) => {
                  'worklet';
                  if (finished) {
                    scheduleOnRN(commitSwipeBack);
                  }
                }
              )
            );
          } else {
            gestureFraction.set(
              withTiming(0, {
                duration: 150,
                easing: TRANSITION_EASING,
                reduceMotion: ReduceMotion.System,
              })
            );
          }
        })
        .onFinalize(() => {
          'worklet';
          if (gestureFraction.get() > 0 && gestureFraction.get() < 0.02) {
            gestureFraction.set(0);
          }
        }),
    [canSwipeBack, screenWidthSV, gestureFraction, commitSwipeBack]
  );

  // Merge focusedKey + warmKeys + outgoingKey safely in stable render order
  const keysToRender = useMemo(() => {
    const validSet = new Set<string>(warmKeys);
    if (focusedKey) validSet.add(focusedKey);
    if (outgoingKey) validSet.add(outgoingKey);
    return routes.filter((r) => validSet.has(r.key));
  }, [routes, warmKeys, focusedKey, outgoingKey]);

  return (
    <View style={[styles.root, { backgroundColor: resolvedCanvasColor }]}>
      <View style={styles.sceneViewport}>
        {keysToRender.map((route) => {
          const descriptor = descriptors[route.key];
          if (!descriptor) return null;

          const isFocused = route.key === focusedKey;
          const isOutgoing = route.key === outgoingKey;
          const isBackPreview = route.key === backPreviewKey;
          const isVisibleLayer = isFocused || isOutgoing || isBackPreview;
          const routeSig = isFocused ? focusedRouteSig : `${route.key}:${serializeParams(route.params)}`;

          return (
            <FastSceneSlot
              key={route.key}
              routeKey={route.key}
              descriptor={descriptor}
              isFocused={isFocused}
              isVisibleLayer={isVisibleLayer}
              routeSignature={routeSig}
              incomingKeySV={incomingKeySV}
              outgoingKeySV={outgoingKeySV}
              backPreviewKeySV={backPreviewKeySV}
              progress={progress}
              gestureFraction={gestureFraction}
              activeKindSV={activeKindSV}
              tabDirSV={tabDirSV}
              screenWidthSV={screenWidthSV}
              sceneBackgroundColor={resolvedCanvasColor}
            />
          );
        })}

        {canSwipeBack && (
          <GestureDetector gesture={edgeSwipeGesture}>
            <View style={styles.edgeSwipeHitTarget} />
          </GestureDetector>
        )}
      </View>

      {tabBar ? tabBar() : null}
    </View>
  );
}

/**
 * Integrated with Expo Router via `createStandardRouterNavigator` so `NavigationContent`
 * always renders in the same render phase as `useNavigationBuilder` (never inside a child
 * component whose local `useState`/`useEffect` re-renders independently).
 */
export const FastAppNavigator = createStandardRouterNavigator(
  FastAppNavigatorContent,
  TabRouter as unknown as RouterFactory<
    TabNavigationState<Record<string, object | undefined>>,
    NavigationAction,
    TabRouterOptions
  >,
  {
    activityDefaultThreshold: 2,
    createProps: ({ state, navigation }): FastAppNavigatorCreateProps => ({
      tabHistory: state.history ?? [],
      goBack: () => navigation.goBack(),
    }),
  }
);

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  sceneViewport: {
    flex: 1,
    overflow: 'hidden',
  },
  sceneContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  edgeSwipeHitTarget: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: FAST_TRANSITION_SPEC.edgeHitWidth,
    zIndex: 50,
  },
});

export default FastAppNavigator;

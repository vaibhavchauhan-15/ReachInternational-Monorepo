/**
 * ReachInternational Mobile — UI-Thread Container Transform / Origin-Morph v2
 *
 * Implements Apple/Material Container Transform on Reanimated 4 + Worklets:
 * 1. Zero-bridge-lag live measurement: `useMorphOrigin()` attaches a Reanimated
 *    `animatedRef` and measures window bounds on the UI thread via `measure()`
 *    both at tap time and again when closing.
 * 2. Off-screen close safety: if the trigger scrolled off screen (>80% outside viewport)
 *    or unmounted by close time, closes with a crisp 150ms fade and restores trigger.
 * 3. 3-Layer Clipped Container Stage: outer clipped shell animates bounds & radius
 *    with `elevation: 0` during travel while inner panel content stays locked to
 *    resting target size (zero Yoga child reflows per frame) with Ghost -> Content crossfade.
 * 4. Interruptible single shared progress (`0 <-> 1`): rapid taps reverse cleanly from
 *    exact current progress instead of restarting; trigger opacity is always restored.
 * 5. Full viewport, rotation, split-screen, safe-area & keyboard awareness via
 *    `computeSafePopoverFrame` + `Keyboard` + `useWindowDimensions`.
 *
 * Strict Invariants:
 * - Zero raw typography properties in StyleSheet.create
 * - Zero dependency arrays on `useAnimatedStyle`
 * - Compiler-safe Reanimated 4 `.get()` / `.set()`
 * - `scheduleOnRN` / `scheduleOnUI` from `react-native-worklets`
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  ReduceMotion,
  cancelAnimation,
  interpolateColor,
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { morphMotion, radiusNumeric } from '@reachinternational/design-tokens';
import {
  computeContainerMorphAnchor,
  computeSafePopoverFrame,
  isValidMorphRect,
  type MorphOriginRect,
} from '@reachinternational/utils';
import { useReducedMotion } from '../../lib/preferences/useReducedMotion';
import { MotionCollapsible } from './MotionCollapsible';

// ---------------------------------------------------------------------------
// Types & Source Visibility Safety Registry
// ---------------------------------------------------------------------------

export interface MeasurableMorphNode {
  measureInWindow?: (
    callback: (x: number, y: number, width: number, height: number) => void
  ) => void;
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
}

export interface MorphPressEvent {
  currentTarget?: unknown;
  nativeEvent?: { pageX?: number; pageY?: number };
  clientX?: number;
  clientY?: number;
}

export type AnimatedMorphView = React.ComponentRef<typeof Animated.View>;
export type MorphAnimatedViewRef = AnimatedRef<AnimatedMorphView>;
export type MorphAnimatedStyle = React.ComponentProps<typeof Animated.View>['style'];

export interface MorphOriginHandle {
  /** Snapshot rect at capture time */
  rect: MorphOriginRect;
  /** Optional x/y center coordinates for ThemeTransitionOrigin compatibility */
  x?: number;
  y?: number;
  /** Optional glyph/icon node shown as Frame 0 trigger ghost inside expanding shell */
  ghostIcon?: React.ReactNode;
  /** Optional UI-thread AnimatedRef for zero-bridge Reanimated `measure()` on open & close */
  animatedRef?: MorphAnimatedViewRef;
  /** Trigger opacity SharedValue (hidden while shell covers it, ALWAYS restored on close/interrupt) */
  sourceOpacitySV?: SharedValue<number>;
  /** Legacy ref fallback */
  triggerRef?: React.RefObject<MeasurableMorphNode | null>;
  /** Fallback persistent ref when primary trigger unmounts (e.g., menu item -> header 3-dot button) */
  fallbackRef?: React.RefObject<MeasurableMorphNode | null>;
  /** Fallback AnimatedRef when primary trigger unmounts */
  fallbackAnimatedRef?: MorphAnimatedViewRef;
  fallbackSourceOpacitySV?: SharedValue<number>;
}

export type MorphOriginSource = MorphOriginHandle | MorphOriginRect;

const activeHiddenSourceSVs = new Set<SharedValue<number>>();

export function hideMorphSourceSV(sv: SharedValue<number> | null | undefined): void {
  if (!sv) return;
  activeHiddenSourceSVs.add(sv);
  cancelAnimation(sv);
  sv.set(0);
}

export function restoreMorphSourceSV(sv: SharedValue<number> | null | undefined): void {
  if (!sv) return;
  activeHiddenSourceSVs.delete(sv);
  cancelAnimation(sv);
  sv.set(1);
}

export const hideNativeMorphSource = hideMorphSourceSV;
export const restoreNativeMorphSource = restoreMorphSourceSV;

export function restoreMorphOriginSources(
  origin: MorphOriginSource | null | undefined
): void {
  if (!origin || !isMorphOriginHandle(origin)) return;
  restoreMorphSourceSV(origin.sourceOpacitySV);
  restoreMorphSourceSV(origin.fallbackSourceOpacitySV);
}

export function restoreAllMorphSourceSVs(): void {
  activeHiddenSourceSVs.forEach((sv) => {
    try {
      cancelAnimation(sv);
      sv.set(1);
    } catch {
      // Ignore disposed shared values after fast navigation unmounts
    }
  });
  activeHiddenSourceSVs.clear();
}

// ---------------------------------------------------------------------------
// Worklet & Measurement Helpers
// ---------------------------------------------------------------------------

function isMeasurableMorphNode(value: unknown): value is MeasurableMorphNode {
  return Boolean(
    value &&
      typeof value === 'object' &&
      ('measureInWindow' in value || 'getBoundingClientRect' in value)
  );
}

export function isMorphOriginHandle(
  source: MorphOriginSource | null | undefined
): source is MorphOriginHandle {
  return Boolean(source && typeof source === 'object' && 'rect' in source);
}

export function extractMorphOriginRect(
  source: MorphOriginSource | null | undefined
): MorphOriginRect | null {
  if (!source) return null;
  if (isMorphOriginHandle(source)) {
    return isValidMorphRect(source.rect) ? source.rect : null;
  }
  return isValidMorphRect(source) ? source : null;
}

/**
 * UI-thread worklet check ensuring a trigger has at least 20% area inside current window
 * bounds before animating a close transform toward it (otherwise fade gracefully).
 */
export function isMorphOriginInViewportWorklet(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number
): boolean {
  'worklet';
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return false;
  }

  const interLeft = Math.max(0, x);
  const interTop = Math.max(0, y);
  const interRight = Math.min(viewportWidth, x + width);
  const interBottom = Math.min(viewportHeight, y + height);

  if (interRight <= interLeft || interBottom <= interTop) {
    return false;
  }

  const visibleArea = (interRight - interLeft) * (interBottom - interTop);
  const totalArea = width * height;
  return visibleArea / totalArea >= 0.2;
}

function clampWorklet(v: number, min: number, max: number): number {
  'worklet';
  return v < min ? min : v > max ? max : v;
}

function lerpWorklet(a: number, b: number, t: number): number {
  'worklet';
  return a + (b - a) * t;
}

/**
 * Measures a React Native node in window coordinates.
 * Resolves synchronously on Web and via `measureInWindow` fallback on native.
 */
export function measureViewInWindow(
  node: MeasurableMorphNode | null | undefined,
  callback: (rect: MorphOriginRect | null) => void,
  borderRadius = 12
): void {
  if (!node) {
    callback(null);
    return;
  }

  if (Platform.OS === 'web' && typeof node.getBoundingClientRect === 'function') {
    const domRect = node.getBoundingClientRect();
    if (domRect && domRect.width > 0 && domRect.height > 0) {
      callback({
        x: Math.round(domRect.left * 100) / 100,
        y: Math.round(domRect.top * 100) / 100,
        width: Math.round(domRect.width * 100) / 100,
        height: Math.round(domRect.height * 100) / 100,
        borderRadius,
      });
      return;
    }
  }

  if (typeof node.measureInWindow === 'function') {
    try {
      node.measureInWindow((x, y, width, height) => {
        if (
          typeof width === 'number' &&
          typeof height === 'number' &&
          width > 0 &&
          height > 0
        ) {
          callback({
            x: Math.round(x * 100) / 100,
            y: Math.round(y * 100) / 100,
            width: Math.round(width * 100) / 100,
            height: Math.round(height * 100) / 100,
            borderRadius,
          });
          return;
        }
        callback(null);
      });
      return;
    } catch {
      callback(null);
      return;
    }
  }

  callback(null);
}

/**
 * Measures any node immediately using UI-thread Reanimated `measure(animatedRef)` on
 * native Fabric (zero bridge roundtrip to UIManager) or synchronous DOM rect on Web.
 */
export function measureAnimatedNodeInWindow(
  animatedRef: MorphAnimatedViewRef | null | undefined,
  callback: (rect: MorphOriginRect | null) => void,
  borderRadius = 12
): void {
  if (!animatedRef) {
    callback(null);
    return;
  }

  if (Platform.OS === 'web') {
    const current = animatedRef.current as unknown as MeasurableMorphNode | null;
    measureViewInWindow(current, callback, borderRadius);
    return;
  }

  const report = (
    pageX: number,
    pageY: number,
    width: number,
    height: number,
    ok: boolean
  ) => {
    if (!ok || width <= 0 || height <= 0) {
      const current = animatedRef.current as unknown as MeasurableMorphNode | null;
      if (current) {
        measureViewInWindow(current, callback, borderRadius);
      } else {
        callback(null);
      }
      return;
    }
    callback({
      x: Math.round(pageX * 100) / 100,
      y: Math.round(pageY * 100) / 100,
      width: Math.round(width * 100) / 100,
      height: Math.round(height * 100) / 100,
      borderRadius,
    });
  };

  scheduleOnUI(() => {
    'worklet';
    const measured = measure(animatedRef);
    if (measured && measured.width > 0 && measured.height > 0) {
      scheduleOnRN(
        report,
        measured.pageX,
        measured.pageY,
        measured.width,
        measured.height,
        true
      );
    } else {
      scheduleOnRN(report, 0, 0, 0, 0, false);
    }
  });
}

/**
 * Captures origin coordinates from a Pressable event or View node (sync/async).
 */
export function measureMorphOrigin(
  eventOrNode?: MorphPressEvent | MeasurableMorphNode | null,
  onReady?: (rect: MorphOriginRect | null) => void,
  borderRadius = 12
): MorphOriginRect | null {
  if (!eventOrNode) {
    onReady?.(null);
    return null;
  }

  if (isMeasurableMorphNode(eventOrNode)) {
    let syncRect: MorphOriginRect | null = null;
    measureViewInWindow(
      eventOrNode,
      (measured) => {
        syncRect = measured;
        onReady?.(measured);
      },
      borderRadius
    );
    return syncRect;
  }

  const target = eventOrNode.currentTarget;
  if (isMeasurableMorphNode(target)) {
    let syncRect: MorphOriginRect | null = null;
    measureViewInWindow(
      target,
      (measured) => {
        syncRect = measured;
        if (measured) {
          onReady?.(measured);
          return;
        }
        const px = eventOrNode.nativeEvent?.pageX ?? eventOrNode.clientX;
        const py = eventOrNode.nativeEvent?.pageY ?? eventOrNode.clientY;
        if (typeof px === 'number' && typeof py === 'number') {
          onReady?.({
            x: Math.round((px - 22) * 100) / 100,
            y: Math.round((py - 22) * 100) / 100,
            width: 44,
            height: 44,
            borderRadius,
          });
        } else {
          onReady?.(null);
        }
      },
      borderRadius
    );
    return syncRect;
  }

  const px = eventOrNode.nativeEvent?.pageX ?? eventOrNode.clientX;
  const py = eventOrNode.nativeEvent?.pageY ?? eventOrNode.clientY;
  if (typeof px === 'number' && typeof py === 'number') {
    const pointRect: MorphOriginRect = {
      x: Math.round((px - 22) * 100) / 100,
      y: Math.round((py - 22) * 100) / 100,
      width: 44,
      height: 44,
      borderRadius,
    };
    onReady?.(pointRect);
    return pointRect;
  }

  onReady?.(null);
  return null;
}

/**
 * Re-measures live trigger position before closing so scrolled/rotated targets stay exact.
 * Pass `allowSnapshotFallback = false` on close when an off-screen/unmounted source should
 * gracefully trigger fade dismissal instead of closing to stale tap coordinates.
 */
export function resolveNativeMorphOrigin(
  source: MorphOriginSource | null | undefined,
  callback: (rect: MorphOriginRect | null) => void,
  allowSnapshotFallback = true
): void {
  if (!source) {
    callback(null);
    return;
  }

  if (!isMorphOriginHandle(source)) {
    callback(allowSnapshotFallback && isValidMorphRect(source) ? source : null);
    return;
  }

  const radius = source.rect.borderRadius ?? 12;
  const fallbackSnapshot = allowSnapshotFallback ? extractMorphOriginRect(source) : null;

  const tryFallback = () => {
    if (source.fallbackAnimatedRef) {
      measureAnimatedNodeInWindow(
        source.fallbackAnimatedRef,
        (fbLive) => callback(fbLive ?? fallbackSnapshot),
        radius
      );
      return;
    }
    if (source.fallbackRef?.current) {
      measureViewInWindow(
        source.fallbackRef.current,
        (fbLive) => callback(fbLive ?? fallbackSnapshot),
        radius
      );
      return;
    }
    callback(fallbackSnapshot);
  };

  if (source.animatedRef) {
    measureAnimatedNodeInWindow(
      source.animatedRef,
      (live) => {
        if (live) {
          callback(live);
          return;
        }
        tryFallback();
      },
      radius
    );
    return;
  }

  if (source.triggerRef?.current) {
    measureViewInWindow(
      source.triggerRef.current,
      (liveRect) => {
        if (liveRect) {
          callback(liveRect);
          return;
        }
        tryFallback();
      },
      radius
    );
    return;
  }

  tryFallback();
}

// ---------------------------------------------------------------------------
// 1. Trigger Origin Hook (`useMorphOrigin`)
// ---------------------------------------------------------------------------

/**
 * Provides a UI-thread `animatedRef`, `sourceOpacitySV`, `sourceAnimatedStyle`,
 * pre-warm (`onPressIn`), and live tap-time `captureOrigin` for any trigger element.
 */
export function useMorphOrigin(options?: {
  borderRadius?: number;
  ghostLabel?: string;
  ghostIcon?: React.ReactNode;
}) {
  const animatedRef = useAnimatedRef<AnimatedMorphView>();
  const sourceOpacitySV = useSharedValue(1);
  const cachedRectRef = useRef<MorphOriginRect | null>(null);
  const [origin, setOrigin] = useState<MorphOriginHandle | null>(null);
  const borderRadius = options?.borderRadius ?? radiusNumeric.md;
  const ghostLabel = options?.ghostLabel;
  const ghostIcon = options?.ghostIcon;

  const sourceAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: sourceOpacitySV.get(),
    };
  });

  // Safety invariant: unconditionally restore button opacity if parent unmounts
  useEffect(() => {
    return () => {
      restoreMorphSourceSV(sourceOpacitySV);
    };
  }, [sourceOpacitySV]);

  const enrichRect = useCallback(
    (rect: MorphOriginRect | null): MorphOriginRect | null => {
      if (!rect) return null;
      return ghostLabel ? { ...rect, ghostLabel } : rect;
    },
    [ghostLabel]
  );

  const onPressIn = useCallback(() => {
    measureAnimatedNodeInWindow(
      animatedRef,
      (rect) => {
        if (rect) cachedRectRef.current = enrichRect(rect);
      },
      borderRadius
    );
  }, [animatedRef, borderRadius, enrichRect]);

  const captureOrigin = useCallback(
    (
      eventOrFallbackRect?: MorphPressEvent | MorphOriginRect | null,
      onReady?: (handle: MorphOriginHandle) => void
    ): MorphOriginHandle => {
      const makeHandle = (rect: MorphOriginRect): MorphOriginHandle => ({
        rect,
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
        ghostIcon,
        animatedRef,
        sourceOpacitySV,
      });

      if (isValidMorphRect(eventOrFallbackRect as MorphOriginRect)) {
        const direct = enrichRect(eventOrFallbackRect as MorphOriginRect)!;
        cachedRectRef.current = direct;
        const handle = makeHandle(direct);
        setOrigin(handle);
        onReady?.(handle);
        return handle;
      }

      // Synchronous Web path
      if (Platform.OS === 'web' && animatedRef.current) {
        let syncHandle: MorphOriginHandle | null = null;
        measureViewInWindow(
          animatedRef.current as unknown as MeasurableMorphNode,
          (rect) => {
            if (rect) {
              const enriched = enrichRect(rect)!;
              cachedRectRef.current = enriched;
              syncHandle = makeHandle(enriched);
            }
          },
          borderRadius
        );
        if (syncHandle) {
          setOrigin(syncHandle);
          onReady?.(syncHandle);
          return syncHandle;
        }
      }

      if (onReady) {
        measureAnimatedNodeInWindow(
          animatedRef,
          (rect) => {
            const resolved =
              enrichRect(rect) ??
              cachedRectRef.current ??
              measureMorphOrigin(
                eventOrFallbackRect as MorphPressEvent,
                undefined,
                borderRadius
              ) ?? {
                x: 0,
                y: 0,
                width: 44,
                height: 44,
                borderRadius,
                ghostLabel,
              };
            cachedRectRef.current = resolved;
            const handle = makeHandle(resolved);
            setOrigin(handle);
            onReady(handle);
          },
          borderRadius
        );
      } else {
        measureAnimatedNodeInWindow(
          animatedRef,
          (rect) => {
            if (rect) {
              const enriched = enrichRect(rect)!;
              cachedRectRef.current = enriched;
              setOrigin(makeHandle(enriched));
            }
          },
          borderRadius
        );
      }

      const immediateRect =
        cachedRectRef.current ??
        measureMorphOrigin(eventOrFallbackRect as MorphPressEvent, undefined, borderRadius) ?? {
          x: 0,
          y: 0,
          width: 44,
          height: 44,
          borderRadius,
          ghostLabel,
        };
      const immediateHandle = makeHandle(immediateRect);
      setOrigin(immediateHandle);
      return immediateHandle;
    },
    [animatedRef, borderRadius, enrichRect, ghostIcon, ghostLabel, sourceOpacitySV]
  );

  return {
    origin,
    animatedRef,
    triggerRef: animatedRef,
    sourceOpacitySV,
    sourceAnimatedStyle,
    onPressIn,
    captureOrigin,
  };
}

// ---------------------------------------------------------------------------
// 2. Popover / Anchored Menu Container Transform v2
// ---------------------------------------------------------------------------

export interface UseMorphPopoverMotionOptions {
  /** Direct trigger AnimatedRef (preferred — zero-bridge UI-thread `measure()`) */
  anchorAnimatedRef?: MorphAnimatedViewRef;
  /** Optional trigger `sourceOpacitySV` hidden while popover is open */
  anchorSourceOpacitySV?: SharedValue<number>;
  /** Legacy View ref fallback */
  anchorRef?: React.RefObject<MeasurableMorphNode | null>;
  origin?: MorphOriginSource | null;
  desiredWidth?: number;
  estimatedHeight?: number;
  preferredPlacement?:
    | 'bottom-right'
    | 'bottom-left'
    | 'bottom-center'
    | 'top-right'
    | 'top-left'
    | 'top-center'
    | 'auto';
  align?: 'left' | 'right' | 'center';
  autoFlip?: boolean;
  offsetPx?: number;
  backgroundColor?: string;
  borderColor?: string;
  targetBorderRadius?: number;
}

export function useMorphPopoverMotion(
  open: boolean,
  options: UseMorphPopoverMotionOptions = {}
) {
  const {
    anchorAnimatedRef,
    anchorSourceOpacitySV,
    anchorRef,
    origin,
    desiredWidth = 236,
    estimatedHeight = 200,
    preferredPlacement = 'bottom-right',
    align,
    autoFlip,
    offsetPx = morphMotion.popover.offsetPx,
    backgroundColor = '#ffffff',
    borderColor = '#ebebeb',
    targetBorderRadius = morphMotion.popover.targetBorderRadius,
  } = options;

  const isReduced = useReducedMotion();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [mounted, setMounted] = useState(open);
  const portalRootRef = useAnimatedRef<AnimatedMorphView>();
  const popoverRef = useRef<AnimatedMorphView | null>(null);
  const portalWinOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const isOpenRef = useRef(open);
  isOpenRef.current = open;
  const openTokenRef = useRef(0);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTriggerRectRef = useRef<MorphOriginRect | null>(null);
  const pendingContentHeightRef = useRef<number | null>(null);
  const layoutFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const progress = useSharedValue(open ? 1 : 0);
  const isAnimating = useSharedValue(0);
  const fadeMode = useSharedValue(0);
  const fadeOpacity = useSharedValue(open ? 1 : 0);
  const surfaceMeasured = useSharedValue(open ? 1 : 0);
  const isOpenSV = useSharedValue(open ? 1 : 0);

  const ox = useSharedValue(Math.max(16, winWidth - 52));
  const oy = useSharedValue(insets.top + 8);
  const ow = useSharedValue(34);
  const oh = useSharedValue(34);
  const orSV = useSharedValue(17);

  const tx = useSharedValue(Math.max(8, winWidth - desiredWidth - 16));
  const ty = useSharedValue(insets.top + 48);
  const tw = useSharedValue(Math.min(desiredWidth, Math.max(120, winWidth - 16)));
  const th = useSharedValue(estimatedHeight);
  const safeMaxHSV = useSharedValue(Math.max(120, winHeight - insets.top - insets.bottom - 24));
  const trSV = useSharedValue(targetBorderRadius);

  const anchorXSV = useSharedValue(1);
  const anchorYSV = useSharedValue(0);
  const bgSV = useSharedValue(backgroundColor);
  const borderSV = useSharedValue(borderColor);

  const latestTriggerRectRef = useRef<MorphOriginRect>({
    x: Math.max(16, winWidth - 52),
    y: insets.top + 8,
    width: 34,
    height: 34,
    borderRadius: 17,
  });

  useEffect(() => {
    trSV.set(targetBorderRadius);
    bgSV.set(backgroundColor);
    borderSV.set(borderColor);
  }, [targetBorderRadius, backgroundColor, borderColor, trSV, bgSV, borderSV]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subShow = Keyboard.addListener(showEvt, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const subHide = Keyboard.addListener(hideEvt, () => {
      setKeyboardHeight(0);
    });
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  const resolvedSourceOpacity =
    anchorSourceOpacitySV ??
    (isMorphOriginHandle(origin) ? origin.sourceOpacitySV : undefined);

  const restoreSourceOpacity = useCallback(() => {
    restoreMorphSourceSV(resolvedSourceOpacity);
  }, [resolvedSourceOpacity]);

  const hideSourceOpacity = useCallback(() => {
    hideMorphSourceSV(resolvedSourceOpacity);
  }, [resolvedSourceOpacity]);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
      if (layoutFallbackTimerRef.current) clearTimeout(layoutFallbackTimerRef.current);
      restoreMorphSourceSV(resolvedSourceOpacity);
    };
  }, [resolvedSourceOpacity]);

  const safeAvailHeight = Math.max(
    110,
    winHeight - insets.top - Math.max(insets.bottom, keyboardHeight) - 16
  );
  const maxContentHeight = Math.max(96, Math.min(360, safeAvailHeight - 38));

  const applySafeTargetGeometry = useCallback(
    (trigRect: MorphOriginRect, contentHeight: number) => {
      latestTriggerRectRef.current = trigRect;
      const safe = computeSafePopoverFrame(
        trigRect,
        desiredWidth,
        Math.max(64, contentHeight),
        winWidth,
        winHeight,
        {
          preferredPlacement,
          align,
          autoFlip,
          offsetPx,
          edgePadding: 8,
          insets: {
            top: insets.top,
            right: insets.right,
            bottom: Math.max(insets.bottom, keyboardHeight),
            left: insets.left,
          },
        }
      );

      ox.set(trigRect.x - portalWinOffsetRef.current.x);
      oy.set(trigRect.y - portalWinOffsetRef.current.y);
      ow.set(Math.max(1, trigRect.width));
      oh.set(Math.max(1, trigRect.height));
      orSV.set(trigRect.borderRadius ?? 12);

      tx.set(safe.x - portalWinOffsetRef.current.x);
      ty.set(safe.y - portalWinOffsetRef.current.y);
      tw.set(safe.width);
      th.set(safe.height);
      safeMaxHSV.set(safeAvailHeight);
      const anchor = computeContainerMorphAnchor(trigRect, {
        x: safe.x,
        y: safe.y,
        width: safe.width,
        height: safe.height,
      });
      anchorXSV.set(anchor.anchorX);
      anchorYSV.set(safe.placement === 'bottom' ? 0 : 1);
      surfaceMeasured.set(1);
      return safe;
    },
    [
      desiredWidth,
      winWidth,
      winHeight,
      preferredPlacement,
      align,
      autoFlip,
      offsetPx,
      insets.top,
      insets.right,
      insets.bottom,
      insets.left,
      keyboardHeight,
      safeAvailHeight,
      ox,
      oy,
      ow,
      oh,
      orSV,
      tx,
      ty,
      tw,
      th,
      safeMaxHSV,
      anchorXSV,
      anchorYSV,
      surfaceMeasured,
    ]
  );

  // Forward declarations resolved below
  const measureCurrentTrigger = useCallback(
    (allowSnapshotFallback: boolean, cb: (rect: MorphOriginRect | null) => void) => {
      const syncPortalOffsetAndDone = (trig: MorphOriginRect | null) => {
        if (portalRootRef.current) {
          measureAnimatedNodeInWindow(
            portalRootRef,
            (pRect) => {
              if (pRect) {
                portalWinOffsetRef.current = { x: pRect.x, y: pRect.y };
              }
              cb(trig);
            },
            0
          );
          return;
        }
        cb(trig);
      };

      const effectiveAnimRef =
        anchorAnimatedRef ??
        (isMorphOriginHandle(origin)
          ? origin.animatedRef ?? origin.fallbackAnimatedRef
          : undefined);

      const snapshotFallback = allowSnapshotFallback
        ? extractMorphOriginRect(origin) ?? latestTriggerRectRef.current
        : null;

      if (effectiveAnimRef) {
        measureAnimatedNodeInWindow(
          effectiveAnimRef,
          (r) => {
            if (r) {
              syncPortalOffsetAndDone(r);
            } else if (anchorRef?.current) {
              measureViewInWindow(anchorRef.current, syncPortalOffsetAndDone, 17);
            } else if (origin) {
              resolveNativeMorphOrigin(origin, syncPortalOffsetAndDone, allowSnapshotFallback);
            } else {
              syncPortalOffsetAndDone(snapshotFallback);
            }
          },
          17
        );
        return;
      }

      if (anchorRef?.current) {
        measureViewInWindow(
          anchorRef.current,
          (r) => syncPortalOffsetAndDone(r ?? snapshotFallback),
          17
        );
        return;
      }

      if (origin) {
        resolveNativeMorphOrigin(origin, syncPortalOffsetAndDone, allowSnapshotFallback);
        return;
      }

      syncPortalOffsetAndDone(snapshotFallback);
    },
    [anchorAnimatedRef, anchorRef, origin, portalRootRef]
  );

  // Re-measure anchor & re-clamp safely on rotation, resize, split-screen, or keyboard
  useEffect(() => {
    if (!mounted || !open || surfaceMeasured.get() === 0) return;
    measureCurrentTrigger(true, (freshTrig) => {
      if (!isOpenRef.current) return;
      const trigRect = freshTrig ?? latestTriggerRectRef.current;
      const h = th.get() > 0 ? th.get() : estimatedHeight;
      applySafeTargetGeometry(trigRect, h);
    });
  }, [
    mounted,
    open,
    winWidth,
    winHeight,
    insets.top,
    insets.bottom,
    insets.left,
    insets.right,
    keyboardHeight,
    measureCurrentTrigger,
    applySafeTargetGeometry,
    surfaceMeasured,
    th,
    estimatedHeight,
  ]);

  const finishClose = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (layoutFallbackTimerRef.current) {
      clearTimeout(layoutFallbackTimerRef.current);
      layoutFallbackTimerRef.current = null;
    }
    if (isOpenRef.current) return;
    pendingTriggerRectRef.current = null;
    pendingContentHeightRef.current = null;
    restoreSourceOpacity();
    isAnimating.set(0);
    surfaceMeasured.set(0);
    fadeMode.set(0);
    setMounted(false);
  }, [restoreSourceOpacity, isAnimating, surfaceMeasured, fadeMode]);

  const beginOpenSpring = useCallback(() => {
    if (!isOpenRef.current) return;
    cancelAnimation(progress);
    cancelAnimation(fadeOpacity);
    fadeMode.set(0);
    fadeOpacity.set(1);
    surfaceMeasured.set(1);

    if (isReduced) {
      isAnimating.set(0);
      progress.set(1);
      hideSourceOpacity();
      return;
    }

    const sourceSV = resolvedSourceOpacity;
    const openDuration = morphMotion.popover.reanimatedOpenDurationMs;
    const openDamping = morphMotion.popover.reanimatedOpenDampingRatio;

    if (sourceSV) {
      activeHiddenSourceSVs.add(sourceSV);
    }

    scheduleOnUI(() => {
      'worklet';
      if (isOpenSV.get() !== 1) return;
      if (sourceSV) {
        cancelAnimation(sourceSV);
        sourceSV.set(0);
      }
      surfaceMeasured.set(1);
      isAnimating.set(1);
      progress.set(
        withSpring(
          1,
          {
            duration: openDuration,
            dampingRatio: openDamping,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            'worklet';
            if (finished && isOpenSV.get() === 1) {
              isAnimating.set(0);
            }
          }
        )
      );
    });
  }, [progress, fadeOpacity, fadeMode, surfaceMeasured, isAnimating, isOpenSV, isReduced, hideSourceOpacity, resolvedSourceOpacity]);

  const tryStartMeasuredOpen = useCallback(
    (token: number) => {
      if (!isOpenRef.current || openTokenRef.current !== token) return;
      if (surfaceMeasured.get() === 1) return;
      const trigRect = pendingTriggerRectRef.current;
      const innerH = pendingContentHeightRef.current;
      if (!trigRect || innerH === null) return;
      if (layoutFallbackTimerRef.current) {
        clearTimeout(layoutFallbackTimerRef.current);
        layoutFallbackTimerRef.current = null;
      }
      applySafeTargetGeometry(trigRect, innerH + 2);
      beginOpenSpring();
    },
    [surfaceMeasured, applySafeTargetGeometry, beginOpenSpring]
  );

  useEffect(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (layoutFallbackTimerRef.current) {
      clearTimeout(layoutFallbackTimerRef.current);
      layoutFallbackTimerRef.current = null;
    }

    isOpenSV.set(open ? 1 : 0);

    if (open) {
      openTokenRef.current += 1;
      const token = openTokenRef.current;
      if (!mounted) {
        pendingTriggerRectRef.current = null;
        pendingContentHeightRef.current = null;
        setMounted(true);
        return;
      }

      // Mid-close interruption: reverse seamlessly right from current `progress`!
      if (surfaceMeasured.get() === 1) {
        beginOpenSpring();
        return;
      }

      pendingTriggerRectRef.current = null;
      measureCurrentTrigger(true, (measuredTrig) => {
        if (!isOpenRef.current || openTokenRef.current !== token) return;
        const trigRect =
          measuredTrig ?? extractMorphOriginRect(origin) ?? latestTriggerRectRef.current;
        pendingTriggerRectRef.current = trigRect;
        tryStartMeasuredOpen(token);
      });

      layoutFallbackTimerRef.current = setTimeout(() => {
        if (!isOpenRef.current || openTokenRef.current !== token) return;
        if (pendingContentHeightRef.current === null) {
          pendingContentHeightRef.current = Math.max(64, estimatedHeight - 2);
          tryStartMeasuredOpen(token);
        }
      }, 90);
      return;
    }

    if (!mounted) return;

    cancelAnimation(progress);
    cancelAnimation(fadeOpacity);

    const safeTimeout =
      (isReduced
        ? morphMotion.reduced.durationMs
        : Math.max(morphMotion.popover.targetCloseSettleMs, morphMotion.offscreenFadeMs)) + 90;
    dismissTimerRef.current = setTimeout(finishClose, safeTimeout);

    if (isReduced) {
      fadeMode.set(1);
      isAnimating.set(0);
      fadeOpacity.set(progress.get());
      restoreSourceOpacity();
      fadeOpacity.set(
        withTiming(
          0,
          { duration: morphMotion.reduced.durationMs, reduceMotion: ReduceMotion.System },
          (finished) => {
            'worklet';
            if (finished) scheduleOnRN(finishClose);
          }
        )
      );
      return;
    }

    measureCurrentTrigger(false, (freshTrig) => {
      if (isOpenRef.current) return;

      const onScreen =
        freshTrig !== null &&
        isMorphOriginInViewportWorklet(
          freshTrig.x,
          freshTrig.y,
          freshTrig.width,
          freshTrig.height,
          winWidth,
          winHeight
        );

      if (!onScreen || !freshTrig) {
        restoreSourceOpacity();
        fadeMode.set(1);
        isAnimating.set(0);
        fadeOpacity.set(Math.min(1, Math.max(0.05, progress.get())));
        fadeOpacity.set(
          withTiming(
            0,
            { duration: morphMotion.offscreenFadeMs, reduceMotion: ReduceMotion.System },
            (finished) => {
              'worklet';
              if (finished) scheduleOnRN(finishClose);
            }
          )
        );
        return;
      }

      ox.set(freshTrig.x - portalWinOffsetRef.current.x);
      oy.set(freshTrig.y - portalWinOffsetRef.current.y);
      ow.set(Math.max(1, freshTrig.width));
      oh.set(Math.max(1, freshTrig.height));
      orSV.set(freshTrig.borderRadius ?? 12);

      fadeMode.set(0);
      isAnimating.set(1);
      const sourceSV = resolvedSourceOpacity;
      const closeDuration = morphMotion.popover.reanimatedCloseDurationMs;
      const closeDamping = morphMotion.popover.reanimatedCloseDampingRatio;
      progress.set(
        withSpring(
          0,
          {
            duration: closeDuration,
            dampingRatio: closeDamping,
            overshootClamping: true,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            'worklet';
            if (finished && isOpenSV.get() === 0) {
              if (sourceSV) {
                cancelAnimation(sourceSV);
                sourceSV.set(1);
              }
              surfaceMeasured.set(0);
              isAnimating.set(0);
              scheduleOnRN(finishClose);
            }
          }
        )
      );
    });
  }, [
    open,
    mounted,
    isReduced,
    winWidth,
    winHeight,
    estimatedHeight,
    applySafeTargetGeometry,
    beginOpenSpring,
    tryStartMeasuredOpen,
    measureCurrentTrigger,
    origin,
    resolvedSourceOpacity,
    restoreSourceOpacity,
    finishClose,
    isOpenSV,
    isAnimating,
    surfaceMeasured,
    progress,
    fadeMode,
    fadeOpacity,
    ox,
    oy,
    ow,
    oh,
    orSV,
    th,
  ]);

  const onPopoverLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const innerH = Math.ceil(e.nativeEvent.layout.height);
      if (innerH <= 0) return;
      pendingContentHeightRef.current = innerH;

      if (surfaceMeasured.get() === 0) {
        if (isOpenRef.current) {
          tryStartMeasuredOpen(openTokenRef.current);
        }
        return;
      }

      const totalH = innerH + 2;
      if (isOpenRef.current && totalH > 40 && Math.abs(totalH - th.get()) > 0.5) {
        applySafeTargetGeometry(latestTriggerRectRef.current, totalH);
      }
    },
    [applySafeTargetGeometry, surfaceMeasured, th, tryStartMeasuredOpen]
  );

  const containerAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const ready = surfaceMeasured.get() === 1;
    if (!ready) {
      const initW = Math.max(1, ow.get());
      const initH = Math.max(1, oh.get());
      const initR = Math.min(orSV.get(), Math.max(0, Math.min(initW, initH) / 2));
      return {
        position: 'absolute',
        left: 0,
        top: 0,
        width: initW,
        height: initH,
        borderRadius: initR,
        backgroundColor: bgSV.get(),
        borderColor: borderSV.get(),
        borderWidth: 1,
        opacity: 0,
        overflow: 'hidden',
        transform: [{ translateX: ox.get() }, { translateY: oy.get() }],
        ...(Platform.OS === 'android' ? { elevation: 0 } : { shadowOpacity: 0 }),
      };
    }

    if (fadeMode.get() === 1) {
      return {
        position: 'absolute',
        left: 0,
        top: 0,
        width: tw.get(),
        maxHeight: safeMaxHSV.get(),
        borderRadius: trSV.get(),
        backgroundColor: bgSV.get(),
        borderColor: borderSV.get(),
        borderWidth: 1,
        opacity: fadeOpacity.get(),
        overflow: 'hidden',
        transform: [{ translateX: tx.get() }, { translateY: ty.get() }],
      };
    }

    const p = clampWorklet(progress.get(), 0, 1.03);
    const pC = clampWorklet(p, 0, 1);
    const shadowFrac = clampWorklet((pC - 0.08) / 0.72, 0, 1);

    if (isAnimating.get() === 0 && isOpenSV.get() === 1 && pC >= 0.995) {
      return {
        position: 'absolute',
        left: 0,
        top: 0,
        width: tw.get(),
        height: th.get(),
        maxHeight: safeMaxHSV.get(),
        borderRadius: trSV.get(),
        backgroundColor: bgSV.get(),
        borderColor: borderSV.get(),
        borderWidth: 1,
        opacity: 1,
        overflow: 'hidden',
        transform: [{ translateX: tx.get() }, { translateY: ty.get() }],
        ...(Platform.OS === 'android' ? { elevation: 8 } : { shadowOpacity: 0.14 }),
      };
    }

    const targetW = Math.max(1, tw.get());
    const targetH = Math.max(1, th.get());
    const curX = lerpWorklet(ox.get(), tx.get(), p);
    const curY = lerpWorklet(oy.get(), ty.get(), p);
    const curW = Math.max(1, Math.min(targetW, lerpWorklet(ow.get(), targetW, p)));
    const curH = Math.max(1, Math.min(targetH, lerpWorklet(oh.get(), targetH, p)));
    const maxR = Math.max(0, Math.min(curW, curH) / 2);
    const curR = clampWorklet(
      lerpWorklet(orSV.get(), trSV.get(), Math.min(1, p)),
      0,
      maxR
    );

    return {
      position: 'absolute',
      left: 0,
      top: 0,
      width: curW,
      height: curH,
      borderRadius: curR,
      backgroundColor: bgSV.get(),
      borderColor: borderSV.get(),
      borderWidth: 1,
      opacity: 1,
      overflow: 'hidden',
      transform: [{ translateX: curX }, { translateY: curY }],
      ...(Platform.OS === 'android'
        ? { elevation: shadowFrac * 8 }
        : { shadowOpacity: shadowFrac * 0.14 }),
    };
  });

  const contentAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (surfaceMeasured.get() === 0) {
      return {
        position: 'absolute',
        left: 0,
        top: 0,
        width: Math.max(1, tw.get() - 2),
        opacity: 0,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      };
    }
    if (fadeMode.get() === 1) {
      return {
        position: 'relative',
        left: 0,
        top: 0,
        width: '100%',
        opacity: 1,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      };
    }

    const p = clampWorklet(progress.get(), 0, 1);

    if (isAnimating.get() === 0 && isOpenSV.get() === 1 && p >= 0.995) {
      return {
        position: 'relative',
        left: 0,
        top: 0,
        width: '100%',
        opacity: 1,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      };
    }

    const targetW = Math.max(1, tw.get());
    const targetH = Math.max(1, th.get());
    const curW = Math.max(1, Math.min(targetW, lerpWorklet(ow.get(), targetW, p)));
    const curH = Math.max(1, Math.min(targetH, lerpWorklet(oh.get(), targetH, p)));
    const dw = Math.max(0, targetW - curW);
    const dh = Math.max(0, targetH - curH);

    const fadeStart = morphMotion.popover.contentFadeStart;
    const fadeEnd = morphMotion.popover.contentFadeEnd;
    const contentOpacity = clampWorklet(
      (p - fadeStart) / Math.max(0.01, fadeEnd - fadeStart),
      0,
      1
    );
    const contentScale = lerpWorklet(
      morphMotion.popover.contentScaleFrom,
      1,
      clampWorklet((p - fadeStart * 0.5) / Math.max(0.01, 1 - fadeStart * 0.5), 0, 1)
    );

    return {
      position: 'absolute',
      left: 0,
      top: 0,
      width: Math.max(1, targetW - 2),
      opacity: contentOpacity,
      transform: [
        { translateX: -(dw * anchorXSV.get()) },
        { translateY: -(dh * anchorYSV.get()) },
        { scale: contentScale },
      ],
    };
  });

  const ghostAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const ready = surfaceMeasured.get() === 1;
    const p = clampWorklet(progress.get(), 0, 1);
    if (!ready || fadeMode.get() === 1) {
      return {
        position: 'absolute',
        left: 0,
        top: 0,
        width: Math.max(1, ow.get() - 2),
        height: Math.max(1, oh.get() - 2),
        opacity: 0,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ translateX: 0 }, { translateY: 0 }],
      };
    }
    const ghostEnd = morphMotion.popover.ghostFadeEnd;
    const ghostOpacity = ghostEnd <= 0 ? 0 : clampWorklet(1 - p / ghostEnd, 0, 1);
    const curX = lerpWorklet(ox.get(), tx.get(), p);
    const curY = lerpWorklet(oy.get(), ty.get(), p);
    return {
      position: 'absolute',
      left: 0,
      top: 0,
      width: Math.max(1, ow.get() - 2),
      height: Math.max(1, oh.get() - 2),
      opacity: ghostOpacity,
      alignItems: 'center',
      justifyContent: 'center',
      transform: [
        { translateX: ox.get() - curX },
        { translateY: oy.get() - curY },
      ],
    };
  });

  const backdropAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (fadeMode.get() === 1) {
      return { opacity: fadeOpacity.get() * 0.2 };
    }
    const p = clampWorklet(progress.get(), 0, 1);
    return {
      opacity: p * 0.2,
    };
  });

  return {
    mounted,
    portalRootRef,
    popoverRef,
    onPopoverLayout,
    containerAnimatedStyle,
    contentAnimatedStyle,
    ghostAnimatedStyle,
    animatedStyle: containerAnimatedStyle,
    backdropAnimatedStyle,
    maxContentHeight,
  };
}

export interface MorphPopoverSurfaceProps {
  children: React.ReactNode;
  popoverRef?: React.RefObject<AnimatedMorphView | null>;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Pass `containerAnimatedStyle` (or `animatedStyle` alias) from `useMorphPopoverMotion` */
  animatedStyle?: MorphAnimatedStyle;
  contentAnimatedStyle?: MorphAnimatedStyle;
  ghostAnimatedStyle?: MorphAnimatedStyle;
  ghostIcon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

export const MorphPopoverSurface: React.FC<MorphPopoverSurfaceProps> = ({
  children,
  popoverRef,
  onLayout,
  animatedStyle,
  contentAnimatedStyle,
  ghostAnimatedStyle,
  ghostIcon,
  style,
  contentStyle,
  testID,
}) => {
  const hasStructuredLayers = Boolean(contentAnimatedStyle);

  if (!hasStructuredLayers) {
    return (
      <Animated.View
        ref={popoverRef}
        collapsable={false}
        onLayout={onLayout}
        testID={testID}
        style={[styles.legacyShell, style, animatedStyle]}
      >
        {children}
      </Animated.View>
    );
  }

  return (
    <Animated.View testID={testID} style={[styles.morphShell, style, animatedStyle]}>
      {ghostIcon ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.ghostCenter, ghostAnimatedStyle]}
        >
          {ghostIcon}
        </Animated.View>
      ) : null}

      <Animated.View
        ref={popoverRef}
        collapsable={false}
        onLayout={onLayout}
        style={[contentAnimatedStyle, contentStyle]}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
};

// ---------------------------------------------------------------------------
// 3. Inline Same-Container Morph (`MorphExpandable`)
// ---------------------------------------------------------------------------

export interface MorphExpandableProps {
  expanded: boolean;
  header: React.ReactNode;
  children: React.ReactNode;
  collapsedBackgroundColor: string;
  expandedBackgroundColor: string;
  collapsedBorderColor?: string;
  expandedBorderColor?: string;
  openDurationMs?: number;
  closeDurationMs?: number;
  maxHeight?: number;
  style?: StyleProp<ViewStyle>;
  headerStyle?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

export const MorphExpandable: React.FC<MorphExpandableProps> = ({
  expanded,
  header,
  children,
  collapsedBackgroundColor,
  expandedBackgroundColor,
  collapsedBorderColor = 'transparent',
  expandedBorderColor = collapsedBorderColor,
  maxHeight,
  style,
  headerStyle,
  contentContainerStyle,
}) => {
  const surfaceProgress = useSharedValue(expanded ? 1 : 0);
  const collapsedBgSV = useSharedValue(collapsedBackgroundColor);
  const expandedBgSV = useSharedValue(expandedBackgroundColor);
  const collapsedBorderSV = useSharedValue(collapsedBorderColor);
  const expandedBorderSV = useSharedValue(expandedBorderColor);

  useEffect(() => {
    collapsedBgSV.set(collapsedBackgroundColor);
    expandedBgSV.set(expandedBackgroundColor);
    collapsedBorderSV.set(collapsedBorderColor);
    expandedBorderSV.set(expandedBorderColor);
  }, [
    collapsedBackgroundColor,
    expandedBackgroundColor,
    collapsedBorderColor,
    expandedBorderColor,
    collapsedBgSV,
    expandedBgSV,
    collapsedBorderSV,
    expandedBorderSV,
  ]);

  const containerSurfaceStyle = useAnimatedStyle(() => {
    'worklet';
    const p = clampWorklet(surfaceProgress.get(), 0, 1);
    return {
      backgroundColor: interpolateColor(
        p,
        [0, 1],
        [collapsedBgSV.get(), expandedBgSV.get()]
      ),
      borderColor: interpolateColor(
        p,
        [0, 1],
        [collapsedBorderSV.get(), expandedBorderSV.get()]
      ),
    };
  });

  return (
    <Animated.View style={[styles.expandableCard, containerSurfaceStyle, style]}>
      <View style={headerStyle}>{header}</View>
      <MotionCollapsible
        expanded={expanded}
        maxHeight={maxHeight}
        sharedProgress={surfaceProgress}
        spring={{
          openDurationMs: morphMotion.inline.reanimatedOpenDurationMs,
          closeDurationMs: morphMotion.inline.reanimatedCloseDurationMs,
          openDampingRatio: morphMotion.inline.reanimatedOpenDampingRatio,
          closeDampingRatio: morphMotion.inline.reanimatedCloseDampingRatio,
        }}
        slideOffset={morphMotion.inline.contentSlidePx}
        contentContainerStyle={contentContainerStyle}
      >
        {children}
      </MotionCollapsible>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  legacyShell: {
    overflow: 'hidden',
  },
  morphShell: {
    overflow: 'hidden',
    ...Platform.select({
      web: {
        boxShadow: '0 10px 30px rgba(0, 0, 0, 0.16)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 6 },
        shadowRadius: 16,
      },
    }),
  },
  ghostCenter: {
    position: 'absolute',
    top: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandableCard: {
    borderRadius: radiusNumeric.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
});

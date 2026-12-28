/**
 * ReachInternational Mobile — Motion Centered Dialog Primitive (Container Transform v2)
 * Smooth UI-thread dialog rendered in-tree via @rn-primitives/portal
 * (eliminating native <Modal> window creation flash and Android stutter).
 *
 * When opened from a `MorphOriginSource`, morphs smoothly from the exact trigger pill/button
 * into the centered dialog (`clip`-like clipped container shell + locked-size inner stage,
 * zero Android mid-flight elevation shadow churn, live tap/close UI-thread measurement,
 * off-screen fade fallback, interruptible spring reversal, and rotation/IME clamping).
 *
 * Note: Always remains a centered dialog even on <=640px phones (bottom-edge slide +
 * swipe-down dismiss is reserved exclusively for bottom sheets in Sheet.tsx).
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Portal } from '@rn-primitives/portal';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  interpolate,
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { morphMotion } from '@reachinternational/design-tokens';
import {
  computeContainerMorphAnchor,
  isMorphOriginInViewport,
  isValidMorphRect,
  type MorphOriginRect,
} from '@reachinternational/utils';
import { Scrim } from './Scrim';
import { useOverlayHost } from './OverlayHost';
import { useMotion } from '../../../lib/motion/useMotion';
import { DUR, SCALE } from '../../../lib/motion/tokens';
import { lockScrollChrome, unlockScrollChrome } from '../../../lib/navigation/scrollChromeStore';
import { LIGHT_THEME, useThemeSelector } from '../ThemeProvider';
import { Text } from '../Text';
import {
  extractMorphOriginRect,
  hideNativeMorphSource,
  isMorphOriginHandle,
  measureViewInWindow,
  resolveNativeMorphOrigin,
  restoreNativeMorphSource,
  type AnimatedMorphView,
  type MorphOriginSource,
} from '../MorphSurface';

export interface DialogProps {
  visible: boolean;
  onClose: () => void;
  origin?: MorphOriginSource | null;
  children: React.ReactNode;
  persistent?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

// Module-level constants safe for UI-thread Reanimated worklets without capture deps
const ENTER_SPRING = { stiffness: 420, damping: 30, mass: 0.8 };
const EXIT_EASING = Easing.bezier(0.3, 0, 0.8, 0.15);
const FADE_LINEAR = Easing.bezier(0, 0, 1, 1);
const OVERLAY_TARGET_RADIUS = morphMotion.overlay.targetBorderRadius;
const OVERLAY_GHOST_FADE_END = morphMotion.overlay.ghostFadeEnd;
const OVERLAY_FADE_START = morphMotion.overlay.contentFadeStart;
const OVERLAY_FADE_END = morphMotion.overlay.contentFadeEnd;
const OVERLAY_CONTENT_SCALE_FROM = morphMotion.overlay.contentScaleFrom;
const REDUCED_FADE_MS = morphMotion.reduced.durationMs;
const OFFSCREEN_FADE_MS = morphMotion.offscreenFadeMs;

export const Dialog: React.FC<DialogProps> = ({
  visible,
  onClose,
  origin,
  children,
  persistent = false,
  style,
  contentStyle,
  testID,
}) => {
  const instanceId = useId();
  const scrollLockId = useMemo(() => `dialog-${instanceId}`, [instanceId]);
  const { registerOverlay, unregisterOverlay } = useOverlayHost();
  const { isReduced } = useMotion();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [ghostLabelText, setGhostLabelText] = useState<string | undefined>(() =>
    extractMorphOriginRect(origin)?.ghostLabel
  );

  const colors = useThemeSelector((t) => t.colors, mounted) ?? LIGHT_THEME.colors;

  // Non-origin fallback animations
  const fallbackOpacity = useSharedValue(visible ? 1 : 0);
  const fallbackScale = useSharedValue(visible ? 1 : SCALE.dialogFrom);

  // v2 Container-Transform SharedValues
  const progressSV = useSharedValue(visible ? 1 : 0);
  const fadeModeSV = useSharedValue(0);
  const fadeOpacitySV = useSharedValue(visible ? 1 : 0);
  const hasMeasuredSV = useSharedValue(0);
  const isMorphingSV = useSharedValue(0);
  const isOpenSV = useSharedValue(visible ? 1 : 0);

  const origXSV = useSharedValue(0);
  const origYSV = useSharedValue(0);
  const origWSV = useSharedValue(44);
  const origHSV = useSharedValue(44);
  const origRSV = useSharedValue(12);

  const targXSV = useSharedValue(0);
  const targYSV = useSharedValue(0);
  const targWSV = useSharedValue(320);
  const targHSV = useSharedValue(240);
  const targRSV = useSharedValue<number>(OVERLAY_TARGET_RADIUS);
  const anchorXSV = useSharedValue(0.5);
  const anchorYSV = useSharedValue(0.5);

  const hasOrigin = Boolean(origin);
  const portalRootRef = useAnimatedRef<AnimatedMorphView>();
  const cardRef = useAnimatedRef<AnimatedMorphView>();
  const restingTargetRectRef = useRef<MorphOriginRect | null>(null);
  const hasAnimatedOpenForMountRef = useRef(false);
  const originRef = useRef<MorphOriginSource | null | undefined>(origin);
  originRef.current = origin;

  const hiddenSourceRef = useRef<ReturnType<typeof useSharedValue<number>> | null>(null);
  const isVisibleRef = useRef(visible);
  isVisibleRef.current = visible;
  const onDismissRef = useRef(onClose);
  onDismissRef.current = onClose;
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep dynamic ghost label synchronized with current origin
  useEffect(() => {
    const label = extractMorphOriginRect(origin)?.ghostLabel;
    if (label !== undefined) {
      setGhostLabelText(label);
    } else if (!visible && !mounted) {
      setGhostLabelText(undefined);
    }
  }, [origin, visible, mounted]);

  // Listen to keyboard show/hide while open so centered dialogs avoid covering IME
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const showEv = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEv = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s1 = Keyboard.addListener(showEv, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const s2 = Keyboard.addListener(hideEv, () => {
      setKeyboardHeight(0);
    });
    return () => {
      s1.remove();
      s2.remove();
    };
  }, []);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const releaseTriggerSource = useCallback(() => {
    if (hiddenSourceRef.current) {
      restoreNativeMorphSource(hiddenSourceRef.current);
      hiddenSourceRef.current = null;
    }
  }, []);

  const acquireTriggerSource = useCallback(() => {
    const src = originRef.current;
    const sv = isMorphOriginHandle(src) ? src.sourceOpacitySV : undefined;
    if (!sv || hiddenSourceRef.current === sv) return;
    releaseTriggerSource();
    hideNativeMorphSource(sv);
    hiddenSourceRef.current = sv;
  }, [releaseTriggerSource]);

  // Unmount failsafe: ALWAYS restore trigger source visibility
  useEffect(() => {
    return () => {
      clearDismissTimer();
      releaseTriggerSource();
    };
  }, [clearDismissTimer, releaseTriggerSource]);

  // Register in top-level overlay stack for Android hardware Back priority
  useEffect(() => {
    if (visible) {
      registerOverlay({
        id: `dialog-${instanceId}`,
        onDismiss: () => {
          if (!persistent) onDismissRef.current();
        },
      });
    } else {
      unregisterOverlay(`dialog-${instanceId}`);
    }
    return () => unregisterOverlay(`dialog-${instanceId}`);
  }, [visible, persistent, instanceId, registerOverlay, unregisterOverlay]);

  // Lock background scroll chrome while mounted
  useEffect(() => {
    if (mounted) {
      lockScrollChrome(scrollLockId);
    } else {
      unlockScrollChrome(scrollLockId);
    }
    return () => unlockScrollChrome(scrollLockId);
  }, [mounted, scrollLockId]);

  // Web Escape key support
  useEffect(() => {
    if (!visible || persistent || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismissRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [visible, persistent]);

  const handleDismissComplete = useCallback(() => {
    clearDismissTimer();
    if (isVisibleRef.current) return;
    releaseTriggerSource();
    hasAnimatedOpenForMountRef.current = false;
    restingTargetRectRef.current = null;
    hasMeasuredSV.set(0);
    isMorphingSV.set(0);
    setMounted(false);
  }, [clearDismissTimer, releaseTriggerSource, hasMeasuredSV, isMorphingSV]);

  // Split flattened panel styles so outer shell handles chrome/size cleanly while inner stage holds padding
  const splitPanelStyle = useMemo(() => {
    const flat = StyleSheet.flatten([styles.dialogCard, contentStyle, style]) || {};
    const {
      padding,
      paddingHorizontal,
      paddingVertical,
      paddingTop,
      paddingBottom,
      paddingLeft,
      paddingRight,
      paddingStart,
      paddingEnd,
      ...outerRest
    } = flat as ViewStyle;

    const innerPadStyle: ViewStyle = {
      padding,
      paddingHorizontal,
      paddingVertical,
      paddingTop,
      paddingBottom,
      paddingLeft,
      paddingRight,
      paddingStart,
      paddingEnd,
    };

    const rawRadius = typeof flat.borderRadius === 'number' ? flat.borderRadius : OVERLAY_TARGET_RADIUS;
    return {
      outerStyle: outerRest as ViewStyle,
      innerPadStyle,
      targetBorderRadius: rawRadius,
    };
  }, [contentStyle, style]);

  useEffect(() => {
    targRSV.set(splitPanelStyle.targetBorderRadius);
  }, [splitPanelStyle.targetBorderRadius, targRSV]);

  const responsiveContainerBounds = useMemo(() => {
    const sideMargin = winWidth < 640 ? 12 : 20;
    const padLeft = Math.max(sideMargin, insets.left + 8);
    const padRight = Math.max(sideMargin, insets.right + 8);
    const padTop = Math.max(sideMargin, insets.top + 8);
    const padBottom = Math.max(sideMargin, insets.bottom + 8, keyboardHeight + 12);
    const maxAvailWidth = Math.max(200, winWidth - padLeft - padRight);
    const maxAvailHeight = Math.max(160, winHeight - padTop - padBottom);
    return {
      padLeft,
      padRight,
      padTop,
      padBottom,
      maxAvailWidth,
      maxAvailHeight,
    };
  }, [winWidth, winHeight, insets, keyboardHeight]);

  // Measure both card resting box AND trigger origin inside the same Portal coordinate space
  const measureCardAndOrigin = useCallback(
    (
      allowOriginSnapshotFallback: boolean,
      callback: (
        cardRect: MorphOriginRect | null,
        originRect: MorphOriginRect | null,
        portalOffset: { x: number; y: number }
      ) => void
    ) => {
      const resolveAfterPortal = (px: number, py: number, measuredCard: MorphOriginRect | null) => {
        const cardRel = measuredCard
          ? {
              ...measuredCard,
              x: measuredCard.x - px,
              y: measuredCard.y - py,
            }
          : null;

        resolveNativeMorphOrigin(
          originRef.current,
          (absOrigin) => {
            const origRel = absOrigin
              ? {
                  ...absOrigin,
                  x: absOrigin.x - px,
                  y: absOrigin.y - py,
                }
              : null;
            callback(cardRel, origRel, { x: px, y: py });
          },
          allowOriginSnapshotFallback
        );
      };

      if (Platform.OS === 'web') {
        const pDom = portalRootRef.current as unknown as { getBoundingClientRect?: () => DOMRect } | null;
        const pRect = pDom?.getBoundingClientRect?.();
        const px = pRect ? pRect.left : 0;
        const py = pRect ? pRect.top : 0;

        measureViewInWindow(cardRef.current, (cRect) => {
          resolveAfterPortal(px, py, cRect);
        }, splitPanelStyle.targetBorderRadius);
        return;
      }

      scheduleOnUI(() => {
        'worklet';
        const pm = measure(portalRootRef);
        const cm = measure(cardRef);
        const px = pm && Number.isFinite(pm.pageX) ? pm.pageX : 0;
        const py = pm && Number.isFinite(pm.pageY) ? pm.pageY : 0;
        const hasCard =
          cm &&
          cm.width > 0 &&
          cm.height > 0 &&
          Number.isFinite(cm.pageX) &&
          Number.isFinite(cm.pageY);

        scheduleOnRN(
          resolveAfterPortal,
          px,
          py,
          hasCard
            ? {
                x: cm.pageX,
                y: cm.pageY,
                width: cm.width,
                height: cm.height,
                borderRadius: splitPanelStyle.targetBorderRadius,
              }
            : null
        );
      });
    },
    [portalRootRef, cardRef, splitPanelStyle.targetBorderRadius]
  );

  const applyRestingAndOriginSharedValues = useCallback(
    (cardRect: MorphOriginRect, originRect: MorphOriginRect) => {
      const anchor = computeContainerMorphAnchor(originRect, cardRect);
      origXSV.set(originRect.x);
      origYSV.set(originRect.y);
      origWSV.set(Math.max(12, originRect.width));
      origHSV.set(Math.max(12, originRect.height));
      origRSV.set(
        typeof originRect.borderRadius === 'number'
          ? Math.min(originRect.borderRadius, Math.min(originRect.width, originRect.height) / 2)
          : 12
      );

      targXSV.set(cardRect.x);
      targYSV.set(cardRect.y);
      targWSV.set(Math.max(40, cardRect.width));
      targHSV.set(Math.max(40, cardRect.height));
      anchorXSV.set(anchor.anchorX);
      anchorYSV.set(anchor.anchorY);
    },
    [
      origXSV,
      origYSV,
      origWSV,
      origHSV,
      origRSV,
      targXSV,
      targYSV,
      targWSV,
      targHSV,
      anchorXSV,
      anchorYSV,
    ]
  );

  const startMorphOpen = useCallback(
    (cardRect: MorphOriginRect, originRect: MorphOriginRect | null) => {
      if (!isVisibleRef.current) return;
      restingTargetRectRef.current = cardRect;
      hasMeasuredSV.set(1);

      cancelAnimation(progressSV);
      cancelAnimation(fadeOpacitySV);

      if (isReduced || !originRect || !isValidMorphRect(originRect)) {
        fadeModeSV.set(1);
        isMorphingSV.set(0);
        progressSV.set(1);
        releaseTriggerSource();
        fadeOpacitySV.set(
          withTiming(1, {
            duration: REDUCED_FADE_MS,
            easing: FADE_LINEAR,
            reduceMotion: ReduceMotion.System,
          })
        );
        return;
      }

      if (originRect.ghostLabel) {
        setGhostLabelText(originRect.ghostLabel);
      }
      applyRestingAndOriginSharedValues(cardRect, originRect);
      fadeModeSV.set(0);
      fadeOpacitySV.set(1);
      isMorphingSV.set(1);
      acquireTriggerSource();

      progressSV.set(
        withSpring(
          1,
          {
            duration: morphMotion.overlay.reanimatedOpenDurationMs,
            dampingRatio: morphMotion.overlay.reanimatedOpenDampingRatio,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            'worklet';
            if (finished && isOpenSV.get() === 1) {
              isMorphingSV.set(0);
            }
          }
        )
      );
    },
    [
      hasMeasuredSV,
      progressSV,
      fadeOpacitySV,
      fadeModeSV,
      isMorphingSV,
      isOpenSV,
      isReduced,
      releaseTriggerSource,
      acquireTriggerSource,
      applyRestingAndOriginSharedValues,
    ]
  );

  // Sync resting card geometry when orientation, split-screen, or IME keyboard shifts viewport while open
  useEffect(() => {
    if (!hasOrigin || !mounted || !visible || isMorphingSV.get() === 1) return;
    const id = requestAnimationFrame(() => {
      measureCardAndOrigin(true, (cRect) => {
        if (!cRect || !isVisibleRef.current || isMorphingSV.get() === 1) return;
        restingTargetRectRef.current = cRect;
        targXSV.set(cRect.x);
        targYSV.set(cRect.y);
        targWSV.set(Math.max(40, cRect.width));
        targHSV.set(Math.max(40, cRect.height));
      });
    });
    return () => cancelAnimationFrame(id);
  }, [
    hasOrigin,
    mounted,
    visible,
    winWidth,
    winHeight,
    insets,
    keyboardHeight,
    isMorphingSV,
    measureCardAndOrigin,
    targXSV,
    targYSV,
    targWSV,
    targHSV,
  ]);

  const handleCardLayout = useCallback(() => {
    if (!hasOrigin || !isVisibleRef.current) return;

    if (!hasAnimatedOpenForMountRef.current) {
      hasAnimatedOpenForMountRef.current = true;
      measureCardAndOrigin(true, (cardRect, originRect) => {
        if (!cardRect || !isVisibleRef.current) return;
        startMorphOpen(cardRect, originRect);
      });
      return;
    }

    // Update idle resting size when dynamic dialog content loads while settled
    if (isMorphingSV.get() === 0 && progressSV.get() >= 0.995) {
      measureCardAndOrigin(true, (cardRect) => {
        if (!cardRect || !isVisibleRef.current || isMorphingSV.get() === 1) return;
        restingTargetRectRef.current = cardRect;
        targXSV.set(cardRect.x);
        targYSV.set(cardRect.y);
        targWSV.set(Math.max(40, cardRect.width));
        targHSV.set(Math.max(40, cardRect.height));
      });
    }
  }, [
    hasOrigin,
    isMorphingSV,
    progressSV,
    measureCardAndOrigin,
    startMorphOpen,
    targXSV,
    targYSV,
    targWSV,
    targHSV,
  ]);

  useEffect(() => {
    isOpenSV.set(visible ? 1 : 0);
    clearDismissTimer();

    if (visible) {
      setMounted(true);

      if (hasOrigin) {
        if (hasAnimatedOpenForMountRef.current && restingTargetRectRef.current) {
          // Interrupted mid-close -> immediately reverse smoothly right back to resting 1
          measureCardAndOrigin(true, (cardRect, originRect) => {
            if (!isVisibleRef.current) return;
            startMorphOpen(cardRect ?? restingTargetRectRef.current!, originRect);
          });
        }
        return clearDismissTimer;
      }

      cancelAnimation(fallbackOpacity);
      cancelAnimation(fallbackScale);

      if (isReduced) {
        fallbackScale.set(1);
        fallbackOpacity.set(
          withTiming(1, {
            duration: DUR.xs,
            reduceMotion: ReduceMotion.System,
          })
        );
      } else {
        fallbackOpacity.set(0);
        fallbackScale.set(SCALE.dialogFrom);
        fallbackOpacity.set(
          withTiming(1, {
            duration: DUR.xs,
            reduceMotion: ReduceMotion.System,
          })
        );
        fallbackScale.set(
          withSpring(1, {
            ...ENTER_SPRING,
            reduceMotion: ReduceMotion.System,
          })
        );
      }
      return clearDismissTimer;
    }

    if (!mounted) return clearDismissTimer;

    const finishDismissWithSafety = (delayMs: number) => {
      dismissTimerRef.current = setTimeout(() => {
        if (!isVisibleRef.current) {
          handleDismissComplete();
        }
      }, delayMs);
    };

    if (hasOrigin) {
      cancelAnimation(progressSV);
      cancelAnimation(fadeOpacitySV);

      if (isReduced || hasMeasuredSV.get() === 0 || !restingTargetRectRef.current) {
        fadeModeSV.set(1);
        isMorphingSV.set(0);
        releaseTriggerSource();
        finishDismissWithSafety(REDUCED_FADE_MS + 60);
        fadeOpacitySV.set(
          withTiming(
            0,
            {
              duration: REDUCED_FADE_MS,
              easing: FADE_LINEAR,
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              'worklet';
              if (finished && isOpenSV.get() === 0) {
                scheduleOnRN(handleDismissComplete);
              }
            }
          )
        );
        return clearDismissTimer;
      }

      // Live UI-thread trigger check right at close initiation: scroll-off or detach -> 150ms fade!
      measureCardAndOrigin(false, (liveCard, liveOriginRel, portalOff) => {
        if (isVisibleRef.current) return;

        const absOrigin: MorphOriginRect | null = liveOriginRel
          ? {
              ...liveOriginRel,
              x: liveOriginRel.x + portalOff.x,
              y: liveOriginRel.y + portalOff.y,
            }
          : null;

        const inViewport = isMorphOriginInViewport(absOrigin, winWidth, winHeight, 0.2);

        if (!liveOriginRel || !inViewport) {
          fadeModeSV.set(1);
          isMorphingSV.set(0);
          releaseTriggerSource();
          finishDismissWithSafety(OFFSCREEN_FADE_MS + 60);
          fadeOpacitySV.set(
            withTiming(
              0,
              {
                duration: OFFSCREEN_FADE_MS,
                easing: FADE_LINEAR,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                'worklet';
                if (finished && isOpenSV.get() === 0) {
                  scheduleOnRN(handleDismissComplete);
                }
              }
            )
          );
          return;
        }

        const restRect = liveCard ?? restingTargetRectRef.current!;
        restingTargetRectRef.current = restRect;
        applyRestingAndOriginSharedValues(restRect, liveOriginRel);

        fadeModeSV.set(0);
        fadeOpacitySV.set(1);
        isMorphingSV.set(1);
        acquireTriggerSource();
        finishDismissWithSafety(morphMotion.overlay.targetCloseSettleMs + 160);

        progressSV.set(
          withSpring(
            0,
            {
              duration: morphMotion.overlay.reanimatedCloseDurationMs,
              dampingRatio: morphMotion.overlay.reanimatedCloseDampingRatio,
              overshootClamping: true,
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              'worklet';
              if (finished && isOpenSV.get() === 0) {
                isMorphingSV.set(0);
                scheduleOnRN(handleDismissComplete);
              }
            }
          )
        );
      });

      return clearDismissTimer;
    }

    // Standard non-origin dialog exit
    cancelAnimation(fallbackOpacity);
    cancelAnimation(fallbackScale);

    if (isReduced) {
      fallbackOpacity.set(0);
      fallbackScale.set(1);
      setMounted(false);
    } else {
      finishDismissWithSafety(DUR.sm + 80);
      fallbackOpacity.set(
        withTiming(0, {
          duration: DUR.sm,
          easing: EXIT_EASING,
          reduceMotion: ReduceMotion.System,
        })
      );
      fallbackScale.set(
        withTiming(
          0.96,
          {
            duration: DUR.sm,
            easing: EXIT_EASING,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            'worklet';
            if (finished && isOpenSV.get() === 0) {
              scheduleOnRN(handleDismissComplete);
            }
          }
        )
      );
    }

    return clearDismissTimer;
  }, [
    visible,
    mounted,
    hasOrigin,
    isReduced,
    winWidth,
    winHeight,
    isOpenSV,
    clearDismissTimer,
    hasMeasuredSV,
    isMorphingSV,
    progressSV,
    fadeOpacitySV,
    fadeModeSV,
    fallbackOpacity,
    fallbackScale,
    releaseTriggerSource,
    acquireTriggerSource,
    measureCardAndOrigin,
    startMorphOpen,
    applyRestingAndOriginSharedValues,
    handleDismissComplete,
  ]);

  const outerCardAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (hasMeasuredSV.get() === 0) {
      return {
        opacity: 0,
      };
    }

    if (fadeModeSV.get() === 1) {
      return {
        opacity: fadeOpacitySV.get(),
      };
    }

    const p = progressSV.get();
    const morphing = isMorphingSV.get() === 1;

    if (!morphing && p >= 0.995) {
      return {
        opacity: 1,
      };
    }

    const ox = origXSV.get();
    const oy = origYSV.get();
    const ow = origWSV.get();
    const oh = origHSV.get();
    const or = origRSV.get();

    const tx = targXSV.get();
    const ty = targYSV.get();
    const tw = targWSV.get();
    const th = targHSV.get();
    const tr = targRSV.get();

    const curX = ox + (tx - ox) * p;
    const curY = oy + (ty - oy) * p;
    const curW = Math.max(12, ow + (tw - ow) * p);
    const curH = Math.max(12, oh + (th - oh) * p);
    const maxAllowedR = Math.min(curW, curH) / 2;
    const curR = Math.min(maxAllowedR, Math.max(0, or + (tr - or) * p));

    return {
      position: 'absolute',
      left: curX,
      top: curY,
      width: curW,
      height: curH,
      maxWidth: undefined,
      maxHeight: undefined,
      borderRadius: curR,
      overflow: 'hidden',
      opacity: p < 0.04 ? interpolate(p, [0, 0.04], [0.92, 1]) : 1,
      elevation: 0,
      shadowOpacity: 0,
    };
  });

  const innerStageAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (
      hasMeasuredSV.get() === 0 ||
      fadeModeSV.get() === 1 ||
      (isMorphingSV.get() === 0 && progressSV.get() >= 0.995)
    ) {
      return {
        position: 'relative',
        left: 0,
        top: 0,
        width: '100%',
        opacity: 1,
        transform: [{ scale: 1 }],
      };
    }

    const p = Math.min(1, Math.max(0, progressSV.get()));
    const tw = targWSV.get();
    const th = targHSV.get();
    const ow = origWSV.get();
    const oh = origHSV.get();
    const curW = Math.max(12, ow + (tw - ow) * p);
    const curH = Math.max(12, oh + (th - oh) * p);
    const ax = anchorXSV.get();
    const ay = anchorYSV.get();

    const contentOp = interpolate(
      p,
      [OVERLAY_FADE_START, OVERLAY_FADE_END],
      [0, 1],
      'clamp'
    );
    const contentSc = interpolate(
      p,
      [OVERLAY_FADE_START * 0.5, 1],
      [OVERLAY_CONTENT_SCALE_FROM, 1],
      'clamp'
    );

    return {
      position: 'absolute',
      width: tw,
      height: th,
      left: -(tw - curW) * ax,
      top: -(th - curH) * ay,
      opacity: contentOp,
      transform: [{ scale: contentSc }],
    };
  });

  const ghostAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    if (
      hasMeasuredSV.get() === 0 ||
      fadeModeSV.get() === 1 ||
      (isMorphingSV.get() === 0 && progressSV.get() >= 0.995)
    ) {
      return {
        opacity: 0,
      };
    }

    const p = Math.min(1, Math.max(0, progressSV.get()));
    const tw = targWSV.get();
    const th = targHSV.get();
    const ow = origWSV.get();
    const oh = origHSV.get();
    const curW = Math.max(12, ow + (tw - ow) * p);
    const curH = Math.max(12, oh + (th - oh) * p);
    const ax = anchorXSV.get();
    const ay = anchorYSV.get();

    const ghostOp = interpolate(p, [0, OVERLAY_GHOST_FADE_END], [1, 0], 'clamp');

    return {
      position: 'absolute',
      width: ow,
      height: oh,
      left: (curW - ow) * ax,
      top: (curH - oh) * ay,
      opacity: ghostOp,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
    };
  });

  const fallbackAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: fallbackOpacity.get(),
      transform: [{ scale: fallbackScale.get() }],
    };
  });

  if (!mounted) return null;

  return (
    <Portal name={`dialog-${instanceId}`}>
      <Animated.View
        ref={portalRootRef}
        collapsable={false}
        style={[
          styles.portalLayer,
          Platform.OS === 'web' ? ({ position: 'fixed' } as unknown as ViewStyle) : null,
        ]}
        testID={testID}
        pointerEvents="box-none"
      >
        <Scrim visible={visible} onPress={persistent ? undefined : onClose} persistent={persistent} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.centerContainer,
            {
              paddingLeft: responsiveContainerBounds.padLeft,
              paddingRight: responsiveContainerBounds.padRight,
              paddingTop: responsiveContainerBounds.padTop,
              paddingBottom: responsiveContainerBounds.padBottom,
            },
          ]}
          pointerEvents="box-none"
        >
          {hasOrigin ? (
            <Animated.View
              ref={cardRef}
              collapsable={false}
              onLayout={handleCardLayout}
              accessibilityViewIsModal
              style={[
                splitPanelStyle.outerStyle,
                {
                  maxWidth: Math.min(
                    typeof splitPanelStyle.outerStyle.maxWidth === 'number'
                      ? splitPanelStyle.outerStyle.maxWidth
                      : 480,
                    responsiveContainerBounds.maxAvailWidth
                  ),
                  maxHeight: responsiveContainerBounds.maxAvailHeight,
                  backgroundColor: colors.canvasElevated,
                  borderColor: colors.hairline,
                  overflow: 'hidden',
                },
                outerCardAnimatedStyle,
              ]}
            >
              <Animated.View
                style={[
                  styles.innerStage,
                  splitPanelStyle.innerPadStyle,
                  innerStageAnimatedStyle,
                ]}
              >
                {children}
              </Animated.View>

              {ghostLabelText ? (
                <Animated.View pointerEvents="none" style={ghostAnimatedStyle}>
                  <Text
                    variant="caption"
                    weight="semibold"
                    numberOfLines={1}
                    style={{ color: colors.ink }}
                  >
                    {ghostLabelText}
                  </Text>
                </Animated.View>
              ) : null}
            </Animated.View>
          ) : (
            <Animated.View
              ref={cardRef}
              collapsable={false}
              accessibilityViewIsModal
              style={[
                styles.dialogCard,
                {
                  maxWidth: Math.min(480, responsiveContainerBounds.maxAvailWidth),
                  maxHeight: responsiveContainerBounds.maxAvailHeight,
                  backgroundColor: colors.canvasElevated,
                  borderColor: colors.hairline,
                },
                fallbackAnimatedStyle,
                contentStyle,
                style,
              ]}
            >
              {children}
            </Animated.View>
          )}
        </KeyboardAvoidingView>
      </Animated.View>
    </Portal>
  );
};

const styles = StyleSheet.create({
  portalLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 9990,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dialogCard: {
    width: '100%',
    maxWidth: 480,
    borderRadius: OVERLAY_TARGET_RADIUS,
    borderWidth: 1,
    padding: 20,
    ...Platform.select({
      web: {
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.22,
        shadowRadius: 20,
        elevation: 20,
      },
    }),
  },
  innerStage: {
    flexShrink: 1,
  },
});

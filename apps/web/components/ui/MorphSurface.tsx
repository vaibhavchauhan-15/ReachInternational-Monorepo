"use client";

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  animate,
  motion,
  useMotionValue,
  usePresence,
  useReducedMotion,
  type AnimationPlaybackControls,
} from "framer-motion";
import { morphMotion } from "@reachinternational/design-tokens";
import {
  computeMorphFlipTransform,
  computePopoverMorphOrigin,
  isValidMorphRect,
  type MorphOriginRect,
} from "@reachinternational/utils";
import { cn } from "@/lib/utils";
import { MotionCollapse } from "./Motion";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface MorphOriginHandle {
  rect: MorphOriginRect;
  element?: HTMLElement | null;
  fallbackElement?: HTMLElement | null;
}

export type MorphOriginSource =
  | MorphOriginHandle
  | MorphOriginRect
  | HTMLElement;

function readElementRect(el: HTMLElement | null | undefined): MorphOriginRect | null {
  if (!el || !el.isConnected || typeof el.getBoundingClientRect !== "function") {
    return null;
  }
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  let borderRadius = 12;
  try {
    const parsed = parseFloat(window.getComputedStyle(el).borderTopLeftRadius);
    if (Number.isFinite(parsed) && parsed >= 0) {
      borderRadius = parsed;
    }
  } catch {
    // Ignore computedStyle errors on detached nodes
  }
  return {
    x: r.left,
    y: r.top,
    width: r.width,
    height: r.height,
    borderRadius,
  };
}

/**
 * Captures the source trigger element's viewport bounding rect and live DOM reference
 * so an opening overlay can expand from that exact element and shrink back to it on close.
 */
export function captureMorphOrigin(
  targetOrEvent:
    | React.MouseEvent<HTMLElement>
    | React.PointerEvent<HTMLElement>
    | HTMLElement
    | null
    | undefined,
  options?: { fallbackElement?: HTMLElement | null }
): MorphOriginHandle | null {
  if (typeof window === "undefined") return null;

  let el: HTMLElement | null = null;
  if (targetOrEvent) {
    if ("currentTarget" in targetOrEvent && targetOrEvent.currentTarget instanceof HTMLElement) {
      el = targetOrEvent.currentTarget;
    } else if (targetOrEvent instanceof HTMLElement) {
      el = targetOrEvent;
    }
  }

  const rect =
    readElementRect(el) ?? readElementRect(options?.fallbackElement ?? null);
  if (!rect) return null;

  return {
    rect,
    element: el,
    fallbackElement: options?.fallbackElement ?? null,
  };
}

/**
 * Resolves the latest valid viewport bounding rect for a `MorphOriginSource`.
 * Re-measures the live DOM trigger if still mounted so page scrolls or resizes
 * between open and close stay aligned with the same element.
 */
export function resolveMorphOriginRect(
  source: MorphOriginSource | null | undefined
): MorphOriginRect | null {
  if (!source || typeof window === "undefined") return null;

  if (source instanceof HTMLElement) {
    return readElementRect(source);
  }

  if ("rect" in source) {
    const livePrimary = readElementRect(source.element);
    if (livePrimary) return livePrimary;
    const liveFallback = readElementRect(source.fallbackElement);
    if (liveFallback) return liveFallback;
    return isValidMorphRect(source.rect) ? source.rect : null;
  }

  return isValidMorphRect(source) ? source : null;
}

/**
 * Reusable trigger-origin helper hook for any button, card, or menu trigger.
 */
export function useMorphOrigin<T extends HTMLElement = HTMLButtonElement>() {
  const triggerRef = useRef<T | null>(null);
  const [origin, setOrigin] = useState<MorphOriginHandle | null>(null);

  const captureOrigin = useCallback(
    (
      eventOrEl?:
        | React.MouseEvent<HTMLElement>
        | React.PointerEvent<HTMLElement>
        | HTMLElement
        | null,
      options?: { fallbackElement?: HTMLElement | null }
    ): MorphOriginHandle | null => {
      const handle = captureMorphOrigin(
        eventOrEl ?? triggerRef.current,
        options ?? { fallbackElement: triggerRef.current }
      );
      setOrigin(handle);
      return handle;
    },
    []
  );

  const clearOrigin = useCallback(() => setOrigin(null), []);

  return {
    triggerRef,
    origin,
    setOrigin,
    captureOrigin,
    clearOrigin,
  };
}

export interface MorphOverlaySurfaceProps
  extends Omit<
    React.ComponentPropsWithoutRef<typeof motion.div>,
    "initial" | "animate" | "exit" | "transition"
  > {
  origin?: MorphOriginSource | null;
  fallbackInitial?: React.ComponentPropsWithoutRef<typeof motion.div>["initial"];
  fallbackAnimate?: React.ComponentPropsWithoutRef<typeof motion.div>["animate"];
  fallbackExit?: React.ComponentPropsWithoutRef<typeof motion.div>["exit"];
  fallbackTransition?: React.ComponentPropsWithoutRef<typeof motion.div>["transition"];
  children: ReactNode;
}

/**
 * GPU-composited FLIP Container Transform surface for dialogs, centered modals,
 * and tablet/desktop drawers. Expands smoothly out of `origin` on mount and
 * shrinks straight back into `origin` on unmount (`AnimatePresence` aware).
 */
export const MorphOverlaySurface = forwardRef<HTMLDivElement, MorphOverlaySurfaceProps>(
  function MorphOverlaySurface(
    {
      origin,
      fallbackInitial,
      fallbackAnimate,
      fallbackExit,
      fallbackTransition,
      className,
      style,
      children,
      ...props
    },
    forwardedRef
  ) {
    const shouldReduceMotion = Boolean(useReducedMotion());
    const [isPresent, safeToRemove] = usePresence();
    const localRef = useRef<HTMLDivElement | null>(null);

    const setMergedRef = useCallback(
      (node: HTMLDivElement | null) => {
        localRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef]
    );

    const hasOrigin = Boolean(origin);
    const x = useMotionValue(0);
    const y = useMotionValue(0);
    const scale = useMotionValue(1);
    const opacity = useMotionValue(hasOrigin ? 0 : 1);

    const restingRectRef = useRef<MorphOriginRect | null>(null);
    const controlsRef = useRef<AnimationPlaybackControls[]>([]);
    const [isAnimating, setIsAnimating] = useState(hasOrigin);
    const hasEnteredRef = useRef(false);
    const wasPresentRef = useRef(false);

    const stopActiveControls = useCallback(() => {
      controlsRef.current.forEach((ctrl) => ctrl.stop());
      controlsRef.current = [];
    }, []);

    // Refresh resting rect when settled open (e.g., viewport resize or dynamic content)
    useEffect(() => {
      if (!hasOrigin || !isPresent || isAnimating || !localRef.current) return;
      const el = localRef.current;
      const updateResting = () => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          restingRectRef.current = { x: r.left, y: r.top, width: r.width, height: r.height };
        }
      };
      updateResting();
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(updateResting);
      ro.observe(el);
      return () => ro.disconnect();
    }, [hasOrigin, isPresent, isAnimating]);

    // Frame-0 pre-paint FLIP open & close choreography
    useIsomorphicLayoutEffect(() => {
      if (!hasOrigin) return;
      const el = localRef.current;
      if (!el) return;

      const resumingMidExit = isPresent && hasEnteredRef.current && !wasPresentRef.current;
      wasPresentRef.current = isPresent;

      stopActiveControls();
      let cancelled = false;
      let fallbackTimer: number | null = null;

      if (isPresent) {
        if (!hasEnteredRef.current) {
          hasEnteredRef.current = true;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            restingRectRef.current = { x: r.left, y: r.top, width: r.width, height: r.height };
          }
        }

        const targetRect = restingRectRef.current;
        const originRect = resolveMorphOriginRect(origin);

        if (shouldReduceMotion || !originRect || !targetRect) {
          x.set(0);
          y.set(0);
          scale.set(1);
          if (!resumingMidExit) opacity.set(0);
          setIsAnimating(true);
          const opCtrl = animate(opacity, 1, {
            duration: morphMotion.reduced.durationMs / 1000,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [opCtrl];
          opCtrl.then(() => {
            if (!cancelled) setIsAnimating(false);
          });
        } else {
          if (!resumingMidExit) {
            const flip = computeMorphFlipTransform(originRect, targetRect, {
              minScale: morphMotion.overlay.minScale,
              maxScale: morphMotion.overlay.maxScale,
            });
            x.set(flip.dx);
            y.set(flip.dy);
            scale.set(flip.scale);
            opacity.set(morphMotion.overlay.initialOpacity);
          }
          setIsAnimating(true);

          const openDuration = morphMotion.overlay.openDurationMs / 1000;
          const openEase = morphMotion.overlay.openEasing;
          const opDuration = Math.min(openDuration, 0.18);

          const scaleCtrl = animate(scale, 1, { duration: openDuration, ease: openEase });
          controlsRef.current = [
            animate(x, 0, { duration: openDuration, ease: openEase }),
            animate(y, 0, { duration: openDuration, ease: openEase }),
            scaleCtrl,
            animate(opacity, 1, { duration: opDuration, ease: openEase }),
          ];
          scaleCtrl.then(() => {
            if (!cancelled) setIsAnimating(false);
          });
        }
      } else {
        const targetRect = restingRectRef.current;
        const originRect = resolveMorphOriginRect(origin);
        setIsAnimating(true);

        const finishExit = () => {
          if (cancelled) return;
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          safeToRemove?.();
        };

        if (shouldReduceMotion || !originRect || !targetRect) {
          const dur = morphMotion.reduced.durationMs / 1000;
          fallbackTimer = window.setTimeout(finishExit, morphMotion.reduced.durationMs + 80);
          const opCtrl = animate(opacity, 0, {
            duration: dur,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [opCtrl];
          opCtrl.then(finishExit);
        } else {
          const flip = computeMorphFlipTransform(originRect, targetRect, {
            minScale: morphMotion.overlay.minScale,
            maxScale: morphMotion.overlay.maxScale,
          });
          const closeDuration = morphMotion.overlay.closeDurationMs / 1000;
          const closeEase = morphMotion.overlay.closeEasing;
          fallbackTimer = window.setTimeout(finishExit, morphMotion.overlay.closeDurationMs + 90);

          const scaleCtrl = animate(scale, flip.scale, {
            duration: closeDuration,
            ease: closeEase,
          });
          controlsRef.current = [
            animate(x, flip.dx, { duration: closeDuration, ease: closeEase }),
            animate(y, flip.dy, { duration: closeDuration, ease: closeEase }),
            scaleCtrl,
            animate(opacity, 0, {
              duration: Math.max(0.14, closeDuration - 0.03),
              delay: 0.03,
              ease: closeEase,
            }),
          ];
          scaleCtrl.then(finishExit);
        }
      }

      return () => {
        cancelled = true;
        if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
        stopActiveControls();
      };
    }, [hasOrigin, isPresent, origin, shouldReduceMotion, x, y, scale, opacity, safeToRemove, stopActiveControls]);

    if (!hasOrigin) {
      return (
        <motion.div
          ref={setMergedRef}
          initial={fallbackInitial}
          animate={fallbackAnimate}
          exit={fallbackExit}
          transition={fallbackTransition}
          className={className}
          style={style}
          {...props}
        >
          {children}
        </motion.div>
      );
    }

    return (
      <motion.div
        ref={setMergedRef}
        className={cn("transform-gpu", className)}
        style={{
          ...style,
          opacity,
          // Clear transform once settled open so nested portaled popovers never inherit a CSS containing block.
          ...(isAnimating
            ? {
                x,
                y,
                scale,
                willChange: "transform, opacity",
                contain: "layout style paint",
              }
            : {
                willChange: "auto",
              }),
        }}
        {...props}
      >
        {children}
      </motion.div>
    );
  }
);

export interface MorphPopoverSurfaceProps
  extends Omit<
    React.ComponentPropsWithoutRef<typeof motion.div>,
    "initial" | "animate" | "exit" | "transition"
  > {
  anchorRef?: React.RefObject<HTMLElement | null>;
  origin?: MorphOriginSource | null;
  scaleFrom?: number;
  children: ReactNode;
}

/**
 * Trigger-anchored popover / menu surface that expands directly out of its
 * trigger element (`transform-origin` computed from live rects) and shrinks
 * smoothly back into that same trigger on close.
 */
export const MorphPopoverSurface = forwardRef<HTMLDivElement, MorphPopoverSurfaceProps>(
  function MorphPopoverSurface(
    {
      anchorRef,
      origin,
      scaleFrom = morphMotion.popover.scaleFrom,
      className,
      style,
      children,
      ...props
    },
    forwardedRef
  ) {
    const shouldReduceMotion = Boolean(useReducedMotion());
    const [isPresent, safeToRemove] = usePresence();
    const localRef = useRef<HTMLDivElement | null>(null);

    const setMergedRef = useCallback(
      (node: HTMLDivElement | null) => {
        localRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef]
    );

    const scale = useMotionValue(1);
    const opacity = useMotionValue(0);
    const restingRectRef = useRef<MorphOriginRect | null>(null);
    const controlsRef = useRef<AnimationPlaybackControls[]>([]);
    const [isAnimating, setIsAnimating] = useState(true);
    const [transformOrigin, setTransformOrigin] = useState<string>("top right");

    const resolveTriggerRect = useCallback((): MorphOriginRect | null => {
      if (anchorRef?.current) {
        const live = readElementRect(anchorRef.current);
        if (live) return live;
      }
      return resolveMorphOriginRect(origin);
    }, [anchorRef, origin]);

    const stopActiveControls = useCallback(() => {
      controlsRef.current.forEach((ctrl) => ctrl.stop());
      controlsRef.current = [];
    }, []);

    useIsomorphicLayoutEffect(() => {
      const el = localRef.current;
      if (!el) return;

      stopActiveControls();
      let cancelled = false;
      let fallbackTimer: number | null = null;

      if (isPresent) {
        if (!restingRectRef.current) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            restingRectRef.current = { x: r.left, y: r.top, width: r.width, height: r.height };
          }
        }
        const popoverRect = restingRectRef.current;
        const triggerRect = resolveTriggerRect();
        if (popoverRect && triggerRect) {
          const pivot = computePopoverMorphOrigin(triggerRect, popoverRect);
          setTransformOrigin(pivot.cssTransformOrigin);
        }

        if (shouldReduceMotion) {
          scale.set(1);
          opacity.set(0);
          setIsAnimating(true);
          const ctrl = animate(opacity, 1, {
            duration: morphMotion.reduced.durationMs / 1000,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [ctrl];
          ctrl.then(() => {
            if (!cancelled) setIsAnimating(false);
          });
        } else {
          scale.set(scaleFrom);
          opacity.set(morphMotion.popover.initialOpacity);
          setIsAnimating(true);
          const dur = morphMotion.popover.openDurationMs / 1000;
          const ease = morphMotion.popover.openEasing;
          const scaleCtrl = animate(scale, 1, { duration: dur, ease });
          controlsRef.current = [
            scaleCtrl,
            animate(opacity, 1, { duration: Math.min(dur, 0.14), ease }),
          ];
          scaleCtrl.then(() => {
            if (!cancelled) setIsAnimating(false);
          });
        }
      } else {
        const popoverRect = restingRectRef.current;
        const triggerRect = resolveTriggerRect();
        if (popoverRect && triggerRect) {
          const pivot = computePopoverMorphOrigin(triggerRect, popoverRect);
          setTransformOrigin(pivot.cssTransformOrigin);
        }
        setIsAnimating(true);

        const finishExit = () => {
          if (cancelled) return;
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          safeToRemove?.();
        };

        if (shouldReduceMotion) {
          fallbackTimer = window.setTimeout(finishExit, morphMotion.reduced.durationMs + 80);
          const ctrl = animate(opacity, 0, {
            duration: morphMotion.reduced.durationMs / 1000,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [ctrl];
          ctrl.then(finishExit);
        } else {
          const dur = morphMotion.popover.closeDurationMs / 1000;
          const ease = morphMotion.popover.closeEasing;
          fallbackTimer = window.setTimeout(finishExit, morphMotion.popover.closeDurationMs + 80);
          const scaleCtrl = animate(scale, scaleFrom, { duration: dur, ease });
          controlsRef.current = [
            scaleCtrl,
            animate(opacity, 0, { duration: Math.max(0.1, dur - 0.02), ease }),
          ];
          scaleCtrl.then(finishExit);
        }
      }

      return () => {
        cancelled = true;
        if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
        stopActiveControls();
      };
    }, [isPresent, resolveTriggerRect, scaleFrom, shouldReduceMotion, scale, opacity, safeToRemove, stopActiveControls]);

    return (
      <motion.div
        ref={setMergedRef}
        className={cn("transform-gpu", className)}
        style={{
          ...style,
          opacity,
          transformOrigin,
          ...(isAnimating
            ? {
                scale,
                willChange: "transform, opacity",
                contain: "layout style paint",
              }
            : {
                willChange: "auto",
              }),
        }}
        {...props}
      >
        {children}
      </motion.div>
    );
  }
);

export interface MorphExpandableProps {
  open: boolean;
  /** Always-mounted header / trigger row rendered inside the unified morphing card */
  header: ReactNode;
  /** Expandable body rendered smoothly inside the exact same card container */
  children: ReactNode;
  /** Base container classes shared by both collapsed and expanded states */
  className?: string;
  /** Classes applied while collapsed */
  collapsedClassName?: string;
  /** Classes applied while expanded */
  expandedClassName?: string;
  /** Inner body wrapper className (e.g. top divider + padding inside clipped track) */
  bodyClassName?: string;
  openDurationMs?: number;
  closeDurationMs?: number;
  allowOverflowWhenOpen?: boolean;
}

/**
 * Single-container inline expand/shrink card component.
 * One persistent hairline card smoothly morphs its surface, border, and height
 * from the collapsed header row into the expanded state and shrinks straight back
 * into the same card on close.
 */
export function MorphExpandable({
  open,
  header,
  children,
  className = "",
  collapsedClassName = "border-transparent bg-[var(--color-canvas)]",
  expandedClassName = "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-xs",
  bodyClassName = "",
  openDurationMs = morphMotion.inline.openDurationMs,
  closeDurationMs = morphMotion.inline.closeDurationMs,
  allowOverflowWhenOpen = false,
}: MorphExpandableProps) {
  return (
    <div
      data-morph-expandable={open ? "expanded" : "collapsed"}
      className={cn(
        "rounded-xl border transition-[background-color,border-color,box-shadow] duration-[260ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
        open ? expandedClassName : collapsedClassName,
        className
      )}
    >
      {header}
      <MotionCollapse
        open={open}
        openDurationMs={openDurationMs}
        closeDurationMs={closeDurationMs}
        allowOverflowWhenOpen={allowOverflowWhenOpen}
        innerClassName={bodyClassName}
      >
        {children}
      </MotionCollapse>
    </div>
  );
}

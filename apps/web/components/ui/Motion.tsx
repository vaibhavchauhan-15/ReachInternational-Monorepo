"use client";

import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  type AnimationPlaybackControls,
} from "framer-motion";
import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

// Vercel / Linear standard easing curves
export const defaultTransitions = {
  duration: 0.2,
  ease: [0.16, 1, 0.3, 1] as const,
};

export const fastTransition = {
  duration: 0.15,
  ease: [0.16, 1, 0.3, 1] as const,
};

export const springTransition = {
  type: "spring" as const,
  stiffness: 400,
  damping: 30,
  mass: 0.8,
};

export const cardEntranceTransition = {
  duration: 0.4,
  ease: [0.16, 1, 0.3, 1] as const,
};

export function FadeIn({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
      transition={{ ...defaultTransitions, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function SlideUp({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
      transition={{ ...defaultTransitions, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function ScaleIn({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={{ opacity: 0, scale: reduceMotion ? 1 : 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: reduceMotion ? 1 : 0.98 }}
      transition={{ ...defaultTransitions, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerChildren({
  children,
  className = "",
  staggerDelay = 0.04,
}: {
  children: ReactNode;
  className?: string;
  staggerDelay?: number;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: { opacity: 0 },
        visible: {
          opacity: 1,
          transition: {
            staggerChildren: reduceMotion ? 0 : staggerDelay,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: reduceMotion ? 0 : 6 },
        visible: {
          opacity: 1,
          y: 0,
          transition: defaultTransitions,
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function AnimatedCounter({
  value,
  duration = 0.6,
  className = "",
}: {
  value: number;
  duration?: number;
  className?: string;
}) {
  const [displayValue, setDisplayValue] = useState(0);
  const displayValRef = useRef(0);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    // Respect reduced motion — jump straight to the value
    if (reduceMotion) {
      const handle = requestAnimationFrame(() => {
        setDisplayValue(value);
        displayValRef.current = value;
      });
      return () => cancelAnimationFrame(handle);
    }

    let startTimestamp: number | null = null;
    const startValue = displayValRef.current;
    const endValue = value;

    if (startValue === endValue) return;

    const step = (timestamp: number) => {
      if (!startTimestamp) startTimestamp = timestamp;
      const progress = Math.min((timestamp - startTimestamp) / (duration * 1000), 1);
      const easedProgress = 1 - Math.pow(1 - progress, 3);
      const current = Math.floor(startValue + (endValue - startValue) * easedProgress);
      setDisplayValue(current);
      displayValRef.current = current;

      if (progress < 1) {
        window.requestAnimationFrame(step);
      } else {
        setDisplayValue(endValue);
        displayValRef.current = endValue;
      }
    };

    const animId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(animId);
  }, [value, duration, reduceMotion]);

  return <span className={`inline-block font-bold tracking-tight tabular-nums ${className}`}>{displayValue}</span>;
}

export function AnimatedBadge({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.span
      initial={{ scale: reduceMotion ? 1 : 0.95, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={fastTransition}
      className={className}
    >
      {children}
    </motion.span>
  );
}

export function AnimatedProgress({
  value,
  max = 100,
  className = "",
  barClassName = "bg-[var(--color-link)]",
}: {
  value: number;
  max?: number;
  className?: string;
  barClassName?: string;
}) {
  const reduceMotion = useReducedMotion();
  const percentage = Math.min(Math.max((value / max) * 100, 0), 100);

  return (
    <div className={`w-full bg-[var(--color-hairline)] rounded-full h-1.5 overflow-hidden ${className}`}>
      <motion.div
        className={`h-full ${barClassName}`}
        initial={{ width: reduceMotion ? `${percentage}%` : 0 }}
        animate={{ width: `${percentage}%` }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] as const }}
      />
    </div>
  );
}

export const TAB_ENTER_TRANSITION = {
  duration: 0.22,
  ease: [0.22, 1, 0.36, 1] as const,
};

export const TAB_EXIT_TRANSITION = {
  duration: 0.14,
  ease: [0.32, 0.72, 0, 1] as const,
};

interface MotionTabGroupContextValue {
  switchCount: number;
  direction: 1 | -1;
}

const MotionTabGroupContext = createContext<MotionTabGroupContextValue | null>(null);

/**
 * Coordinates directional shared-axis transitions across `MotionTabPanel`
 * children so lazily mounted tabs enter smoothly on first visit without
 * animating on initial page load.
 */
export function MotionTabGroup({
  activeIndex,
  children,
  className = "",
}: {
  activeIndex: number;
  children: ReactNode;
  className?: string;
}) {
  const [tracker, setTracker] = useState({
    current: activeIndex,
    prev: activeIndex,
    switchCount: 0,
  });

  if (tracker.current !== activeIndex) {
    setTracker({
      prev: tracker.current,
      current: activeIndex,
      switchCount: tracker.switchCount + 1,
    });
  }

  const direction: 1 | -1 = tracker.current >= tracker.prev ? 1 : -1;

  const value = useMemo<MotionTabGroupContextValue>(
    () => ({ switchCount: tracker.switchCount, direction }),
    [tracker.switchCount, direction]
  );

  return (
    <MotionTabGroupContext.Provider value={value}>
      <div className={`relative overflow-x-clip ${className}`}>{children}</div>
    </MotionTabGroupContext.Provider>
  );
}

/**
 * Kept-alive directional tab panel. Overlapping exit + enter removes any
 * `mode="wait"` blank gap while preserving form inputs, scroll position, and
 * fetched tab data when switching back and forth.
 */
export function MotionTabPanel({
  active,
  index,
  activeIndex,
  distance = 16,
  keepMounted = true,
  className = "",
  children,
}: {
  active: boolean;
  index: number;
  activeIndex: number;
  distance?: number;
  keepMounted?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const groupCtx = useContext(MotionTabGroupContext);

  const [{ mountAnimated, mountDir }] = useState(() => ({
    mountAnimated: Boolean(active && groupCtx && groupCtx.switchCount > 0 && !reduceMotion),
    mountDir: groupCtx?.direction ?? (1 as const),
  }));

  const [prevActive, setPrevActive] = useState(active);
  const [phase, setPhase] = useState<"active" | "exiting" | "hidden">(
    active ? "active" : "hidden"
  );

  if (prevActive !== active) {
    setPrevActive(active);
    if (active) {
      setPhase("active");
    } else if (!reduceMotion) {
      setPhase("exiting");
    } else {
      setPhase("hidden");
    }
  }

  const x = useMotionValue(mountAnimated ? mountDir * distance : 0);
  const opacity = useMotionValue(active ? (mountAnimated ? 0 : 1) : 0);
  const scale = useMotionValue(mountAnimated ? 0.994 : 1);

  const isFirstEffectRef = useRef(true);
  const wasActiveRef = useRef(active);
  const prevActiveIdxRef = useRef(activeIndex);
  const pendingEnterDirRef = useRef<1 | -1 | null>(mountAnimated ? mountDir : null);
  const controlsRef = useRef<AnimationPlaybackControls[]>([]);

  useEffect(() => {
    controlsRef.current.forEach((ctrl) => ctrl.stop());
    controlsRef.current = [];
    let cancelled = false;

    const wasActive = wasActiveRef.current;
    const prevIdx = prevActiveIdxRef.current;

    if (!isFirstEffectRef.current) {
      if (active && !wasActive) {
        pendingEnterDirRef.current = index >= prevIdx ? 1 : -1;
      } else if (!active && wasActive) {
        pendingEnterDirRef.current = null;
      }
    }

    isFirstEffectRef.current = false;
    wasActiveRef.current = active;
    prevActiveIdxRef.current = activeIndex;

    if (active) {
      const pendingDir = pendingEnterDirRef.current;
      if (pendingDir !== null && !reduceMotion) {
        x.set(pendingDir * distance);
        opacity.set(0);
        scale.set(0.994);
        const enterOpacity = animate(opacity, 1, TAB_ENTER_TRANSITION);
        controlsRef.current = [
          animate(x, 0, TAB_ENTER_TRANSITION),
          enterOpacity,
          animate(scale, 1, TAB_ENTER_TRANSITION),
        ];
        enterOpacity.then(() => {
          if (!cancelled) {
            pendingEnterDirRef.current = null;
          }
        });
      } else {
        pendingEnterDirRef.current = null;
        x.set(0);
        opacity.set(1);
        scale.set(1);
      }
    } else if (wasActive && !reduceMotion) {
      const dir = activeIndex >= index ? 1 : -1;
      const exitX = -dir * Math.round(distance * 0.65);
      const exitOpacity = animate(opacity, 0, TAB_EXIT_TRANSITION);
      controlsRef.current = [
        animate(x, exitX, TAB_EXIT_TRANSITION),
        exitOpacity,
        animate(scale, 0.994, TAB_EXIT_TRANSITION),
      ];
      exitOpacity.then(() => {
        if (!cancelled) {
          setPhase("hidden");
        }
      });
    } else {
      x.set(0);
      opacity.set(0);
      scale.set(1);
    }

    return () => {
      cancelled = true;
      controlsRef.current.forEach((ctrl) => ctrl.stop());
    };
  }, [active, activeIndex, index, distance, reduceMotion, x, opacity, scale]);

  if (!keepMounted && phase === "hidden" && !active) {
    return null;
  }

  const layoutClass =
    phase === "exiting"
      ? "absolute inset-x-0 top-0 z-10 pointer-events-none select-none"
      : phase === "hidden"
      ? "hidden"
      : "relative z-20";

  return (
    <motion.div
      style={{ x, opacity, scale, willChange: phase === "hidden" ? "auto" : "transform, opacity" }}
      aria-hidden={!active}
      inert={!active ? true : undefined}
      className={`${layoutClass} ${className}`}
    >
      {children}
    </motion.div>
  );
}

/**
 * Directional glide transition for shared single-container views whose
 * children filter/re-map in place (e.g., Daily Running Logs: Machine / Clients / Operator).
 */
export function MotionDirectionalContent({
  activeKey,
  index,
  distance = 14,
  className = "",
  children,
}: {
  activeKey: string;
  index: number;
  distance?: number;
  className?: string;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const [tracker, setTracker] = useState({
    key: activeKey,
    index,
    prevIndex: index,
    switchCount: 0,
  });

  if (tracker.key !== activeKey) {
    setTracker({
      key: activeKey,
      index,
      prevIndex: tracker.index,
      switchCount: tracker.switchCount + 1,
    });
  }

  const dir = tracker.index >= tracker.prevIndex ? 1 : -1;
  const shouldAnimateMount = tracker.switchCount > 0 && !reduceMotion;

  return (
    <div className="overflow-x-clip">
      <motion.div
        key={activeKey}
        initial={
          shouldAnimateMount
            ? { opacity: 0, x: dir * distance, scale: 0.994 }
            : false
        }
        animate={{ opacity: 1, x: 0, scale: 1 }}
        transition={TAB_ENTER_TRANSITION}
        className={className}
      >
        {children}
      </motion.div>
    </div>
  );
}

export { AnimatePresence };

/**
 * Retains the last truthy value so error/warning banners keep their exact text,
 * icon, and tone while `MotionCollapse` smoothly shrinks them to 0px.
 */
export function useRetainedValue<T>(value: T): T {
  const isPresent =
    value !== null && value !== undefined && value !== false && value !== "";
  const [retained, setRetained] = useState<T>(value);

  if (isPresent && !Object.is(retained, value)) {
    setRetained(value);
  }

  return isPresent ? value : retained;
}

const COLLAPSE_OPEN_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const COLLAPSE_CLOSE_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";
const COLLAPSE_CONTENT_CLOSE_EASE = "cubic-bezier(0.4, 0, 1, 1)";

export interface MotionCollapseProps {
  open: boolean;
  /** Open duration in ms (default 260ms). */
  openDurationMs?: number;
  /** Close duration in ms (default 200ms). */
  closeDurationMs?: number;
  /** Allow overflow once fully expanded (useful for nested popovers or focus rings). */
  allowOverflowWhenOpen?: boolean;
  /** Animate open even when initially mounted with `open={true}`. Default false. */
  animateOnMount?: boolean;
  /** Outer grid wrapper className (use e.g. `!mt-0` inside `space-y-*` parents). */
  className?: string;
  /** Inner content wrapper className (place spacing/padding here so 0fr collapses to true 0px). */
  innerClassName?: string;
  /** Optional subtle vertical translate offset in px while entering/exiting (default 4). */
  slideOffset?: number;
  children: ReactNode;
}

/**
 * Smooth, layout-safe expand/collapse container using CSS Grid `0fr ↔ 1fr`.
 * Avoids Framer Motion `PopChild`/`PopChildMeasure` layout jumps and padding snaps
 * across mobile, tablet, desktop, and dynamic font scales.
 */
export function MotionCollapse({
  open,
  openDurationMs = 260,
  closeDurationMs = 200,
  allowOverflowWhenOpen = false,
  animateOnMount = false,
  className = "",
  innerClassName = "",
  slideOffset = 4,
  children,
}: MotionCollapseProps) {
  const reduceMotion = Boolean(useReducedMotion());
  const gridRef = useRef<HTMLDivElement>(null);

  const [shouldRender, setShouldRender] = useState(open);
  const [isExpanded, setIsExpanded] = useState(
    open && (!animateOnMount || reduceMotion)
  );
  const [allowOverflow, setAllowOverflow] = useState(
    open && allowOverflowWhenOpen && (!animateOnMount || reduceMotion)
  );
  const [prevOpen, setPrevOpen] = useState(open);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setShouldRender(true);
      setAllowOverflow(false);
      if (reduceMotion) {
        setIsExpanded(true);
      } else if (!shouldRender) {
        setIsExpanded(false);
      } else {
        // Re-opening mid-exit: flip straight back toward 1fr for seamless reversal.
        setIsExpanded(true);
      }
    } else {
      setIsExpanded(false);
      setAllowOverflow(false);
      if (reduceMotion) {
        setShouldRender(false);
      }
    }
  }

  // Commit frame 1 at `0fr` before expanding to `1fr` on all browsers (incl. iOS Safari).
  useEffect(() => {
    if (!open || !shouldRender || isExpanded || reduceMotion) return;
    let innerRaf = 0;
    const outerRaf = requestAnimationFrame(() => {
      innerRaf = requestAnimationFrame(() => {
        setIsExpanded(true);
      });
    });
    return () => {
      cancelAnimationFrame(outerRaf);
      if (innerRaf) cancelAnimationFrame(innerRaf);
    };
  }, [open, shouldRender, isExpanded, reduceMotion]);

  // Safety unmount in case `transitionend` is skipped (background tab / reduced motion CSS).
  useEffect(() => {
    if (open || !shouldRender) return;
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, (reduceMotion ? 0 : closeDurationMs) + 80);
    return () => window.clearTimeout(timer);
  }, [open, shouldRender, closeDurationMs, reduceMotion]);

  if (!shouldRender) return null;

  const isClosing = !open;
  const gridDuration = reduceMotion
    ? 0
    : isExpanded
      ? openDurationMs
      : closeDurationMs;
  const contentDuration = reduceMotion
    ? 0
    : isExpanded
      ? Math.max(140, openDurationMs - 50)
      : Math.max(110, closeDurationMs - 60);

  return (
    <div
      ref={gridRef}
      aria-hidden={isClosing || undefined}
      inert={isClosing || undefined}
      data-motion-collapse={isExpanded ? "open" : "closed"}
      onTransitionEnd={(e) => {
        if (e.target !== gridRef.current || e.propertyName !== "grid-template-rows") {
          return;
        }
        if (open && allowOverflowWhenOpen) {
          setAllowOverflow(true);
        } else if (!open) {
          setShouldRender(false);
        }
      }}
      style={{
        display: "grid",
        gridTemplateRows: isExpanded ? "1fr" : "0fr",
        transitionProperty: reduceMotion ? "none" : "grid-template-rows",
        transitionDuration: `${gridDuration}ms`,
        transitionTimingFunction: isExpanded
          ? COLLAPSE_OPEN_EASE
          : COLLAPSE_CLOSE_EASE,
        willChange: reduceMotion || (isExpanded && allowOverflow) ? "auto" : "grid-template-rows",
      }}
      className={`motion-reduce:transition-none ${isClosing ? "pointer-events-none" : ""} ${className}`}
    >
      <div
        className={`min-h-0 ${allowOverflow && open && isExpanded ? "overflow-visible" : "overflow-hidden"}`}
      >
        <div
          style={{
            opacity: isExpanded ? 1 : 0,
            transform: reduceMotion
              ? "none"
              : isExpanded
                ? "translate3d(0, 0, 0)"
                : `translate3d(0, -${slideOffset}px, 0)`,
            transitionProperty: reduceMotion ? "none" : "opacity, transform",
            transitionDuration: `${contentDuration}ms`,
            transitionDelay: !reduceMotion && isExpanded ? "30ms" : "0ms",
            transitionTimingFunction: isExpanded
              ? COLLAPSE_OPEN_EASE
              : COLLAPSE_CONTENT_CLOSE_EASE,
          }}
          className={`motion-reduce:transition-none motion-reduce:transform-none ${innerClassName}`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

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
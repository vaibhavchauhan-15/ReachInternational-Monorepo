/**
 * Spectrum UI — SwipeToDelete
 *
 * A swipeable list-item wrapper that reveals a delete action, iOS style. Drag
 * the row left to uncover the delete zone; the zone is completely invisible at
 * rest (opacity 0 until the card has moved ≥ 4px) so zero delete colour can
 * bleed through behind the card. Releasing past the commit distance (≥ 40% of
 * the row width) or with a fling (≥ 800 px/s) commits; releases below it snap
 * back with the canonical critically-damped spring. The exit animation is a
 * single shared token table (`deleteMotion` from @reachinternational/design-tokens)
 * used identically on Web and Native Mobile — transform + opacity on exit,
 * height/margin collapse via the platform layout mechanism, reduced-motion
 * aware (transform 0ms, opacity 120ms linear, collapse instant).
 *
 * Pointer/keyboard commits (button, menu, Delete key) use the shorter
 * pointer keyframe clock (exit 160ms + collapse starting at 80ms, total 280ms).
 *
 * A tiny state machine (idle → dragging → exiting → removed, or back to idle)
 * makes repeat deletes idempotent and pointer events are disabled during exit.
 *
 * Dependencies: framer-motion, lucide-react, @reachinternational/design-tokens, @/lib/utils
 *
 * @example
 * <SwipeToDelete label="email from Ava" onDelete={() => removeEmail(id)}>
 *   <EmailRow />
 * </SwipeToDelete>
 */

'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  motion,
  useAnimationControls,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
} from 'framer-motion';
import type { PanInfo } from 'framer-motion';
import { Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { deleteMotion, DELETE_ZONE_REVEAL_DP } from '@reachinternational/design-tokens';
import type { ReactNode } from 'react';

// ─── Types & Context ──────────────────────────────────────────────────────────

export interface SwipeToDeleteContextValue {
  triggerDelete: () => void;
  isDeleting: boolean;
}

export const SwipeToDeleteContext = createContext<SwipeToDeleteContextValue | null>(null);

export function useSwipeToDelete() {
  return useContext(SwipeToDeleteContext);
}

export interface SwipeToDeleteProps {
  /** Fires once the collapse animation finishes; remove the item here */
  onDelete: () => void;
  /** Row content rendered on the draggable surface */
  children: ReactNode;
  /** Accessible name of the row; also used for the delete button label. Default "item" */
  label?: string;
  /** Width in pixels of the revealed delete zone when the row is narrow.
   *  Defaults to 40% of the measured row width (commit distance). */
  actionWidth?: number;
  /** Nudge the row on hover/focus to preview the delete zone (pointer devices). Default true */
  revealOnHover?: boolean;
  /** How far in pixels the row nudges left for the hover preview. Default 56 */
  hoverPeek?: number;
  /** Disables dragging, the delete zone and keyboard deletion */
  disabled?: boolean;
  /** Corner radius (px) shared by the card surface and the delete layer. List
   *  rows are full-width and use 0; pass a token value for radius cards. */
  radius?: number;
  /** Additional classes merged with the default wrapper styles */
  className?: string;
}

// ─── Easing helpers (readonly token arrays → framer tuples) ───────────────────

const EXIT_EASE: [number, number, number, number] = [
  deleteMotion.exit.swipe.easing[0],
  deleteMotion.exit.swipe.easing[1],
  deleteMotion.exit.swipe.easing[2],
  deleteMotion.exit.swipe.easing[3],
];
const COLLAPSE_EASE: [number, number, number, number] = [
  deleteMotion.collapse.swipe.easing[0],
  deleteMotion.collapse.swipe.easing[1],
  deleteMotion.collapse.swipe.easing[2],
  deleteMotion.collapse.swipe.easing[3],
];

type DeleteSource = 'swipe' | 'pointer';

// ─── Hooks ───────────────────────────────────────────────────────────────────

const HOVER_QUERY = '(hover: hover) and (pointer: fine)';
const subscribeHover = (onChange: () => void) => {
  if (typeof window === 'undefined') return () => {};
  const mq = window.matchMedia(HOVER_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
};
const getHover = () => {
  if (typeof window === 'undefined') return false;
  return window.matchMedia(HOVER_QUERY).matches;
};
const getHoverOnServer = () => false;

/** True on devices with a real hover (mouse/trackpad); false for touch and on the server */
function useCanHover() {
  return useSyncExternalStore(subscribeHover, getHover, getHoverOnServer);
}

// ─── Component ───────────────────────────────────────────────────────────────

export function SwipeToDelete({
  onDelete,
  children,
  label = 'item',
  actionWidth = 96,
  revealOnHover = true,
  hoverPeek = 56,
  disabled = false,
  radius = 0,
  className,
}: SwipeToDeleteProps) {
  const shouldReduceMotion = useReducedMotion();
  const canHover = useCanHover();
  const outerRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const rowControls = useAnimationControls();
  const outerControls = useAnimationControls();
  const [isDeleting, setIsDeleting] = useState(false);
  const [pastThreshold, setPastThreshold] = useState(false);
  const [peeked, setPeeked] = useState(false);

  // Phase machine: idle → dragging → exiting → removed (or back to idle).
  // Guarded by refs only — no per-frame React state.
  const phaseRef = useRef<'idle' | 'dragging' | 'exiting' | 'removed'>('idle');
  const committedRef = useRef(false);
  const draggingRef = useRef(false);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const measuredWidthRef = useRef(0);

  // Measure the row width (ResizeObserver — never a read in a move handler)
  useEffect(() => {
    const node = outerRef.current;
    if (!node) return;
    const measure = () => {
      measuredWidthRef.current = node.offsetWidth;
      setMeasuredWidth(node.offsetWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const rowWidth = Math.max(measuredWidth, actionWidth);
  const zoneWidth = Math.max(actionWidth, Math.round(rowWidth * deleteMotion.commit.distanceFraction));

  // The icon is always centred in whatever part of the zone is uncovered
  const exposed = useTransform(x, (latest) => Math.min(zoneWidth, Math.max(0, -latest)));

  // Red layer opacity: 0 until the card has moved ≥ 4px — zero red at rest.
  const deleteZoneOpacity = useTransform(x, (latest) => {
    if (isDeleting) return 1;
    if (latest >= -DELETE_ZONE_REVEAL_DP) return 0;
    return Math.min(1, Math.max(0, -latest / 18));
  });

  const deleteZonePointerEvents = useTransform(x, (latest) =>
    isDeleting || latest <= -10 ? 'auto' : 'none'
  );

  // Pop the trash icon exactly when the drag crosses the commit point
  useMotionValueEvent(x, 'change', (latest) => {
    const commitDistance = Math.round(
      Math.max(measuredWidthRef.current, actionWidth) * deleteMotion.commit.distanceFraction
    );
    const zone = Math.max(actionWidth, Math.round(measuredWidthRef.current * deleteMotion.commit.distanceFraction));
    setPastThreshold(latest <= -commitDistance);
    setPeeked(latest <= -Math.min(hoverPeek, zone) + 1);
  });

  // Rest position for pointer users: peeked while hovered/focused, closed otherwise
  const settle = useCallback(() => {
    if (committedRef.current || draggingRef.current) return;
    const wantPeek =
      revealOnHover && canHover && !disabled && (hoveredRef.current || focusedRef.current);
    void rowControls.start({
      x: wantPeek ? -Math.min(hoverPeek, zoneWidth) : 0,
      transition: shouldReduceMotion ? { duration: 0 } : wantPeek ? PEEK_SPRING : SNAP_BACK_SPRING,
    });
  }, [revealOnHover, canHover, disabled, hoverPeek, zoneWidth, rowControls, shouldReduceMotion]);

  const runExit = useCallback(
    async (source: DeleteSource) => {
      if (disabled || committedRef.current) return;
      committedRef.current = true;
      phaseRef.current = 'exiting';
      setIsDeleting(true);

      const node = outerRef.current;
      const height = node?.offsetHeight ?? 0;
      const marginBottom = node ? getComputedStyle(node).marginBottom : 0;
      const rowWidth = Math.max(measuredWidthRef.current, actionWidth);

      if (shouldReduceMotion) {
        // Reduced motion: no transform, 120ms linear opacity, instant collapse.
        void rowControls.start({ opacity: 0, transition: { duration: 0.12, ease: 'linear' } });
        outerControls.set({ height, marginBottom });
        await outerControls.start({ height: 0, marginBottom: 0, transition: { duration: 0 } });
      } else if (source === 'swipe') {
        // Exit: translateX → ±container width (200ms, cubic-bezier(0.4,0,1,1));
        // opacity 1→0 over the final 140ms (delayed 60ms).
        void rowControls.start({
          x: -Math.max(rowWidth, 1),
          opacity: 0,
          transition: {
            x: { duration: deleteMotion.exit.swipe.durationMs / 1000, ease: EXIT_EASE },
            opacity: {
              delay: deleteMotion.exit.swipe.opacityDelayMs / 1000,
              duration: deleteMotion.exit.swipe.opacityDurationMs / 1000,
              ease: 'linear',
            },
          },
        });
        // Collapse (height + margin → 0, siblings reflow): 220ms
        // cubic-bezier(0.2,0,0,1), starting 120ms after the exit start.
        outerControls.set({ height, marginBottom });
        await outerControls.start({
          height: 0,
          marginBottom: 0,
          transition: {
            height: { delay: deleteMotion.collapse.swipe.delayMs / 1000, duration: deleteMotion.collapse.swipe.durationMs / 1000, ease: COLLAPSE_EASE },
            marginBottom: { delay: deleteMotion.collapse.swipe.delayMs / 1000, duration: deleteMotion.collapse.swipe.durationMs / 1000, ease: COLLAPSE_EASE },
          },
        });
      } else {
        // Pointer/keyboard: opacity 1→0 + translateX 16px, 160ms, same easing.
        void rowControls.start({
          x: -deleteMotion.exit.pointer.translateXPx,
          opacity: 0,
          transition: {
            x: { duration: deleteMotion.exit.pointer.durationMs / 1000, ease: EXIT_EASE },
            opacity: { duration: deleteMotion.exit.pointer.durationMs / 1000, ease: EXIT_EASE },
          },
        });
        // Collapse: 200ms, same easing, starting 80ms after the exit start.
        outerControls.set({ height, marginBottom });
        await outerControls.start({
          height: 0,
          marginBottom: 0,
          transition: {
            height: { delay: deleteMotion.collapse.pointer.delayMs / 1000, duration: deleteMotion.collapse.pointer.durationMs / 1000, ease: COLLAPSE_EASE },
            marginBottom: { delay: deleteMotion.collapse.pointer.delayMs / 1000, duration: deleteMotion.collapse.pointer.durationMs / 1000, ease: COLLAPSE_EASE },
          },
        });
      }

      phaseRef.current = 'removed';
      onDelete();
},
      [disabled, shouldReduceMotion, rowControls, outerControls, onDelete, actionWidth],
    );

  const commit = useCallback(
    (source: DeleteSource) => {
      void runExit(source);
    },
    [runExit],
  );

  const handleDragEnd = useCallback(
    (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
      draggingRef.current = false;
      if (committedRef.current) return;
      const rowWidth = Math.max(measuredWidthRef.current, actionWidth);
      const commitX = -Math.max(1, Math.round(rowWidth * deleteMotion.commit.distanceFraction));
      if (x.get() <= commitX || info.velocity.x < -deleteMotion.commit.velocityXPerSecond) {
        commit('swipe');
      } else {
        settle();
      }
    },
    [x, commit, settle, actionWidth],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (disabled || event.target !== event.currentTarget) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        commit('pointer');
      }
    },
    [disabled, commit],
  );

  const contextValue = useMemo(
    () => ({
      triggerDelete: () => commit('pointer'),
      isDeleting,
    }),
    [commit, isDeleting],
  );

  const sharedRadius = Math.max(0, Math.round(radius));

  return (
    <SwipeToDeleteContext.Provider value={contextValue}>
      <motion.div
        ref={outerRef}
        role="group"
        aria-label={label}
        tabIndex={disabled ? -1 : 0}
        onKeyDown={handleKeyDown}
        onPointerEnter={() => {
          hoveredRef.current = true;
          settle();
        }}
        onPointerLeave={() => {
          hoveredRef.current = false;
          settle();
        }}
        onFocus={() => {
          focusedRef.current = true;
          settle();
        }}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          focusedRef.current = false;
          settle();
        }}
        initial={false}
        animate={outerControls}
        style={{ borderRadius: sharedRadius }}
        className={cn(
          'group/swipe relative w-full',
          'focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-neutral-950 dark:focus-visible:ring-neutral-300',
          isDeleting && 'pointer-events-none overflow-hidden',
          className,
        )}
      >
        {/* ONE shared clipping wrapper for the card + delete layer: hidden
            overflow + contain: paint + isolation, and the layer shares the
            card radius so no delete colour can peek at rounded corners. */}
        <div
          className="relative w-full bg-[var(--color-canvas-elevated)]"
          style={{ overflow: 'hidden', contain: 'paint', isolation: 'isolate', borderRadius: sharedRadius }}
        >
          {/* Delete zone: revealed only once the card has moved ≥ 4px.
              Completely hidden (opacity 0) at rest so zero red shows behind the card.
              Layer radius = card radius (clipped by the shared wrapper). */}
          <motion.button
            type="button"
            tabIndex={-1}
            aria-label={`Delete ${label}`}
            disabled={disabled || isDeleting}
            onClick={() => commit('pointer')}
            style={{
              width: zoneWidth,
              borderRadius: sharedRadius,
              opacity: deleteZoneOpacity,
              pointerEvents: deleteZonePointerEvents as any,
            }}
            className={cn(
              'absolute inset-y-0 right-0 bg-[var(--color-error)] text-white outline-hidden transition-colors duration-150 cursor-pointer',
              'hover:bg-[var(--color-error-deep)] disabled:pointer-events-none',
            )}
          >
            <motion.span
              aria-hidden="true"
              className="absolute inset-y-0 right-0 flex items-center justify-center"
              style={{ width: exposed }}
            >
              <motion.span
                className="flex"
                initial={false}
                animate={{
                  scale: shouldReduceMotion || pastThreshold ? 1 : peeked ? 0.9 : 0.7,
                }}
                transition={
                  shouldReduceMotion
                    ? { duration: 0 }
                    : pastThreshold
                      ? ICON_POP_SPRING
                      : ICON_REST_SPRING
                }
              >
                <Trash2 size={16} aria-hidden="true" />
              </motion.span>
            </motion.span>
          </motion.button>

          {/* Draggable row (fully opaque card surface) */}
          <motion.div
            drag={disabled || isDeleting ? false : 'x'}
            dragConstraints={{ left: -zoneWidth, right: 0 }}
            dragElastic={DRAG_ELASTIC}
            dragMomentum={false}
            onDragStart={() => {
              draggingRef.current = true;
              phaseRef.current = 'dragging';
            }}
            onDragEnd={handleDragEnd}
            initial={false}
            animate={rowControls}
            style={{ x, borderRadius: sharedRadius }}
            className={cn(
              'relative w-full touch-pan-y select-none bg-[var(--color-canvas-elevated)]',
              !disabled && !isDeleting && 'cursor-grab active:cursor-grabbing',
            )}
          >
            {children}
          </motion.div>
        </div>

        <span role="status" aria-live="polite" className="sr-only">
          {isDeleting ? `${label} deleted` : ''}
        </span>
      </motion.div>
    </SwipeToDeleteContext.Provider>
  );
}

// ─── Constants ───────────────────────────────────────────────────────────────
/** Firm resistance past fully open; no rightward overdrag at all */
const DRAG_ELASTIC = { left: 0.15, right: 0 } as const;

const SNAP_BACK_SPRING = {
  type: 'spring',
  stiffness: deleteMotion.cancel.spring.stiffness,
  damping: deleteMotion.cancel.spring.damping,
  mass: deleteMotion.cancel.spring.mass,
} as const;
const PEEK_SPRING = { type: 'spring', stiffness: 520, damping: 40 } as const;
const ICON_POP_SPRING = { type: 'spring', stiffness: 520, damping: 18 } as const;
const ICON_REST_SPRING = { type: 'spring', stiffness: 400, damping: 30 } as const;
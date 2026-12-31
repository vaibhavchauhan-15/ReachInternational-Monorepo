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
  clampMorphValue,
  computeContainerMorphFrame,
  computeSafePopoverFrame,
  isMorphOriginInViewport,
  isValidMorphRect,
  type MorphOriginRect,
} from "@reachinternational/utils";
import { cn } from "@/lib/utils";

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

interface OuterChromeInsets {
  bt: number;
  br: number;
  bb: number;
  pl: number;
  pr: number;
  pb: number;
  pt: number;
  bl: number;
}

function readChromeInsets(el: HTMLElement): OuterChromeInsets {
  const cs = window.getComputedStyle(el);
  const num = (v: string) => {
    const parsed = parseFloat(v);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    bt: num(cs.borderTopWidth),
    br: num(cs.borderRightWidth),
    bb: num(cs.borderBottomWidth),
    bl: num(cs.borderLeftWidth),
    pt: num(cs.paddingTop),
    pr: num(cs.paddingRight),
    pb: num(cs.paddingBottom),
    pl: num(cs.paddingLeft),
  };
}

function isVisibleCssColor(color: string | undefined | null): color is string {
  if (!color || color === "transparent") return false;
  const rgbaMatch = color.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbaMatch) {
    const parts = rgbaMatch[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length >= 4) {
      const alpha = parseFloat(parts[3]);
      if (Number.isFinite(alpha) && alpha <= 0.01) return false;
    }
  }
  return true;
}

function syncGhostFromElement(
  sourceEl: HTMLElement | null,
  ghost: HTMLDivElement,
  fallbackSpan: HTMLSpanElement | null,
  fallbackLabel?: string
): void {
  if (!sourceEl || !sourceEl.isConnected) {
    ghost.removeAttribute("data-morph-cloned");
    Array.from(ghost.childNodes).forEach((node) => {
      if (node !== fallbackSpan) node.remove();
    });
    if (fallbackSpan) {
      fallbackSpan.style.display = "";
      fallbackSpan.textContent = fallbackLabel || "";
    }
    ghost.style.padding = "";
    ghost.style.gap = "";
    ghost.style.fontFamily = "";
    ghost.style.fontSize = "";
    ghost.style.fontWeight = "";
    ghost.style.letterSpacing = "";
    ghost.style.lineHeight = "";
    ghost.style.color = "";
    ghost.style.justifyContent = "";
    ghost.style.flexDirection = "";
    ghost.style.border = "";
    return;
  }

  let cs: CSSStyleDeclaration | null = null;
  try {
    cs = window.getComputedStyle(sourceEl);
  } catch {
    // Ignore computedStyle errors
  }

  Array.from(ghost.childNodes).forEach((node) => {
    if (node !== fallbackSpan) node.remove();
  });
  if (fallbackSpan) fallbackSpan.style.display = "none";

  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  while (clone.firstChild) {
    ghost.appendChild(clone.firstChild);
  }

  if (cs) {
    ghost.style.boxSizing = "border-box";
    ghost.style.borderTopWidth = cs.borderTopWidth;
    ghost.style.borderRightWidth = cs.borderRightWidth;
    ghost.style.borderBottomWidth = cs.borderBottomWidth;
    ghost.style.borderLeftWidth = cs.borderLeftWidth;
    ghost.style.borderStyle = "solid";
    ghost.style.borderColor = "transparent";
    ghost.style.padding = `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`;
    ghost.style.gap = cs.gap;
    ghost.style.flexDirection = cs.flexDirection === "column" ? "column" : "row";
    ghost.style.alignItems = cs.alignItems || "center";
    ghost.style.justifyContent = cs.justifyContent || "center";
    ghost.style.fontFamily = cs.fontFamily;
    ghost.style.fontSize = cs.fontSize;
    ghost.style.fontWeight = cs.fontWeight;
    ghost.style.letterSpacing = cs.letterSpacing;
    ghost.style.lineHeight = cs.lineHeight;
    ghost.style.color = cs.color;
    ghost.style.whiteSpace = cs.whiteSpace || "nowrap";
  }
  ghost.setAttribute("data-morph-cloned", "true");
}

// Reference-counted active hidden triggers so unmount, route change, or interruption always restores visibility.
const activeHiddenElements = new Map<HTMLElement, number>();

export function hideMorphSourceElement(el: HTMLElement | null | undefined): void {
  if (!el || !el.isConnected) return;
  const count = (activeHiddenElements.get(el) ?? 0) + 1;
  activeHiddenElements.set(el, count);
  if (el.getAttribute("data-morph-source-hidden") !== "true") {
    el.setAttribute("data-morph-source-hidden", "true");
    el.dataset.morphPrevTransition = el.style.transition || "";
    el.style.transition = "none";
    el.style.opacity = "0";
  }
}

export function restoreMorphSourceElement(
  el: HTMLElement | null | undefined,
  force = false
): void {
  if (!el) return;
  const current = activeHiddenElements.get(el) ?? 0;
  const next = force ? 0 : Math.max(0, current - 1);
  if (next === 0) {
    activeHiddenElements.delete(el);
    if (el.getAttribute("data-morph-source-hidden") === "true") {
      el.removeAttribute("data-morph-source-hidden");
      const prevTransition = el.dataset.morphPrevTransition ?? "";
      delete el.dataset.morphPrevTransition;
      el.style.transition = "none";
      el.style.opacity = "";
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          if (el.getAttribute("data-morph-source-hidden") !== "true") {
            el.style.transition = prevTransition;
          }
        });
      } else {
        el.style.transition = prevTransition;
      }
    }
  } else {
    activeHiddenElements.set(el, next);
  }
}

export function restoreAllMorphSourceElements(): void {
  for (const el of Array.from(activeHiddenElements.keys())) {
    restoreMorphSourceElement(el, true);
  }
}

function readElementSnapshot(
  el: HTMLElement | null | undefined,
  ghostLabelOverride?: string
): MorphOriginRect | null {
  if (!el || !el.isConnected || typeof el.getBoundingClientRect !== "function") {
    return null;
  }
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;

  let cs: CSSStyleDeclaration | null = null;
  try {
    cs = window.getComputedStyle(el);
  } catch {
    // Ignore computedStyle lookup errors
  }

  // Preserve exact subpixel bounds when unscaled; reconstruct unscaled center+layout box
  // when actively press-scaled via `transform` (.motion-press) OR CSS individual `scale` (Tailwind v4 active:scale-95).
  const isScaled = Boolean(
    (cs?.transform && cs.transform !== "none") ||
      (cs?.scale && cs.scale !== "none" && cs.scale !== "1") ||
      (cs?.translate && cs.translate !== "none" && cs.translate !== "0px") ||
      (cs?.rotate && cs.rotate !== "none" && cs.rotate !== "0deg") ||
      Math.abs(r.width - el.offsetWidth) > 0.99 ||
      Math.abs(r.height - el.offsetHeight) > 0.99
  );
  const canUseOffsetSize =
    isScaled &&
    cs?.display !== "inline" &&
    typeof el.offsetWidth === "number" &&
    el.offsetWidth > 0 &&
    typeof el.offsetHeight === "number" &&
    el.offsetHeight > 0;

  const width = canUseOffsetSize ? el.offsetWidth : r.width;
  const height = canUseOffsetSize ? el.offsetHeight : r.height;
  const x = canUseOffsetSize ? r.left + r.width / 2 - width / 2 : r.left;
  const y = canUseOffsetSize ? r.top + r.height / 2 - height / 2 : r.top;

  let borderRadius = 12;
  let backgroundColor: string | undefined;
  let borderColor: string | undefined;

  if (cs) {
    const parsedRadius = parseFloat(cs.borderTopLeftRadius);
    if (Number.isFinite(parsedRadius) && parsedRadius >= 0) {
      borderRadius = Math.min(parsedRadius, Math.min(width, height) / 2);
    }
    if (isVisibleCssColor(cs.backgroundColor)) {
      backgroundColor = cs.backgroundColor;
    }
    if (isVisibleCssColor(cs.borderTopColor)) {
      borderColor = cs.borderTopColor;
    }
  }

  let ghostLabel = ghostLabelOverride ?? el.getAttribute("data-morph-label") ?? undefined;
  if (!ghostLabel) {
    const trimmed = (el.textContent || "").replace(/\s+/g, " ").trim();
    if (trimmed.length > 0 && trimmed.length <= 32) {
      ghostLabel = trimmed;
    }
  }

  return {
    x,
    y,
    width,
    height,
    borderRadius,
    backgroundColor,
    borderColor,
    ghostLabel,
  };
}

/**
 * Synchronously captures the live trigger viewport rectangle and surface metadata at
 * the exact instant of tap/click (`getBoundingClientRect`), holding live refs for close
 * tracking and scroll-off detection.
 */
export function captureMorphOrigin(
  targetOrEvent:
    | React.MouseEvent<Element>
    | React.PointerEvent<Element>
    | HTMLElement
    | null
    | undefined,
  options?: {
    fallbackElement?: HTMLElement | null;
    ghostLabel?: string;
  }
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
    readElementSnapshot(el, options?.ghostLabel) ??
    readElementSnapshot(options?.fallbackElement ?? null, options?.ghostLabel);
  if (!rect) return null;

  return {
    rect,
    element: el,
    fallbackElement: options?.fallbackElement ?? null,
  };
}

/**
 * Re-reads live viewport bounds for `source`. When live DOM refs have detached,
 * `allowSnapshotFallback = false` prevents shrinking toward an invisible spot on close.
 */
export function resolveMorphOriginRect(
  source: MorphOriginSource | null | undefined,
  allowSnapshotFallback = true
): { rect: MorphOriginRect | null; liveElement: HTMLElement | null } {
  if (!source || typeof window === "undefined") {
    return { rect: null, liveElement: null };
  }

  if (source instanceof HTMLElement) {
    const r = readElementSnapshot(source);
    return { rect: r, liveElement: r ? source : null };
  }

  if ("rect" in source) {
    if (source.element) {
      const livePrimary = readElementSnapshot(source.element, source.rect.ghostLabel);
      if (livePrimary) {
        return { rect: livePrimary, liveElement: source.element };
      }
    }
    if (source.fallbackElement) {
      const liveFallback = readElementSnapshot(source.fallbackElement, source.rect.ghostLabel);
      if (liveFallback) {
        return { rect: liveFallback, liveElement: source.fallbackElement };
      }
    }
    if (allowSnapshotFallback && isValidMorphRect(source.rect)) {
      return { rect: source.rect, liveElement: null };
    }
    return { rect: null, liveElement: null };
  }

  return {
    rect: isValidMorphRect(source) ? source : null,
    liveElement: null,
  };
}

/**
 * Hook managing a trigger ref & synchronous origin snapshot capture for morphing surfaces.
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
      options?: { fallbackElement?: HTMLElement | null; ghostLabel?: string }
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
  targetBorderRadius?: number;
  /** When true, skips the reverse container-transform exit so a spawned child overlay owns the transition cleanly. */
  suppressExitMorph?: boolean;
  /** Synchronous ref checked right as exit starts (survives AnimatePresence prop freezing). */
  suppressExitMorphRef?: React.RefObject<boolean | null>;
  fallbackInitial?: React.ComponentPropsWithoutRef<typeof motion.div>["initial"];
  fallbackAnimate?: React.ComponentPropsWithoutRef<typeof motion.div>["animate"];
  fallbackExit?: React.ComponentPropsWithoutRef<typeof motion.div>["exit"];
  fallbackTransition?: React.ComponentPropsWithoutRef<typeof motion.div>["transition"];
  children: ReactNode;
}

/**
 * GPU-only Container Transform for Web dialogs and centered modals.
 *
 * Uses strictly `transform: translate3d(...)` + `clip-path: inset(...)` + an inline
 * hairline `<svg><rect>` border overlay on an imperatively updated resting-size DOM box:
 * - 0 CSS width/height/top/left layout animations
 * - 0 React re-renders during frames (direct imperative compositor updates)
 * - Continuous mid-flight spring reversal (`progress 0 <-> 1`)
 * - Synchronous trigger handoff + guaranteed restore on interrupt, unmount, or off-screen scroll
 */
export const MorphOverlaySurface = forwardRef<HTMLDivElement, MorphOverlaySurfaceProps>(
  function MorphOverlaySurface(props, forwardedRef) {
    const {
      origin,
      fallbackInitial,
      fallbackAnimate,
      fallbackExit,
      fallbackTransition,
      className,
      style,
      children,
      targetBorderRadius: _targetBorderRadius,
      suppressExitMorph: _suppressExitMorph,
      suppressExitMorphRef: _suppressExitMorphRef,
      ...rest
    } = props;

    if (!origin) {
      return (
        <motion.div
          ref={forwardedRef}
          initial={fallbackInitial}
          animate={fallbackAnimate}
          exit={fallbackExit}
          transition={fallbackTransition}
          className={className}
          style={style}
          {...rest}
        >
          {children}
        </motion.div>
      );
    }

    return <MorphOverlayWithOrigin ref={forwardedRef} {...props} origin={origin} />;
  }
);

const MorphOverlayWithOrigin = forwardRef<HTMLDivElement, MorphOverlaySurfaceProps>(
  function MorphOverlayWithOrigin(
    {
      origin,
      targetBorderRadius = morphMotion.overlay.targetBorderRadius,
      suppressExitMorph = false,
      suppressExitMorphRef,
      fallbackInitial: _fallbackInitial,
      fallbackAnimate: _fallbackAnimate,
      fallbackExit: _fallbackExit,
      fallbackTransition: _fallbackTransition,
      className,
      style,
      children,
      ...props
    },
    forwardedRef
  ) {
    const shouldReduceMotion = Boolean(useReducedMotion());
    const [isPresent, safeToRemove] = usePresence();

    const outerRef = useRef<HTMLDivElement | null>(null);
    const clipLayerRef = useRef<HTMLDivElement | null>(null);
    const ghostLayerRef = useRef<HTMLDivElement | null>(null);
    const ghostLabelRef = useRef<HTMLSpanElement | null>(null);
    const contentLayerRef = useRef<HTMLDivElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const svgRectRef = useRef<SVGRectElement | null>(null);

    const setMergedRef = useCallback(
      (node: HTMLDivElement | null) => {
        outerRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef]
    );

    const hasOrigin = Boolean(origin);
    const progress = useMotionValue(hasOrigin ? 0 : 1);
    const originRef = useRef<MorphOriginSource | null | undefined>(origin);

    useIsomorphicLayoutEffect(() => {
      originRef.current = origin;
    }, [origin]);

    const restingRectRef = useRef<MorphOriginRect | null>(null);
    const activeOriginRectRef = useRef<MorphOriginRect | null>(null);
    const hiddenElRef = useRef<HTMLElement | null>(null);
    const clonedFromElRef = useRef<HTMLElement | null>(null);
    const clonedGhostLabelRef = useRef<string | undefined>(undefined);
    const ghostActiveRef = useRef(true);
    const controlsRef = useRef<AnimationPlaybackControls[]>([]);
    const modeRef = useRef<"morph" | "fade">("morph");
    const isMorphVisualActiveRef = useRef(false);
    const outerChromeInsetsRef = useRef<OuterChromeInsets | null>(null);

    const readOverlayChromeInsets = useCallback((outer: HTMLElement) => {
      if (outerChromeInsetsRef.current && isMorphVisualActiveRef.current && modeRef.current === "morph") {
        return outerChromeInsetsRef.current;
      }
      const insets = readChromeInsets(outer);
      outerChromeInsetsRef.current = insets;
      return insets;
    }, []);

    const releaseHiddenTrigger = useCallback(() => {
      if (hiddenElRef.current) {
        restoreMorphSourceElement(hiddenElRef.current);
        hiddenElRef.current = null;
      }
    }, []);

    const acquireHiddenTrigger = useCallback(
      (el: HTMLElement | null) => {
        if (hiddenElRef.current === el) return;
        releaseHiddenTrigger();
        if (el) {
          hideMorphSourceElement(el);
          hiddenElRef.current = el;
        }
      },
      [releaseHiddenTrigger]
    );

    const stopActiveControls = useCallback(() => {
      controlsRef.current.forEach((ctrl) => ctrl.stop());
      controlsRef.current = [];
    }, []);

    const setMorphVisualMode = useCallback((mode: "settled" | "morph" | "fade") => {
      const outer = outerRef.current;
      const clip = clipLayerRef.current;
      const content = contentLayerRef.current;
      const ghost = ghostLayerRef.current;
      const svg = svgRef.current;
      if (!outer || !clip || !content) return;

      isMorphVisualActiveRef.current = mode !== "settled";

      if (mode === "morph") {
        const chrome = readOverlayChromeInsets(outer);
        const originRect = activeOriginRectRef.current;
        outer.setAttribute("data-morph-overlay", "animating");
        outer.style.borderWidth = "0px";
        outer.style.padding = "0px";
        if (restingRectRef.current) {
          outer.style.width = `${restingRectRef.current.width}px`;
          outer.style.height = `${restingRectRef.current.height}px`;
        }
        outer.style.backgroundColor = "transparent";
        outer.style.borderColor = "transparent";
        outer.style.boxShadow = "none";
        outer.style.willChange = "transform";
        outer.style.contain = "layout style paint";
        clip.style.backgroundColor = "var(--color-canvas-elevated)";
        clip.style.overflow = "hidden";
        clip.style.willChange = "clip-path";
        content.style.boxSizing = "border-box";
        content.style.padding = `${chrome.bt + chrome.pt}px ${chrome.br + chrome.pr}px ${chrome.bb + chrome.pb}px ${chrome.bl + chrome.pl}px`;
        content.style.willChange = "transform, opacity";
        if (ghost) {
          ghost.style.left = "0px";
          ghost.style.top = "0px";
          if (originRect) {
            ghost.style.width = `${originRect.width}px`;
            ghost.style.height = `${originRect.height}px`;
            ghost.style.borderRadius = `${originRect.borderRadius ?? 12}px`;
            ghost.style.backgroundColor = isVisibleCssColor(originRect.backgroundColor)
              ? originRect.backgroundColor
              : "var(--color-canvas-elevated)";
          }
          ghost.style.willChange = "transform, opacity";
          ghost.style.display = "flex";
          ghostActiveRef.current = true;
        }
        if (svg) {
          svg.style.borderWidth = "0px";
          svg.style.display = "block";
        }
      } else if (mode === "fade") {
        outer.setAttribute("data-morph-overlay", "animating");
        outer.style.borderWidth = "";
        outer.style.padding = "";
        outer.style.width = "";
        outer.style.height = "";
        outer.style.backgroundColor = "";
        outer.style.borderColor = "";
        outer.style.boxShadow = "";
        outer.style.transform = "none";
        outer.style.willChange = "opacity";
        outer.style.contain = "";
        clip.style.clipPath = "none";
        clip.style.backgroundColor = "";
        clip.style.overflow = "";
        clip.style.willChange = "";
        content.style.boxSizing = "";
        content.style.padding = "";
        content.style.opacity = "";
        content.style.transform = "none";
        content.style.willChange = "auto";
        if (ghost) {
          ghost.style.display = "none";
          ghost.style.transform = "";
          ghost.style.willChange = "auto";
        }
        if (svg) {
          svg.style.borderWidth = "";
          svg.style.display = "none";
        }
      } else {
        outer.setAttribute("data-morph-overlay", "settled");
        outer.style.borderWidth = "";
        outer.style.padding = "";
        outer.style.width = "";
        outer.style.height = "";
        outer.style.backgroundColor = "";
        outer.style.borderColor = "";
        outer.style.boxShadow = "";
        outer.style.transform = "none";
        outer.style.opacity = "";
        outer.style.willChange = "auto";
        outer.style.contain = "";
        clip.style.clipPath = "none";
        clip.style.backgroundColor = "";
        clip.style.overflow = "";
        clip.style.willChange = "";
        content.style.boxSizing = "";
        content.style.padding = "";
        content.style.opacity = "";
        content.style.transform = "none";
        content.style.willChange = "auto";
        if (ghost) {
          ghost.style.display = "none";
          ghost.style.transform = "";
          ghost.style.willChange = "auto";
        }
        if (svg) {
          svg.style.borderWidth = "";
          svg.style.display = "none";
        }
      }
    }, [readOverlayChromeInsets]);

    const measureRestingRect = useCallback((): MorphOriginRect | null => {
      const outer = outerRef.current;
      if (!outer) return restingRectRef.current;
      if (!isMorphVisualActiveRef.current) {
        readOverlayChromeInsets(outer);
      }
      const prevTransform = outer.style.transform;
      outer.style.transform = "none";
      const r = outer.getBoundingClientRect();
      outer.style.transform = prevTransform;
      if (r.width > 0 && r.height > 0) {
        const next: MorphOriginRect = {
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
          borderRadius: targetBorderRadius,
        };
        restingRectRef.current = next;
        return next;
      }
      return restingRectRef.current;
    }, [readOverlayChromeInsets, targetBorderRadius]);

    const applyFrameAtProgress = useCallback(
      (p: number) => {
        const outer = outerRef.current;
        const clip = clipLayerRef.current;
        const content = contentLayerRef.current;
        const ghost = ghostLayerRef.current;
        const originRect = activeOriginRectRef.current;
        const targetRect = restingRectRef.current;
        if (!outer || !clip || !content || modeRef.current !== "morph" || !originRect || !targetRect) {
          return;
        }

        const frame = computeContainerMorphFrame(originRect, targetRect, p, {
          targetBorderRadius,
          fallbackOriginBorderRadius: 12,
          ghostFadeEnd: morphMotion.overlay.ghostFadeEnd,
          contentFadeStart: morphMotion.overlay.contentFadeStart,
          contentFadeEnd: morphMotion.overlay.contentFadeEnd,
          contentScaleFrom: morphMotion.overlay.contentScaleFrom,
        });

        outer.style.transform = `translate3d(${frame.translateX}px, ${frame.translateY}px, 0)`;
        clip.style.clipPath = frame.cssClipPath;

        content.style.opacity = String(frame.contentOpacity);
        content.style.transform = `scale(${frame.contentScale})`;

        if (ghost) {
          if (frame.ghostOpacity > 0) {
            if (!ghostActiveRef.current) {
              ghostActiveRef.current = true;
              ghost.style.display = "flex";
            }
            const gx = Math.round((frame.insetLeft + (originRect.x - frame.x)) * 100) / 100;
            const gy = Math.round((frame.insetTop + (originRect.y - frame.y)) * 100) / 100;
            ghost.style.opacity = String(frame.ghostOpacity);
            // Anchor the trigger replica via compositor transform only (0 per-frame layout mutations).
            ghost.style.transform = `translate3d(${gx}px, ${gy}px, 0)`;
          } else if (ghostActiveRef.current) {
            ghostActiveRef.current = false;
            ghost.style.opacity = "0";
            ghost.style.display = "none";
          }
        }

        const svgRect = svgRectRef.current;
        if (svgRect) {
          svgRect.setAttribute("x", String(frame.insetLeft + 0.5));
          svgRect.setAttribute("y", String(frame.insetTop + 0.5));
          svgRect.setAttribute("width", String(Math.max(0, frame.width - 1)));
          svgRect.setAttribute("height", String(Math.max(0, frame.height - 1)));
          svgRect.setAttribute("rx", String(frame.borderRadius));
          svgRect.setAttribute("ry", String(frame.borderRadius));
        }
      },
      [targetBorderRadius]
    );

    useEffect(() => {
      const unsub = progress.on("change", (val) => applyFrameAtProgress(val));
      return () => unsub();
    }, [progress, applyFrameAtProgress]);

    // Sync target & live trigger dimensions on viewport resize, rotation, or keyboard
    useEffect(() => {
      if (!hasOrigin || typeof window === "undefined") return;
      const handleViewportChange = () => {
        const outer = outerRef.current;
        if (isMorphVisualActiveRef.current && modeRef.current === "morph" && outer) {
          // Clear pinned size transiently only during an actual viewport/keyboard resize
          outer.style.width = "";
          outer.style.height = "";
          outer.style.borderWidth = "";
          outer.style.padding = "";
          measureRestingRect();
          outer.style.borderWidth = "0px";
          outer.style.padding = "0px";
          if (restingRectRef.current) {
            outer.style.width = `${restingRectRef.current.width}px`;
            outer.style.height = `${restingRectRef.current.height}px`;
          }
        } else {
          measureRestingRect();
        }
        const { rect: liveOrig } = resolveMorphOriginRect(originRef.current, false);
        if (liveOrig) activeOriginRectRef.current = liveOrig;
        if (isMorphVisualActiveRef.current) {
          applyFrameAtProgress(progress.get());
        }
      };

      const outer = outerRef.current;
      const ro =
        typeof ResizeObserver !== "undefined" && outer
          ? new ResizeObserver(() => {
              // Ignore ResizeObserver callbacks triggered by pinning outer dimensions during morph
              if (isMorphVisualActiveRef.current) return;
              measureRestingRect();
            })
          : null;
      if (ro && outer) ro.observe(outer);

      window.addEventListener("resize", handleViewportChange);
      window.addEventListener("orientationchange", handleViewportChange);
      window.visualViewport?.addEventListener("resize", handleViewportChange);

      return () => {
        ro?.disconnect();
        window.removeEventListener("resize", handleViewportChange);
        window.removeEventListener("orientationchange", handleViewportChange);
        window.visualViewport?.removeEventListener("resize", handleViewportChange);
      };
    }, [hasOrigin, measureRestingRect, applyFrameAtProgress, progress]);

    useIsomorphicLayoutEffect(() => {
      const handlePageLeave = () => releaseHiddenTrigger();
      window.addEventListener("pagehide", handlePageLeave);
      return () => {
        window.removeEventListener("pagehide", handlePageLeave);
        releaseHiddenTrigger();
      };
    }, [releaseHiddenTrigger]);

    useIsomorphicLayoutEffect(() => {
      if (!hasOrigin) return;
      const outer = outerRef.current;
      if (!outer) return;

      stopActiveControls();
      let cancelled = false;
      let fallbackTimer: number | null = null;

      if (isPresent) {
        const targetRect = measureRestingRect();
        const { rect: originRect, liveElement } = resolveMorphOriginRect(originRef.current, true);
        const vw = window.visualViewport?.width ?? window.innerWidth;
        const vh = window.visualViewport?.height ?? window.innerHeight;
        const inViewport = originRect && isMorphOriginInViewport(originRect, vw, vh);

        if (shouldReduceMotion || !originRect || !targetRect || !inViewport) {
          modeRef.current = "fade";
          releaseHiddenTrigger();
          setMorphVisualMode("fade");
          outer.style.opacity = "0";
          const fadeMs = shouldReduceMotion ? morphMotion.reduced.durationMs : morphMotion.offscreenFadeMs;
          const ctrl = animate(outer, { opacity: 1 }, {
            duration: fadeMs / 1000,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [ctrl];
          ctrl.then(() => {
            if (!cancelled) {
              progress.set(1);
              setMorphVisualMode("settled");
            }
          });
        } else {
          modeRef.current = "morph";
          activeOriginRectRef.current = originRect;
          if (
            ghostLayerRef.current &&
            (clonedFromElRef.current !== liveElement ||
              clonedGhostLabelRef.current !== originRect.ghostLabel ||
              ghostLayerRef.current.getAttribute("data-morph-cloned") !== "true")
          ) {
            syncGhostFromElement(
              liveElement,
              ghostLayerRef.current,
              ghostLabelRef.current,
              originRect.ghostLabel
            );
            clonedFromElRef.current = liveElement;
            clonedGhostLabelRef.current = originRect.ghostLabel;
          }
          acquireHiddenTrigger(liveElement);
          setMorphVisualMode("morph");
          outer.style.opacity = "1";
          applyFrameAtProgress(progress.get());

          fallbackTimer = window.setTimeout(() => {
            if (cancelled) return;
            progress.set(1);
            setMorphVisualMode("settled");
          }, morphMotion.overlay.targetOpenSettleMs + 220);

          const springCtrl = animate(progress, 1, {
            type: "spring",
            ...morphMotion.overlay.webOpenSpring,
          });
          controlsRef.current = [springCtrl];
          springCtrl.then(() => {
            if (cancelled) return;
            if (fallbackTimer !== null) {
              window.clearTimeout(fallbackTimer);
              fallbackTimer = null;
            }
            setMorphVisualMode("settled");
          });
        }
      } else {
        const targetRect = measureRestingRect();
        const { rect: freshOriginRect, liveElement } = resolveMorphOriginRect(originRef.current, false);
        const vw = window.visualViewport?.width ?? window.innerWidth;
        const vh = window.visualViewport?.height ?? window.innerHeight;
        const inViewport = freshOriginRect && isMorphOriginInViewport(freshOriginRect, vw, vh);

        const finishExit = () => {
          if (cancelled) return;
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          if (safeToRemove) {
            safeToRemove();
          } else {
            releaseHiddenTrigger();
          }
        };

        const effectiveSuppressExit = Boolean(
          suppressExitMorph || suppressExitMorphRef?.current
        );
        if (shouldReduceMotion || effectiveSuppressExit || !freshOriginRect || !targetRect || !inViewport) {
          modeRef.current = "fade";
          releaseHiddenTrigger();
          setMorphVisualMode("fade");
          const fadeMs = effectiveSuppressExit
            ? 80
            : shouldReduceMotion
              ? morphMotion.reduced.durationMs
              : morphMotion.offscreenFadeMs;
          fallbackTimer = window.setTimeout(finishExit, fadeMs + 80);
          const fadeCtrl = animate(outer, { opacity: 0 }, {
            duration: fadeMs / 1000,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [fadeCtrl];
          fadeCtrl.then(finishExit);
        } else {
          modeRef.current = "morph";
          activeOriginRectRef.current = freshOriginRect;
          if (
            ghostLayerRef.current &&
            (clonedFromElRef.current !== liveElement ||
              clonedGhostLabelRef.current !== freshOriginRect.ghostLabel ||
              ghostLayerRef.current.getAttribute("data-morph-cloned") !== "true")
          ) {
            syncGhostFromElement(
              liveElement,
              ghostLayerRef.current,
              ghostLabelRef.current,
              freshOriginRect.ghostLabel
            );
            clonedFromElRef.current = liveElement;
            clonedGhostLabelRef.current = freshOriginRect.ghostLabel;
          }
          acquireHiddenTrigger(liveElement);
          setMorphVisualMode("morph");
          applyFrameAtProgress(progress.get());

          fallbackTimer = window.setTimeout(finishExit, morphMotion.overlay.targetCloseSettleMs + 220);
          const springCtrl = animate(progress, 0, {
            type: "spring",
            ...morphMotion.overlay.webCloseSpring,
          });
          controlsRef.current = [springCtrl];
          springCtrl.then(finishExit);
        }
      }

      return () => {
        cancelled = true;
        if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
        stopActiveControls();
      };
    }, [
      hasOrigin,
      isPresent,
      shouldReduceMotion,
      measureRestingRect,
      setMorphVisualMode,
      applyFrameAtProgress,
      acquireHiddenTrigger,
      releaseHiddenTrigger,
      progress,
      safeToRemove,
      stopActiveControls,
      suppressExitMorph,
    ]);

    return (
      <motion.div
        ref={setMergedRef}
        data-morph-overlay="settled"
        className={cn(className, "transform-gpu")}
        style={style}
        {...props}
      >
        <div
          ref={clipLayerRef}
          className="relative flex flex-col flex-1 min-h-0 w-full rounded-[inherit]"
        >
          <div
            ref={ghostLayerRef}
            aria-hidden="true"
            style={{ display: "none" }}
            className="pointer-events-none absolute items-center justify-center px-3 bg-[var(--color-canvas-elevated)] text-xs font-semibold text-[var(--color-ink)] select-none z-20"
          >
            <span ref={ghostLabelRef} className="truncate max-w-full" />
          </div>

          <div
            ref={contentLayerRef}
            className="relative flex flex-col flex-1 min-h-0 w-full origin-center"
          >
            {children}
          </div>
        </div>

        <svg
          ref={svgRef}
          aria-hidden="true"
          style={{ display: "none" }}
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible z-30"
        >
          <rect
            ref={svgRectRef}
            fill="none"
            stroke="var(--color-hairline)"
            strokeWidth={1}
          />
        </svg>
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
  targetBorderRadius?: number;
  desiredWidth?: number;
  maxHeight?: number;
  preferredPlacement?:
    | "bottom-right"
    | "bottom-left"
    | "bottom-center"
    | "top-right"
    | "top-left"
    | "top-center"
    | "auto";
  align?: "left" | "right" | "center";
  autoFlip?: boolean;
  offsetPx?: number;
  edgePadding?: number;
  ghostIcon?: ReactNode;
  /** When true, skips the reverse container-transform exit so a spawned child modal owns the morph cleanly. */
  suppressExitMorph?: boolean;
  children: ReactNode;
}

/**
 * GPU-only Container Transform surface for anchored menus, pickers, and popovers.
 * Zero CSS width/height/top/left animation frames, viewport-clamped down to 320px &
 * landscape/keyboard viewports, instant mid-flight spring reversal, and off-screen fade fallback.
 */
export const MorphPopoverSurface = forwardRef<HTMLDivElement, MorphPopoverSurfaceProps>(
  function MorphPopoverSurface(
    {
      anchorRef,
      origin,
      targetBorderRadius = morphMotion.popover.targetBorderRadius,
      desiredWidth,
      maxHeight,
      preferredPlacement = "bottom-right",
      align,
      autoFlip,
      offsetPx = morphMotion.popover.offsetPx,
      edgePadding = 8,
      ghostIcon,
      suppressExitMorph = false,
      className,
      style,
      children,
      ...props
    },
    forwardedRef
  ) {
    const shouldReduceMotion = Boolean(useReducedMotion());
    const [isPresent, safeToRemove] = usePresence();

    const outerRef = useRef<HTMLDivElement | null>(null);
    const clipLayerRef = useRef<HTMLDivElement | null>(null);
    const ghostLayerRef = useRef<HTMLDivElement | null>(null);
    const ghostLabelRef = useRef<HTMLSpanElement | null>(null);
    const contentLayerRef = useRef<HTMLDivElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const svgRectRef = useRef<SVGRectElement | null>(null);

    const setMergedRef = useCallback(
      (node: HTMLDivElement | null) => {
        outerRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef]
    );

    const progress = useMotionValue(0);
    const restingRectRef = useRef<MorphOriginRect | null>(null);
    const originRectRef = useRef<MorphOriginRect | null>(null);
    const hiddenElRef = useRef<HTMLElement | null>(null);
    const clonedFromElRef = useRef<HTMLElement | null>(null);
    const clonedGhostLabelRef = useRef<string | undefined>(undefined);
    const ghostActiveRef = useRef(true);
    const controlsRef = useRef<AnimationPlaybackControls[]>([]);
    const modeRef = useRef<"morph" | "fade">("morph");
    const isMorphVisualActiveRef = useRef(false);
    const anchorInfoRef = useRef<{ ax: number; ay: number }>({ ax: 1, ay: 0 });
    const outerChromeInsetsRef = useRef<OuterChromeInsets | null>(null);

    const readOuterChromeInsets = useCallback((outer: HTMLElement) => {
      if (outerChromeInsetsRef.current && isMorphVisualActiveRef.current && modeRef.current === "morph") {
        return outerChromeInsetsRef.current;
      }
      const insets = readChromeInsets(outer);
      outerChromeInsetsRef.current = insets;
      return insets;
    }, []);

    const releaseHiddenTrigger = useCallback(() => {
      if (hiddenElRef.current) {
        restoreMorphSourceElement(hiddenElRef.current);
        hiddenElRef.current = null;
      }
    }, []);

    const acquireHiddenTrigger = useCallback(
      (el: HTMLElement | null) => {
        if (hiddenElRef.current === el) return;
        releaseHiddenTrigger();
        if (el) {
          hideMorphSourceElement(el);
          hiddenElRef.current = el;
        }
      },
      [releaseHiddenTrigger]
    );

    const stopActiveControls = useCallback(() => {
      controlsRef.current.forEach((ctrl) => ctrl.stop());
      controlsRef.current = [];
    }, []);

    const setPopoverVisualMode = useCallback((mode: "settled" | "morph" | "fade") => {
      const outer = outerRef.current;
      const clip = clipLayerRef.current;
      const content = contentLayerRef.current;
      const ghost = ghostLayerRef.current;
      const svg = svgRef.current;
      if (!outer || !clip || !content) return;

      isMorphVisualActiveRef.current = mode !== "settled";

      if (mode === "morph") {
        const chrome = readOuterChromeInsets(outer);
        const trigRect = originRectRef.current;
        outer.setAttribute("data-morph-popover", "animating");
        outer.style.borderWidth = "0px";
        outer.style.padding = "0px";
        if (restingRectRef.current) {
          outer.style.height = `${restingRectRef.current.height}px`;
        }
        outer.style.backgroundColor = "transparent";
        outer.style.borderColor = "transparent";
        outer.style.boxShadow = "none";
        outer.style.willChange = "transform";
        outer.style.contain = "layout style paint";
        clip.style.backgroundColor = "var(--color-canvas-elevated)";
        clip.style.overflow = "hidden";
        clip.style.willChange = "clip-path";
        content.style.boxSizing = "border-box";
        content.style.padding = `${chrome.bt + chrome.pt}px ${chrome.br + chrome.pr}px ${chrome.bb + chrome.pb}px ${chrome.bl + chrome.pl}px`;
        content.style.willChange = "transform, opacity";
        if (ghost) {
          ghost.style.left = "0px";
          ghost.style.top = "0px";
          if (trigRect) {
            ghost.style.width = `${trigRect.width}px`;
            ghost.style.height = `${trigRect.height}px`;
            ghost.style.borderRadius = `${trigRect.borderRadius ?? 12}px`;
            ghost.style.backgroundColor = isVisibleCssColor(trigRect.backgroundColor)
              ? trigRect.backgroundColor
              : "var(--color-canvas-elevated)";
          }
          ghost.style.willChange = "transform, opacity";
          ghost.style.display = "flex";
          ghostActiveRef.current = true;
        }
        if (svg) {
          svg.style.borderWidth = "0px";
          svg.style.display = "block";
        }
      } else if (mode === "fade") {
        outer.setAttribute("data-morph-popover", "animating");
        outer.style.borderWidth = "";
        outer.style.padding = "";
        outer.style.height = "";
        outer.style.backgroundColor = "";
        outer.style.borderColor = "";
        outer.style.boxShadow = "";
        outer.style.transform = "none";
        outer.style.willChange = "opacity";
        outer.style.contain = "";
        clip.style.clipPath = "none";
        clip.style.backgroundColor = "";
        clip.style.overflow = "hidden auto";
        clip.style.willChange = "";
        content.style.boxSizing = "";
        content.style.padding = "";
        content.style.opacity = "";
        content.style.transform = "none";
        content.style.willChange = "auto";
        if (ghost) {
          ghost.style.display = "none";
          ghost.style.transform = "";
          ghost.style.willChange = "auto";
        }
        if (svg) {
          svg.style.borderWidth = "";
          svg.style.display = "none";
        }
      } else {
        outer.setAttribute("data-morph-popover", "settled");
        outer.style.borderWidth = "";
        outer.style.padding = "";
        outer.style.height = "";
        outer.style.backgroundColor = "";
        outer.style.borderColor = "";
        outer.style.boxShadow = "";
        outer.style.transform = "none";
        outer.style.opacity = "";
        outer.style.willChange = "auto";
        outer.style.contain = "";
        clip.style.clipPath = "none";
        clip.style.backgroundColor = "";
        clip.style.overflow = "hidden auto";
        clip.style.willChange = "";
        content.style.boxSizing = "";
        content.style.padding = "";
        content.style.opacity = "";
        content.style.transform = "none";
        content.style.willChange = "auto";
        if (ghost) {
          ghost.style.display = "none";
          ghost.style.transform = "";
          ghost.style.willChange = "auto";
        }
        if (svg) {
          svg.style.borderWidth = "";
          svg.style.display = "none";
        }
      }
    }, [readOuterChromeInsets]);

    const resolveTrigger = useCallback((): { rect: MorphOriginRect | null; el: HTMLElement | null } => {
      const res = resolveMorphOriginRect(origin, isPresent);
      if (anchorRef?.current && anchorRef.current.isConnected) {
        const snap = readElementSnapshot(anchorRef.current, res.rect?.ghostLabel);
        if (snap) return { rect: snap, el: anchorRef.current };
      }
      return { rect: res.rect, el: res.liveElement };
    }, [anchorRef, origin, isPresent]);

    const syncSafePopoverPlacement = useCallback((): MorphOriginRect | null => {
      const outer = outerRef.current;
      const content = contentLayerRef.current;
      if (!outer || typeof window === "undefined") return restingRectRef.current;

      const wasMorph = isMorphVisualActiveRef.current && modeRef.current === "morph";
      const prevTransform = outer.style.transform;
      outer.style.transform = "none";
      if (wasMorph) {
        outer.style.borderWidth = "";
        outer.style.padding = "";
        outer.style.height = "";
        if (content) {
          content.style.boxSizing = "";
          content.style.padding = "";
        }
      }
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const viewportMaxH = Math.max(120, vh - edgePadding * 2);
      const boundedMaxH =
        typeof maxHeight === "number" && Number.isFinite(maxHeight) && maxHeight > 0
          ? Math.max(120, Math.min(maxHeight, viewportMaxH))
          : viewportMaxH;
      const boundedDesiredW =
        typeof desiredWidth === "number" && Number.isFinite(desiredWidth) && desiredWidth > 0
          ? Math.min(desiredWidth, vw - edgePadding * 2)
          : undefined;
      if (boundedDesiredW) {
        outer.style.width = `${boundedDesiredW}px`;
      }
      outer.style.maxHeight = `${boundedMaxH}px`;

      const chrome = readOuterChromeInsets(outer);
      const r = outer.getBoundingClientRect();
      const { rect: triggerRect } = resolveTrigger();

      // Measure any fixed containing-block offset (for portaled controls inside a Modal/Drawer)
      let cbOffsetX = 0;
      let cbOffsetY = 0;
      if (triggerRect && outer.parentElement && outer.parentElement !== document.body) {
        const prevLeft = outer.style.left;
        const prevTop = outer.style.top;
        const prevRight = outer.style.right;
        outer.style.left = "0px";
        outer.style.top = "0px";
        outer.style.right = "auto";
        const zeroRect = outer.getBoundingClientRect();
        cbOffsetX = zeroRect.left;
        cbOffsetY = zeroRect.top;
        outer.style.left = prevLeft;
        outer.style.top = prevTop;
        outer.style.right = prevRight;
      }
      outer.style.transform = prevTransform;

      let resultRect: MorphOriginRect | null = restingRectRef.current;

      if (triggerRect && r.width > 0 && r.height > 0) {
        const w = boundedDesiredW ?? Math.min(r.width, vw - edgePadding * 2);
        const h = Math.min(r.height, boundedMaxH);
        const safeFrame = computeSafePopoverFrame(triggerRect, w, h, vw, vh, {
          preferredPlacement,
          align,
          autoFlip,
          offsetPx,
          edgePadding,
        });
        const fittedMaxH = Math.max(
          120,
          Math.min(boundedMaxH, vh - safeFrame.y - edgePadding)
        );
        outer.style.left = `${safeFrame.x - cbOffsetX}px`;
        outer.style.top = `${safeFrame.y - cbOffsetY}px`;
        outer.style.width = `${safeFrame.width}px`;
        outer.style.maxHeight = `${fittedMaxH}px`;
        outer.style.right = "auto";
        if (content) {
          content.style.transformOrigin = `${Math.round(safeFrame.anchorX * 100)}% ${Math.round(safeFrame.anchorY * 100)}%`;
        }

        anchorInfoRef.current = { ax: safeFrame.anchorX, ay: safeFrame.anchorY };
        const clampedRect: MorphOriginRect = {
          x: safeFrame.x,
          y: safeFrame.y,
          width: safeFrame.width,
          height: safeFrame.height,
          borderRadius: targetBorderRadius,
        };
        restingRectRef.current = clampedRect;
        resultRect = clampedRect;
      } else if (r.width > 0 && r.height > 0) {
        const w = boundedDesiredW ?? Math.min(r.width, vw - edgePadding * 2);
        const h = Math.min(r.height, boundedMaxH);
        const fallbackRect: MorphOriginRect = {
          x: clampMorphValue(r.left, edgePadding, Math.max(edgePadding, vw - w - edgePadding)),
          y: clampMorphValue(r.top, edgePadding, Math.max(edgePadding, vh - h - edgePadding)),
          width: w,
          height: h,
          borderRadius: targetBorderRadius,
        };
        restingRectRef.current = fallbackRect;
        resultRect = fallbackRect;
      }

      if (wasMorph) {
        outer.style.borderWidth = "0px";
        outer.style.padding = "0px";
        if (resultRect) {
          outer.style.height = `${resultRect.height}px`;
        }
        if (content) {
          content.style.boxSizing = "border-box";
          content.style.padding = `${chrome.bt + chrome.pt}px ${chrome.br + chrome.pr}px ${chrome.bb + chrome.pb}px ${chrome.bl + chrome.pl}px`;
        }
      }

      return resultRect;
    }, [
      align,
      autoFlip,
      desiredWidth,
      edgePadding,
      maxHeight,
      offsetPx,
      preferredPlacement,
      readOuterChromeInsets,
      resolveTrigger,
      targetBorderRadius,
    ]);

    const applyFrameAtProgress = useCallback(
      (p: number) => {
        const outer = outerRef.current;
        const clip = clipLayerRef.current;
        const content = contentLayerRef.current;
        const ghost = ghostLayerRef.current;
        const triggerRect = originRectRef.current;
        const targetRect = restingRectRef.current;

        if (!outer || !clip || !content || modeRef.current !== "morph" || !triggerRect || !targetRect) {
          return;
        }

        const frame = computeContainerMorphFrame(triggerRect, targetRect, p, {
          targetBorderRadius,
          fallbackOriginBorderRadius: 17,
          ghostFadeEnd: morphMotion.popover.ghostFadeEnd,
          contentFadeStart: morphMotion.popover.contentFadeStart,
          contentFadeEnd: morphMotion.popover.contentFadeEnd,
          contentScaleFrom: morphMotion.popover.contentScaleFrom,
          anchorX: anchorInfoRef.current.ax,
          anchorY: anchorInfoRef.current.ay,
        });

        outer.style.transform = `translate3d(${frame.translateX}px, ${frame.translateY}px, 0)`;
        clip.style.clipPath = frame.cssClipPath;

        content.style.opacity = String(frame.contentOpacity);
        content.style.transform = `scale(${frame.contentScale})`;

        if (ghost) {
          if (frame.ghostOpacity > 0) {
            if (!ghostActiveRef.current) {
              ghostActiveRef.current = true;
              ghost.style.display = "flex";
            }
            const gx = Math.round((frame.insetLeft + (triggerRect.x - frame.x)) * 100) / 100;
            const gy = Math.round((frame.insetTop + (triggerRect.y - frame.y)) * 100) / 100;
            ghost.style.opacity = String(frame.ghostOpacity);
            ghost.style.transform = `translate3d(${gx}px, ${gy}px, 0)`;
          } else if (ghostActiveRef.current) {
            ghostActiveRef.current = false;
            ghost.style.opacity = "0";
            ghost.style.display = "none";
          }
        }

        const svgRect = svgRectRef.current;
        if (svgRect) {
          svgRect.setAttribute("x", String(frame.insetLeft + 0.5));
          svgRect.setAttribute("y", String(frame.insetTop + 0.5));
          svgRect.setAttribute("width", String(Math.max(0, frame.width - 1)));
          svgRect.setAttribute("height", String(Math.max(0, frame.height - 1)));
          svgRect.setAttribute("rx", String(frame.borderRadius));
          svgRect.setAttribute("ry", String(frame.borderRadius));
        }
      },
      [targetBorderRadius]
    );

    useEffect(() => {
      const unsub = progress.on("change", (val) => applyFrameAtProgress(val));
      return () => unsub();
    }, [progress, applyFrameAtProgress]);

    useEffect(() => {
      if (typeof window === "undefined") return;
      const handleViewportChange = () => {
        syncSafePopoverPlacement();
        const { rect: liveTrig } = resolveTrigger();
        if (liveTrig) originRectRef.current = liveTrig;
        if (isMorphVisualActiveRef.current) {
          applyFrameAtProgress(progress.get());
        }
      };
      window.addEventListener("resize", handleViewportChange);
      window.addEventListener("orientationchange", handleViewportChange);
      window.visualViewport?.addEventListener("resize", handleViewportChange);
      return () => {
        window.removeEventListener("resize", handleViewportChange);
        window.removeEventListener("orientationchange", handleViewportChange);
        window.visualViewport?.removeEventListener("resize", handleViewportChange);
      };
    }, [syncSafePopoverPlacement, resolveTrigger, applyFrameAtProgress, progress]);

    useIsomorphicLayoutEffect(() => {
      const handlePageLeave = () => releaseHiddenTrigger();
      window.addEventListener("pagehide", handlePageLeave);
      return () => {
        window.removeEventListener("pagehide", handlePageLeave);
        releaseHiddenTrigger();
      };
    }, [releaseHiddenTrigger]);

    useIsomorphicLayoutEffect(() => {
      const outer = outerRef.current;
      if (!outer) return;

      stopActiveControls();
      let cancelled = false;
      let fallbackTimer: number | null = null;

      if (isPresent) {
        const targetRect = syncSafePopoverPlacement();
        const { rect: triggerRect, el: triggerEl } = resolveTrigger();
        const vw = window.visualViewport?.width ?? window.innerWidth;
        const vh = window.visualViewport?.height ?? window.innerHeight;
        const inViewport = triggerRect && isMorphOriginInViewport(triggerRect, vw, vh);

        if (shouldReduceMotion || !triggerRect || !targetRect || !inViewport) {
          modeRef.current = "fade";
          releaseHiddenTrigger();
          setPopoverVisualMode("fade");
          outer.style.opacity = "0";
          const fadeMs = shouldReduceMotion ? morphMotion.reduced.durationMs : morphMotion.offscreenFadeMs;
          const ctrl = animate(outer, { opacity: 1 }, {
            duration: fadeMs / 1000,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [ctrl];
          ctrl.then(() => {
            if (!cancelled) {
              progress.set(1);
              setPopoverVisualMode("settled");
            }
          });
        } else {
          modeRef.current = "morph";
          originRectRef.current = triggerRect;
          if (
            !ghostIcon &&
            ghostLayerRef.current &&
            (clonedFromElRef.current !== triggerEl ||
              clonedGhostLabelRef.current !== triggerRect.ghostLabel ||
              ghostLayerRef.current.getAttribute("data-morph-cloned") !== "true")
          ) {
            syncGhostFromElement(
              triggerEl,
              ghostLayerRef.current,
              ghostLabelRef.current,
              triggerRect.ghostLabel
            );
            clonedFromElRef.current = triggerEl;
            clonedGhostLabelRef.current = triggerRect.ghostLabel;
          }
          acquireHiddenTrigger(triggerEl);
          setPopoverVisualMode("morph");
          outer.style.opacity = "1";
          applyFrameAtProgress(progress.get());

          fallbackTimer = window.setTimeout(() => {
            if (cancelled) return;
            progress.set(1);
            setPopoverVisualMode("settled");
          }, morphMotion.popover.targetOpenSettleMs + 220);

          const springCtrl = animate(progress, 1, {
            type: "spring",
            ...morphMotion.popover.webOpenSpring,
          });
          controlsRef.current = [springCtrl];
          springCtrl.then(() => {
            if (cancelled) return;
            if (fallbackTimer !== null) {
              window.clearTimeout(fallbackTimer);
              fallbackTimer = null;
            }
            setPopoverVisualMode("settled");
          });
        }
      } else {
        const targetRect = syncSafePopoverPlacement();
        const { rect: freshTriggerRect, el: triggerEl } = resolveTrigger();
        const vw = window.visualViewport?.width ?? window.innerWidth;
        const vh = window.visualViewport?.height ?? window.innerHeight;
        const inViewport = freshTriggerRect && isMorphOriginInViewport(freshTriggerRect, vw, vh);

        const finishExit = () => {
          if (cancelled) return;
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          if (safeToRemove) {
            safeToRemove();
          } else {
            releaseHiddenTrigger();
          }
        };

        if (shouldReduceMotion || suppressExitMorph || !freshTriggerRect || !targetRect || !inViewport) {
          modeRef.current = "fade";
          releaseHiddenTrigger();
          setPopoverVisualMode("fade");
          const fadeMs = suppressExitMorph
            ? 80
            : shouldReduceMotion
              ? morphMotion.reduced.durationMs
              : morphMotion.offscreenFadeMs;
          fallbackTimer = window.setTimeout(finishExit, fadeMs + 80);
          const ctrl = animate(outer, { opacity: 0 }, {
            duration: fadeMs / 1000,
            ease: morphMotion.reduced.easing,
          });
          controlsRef.current = [ctrl];
          ctrl.then(finishExit);
        } else {
          modeRef.current = "morph";
          originRectRef.current = freshTriggerRect;
          if (
            !ghostIcon &&
            ghostLayerRef.current &&
            (clonedFromElRef.current !== triggerEl ||
              clonedGhostLabelRef.current !== freshTriggerRect.ghostLabel ||
              ghostLayerRef.current.getAttribute("data-morph-cloned") !== "true")
          ) {
            syncGhostFromElement(
              triggerEl,
              ghostLayerRef.current,
              ghostLabelRef.current,
              freshTriggerRect.ghostLabel
            );
            clonedFromElRef.current = triggerEl;
            clonedGhostLabelRef.current = freshTriggerRect.ghostLabel;
          }
          acquireHiddenTrigger(triggerEl);
          setPopoverVisualMode("morph");
          applyFrameAtProgress(progress.get());

          fallbackTimer = window.setTimeout(finishExit, morphMotion.popover.targetCloseSettleMs + 200);
          const springCtrl = animate(progress, 0, {
            type: "spring",
            ...morphMotion.popover.webCloseSpring,
          });
          controlsRef.current = [springCtrl];
          springCtrl.then(finishExit);
        }
      }

      return () => {
        cancelled = true;
        if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
        stopActiveControls();
      };
    }, [
      isPresent,
      shouldReduceMotion,
      syncSafePopoverPlacement,
      resolveTrigger,
      setPopoverVisualMode,
      acquireHiddenTrigger,
      releaseHiddenTrigger,
      applyFrameAtProgress,
      progress,
      safeToRemove,
      stopActiveControls,
      suppressExitMorph,
      ghostIcon,
    ]);

    return (
      <motion.div
        ref={setMergedRef}
        data-morph-popover="settled"
        className={cn(className, "transform-gpu")}
        style={style}
        {...props}
      >
        <div
          ref={clipLayerRef}
          className="relative flex flex-col flex-1 min-h-0 max-h-[inherit] w-full rounded-[inherit]"
        >
          <div
            ref={ghostLayerRef}
            aria-hidden="true"
            style={{ display: "none" }}
            className="pointer-events-none absolute items-center justify-center bg-[var(--color-canvas-elevated)] text-[var(--color-ink)] select-none z-20"
          >
            {ghostIcon ?? <span ref={ghostLabelRef} className="truncate max-w-full" />}
          </div>

          <div
            ref={contentLayerRef}
            className="relative flex flex-col flex-1 min-h-0 max-h-[inherit] w-full origin-top-right"
          >
            {children}
          </div>
        </div>

        <svg
          ref={svgRef}
          aria-hidden="true"
          style={{ display: "none" }}
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible z-30"
        >
          <rect
            ref={svgRectRef}
            fill="none"
            stroke="var(--color-hairline)"
            strokeWidth={1}
          />
        </svg>
      </motion.div>
    );
  }
);

export interface MorphExpandableProps {
  open: boolean;
  /** Always-mounted header / trigger row rendered inside the unified morphing card */
  header: ReactNode;
  /** Expandable body rendered inside the exact same morphing container */
  children: ReactNode;
  className?: string;
  collapsedClassName?: string;
  expandedClassName?: string;
  bodyClassName?: string;
  allowOverflowWhenOpen?: boolean;
}

/**
 * Interruptible single-container inline morph card powered by a continuous Framer Motion
 * spring (`0 <-> 1`). Handles dynamic height resize (3 app font sizes, keyboard, orientation)
 * via ResizeObserver and seamlessly reverses direction from mid-flight progress on rapid taps.
 */
export function MorphExpandable({
  open,
  header,
  children,
  className = "",
  collapsedClassName = "border-transparent bg-[var(--color-canvas)]",
  expandedClassName = "border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)] shadow-xs",
  bodyClassName = "",
  allowOverflowWhenOpen = false,
}: MorphExpandableProps) {
  const shouldReduceMotion = Boolean(useReducedMotion());
  const clipRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const bodyAnimRef = useRef<HTMLDivElement | null>(null);

  const [shouldRender, setShouldRender] = useState(open);
  const [isSettledOpen, setIsSettledOpen] = useState(open);
  const [prevOpen, setPrevOpen] = useState(open);

  const progress = useMotionValue(open ? 1 : 0);
  const measuredHeightRef = useRef(0);
  const activeCtrlRef = useRef<AnimationPlaybackControls | null>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setShouldRender(true);
      setIsSettledOpen(shouldReduceMotion);
    } else {
      setIsSettledOpen(false);
      if (shouldReduceMotion) {
        setShouldRender(false);
      }
    }
  }

  const applyInlineFrame = useCallback((p: number) => {
    const clip = clipRef.current;
    const body = bodyAnimRef.current;
    const h = measuredHeightRef.current;
    if (!clip || !body) return;

    const clamped = clampMorphValue(p, 0, 1);
    if (h > 0) {
      clip.style.height = `${Math.round(h * clamped * 100) / 100}px`;
    }

    const fadeStart = morphMotion.inline.contentFadeStart;
    const fadeEnd = morphMotion.inline.contentFadeEnd;
    const contentOpacity = clampMorphValue(
      (clamped - fadeStart) / Math.max(0.01, fadeEnd - fadeStart),
      0,
      1
    );
    const slideY = (1 - clamped) * -morphMotion.inline.contentSlidePx;
    const scale =
      morphMotion.inline.contentScaleFrom +
      (1 - morphMotion.inline.contentScaleFrom) * clamped;

    body.style.opacity = String(contentOpacity);
    body.style.transform = `translate3d(0, ${Math.round(slideY * 100) / 100}px, 0) scale(${Math.round(scale * 1000) / 1000})`;
  }, []);

  useEffect(() => {
    const unsub = progress.on("change", (val) => applyInlineFrame(val));
    return () => unsub();
  }, [progress, applyInlineFrame]);

  useEffect(() => {
    const inner = measureRef.current;
    if (!shouldRender || !inner || typeof ResizeObserver === "undefined") return;
    const syncHeight = () => {
      const nextH = inner.offsetHeight;
      if (nextH > 0) {
        measuredHeightRef.current = nextH;
        if (!isSettledOpen) {
          applyInlineFrame(progress.get());
        }
      }
    };
    syncHeight();
    const ro = new ResizeObserver(syncHeight);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [shouldRender, isSettledOpen, applyInlineFrame, progress]);

  useIsomorphicLayoutEffect(() => {
    activeCtrlRef.current?.stop();
    activeCtrlRef.current = null;

    if (!shouldRender) return;
    const inner = measureRef.current;
    const clip = clipRef.current;
    const body = bodyAnimRef.current;
    if (!inner || !clip || !body) return;

    const naturalH = inner.offsetHeight;
    if (naturalH > 0) {
      measuredHeightRef.current = naturalH;
    }

    if (shouldReduceMotion) {
      progress.set(open ? 1 : 0);
      clip.style.height = open ? "auto" : "0px";
      body.style.opacity = open ? "1" : "0";
      body.style.transform = "none";
      setIsSettledOpen(open);
      if (!open) setShouldRender(false);
      return;
    }

    if (!open && clip.style.height === "auto") {
      clip.style.height = `${measuredHeightRef.current}px`;
    }

    let cancelled = false;
    applyInlineFrame(progress.get());

    const fallbackMs = (open ? morphMotion.inline.targetOpenSettleMs : morphMotion.inline.targetCloseSettleMs) + 220;
    const fallbackTimer = window.setTimeout(() => {
      if (cancelled) return;
      progress.set(open ? 1 : 0);
      if (open) {
        clip.style.height = "auto";
        body.style.opacity = "1";
        body.style.transform = "none";
        setIsSettledOpen(true);
      } else {
        setShouldRender(false);
      }
    }, fallbackMs);

    const springCtrl = animate(progress, open ? 1 : 0, {
      type: "spring",
      ...(open ? morphMotion.inline.webOpenSpring : morphMotion.inline.webCloseSpring),
    });
    activeCtrlRef.current = springCtrl;

    springCtrl.then(() => {
      if (cancelled) return;
      window.clearTimeout(fallbackTimer);
      if (open) {
        clip.style.height = "auto";
        body.style.opacity = "1";
        body.style.transform = "none";
        setIsSettledOpen(true);
      } else {
        setShouldRender(false);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      springCtrl.stop();
    };
  }, [open, shouldRender, shouldReduceMotion, applyInlineFrame, progress]);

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

      {shouldRender && (
        <div
          ref={clipRef}
          aria-hidden={!open || undefined}
          inert={!open ? true : undefined}
          className={cn(
            isSettledOpen && allowOverflowWhenOpen ? "overflow-visible" : "overflow-hidden"
          )}
          style={{
            height: shouldReduceMotion ? (open ? "auto" : "0px") : undefined,
            willChange: isSettledOpen ? "auto" : "height",
          }}
        >
          <div ref={measureRef}>
            <div ref={bodyAnimRef} className={cn("origin-top", bodyClassName)}>
              {children}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

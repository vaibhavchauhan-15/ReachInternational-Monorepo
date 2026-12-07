"use client";

import React, { memo, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { popPreviousAppRoute } from "@/lib/navigation";
import { haptics } from "@/lib/haptics";
import { getMenuOpenSnapshot, useIsMobileViewport } from "@/lib/navigation/menuStore";
import {
  clearMobileNavPending,
  commitMobileRouteChange,
  markMobileNavIntent,
  normalizePath,
  syncInitialMobilePath,
  useMobileNavState,
  type MobileTransitionDirection,
} from "@/lib/navigation/mobileTransitionStore";
import {
  handleMobileScrollPosition,
  resetMobileScrollChromeSample,
  showMobileScrollChrome,
} from "@/lib/navigation/mobileScrollChromeStore";

const ROOT_ROUTES = new Set(["/dashboard"]);
const EDGE_SWIPE_ZONE_PX = 26;
const SWIPE_COMMIT_DX_PX = 76;
const SWIPE_TRIGGER_DX_PX = 14;
const SWIPE_HORIZONTAL_RATIO = 1.25;

const EXCLUDED_SWIPE_SELECTOR = [
  "input",
  "textarea",
  "select",
  "[contenteditable='true']",
  "[role='dialog']",
  "[role='menu']",
  "[data-prevent-swipe-back]",
  "[data-horizontal-scroll]",
  ".overflow-x-auto",
].join(", ");

const ENTER_CLASS_BY_DIRECTION: Record<MobileTransitionDirection, string> = {
  forward: "mobile-route-enter-forward",
  back: "mobile-route-enter-back",
  "tab-left": "mobile-route-enter-tab-left",
  "tab-right": "mobile-route-enter-tab-right",
  fade: "mobile-route-enter-fade",
  none: "",
};

function hasBlockingOverlayOpen(): boolean {
  if (getMenuOpenSnapshot()) return true;
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector(
      'dialog[open], [role="dialog"][aria-modal="true"], [data-mobile-more-menu="true"]'
    )
  );
}

/**
 * Mobile-only (< 768px) GPU-composited route transition, scroll-chrome observer,
 * and interactive left-edge swipe-back wrapper.
 *
 * On desktop (>= 768px) and SSR, returns raw `{children}` directly with zero extra
 * wrapper DOM nodes, zero listeners, and zero runtime overhead.
 */
export const MobileRouteTransitionShell = memo(function MobileRouteTransitionShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const isMobileViewport = useIsMobileViewport();
  const pathname = usePathname();
  const router = useRouter();
  const navState = useMobileNavState();

  const surfaceRef = useRef<HTMLDivElement>(null);
  const edgePillRef = useRef<HTMLDivElement>(null);
  const hasCommittedInitialRef = useRef(false);

  // Commit route change & reset mobile chrome reveal whenever pathname updates
  useEffect(() => {
    if (!isMobileViewport) {
      hasCommittedInitialRef.current = false;
      clearMobileNavPending();
      return;
    }

    if (!hasCommittedInitialRef.current) {
      hasCommittedInitialRef.current = true;
      syncInitialMobilePath(pathname);
      resetMobileScrollChromeSample();
      return;
    }

    commitMobileRouteChange(pathname);
    resetMobileScrollChromeSample();

    // Snap any residual swipe-back transforms cleanly on commit
    if (surfaceRef.current) {
      surfaceRef.current.style.transition = "";
      surfaceRef.current.style.transform = "";
      surfaceRef.current.style.willChange = "";
    }
    if (edgePillRef.current) {
      edgePillRef.current.style.opacity = "0";
      edgePillRef.current.style.transform = "translate3d(-16px, -50%, 0) scale(0.85)";
    }
  }, [pathname, isMobileViewport]);

  // Ensure popstate / browser Back triggers backward direction cue
  useEffect(() => {
    if (!isMobileViewport || typeof window === "undefined") return;

    const handlePopState = () => {
      markMobileNavIntent(window.location.pathname || "/dashboard", "back");
      showMobileScrollChrome();
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isMobileViewport]);

  // Synchronized collapsible header/bottom-nav scroll listener (mobile < 768px only)
  useEffect(() => {
    if (!isMobileViewport || typeof window === "undefined") {
      resetMobileScrollChromeSample();
      return;
    }

    let rafId = 0;

    const readScrollMetrics = () => {
      const scrollingEl = document.scrollingElement || document.documentElement;
      const y =
        window.scrollY ||
        scrollingEl?.scrollTop ||
        document.body.scrollTop ||
        0;
      const viewportHeight =
        scrollingEl?.clientHeight || window.innerHeight || 0;
      const contentHeight = scrollingEl?.scrollHeight || 0;
      return { y, contentHeight, viewportHeight };
    };

    const flushScroll = () => {
      rafId = 0;
      if (hasBlockingOverlayOpen() || document.documentElement.hasAttribute("data-nav-hidden")) {
        showMobileScrollChrome();
        return;
      }
      const { y, contentHeight, viewportHeight } = readScrollMetrics();
      handleMobileScrollPosition(y, { contentHeight, viewportHeight });
    };

    const onScrollOrResize = () => {
      if (!rafId) {
        rafId = requestAnimationFrame(flushScroll);
      }
    };

    window.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
      if (rafId) cancelAnimationFrame(rafId);
      resetMobileScrollChromeSample();
    };
  }, [isMobileViewport]);

  // Direct-DOM left-edge swipe-back gesture on non-root mobile routes (0 React re-renders during drag)
  useEffect(() => {
    if (!isMobileViewport || typeof window === "undefined") return;
    if (ROOT_ROUTES.has(normalizePath(pathname))) return;
    if (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const drag = {
      active: false,
      committedGesture: false,
      startX: 0,
      startY: 0,
      lastX: 0,
      lastTime: 0,
    };

    const resetVisualDrag = (animateBack: boolean) => {
      const surface = surfaceRef.current;
      const pill = edgePillRef.current;
      if (surface) {
        surface.style.transition = animateBack
          ? "transform 170ms cubic-bezier(0.16, 1, 0.3, 1)"
          : "";
        surface.style.transform = animateBack ? "translate3d(0, 0, 0)" : "";
        surface.style.willChange = animateBack ? "transform" : "";
        if (animateBack) {
          setTimeout(() => {
            if (surfaceRef.current) {
              surfaceRef.current.style.transition = "";
              surfaceRef.current.style.transform = "";
              surfaceRef.current.style.willChange = "";
            }
          }, 180);
        }
      }
      if (pill) {
        pill.style.transition = "transform 160ms ease, opacity 140ms ease";
        pill.style.opacity = "0";
        pill.style.transform = "translate3d(-16px, -50%, 0) scale(0.85)";
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      if (hasBlockingOverlayOpen()) return;
      const t = e.touches[0];
      if (t.clientX > EDGE_SWIPE_ZONE_PX) return;

      const target = e.target as HTMLElement | null;
      if (target && target.closest(EXCLUDED_SWIPE_SELECTOR)) return;

      drag.active = true;
      drag.committedGesture = false;
      drag.startX = t.clientX;
      drag.startY = t.clientY;
      drag.lastX = t.clientX;
      drag.lastTime = performance.now();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!drag.active || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - drag.startX;
      const dy = Math.abs(t.clientY - drag.startY);

      if (!drag.committedGesture) {
        if (dy > 12 && dy * SWIPE_HORIZONTAL_RATIO > Math.max(0, dx)) {
          drag.active = false;
          return;
        }
        if (dx < SWIPE_TRIGGER_DX_PX) {
          return;
        }
        drag.committedGesture = true;
      }

      const clampedDx = Math.max(0, Math.min(180, dx * 0.72));
      drag.lastX = t.clientX;
      drag.lastTime = performance.now();

      if (surfaceRef.current) {
        surfaceRef.current.style.transition = "none";
        surfaceRef.current.style.willChange = "transform";
        surfaceRef.current.style.transform = `translate3d(${clampedDx}px, 0, 0)`;
      }
      if (edgePillRef.current) {
        const ratio = Math.min(1, clampedDx / (SWIPE_COMMIT_DX_PX * 0.72));
        edgePillRef.current.style.transition = "none";
        edgePillRef.current.style.opacity = String(Math.max(0.25, ratio));
        edgePillRef.current.style.transform = `translate3d(${Math.min(14, clampedDx * 0.25)}px, -50%, 0) scale(${0.86 + ratio * 0.14})`;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!drag.active) return;
      const wasCommitted = drag.committedGesture;
      drag.active = false;
      drag.committedGesture = false;

      if (!wasCommitted) return;

      const t = e.changedTouches[0];
      const finalX = t ? t.clientX : drag.lastX;
      const dx = Math.max(0, finalX - drag.startX);
      const dt = Math.max(1, performance.now() - drag.lastTime);
      const velocity = (finalX - drag.lastX) / dt;

      if (dx + velocity * 140 >= SWIPE_COMMIT_DX_PX) {
        resetVisualDrag(false);
        haptics.dragEnd();
        const prevRoute = popPreviousAppRoute(pathname);
        markMobileNavIntent(prevRoute, "back");
        showMobileScrollChrome();
        router.push(prevRoute);
      } else {
        resetVisualDrag(true);
      }
    };

    const onTouchCancel = () => {
      if (!drag.active) return;
      const wasCommitted = drag.committedGesture;
      drag.active = false;
      drag.committedGesture = false;
      if (wasCommitted) {
        resetVisualDrag(true);
      }
    };

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchmove", onTouchMove, { passive: true });
    document.addEventListener("touchend", onTouchEnd, { passive: true });
    document.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("touchcancel", onTouchCancel);
      resetVisualDrag(false);
    };
  }, [isMobileViewport, pathname, router]);

  // Capture link clicks inside workspace on mobile so any deep card/row navigation animates directionally
  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isMobileViewport || e.defaultPrevented) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    if (anchor.hasAttribute("download") || (anchor.target && anchor.target !== "_self")) return;

    const href = anchor.getAttribute("href");
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
      return;
    }

    if (/^https?:\/\//i.test(href)) {
      try {
        const parsed = new URL(href);
        if (parsed.origin !== window.location.origin) return;
        markMobileNavIntent(parsed.pathname + parsed.search);
        showMobileScrollChrome();
      } catch {
        return;
      }
      return;
    }

    if (href.startsWith("/")) {
      markMobileNavIntent(href);
      showMobileScrollChrome();
    }
  };

  // Strictly passthrough on SSR and Desktop (>= 768px): zero extra DOM nodes or overhead
  if (!isMobileViewport) {
    return <>{children}</>;
  }

  const animClass =
    navState.sequence > 0
      ? ENTER_CLASS_BY_DIRECTION[navState.direction] || "mobile-route-enter-fade"
      : "";

  return (
    <>
      {/* Edge Swipe-Back Visual Pill Indicator */}
      <div
        ref={edgePillRef}
        aria-hidden="true"
        className="fixed left-2 top-1/2 z-[75] md:hidden pointer-events-none flex h-10 w-10 items-center justify-center rounded-full border border-[var(--color-hairline)] bg-[var(--color-canvas-elevated)]/95 text-[var(--color-ink)] shadow-lg opacity-0"
        style={{
          transform: "translate3d(-16px, -50%, 0) scale(0.85)",
        }}
      >
        <ChevronLeft size={18} strokeWidth={2.25} aria-hidden />
      </div>

      {/* GPU-Composited Route Transition Surface */}
      <div
        ref={surfaceRef}
        onClickCapture={handleClickCapture}
        data-mobile-route-surface="true"
        className="w-full max-w-full"
      >
        <div
          key={navState.sequence > 0 ? `mroute-${navState.sequence}` : "mroute-initial"}
          className={animClass || undefined}
        >
          {children}
        </div>
      </div>
    </>
  );
});

export default MobileRouteTransitionShell;

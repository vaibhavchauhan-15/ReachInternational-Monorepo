"use client";

import * as React from "react";
import type { ScrollOrientation, ScrollVisibility } from "./types";

interface UseScrollAreaOptions {
  orientation: ScrollOrientation;
  visibility: ScrollVisibility;
  rootRef: React.RefObject<HTMLDivElement | null>;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  verticalTrackRef: React.RefObject<HTMLDivElement | null>;
  horizontalTrackRef: React.RefObject<HTMLDivElement | null>;
  verticalThumbRef: React.RefObject<HTMLDivElement | null>;
  horizontalThumbRef: React.RefObject<HTMLDivElement | null>;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

// Module-level listener for scroll events to sync `data-scrolling` and auto-hide after 1 second
const activeScrollTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
let rootScrollListenerCount = 0;

function onGlobalScroll(e: Event) {
  if (typeof document === "undefined") return;
  const target = (e.target === document ? document.documentElement : e.target) as HTMLElement | null;
  if (!target || !(target instanceof HTMLElement)) return;

  target.setAttribute("data-scrolling", "");

  const existingTimer = activeScrollTimers.get(target);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  // Hide 1 second after scroll inactivity
  const timer = setTimeout(() => {
    target.removeAttribute("data-scrolling");
    activeScrollTimers.delete(target);
  }, 1000);

  activeScrollTimers.set(target, timer);
}

export function retainRootScrollListener() {
  if (typeof window === "undefined") return;
  if (rootScrollListenerCount === 0) {
    window.addEventListener("scroll", onGlobalScroll, { capture: true, passive: true });
  }
  rootScrollListenerCount++;
}

export function releaseRootScrollListener() {
  if (typeof window === "undefined") return;
  rootScrollListenerCount = Math.max(0, rootScrollListenerCount - 1);
  if (rootScrollListenerCount === 0) {
    window.removeEventListener("scroll", onGlobalScroll, { capture: true } as EventListenerOptions);
  }
}

// Auto-register at module level on the client
if (typeof window !== "undefined") {
  window.addEventListener("scroll", onGlobalScroll, { capture: true, passive: true });
}

export function useScrollArea({
  orientation,
  visibility,
  rootRef,
  viewportRef,
  verticalTrackRef,
  horizontalTrackRef,
  verticalThumbRef,
  horizontalThumbRef,
}: UseScrollAreaOptions) {
  const [autoFocusable, setAutoFocusable] = React.useState(false);

  // Sync document root scroll listener count
  React.useEffect(() => {
    retainRootScrollListener();
    return () => {
      releaseRootScrollListener();
    };
  }, []);

  // Check keyboard focusability
  React.useEffect(() => {
    const vp = viewportRef.current;
    if (vp && !vp.querySelector(FOCUSABLE_SELECTOR)) {
      setAutoFocusable(true);
    }
  }, [viewportRef]);

  // Direct DOM transform update: 0 React re-renders while scrolling!
  const updateThumbPositions = React.useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || visibility === "hidden") return;

    const { scrollTop, scrollHeight, clientHeight, scrollLeft, scrollWidth, clientWidth } = vp;

    // Vertical thumb geometry
    if (verticalThumbRef.current && verticalTrackRef.current) {
      const scrollableY = scrollHeight - clientHeight;
      if (scrollableY > 1 && (orientation === "vertical" || orientation === "both")) {
        const trackHeight = verticalTrackRef.current.clientHeight || clientHeight;
        const thumbHeight = Math.max(24, Math.round((clientHeight / scrollHeight) * trackHeight));
        const maxTop = Math.max(0, trackHeight - thumbHeight);
        const thumbTop = Math.min(maxTop, Math.max(0, (scrollTop / scrollableY) * maxTop));
        verticalThumbRef.current.style.height = `${thumbHeight}px`;
        verticalThumbRef.current.style.transform = `translate3d(0, ${thumbTop}px, 0)`;
        verticalTrackRef.current.style.display = "";
      } else {
        verticalTrackRef.current.style.display = "none";
      }
    }

    // Horizontal thumb geometry
    if (horizontalThumbRef.current && horizontalTrackRef.current) {
      const scrollableX = scrollWidth - clientWidth;
      if (scrollableX > 1 && (orientation === "horizontal" || orientation === "both")) {
        const trackWidth = horizontalTrackRef.current.clientWidth || clientWidth;
        const thumbWidth = Math.max(24, Math.round((clientWidth / scrollWidth) * trackWidth));
        const maxLeft = Math.max(0, trackWidth - thumbWidth);
        const thumbLeft = Math.min(maxLeft, Math.max(0, (scrollLeft / scrollableX) * maxLeft));
        horizontalThumbRef.current.style.width = `${thumbWidth}px`;
        horizontalThumbRef.current.style.transform = `translate3d(${thumbLeft}px, 0, 0)`;
        horizontalTrackRef.current.style.display = "";
      } else {
        horizontalTrackRef.current.style.display = "none";
      }
    }
  }, [
    viewportRef,
    verticalThumbRef,
    verticalTrackRef,
    horizontalThumbRef,
    horizontalTrackRef,
    orientation,
    visibility,
  ]);

  // Passive scroll listener (no state updates, ref/DOM writes only)
  React.useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || visibility === "hidden") return;

    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const handleScroll = () => {
      updateThumbPositions();

      if (rootRef.current) {
        rootRef.current.setAttribute("data-scrolling", "");
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          rootRef.current?.removeAttribute("data-scrolling");
        }, 1000);
      }
    };

    vp.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      vp.removeEventListener("scroll", handleScroll);
      if (idleTimer) clearTimeout(idleTimer);
    };
  }, [viewportRef, rootRef, visibility, updateThumbPositions]);

  // Single ResizeObserver per mounted ScrollArea
  React.useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || visibility === "hidden") return;

    updateThumbPositions();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        updateThumbPositions();
      });
      ro.observe(vp);
      if (vp.firstElementChild) {
        ro.observe(vp.firstElementChild);
      }
    }

    return () => {
      if (ro) ro.disconnect();
    };
  }, [viewportRef, visibility, updateThumbPositions]);

  // Pointer drag handling: vertical (1:1 with pointer capture)
  const handleVerticalPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const thumb = verticalThumbRef.current;
      const vp = viewportRef.current;
      const track = verticalTrackRef.current;
      const root = rootRef.current;
      if (!thumb || !vp || !track || !root) return;

      thumb.setPointerCapture(e.pointerId);
      root.setAttribute("data-scrolling", "");
      root.setAttribute("data-dragging", "");

      const startY = e.clientY;
      const startScrollTop = vp.scrollTop;
      const scrollableY = vp.scrollHeight - vp.clientHeight;
      const trackHeight = track.clientHeight;
      const thumbHeight = thumb.offsetHeight;
      const maxScrollableTrack = trackHeight - thumbHeight;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (maxScrollableTrack <= 0 || scrollableY <= 0) return;
        const deltaY = moveEvent.clientY - startY;
        const scrollOffset = (deltaY / maxScrollableTrack) * scrollableY;
        vp.scrollTop = startScrollTop + scrollOffset;
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        thumb.releasePointerCapture(upEvent.pointerId);
        thumb.removeEventListener("pointermove", handlePointerMove);
        thumb.removeEventListener("pointerup", handlePointerUp);
        thumb.removeEventListener("pointercancel", handlePointerUp);
        root.removeAttribute("data-dragging");
        setTimeout(() => {
          root.removeAttribute("data-scrolling");
        }, 600);
      };

      thumb.addEventListener("pointermove", handlePointerMove);
      thumb.addEventListener("pointerup", handlePointerUp);
      thumb.addEventListener("pointercancel", handlePointerUp);
    },
    [verticalThumbRef, viewportRef, verticalTrackRef, rootRef]
  );

  // Pointer drag handling: horizontal (1:1 with pointer capture)
  const handleHorizontalPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const thumb = horizontalThumbRef.current;
      const vp = viewportRef.current;
      const track = horizontalTrackRef.current;
      const root = rootRef.current;
      if (!thumb || !vp || !track || !root) return;

      thumb.setPointerCapture(e.pointerId);
      root.setAttribute("data-scrolling", "");
      root.setAttribute("data-dragging", "");

      const startX = e.clientX;
      const startScrollLeft = vp.scrollLeft;
      const scrollableX = vp.scrollWidth - vp.clientWidth;
      const trackWidth = track.clientWidth;
      const thumbWidth = thumb.offsetWidth;
      const maxScrollableTrack = trackWidth - thumbWidth;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (maxScrollableTrack <= 0 || scrollableX <= 0) return;
        const deltaX = moveEvent.clientX - startX;
        const scrollOffset = (deltaX / maxScrollableTrack) * scrollableX;
        vp.scrollLeft = startScrollLeft + scrollOffset;
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        thumb.releasePointerCapture(upEvent.pointerId);
        thumb.removeEventListener("pointermove", handlePointerMove);
        thumb.removeEventListener("pointerup", handlePointerUp);
        thumb.removeEventListener("pointercancel", handlePointerUp);
        root.removeAttribute("data-dragging");
        setTimeout(() => {
          root.removeAttribute("data-scrolling");
        }, 600);
      };

      thumb.addEventListener("pointermove", handlePointerMove);
      thumb.addEventListener("pointerup", handlePointerUp);
      thumb.addEventListener("pointercancel", handlePointerUp);
    },
    [horizontalThumbRef, viewportRef, horizontalTrackRef, rootRef]
  );

  // Track click: page-scroll
  const handleVerticalTrackClick = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target === verticalThumbRef.current) return;
      const thumb = verticalThumbRef.current;
      const vp = viewportRef.current;
      if (!thumb || !vp) return;

      const rect = thumb.getBoundingClientRect();
      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (e.clientY < rect.top) {
        vp.scrollBy({ top: -vp.clientHeight, behavior: prefersReducedMotion ? "auto" : "smooth" });
      } else if (e.clientY > rect.bottom) {
        vp.scrollBy({ top: vp.clientHeight, behavior: prefersReducedMotion ? "auto" : "smooth" });
      }
    },
    [verticalThumbRef, viewportRef]
  );

  const handleHorizontalTrackClick = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target === horizontalThumbRef.current) return;
      const thumb = horizontalThumbRef.current;
      const vp = viewportRef.current;
      if (!thumb || !vp) return;

      const rect = thumb.getBoundingClientRect();
      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (e.clientX < rect.left) {
        vp.scrollBy({ left: -vp.clientWidth, behavior: prefersReducedMotion ? "auto" : "smooth" });
      } else if (e.clientX > rect.right) {
        vp.scrollBy({ left: vp.clientWidth, behavior: prefersReducedMotion ? "auto" : "smooth" });
      }
    },
    [horizontalThumbRef, viewportRef]
  );

  return {
    autoFocusable,
    handleVerticalPointerDown,
    handleHorizontalPointerDown,
    handleVerticalTrackClick,
    handleHorizontalTrackClick,
  };
}

"use client";

import { useEffect, useRef } from "react";

/**
 * ScrollCloud — company-standard mobile scroll cloud/dissolve effect.
 *
 * Updates opacity directly on the DOM node inside requestAnimationFrame
 * so vertical scrolling produces zero React state re-renders.
 */
export interface ScrollCloudProps {
  className?: string;
  /** Cloud height in px (default: 24) */
  height?: number;
  /** scrollY (px) after which the cloud fully appears (default: 10) */
  threshold?: number;
  /** Effect intensity: "subtle" (company standard) | "medium" | "hard" (default: "subtle") */
  intensity?: "subtle" | "medium" | "hard";
  /** When true, only attach scroll listeners on viewports < 768px */
  mobileOnly?: boolean;
}

export function ScrollCloud({
  className = "",
  height = 24,
  threshold = 10,
  intensity = "subtle",
  mobileOnly = false,
}: ScrollCloudProps) {
  const cloudRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (
      mobileOnly &&
      typeof window.matchMedia === "function" &&
      !window.matchMedia("(max-width: 767px)").matches
    ) {
      if (cloudRef.current) {
        cloudRef.current.style.opacity = "0";
      }
      return;
    }

    let raf = 0;
    const update = () => {
      raf = 0;
      const el = cloudRef.current;
      if (!el) return;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const opacity = y >= threshold ? 1 : y <= 0 ? 0 : y / threshold;
      el.style.opacity = String(opacity);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [threshold, mobileOnly]);

  // Clean token-driven gradient fade directly into the canvas background without dirty blur masks
  const gradientClass =
    intensity === "medium"
      ? "bg-gradient-to-b from-[var(--color-canvas)] via-[var(--color-canvas)]/60 to-transparent"
      : intensity === "hard"
      ? "bg-gradient-to-b from-[var(--color-canvas)] via-[var(--color-canvas)]/75 to-transparent"
      : "bg-gradient-to-b from-[var(--color-canvas)] via-[var(--color-canvas)]/40 to-transparent";

  return (
    <div
      ref={cloudRef}
      aria-hidden="true"
      className={`pointer-events-none absolute top-full left-0 right-0 transition-opacity duration-200 ease-out ${className}`}
      style={{ height, opacity: 0 }}
    >
      <div className={`absolute inset-0 ${gradientClass}`} />
    </div>
  );
}

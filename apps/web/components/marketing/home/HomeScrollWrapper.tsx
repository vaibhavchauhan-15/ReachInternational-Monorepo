'use client';

import dynamic from 'next/dynamic';
import React, { useSyncExternalStore } from 'react';
import { motion, useScroll, useSpring } from 'motion/react';

// Split Lenis and GSAP ticker out of critical first-load bundle
const SmoothScroll = dynamic(
  () => import('@/components/motion/SmoothScrollProvider').then((mod) => mod.SmoothScrollProvider),
  { ssr: false }
);

const DESKTOP_FINE_POINTER_QUERY =
  '(min-width: 1024px) and (pointer: fine) and (prefers-reduced-motion: no-preference)';

function subscribeDesktopSmooth(callback: () => void) {
  if (typeof window === 'undefined') return () => {};
  const mq = window.matchMedia(DESKTOP_FINE_POINTER_QUERY);
  mq.addEventListener('change', callback);
  return () => mq.removeEventListener('change', callback);
}

function getDesktopSmoothSnapshot() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia(DESKTOP_FINE_POINTER_QUERY).matches;
}

function getDesktopSmoothServerSnapshot() {
  return false;
}

/**
 * Top hairline scroll progress bar fixed directly below the 72px marketing header.
 * GPU-composited via scaleX with spring smoothing; hidden under prefers-reduced-motion.
 */
function ScrollProgressBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      data-testid="home-scroll-progress"
      className="fixed top-[72px] left-0 right-0 z-40 h-[2px] pointer-events-none origin-left motion-reduce:hidden bg-gradient-to-r from-[#0284c7] via-[#0ea5e9] to-[#38bdf8]"
      style={{ scaleX, transformOrigin: '0% 50%' }}
    />
  );
}

/**
 * Coordinates desktop Lenis smooth scrolling and a lightweight scroll progress
 * indicator across the public marketing homepage.
 */
export function HomeScrollWrapper({ children }: { children: React.ReactNode }) {
  const smoothEnabled = useSyncExternalStore(
    subscribeDesktopSmooth,
    getDesktopSmoothSnapshot,
    getDesktopSmoothServerSnapshot
  );

  return (
    <>
      <ScrollProgressBar />
      {children}
      {smoothEnabled && <SmoothScroll>{null}</SmoothScroll>}
    </>
  );
}

export default HomeScrollWrapper;

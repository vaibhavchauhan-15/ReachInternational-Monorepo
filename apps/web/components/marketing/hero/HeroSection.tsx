'use client'

import * as React from 'react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ArrowDown, ArrowRight } from 'lucide-react'
import {
  AnimatePresence,
  motion,
  useScroll,
  useTransform,
} from 'motion/react'
import { Button } from '@/components/marketing/ui/button'
import { Breadcrumb } from '@/components/ui/Breadcrumb'

const HERO_HEADLINE_PHRASES: readonly string[] = [
  'for Every Height.',
  'for Every Payload.',
  'for Zero Downtime.',
  'for Every Worksite.',
  'for Every Project.',
]

const CYCLE_INTERVAL_MS = 2800

function subscribeMediaQuery(query: string) {
  return (callback: () => void) => {
    if (typeof window === 'undefined') return () => {}
    const mq = window.matchMedia(query)
    mq.addEventListener('change', callback)
    return () => mq.removeEventListener('change', callback)
  }
}

const subscribeDesktop = subscribeMediaQuery('(min-width: 1024px)')
const subscribeReducedMotion = subscribeMediaQuery('(prefers-reduced-motion: reduce)')

export function HeroSection() {
  const sectionRef = useRef<HTMLElement | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)

  // Hydration-safe media queries via useSyncExternalStore (server snapshot === false)
  const isDesktopViewport = useSyncExternalStore(
    subscribeDesktop,
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches,
    () => false
  )
  const prefersReducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false
  )

  // Rotate kinetic problem-solving headline phrases every 2.8s
  useEffect(() => {
    if (prefersReducedMotion) return

    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % HERO_HEADLINE_PHRASES.length)
    }, CYCLE_INTERVAL_MS)

    return () => window.clearInterval(timer)
  }, [prefersReducedMotion])

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end start'],
  })

  const bgScale = useTransform(scrollYProgress, [0, 1], [1.04, 1])
  const bgY = useTransform(scrollYProgress, [0, 1], [0, 32])
  const contentY = useTransform(scrollYProgress, [0, 1], [0, -24])

  const enableDepthParallax = isDesktopViewport && !prefersReducedMotion
  const displayedIndex = prefersReducedMotion ? HERO_HEADLINE_PHRASES.length - 1 : activeIndex
  const currentPhrase = HERO_HEADLINE_PHRASES[displayedIndex] ?? HERO_HEADLINE_PHRASES[0]

  return (
    <section
      ref={sectionRef}
      aria-label="Hero — The Right Equipment for Every Project"
      className="relative w-full -mt-[72px] pt-[72px] pb-16 sm:pb-20 lg:pt-0 lg:pb-0 lg:h-screen lg:min-h-[660px] lg:max-h-[920px] flex flex-col justify-start lg:justify-center overflow-hidden transition-colors"
      style={{
        backgroundColor: 'var(--surface-base)',
      }}
    >
      {/* ── Background Layer: Full-Bleed Machine Fleet Scene ── */}
      <motion.div
        style={enableDepthParallax ? { scale: bgScale, y: bgY } : undefined}
        className="absolute inset-0 z-0 pointer-events-none select-none will-change-transform"
      >
        {/* Desktop & Tablet Panoramic Image (16:9 Landscape) */}
        <div className="absolute inset-0 hidden sm:block select-none pointer-events-none">
          <Image
            src="/images/hero_fleet_desktop_v4.jpg"
            alt="Reach International heavy machinery fleet: JLG articulated boom lift, electric scissor lift and forklift on logistics apron"
            fill
            priority
            sizes="100vw"
            className="object-cover object-[76%_bottom] md:object-[78%_bottom] lg:object-[82%_bottom] xl:object-[80%_bottom] select-none pointer-events-none"
          />
        </div>

        {/* Mobile Portrait Image (9:16 Vertical) */}
        <div className="absolute inset-0 block sm:hidden select-none pointer-events-none">
          <Image
            src="/images/hero_fleet_mobile_v4.jpg"
            alt="Reach International heavy machinery fleet: vertical view of JLG boom lift, scissor lift and forklift"
            fill
            priority
            sizes="100vw"
            className="object-cover object-bottom select-none pointer-events-none"
          />
        </div>

        {/* Desktop Light theme scrim: subtle horizontal translucent gradient for copy legibility */}
        <div
          className="absolute inset-0 hidden lg:block pointer-events-none transition-opacity duration-300 dark:opacity-0"
          style={{
            background:
              'linear-gradient(90deg, rgba(255, 255, 255, 0.96) 0%, rgba(255, 255, 255, 0.92) 32%, rgba(255, 255, 255, 0.62) 52%, rgba(255, 255, 255, 0.16) 72%, transparent 88%)',
          }}
        />

        {/* Mobile & Tablet Light theme scrim: vertical fade for copy legibility */}
        <div
          className="absolute inset-0 lg:hidden pointer-events-none transition-opacity duration-300 dark:opacity-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(255, 255, 255, 0.94) 40%, rgba(255, 255, 255, 0.82) 60%, rgba(255, 255, 255, 0.36) 80%, transparent 100%)',
          }}
        />

        {/* Desktop Dark theme scrim: atmospheric evening contrast */}
        <div
          className="absolute inset-0 hidden lg:block pointer-events-none opacity-0 dark:opacity-100 transition-opacity duration-300"
          style={{
            background:
              'linear-gradient(90deg, rgba(10, 10, 10, 0.96) 0%, rgba(10, 10, 10, 0.91) 32%, rgba(10, 10, 10, 0.60) 52%, rgba(10, 10, 10, 0.18) 72%, transparent 88%)',
          }}
        />

        {/* Mobile & Tablet Dark theme scrim */}
        <div
          className="absolute inset-0 lg:hidden pointer-events-none opacity-0 dark:opacity-100 transition-opacity duration-300"
          style={{
            background:
              'linear-gradient(180deg, rgba(10, 10, 10, 0.98) 0%, rgba(10, 10, 10, 0.94) 40%, rgba(10, 10, 10, 0.80) 60%, rgba(10, 10, 10, 0.32) 82%, transparent 100%)',
          }}
        />

        {/* Overall subtle dark mode grade */}
        <div className="absolute inset-0 bg-black/25 opacity-0 dark:opacity-100 pointer-events-none transition-opacity duration-300" />
      </motion.div>

      {/* ── Main Hero Content ── */}
      <motion.div
        style={enableDepthParallax ? { y: contentY } : undefined}
        className="relative z-10 w-full max-w-wide mx-auto px-4 md:px-6 lg:px-8 pt-8 sm:pt-10 lg:pt-0"
      >
        <div className="max-w-2xl lg:max-w-xl xl:max-w-2xl flex flex-col justify-start">
          <Breadcrumb items={[]} homeHref="/" className="mb-3" />

          {/* Main Headline — Static Line 1 (instant LCP) + Kinetic Multi-Word Line 2 */}
          <h1 className="text-[1.7rem] sm:text-4xl md:text-5xl lg:text-[3.35rem] xl:text-[3.85rem] font-semibold tracking-[-0.035em] leading-[1.08] mb-4 sm:mb-5 text-neutral-950 dark:text-white">
            <span className="line-mask block">
              <span className="line-mask-inner">The Right Equipment</span>
            </span>

            {/* Screen-reader static statement so live cycling never interrupts AT */}
            <span className="sr-only">
              for every height, payload, worksite, and project.
            </span>

            <span
              aria-hidden="true"
              className="relative block h-[1.2em] overflow-hidden align-bottom text-sky-700 dark:text-sky-400"
            >
              {prefersReducedMotion ? (
                <span className="inline-block whitespace-nowrap">
                  {currentPhrase}
                </span>
              ) : (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={currentPhrase}
                    initial={{ y: 28, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -28, opacity: 0 }}
                    transition={{
                      duration: 0.48,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className="inline-block whitespace-nowrap will-change-transform"
                  >
                    {currentPhrase}
                  </motion.span>
                </AnimatePresence>
              )}
            </span>
          </h1>

          {/* Subtitle */}
          <p className="text-sm sm:text-base lg:text-lg leading-relaxed mb-6 sm:mb-8 text-neutral-700 dark:text-neutral-200 font-normal max-w-xl">
            Certified aerial work platforms, heavy forklifts, and turnkey access solutions — solving elevation, payload, and uptime challenges across India.
          </p>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-3.5 sm:gap-4">
            <Button
              href="/request-a-quote"
              color="primary"
              size="lg"
              className="rounded-full min-h-[44px] px-7 py-3 text-sm sm:text-base font-semibold shadow-lg shadow-[#0284c7]/25 hover:shadow-xl hover:shadow-[#0284c7]/35 transition-all group cursor-pointer"
              iconTrailing={<ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />}
            >
              Request a Quote
            </Button>

            <Link
              href="/equipment"
              className="inline-flex items-center justify-center gap-2 rounded-full min-h-[44px] px-7 py-3 text-sm sm:text-base font-semibold transition-all backdrop-blur-md bg-white/95 hover:bg-white text-neutral-900 border border-neutral-200/90 shadow-xs dark:bg-white/10 dark:hover:bg-white/15 dark:text-white dark:border-white/20 active:scale-95 group cursor-pointer"
            >
              <span>Explore Fleet</span>
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </div>
      </motion.div>

      {/* ── Subtle Desktop Bottom Scroll Cue ── */}
      <div className="hidden lg:flex absolute bottom-6 left-1/2 -translate-x-1/2 z-10">
        <a
          href="#awp-section"
          className="group inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-full text-[11px] font-mono uppercase tracking-widest bg-white/85 dark:bg-neutral-950/80 text-neutral-700 dark:text-neutral-300 border border-neutral-200/90 dark:border-neutral-800 backdrop-blur-md shadow-2xs hover:border-sky-500/50 hover:text-sky-700 dark:hover:text-sky-300 transition-all"
        >
          <span>Scroll to explore</span>
          <ArrowDown className="size-3.5 transition-transform duration-300 group-hover:translate-y-0.5 motion-safe:animate-bounce" />
        </a>
      </div>
    </section>
  )
}

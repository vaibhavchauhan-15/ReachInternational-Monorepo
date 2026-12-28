/**
 * ReachInternational Design Tokens — Motion & Spring System
 * Authoritative single source of truth for motion durations, easing curves,
 * critically-damped release springs, and press-feedback tokens.
 * Complies with Vercel Geist design system and Android 16 / Material 3 Expressive.
 */

export const motion = {
  duration: { instant: 90, fast: 150, base: 220, slow: 320 }, // ms
  easing: {
    decelerate: [0, 0, 0, 1],       // things entering
    accelerate: [0.3, 0, 1, 1],     // things leaving
    standard:   [0.2, 0, 0, 1],
    easeOutCubic: [0.16, 1, 0.3, 1],
  },
  spring: {
    /**
     * Critically-damped press release spring (damping ratio ζ = 1.0, zero overshoot).
     * c = 2 * √(k * m) = 2 * √(400 * 1) = 40.
     * Guaranteed fastest return to resting scale without rubbery bounce or subpixel text jitter.
     */
    press:   { damping: 40, stiffness: 400, mass: 1 },
    default: { damping: 20, stiffness: 250, mass: 1 },
    bouncy:  { damping: 12, stiffness: 200, mass: 0.8 },
    gentle:  { damping: 24, stiffness: 180, mass: 1 },
  },
  /**
   * Canonical press-in scale compression matrix (single exact values, zero ranges).
   * Verified against Vercel Geist tokens and physical interaction ergonomics.
   */
  press: {
    buttonPrimary: 0.98,
    buttonSecondary: 0.98,
    buttonDanger: 0.98,
    buttonOutline: 0.98,
    buttonGhost: 0.98,
    iconButton: 0.94,
    card: 0.98,
    listRow: 1.0,
    dropdownOption: 1.0,
    navTab: 0.94,
    chip: 0.97,
    toggle: 1.0,
    segmentedOption: 0.98,
    menuItem: 1.0,
    fab: 0.94,
    scrollbarThumb: 1.0,
    pressableRow: 1.0,

    // Backward-compatibility aliases for legacy callers during migration
    button: 0.98,
    icon: 0.94,
    nav: 0.94,
  },
  stagger: 30,        // ms between list items
  staggerMax: 8,      // items after this index appear together
} as const;

export type MotionToken = typeof motion;

/**
 * Notification delete animation — single canonical token table consumed by
 * Web (Framer Motion) and Native Mobile (Reanimated / Gesture Handler).
 * Values are exact; equal values reuse `motion.*` tokens. Differences are
 * only by input type (swipe vs pointer/keyboard), never by viewport.
 *
 * Swipe keyframe clock (opacity starts at 60ms, ends at 200ms; collapse runs
 * 120→340ms): total ≤ 340ms.
 * Pointer keyframe clock (exit 160ms; collapse 80→280ms): total ≤ 280ms.
 * Reduced motion: transform 0ms, opacity 120ms linear, collapse instant.
 */
export const deleteMotion = {
  commit: {
    /** Swipe commits when the card has translated ≥ 40% of its own width */
    distanceFraction: 0.4,
    /** … or when the leftward velocity magnitude is ≥ 800 px/s */
    velocityXPerSecond: 800,
  },
  /** Cancel: critically damped release spring — reuses the canonical press spring */
  cancel: {
    spring: motion.spring.press,
  },
  exit: {
    swipe: {
      durationMs: 200,
      easing: [0.4, 0, 1, 1],
      opacityDelayMs: 60,
      opacityDurationMs: 140,
    },
    pointer: {
      durationMs: 160,
      translateXPx: 16,
      easing: [0.4, 0, 1, 1],
    },
  },
  collapse: {
    swipe: {
      durationMs: motion.duration.base,
      delayMs: 120,
      easing: motion.easing.standard,
    },
    pointer: {
      durationMs: 200,
      delayMs: 80,
      easing: motion.easing.standard,
    },
  },
  reduced: {
    transformMs: 0,
    opacityDurationMs: 120,
    opacityEasing: [0, 0, 1, 1],
    collapseMs: 0,
  },
  totalsMs: { swipe: 340, pointer: 280 },
} as const;

export type DeleteMotionToken = typeof deleteMotion;

/**
 * Shared Container-Transform (Origin-Morph) motion tokens consumed by both Web
 * (`apps/web`, Framer Motion) and Native Mobile (`apps/mobile`, Reanimated 4).
 *
 * Calibrated by ACTUAL settle time rather than nominal parameter numbers:
 * Reanimated `withSpring({ duration })` takes ~1.5x perceptual duration to settle,
 * while Framer Motion `visualDuration` settles slightly faster at restDelta 0.002:
 * - Overlay Open:  ~300ms actual settle (Reanimated 200ms / Framer visualDuration 0.17s)
 * - Overlay Close: ~250ms actual settle (Reanimated 165ms / Framer visualDuration 0.13s)
 * - Popover Open:  ~280ms actual settle (Reanimated 185ms / Framer visualDuration 0.16s)
 * - Popover Close: ~235ms actual settle (Reanimated 155ms / Framer visualDuration 0.125s)
 */
export const morphMotion = {
  overlay: {
    targetOpenSettleMs: 300,
    targetCloseSettleMs: 250,
    reanimatedOpenDurationMs: 200,
    reanimatedCloseDurationMs: 165,
    reanimatedOpenDampingRatio: 0.96,
    reanimatedCloseDampingRatio: 0.98,
    webOpenSpring: { visualDuration: 0.17, bounce: 0.02, restDelta: 0.002 } as const,
    webCloseSpring: { visualDuration: 0.13, bounce: 0, restDelta: 0.002 } as const,
    targetBorderRadius: 16,
    ghostFadeEnd: 0.28,
    contentFadeStart: 0.16,
    contentFadeEnd: 0.78,
    contentScaleFrom: 0.96,
    scrimMaxOpacity: 0.42,
    fallbackBorderRadius: 16,
  },
  popover: {
    targetOpenSettleMs: 280,
    targetCloseSettleMs: 235,
    reanimatedOpenDurationMs: 185,
    reanimatedCloseDurationMs: 155,
    reanimatedOpenDampingRatio: 0.96,
    reanimatedCloseDampingRatio: 1.0,
    webOpenSpring: { visualDuration: 0.16, bounce: 0.02, restDelta: 0.002 } as const,
    webCloseSpring: { visualDuration: 0.125, bounce: 0, restDelta: 0.002 } as const,
    targetBorderRadius: 14,
    ghostFadeEnd: 0.24,
    contentFadeStart: 0.14,
    contentFadeEnd: 0.72,
    contentScaleFrom: 0.96,
    offsetPx: 6,
  },
  inline: {
    targetOpenSettleMs: 290,
    targetCloseSettleMs: 240,
    reanimatedOpenDurationMs: 195,
    reanimatedCloseDurationMs: 160,
    reanimatedOpenDampingRatio: 0.98,
    reanimatedCloseDampingRatio: 1.0,
    webOpenSpring: { visualDuration: 0.17, bounce: 0.02, restDelta: 0.002 } as const,
    webCloseSpring: { visualDuration: 0.135, bounce: 0, restDelta: 0.002 } as const,
    contentFadeStart: 0.18,
    contentFadeEnd: 0.85,
    contentSlidePx: 6,
    contentScaleFrom: 0.985,
  },
  reduced: {
    durationMs: 120,
    easing: [0, 0, 1, 1] as const,
  },
  offscreenFadeMs: 150,
} as const;

export type MorphMotionToken = typeof morphMotion;

// ─── Constants ─────────────────────────────────────────────────────────────
// The delete action zone reveal threshold: the card must move at least 4dp
// before any delete colour becomes visible (zero red at rest).
export const DELETE_ZONE_REVEAL_DP = 4 as const;

export type CanonicalPressVariant =
  | 'buttonPrimary'
  | 'buttonSecondary'
  | 'buttonDanger'
  | 'buttonOutline'
  | 'buttonGhost'
  | 'iconButton'
  | 'card'
  | 'listRow'
  | 'dropdownOption'
  | 'navTab'
  | 'chip'
  | 'toggle'
  | 'segmentedOption'
  | 'menuItem'
  | 'fab'
  | 'scrollbarThumb'
  | 'pressableRow';

export interface PressTokenConfig {
  scale: number;
  inMs: number;
  outMs: number;
  overlayAlpha: {
    light: number;
    dark: number;
    reducedLight: number;
    reducedDark: number;
  };
  hapticKind: string;
}

export const canonicalPressTokens: Record<CanonicalPressVariant, PressTokenConfig> = {
  buttonPrimary: {
    scale: 0.98,
    inMs: 90,
    outMs: 110,
    overlayAlpha: { light: 0.18, dark: 0.22, reducedLight: 0.09, reducedDark: 0.11 },
    hapticKind: 'tap',
  },
  buttonSecondary: {
    scale: 0.98,
    inMs: 90,
    outMs: 110,
    overlayAlpha: { light: 0.08, dark: 0.12, reducedLight: 0.04, reducedDark: 0.06 },
    hapticKind: 'tap',
  },
  buttonDanger: {
    scale: 0.98,
    inMs: 90,
    outMs: 110,
    overlayAlpha: { light: 0.18, dark: 0.22, reducedLight: 0.09, reducedDark: 0.11 },
    hapticKind: 'reject',
  },
  buttonOutline: {
    scale: 0.98,
    inMs: 90,
    outMs: 110,
    overlayAlpha: { light: 0.06, dark: 0.10, reducedLight: 0.03, reducedDark: 0.05 },
    hapticKind: 'tap',
  },
  buttonGhost: {
    scale: 0.98,
    inMs: 90,
    outMs: 110,
    overlayAlpha: { light: 0.08, dark: 0.12, reducedLight: 0.04, reducedDark: 0.06 },
    hapticKind: 'tap',
  },
  iconButton: {
    scale: 0.94,
    inMs: 80,
    outMs: 100,
    overlayAlpha: { light: 0.10, dark: 0.14, reducedLight: 0.05, reducedDark: 0.07 },
    hapticKind: 'tap',
  },
  card: {
    scale: 0.98,
    inMs: 90,
    outMs: 110,
    overlayAlpha: { light: 0.05, dark: 0.08, reducedLight: 0.025, reducedDark: 0.04 },
    hapticKind: 'select',
  },
  listRow: {
    scale: 1.0,
    inMs: 80,
    outMs: 100,
    overlayAlpha: { light: 0.06, dark: 0.10, reducedLight: 0.03, reducedDark: 0.05 },
    hapticKind: 'select',
  },
  dropdownOption: {
    scale: 1.0,
    inMs: 70,
    outMs: 90,
    overlayAlpha: { light: 0.08, dark: 0.12, reducedLight: 0.04, reducedDark: 0.06 },
    hapticKind: 'select',
  },
  navTab: {
    scale: 0.94,
    inMs: 80,
    outMs: 100,
    overlayAlpha: { light: 0.12, dark: 0.18, reducedLight: 0.06, reducedDark: 0.09 },
    hapticKind: 'tap',
  },
  chip: {
    scale: 0.97,
    inMs: 80,
    outMs: 100,
    overlayAlpha: { light: 0.08, dark: 0.12, reducedLight: 0.04, reducedDark: 0.06 },
    hapticKind: 'select',
  },
  toggle: {
    scale: 1.0,
    inMs: 80,
    outMs: 100,
    overlayAlpha: { light: 0.15, dark: 0.20, reducedLight: 0.075, reducedDark: 0.10 },
    hapticKind: 'toggle',
  },
  segmentedOption: {
    scale: 0.98,
    inMs: 80,
    outMs: 100,
    overlayAlpha: { light: 0.05, dark: 0.08, reducedLight: 0.025, reducedDark: 0.04 },
    hapticKind: 'select',
  },
  menuItem: {
    scale: 1.0,
    inMs: 70,
    outMs: 90,
    overlayAlpha: { light: 0.08, dark: 0.12, reducedLight: 0.04, reducedDark: 0.06 },
    hapticKind: 'select',
  },
  fab: {
    scale: 0.94,
    inMs: 90,
    outMs: 110,
    overlayAlpha: { light: 0.20, dark: 0.24, reducedLight: 0.10, reducedDark: 0.12 },
    hapticKind: 'confirm',
  },
  scrollbarThumb: {
    scale: 1.0,
    inMs: 0,
    outMs: 150,
    overlayAlpha: { light: 0.60, dark: 0.60, reducedLight: 0.30, reducedDark: 0.30 },
    hapticKind: 'none',
  },
  pressableRow: {
    scale: 1.0,
    inMs: 80,
    outMs: 100,
    overlayAlpha: { light: 0.06, dark: 0.10, reducedLight: 0.03, reducedDark: 0.05 },
    hapticKind: 'select',
  },
};

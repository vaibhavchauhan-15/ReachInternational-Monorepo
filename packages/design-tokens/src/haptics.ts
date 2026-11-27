/**
 * Canonical Machine-Readable Haptic Matrix
 *
 * Single source of truth for haptic and vibration feedback across
 * Native Mobile (iOS / Android) and Web (Desktop / Mobile Web).
 *
 * Architecture Invariants:
 * 1. Primitives (components/ui/touch) exclusively own press-down kinds (tap, select, toggleOn, toggleOff).
 * 2. Handlers exclusively own recognition (longPress, drag, threshold) and outcome (confirm, reject, warning) kinds.
 * 3. Any control leading to an outcome has a SILENT press-down (zero double-haptics).
 * 4. Outcome-tier kinds bypass the 60ms global floor rate limiter.
 */

export type SemanticHapticKind =
  | 'tap'
  | 'select'
  | 'toggleOn'
  | 'toggleOff'
  | 'longPress'
  | 'dragStart'
  | 'dragEnd'
  | 'threshold'
  | 'confirm'
  | 'reject'
  | 'warning'
  | 'none';

export type HapticMoment = 'touch-down' | 'recognition' | 'commit';

export type HapticTier = 'micro' | 'gesture' | 'outcome';

export type HapticOwner = 'primitive' | 'handler';

export interface AndroidHapticSpec {
  /** Primary Android HapticFeedbackConstants name */
  constantName: string;
  /** Primary Android HapticFeedbackConstants integer constant */
  constantValue: number;
  /** Minimum Android API level required for primary constant */
  minApiLevel: number;
  /** Fallback constant name on older API levels */
  fallbackConstantName: string;
  /** Fallback constant integer value on older API levels */
  fallbackConstantValue: number;
}

export interface IOSHapticSpec {
  /** iOS Feedback Generator class name */
  generator: 'UIImpactFeedbackGenerator' | 'UISelectionFeedbackGenerator' | 'UINotificationFeedbackGenerator' | 'None';
  /** Style or type passed to generator */
  styleOrType: string;
  /** Device applicability note */
  applicability: string;
}

export interface WebHapticSpec {
  /** Vibration pattern in milliseconds (0 = silent no-op) */
  durationMs: number;
  /** Requirement note regarding user activation */
  userActivationRequired: boolean;
}

export interface HapticMatrixEntry {
  kind: SemanticHapticKind;
  description: string;
  moment: HapticMoment;
  tier: HapticTier;
  owner: HapticOwner;
  pressDownSilent: boolean;
  ios: IOSHapticSpec;
  android: AndroidHapticSpec;
  web: WebHapticSpec;
}

export const CANONICAL_HAPTIC_MATRIX: Record<SemanticHapticKind, HapticMatrixEntry> = {
  tap: {
    kind: 'tap',
    description: 'Light micro-tick for standard pressable item navigation and non-outcome controls',
    moment: 'touch-down',
    tier: 'micro',
    owner: 'primitive',
    pressDownSilent: false,
    ios: {
      generator: 'UIImpactFeedbackGenerator',
      styleOrType: 'light',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'VIRTUAL_KEY',
      constantValue: 1,
      minApiLevel: 5,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 10,
      userActivationRequired: true,
    },
  },
  select: {
    kind: 'select',
    description: 'Crisp selection tick for chips, dropdown options, and segmented controls',
    moment: 'touch-down',
    tier: 'micro',
    owner: 'primitive',
    pressDownSilent: false,
    ios: {
      generator: 'UISelectionFeedbackGenerator',
      styleOrType: 'selectionChanged',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'CLOCK_TICK',
      constantValue: 4,
      minApiLevel: 21,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 15,
      userActivationRequired: true,
    },
  },
  toggleOn: {
    kind: 'toggleOn',
    description: 'Positive state transition tick when toggling a switch or radio to active/on',
    moment: 'touch-down',
    tier: 'micro',
    owner: 'primitive',
    pressDownSilent: false,
    ios: {
      generator: 'UIImpactFeedbackGenerator',
      styleOrType: 'light',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'TOGGLE_ON',
      constantValue: 21,
      minApiLevel: 34,
      fallbackConstantName: 'CLOCK_TICK',
      fallbackConstantValue: 4,
    },
    web: {
      durationMs: 20,
      userActivationRequired: true,
    },
  },
  toggleOff: {
    kind: 'toggleOff',
    description: 'Subtle state transition tick when toggling a switch or radio to inactive/off',
    moment: 'touch-down',
    tier: 'micro',
    owner: 'primitive',
    pressDownSilent: false,
    ios: {
      generator: 'UIImpactFeedbackGenerator',
      styleOrType: 'light',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'TOGGLE_OFF',
      constantValue: 22,
      minApiLevel: 34,
      fallbackConstantName: 'CLOCK_TICK',
      fallbackConstantValue: 4,
    },
    web: {
      durationMs: 15,
      userActivationRequired: true,
    },
  },
  longPress: {
    kind: 'longPress',
    description: 'Heavy tactile impulse on gesture timer completion (recognition)',
    moment: 'recognition',
    tier: 'gesture',
    owner: 'handler',
    pressDownSilent: true,
    ios: {
      generator: 'UIImpactFeedbackGenerator',
      styleOrType: 'heavy',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'LONG_PRESS',
      constantValue: 0,
      minApiLevel: 3,
      fallbackConstantName: 'LONG_PRESS',
      fallbackConstantValue: 0,
    },
    web: {
      durationMs: 0, // Silent on web to avoid browser context menu collision
      userActivationRequired: false,
    },
  },
  dragStart: {
    kind: 'dragStart',
    description: 'Tactile grab confirmation when drag gesture is recognized',
    moment: 'recognition',
    tier: 'gesture',
    owner: 'handler',
    pressDownSilent: true,
    ios: {
      generator: 'UIImpactFeedbackGenerator',
      styleOrType: 'medium',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'GESTURE_START',
      constantValue: 12,
      minApiLevel: 30,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 15,
      userActivationRequired: true,
    },
  },
  dragEnd: {
    kind: 'dragEnd',
    description: 'Tactile drop/release confirmation when drag gesture completes',
    moment: 'recognition',
    tier: 'gesture',
    owner: 'handler',
    pressDownSilent: true,
    ios: {
      generator: 'UIImpactFeedbackGenerator',
      styleOrType: 'medium',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'GESTURE_END',
      constantValue: 13,
      minApiLevel: 30,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 20,
      userActivationRequired: true,
    },
  },
  threshold: {
    kind: 'threshold',
    description: 'Physical displacement boundary crossed (e.g. pull-to-refresh activation)',
    moment: 'recognition',
    tier: 'gesture',
    owner: 'handler',
    pressDownSilent: true,
    ios: {
      generator: 'UIImpactFeedbackGenerator',
      styleOrType: 'light',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'VIRTUAL_KEY',
      constantValue: 1,
      minApiLevel: 5,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 0, // Silent on web to prevent rapid scroll vibration chatter
      userActivationRequired: false,
    },
  },
  confirm: {
    kind: 'confirm',
    description: 'Success outcome on server/local commit (save, verify, approve, submit)',
    moment: 'commit',
    tier: 'outcome',
    owner: 'handler',
    pressDownSilent: true, // Crucial: button press is silent; confirm fires on commit!
    ios: {
      generator: 'UINotificationFeedbackGenerator',
      styleOrType: 'success',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'CONFIRM',
      constantValue: 16,
      minApiLevel: 30,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 35,
      userActivationRequired: true,
    },
  },
  reject: {
    kind: 'reject',
    description: 'Failure or error outcome on server rejection, validation error, or cancellation',
    moment: 'commit',
    tier: 'outcome',
    owner: 'handler',
    pressDownSilent: true, // Crucial: button press is silent; reject fires on commit!
    ios: {
      generator: 'UINotificationFeedbackGenerator',
      styleOrType: 'error',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'REJECT',
      constantValue: 17,
      minApiLevel: 30,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 50,
      userActivationRequired: true,
    },
  },
  warning: {
    kind: 'warning',
    description: 'Cautionary feedback on destructive modal prompt or quota threshold',
    moment: 'commit',
    tier: 'outcome',
    owner: 'handler',
    pressDownSilent: true,
    ios: {
      generator: 'UINotificationFeedbackGenerator',
      styleOrType: 'warning',
      applicability: 'iPhone (iPads lack Taptic Engine -> N/A silent)',
    },
    android: {
      constantName: 'WARNING',
      constantValue: 18,
      minApiLevel: 34,
      fallbackConstantName: 'VIRTUAL_KEY',
      fallbackConstantValue: 1,
    },
    web: {
      durationMs: 30,
      userActivationRequired: true,
    },
  },
  none: {
    kind: 'none',
    description: 'Explicitly silent placeholder (suppresses all feedback)',
    moment: 'touch-down',
    tier: 'micro',
    owner: 'primitive',
    pressDownSilent: true,
    ios: {
      generator: 'None',
      styleOrType: 'none',
      applicability: 'All platforms silent',
    },
    android: {
      constantName: 'NONE',
      constantValue: -1,
      minApiLevel: 1,
      fallbackConstantName: 'NONE',
      fallbackConstantValue: -1,
    },
    web: {
      durationMs: 0,
      userActivationRequired: false,
    },
  },
};

/** Web pattern dictionary generated directly from the canonical matrix */
export const WEB_HAPTIC_PATTERNS: Record<SemanticHapticKind, number> = {
  tap: CANONICAL_HAPTIC_MATRIX.tap.web.durationMs,
  select: CANONICAL_HAPTIC_MATRIX.select.web.durationMs,
  toggleOn: CANONICAL_HAPTIC_MATRIX.toggleOn.web.durationMs,
  toggleOff: CANONICAL_HAPTIC_MATRIX.toggleOff.web.durationMs,
  longPress: CANONICAL_HAPTIC_MATRIX.longPress.web.durationMs,
  dragStart: CANONICAL_HAPTIC_MATRIX.dragStart.web.durationMs,
  dragEnd: CANONICAL_HAPTIC_MATRIX.dragEnd.web.durationMs,
  threshold: CANONICAL_HAPTIC_MATRIX.threshold.web.durationMs,
  confirm: CANONICAL_HAPTIC_MATRIX.confirm.web.durationMs,
  reject: CANONICAL_HAPTIC_MATRIX.reject.web.durationMs,
  warning: CANONICAL_HAPTIC_MATRIX.warning.web.durationMs,
  none: CANONICAL_HAPTIC_MATRIX.none.web.durationMs,
};

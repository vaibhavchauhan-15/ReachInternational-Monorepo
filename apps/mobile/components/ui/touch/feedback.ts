/**
 * ReachInternational Mobile — Press Feedback Matrix
 * Centralized mapping of component variants to lightweight UI-thread
 * micro-scale, smooth ease-out opacity softening, and semantic haptics.
 *
 * Strictly excludes Android circular ripples so every interactive surface
 * renders a clean, unified Vercel Geist / Apple HIG tactile press response
 * across Android, iOS, and Web without extra view layers or JS re-renders.
 * Complies with DESIGN.md and docs/haptics/HAPTIC-MATRIX.md.
 */

import type { SemanticHapticKind } from '../../../lib/haptics';

export type TouchVariant =
  | 'buttonPrimary'
  | 'buttonSecondary'
  | 'buttonDanger'
  | 'buttonOutline'
  | 'buttonGhost'
  | 'primary'
  | 'secondary'
  | 'danger'
  | 'outline'
  | 'ghost'
  | 'icon'
  | 'iconButton'
  | 'listRow'
  | 'dropdownOption'
  | 'selectorOption'
  | 'card'
  | 'cardSelect'
  | 'kpiCard'
  | 'navTab'
  | 'toggle'
  | 'segmentedOption'
  | 'chip'
  | 'fab'
  | 'longPressRow'
  | 'plain';

export interface TouchFeedbackConfig {
  /** UI-thread opacity on press down (1.0 = no opacity change) */
  activeOpacity: number;
  /** UI-thread Reanimated micro-scale (1.0 = no scale transformation) */
  scale: number;
  /** UI-thread subtle pressed surface fill opacity (0 = none) */
  surfaceOverlayOpacity?: number;
  /** Press-in duration in ms */
  inMs: number;
  /** Press-out release duration in ms */
  outMs: number;
  /** Semantic haptic kind triggered on press */
  defaultHaptic?: SemanticHapticKind;
}

const FEEDBACK_CONFIGS: Record<TouchVariant, TouchFeedbackConfig> = {
  primary: Object.freeze({
    activeOpacity: 0.86,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  buttonPrimary: Object.freeze({
    activeOpacity: 0.86,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  danger: Object.freeze({
    activeOpacity: 0.86,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  buttonDanger: Object.freeze({
    activeOpacity: 0.86,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  secondary: Object.freeze({
    activeOpacity: 0.80,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  buttonSecondary: Object.freeze({
    activeOpacity: 0.80,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  outline: Object.freeze({
    activeOpacity: 0.78,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  buttonOutline: Object.freeze({
    activeOpacity: 0.78,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  ghost: Object.freeze({
    activeOpacity: 0.72,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  buttonGhost: Object.freeze({
    activeOpacity: 0.72,
    scale: 0.98,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'tap',
  }),
  icon: Object.freeze({
    activeOpacity: 0.65,
    scale: 1.0, // Zero distortion of icon glyphs
    inMs: 75,
    outMs: 120,
    defaultHaptic: 'tap',
  }),
  iconButton: Object.freeze({
    activeOpacity: 0.65,
    scale: 1.0, // Zero distortion of icon glyphs
    inMs: 75,
    outMs: 120,
    defaultHaptic: 'tap',
  }),
  card: Object.freeze({
    activeOpacity: 0.92,
    scale: 0.985, // Matches Web .card-hover-system active compression without layout jump
    surfaceOverlayOpacity: 0.04,
    inMs: 85,
    outMs: 140,
    defaultHaptic: 'select',
  }),
  kpiCard: Object.freeze({
    activeOpacity: 0.92,
    scale: 0.985,
    surfaceOverlayOpacity: 0.05,
    inMs: 85,
    outMs: 140,
    defaultHaptic: 'select',
  }),
  cardSelect: Object.freeze({
    activeOpacity: 0.9,
    scale: 0.985,
    surfaceOverlayOpacity: 0.05,
    inMs: 80,
    outMs: 135,
    defaultHaptic: 'select',
  }),
  listRow: Object.freeze({
    activeOpacity: 0.86,
    scale: 1.0, // Preserves dense list alignment without squishing rows
    surfaceOverlayOpacity: 0.06,
    inMs: 70,
    outMs: 130,
    defaultHaptic: 'select',
  }),
  dropdownOption: Object.freeze({
    activeOpacity: 0.86,
    scale: 1.0,
    surfaceOverlayOpacity: 0.06,
    inMs: 70,
    outMs: 130,
    defaultHaptic: 'select',
  }),
  selectorOption: Object.freeze({
    activeOpacity: 0.86,
    scale: 1.0,
    surfaceOverlayOpacity: 0.06,
    inMs: 70,
    outMs: 130,
    defaultHaptic: 'select',
  }),
  navTab: Object.freeze({
    // Outer tab keeps 1.0 scale & opacity; MobileBottomNav renders the subtle inner pill wash.
    activeOpacity: 1.0,
    scale: 1.0,
    inMs: 75,
    outMs: 120,
    defaultHaptic: 'tap',
  }),
  toggle: Object.freeze({
    activeOpacity: 0.88,
    scale: 0.985,
    surfaceOverlayOpacity: 0.04,
    inMs: 75,
    outMs: 130,
    defaultHaptic: undefined, // Ownership rule: Handler owns dynamic toggle(on/off)
  }),
  segmentedOption: Object.freeze({
    activeOpacity: 0.88,
    scale: 0.985,
    surfaceOverlayOpacity: 0.04,
    inMs: 70,
    outMs: 125,
    defaultHaptic: 'select',
  }),
  chip: Object.freeze({
    activeOpacity: 0.80,
    scale: 0.97,
    inMs: 80,
    outMs: 125,
    defaultHaptic: 'select',
  }),
  fab: Object.freeze({
    activeOpacity: 0.88,
    scale: 0.96,
    inMs: 85,
    outMs: 135,
    defaultHaptic: 'tap',
  }),
  longPressRow: Object.freeze({
    activeOpacity: 0.82,
    scale: 1.0,
    inMs: 85,
    outMs: 130,
    defaultHaptic: 'longPress',
  }),
  plain: Object.freeze({
    activeOpacity: 0.78,
    scale: 1.0,
    inMs: 80,
    outMs: 120,
    defaultHaptic: undefined,
  }),
};

/**
 * Resolves frozen touch feedback parameters for any component class in O(1)
 * with zero per-render object allocations.
 */
export function getTouchFeedback(
  variant: TouchVariant = 'card',
  _isDark: boolean = false
): TouchFeedbackConfig {
  return FEEDBACK_CONFIGS[variant] ?? FEEDBACK_CONFIGS.card;
}

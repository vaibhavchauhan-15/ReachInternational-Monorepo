/**
 * ReachInternational Design Tokens — Interactive Dashboard Surface Contract
 * Single source of truth for rounded corners, progress-bar geometry, and press/hover
 * feedback timings across Web (`apps/web`) and Native Mobile (`apps/mobile`).
 */

import { radiusNumeric } from '../tokens/radius';

export const INTERACTIVE_RADII = {
  /** Outer analytics card container (12px) */
  card: radiusNumeric.md,
  /** Popover / dropdown menu shell (16px; inner option = 16 - 4 padding = 12px) */
  popover: radiusNumeric.lg,
  /** Popover option button (12px concentric inside 16px popover with 4px padding) */
  popoverOption: radiusNumeric.md,
  /** Full-pill controls: KPI metric pills, timeframe triggers, icon links, retry, legend pills */
  pill: radiusNumeric.full,
  /** Multi-line interactive list/rank rows where full-pill ends would clip wrapped text (12px) */
  row: radiusNumeric.md,
  /** Horizontal rank progress bar track & fill (fully rounded capsule) */
  rankBar: radiusNumeric.full,
} as const;

export const RANK_BAR_METRICS = {
  /** Thin, refined capsule bar height shared across Web & Native Mobile */
  heightPx: 6,
  /** Fully rounded capsule corners */
  radiusPx: radiusNumeric.full,
} as const;

export const INTERACTIVE_MOTION = {
  /** Tactile compression scale for pill buttons / icon links / KPI link badges */
  pressScalePill: 0.97,
  /** Subtle compression scale for full-width legend & rank bar rows */
  pressScaleRow: 0.985,
  /** Press-in duration (ms) */
  pressInMs: 85,
  /** Press-out settle duration (ms) */
  pressOutMs: 130,
  /** Pressed opacity for pill & row controls */
  pressOpacity: 0.86,
} as const;

export type InteractiveRadii = typeof INTERACTIVE_RADII;
export type RankBarMetrics = typeof RANK_BAR_METRICS;
export type InteractiveMotion = typeof INTERACTIVE_MOTION;

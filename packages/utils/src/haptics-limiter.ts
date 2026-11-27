/**
 * Shared Tiered Haptic Rate Limiter
 *
 * Single source of truth for haptic rate-limiting and burst deduplication
 * across Native Mobile (apps/mobile) and Web (apps/web).
 *
 * Tiering Architecture:
 * 1. OUTCOME-TIER (confirm, reject, warning):
 *    - Completely bypasses the 60ms global floor so save/error confirmations are NEVER dropped.
 *    - Has zero dedupe window across different kinds.
 * 2. GESTURE-TIER (dragStart, dragEnd, threshold, longPress):
 *    - Distinct gesture events separated by physics are permitted even if consecutive.
 * 3. MICRO-TIER (tap, select, toggleOn, toggleOff):
 *    - Subject to 60ms global floor interval between consecutive micro-ticks.
 *    - Subject to 120ms same-kind burst deduplication.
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

export type HapticTier = 'micro' | 'gesture' | 'outcome';

export const OUTCOME_HAPTIC_KINDS: ReadonlySet<SemanticHapticKind> = new Set([
  'confirm',
  'reject',
  'warning',
]);

export const GESTURE_HAPTIC_KINDS: ReadonlySet<SemanticHapticKind> = new Set([
  'longPress',
  'dragStart',
  'dragEnd',
  'threshold',
]);

export const MICRO_HAPTIC_KINDS: ReadonlySet<SemanticHapticKind> = new Set([
  'tap',
  'select',
  'toggleOn',
  'toggleOff',
]);

export function getHapticTier(kind: SemanticHapticKind): HapticTier {
  if (OUTCOME_HAPTIC_KINDS.has(kind)) return 'outcome';
  if (GESTURE_HAPTIC_KINDS.has(kind)) return 'gesture';
  return 'micro';
}

export interface RateLimiterPolicy {
  /** Global minimum interval floor between micro/gesture events (ms) */
  globalFloorMs: number;
  /** Same-kind deduplication window for micro-ticks (ms) */
  microDedupeMs: number;
  /** Staleness threshold for async outcome confirmations (ms) */
  outcomeStalenessMs: number;
}

export const DEFAULT_RATE_LIMIT_POLICY: RateLimiterPolicy = {
  globalFloorMs: 60,
  microDedupeMs: 120,
  outcomeStalenessMs: 2500,
};

export class HapticRateLimiter {
  private lastFiredAt: number = -Infinity;
  private lastFiredKind: SemanticHapticKind | null = null;
  private readonly policy: RateLimiterPolicy;

  constructor(policy: Partial<RateLimiterPolicy> = {}) {
    this.policy = { ...DEFAULT_RATE_LIMIT_POLICY, ...policy };
  }

  /**
   * Evaluates whether a haptic event is permitted under the tiered policy.
   *
   * @param kind Semantic kind of haptic requested
   * @param now Current timestamp in ms (defaults to Date.now())
   * @returns true if allowed to vibrate/fire, false if suppressed
   */
  public shouldFire(kind: SemanticHapticKind, now: number = Date.now()): boolean {
    if (kind === 'none') return false;

    const tier = getHapticTier(kind);

    // Tier 1: Outcome events (confirm, reject, warning) ALWAYS bypass the global floor
    if (tier === 'outcome') {
      return true;
    }

    // Tier 2 & 3: Check same-kind deduplication for micro-ticks
    if (tier === 'micro' && this.lastFiredKind === kind) {
      if (now - this.lastFiredAt < this.policy.microDedupeMs) {
        return false;
      }
    }

    // Check global floor for non-outcome events
    if (now - this.lastFiredAt < this.policy.globalFloorMs) {
      return false;
    }

    return true;
  }

  /**
   * Records a successful haptic invocation.
   */
  public recordFired(kind: SemanticHapticKind, now: number = Date.now()): void {
    if (kind === 'none') return;
    this.lastFiredAt = now;
    this.lastFiredKind = kind;
  }

  /**
   * Atomically checks and records if allowed.
   */
  public checkAndRecord(kind: SemanticHapticKind, now: number = Date.now()): boolean {
    if (this.shouldFire(kind, now)) {
      this.recordFired(kind, now);
      return true;
    }
    return false;
  }

  /**
   * Helper to evaluate whether an async outcome callback is stale.
   * If a server confirmation arrives after outcomeStalenessMs (e.g. 2500ms),
   * or the user has navigated away, it should be dropped.
   */
  public isOutcomeStale(initiatedAt: number, now: number = Date.now()): boolean {
    return now - initiatedAt > this.policy.outcomeStalenessMs;
  }

  /**
   * Resets internal throttle state (used in automated unit testing).
   */
  public reset(): void {
    this.lastFiredAt = -Infinity;
    this.lastFiredKind = null;
  }
}

/** Singleton instance for monorepo consumers */
export const sharedHapticLimiter = new HapticRateLimiter();

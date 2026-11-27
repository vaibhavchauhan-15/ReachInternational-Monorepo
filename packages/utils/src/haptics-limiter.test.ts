import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HapticRateLimiter, sharedHapticLimiter } from './haptics-limiter.ts';

describe('Shared Tiered Haptic Rate Limiter', () => {
  it('allows the first micro-haptic at t=0', () => {
    const limiter = new HapticRateLimiter();
    assert.equal(limiter.checkAndRecord('tap', 0), true);
  });

  it('blocks consecutive micro-haptics under 60ms global floor', () => {
    const limiter = new HapticRateLimiter();
    assert.equal(limiter.checkAndRecord('tap', 0), true);
    assert.equal(limiter.checkAndRecord('select', 30), false);
  });

  it('allows different micro-haptic after 60ms global floor', () => {
    const limiter = new HapticRateLimiter();
    assert.equal(limiter.checkAndRecord('tap', 0), true);
    assert.equal(limiter.checkAndRecord('select', 65), true);
  });

  it('blocks same-kind micro-haptics within 120ms dedupe window', () => {
    const limiter = new HapticRateLimiter();
    assert.equal(limiter.checkAndRecord('select', 0), true);
    // Even after 60ms floor has passed:
    assert.equal(limiter.checkAndRecord('select', 70), false);
    // After 120ms dedupe window:
    assert.equal(limiter.checkAndRecord('select', 130), true);
  });

  it('OUTCOME-TIER bypasses the global floor completely', () => {
    const limiter = new HapticRateLimiter();
    // Micro tick at t=0
    assert.equal(limiter.checkAndRecord('tap', 0), true);
    // Outcome confirmation fired only 15ms later (e.g. instant cache hit / optimistic confirm)
    assert.equal(limiter.checkAndRecord('confirm', 15), true);
    // Another outcome error fired shortly after
    assert.equal(limiter.checkAndRecord('reject', 25), true);
    // Warning outcome also bypasses
    assert.equal(limiter.checkAndRecord('warning', 35), true);
  });

  it('detects outcome staleness correctly (>2500ms)', () => {
    const limiter = new HapticRateLimiter({ outcomeStalenessMs: 2500 });
    const startedAt = 1000;
    // Fast response at 1500ms (500ms elapsed) -> NOT stale
    assert.equal(limiter.isOutcomeStale(startedAt, 1500), false);
    // Normal response at 3000ms (2000ms elapsed) -> NOT stale
    assert.equal(limiter.isOutcomeStale(startedAt, 3000), false);
    // Stale server response at 4000ms (3000ms elapsed > 2500ms) -> STALE
    assert.equal(limiter.isOutcomeStale(startedAt, 4000), true);
  });

  it('suppresses none haptic unconditionally', () => {
    const limiter = new HapticRateLimiter();
    assert.equal(limiter.checkAndRecord('none', 0), false);
  });

  it('resets correctly for test isolation', () => {
    const limiter = new HapticRateLimiter();
    assert.equal(limiter.checkAndRecord('tap', 0), true);
    assert.equal(limiter.checkAndRecord('tap', 10), false);
    limiter.reset();
    assert.equal(limiter.checkAndRecord('tap', 10), true);
  });
});

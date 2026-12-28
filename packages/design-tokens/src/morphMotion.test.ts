import { test } from 'node:test';
import assert from 'node:assert/strict';
import { morphMotion } from './motion.ts';

test('morphMotion aligns Web and Reanimated settle targets (~300ms open, ~250ms close)', () => {
  assert.equal(morphMotion.overlay.targetOpenSettleMs, 300);
  assert.equal(morphMotion.overlay.targetCloseSettleMs, 250);
  // Reanimated actual settle is ~1.5x perceptual duration
  assert.equal(Math.round(morphMotion.overlay.reanimatedOpenDurationMs * 1.5), 300);
  assert.ok(Math.abs(morphMotion.overlay.reanimatedCloseDurationMs * 1.5 - 250) <= 5);
  assert.ok(morphMotion.overlay.reanimatedOpenDampingRatio >= 0.94 && morphMotion.overlay.reanimatedOpenDampingRatio <= 1);
  assert.ok(morphMotion.overlay.webOpenSpring.visualDuration > morphMotion.overlay.webCloseSpring.visualDuration);

  assert.equal(morphMotion.popover.targetOpenSettleMs, 280);
  assert.equal(morphMotion.popover.targetCloseSettleMs, 235);
  assert.ok(Math.abs(morphMotion.popover.reanimatedOpenDurationMs * 1.5 - 280) <= 5);
  assert.ok(Math.abs(morphMotion.popover.reanimatedCloseDurationMs * 1.5 - 235) <= 5);

  assert.equal(morphMotion.inline.targetOpenSettleMs, 290);
  assert.equal(morphMotion.inline.targetCloseSettleMs, 240);

  assert.ok(morphMotion.overlay.contentFadeStart < morphMotion.overlay.ghostFadeEnd);
  assert.equal(morphMotion.reduced.durationMs, 120);
  assert.equal(morphMotion.offscreenFadeMs, 150);
});

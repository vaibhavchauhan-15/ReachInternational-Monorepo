import { test } from 'node:test';
import assert from 'node:assert/strict';
import { morphMotion } from './motion.ts';

test('morphMotion defines canonical curves, durations, and safe scale bounds', () => {
  assert.equal(morphMotion.overlay.openDurationMs, 280);
  assert.equal(morphMotion.overlay.closeDurationMs, 220);
  assert.ok(morphMotion.overlay.minScale > 0 && morphMotion.overlay.minScale < 1);
  assert.ok(morphMotion.overlay.maxScale > morphMotion.overlay.minScale && morphMotion.overlay.maxScale <= 1);
  assert.deepEqual(morphMotion.overlay.openEasing, [0.32, 0.72, 0, 1]);
  assert.deepEqual(morphMotion.overlay.closeEasing, [0.4, 0, 0.2, 1]);

  assert.equal(morphMotion.popover.openDurationMs, 200);
  assert.equal(morphMotion.popover.closeDurationMs, 150);
  assert.ok(morphMotion.popover.scaleFrom >= 0.8 && morphMotion.popover.scaleFrom < 1);

  assert.equal(morphMotion.inline.openDurationMs, 260);
  assert.equal(morphMotion.inline.closeDurationMs, 200);

  assert.equal(morphMotion.reduced.durationMs, 110);
});

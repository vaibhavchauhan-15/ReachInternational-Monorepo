import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMorphFlipTransform,
  computePivotScaleTranslation,
  computePopoverMorphOrigin,
  isValidMorphRect,
} from './morph-origin.ts';

test('isValidMorphRect rejects zero-sized or incomplete rects', () => {
  assert.equal(isValidMorphRect(null), false);
  assert.equal(isValidMorphRect({ x: 10, y: 20, width: 0, height: 30 }), false);
  assert.equal(isValidMorphRect({ x: 10, y: 20, width: 100, height: 40 }), true);
});

test('computeMorphFlipTransform calculates exact center delta and bounded uniform scale', () => {
  const origin = { x: 320, y: 20, width: 40, height: 40, borderRadius: 20 };
  const target = { x: 100, y: 200, width: 400, height: 400 };
  const flip = computeMorphFlipTransform(origin, target, { minScale: 0.36, maxScale: 0.94 });

  // origin center = (340, 40), target center = (300, 400) -> dx=+40, dy=-360
  assert.equal(flip.dx, 40);
  assert.equal(flip.dy, -360);
  assert.equal(flip.scale, 0.36);
  assert.equal(flip.originBorderRadius, 20);
});

test('computeMorphFlipTransform preserves proportional scale for card-to-dialog transforms', () => {
  const origin = { x: 20, y: 120, width: 320, height: 180 };
  const target = { x: 40, y: 100, width: 480, height: 360 };
  const flip = computeMorphFlipTransform(origin, target);

  assert.ok(flip.scale > 0.5 && flip.scale < 0.7);
});

test('computePopoverMorphOrigin pins pivot to top-right trigger and keeps anchor invariant across scales', () => {
  const trigger = { x: 340, y: 12, width: 34, height: 34 };
  const popover = { x: 150, y: 52, width: 224, height: 240 };
  const pivot = computePopoverMorphOrigin(trigger, popover);

  // Trigger center X = 357 -> 357 - 150 = 207 inside [0..224]
  assert.equal(pivot.originX, 207);
  // Trigger center Y = 29 -> clamped to top edge 0 of popover
  assert.equal(pivot.originY, 0);
  assert.equal(pivot.cssTransformOrigin, '207px 0px');

  const { translateX, translateY } = computePivotScaleTranslation(0.84, pivot.offsetFromCenterX, pivot.offsetFromCenterY);
  // Point at (offsetFromCenterX, offsetFromCenterY) stays invariant after (translate + scale):
  const finalX = 0.84 * pivot.offsetFromCenterX + translateX;
  const finalY = 0.84 * pivot.offsetFromCenterY + translateY;
  assert.ok(Math.abs(finalX - pivot.offsetFromCenterX) < 0.001);
  assert.ok(Math.abs(finalY - pivot.offsetFromCenterY) < 0.001);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeContainerMorphFrame,
  computeMorphFlipTransform,
  computePivotScaleTranslation,
  computePopoverMorphOrigin,
  computeSafePopoverFrame,
  isMorphOriginInViewport,
  isValidMorphRect,
} from './morph-origin.ts';

test('isValidMorphRect rejects zero-sized or incomplete rects', () => {
  assert.equal(isValidMorphRect(null), false);
  assert.equal(isValidMorphRect({ x: 10, y: 20, width: 0, height: 30 }), false);
  assert.equal(isValidMorphRect({ x: 10, y: 20, width: 100, height: 40 }), true);
});

test('isMorphOriginInViewport detects scrolled-off triggers and visible elements accurately', () => {
  assert.equal(isMorphOriginInViewport({ x: 300, y: 20, width: 40, height: 40 }, 375, 812), true);
  // Scrolled off top of screen
  assert.equal(isMorphOriginInViewport({ x: 300, y: -60, width: 40, height: 40 }, 375, 812), false);
  // Scrolled below viewport fold
  assert.equal(isMorphOriginInViewport({ x: 100, y: 830, width: 120, height: 44 }, 375, 812), false);
  // Partially visible >= 20%
  assert.equal(isMorphOriginInViewport({ x: 300, y: -20, width: 40, height: 40 }, 375, 812), true);
});

test('computeContainerMorphFrame hits exact origin rect at p=0 and exact target rect at p=1', () => {
  const origin = { x: 329, y: 11, width: 34, height: 34, borderRadius: 17 };
  const target = { x: 139, y: 52, width: 224, height: 220, borderRadius: 14 };

  const f0 = computeContainerMorphFrame(origin, target, 0, {
    targetBorderRadius: 14,
    anchorX: 1,
    anchorY: 0,
  });
  assert.equal(f0.x, 329);
  assert.equal(f0.y, 11);
  assert.equal(f0.width, 34);
  assert.equal(f0.height, 34);
  assert.equal(f0.borderRadius, 17);
  assert.equal(f0.ghostOpacity, 1);
  assert.equal(f0.contentOpacity, 0);
  // Viewport left edge = target.x + translateX + insetLeft === origin.x
  assert.ok(Math.abs(target.x + f0.translateX + f0.insetLeft - origin.x) < 0.05);
  assert.ok(Math.abs(target.y + f0.translateY + f0.insetTop - origin.y) < 0.05);
  assert.ok(Math.abs(target.width - f0.insetLeft - f0.insetRight - origin.width) < 0.05);
  assert.ok(Math.abs(target.height - f0.insetTop - f0.insetBottom - origin.height) < 0.05);

  const fHalf = computeContainerMorphFrame(origin, target, 0.5, {
    targetBorderRadius: 14,
  });
  assert.ok(fHalf.width > 34 && fHalf.width < 224);
  assert.ok(fHalf.height > 34 && fHalf.height < 220);
  assert.equal(fHalf.ghostOpacity, 0);
  assert.ok(fHalf.contentOpacity > 0 && fHalf.contentOpacity < 1);

  const f1 = computeContainerMorphFrame(origin, target, 1, {
    targetBorderRadius: 14,
  });
  assert.equal(f1.x, target.x);
  assert.equal(f1.y, target.y);
  assert.equal(f1.width, target.width);
  assert.equal(f1.height, target.height);
  assert.equal(f1.translateX, 0);
  assert.equal(f1.translateY, 0);
  assert.equal(f1.insetTop, 0);
  assert.equal(f1.insetLeft, 0);
  assert.equal(f1.contentOpacity, 1);
  assert.equal(f1.contentScale, 1);
});

test('computeSafePopoverFrame clamps cleanly on 320px narrow phones, landscape, and open keyboards', () => {
  // 320px compact portrait
  const portrait = computeSafePopoverFrame(
    { x: 274, y: 12, width: 34, height: 34 },
    260,
    240,
    320,
    568
  );
  assert.ok(portrait.x >= 8 && portrait.x + portrait.width <= 312);
  assert.ok(portrait.y >= 8 && portrait.y + portrait.height <= 560);

  // Landscape phone (568x320) with keyboard occupying bottom 120px
  const landscape = computeSafePopoverFrame(
    { x: 520, y: 210, width: 34, height: 34 },
    240,
    220,
    568,
    320,
    { insets: { bottom: 120 } }
  );
  assert.equal(landscape.placement, 'top');
  assert.ok(landscape.y >= 8);
  assert.ok(landscape.y + landscape.height <= 320 - 120 - 8 + 1);
});

test('computeMorphFlipTransform & computePopoverMorphOrigin preserve backward compatibility', () => {
  const origin = { x: 320, y: 20, width: 40, height: 40, borderRadius: 20 };
  const target = { x: 100, y: 200, width: 400, height: 400 };
  const flip = computeMorphFlipTransform(origin, target, { minScale: 0.36, maxScale: 0.94 });
  assert.equal(flip.dx, 40);
  assert.equal(flip.dy, -360);
  assert.equal(flip.scale, 0.36);

  const pivot = computePopoverMorphOrigin(
    { x: 340, y: 12, width: 34, height: 34 },
    { x: 150, y: 52, width: 224, height: 240 }
  );
  const { translateX, translateY } = computePivotScaleTranslation(
    0.84,
    pivot.offsetFromCenterX,
    pivot.offsetFromCenterY
  );
  assert.ok(Math.abs(0.84 * pivot.offsetFromCenterX + translateX - pivot.offsetFromCenterX) < 0.001);
  assert.ok(Math.abs(0.84 * pivot.offsetFromCenterY + translateY - pivot.offsetFromCenterY) < 0.001);
});

test('computeSafePopoverFrame supports center alignment and autoFlip near bottom viewport edge', () => {
  // Bottom-left trigger near bottom of 812px phone should auto-flip above when autoFlip is true
  const flipped = computeSafePopoverFrame(
    { x: 24, y: 740, width: 160, height: 44 },
    280,
    300,
    375,
    812,
    { preferredPlacement: 'bottom-left', autoFlip: true }
  );
  assert.equal(flipped.placement, 'top');
  assert.ok(Math.abs(flipped.anchorX - (104 - flipped.x) / flipped.width) < 0.001);
  assert.equal(flipped.anchorY, 1);
  assert.ok(flipped.y + flipped.height <= 740);

  // Center-aligned popover horizontally centers relative to trigger and clamps inside viewport
  const centered = computeSafePopoverFrame(
    { x: 140, y: 120, width: 95, height: 40 },
    260,
    240,
    375,
    812,
    { preferredPlacement: 'bottom-center' }
  );
  assert.equal(centered.placement, 'bottom');
  assert.equal(centered.anchorX, 0.5);
  assert.ok(Math.abs(centered.x - (140 + (95 - 260) / 2)) < 0.01);
});

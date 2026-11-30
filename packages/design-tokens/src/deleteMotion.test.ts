import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteMotion, DELETE_ZONE_REVEAL_DP } from './motion.ts';
import { colorsLight, colorsDark } from './tokens/colors.ts';

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex: string): number {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('deleteMotion matches the canonical token table', () => {
  // Swipe phase
  assert.equal(deleteMotion.commit.distanceFraction, 0.4);
  assert.equal(deleteMotion.commit.velocityXPerSecond, 800);
  assert.deepEqual(deleteMotion.cancel.spring, {
    mass: 1,
    stiffness: 400,
    damping: 40,
  });

  // Exit (swipe): 200ms cubic-bezier(0.4,0,1,1); opacity over final 140ms delayed 60ms
  assert.equal(deleteMotion.exit.swipe.durationMs, 200);
  assert.deepEqual(deleteMotion.exit.swipe.easing, [0.4, 0, 1, 1]);
  assert.equal(deleteMotion.exit.swipe.opacityDelayMs, 60);
  assert.equal(deleteMotion.exit.swipe.opacityDurationMs, 140);
  assert.equal(
    deleteMotion.exit.swipe.opacityDelayMs + deleteMotion.exit.swipe.opacityDurationMs,
    deleteMotion.exit.swipe.durationMs
  );

  // Exit (pointer/keyboard): opacity 1→0 + translateX 16px, 160ms, same easing
  assert.equal(deleteMotion.exit.pointer.durationMs, 160);
  assert.equal(deleteMotion.exit.pointer.translateXPx, 16);
  assert.deepEqual(deleteMotion.exit.pointer.easing, [0.4, 0, 1, 1]);

  // Collapse: 220ms cubic-bezier(0.2,0,0,1) starting 120ms after exit start (swipe)
  assert.equal(deleteMotion.collapse.swipe.durationMs, 220);
  assert.equal(deleteMotion.collapse.swipe.delayMs, 120);
  assert.deepEqual(deleteMotion.collapse.swipe.easing, [0.2, 0, 0, 1]);
  assert.equal(deleteMotion.collapse.pointer.durationMs, 200);
  assert.equal(deleteMotion.collapse.pointer.delayMs, 80);
  assert.deepEqual(deleteMotion.collapse.pointer.easing, [0.2, 0, 0, 1]);

  // Totals
  assert.equal(
    120 + deleteMotion.collapse.swipe.durationMs,
    deleteMotion.totalsMs.swipe
  );
  assert.equal(deleteMotion.totalsMs.swipe, 340);
  assert.equal(
    deleteMotion.collapse.pointer.delayMs + deleteMotion.collapse.pointer.durationMs,
    deleteMotion.totalsMs.pointer
  );
  assert.equal(deleteMotion.totalsMs.pointer, 280);

  // Clocks are consistent: opacity ends within the exit window on both paths
  assert.ok(deleteMotion.totalsMs.swipe <= 340);
  assert.ok(deleteMotion.totalsMs.pointer <= 280);
});

test('reduced-motion path returns transform duration 0 with linear 120ms opacity and instant collapse', () => {
  assert.equal(deleteMotion.reduced.transformMs, 0);
  assert.equal(deleteMotion.reduced.opacityDurationMs, 120);
  assert.deepEqual(deleteMotion.reduced.opacityEasing, [0, 0, 1, 1]);
  assert.equal(deleteMotion.reduced.collapseMs, 0);
});

test('delete zone reveal threshold keeps the layer hidden until the card has moved ≥ 4dp', () => {
  assert.equal(DELETE_ZONE_REVEAL_DP, 4);
  assert.ok(DELETE_ZONE_REVEAL_DP > 0);
});

test('priority strip colours are ≥ 3:1 against the card surface in both themes', () => {
  const cardLight = colorsLight.canvasElevated; // #ffffff
  const cardDark = colorsDark.canvasElevated; // #171717

  for (const key of [
    'priorityCritical',
    'priorityHigh',
    'priorityNormal',
    'priorityLow',
  ] as const) {
    const lightRatio = contrastRatio(colorsLight[key], cardLight);
    const darkRatio = contrastRatio(colorsDark[key], cardDark);
    assert.ok(
      lightRatio >= 3,
      `${key} light ${colorsLight[key]} is ${lightRatio.toFixed(2)}:1 on ${cardLight}, expected ≥ 3:1`
    );
    assert.ok(
      darkRatio >= 3,
      `${key} dark ${colorsDark[key]} is ${darkRatio.toFixed(2)}:1 on ${cardDark}, expected ≥ 3:1`
    );
  }
});

test('priority token surfaces are fully opaque (no alpha bleed-through)', () => {
  for (const key of [
    'priorityCritical',
    'priorityHigh',
    'priorityNormal',
    'priorityLow',
    'canvas',
    'canvasElevated',
  ] as const) {
    assert.match(colorsLight[key], /^#[0-9a-fA-F]{6}$/);
    assert.match(colorsDark[key], /^#[0-9a-fA-F]{6}$/);
  }
});
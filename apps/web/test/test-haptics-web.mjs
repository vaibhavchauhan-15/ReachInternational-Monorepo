/**
 * ReachInternational Web — Permanent CI Haptic Unit Tests
 * Verifies Web Haptic Engine (apps/web/lib/haptics.ts):
 *  1. Exact matrix ms durations matching HAPTIC-MATRIX.md
 *  2. Mock vibration execution per semantic kind
 *  3. Rate limiter (60ms floor, 120ms dedupe, reset)
 *  4. Unsupported browser / SSR fallback (silent no-op)
 *  5. Legacy aliases mapping
 */

import {
  haptics,
  WEB_HAPTIC_PATTERNS,
  isVibrationSupported,
  shouldAllowWebHaptic,
  recordWebHapticFired,
  resetWebHapticRateLimiter,
  _resetThrottleForTesting,
  _setMockVibrateForTesting,
  _setVibrationSupportedForTesting,
} from '../lib/haptics.ts';

console.log('======================================================');
console.log('🧪 Starting Web Haptics Unit & Matrix Verification...');
console.log('======================================================\n');

let passed = 0;
let failed = 0;

function check(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

// ─── 1. Exact Matrix Durations (Table-Driven) ───
console.log('--- 1. Exact Matrix Durations (HAPTIC-MATRIX.md) ---');

const EXPECTED_MATRIX = {
  tap: 10,
  select: 15,
  toggle: 20,
  toggleOn: 20,
  toggleOff: 15,
  longPress: 0,
  dragStart: 15,
  dragEnd: 20,
  threshold: 0,
  confirm: 35,
  reject: 50,
  warning: 30,
};

for (const [kind, expectedMs] of Object.entries(EXPECTED_MATRIX)) {
  check(
    WEB_HAPTIC_PATTERNS[kind] === expectedMs,
    `WEB_HAPTIC_PATTERNS.${kind} === ${expectedMs}ms`
  );
}

// ─── 2. Mock Vibration Execution ───
console.log('\n--- 2. Mock Vibration Execution ---');

let lastVibratedMs = null;
let vibrateCallCount = 0;

_setMockVibrateForTesting((ms) => {
  lastVibratedMs = ms;
  vibrateCallCount++;
  return true;
});

// Test each active method with rate limiter reset before each
function testFire(fn, expectedMs, name) {
  _resetThrottleForTesting();
  _setMockVibrateForTesting((ms) => {
    lastVibratedMs = ms;
    vibrateCallCount++;
    return true;
  });
  lastVibratedMs = null;
  const res = fn();

  if (expectedMs === 0) {
    check(res === false && lastVibratedMs === null, `${name} is silent on Web (0ms)`);
  } else {
    check(res === true && lastVibratedMs === expectedMs, `${name} fired exactly ${expectedMs}ms`);
  }
}

testFire(() => haptics.tap(), 10, 'haptics.tap()');
testFire(() => haptics.select(), 15, 'haptics.select()');
testFire(() => haptics.toggle(), 20, 'haptics.toggle() [default on]');
testFire(() => haptics.toggle(true), 20, 'haptics.toggle(true)');
testFire(() => haptics.toggle(false), 15, 'haptics.toggle(false)');
testFire(() => haptics.toggleOn(), 20, 'haptics.toggleOn()');
testFire(() => haptics.toggleOff(), 15, 'haptics.toggleOff()');
testFire(() => haptics.longPress(), 0, 'haptics.longPress() [silent on web]');
testFire(() => haptics.dragStart(), 15, 'haptics.dragStart()');
testFire(() => haptics.dragEnd(), 20, 'haptics.dragEnd()');
testFire(() => haptics.threshold(), 0, 'haptics.threshold() [silent on web]');
testFire(() => haptics.confirm(), 35, 'haptics.confirm()');
testFire(() => haptics.reject(), 50, 'haptics.reject()');
testFire(() => haptics.warning(), 30, 'haptics.warning()');

// Legacy aliases
testFire(() => haptics.light(), 10, 'Legacy alias haptics.light() -> 10ms tap');
testFire(() => haptics.success(), 35, 'Legacy alias haptics.success() -> 35ms confirm');
testFire(() => haptics.error(), 50, 'Legacy alias haptics.error() -> 50ms reject');
testFire(() => haptics.none(), 0, 'Legacy alias haptics.none() -> silent');

// ─── 3. Web Rate Limiter Machine Tests ───
console.log('\n--- 3. Web Rate Limiter Machine Tests (60ms floor, 120ms dedupe) ---');

resetWebHapticRateLimiter();
check(shouldAllowWebHaptic('tap', 0) === true, 'Web RateLimiter: first haptic at t=0ms allowed');
recordWebHapticFired('tap', 0);

check(shouldAllowWebHaptic('select', 30) === false, 'Web RateLimiter: second haptic at t=30ms blocked (<60ms floor)');
check(shouldAllowWebHaptic('select', 65) === true, 'Web RateLimiter: different kind at t=65ms allowed (>60ms)');
recordWebHapticFired('select', 65);

check(shouldAllowWebHaptic('select', 130) === false, 'Web RateLimiter: same kind at t=130ms blocked (<120ms dedupe, 65ms elapsed)');
check(shouldAllowWebHaptic('select', 190) === true, 'Web RateLimiter: same kind at t=190ms allowed (>120ms dedupe)');
recordWebHapticFired('select', 190);

resetWebHapticRateLimiter();
check(shouldAllowWebHaptic('select', 191) === true, 'Web RateLimiter: trigger allowed immediately after reset');

// ─── 4. Unsupported Browser / SSR Fallback ───
console.log('\n--- 4. Unsupported Browser / SSR Fallback ---');

_setVibrationSupportedForTesting(false);
check(isVibrationSupported() === false, 'isVibrationSupported() returns false when unsupported/SSR');

lastVibratedMs = null;
const unsupportedResult = haptics.tap();
check(unsupportedResult === false, 'haptics.tap() returns false when unsupported');
check(lastVibratedMs === null, 'navigator.vibrate not invoked when unsupported');

_resetThrottleForTesting();

// ─── 5. Summary & Exit ───
console.log(`\n======================================================`);
console.log(`Web Haptics Verification Complete: ${passed} passed, ${failed} failed`);
console.log(`======================================================`);

if (failed > 0) {
  process.exit(1);
}

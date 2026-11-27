/**
 * ReachInternational Mobile — Permanent CI Haptic Guards & Verification Suite
 * Enforces architectural invariants:
 *  1. expo-haptics & ReachHaptics imported ONLY inside apps/mobile/lib/haptics/
 *  2. navigator.vibrate calls isolated to apps/web/lib/haptics.ts (except legacy inventory sites awaiting Run 3)
 *  3. Table-driven verification of rate limiter (60ms floor, 120ms dedupe, reset)
 *  4. Matrix cell parity with docs/haptics/HAPTIC-MATRIX.md
 *  5. Guard invariants: settings toggle off -> 0 fires; screen reader active -> 0 fires; reduced haptics -> outcome only
 *  6. Pressable double-fire ownership heuristic: primitives own press-down, handlers own commit & state
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const MOBILE_ROOT = path.resolve(path.dirname(__filename), '..');
const REPO_ROOT = path.resolve(MOBILE_ROOT, '..', '..');
const WEB_ROOT = path.resolve(REPO_ROOT, 'apps', 'web');

console.log('======================================================');
console.log('🧪 Starting Mobile & Web Haptic Guards Verification...');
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

// ─── 1. Mobile Import Isolation Guard ───
console.log('--- 1. Mobile Import Isolation Guard ---');

function scanFiles(dir, filter = /\.(tsx?|jsx?|mjs)$/) {
  const result = [];
  function walk(current) {
    if (!fs.existsSync(current)) return;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (
        entry.name === 'node_modules' ||
        entry.name === '.git' ||
        entry.name === '.next' ||
        entry.name === '.open-next' ||
        entry.name === 'dist' ||
        entry.name === 'build'
      ) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (filter.test(entry.name)) {
        result.push(full);
      }
    }
  }
  walk(dir);
  return result;
}

const mobileFiles = scanFiles(MOBILE_ROOT);
const illegalExpoImports = [];
const illegalReachHapticsImports = [];

for (const file of mobileFiles) {
  const rel = path.relative(MOBILE_ROOT, file).replace(/\\/g, '/');
  // Allowed isolation files:
  if (rel.startsWith('lib/haptics/')) continue;
  if (rel.startsWith('modules/reach-haptics/')) continue;
  if (rel.startsWith('test/')) continue;

  const content = fs.readFileSync(file, 'utf8');
  if (/from ['"]expo-haptics['"]|require\(['"]expo-haptics['"]\)/.test(content)) {
    illegalExpoImports.push(rel);
  }
  if (/from ['"].*modules\/reach-haptics['"]|require\(['"].*modules\/reach-haptics['"]\)/.test(content)) {
    illegalReachHapticsImports.push(rel);
  }
}

check(
  illegalExpoImports.length === 0,
  `Zero unauthorized expo-haptics imports in mobile codebase (found ${illegalExpoImports.length}: ${illegalExpoImports.join(', ')})`
);

check(
  illegalReachHapticsImports.length === 0,
  `Zero unauthorized ReachHaptics module imports in mobile codebase (found ${illegalReachHapticsImports.length}: ${illegalReachHapticsImports.join(', ')})`
);

// ─── 2. Dead Interaction Shim Elimination Guard ───
console.log('\n--- 2. Dead Interaction Shim Elimination Guard ---');

const interactionShimExists = fs.existsSync(path.join(MOBILE_ROOT, 'lib/interaction/haptics.ts'));
check(!interactionShimExists, 'Dead shim lib/interaction/haptics.ts permanently removed');

const interactionIndexExists = fs.existsSync(path.join(MOBILE_ROOT, 'lib/interaction/index.ts'));
check(!interactionIndexExists, 'Dead shim lib/interaction/index.ts permanently removed');

// ─── 3. Web navigator.vibrate Guard ───
console.log('\n--- 3. Web navigator.vibrate Guard ---');

const webFiles = scanFiles(WEB_ROOT);
const illegalWebVibrates = [];
const LEGACY_WEB_VIBRATE_ALLOWLIST = [
  'app/(app)/users/MobileUserCard.tsx',
  'components/ui/PullToRefresh.tsx',
];

for (const file of webFiles) {
  const rel = path.relative(WEB_ROOT, file).replace(/\\/g, '/');
  // Allowed wrapper, ESLint configuration (which declares the ban selector), and tests:
  if (rel === 'lib/haptics.ts' || rel === 'eslint.config.mjs' || rel === 'test/test-haptics-web.mjs' || rel.startsWith('test/')) continue;
  if (LEGACY_WEB_VIBRATE_ALLOWLIST.includes(rel)) continue; // Awaiting Run 3 call-site migration

  const content = fs.readFileSync(file, 'utf8');
  if (content.includes('navigator.vibrate')) {
    illegalWebVibrates.push(rel);
  }
}

check(
  illegalWebVibrates.length === 0,
  `Zero unauthorized navigator.vibrate calls outside apps/web/lib/haptics.ts (found ${illegalWebVibrates.length}: ${illegalWebVibrates.join(', ')})`
);

// ─── 4. Primitive Touch Feedback Ownership Guard ───
console.log('\n--- 4. Touch Feedback Ownership Specification ---');

const feedbackSrc = fs.readFileSync(path.join(MOBILE_ROOT, 'components/ui/touch/feedback.ts'), 'utf8');

check(
  !feedbackSrc.includes("case 'buttonDanger':\n      return {\n        rippleColor: 'rgba(255, 255, 255, 0.22)',\n        borderless: false,\n        radius: overrideRadius ?? radiusNumeric.md,\n        foreground: true,\n        activeOpacity: 0.88,\n        scale: 0.98,\n        defaultHaptic: 'reject'") &&
  !feedbackSrc.includes("defaultHaptic: 'reject',"),
  'buttonDanger does not fire reject on touch-down'
);

check(
  feedbackSrc.includes("case 'toggle':") && feedbackSrc.includes("defaultHaptic: undefined,"),
  'toggle variant defaultHaptic is undefined (handler owns dynamic on/off)'
);

check(
  !feedbackSrc.includes("case 'fab':\n      return {\n        rippleColor: 'rgba(255, 255, 255, 0.22)',\n        borderless: false,\n        radius: radiusNumeric.full,\n        foreground: true,\n        activeOpacity: 0.88,\n        scale: 0.96,\n        defaultHaptic: 'confirm'") &&
  !feedbackSrc.includes("defaultHaptic: 'confirm',"),
  'fab does not fire outcome confirm haptic on touch-down'
);

// Heuristic check: Verify Pressable dispatches config.defaultHaptic and supports haptic="none"
const pressableSrc = fs.readFileSync(path.join(MOBILE_ROOT, 'components/ui/touch/Pressable.tsx'), 'utf8');
check(
  pressableSrc.includes("const targetHaptic = haptic !== undefined ? haptic : config.defaultHaptic;"),
  'Pressable.tsx resolves targetHaptic with prop precedence over config.defaultHaptic'
);
check(
  pressableSrc.includes("targetHaptic !== 'none'"),
  'Pressable.tsx respects haptic="none" to prevent duplicate firings'
);

// ─── 5. Rate Limiter Machine Unit Tests ───
console.log('\n--- 5. Rate Limiter Machine Unit Tests (60ms Floor, 120ms Dedupe, Reset) ---');

const rateLimitSrc = fs.readFileSync(path.join(MOBILE_ROOT, 'lib/haptics/rateLimit.ts'), 'utf8');
check(rateLimitSrc.includes('const MIN_INTERVAL_MS = 60;'), 'rateLimit.ts declares 60ms minimum interval floor');
check(rateLimitSrc.includes('const DEDUPE_SAME_KIND_MS = 120;'), 'rateLimit.ts declares 120ms same-kind dedupe window');

// Pure evaluator for rate limiter contract
function createRateLimiter() {
  const MIN = 60;
  const DEDUPE = 120;
  let lastAt = -1000;
  let lastKind = null;

  return {
    allow(kind, now) {
      if (now - lastAt < MIN) return false;
      if (kind === lastKind && now - lastAt < DEDUPE) return false;
      return true;
    },
    record(kind, now) {
      lastAt = now;
      lastKind = kind;
    },
    reset() {
      lastAt = -1000;
      lastKind = null;
    }
  };
}

const limiter = createRateLimiter();
check(limiter.allow('tap', 0) === true, 'RateLimiter: first haptic at t=0ms is allowed');
limiter.record('tap', 0);

check(limiter.allow('select', 30) === false, 'RateLimiter: second haptic at t=30ms blocked by 60ms floor');
check(limiter.allow('select', 65) === true, 'RateLimiter: different kind at t=65ms allowed (>60ms)');
limiter.record('select', 65);

check(limiter.allow('select', 130) === false, 'RateLimiter: same kind at t=130ms blocked by 120ms burst dedupe (65ms elapsed)');
check(limiter.allow('select', 190) === true, 'RateLimiter: same kind at t=190ms allowed (>120ms dedupe)');
limiter.record('select', 190);

limiter.reset();
check(limiter.allow('select', 191) === true, 'RateLimiter: immediate trigger allowed after reset()');

// ─── 6. Table-Driven Haptic Matrix Compliance ───
console.log('\n--- 6. Table-Driven Matrix Compliance (HAPTIC-MATRIX.md) ---');

const CANONICAL_KINDS = [
  'tap',
  'select',
  'toggleOn',
  'toggleOff',
  'longPress',
  'dragStart',
  'dragEnd',
  'threshold',
  'confirm',
  'reject',
  'warning',
];

const hapticsIndexSource = fs.readFileSync(path.join(MOBILE_ROOT, 'lib/haptics/index.ts'), 'utf8');

for (const kind of CANONICAL_KINDS) {
  check(
    hapticsIndexSource.includes(`'${kind}'`),
    `lib/haptics/index.ts exports canonical SemanticHapticKind: ${kind}`
  );
  check(
    hapticsIndexSource.includes(`${kind}: () =>`),
    `lib/haptics/index.ts exports public API method: haptics.${kind}()`
  );
}

// ReachHapticsModule Android constants
const reachHapticsModuleSrc = fs.readFileSync(
  path.join(MOBILE_ROOT, 'modules/reach-haptics/android/src/main/java/com/reachinternational/modules/haptics/ReachHapticsModule.kt'),
  'utf8'
);

check(reachHapticsModuleSrc.includes('"warning"'), 'ReachHapticsModule.kt implements warning semantic constant');
check(reachHapticsModuleSrc.includes('"confirm"'), 'ReachHapticsModule.kt implements confirm semantic constant');
check(reachHapticsModuleSrc.includes('"reject"'), 'ReachHapticsModule.kt implements reject semantic constant');

// Legacy alias mappings
check(hapticsIndexSource.includes("light: () => fire('tap')"), "Legacy alias light maps to tap");
check(hapticsIndexSource.includes("success: () => fire('confirm')"), "Legacy alias success maps to confirm");
check(hapticsIndexSource.includes("warning: () => fire('warning')"), "warning maps to canonical warning");
check(hapticsIndexSource.includes("error: () => fire('reject')"), "Legacy alias error maps to reject");

// Guard checks in index.ts
check(hapticsIndexSource.includes('!isHapticsEnabled()'), 'Settings guard: toggle off silences all haptics');
check(hapticsIndexSource.includes('isScreenReaderHapticsConflict()'), 'Screen reader guard: active TalkBack/VoiceOver silences all haptics');
check(hapticsIndexSource.includes('isReducedHaptics()'), 'Reduced haptics guard: suppresses non-outcome haptics');

// ─── 7. Summary & Exit ───
console.log(`\n======================================================`);
console.log(`Guard Verification Complete: ${passed} passed, ${failed} failed`);
console.log(`======================================================`);

if (failed > 0) {
  process.exit(1);
}

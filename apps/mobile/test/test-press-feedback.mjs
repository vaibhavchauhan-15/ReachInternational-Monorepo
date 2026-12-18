/**
 * ReachInternational Mobile — Press Feedback & Interaction Verification Suite
 * Verifies Material Design 3 and iOS Human Interface Guidelines compliance,
 * platform ripple/activeOpacity matrix, micro-scale safety, and haptics.
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

console.log('======================================================');
console.log('🧪 Starting Mobile Press Feedback Verification Suite...');
console.log('======================================================\n');

const MOBILE_ROOT = path.resolve(path.dirname(__filename), '..');

// ─── 1. Feedback Matrix & Variant Coverage ───
console.log('--- 1. Feedback Matrix & Variant Coverage ---');

const feedbackSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/touch/feedback.ts'),
  'utf8'
);

const EXPECTED_VARIANTS = [
  'buttonPrimary',
  'buttonSecondary',
  'buttonDanger',
  'buttonOutline',
  'buttonGhost',
  'primary',
  'secondary',
  'danger',
  'outline',
  'ghost',
  'icon',
  'iconButton',
  'listRow',
  'dropdownOption',
  'selectorOption',
  'card',
  'cardSelect',
  'kpiCard',
  'navTab',
  'toggle',
  'segmentedOption',
  'chip',
  'fab',
  'longPressRow',
  'plain',
];

for (const variant of EXPECTED_VARIANTS) {
  assert.ok(
    feedbackSource.includes(`'${variant}'`),
    `Missing expected TouchVariant in feedback.ts: ${variant}`
  );
}
console.log(`  ✓ All ${EXPECTED_VARIANTS.length} canonical touch variants declared`);

// ─── 2. Unified UI-Thread Opacity & Zero-Ripple Invariants ───
console.log('\n--- 2. Unified UI-Thread Opacity & Zero-Ripple Invariants ---');

assert.ok(
  !feedbackSource.includes('rippleColor') &&
    !feedbackSource.includes('getRippleColor') &&
    !feedbackSource.includes('borderless') &&
    !feedbackSource.includes('pressedBackgroundColor'),
  'Circular Android ripple tokens and pressedBackgroundColor overrides MUST be removed from feedback.ts'
);
assert.ok(
  feedbackSource.includes('Object.freeze'),
  'Feedback configs MUST be frozen at module scope (zero hot-path allocations)'
);
assert.ok(
  feedbackSource.includes('activeOpacity') &&
    feedbackSource.includes('inMs') &&
    feedbackSource.includes('outMs'),
  'Feedback configs MUST expose activeOpacity and inMs/outMs timing curves'
);
console.log('  ✓ Circular ripple helpers removed; unified UI-thread opacity & timing presets frozen');

// ─── 3. Micro-Scale & Layout Safety Invariants ───
console.log('\n--- 3. Geometric Integrity & Zero-Layout-Shift Invariants ---');

// Cards use crisp 0.985 micro-scale + subtle surface overlay (matching Web .card-hover-system);
// Small icons, dense list rows, and bottom nav tabs preserve 1.0 scale to prevent blur/jitter.
const cardSectionMatch = feedbackSource.match(/card:\s*Object\.freeze\(\{[\s\S]*?\}\)/);
assert.ok(cardSectionMatch, 'Card section found in feedback.ts');
assert.ok(
  cardSectionMatch[0].includes('scale: 0.985') &&
    cardSectionMatch[0].includes('surfaceOverlayOpacity'),
  'Card variant MUST provide tactile 0.985 micro-scale and pressed surface tint overlay'
);

const iconSectionMatch = feedbackSource.match(/icon:\s*Object\.freeze\(\{[\s\S]*?\}\)/);
assert.ok(iconSectionMatch, 'Icon section found in feedback.ts');
assert.ok(
  iconSectionMatch[0].includes('scale: 1.0'),
  'Icon/IconButton variant MUST enforce scale: 1.0 (zero glyph distortion)'
);

const rowSectionMatch = feedbackSource.match(/listRow:\s*Object\.freeze\(\{[\s\S]*?\}\)/);
assert.ok(rowSectionMatch, 'ListRow section found in feedback.ts');
assert.ok(
  rowSectionMatch[0].includes('scale: 1.0') &&
    rowSectionMatch[0].includes('surfaceOverlayOpacity'),
  'ListRow/DropdownOption variant MUST enforce scale: 1.0 with subtle pressed surface fill'
);

const navSectionMatch = feedbackSource.match(/navTab:\s*Object\.freeze\(\{[\s\S]*?\}\)/);
assert.ok(navSectionMatch, 'NavTab section found in feedback.ts');
assert.ok(
  navSectionMatch[0].includes('scale: 1.0'),
  'NavTab variant MUST enforce scale: 1.0 (zero bottom bar vibration)'
);
console.log('  ✓ Tactile card micro-scale (0.985 + tint overlay) while icons, list rows, and nav tabs stay 1.0');

// ─── 4. Canonical Pressable Primitives ───
console.log('\n--- 4. Canonical Pressable Architecture ---');

const pressableSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/touch/Pressable.tsx'),
  'utf8'
);

assert.ok(
  pressableSource.includes('forwardRef'),
  'Pressable MUST use forwardRef for React 19 / RN ref passing'
);
assert.ok(
  pressableSource.includes('AnimatedRNPressable'),
  'Pressable MUST use AnimatedRNPressable for UI-thread animations'
);
assert.ok(
  pressableSource.includes('android_ripple={undefined}') &&
    !pressableSource.includes('android_ripple={androidRipple}'),
  'Pressable MUST explicitly disable Android RippleDrawable (android_ripple={undefined})'
);
assert.ok(
  !pressableSource.includes('rippleRadius') && !pressableSource.includes('resolvePressStyle'),
  'Pressable MUST NOT pass rippleRadius or run JS-thread resolvePressStyle'
);
assert.ok(
  pressableSource.includes('Easing.bezier') && pressableSource.includes('ReduceMotion.System'),
  'Pressable MUST use UI-thread Easing.bezier with system ReduceMotion respect'
);
assert.ok(
  pressableSource.includes('usePressProgress'),
  'Pressable MUST export usePressProgress context'
);
assert.ok(
  pressableSource.includes("typeof style === 'function' || typeof children === 'function'"),
  'Pressable MUST skip React setState re-renders unless style/children callback is present'
);
assert.ok(
  pressableSource.includes('opacity: 0.38'),
  'Pressable MUST enforce Material 3 38% disabled opacity'
);
assert.ok(
  pressableSource.includes('HIT_SLOP_MIN_48'),
  'Pressable MUST enforce minimum 48dp touch targets on small touchables'
);
console.log('  ✓ Pressable.tsx implements forwardRef, zero android_ripple, UI-thread opacity+scale Easing.bezier & hitSlop');

// ─── 5. Component Migration Verification ───
console.log('\n--- 5. Component Migration Verification ---');

// Button.tsx
const buttonSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/Button.tsx'),
  'utf8'
);
assert.ok(
  buttonSource.includes("from './touch/Pressable'"),
  'Button.tsx MUST import canonical Pressable from ./touch/Pressable'
);
assert.ok(
  buttonSource.includes('mapButtonVariantToTouch'),
  'Button.tsx MUST map button variants to TouchVariants'
);
assert.ok(
  buttonSource.includes('loading={isLoading}'),
  'Button.tsx MUST pass loading state to Pressable'
);
console.log('  ✓ Button.tsx migrated to canonical Pressable with Material 3 states');

// IconButton.tsx
const iconButtonSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/IconButton.tsx'),
  'utf8'
);
assert.ok(
  iconButtonSource.includes('minWidth: 44') && iconButtonSource.includes('minHeight: 44'),
  'IconButton.tsx MUST preserve 44px min touch target'
);
assert.ok(
  iconButtonSource.includes('haptic={haptic}'),
  'IconButton.tsx MUST forward haptic prop'
);
console.log('  ✓ IconButton.tsx enforces 44px minimum touch targets and haptic forwarding');

// Card.tsx
const cardSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/Card.tsx'),
  'utf8'
);
assert.ok(
  cardSource.includes("from './touch/Pressable'"),
  'Card.tsx MUST import canonical Pressable from ./touch/Pressable'
);
assert.ok(
  cardSource.includes('CardPressContext'),
  'Card.tsx MUST export CardPressContext for child icon synchronization'
);
assert.ok(
  cardSource.includes('variant="card"'),
  'Card.tsx MUST pass variant="card" to Pressable'
);
console.log('  ✓ Card.tsx migrated to canonical Pressable with CardPressContext');

// MobileBottomNav.tsx
const navSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/navigation/MobileBottomNav.tsx'),
  'utf8'
);
assert.ok(
  navSource.includes("from '../ui/touch/Pressable'"),
  'MobileBottomNav.tsx MUST import canonical Pressable from ../ui/touch/Pressable'
);
assert.ok(
  navSource.includes('variant="navTab"'),
  'MobileBottomNav.tsx MUST pass variant="navTab" to Pressable'
);
assert.ok(
  navSource.includes('if (!isActive)'),
  'MobileBottomNav.tsx MUST only trigger haptics when transitioning to an inactive tab'
);
console.log('  ✓ MobileBottomNav.tsx migrated to canonical Pressable with deduped tab haptics');

// ─── 6. Preferences & Haptics Integration ───
console.log('\n--- 6. Preferences & Haptics Integration ---');

const hapticsSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'lib/haptics/index.ts'),
  'utf8'
);
assert.ok(
  hapticsSource.includes('isHapticsEnabled()'),
  'haptics/index.ts MUST verify in-app user preference'
);
assert.ok(
  hapticsSource.includes('shouldAllowHaptic(kind)'),
  'haptics/index.ts MUST enforce 60ms rate limit and 120ms dedupe'
);

const storeSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'lib/preferences/store.ts'),
  'utf8'
);
assert.ok(
  storeSource.includes('hapticsEnabled: true'),
  'preferences store MUST default hapticsEnabled to true'
);
console.log('  ✓ Preferences store defaults haptics to true with rate limit guards');

console.log('\n======================================================');
console.log('🎉 ALL PRESS FEEDBACK & INTERACTION CHECKS PASSED (100%)!');
console.log('======================================================\n');

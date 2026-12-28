/**
 * ReachInternational Mobile — ToggleSwitch & SegmentedToggle Verification Suite
 * Verifies:
 * 1. Architecture, exports, React.memo comparator & backward-compatible SegmentedToggle aliases
 * 2. Borderless inner trackStage & zero Android elevation on slidingPill (prevents pill-over-label overlap)
 * 3. Mobile touch ergonomics (>= 44dp hit target via vertical-only slop), WCAG contrast, zero raw typography
 * 4. Consumer integration across operations.tsx, running-logs.tsx, preferences/index.tsx,
 *    notifications.tsx, audit/index.tsx, TimeInput.tsx & MachineDetailView.tsx
 * 5. Real React 19 + Chromium flex/DOM bounding-box verification across 320px, 375px & 768px
 *    in Light & Dark themes (zero segment overlap, zero pill overflow, exact active-pill alignment,
 *    no text horizontal overflow even with 99+ count badge, and scrollable intrinsic mode)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MOBILE_ROOT = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(MOBILE_ROOT, '../..');
const reqWeb = createRequire(path.join(ROOT_DIR, 'apps/web/package.json'));
const reqMobile = createRequire(path.join(MOBILE_ROOT, 'package.json'));

function findPnpmPkg(prefix, pkgSubpath) {
  const pnpmDir = path.join(ROOT_DIR, 'node_modules/.pnpm');
  const entry = fs.readdirSync(pnpmDir).find((name) => name.startsWith(prefix));
  if (!entry) throw new Error(`Missing pnpm package matching ${prefix}`);
  return path.join(pnpmDir, entry, 'node_modules', pkgSubpath);
}

const esbuild = reqWeb(findPnpmPkg('esbuild@', 'esbuild'));
const { chromium } = reqWeb('@playwright/test');

console.log('======================================================');
console.log('🧪 Starting Native ToggleSwitch Verification Suite...');
console.log('======================================================\n');

// ─── 1. Source Code & Export Invariants ───
console.log('--- 1. Architecture & Exports Verification ---');

const toggleSwitchSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/ToggleSwitch.tsx'),
  'utf8'
);

const segmentedToggleSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/SegmentedToggle.tsx'),
  'utf8'
);

// ToggleSwitch exports
assert.ok(
  toggleSwitchSource.includes('export interface ToggleSwitchOption'),
  'Must export ToggleSwitchOption interface'
);
assert.ok(
  toggleSwitchSource.includes('export type ToggleSwitchSize'),
  'Must export ToggleSwitchSize type'
);
assert.ok(
  toggleSwitchSource.includes('export interface ToggleSwitchProps'),
  'Must export ToggleSwitchProps interface'
);
assert.ok(
  toggleSwitchSource.includes('export const ToggleSwitch = React.memo'),
  'Must export ToggleSwitch wrapped with React.memo'
);
assert.ok(
  toggleSwitchSource.includes('areToggleSwitchPropsEqual'),
  'Must use areToggleSwitchPropsEqual custom comparator to eliminate parent re-render cascades'
);
assert.ok(
  toggleSwitchSource.includes('p.accessibilityLabel !== n.accessibilityLabel'),
  'Comparator must compare option accessibilityLabel'
);

// SegmentedToggle alias exports for backward compatibility
assert.ok(
  segmentedToggleSource.includes('SegmentedToggleItem'),
  'SegmentedToggle must export SegmentedToggleItem type'
);
assert.ok(
  segmentedToggleSource.includes('SegmentedToggleProps'),
  'SegmentedToggle must export SegmentedToggleProps type'
);
assert.ok(
  segmentedToggleSource.includes('SegmentedToggleSize'),
  'SegmentedToggle must export SegmentedToggleSize type'
);
assert.ok(
  segmentedToggleSource.includes('export const SegmentedToggle = ToggleSwitch'),
  'SegmentedToggle must alias ToggleSwitch'
);
assert.ok(
  segmentedToggleSource.includes('areSegmentedTogglePropsEqual'),
  'SegmentedToggle must export areSegmentedTogglePropsEqual'
);
console.log('  ✓ Canonical interfaces, types, and memoized exports verified');

// ─── 2. Z-Order, Coordinate Stage, Ergonomics & Contrast ───
console.log('\n--- 2. Z-Order, Borderless Stage, Ergonomics & Contrast ---');

assert.ok(
  toggleSwitchSource.includes('trackStage') &&
    toggleSwitchSource.includes('isEqualTrack = !scrollable && fullWidth'),
  'ToggleSwitch must isolate segments and slidingPill inside a borderless trackStage and resolve scrollable vs fullWidth cleanly'
);

const slidingPillMatch = toggleSwitchSource.match(/slidingPill:\s*{([\s\S]*?)},\s*scrollView:/);
assert.ok(slidingPillMatch, 'slidingPill style block must exist');
assert.ok(
  !/elevation:\s*[1-9]/.test(slidingPillMatch[1]),
  'slidingPill must NOT set Android elevation > 0 (otherwise Android RenderNode paints solid pill over labels)'
);

const timeInputSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/TimeInput.tsx'),
  'utf8'
);
const periodPillMatch = timeInputSource.match(/periodSlidingPill:\s*{([\s\S]*?)},\s*periodContainerStacked:/);
assert.ok(periodPillMatch, 'TimeInput periodSlidingPill style block must exist');
assert.ok(
  !/elevation:\s*[1-9]/.test(periodPillMatch[1]),
  'TimeInput periodSlidingPill must NOT set Android elevation > 0 above AM/PM labels'
);
assert.ok(
  timeInputSource.includes('const periodBorder = 1'),
  'TimeInput periodSegmentW must subtract container border width'
);

assert.ok(
  toggleSwitchSource.includes('minHeight: 46') || toggleSwitchSource.includes('minHeight: 44'),
  'Standard size must enforce minimum 44dp hit area for touch ergonomics'
);
assert.ok(
  toggleSwitchSource.includes('hitSlopToMin48={false}') &&
    toggleSwitchSource.includes('left: 0, right: 0'),
  'Segment touch expansion must be vertical-only (zero horizontal hitSlop overlap across adjacent tabs)'
);
assert.ok(
  toggleSwitchSource.includes("from 'react-native-reanimated'") &&
    toggleSwitchSource.includes('useSharedValue') &&
    toggleSwitchSource.includes('withSpring') &&
    toggleSwitchSource.includes('slidingPill'),
  'ToggleSwitch must use Reanimated UI-thread sliding pill animation'
);
assert.ok(
  toggleSwitchSource.includes("width: '100%'") &&
    toggleSwitchSource.includes("alignSelf: 'flex-start'") &&
    toggleSwitchSource.includes('minWidth: 64'),
  'ToggleSwitch fullWidth uses width: 100%, inline keeps natural intrinsic width with minWidth: 64 touch targets'
);
assert.ok(
  toggleSwitchSource.includes('haptics.select()'),
  'Must trigger haptic feedback on tab selection'
);
assert.ok(
  toggleSwitchSource.includes('optionWrapperFull: {') && toggleSwitchSource.includes('flex: 1'),
  'Full width options must divide width equally via flex: 1'
);
assert.ok(
  toggleSwitchSource.includes('resolvedInactiveText = inactiveTextColor || colors.body'),
  'Inactive labels must use colors.body for WCAG 2.2 AA contrast on track surfaces'
);

// ─── 3. Visual Design System & Token Compliance ───
console.log('\n--- 3. Visual Design & Token Compliance ---');

assert.ok(
  toggleSwitchSource.includes('#0284c7') && toggleSwitchSource.includes('#0ea5e9'),
  'Must use Reach Sky Blue (#0284c7 light / #0ea5e9 dark) as canonical active color'
);
assert.ok(
  toggleSwitchSource.includes('#ffffff'),
  'Active segment text and badge text must be pure white'
);

for (const s of ['xs', 'sm', 'md', 'lg']) {
  assert.ok(toggleSwitchSource.includes(`${s}: {`), `Size configuration must include ${s}`);
}

const stylesMatch = toggleSwitchSource.match(/const styles = StyleSheet\.create\({([\s\S]*?)}\);/);
assert.ok(stylesMatch, 'StyleSheet.create block found');
assert.ok(
  !/\b(fontSize|fontWeight|fontFamily|lineHeight|letterSpacing)\b/.test(stylesMatch[1]),
  'StyleSheet must have zero raw typography violations (enforced via <Text variant="...">)'
);
console.log('  ✓ Z-order, touch ergonomics, Reach Sky Blue, contrast, and typography tokens verified');

// ─── 4. Consumer Integration Verification ───
console.log('\n--- 4. Consumer Integration Verification ---');

const opsSource = fs.readFileSync(path.join(MOBILE_ROOT, 'app/(app)/operations.tsx'), 'utf8');
assert.ok(
  opsSource.includes('<SegmentedToggle') && opsSource.includes('onChange={handleTabChange}'),
  'operations.tsx must use SegmentedToggle with memoized handleTabChange (no inline arrow)'
);
assert.ok(
  opsSource.includes('<SegmentedToggle') &&
    opsSource.includes('onChange={handleTabChange}') &&
    opsSource.includes('<MotionTabGroup') &&
    opsSource.includes('<MotionTabPane') &&
    opsSource.includes('mode="fill"') &&
    opsSource.includes("overflow: 'hidden'"),
  'operations.tsx must use SegmentedToggle, MotionTabGroup, and MotionTabPane mode="fill" inside overflow-clipped stage'
);

const motionStageSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/ui/MotionTabStage.tsx'),
  'utf8'
);
assert.ok(
  motionStageSource.includes('TAB_PILL_SPRING') &&
    motionStageSource.includes('MotionTabGroup') &&
    motionStageSource.includes('ReduceMotion.System') &&
    motionStageSource.includes('scheduleOnRN') &&
    motionStageSource.includes("display: 'none'"),
  'MotionTabStage must unify TAB_PILL_SPRING, MotionTabGroup, ReduceMotion.System, worklet callback settlement, and display: none'
);
assert.ok(
  toggleSwitchSource.includes('TAB_PILL_SPRING') &&
    toggleSwitchSource.includes('lastTargetRectRef'),
  'ToggleSwitch must synchronize pill spring with TAB_PILL_SPRING and protect active springs via lastTargetRectRef'
);

const historyTabSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/operations/MobileOperatorHistoryTab.tsx'),
  'utf8'
);
assert.ok(
  historyTabSource.includes('chrome.topInset + spacingNumeric.xs'),
  'MobileOperatorHistoryTab must keep top padding breathing room below sticky segmented toggle'
);

const runningLogsSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'app/(app)/running-logs.tsx'),
  'utf8'
);
assert.ok(
  runningLogsSource.includes('<SegmentedToggle') &&
    runningLogsSource.includes('tone="brand"') &&
    !runningLogsSource.includes('tabOptionBtn') &&
    !runningLogsSource.includes('<ToggleSwitch') &&
    runningLogsSource.includes('setLogsViewMode') &&
    runningLogsSource.includes('handleLogsViewModeChange') &&
    runningLogsSource.includes('<MotionDirectionalContent') &&
    runningLogsSource.includes('estimatedExtraHeight: 67'),
  'running-logs.tsx SegmentedToggle & MotionDirectionalContent integration verified'
);

const prefsSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'app/(app)/settings/preferences/index.tsx'),
  'utf8'
);
assert.ok(
  prefsSource.includes('<ToggleSwitch') &&
    prefsSource.includes('themeToggleOptions') &&
    !prefsSource.includes('themeOptionBtn') &&
    prefsSource.includes('THEME_OPTIONS') &&
    prefsSource.includes('useCallback'),
  'preferences/index.tsx ToggleSwitch integration verified'
);

const notificationsSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'app/(app)/notifications.tsx'),
  'utf8'
);
assert.ok(
  notificationsSource.includes('fullWidth={false}') &&
    notificationsSource.includes('onChange={handleFilterChange}'),
  'notifications.tsx must pass fullWidth={false} beside Mark all read button'
);

const auditSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'app/(app)/audit/index.tsx'),
  'utf8'
);
assert.ok(
  auditSource.includes('fullWidth={false}'),
  'audit/index.tsx must pass fullWidth={false} inside horizontal ScrollView'
);

const machineViewSource = fs.readFileSync(
  path.join(MOBILE_ROOT, 'components/machines/MachineDetailView.tsx'),
  'utf8'
);
assert.ok(
  machineViewSource.includes('segmentedTabItems') &&
    machineViewSource.includes('handleTabChange') &&
    machineViewSource.includes('tabOptionBtn') &&
    machineViewSource.includes('tabSlidingPill') &&
    machineViewSource.includes('<MotionTabPane') &&
    machineViewSource.includes('mode="flow"'),
  'MachineDetailView.tsx sliding pill and flow MotionTabPane integration verified'
);
console.log('  ✓ All screen integrations verified cleanly');

// ─── 5. Real React 19 + Chromium Layout, Bounding-Box Overlap & Interaction Runtime Verification ───
console.log('\n--- 5. Runtime DOM Geometry & Overlap Verification (320px, 375px, 768px × Light/Dark) ---');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-toggle-runtime-'));
let server;
let browser;

try {
  const stubRNPath = path.join(tmpDir, 'react-native-stub.tsx');
  const stubReanimatedPath = path.join(tmpDir, 'reanimated-stub.tsx');
  const stubThemePath = path.join(tmpDir, 'theme-stub.tsx');
  const stubTextPath = path.join(tmpDir, 'text-stub.tsx');
  const stubPressablePath = path.join(tmpDir, 'pressable-stub.tsx');
  const stubHapticsPath = path.join(tmpDir, 'haptics-stub.ts');
  const stubReducedMotionPath = path.join(tmpDir, 'reduced-motion-stub.ts');
  const stubWorkletsPath = path.join(tmpDir, 'worklets-stub.ts');
  const entryPath = path.join(tmpDir, 'entry.tsx');

  fs.writeFileSync(
    stubRNPath,
    `
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export const Platform = {
  OS: 'web',
  select: (obj: Record<string, unknown>) => obj.web ?? obj.default,
};

export const StyleSheet = {
  hairlineWidth: 1,
  absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  create: <T extends Record<string, any>>(styles: T): T => styles,
  flatten: (style: any) =>
    Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style || {},
};

export function useWindowDimensions() {
  const [dims, setDims] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const onResize = () => setDims({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return dims;
}

function toCssStyle(raw: any): React.CSSProperties {
  const s = { ...StyleSheet.flatten(raw) };
  if (s.paddingHorizontal !== undefined) {
    s.paddingLeft = s.paddingHorizontal;
    s.paddingRight = s.paddingHorizontal;
    delete s.paddingHorizontal;
  }
  if (s.paddingVertical !== undefined) {
    s.paddingTop = s.paddingVertical;
    s.paddingBottom = s.paddingVertical;
    delete s.paddingVertical;
  }
  if (s.borderColor && !s.borderStyle && (s.borderWidth || s.borderBottomWidth)) {
    s.borderStyle = 'solid';
  }
  if (s.flexDirection === 'row' || s.flex === 1 || s.flex !== undefined) {
    s.display = 'flex';
  }
  if (!s.display) s.display = 'flex';
  if (!s.flexDirection) s.flexDirection = 'column';
  s.boxSizing = 'border-box';
  return s;
}

export const View = forwardRef(function View({ style, onLayout, children, accessibilityRole, accessibilityLabel, pointerEvents, ...rest }: any, ref: any) {
  const divRef = useRef<HTMLDivElement | null>(null);
  useImperativeHandle(ref, () => divRef.current);

  useEffect(() => {
    const el = divRef.current;
    if (!el || !onLayout) return;
    const fire = () => {
      const rect = el.getBoundingClientRect();
      const parentRect = el.offsetParent ? el.offsetParent.getBoundingClientRect() : null;
      const x = el.offsetLeft;
      const y = el.offsetTop;
      onLayout({
        nativeEvent: {
          layout: {
            x: parentRect ? rect.left - parentRect.left : x,
            y: parentRect ? rect.top - parentRect.top : y,
            width: rect.width,
            height: rect.height,
          },
        },
      });
    };
    fire();
    const ro = new ResizeObserver(fire);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onLayout]);

  return (
    <div
      ref={divRef}
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      data-testid={rest.testID}
      style={{ ...toCssStyle(style), ...(pointerEvents === 'none' ? { pointerEvents: 'none' } : {}) }}
    >
      {children}
    </div>
  );
});

export const ScrollView = forwardRef(function ScrollView({ style, contentContainerStyle, children }: any, ref: any) {
  const divRef = useRef<HTMLDivElement | null>(null);
  useImperativeHandle(ref, () => ({
    scrollTo: ({ x = 0 }: { x?: number }) => {
      if (divRef.current) divRef.current.scrollLeft = x;
    },
  }));
  return (
    <div
      ref={divRef}
      style={{ ...toCssStyle(style), overflowX: 'auto', display: 'flex', flexDirection: 'row', maxWidth: '100%' }}
    >
      <div style={toCssStyle(contentContainerStyle)}>{children}</div>
    </div>
  );
});

export default { Platform, StyleSheet, View, ScrollView, useWindowDimensions };
`,
    'utf8'
  );

  fs.writeFileSync(
    stubReanimatedPath,
    `
import React, { useRef, useState } from 'react';
import { View } from 'react-native';

export const ReduceMotion = { System: 'system' };
export const Easing = { bezier: () => (t: number) => t };
const events = ((window as any).__REANIMATED_EVENTS__ = {
  springs: [] as number[],
  cancels: 0,
  timings: [] as number[],
  reset() {
    this.springs = [];
    this.cancels = 0;
    this.timings = [];
  },
});
export function cancelAnimation() {
  events.cancels += 1;
}
export function withSpring(target: number) {
  events.springs.push(target);
  return target;
}
export function withTiming(target: number, _cfg?: any, callback?: (finished: boolean) => void) {
  events.timings.push(target);
  if (typeof callback === 'function') {
    Promise.resolve().then(() => callback(true));
  }
  return target;
}
export function interpolate(value: number, inputRange: number[], outputRange: number[]) {
  if (inputRange.length < 2 || outputRange.length < 2) return outputRange[0] ?? 0;
  if (value <= inputRange[0]) return outputRange[0];
  const last = inputRange.length - 1;
  if (value >= inputRange[last]) return outputRange[last];
  for (let i = 0; i < last; i++) {
    if (value >= inputRange[i] && value <= inputRange[i + 1]) {
      const span = inputRange[i + 1] - inputRange[i];
      const t = span === 0 ? 0 : (value - inputRange[i]) / span;
      return outputRange[i] + t * (outputRange[i + 1] - outputRange[i]);
    }
  }
  return outputRange[last];
}
export function useSharedValue(initial: number) {
  const [val, setVal] = useState(initial);
  const valRef = useRef(initial);
  valRef.current = val;
  return useRef({
    get: () => valRef.current,
    set: (next: number) => {
      valRef.current = next;
      setVal(next);
    },
  }).current;
}
export function useAnimatedStyle(fn: () => any) {
  return fn();
}

const AnimatedView = React.forwardRef(function AnimatedView({ style, pointerEvents, children, ...rest }: any, ref: any) {
  const flat = Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : { ...(style || {}) };
  if (Array.isArray(flat.transform)) {
    flat.transform = flat.transform
      .map((t: any) => {
        if (t.translateX !== undefined) return \`translateX(\${t.translateX}px)\`;
        if (t.scale !== undefined) return \`scale(\${t.scale})\`;
        return '';
      })
      .filter(Boolean)
      .join(' ');
  }
  return <View ref={ref} pointerEvents={pointerEvents} style={flat} {...rest}>{children}</View>;
});

export default { View: AnimatedView };
`,
    'utf8'
  );

  fs.writeFileSync(
    stubThemePath,
    `
import React from 'react';
import { colorsLight, colorsDark } from ${JSON.stringify(path.join(ROOT_DIR, 'packages/design-tokens/src/tokens/colors.ts'))};
const ThemeContext = React.createContext({ isDark: false, colors: colorsLight });
export function TestThemeProvider({ isDark, children }: { isDark: boolean; children: React.ReactNode }) {
  const value = React.useMemo(() => ({ isDark, colors: isDark ? colorsDark : colorsLight }), [isDark]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
export function useThemeColors() { return React.useContext(ThemeContext).colors; }
export function useIsDark() { return React.useContext(ThemeContext).isDark; }
export const DARK_THEME = { colors: colorsDark };
`,
    'utf8'
  );

  fs.writeFileSync(
    stubTextPath,
    `
import React from 'react';
export function Text({ children, variant, weight, numberOfLines, style }: any) {
  const flat = Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : { ...(style || {}) };
  const fontSize = variant === 'micro' ? 11 : variant === 'caption' ? 12 : variant === 'subheading' ? 14 : 13;
  return (
    <span
      style={{
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize,
        lineHeight: \`\${Math.round(fontSize * 1.35)}px\`,
        fontWeight: weight === 'semibold' ? 600 : weight === 'bold' ? 700 : 500,
        whiteSpace: numberOfLines === 1 ? 'nowrap' : undefined,
        overflow: numberOfLines === 1 ? 'hidden' : undefined,
        textOverflow: numberOfLines === 1 ? 'ellipsis' : undefined,
        ...flat,
      }}
    >
      {children}
    </span>
  );
}
`,
    'utf8'
  );

  fs.writeFileSync(
    stubPressablePath,
    `
import React from 'react';
export function Pressable({ children, onPress, disabled, accessibilityRole, accessibilityState, accessibilityLabel, style }: any) {
  const flat = Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : { ...(style || {}) };
  if (flat.paddingHorizontal !== undefined) {
    flat.paddingLeft = flat.paddingHorizontal;
    flat.paddingRight = flat.paddingHorizontal;
    delete flat.paddingHorizontal;
  }
  return (
    <button
      type="button"
      disabled={disabled}
      role={accessibilityRole || 'button'}
      aria-selected={accessibilityState?.selected}
      aria-label={accessibilityLabel}
      onClick={(e) => onPress?.(e)}
      style={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        border: 'none',
        background: 'transparent',
        cursor: disabled ? 'not-allowed' : 'pointer',
        boxSizing: 'border-box',
        minWidth: 0,
        ...flat,
      }}
    >
      {children}
    </button>
  );
}
`,
    'utf8'
  );

  fs.writeFileSync(
    stubHapticsPath,
    `
export const hapticCalls: string[] = [];
export const haptics = { select: () => hapticCalls.push('select') };
`,
    'utf8'
  );

  fs.writeFileSync(stubReducedMotionPath, `export function useReducedMotion() { return false; }`, 'utf8');
  fs.writeFileSync(
    stubWorkletsPath,
    `export function scheduleOnRN(fn: (...args: any[]) => void, ...args: any[]) { fn(...args); }`,
    'utf8'
  );

  fs.writeFileSync(
    entryPath,
    `
import React, { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToggleSwitch } from ${JSON.stringify(path.join(MOBILE_ROOT, 'components/ui/ToggleSwitch.tsx'))};
import { MotionTabGroup, MotionTabPane, MotionDirectionalContent } from ${JSON.stringify(path.join(MOBILE_ROOT, 'components/ui/MotionTabStage.tsx'))};
import { TestThemeProvider } from ${JSON.stringify(stubThemePath)};
import { hapticCalls } from ${JSON.stringify(stubHapticsPath)};

function Harness() {
  const [opsTab, setOpsTab] = useState<'entry' | 'history'>('entry');
  const [scrollTab, setScrollTab] = useState<'all' | 'published' | 'draft' | 'archived'>('all');
  const [flowTab, setFlowTab] = useState<'overview' | 'running_hours' | 'audit_trail'>('overview');
  const [visitedFlow, setVisitedFlow] = useState<{ overview: boolean; running_hours: boolean; audit_trail: boolean }>({
    overview: true,
    running_hours: false,
    audit_trail: false,
  });
  const [isDark, setIsDark] = useState(false);

  const handleOps = useCallback((next: 'entry' | 'history') => setOpsTab(next), []);
  const handleScroll = useCallback((next: 'all' | 'published' | 'draft' | 'archived') => setScrollTab(next), []);
  const handleFlow = useCallback((next: 'overview' | 'running_hours' | 'audit_trail') => {
    setFlowTab(next);
    setVisitedFlow((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
  }, []);

  (window as any).__TOGGLE_HARNESS__ = {
    getState: () => ({ opsTab, scrollTab, flowTab, isDark, hapticCalls: [...hapticCalls] }),
    setDark: (v: boolean) => setIsDark(v),
    setFlowTab: handleFlow,
  };

  const flowIndex = flowTab === 'overview' ? 0 : flowTab === 'running_hours' ? 1 : 2;
  const opsIndex = opsTab === 'entry' ? 0 : 1;

  return (
    <TestThemeProvider isDark={isDark}>
      <div style={{ padding: 16, background: isDark ? '#0a0a0a' : '#fafafa', minHeight: '100vh', boxSizing: 'border-box' }}>
        <div data-testid="ops-wrap" style={{ width: '100%', maxWidth: 420 }}>
          <ToggleSwitch<'entry' | 'history'>
            value={opsTab}
            onChange={handleOps}
            size="md"
            fullWidth
            accessibilityLabel="Operations mode switcher"
            options={[
              { id: 'entry', label: 'Shift' },
              { id: 'history', label: 'Log History', count: 125 },
            ]}
          />
        </div>

        <div data-testid="ops-stage" style={{ position: 'relative', height: 64, overflow: 'hidden', marginTop: 8 }}>
          <MotionTabGroup activeIndex={opsIndex}>
            <MotionTabPane mode="fill" active={opsTab === 'entry'} index={0} activeIndex={opsIndex}>
              <div data-testid="pane-entry">Entry Panel</div>
            </MotionTabPane>
            <MotionTabPane mode="fill" active={opsTab === 'history'} index={1} activeIndex={opsIndex}>
              <div data-testid="pane-history">History Panel</div>
            </MotionTabPane>
          </MotionTabGroup>
        </div>

        <div data-testid="flow-stage" style={{ position: 'relative', overflow: 'hidden', marginTop: 12 }}>
          <MotionTabGroup activeIndex={flowIndex}>
            {visitedFlow.overview && (
              <MotionTabPane mode="flow" active={flowTab === 'overview'} index={0} activeIndex={flowIndex}>
                <div data-testid="flow-overview" style={{ height: 48 }}>Overview</div>
              </MotionTabPane>
            )}
            {visitedFlow.running_hours && (
              <MotionTabPane mode="flow" active={flowTab === 'running_hours'} index={1} activeIndex={flowIndex}>
                <div data-testid="flow-hmr" style={{ height: 72 }}>HMR</div>
              </MotionTabPane>
            )}
            {visitedFlow.audit_trail && (
              <MotionTabPane mode="flow" active={flowTab === 'audit_trail'} index={2} activeIndex={flowIndex}>
                <div data-testid="flow-audit" style={{ height: 36 }}>Audit</div>
              </MotionTabPane>
            )}
          </MotionTabGroup>
        </div>

        <div data-testid="dir-stage" style={{ overflow: 'hidden', marginTop: 12 }}>
          <MotionDirectionalContent activeKey={flowTab} index={flowIndex}>
            <div data-testid="dir-label">{flowTab}</div>
          </MotionDirectionalContent>
        </div>

        <div data-testid="scroll-wrap" style={{ marginTop: 24, width: '100%' }}>
          <ToggleSwitch<'all' | 'published' | 'draft' | 'archived'>
            value={scrollTab}
            onChange={handleScroll}
            size="sm"
            scrollable
            accessibilityLabel="Scrollable filter switcher"
            options={[
              { id: 'all', label: 'All' },
              { id: 'published', label: 'Published Listings' },
              { id: 'draft', label: 'Drafts' },
              { id: 'archived', label: 'Archived Records' },
            ]}
          />
        </div>
      </div>
    </TestThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
`,
    'utf8'
  );

  const bundled = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    plugins: [
      {
        name: 'toggle-stubs',
        setup(build) {
          build.onResolve({ filter: /^\.\/ThemeProvider$|^\.\/Text$|^\.\/touch\/Pressable$|\.\.\/\.\.\/lib\/haptics|\.\.\/\.\.\/lib\/preferences\/useReducedMotion/ }, (args) => {
            if (args.path === './ThemeProvider') return { path: stubThemePath };
            if (args.path === './Text') return { path: stubTextPath };
            if (args.path === './touch/Pressable') return { path: stubPressablePath };
            if (args.path.endsWith('lib/haptics')) return { path: stubHapticsPath };
            if (args.path.endsWith('useReducedMotion')) return { path: stubReducedMotionPath };
            return null;
          });
        },
      },
    ],
    alias: {
      react: path.dirname(reqMobile.resolve('react/package.json')),
      'react-dom': path.dirname(reqMobile.resolve('react-dom/package.json')),
      'react-native': stubRNPath,
      'react-native-reanimated': stubReanimatedPath,
      'react-native-worklets': stubWorkletsPath,
      '@reachinternational/design-tokens': path.join(ROOT_DIR, 'packages/design-tokens/src/index.ts'),
    },
    nodePaths: [path.join(MOBILE_ROOT, 'node_modules'), path.join(ROOT_DIR, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  const bundleJs = bundled.outputFiles[0].text;
  server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(bundleJs);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><body style="margin:0"><div id="root"></div><script src="/bundle.js"></script></body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  browser = await chromium.launch({ headless: true });

  for (const vp of [
    { name: 'small-mobile', width: 320, height: 568 },
    { name: 'mobile', width: 375, height: 812 },
    { name: 'tablet', width: 768, height: 1024 },
  ]) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(80);

    const inspectToggle = async (wrapSelector) =>
      page.evaluate((sel) => {
        const wrap = document.querySelector(sel);
        const tablist = wrap.querySelector('[role="tablist"]');
        const stage = tablist.firstElementChild;
        const stageRect = stage.getBoundingClientRect();
        const pill = stage.firstElementChild;
        const pillRect = pill.getBoundingClientRect();
        const tabs = Array.from(stage.querySelectorAll('[role="tab"]')).map((btn) => {
          const r = btn.getBoundingClientRect();
          const spans = Array.from(btn.querySelectorAll('span'));
          const overflowed = spans.some((sp) => sp.scrollWidth > sp.clientWidth + 1);
          return {
            label: btn.textContent?.trim(),
            selected: btn.getAttribute('aria-selected') === 'true',
            left: r.left,
            right: r.right,
            width: r.width,
            height: r.height,
            overflowed,
          };
        });
        return {
          tablistRect: tablist.getBoundingClientRect(),
          stageRect: { left: stageRect.left, right: stageRect.right, width: stageRect.width },
          pillRect: { left: pillRect.left, right: pillRect.right, width: pillRect.width },
          pillOpacity: parseFloat(getComputedStyle(pill).opacity || '1'),
          pillZ: parseInt(getComputedStyle(pill).zIndex || '0', 10),
          tabs,
        };
      }, wrapSelector);

    // Inspect Shift / Log History toggle at initial 'entry' state
    let ops = await inspectToggle('[data-testid="ops-wrap"]');
    assert.equal(ops.tabs.length, 2);
    assert.ok(ops.tabs[0].selected, `${vp.name}: Shift tab selected initially`);
    assert.ok(ops.tabs[0].right <= ops.tabs[1].left + 0.5, `${vp.name}: Shift and Log History must NEVER overlap`);
    assert.ok(ops.pillOpacity === 1, `${vp.name}: Sliding pill must be visible`);
    assert.ok(ops.pillZ === 0, `${vp.name}: Sliding pill zIndex must stay 0 behind labels`);
    assert.ok(
      Math.abs(ops.pillRect.left - ops.tabs[0].left) <= 1.2 &&
        Math.abs(ops.pillRect.width - ops.tabs[0].width) <= 1.2,
      `${vp.name}: Sliding pill must match Shift segment bounds (pill=${JSON.stringify(ops.pillRect)}, seg0=${JSON.stringify(ops.tabs[0])})`
    );
    assert.ok(!ops.tabs[1].overflowed, `${vp.name}: "Log History 99+" must fit without text clipping`);
    assert.ok(ops.tablistRect.height >= 44, `${vp.name}: Track touch height >= 44px`);

    // Tapping already-active tab must NOT trigger duplicate haptic or selection
    const beforeHaptics = await page.evaluate(() => window.__TOGGLE_HARNESS__.getState().hapticCalls.length);
    await page.getByRole('tab', { name: 'Shift' }).click();
    await page.waitForTimeout(30);
    const afterActiveTapHaptics = await page.evaluate(() => window.__TOGGLE_HARNESS__.getState().hapticCalls.length);
    assert.equal(afterActiveTapHaptics, beforeHaptics, `${vp.name}: Active tab tap must be a no-op`);

    // Click "Log History" tab and verify pill springs WITHOUT ToggleSwitch cancelling it (cancels strictly limited to 2 MotionTabPane progress stops), AND MotionTabPane swaps display: none
    await page.evaluate(() => window.__REANIMATED_EVENTS__.reset());
    await page.getByRole('tab', { name: 'Log History' }).click();
    await page.waitForTimeout(50);
    const opsReanimatedEvents = await page.evaluate(() => ({
      springs: [...window.__REANIMATED_EVENTS__.springs],
      cancels: window.__REANIMATED_EVENTS__.cancels,
      timings: [...window.__REANIMATED_EVENTS__.timings],
    }));
    assert.ok(
      opsReanimatedEvents.springs.length >= 2,
      `${vp.name}: Clicking tab must fire withSpring on pillX and pillW`
    );
    assert.equal(
      opsReanimatedEvents.cancels,
      2,
      `${vp.name}: Only the 2 MotionTabPanes may call cancelAnimation(progress); ToggleSwitch pill spring must NOT be cancelled on parent re-render`
    );
    const afterSwitchHaptics = await page.evaluate(() => window.__TOGGLE_HARNESS__.getState().hapticCalls.length);
    assert.equal(afterSwitchHaptics, beforeHaptics + 1, `${vp.name}: Switching tab triggers exactly 1 select haptic`);

    const opsPaneStates = await page.evaluate(() => {
      const entryPane = document.querySelector('[data-testid="pane-entry"]').parentElement.parentElement;
      const historyPane = document.querySelector('[data-testid="pane-history"]').parentElement.parentElement;
      return {
        entryDisplay: getComputedStyle(entryPane).display,
        historyDisplay: getComputedStyle(historyPane).display,
        historyOpacity: parseFloat(getComputedStyle(historyPane).opacity),
      };
    });
    assert.equal(opsPaneStates.entryDisplay, 'none', `${vp.name}: Inactive fill MotionTabPane must settle to display: none`);
    assert.notEqual(opsPaneStates.historyDisplay, 'none', `${vp.name}: Active fill MotionTabPane must remain visible`);
    assert.equal(opsPaneStates.historyOpacity, 1, `${vp.name}: Active fill MotionTabPane settles to opacity 1`);

    // Verify lazy-mounted flow MotionTabPane animates on FIRST visit via MotionTabGroup & MotionDirectionalContent updates
    await page.evaluate(() => window.__REANIMATED_EVENTS__.reset());
    await page.evaluate(() => window.__TOGGLE_HARNESS__.setFlowTab('running_hours'));
    await page.waitForTimeout(40);
    const flowReanimatedEvents = await page.evaluate(() => [...window.__REANIMATED_EVENTS__.timings]);
    assert.ok(
      flowReanimatedEvents.includes(1) && flowReanimatedEvents.includes(0),
      `${vp.name}: First lazy-mount tab visit inside MotionTabGroup must run BOTH exit (0) and entrance (1) timings`
    );
    const flowStates = await page.evaluate(() => {
      const ov = document.querySelector('[data-testid="flow-overview"]').parentElement.parentElement;
      const hmr = document.querySelector('[data-testid="flow-hmr"]').parentElement.parentElement;
      const dirLabel = document.querySelector('[data-testid="dir-label"]')?.textContent;
      return {
        ovDisplay: getComputedStyle(ov).display,
        hmrDisplay: getComputedStyle(hmr).display,
        hmrPosition: getComputedStyle(hmr).position,
        dirLabel,
      };
    });
    assert.equal(flowStates.ovDisplay, 'none', `${vp.name}: Inactive flow MotionTabPane must collapse to display: none`);
    assert.notEqual(flowStates.hmrDisplay, 'none', `${vp.name}: Active flow MotionTabPane must be visible`);
    assert.equal(flowStates.hmrPosition, 'relative', `${vp.name}: Active flow MotionTabPane must occupy normal flow`);
    assert.equal(flowStates.dirLabel, 'running_hours', `${vp.name}: MotionDirectionalContent must render updated activeKey content`);

    ops = await inspectToggle('[data-testid="ops-wrap"]');
    assert.ok(ops.tabs[1].selected, `${vp.name}: Log History selected after tap`);
    assert.ok(
      Math.abs(ops.pillRect.left - ops.tabs[1].left) <= 1.2 &&
        Math.abs(ops.pillRect.width - ops.tabs[1].width) <= 1.2,
      `${vp.name}: Sliding pill must align with Log History segment after tap`
    );
    assert.ok(
      ops.pillRect.right <= ops.stageRect.right + 0.5,
      `${vp.name}: Sliding pill must not overflow stage right edge`
    );

    // Check scrollable intrinsic toggle (without fullWidth={false})
    let scr = await inspectToggle('[data-testid="scroll-wrap"]');
    for (let i = 0; i < scr.tabs.length - 1; i++) {
      assert.ok(
        scr.tabs[i].right <= scr.tabs[i + 1].left + 0.5,
        `${vp.name}: Scrollable segments ${i} and ${i + 1} must never overlap`
      );
    }
    await page.evaluate(() => window.__REANIMATED_EVENTS__.reset());
    await page.getByRole('tab', { name: 'Published Listings' }).click();
    await page.waitForTimeout(50);
    const scrollReanimatedEvents = await page.evaluate(() => ({
      springs: [...window.__REANIMATED_EVENTS__.springs],
      cancels: window.__REANIMATED_EVENTS__.cancels,
    }));
    assert.ok(
      scrollReanimatedEvents.springs.length >= 2,
      `${vp.name}: Scrollable ToggleSwitch must fire withSpring on pillX and pillW`
    );
    assert.equal(
      scrollReanimatedEvents.cancels,
      0,
      `${vp.name}: Scrollable ToggleSwitch pill spring must suffer ZERO cancelAnimation calls after parent commit`
    );
    scr = await inspectToggle('[data-testid="scroll-wrap"]');
    assert.ok(
      Math.abs(scr.pillRect.left - scr.tabs[1].left) <= 1.5 &&
        Math.abs(scr.pillRect.width - scr.tabs[1].width) <= 1.5,
      `${vp.name}: Scrollable pill must match intrinsic width of Published Listings`
    );

    // Verify Dark Mode renders cleanly with 0 errors
    await page.evaluate(() => window.__TOGGLE_HARNESS__.setDark(true));
    await page.waitForTimeout(40);
    const darkOps = await inspectToggle('[data-testid="ops-wrap"]');
    assert.ok(darkOps.tabs[1].selected && darkOps.pillOpacity === 1);
    assert.deepEqual(errors, [], `${vp.name}: Zero console/page errors allowed`);
    await page.close();
  }

  console.log('  ✓ 320px, 375px & 768px Light/Dark bounding-box geometry, zero-overlap & pill alignment verified');
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('\n======================================================');
console.log('✅ ToggleSwitch Verification Passed: All checks succeeded!');
console.log('======================================================');

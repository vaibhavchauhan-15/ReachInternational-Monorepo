/**
 * ReachInternational Mobile — TodayShiftMonitorKPIStrip Parity, Touch, Haptics, Skeleton,
 * Shared Labels & React.Profiler Verification Suite
 *
 * Verifies:
 * 1. Shared single-source constants (`TODAY_SHIFT_KPI_METRICS`, `TODAY_SHIFT_KPI_LABELS`, `resolveNextMonitorStatus`)
 * 2. React.memo + explicit `displayName === 'TodayShiftMonitorKPIStrip'`
 * 3. Touch targets `minHeight >= 44` (`minHeight: 84, height: 84`), matching skeleton height (`84px`)
 * 4. Haptic trigger (`haptic="select"` via Pressable `variant="cardSelect"`) & zero raw typography props
 * 5. Runtime click toggle, `accessibilityState.selected`, `aria-pressed` (on web), and `<React.Profiler>`
 *    confirming ZERO re-renders on unrelated tab state changes
 * 6. Client-scoped summary parity between `MobileTodayShiftMonitorTab` and Web RPC summary
 *
 * Run: node apps/mobile/test/test-today-shift-monitor-kpi-strip.mjs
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
const mobileRoot = path.resolve(__dirname, '..');
const rootDir = path.resolve(mobileRoot, '../..');
const reqWeb = createRequire(path.join(rootDir, 'apps/web/package.json'));
const reqMobile = createRequire(path.join(mobileRoot, 'package.json'));

function findPnpmPkg(prefix, pkgSubpath) {
  const pnpmDir = path.join(rootDir, 'node_modules/.pnpm');
  const entry = fs.readdirSync(pnpmDir).find((name) => name.startsWith(prefix));
  if (!entry) throw new Error(`Missing pnpm package matching ${prefix}`);
  return path.join(pnpmDir, entry, 'node_modules', pkgSubpath);
}

const esbuild = reqWeb(findPnpmPkg('esbuild@', 'esbuild'));

// ── 1. Source Contract & Shared Constants Check ──────────────────────────────
const mobileStripPath = path.join(mobileRoot, 'components/operations/TodayShiftMonitorKPIStrip.tsx');
const webStripPath = path.join(rootDir, 'apps/web/components/operations/TodayShiftMonitorKPIStrip.tsx');
const mobileTabPath = path.join(mobileRoot, 'components/operations/MobileTodayShiftMonitorTab.tsx');

const mobileStripSrc = fs.readFileSync(mobileStripPath, 'utf8');
const webStripSrc = fs.readFileSync(webStripPath, 'utf8');
const mobileTabSrc = fs.readFileSync(mobileTabPath, 'utf8');

assert.ok(
  mobileStripSrc.includes("from '@reachinternational/utils'") &&
    webStripSrc.includes('from "@reachinternational/utils"'),
  'Both Web and Mobile KPI strips import label constants from @reachinternational/utils'
);
assert.ok(
  mobileStripSrc.includes("React.memo(TodayShiftMonitorKPIStripBase)") &&
    mobileStripSrc.includes("TodayShiftMonitorKPIStrip.displayName = 'TodayShiftMonitorKPIStrip'"),
  'Mobile KPI strip exports React.memo with displayName'
);
assert.ok(
  mobileStripSrc.includes('haptic="select"') &&
    mobileStripSrc.includes('variant="cardSelect"') &&
    mobileStripSrc.includes("accessibilityRole=\"button\""),
  'Mobile KPI cards use Pressable cardSelect with select haptic and button role'
);
assert.ok(
  !/\b(fontSize|fontFamily|fontWeight|lineHeight|letterSpacing)\b/.test(mobileStripSrc),
  'Mobile KPI strip contains ZERO raw typography properties'
);
assert.ok(
  mobileTabSrc.includes('filterRoster(rows, { clientId: clientFilter })') &&
    mobileTabSrc.includes('toTodayShiftSummary(summarizeRoster(scopedRows))'),
  'MobileTodayShiftMonitorTab computes client-scoped day summary matching Web RPC semantics'
);
assert.ok(
  mobileTabSrc.includes('activeStatus={statusFilter}') &&
    mobileTabSrc.includes('onSelectStatus={handleKpiStatusSelect}'),
  'MobileTodayShiftMonitorTab wires activeStatus and memoized onSelectStatus into TodayShiftMonitorKPIStrip'
);
assert.ok(
  mobileTabSrc.includes('filterRoster(rows, {') &&
    mobileTabSrc.includes('getEffectiveOperationsStatus') &&
    mobileTabSrc.includes('TODAY_SHIFT_KPI_LABELS'),
  'MobileTodayShiftMonitorTab delegates roster status/client/shift/search filtering & labels to shared @reachinternational/utils'
);

const mobileCardSrc = fs.readFileSync(
  path.join(mobileRoot, 'components/operations/MobileTodayShiftCard.tsx'),
  'utf8'
);
assert.ok(
  mobileCardSrc.includes('isRosterRowBreakdown(row)') &&
    mobileCardSrc.includes('isRosterRowMaintenance(row)') &&
    mobileCardSrc.includes('isEntered && (isBreakdown || isMaintenance)'),
  'MobileTodayShiftCard uses shared health helpers and renders machine health badge overlay on entered shifts'
);

const useOpsSrc = fs.readFileSync(
  path.join(mobileRoot, 'lib/hooks/useOperationsData.ts'),
  'utf8'
);
assert.ok(
  useOpsSrc.includes('toTodayShiftSummary(summarizeRoster(all))') &&
    useOpsSrc.includes('getEffectiveOperationsStatus(patchedRow)'),
  'useOperationsData computes fallback summaries and optimistic transitions via effective status helpers'
);
console.log('✔ [MOBILE STATIC] Shared exports, memo, displayName, haptics, zero raw typography, and tab wiring verified.');

// ── 2. Runtime Bundle + Chromium React-Native-Web Harness (<Profiler> & Interaction) ──
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-kpi-strip-test-'));
const stubReactNativePath = path.join(tmpDir, 'react-native-stub.ts');

fs.writeFileSync(
  stubReactNativePath,
  `
import React from "react";
export const Platform = { OS: "web", select: (obj: Record<string, unknown>) => obj.web ?? obj.default };
export const StyleSheet = {
  create: <T extends Record<string, any>>(styles: T): T => styles,
  flatten: (style: any) =>
    Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style || {},
};
export const View = React.forwardRef((props: any, ref: any) =>
  React.createElement("div", { ref, "data-testid": props.testID, style: StyleSheet.flatten(props.style) }, props.children)
);
export default { Platform, StyleSheet, View };
`,
  'utf8'
);

const stubThemePath = path.join(tmpDir, 'theme-stub.tsx');
fs.writeFileSync(
  stubThemePath,
  `
import React from "react";
import { colorsLight, colorsDark } from ${JSON.stringify(path.join(rootDir, 'packages/design-tokens/src/tokens/colors.ts'))};
const ThemeContext = React.createContext({ isDark: false, theme: { colors: colorsLight } });
export function TestThemeProvider({ isDark, children }: { isDark: boolean; children: React.ReactNode }) {
  const value = React.useMemo(() => ({ isDark, theme: { colors: isDark ? colorsDark : colorsLight } }), [isDark]);
  return React.createElement(ThemeContext.Provider, { value }, children);
}
export function useTheme() { return React.useContext(ThemeContext); }
`,
  'utf8'
);

const stubTextPath = path.join(tmpDir, 'text-stub.tsx');
fs.writeFileSync(
  stubTextPath,
  `
import React from "react";
export function Text({ children, ...rest }: any) {
  return React.createElement("span", { style: Array.isArray(rest.style) ? Object.assign({}, ...rest.style.filter(Boolean)) : rest.style }, children);
}
`,
  'utf8'
);

const stubSkeletonPath = path.join(tmpDir, 'skeleton-stub.tsx');
fs.writeFileSync(
  stubSkeletonPath,
  `
import React from "react";
export function Skeleton({ width, height, testID }: any) {
  return React.createElement("div", { "data-testid": testID, style: { width, height } });
}
`,
  'utf8'
);

const stubPressablePath = path.join(tmpDir, 'pressable-stub.tsx');
fs.writeFileSync(
  stubPressablePath,
  `
import React from "react";
export const hapticLog: string[] = [];
export function Pressable({
  children,
  onPress,
  haptic,
  testID,
  accessibilityRole,
  accessibilityState,
  accessibilityLabel,
  style,
  ...rest
}: any) {
  const flatStyle = Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style;
  return React.createElement(
    "button",
    {
      type: "button",
      "data-testid": testID,
      role: accessibilityRole || "button",
      "aria-pressed": rest["aria-pressed"] ?? Boolean(accessibilityState?.selected),
      "aria-label": accessibilityLabel,
      style: flatStyle,
      onClick: () => {
        if (haptic) hapticLog.push(haptic);
        onPress?.();
      },
    },
    children
  );
}
`,
  'utf8'
);

const stubGridPath = path.join(tmpDir, 'grid-stub.tsx');
fs.writeFileSync(
  stubGridPath,
  `
import React from "react";
export function KPIGrid({ children }: any) {
  return React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 } }, children);
}
`,
  'utf8'
);

const stubIconsPath = path.join(tmpDir, 'icons-stub.tsx');
fs.writeFileSync(
  stubIconsPath,
  `
import React from "react";
const mk = (name: string) => ({ size, color }: any) => React.createElement("svg", { width: size, height: size, "data-icon": name, color });
export const Layers = mk("layers");
export const UserCheck = mk("user-check");
export const Clock = mk("clock");
export const AlertCircle = mk("alert-circle");
export const AlertTriangle = mk("alert-triangle");
export const Wrench = mk("wrench");
`,
  'utf8'
);

const entryPath = path.join(tmpDir, 'mobile-entry.tsx');
fs.writeFileSync(
  entryPath,
  `
import React, { Profiler, useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { TodayShiftMonitorKPIStrip } from ${JSON.stringify(mobileStripPath)};
import { TODAY_SHIFT_KPI_METRICS, type TodayShiftKPIStatus } from "@reachinternational/utils";
import { TestThemeProvider } from ${JSON.stringify(stubThemePath)};
import { hapticLog } from ${JSON.stringify(stubPressablePath)};

const SAMPLE = { total: 207, entered: 124, pending: 58, unassigned: 25, breakdown: 4, maintenance: 7 };

function MobileHarness() {
  const [statusFilter, setStatusFilter] = useState<TodayShiftKPIStatus>("all");
  const [isLoading, setIsLoading] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const commits = React.useRef<Array<{ phase: string }>>([]);
  const tabCommits = React.useRef(0);
  tabCommits.current += 1;

  const handleSelect = useCallback((next: TodayShiftKPIStatus) => {
    setStatusFilter(next);
  }, []);

  const onRender: React.ProfilerOnRenderCallback = useCallback((_id, phase) => {
    commits.current.push({ phase });
  }, []);

  (window as any).__MOBILE_HARNESS__ = {
    getState: () => ({
      statusFilter,
      menuOpen,
      searchQuery,
      tabCommits: tabCommits.current,
      kpiCommits: [...commits.current],
      hapticLog: [...hapticLog],
      displayName: TodayShiftMonitorKPIStrip.displayName,
      sharedLabels: TODAY_SHIFT_KPI_METRICS.map((m) => m.label),
    }),
    resetProfiler: () => {
      commits.current = [];
    },
  };

  return (
    <TestThemeProvider isDark={isDark}>
      <div>
        <button data-testid="mob-loading" onClick={() => setIsLoading((v) => !v)}>Load</button>
        <button data-testid="mob-dark" onClick={() => setIsDark((v) => !v)}>Theme</button>
        <button data-testid="mob-menu" onClick={() => setMenuOpen((v) => !v)}>Menu</button>
        <input data-testid="mob-search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
        <Profiler id="MobileTodayShiftMonitorKPIStrip" onRender={onRender}>
          <TodayShiftMonitorKPIStrip
            summary={SAMPLE}
            activeStatus={statusFilter}
            onSelectStatus={handleSelect}
            isLoading={isLoading}
          />
        </Profiler>
      </div>
    </TestThemeProvider>
  );
}

createRoot(document.getElementById("root")!).render(<MobileHarness />);
`,
  'utf8'
);

const mobileStubMap = {
  '../ui/ThemeProvider': stubThemePath,
  '../ui/Text': stubTextPath,
  '../ui/Skeleton': stubSkeletonPath,
  '../ui/touch/Pressable': stubPressablePath,
  '../dashboard/shared/KPIGrid': stubGridPath,
  '../ui/icon': stubIconsPath,
};

const bundled = await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  plugins: [
    {
      name: 'mobile-ui-stubs',
      setup(build) {
        build.onResolve({ filter: /^\.\.\// }, (args) => {
          const target = mobileStubMap[args.path];
          return target ? { path: target } : null;
        });
      },
    },
  ],
  alias: {
    'react': path.dirname(reqMobile.resolve('react/package.json')),
    'react-dom': path.dirname(reqMobile.resolve('react-dom/package.json')),
    'react-native': stubReactNativePath,
    '@reachinternational/utils': path.join(rootDir, 'packages/utils/src/index.ts'),
    '@reachinternational/design-tokens': path.join(rootDir, 'packages/design-tokens/src/index.ts'),
  },
  nodePaths: [path.join(mobileRoot, 'node_modules'), path.join(rootDir, 'node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
});

const { chromium } = reqWeb('@playwright/test');
const mobileBundleJs = bundled.outputFiles[0].text;
const mobServer = http.createServer((req, res) => {
  if (req.url === '/mob.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(mobileBundleJs);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!DOCTYPE html><html><body><div id="root"></div><script src="/mob.js"></script></body></html>');
});
await new Promise((resolve) => mobServer.listen(0, '127.0.0.1', resolve));
const { port: mobPort } = mobServer.address();
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const mobErrors = [];
  page.on('pageerror', (err) => {
    mobErrors.push(err.message);
    console.error('[MOBILE PAGEERROR]', err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      mobErrors.push(msg.text());
      console.error('[MOBILE CONSOLE.ERROR]', msg.text());
    }
  });
  await page.goto(`http://127.0.0.1:${mobPort}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="shift-kpi-strip"]', { timeout: 5000 });

  const init = await page.evaluate(() => {
    const h = window.__MOBILE_HARNESS__.getState();
    const cards = Array.from(document.querySelectorAll('[data-testid^="shift-kpi-card-"]'));
    return {
      ...h,
      count: cards.length,
      texts: cards.map((c) => c.textContent?.trim()),
      heights: cards.map((c) => parseFloat(getComputedStyle(c).height)),
      minHeights: cards.map((c) => parseFloat(getComputedStyle(c).minHeight)),
    };
  });

  assert.equal(init.displayName, 'TodayShiftMonitorKPIStrip');
  assert.equal(init.count, 6);
  for (let i = 0; i < 6; i++) {
    assert.ok(init.minHeights[i] >= 44, `Touch target minHeight (${init.minHeights[i]}) must be >= 44`);
    assert.equal(init.heights[i], 84, `Loaded card height must equal 84px`);
  }

  // Click applies filter + fires select haptic, second click clears
  await page.click('[data-testid="shift-kpi-card-entered"]');
  let afterPress = await page.evaluate(() => ({
    ...window.__MOBILE_HARNESS__.getState(),
    enteredPressed: document.querySelector('[data-testid="shift-kpi-card-entered"]')?.getAttribute('aria-pressed'),
  }));
  assert.equal(afterPress.statusFilter, 'entered');
  assert.equal(afterPress.enteredPressed, 'true');
  assert.deepEqual(afterPress.hapticLog, ['select']);

  await page.click('[data-testid="shift-kpi-card-entered"]');
  afterPress = await page.evaluate(() => ({
    ...window.__MOBILE_HARNESS__.getState(),
    enteredPressed: document.querySelector('[data-testid="shift-kpi-card-entered"]')?.getAttribute('aria-pressed'),
  }));
  assert.equal(afterPress.statusFilter, 'all');
  assert.equal(afterPress.enteredPressed, 'false');
  assert.deepEqual(afterPress.hapticLog, ['select', 'select']);

  // Dark mode check: #171717 card bg and #262626 border
  await page.click('[data-testid="mob-dark"]');
  const darkStyle = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="shift-kpi-card-pending"]');
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, border: cs.borderTopColor };
  });
  assert.equal(darkStyle.bg, 'rgb(23, 23, 23)');
  assert.equal(darkStyle.border, 'rgb(38, 38, 38)');

  // Skeleton height === 84px
  await page.click('[data-testid="mob-loading"]');
  await page.waitForSelector('[data-testid="shift-kpi-skeleton"]');
  const skelHeight = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.querySelector('[data-testid="shift-kpi-skeleton-card-entered"]')).height)
  );
  assert.equal(skelHeight, 84, 'Mobile skeleton height must equal loaded card height (84px)');
  await page.click('[data-testid="mob-loading"]');

  // Profiler: unrelated tab state changes must not re-render Mobile KPI strip
  await page.evaluate(() => window.__MOBILE_HARNESS__.resetProfiler());
  const beforeTabs = await page.evaluate(() => window.__MOBILE_HARNESS__.getState().tabCommits);
  await page.click('[data-testid="mob-menu"]');
  await page.fill('[data-testid="mob-search"]', 'CAT 320');
  await page.click('[data-testid="mob-menu"]');
  const afterProf = await page.evaluate(() => window.__MOBILE_HARNESS__.getState());
  assert.equal(afterProf.tabCommits, beforeTabs + 3);
  assert.equal(afterProf.kpiCommits.length, 0, 'Mobile KPI strip must not re-render on unrelated state');

  console.log('✔ [MOBILE RUNTIME] Click toggle, haptic="select", minHeight=84 (>=44px), dark #171717/#262626, skeleton=84px, Profiler 0 re-renders passed!');
} finally {
  await browser.close();
  mobServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

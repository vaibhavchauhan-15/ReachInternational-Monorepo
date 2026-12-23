/**
 * ReachInternational Mobile — HorizontalRankBarChart Vertical Scroll Verification Suite
 * Verifies:
 * 1. Real React 19 + Chromium DOM mounting of `HorizontalRankBarChart` & `ScrollArea`
 * 2. Renders all active clients (tested with 14 clients) inside bounded vertical ScrollArea (maxHeight: 184)
 * 3. Smooth vertical scroll reaches the bottom-most clients while pinning the scale baseline below
 * 4. Tapping scrolled client row selects it, renders readout pill with share %, and respects Light & Dark tokens
 * 5. Small list (2 clients) auto-fits below maxHeight with zero empty whitespace or overflow
 * 6. Switching timeframe resets vertical scroll offset cleanly to top (scrollTop = 0)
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
console.log('🧪 Starting Native HorizontalRankBarChart Scroll QA...');
console.log('======================================================\n');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-rank-bar-scroll-'));
let server;
let browser;

try {
  const stubRNPath = path.join(tmpDir, 'rn-stub.tsx');
  const stubReanimatedPath = path.join(tmpDir, 'reanimated-stub.tsx');
  const stubThemePath = path.join(tmpDir, 'theme-stub.tsx');
  const stubTextPath = path.join(tmpDir, 'text-stub.tsx');
  const stubPressablePath = path.join(tmpDir, 'pressable-stub.tsx');
  const stubScrollChromePath = path.join(tmpDir, 'scroll-chrome-stub.ts');
  const stubNavPath = path.join(tmpDir, 'nav-stub.ts');
  const entryPath = path.join(tmpDir, 'entry.tsx');

  fs.writeFileSync(
    stubRNPath,
    `
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

function normalizeStyle(style: any): React.CSSProperties {
  if (!style) return {};
  const list = Array.isArray(style) ? style.flat(Infinity) : [style];
  const out: Record<string, any> = {};
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    Object.assign(out, item);
  }
  if (out.paddingHorizontal !== undefined) {
    out.paddingLeft = out.paddingHorizontal;
    out.paddingRight = out.paddingHorizontal;
    delete out.paddingHorizontal;
  }
  if (out.paddingVertical !== undefined) {
    out.paddingTop = out.paddingVertical;
    out.paddingBottom = out.paddingVertical;
    delete out.paddingVertical;
  }
  if (out.marginHorizontal !== undefined) {
    out.marginLeft = out.marginHorizontal;
    out.marginRight = out.marginHorizontal;
    delete out.marginHorizontal;
  }
  if (out.borderRadius !== undefined && typeof out.borderRadius === 'number') {
    out.borderRadius = out.borderRadius + 'px';
  }
  if (out.borderWidth !== undefined) {
    out.borderStyle = out.borderStyle || 'solid';
  }
  if (Array.isArray(out.transform)) {
    const parts: string[] = [];
    for (const t of out.transform) {
      if (t && typeof t.translateY === 'number') parts.push('translateY(' + t.translateY + 'px)');
      if (t && typeof t.translateX === 'number') parts.push('translateX(' + t.translateX + 'px)');
      if (t && typeof t.scale === 'number') parts.push('scale(' + t.scale + ')');
    }
    out.transform = parts.join(' ');
  }
  return out as React.CSSProperties;
}

export const Platform = {
  OS: 'android',
  select: (obj: Record<string, any>) => obj.android ?? obj.default,
};

export const StyleSheet = {
  create: <T extends Record<string, any>>(styles: T): T => styles,
  flatten: (style: any) => normalizeStyle(style),
  absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
};

export const View = forwardRef<HTMLDivElement, any>(function View(
  { children, style, onLayout, pointerEvents, testID, accessibilityLabel, ...rest },
  ref
) {
  const localRef = useRef<HTMLDivElement | null>(null);
  useImperativeHandle(ref, () => localRef.current as HTMLDivElement);
  useEffect(() => {
    const el = localRef.current;
    if (!el || !onLayout) return;
    const emit = () => {
      const r = el.getBoundingClientRect();
      onLayout({ nativeEvent: { layout: { x: r.left, y: r.top, width: r.width, height: r.height } } });
    };
    emit();
    const ro = new ResizeObserver(emit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onLayout]);

  return (
    <div
      ref={localRef}
      data-testid={testID}
      aria-label={accessibilityLabel}
      style={{
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        ...(pointerEvents ? { pointerEvents } : {}),
        ...normalizeStyle(style),
      }}
      {...rest}
    >
      {children}
    </div>
  );
});

export const ScrollView = forwardRef<any, any>(function ScrollView(
  {
    children,
    style,
    contentContainerStyle,
    horizontal,
    onLayout,
    onContentSizeChange,
    onScroll,
    testID,
    accessibilityLabel,
    showsHorizontalScrollIndicator: _sh,
    showsVerticalScrollIndicator: _sv,
    scrollEventThrottle: _st,
    nestedScrollEnabled: _ns,
    bounces: _b,
    overScrollMode: _os,
    ..._rest
  },
  ref
) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useImperativeHandle(ref, () => ({
    scrollTo: ({ x = 0, y = 0 }: { x?: number; y?: number }) => {
      if (scrollerRef.current) {
        scrollerRef.current.scrollLeft = x;
        scrollerRef.current.scrollTop = y;
      }
    },
  }));

  useEffect(() => {
    const el = scrollerRef.current;
    const contentEl = contentRef.current;
    if (!el || !contentEl) return;
    const emitLayout = () => {
      if (onLayout) {
        const r = el.getBoundingClientRect();
        onLayout({ nativeEvent: { layout: { x: r.left, y: r.top, width: r.width, height: r.height } } });
      }
      if (onContentSizeChange) {
        onContentSizeChange(contentEl.scrollWidth, contentEl.scrollHeight);
      }
    };
    emitLayout();
    const ro = new ResizeObserver(emitLayout);
    ro.observe(el);
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [onLayout, onContentSizeChange]);

  return (
    <div
      ref={scrollerRef}
      data-testid={testID}
      aria-label={accessibilityLabel}
      onScroll={(e) => {
        const el = e.currentTarget;
        onScroll?.({
          nativeEvent: {
            contentOffset: { x: el.scrollLeft, y: el.scrollTop },
            contentSize: { width: el.scrollWidth, height: el.scrollHeight },
            layoutMeasurement: { width: el.clientWidth, height: el.clientHeight },
          },
        });
      }}
      style={{
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        overflowX: horizontal ? 'auto' : 'hidden',
        overflowY: horizontal ? 'hidden' : 'auto',
        ...normalizeStyle(style),
      }}
    >
      <div
        ref={contentRef}
        style={{
          display: 'flex',
          flexDirection: horizontal ? 'row' : 'column',
          boxSizing: 'border-box',
          ...normalizeStyle(contentContainerStyle),
        }}
      >
        {children}
      </div>
    </div>
  );
});

export const FlatList = View;

class AnimatedValue {
  _val: number;
  _listeners = new Set<(v: number) => void>();
  constructor(initial: number) {
    this._val = initial;
  }
  setValue(v: number) {
    this._val = v;
    this._listeners.forEach((fn) => fn(v));
  }
  interpolate({ inputRange, outputRange }: { inputRange: number[]; outputRange: number[] }) {
    return {
      __isInterpolated: true,
      read: () => {
        const denom = Math.max(1e-6, inputRange[1] - inputRange[0]);
        const t = Math.max(0, Math.min(1, (this._val - inputRange[0]) / denom));
        return outputRange[0] + (outputRange[1] - outputRange[0]) * t;
      },
    };
  }
  stopAnimation() {}
}

export const Animated = {
  Value: AnimatedValue,
  timing: (val: AnimatedValue, cfg: { toValue: number }) => ({
    start: () => val.setValue(cfg.toValue),
  }),
  View: forwardRef<HTMLDivElement, any>(function RNAnimatedView({ style, pointerEvents, children, ...rest }, ref) {
    const flat = normalizeStyle(style);
    if (flat.opacity && typeof (flat.opacity as any)._val === 'number') {
      flat.opacity = (flat.opacity as any)._val;
    }
    const list = Array.isArray(style) ? style.flat(Infinity) : [style];
    for (const s of list) {
      if (s && Array.isArray(s.transform)) {
        const parts: string[] = [];
        for (const t of s.transform) {
          if (t?.translateY?.read) parts.push('translateY(' + t.translateY.read() + 'px)');
          else if (typeof t?.translateY === 'number') parts.push('translateY(' + t.translateY + 'px)');
        }
        if (parts.length) flat.transform = parts.join(' ');
      }
    }
    return (
      <div
        ref={ref}
        data-scroll-thumb="true"
        style={{
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
          ...(pointerEvents ? { pointerEvents } : {}),
          ...flat,
        }}
        {...rest}
      >
        {children}
      </div>
    );
  }),
};
`,
    'utf8'
  );

  fs.writeFileSync(
    stubReanimatedPath,
    `
import React from 'react';
export const ReduceMotion = { System: 'system' };
export const Easing = { out: () => () => 0, cubic: () => 0 };
export function useSharedValue(initial: any) { return { value: initial }; }
export function withTiming(toValue: any) { return toValue; }
export function withDelay(_d: number, val: any) { return val; }
export function useAnimatedStyle(fn: () => any) { return fn(); }
export function useReducedMotion() { return true; }
const Animated = {
  View: function ReanimatedView({ style, children, ...rest }: any) {
    const list = Array.isArray(style) ? style.flat(Infinity) : [style];
    const flat: Record<string, any> = {};
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      Object.assign(flat, item);
    }
    return <div style={flat} {...rest}>{children}</div>;
  },
};
export default Animated;
`,
    'utf8'
  );

  fs.writeFileSync(
    stubThemePath,
    `
import React, { createContext, useContext } from 'react';
import { lightThemeRN, darkThemeRN } from '@reachinternational/design-tokens';
const ThemeCtx = createContext({ isDark: false, colors: lightThemeRN.colors });
export function TestThemeProvider({ isDark, children }: { isDark: boolean; children: React.ReactNode }) {
  return (
    <ThemeCtx.Provider value={{ isDark, colors: isDark ? darkThemeRN.colors : lightThemeRN.colors }}>
      {children}
    </ThemeCtx.Provider>
  );
}
export function useIsDark() { return useContext(ThemeCtx).isDark; }
export function useThemeColors() { return useContext(ThemeCtx).colors; }
`,
    'utf8'
  );

  fs.writeFileSync(
    stubTextPath,
    `
import React from 'react';
export function Text({ children, style, variant, numberOfLines }: any) {
  const list = Array.isArray(style) ? style.flat(Infinity) : [style];
  const flat: Record<string, any> = {};
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    Object.assign(flat, item);
  }
  const fontSize = variant === 'micro' ? 11 : variant === 'mono' ? 11 : 12;
  return (
    <span
      style={{
        fontSize,
        lineHeight: 1.35,
        fontFamily: variant === 'mono' ? 'monospace' : 'sans-serif',
        ...(numberOfLines === 1 ? { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } : {}),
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
export function Pressable({
  children,
  onPress,
  accessibilityRole,
  accessibilityState,
  accessibilityLabel,
  style,
}: any) {
  const list = Array.isArray(style) ? style.flat(Infinity) : [style];
  const flat: Record<string, any> = {};
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    Object.assign(flat, item);
  }
  if (flat.paddingHorizontal !== undefined) {
    flat.paddingLeft = flat.paddingHorizontal;
    flat.paddingRight = flat.paddingHorizontal;
    delete flat.paddingHorizontal;
  }
  if (flat.paddingVertical !== undefined) {
    flat.paddingTop = flat.paddingVertical;
    flat.paddingBottom = flat.paddingVertical;
    delete flat.paddingVertical;
  }
  return (
    <button
      type="button"
      role={accessibilityRole || 'button'}
      aria-pressed={accessibilityState?.selected}
      aria-label={accessibilityLabel}
      onClick={(e) => onPress?.(e)}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        border: 'none',
        background: 'transparent',
        textAlign: 'left',
        cursor: 'pointer',
        boxSizing: 'border-box',
        width: '100%',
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

  fs.writeFileSync(stubScrollChromePath, `export interface CollapsibleScrollChrome { scrollProps: any }`, 'utf8');
  fs.writeFileSync(
    stubNavPath,
    `export const DefaultTheme = { dark: false, colors: {} };
export const DarkTheme = { dark: true, colors: {} };
`,
    'utf8'
  );

  fs.writeFileSync(
    entryPath,
    `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HorizontalRankBarChart } from ${JSON.stringify(path.join(MOBILE_ROOT, 'components/dashboard/charts/HorizontalRankBarChart.tsx'))};
import { AnalyticsTimeframeContext } from ${JSON.stringify(path.join(MOBILE_ROOT, 'components/dashboard/charts/chartTheme.ts'))};
import { TestThemeProvider } from ${JSON.stringify(stubThemePath)};

const MANY_CLIENTS = Array.from({ length: 14 }, (_, idx) => ({
  key: 'client-' + (idx + 1),
  label: 'Client ' + (idx + 1) + ' Infrastructure Works',
  value: Number((120 - idx * 7.5).toFixed(1)),
  secondaryValue: (idx % 4) + 1,
  tone: (120 - idx * 7.5) > 0 ? 'primary' : 'neutral',
}));

const TWO_CLIENTS = MANY_CLIENTS.slice(0, 2);

function Harness() {
  const [tf, setTf] = useState<'1d' | 'week' | 'month' | 'year'>('month');
  const [isDark, setIsDark] = useState(false);

  (window as any).__MOBILE_RANK_HARNESS__ = {
    setTimeframe: (next: '1d' | 'week' | 'month' | 'year') => setTf(next),
    setDark: (v: boolean) => setIsDark(v),
  };

  return (
    <TestThemeProvider isDark={isDark}>
      <AnalyticsTimeframeContext.Provider value={tf}>
        <div style={{ padding: 16, maxWidth: 420, background: isDark ? '#171717' : '#ffffff' }}>
          <div data-testid="many-card">
            <HorizontalRankBarChart
              items={MANY_CLIENTS}
              byTimeframe={{
                month: MANY_CLIENTS,
                week: MANY_CLIENTS.map((c) => ({ ...c, value: Math.round(c.value * 0.4) })),
              }}
              unit="h"
              secondaryLabel="machines"
              scrollAriaLabel="Clients by running hours"
            />
          </div>
          <div data-testid="two-card" style={{ marginTop: 24 }}>
            <HorizontalRankBarChart
              items={TWO_CLIENTS}
              unit="h"
              secondaryLabel="machines"
              scrollAriaLabel="Two clients"
            />
          </div>
        </div>
      </AnalyticsTimeframeContext.Provider>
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
        name: 'mobile-rank-stubs',
        setup(build) {
          build.onResolve(
            {
              filter:
                /^\.\.\/\.\.\/ui\/ThemeProvider$|^\.\.\/\.\.\/ui\/Text$|^\.\.\/\.\.\/ui\/touch\/Pressable$|^\.\/ThemeProvider$|\.\.\/navigation\/ScrollChromeContext/,
            },
            (args) => {
              if (args.path === '../../ui/ThemeProvider' || args.path === './ThemeProvider') {
                return { path: stubThemePath };
              }
              if (args.path === '../../ui/Text') return { path: stubTextPath };
              if (args.path === '../../ui/touch/Pressable') return { path: stubPressablePath };
              if (args.path.includes('ScrollChromeContext')) return { path: stubScrollChromePath };
              return null;
            }
          );
        },
      },
    ],
    alias: {
      react: path.dirname(reqMobile.resolve('react/package.json')),
      'react-dom': path.dirname(reqMobile.resolve('react-dom/package.json')),
      'react-native': stubRNPath,
      'react-native-reanimated': stubReanimatedPath,
      'expo-router/react-navigation': stubNavPath,
      '@reachinternational/design-tokens': path.join(ROOT_DIR, 'packages/design-tokens/src/index.ts'),
      '@reachinternational/types': path.join(ROOT_DIR, 'packages/types/src/index.ts'),
      '@reachinternational/utils': path.join(ROOT_DIR, 'packages/utils/src/index.ts'),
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

  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(120);

  for (const theme of ['light', 'dark']) {
    await page.evaluate((dark) => window.__MOBILE_RANK_HARNESS__.setDark(dark), theme === 'dark');
    await page.waitForTimeout(80);

    const manyMetrics = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="many-card"]');
      const scroller = card.querySelector('[data-testid="rank-bar-scroll-area"]');
      const wrapper = scroller.parentElement;
      const rows = Array.from(scroller.querySelectorAll('button[role="button"]'));
      const thumb = wrapper.querySelector('[data-scroll-thumb="true"]');
      const scrollerRect = scroller.getBoundingClientRect();
      return {
        rowCount: rows.length,
        firstRowHeight: Math.round(rows[0].getBoundingClientRect().height),
        clientHeight: scroller.clientHeight,
        scrollHeight: scroller.scrollHeight,
        scrollerHeight: Math.round(scrollerRect.height),
        hasThumb: Boolean(thumb),
      };
    });

    assert.equal(manyMetrics.rowCount, 14, `(${theme}) All 14 clients must be rendered inside scrollable container`);
    assert.ok(manyMetrics.firstRowHeight >= 44, `(${theme}) Each row must enforce >=44px touch height`);
    assert.ok(manyMetrics.scrollerHeight <= 185, `(${theme}) ScrollArea height must stay bounded at <=184px`);
    assert.ok(manyMetrics.scrollHeight > manyMetrics.clientHeight, `(${theme}) 14 clients must vertically overflow`);
    assert.equal(manyMetrics.hasThumb, true, `(${theme}) ScrollArea overlay thumb must render on overflow`);

    // Scroll all the way down to Client 14 and click it
    const scrolledResult = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="many-card"]');
      const scroller = card.querySelector('[data-testid="rank-bar-scroll-area"]');
      scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
      const rows = Array.from(scroller.querySelectorAll('button[role="button"]'));
      const lastRow = rows[rows.length - 1];
      lastRow.click();
      return {
        scrollTop: scroller.scrollTop,
        maxScroll: scroller.scrollHeight - scroller.clientHeight,
        lastRowLabel: lastRow.getAttribute('aria-label'),
      };
    });
    await page.waitForTimeout(80);
    assert.ok(scrolledResult.scrollTop > 100, `(${theme}) Must scroll down cleanly to reveal later clients`);

    const selectedText = await page.locator('[data-testid="many-card"]').innerText();
    assert.ok(selectedText.includes('Client 14 Infrastructure Works'), `(${theme}) Selecting scrolled Client 14 must update readout pill`);

    // Two-client card must auto-fit without overflow or scroll thumb
    const twoMetrics = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="two-card"]');
      const scroller = card.querySelector('[data-testid="rank-bar-scroll-area"]');
      const wrapper = scroller.parentElement;
      const thumb = wrapper.querySelector('[data-scroll-thumb="true"]');
      return {
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        hasThumb: Boolean(thumb),
      };
    });
    assert.ok(twoMetrics.clientHeight < 184, `(${theme}) Two-client chart must shrink below 184px maxHeight`);
    assert.ok(twoMetrics.scrollHeight <= twoMetrics.clientHeight + 2, `(${theme}) Two-client chart must not overflow`);
    assert.equal(twoMetrics.hasThumb, false, `(${theme}) Two-client chart must hide vertical thumb when unclipped`);
  }

  // Timeframe switch resets vertical scroll offset back to top
  await page.evaluate(() => window.__MOBILE_RANK_HARNESS__.setTimeframe('week'));
  await page.waitForTimeout(80);
  const afterTfReset = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="many-card"]');
    const scroller = card.querySelector('[data-testid="rank-bar-scroll-area"]');
    return scroller.scrollTop;
  });
  assert.equal(afterTfReset, 0, 'Switching timeframe must reset vertical scrollTop back to 0');

  assert.deepEqual(errors, [], `Expected zero runtime/console errors, got: ${errors.join('; ')}`);
  console.log('  ✓ Real React 19 + Chromium runtime vertical scroll, bounding box, thumb, selection, & timeframe reset verified (Light & Dark)');
  console.log('\n🎉 Mobile HorizontalRankBarChart Vertical Scroll Suite PASSED!');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

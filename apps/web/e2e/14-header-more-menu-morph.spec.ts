import { test, expect, type Page } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MorphSample {
  t: number;
  btn: RectBox & { opacity: string; bg: string; hidden: string | null };
  btnIcon: RectBox;
  pop: null | {
    state: string | null;
    outerRect: RectBox;
    clipRect: RectBox;
    clipBox: (RectBox & { radius: string | null }) | null;
    ghostRect: (RectBox & { bg: string; opacity: string }) | null;
    ghostIcon: RectBox | null;
    svgRectBox: RectBox | null;
  };
}

async function installMorphSampler(page: Page) {
  await page.evaluate(() => {
    function parseClipBox(clipStr: string, clipRect: DOMRect) {
      if (!clipStr || !clipStr.startsWith("inset(")) return null;
      const m = clipStr.match(/inset\(([^)]+)\)/);
      if (!m) return null;
      const [boxPart, roundPart] = m[1].split("round");
      const parts = boxPart.trim().split(/\s+/).map(parseFloat);
      const [t, r, b, l] =
        parts.length === 4
          ? parts
          : parts.length === 3
            ? [parts[0], parts[1], parts[2], parts[1]]
            : parts.length === 2
              ? [parts[0], parts[1], parts[0], parts[1]]
              : [parts[0], parts[0], parts[0], parts[0]];
      return {
        x: +(clipRect.left + l).toFixed(2),
        y: +(clipRect.top + t).toFixed(2),
        w: +(clipRect.width - l - r).toFixed(2),
        h: +(clipRect.height - t - b).toFixed(2),
        radius: roundPart ? roundPart.trim() : null,
      };
    }

    const w = window as unknown as {
      __morphSamples: MorphSample[];
      __morphRec: boolean;
      __morphT0: number;
      __morphObs?: MutationObserver;
      __startMorphSampler: () => void;
      __stopMorphSampler: () => MorphSample[];
    };

    function sampleNow() {
      if (!w.__morphRec) return;
      const span = document.querySelector(
        '[data-mobile-chrome-header="true"] button[aria-label="More options"] span'
      ) as HTMLElement | null;
      const icon = span?.querySelector("svg") as SVGElement | null;
      if (!span || !icon) return;
      const sr = span.getBoundingClientRect();
      const ir = icon.getBoundingClientRect();
      const scs = getComputedStyle(span);
      const pop = document.querySelector('[data-mobile-more-menu="true"]') as HTMLElement | null;

      let popSnap: MorphSample["pop"] = null;
      if (pop) {
        const pr = pop.getBoundingClientRect();
        const clip = pop.children[0] as HTMLElement | undefined;
        const cr = clip?.getBoundingClientRect();
        const ccs = clip ? getComputedStyle(clip) : null;
        const ghost = clip?.children[0] as HTMLElement | undefined;
        const gcs = ghost ? getComputedStyle(ghost) : null;
        const gr = ghost && gcs?.display !== "none" ? ghost.getBoundingClientRect() : null;
        const gIcon = ghost?.querySelector("svg") as SVGElement | null;
        const gir = gIcon && gcs?.display !== "none" ? gIcon.getBoundingClientRect() : null;
        const svg = pop.querySelector(":scope > svg") as SVGElement | null;
        const svgCs = svg ? getComputedStyle(svg) : null;
        const svgRect = svg?.querySelector("rect") as SVGRectElement | null;
        const rr = svgRect && svgCs?.display !== "none" ? svgRect.getBoundingClientRect() : null;

        popSnap = {
          state: pop.getAttribute("data-morph-popover"),
          outerRect: {
            x: +pr.left.toFixed(2),
            y: +pr.top.toFixed(2),
            w: +pr.width.toFixed(2),
            h: +pr.height.toFixed(2),
          },
          clipRect: cr
            ? {
                x: +cr.left.toFixed(2),
                y: +cr.top.toFixed(2),
                w: +cr.width.toFixed(2),
                h: +cr.height.toFixed(2),
              }
            : { x: 0, y: 0, w: 0, h: 0 },
          clipBox: cr && ccs ? parseClipBox(ccs.clipPath, cr) : null,
          ghostRect:
            gr && gcs
              ? {
                  x: +gr.left.toFixed(2),
                  y: +gr.top.toFixed(2),
                  w: +gr.width.toFixed(2),
                  h: +gr.height.toFixed(2),
                  bg: gcs.backgroundColor,
                  opacity: gcs.opacity,
                }
              : null,
          ghostIcon: gir
            ? {
                x: +gir.left.toFixed(2),
                y: +gir.top.toFixed(2),
                w: +gir.width.toFixed(2),
                h: +gir.height.toFixed(2),
              }
            : null,
          svgRectBox: rr
            ? {
                x: +rr.left.toFixed(2),
                y: +rr.top.toFixed(2),
                w: +rr.width.toFixed(2),
                h: +rr.height.toFixed(2),
              }
            : null,
        };
      }

      w.__morphSamples.push({
        t: +(performance.now() - w.__morphT0).toFixed(1),
        btn: {
          x: +sr.left.toFixed(2),
          y: +sr.top.toFixed(2),
          w: +sr.width.toFixed(2),
          h: +sr.height.toFixed(2),
          opacity: scs.opacity,
          bg: scs.backgroundColor,
          hidden: span.getAttribute("data-morph-source-hidden"),
        },
        btnIcon: {
          x: +ir.left.toFixed(2),
          y: +ir.top.toFixed(2),
          w: +ir.width.toFixed(2),
          h: +ir.height.toFixed(2),
        },
        pop: popSnap,
      });
    }

    function tick() {
      if (!w.__morphRec) return;
      sampleNow();
      requestAnimationFrame(tick);
    }

    w.__morphObs?.disconnect();
    w.__morphObs = new MutationObserver(() => {
      if (w.__morphRec) sampleNow();
    });
    w.__morphObs.observe(document.body, { childList: true, subtree: true });

    w.__startMorphSampler = () => {
      w.__morphSamples = [];
      w.__morphRec = true;
      w.__morphT0 = performance.now();
      requestAnimationFrame(tick);
    };
    w.__stopMorphSampler = () => {
      w.__morphRec = false;
      return w.__morphSamples;
    };
  });
}

function assertBoxWithin1Px(actual: RectBox | null | undefined, expected: RectBox, label: string) {
  expect(actual, `${label}: missing box`).not.toBeNull();
  if (!actual) return;
  expect(Math.abs(actual.x - expected.x), `${label} x (${actual.x} vs ${expected.x})`).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.y - expected.y), `${label} y (${actual.y} vs ${expected.y})`).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.w - expected.w), `${label} w (${actual.w} vs ${expected.w})`).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.h - expected.h), `${label} h (${actual.h} vs ${expected.h})`).toBeLessThanOrEqual(1);
}

test.describe("MobilePageHeader More Options container-transform morph", () => {
  test.skip(!hasDevAdminCredentials(), "Requires Dev Supabase credentials");

  for (const vp of [
    { width: 320, height: 568, theme: "light" as const },
    { width: 375, height: 812, theme: "dark" as const },
    { width: 414, height: 896, theme: "light" as const },
  ]) {
    test(`first and last frames match button within 1px at ${vp.width}x${vp.height} (${vp.theme})`, async ({
      browser,
    }) => {
      const context = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: vp.width, height: vp.height },
        theme: vp.theme,
      });
      const page = await context.newPage();

      try {
        await page.goto("/operations", { waitUntil: "networkidle" });
        await page
          .evaluate(() => localStorage.setItem("reachinternational_cookie_consent", "rejected"))
          .catch(() => {});

        const btn = page.locator('[data-mobile-chrome-header="true"] button[aria-label="More options"]');
        await expect(btn).toBeVisible();

        const rest = await page.evaluate(() => {
          const span = document.querySelector(
            '[data-mobile-chrome-header="true"] button[aria-label="More options"] span'
          )!;
          const sr = span.getBoundingClientRect();
          const ir = span.querySelector("svg")!.getBoundingClientRect();
          return {
            btn: {
              x: +sr.left.toFixed(2),
              y: +sr.top.toFixed(2),
              w: +sr.width.toFixed(2),
              h: +sr.height.toFixed(2),
              bg: getComputedStyle(span).backgroundColor,
            },
            icon: {
              x: +ir.left.toFixed(2),
              y: +ir.top.toFixed(2),
              w: +ir.width.toFixed(2),
              h: +ir.height.toFixed(2),
            },
          };
        });

        await installMorphSampler(page);

        // 1. Long-press open (tests W1 + W2 + W5)
        const box = (await btn.boundingBox())!;
        await page.evaluate(() => (window as unknown as { __startMorphSampler: () => void }).__startMorphSampler());
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(140);
        await page.mouse.up();
        await page.waitForTimeout(420);
        const openSamples = await page.evaluate(() =>
          (window as unknown as { __stopMorphSampler: () => MorphSample[] }).__stopMorphSampler()
        );

        const firstOpen = openSamples.find((s) => s.pop !== null);
        expect(firstOpen, "first open frame must be captured").toBeTruthy();
        assertBoxWithin1Px(firstOpen!.pop!.clipBox, rest.btn, "first open clipBox");
        assertBoxWithin1Px(firstOpen!.pop!.ghostRect, rest.btn, "first open ghostRect");
        assertBoxWithin1Px(firstOpen!.pop!.ghostIcon, rest.icon, "first open ghostIcon");
        assertBoxWithin1Px(
          firstOpen!.pop!.svgRectBox
            ? {
                x: +(firstOpen!.pop!.svgRectBox.x - 0.5).toFixed(2),
                y: +(firstOpen!.pop!.svgRectBox.y - 0.5).toFixed(2),
                w: +(firstOpen!.pop!.svgRectBox.w + 1).toFixed(2),
                h: +(firstOpen!.pop!.svgRectBox.h + 1).toFixed(2),
              }
            : null,
          rest.btn,
          "first open svgRectBox"
        );
        expect(firstOpen!.pop!.ghostRect?.bg).toBe(rest.btn.bg);

        const settledOpen = [...openSamples].reverse().find((s) => s.pop?.state === "settled");
        expect(settledOpen, "menu must settle open").toBeTruthy();
        expect(settledOpen!.pop!.outerRect.x).toBeGreaterThanOrEqual(8);
        expect(settledOpen!.pop!.outerRect.x + settledOpen!.pop!.outerRect.w).toBeLessThanOrEqual(
          vp.width - 8
        );
        expect(Math.abs(settledOpen!.pop!.outerRect.y - (rest.btn.y + rest.btn.h + 6))).toBeLessThanOrEqual(1);

        // 2. Close (tests W1 + W3)
        await page.evaluate(() => (window as unknown as { __startMorphSampler: () => void }).__startMorphSampler());
        await page.keyboard.press("Escape");
        await page.waitForTimeout(420);
        const closeSamples = await page.evaluate(() =>
          (window as unknown as { __stopMorphSampler: () => MorphSample[] }).__stopMorphSampler()
        );

        const closePop = closeSamples.filter((s) => s.pop !== null);
        const lastClose = closePop[closePop.length - 1];
        expect(lastClose, "last close frame must be captured").toBeTruthy();
        assertBoxWithin1Px(lastClose!.pop!.clipBox, rest.btn, "last close clipBox");
        assertBoxWithin1Px(lastClose!.pop!.ghostRect, rest.btn, "last close ghostRect");
        assertBoxWithin1Px(lastClose!.pop!.ghostIcon, rest.icon, "last close ghostIcon");
        expect(lastClose!.pop!.ghostRect?.bg).toBe(rest.btn.bg);

        // Real button must stay hidden across every close frame while shell is mounted, and restore once unmounted
        expect(closePop.every((s) => s.btn.opacity === "0")).toBe(true);
        const postClose = closeSamples.find((s, idx) => idx > 0 && s.pop === null);
        expect(postClose?.btn.opacity).toBe("1");

        // 3. Collapsed/mid-reveal header open (tests W4)
        await page.evaluate(() => document.documentElement.setAttribute("data-mobile-chrome", "collapsed"));
        await page.waitForTimeout(260);
        await page.evaluate(() => document.documentElement.removeAttribute("data-mobile-chrome"));
        await page.waitForTimeout(50);
        await page.evaluate(() =>
          (document.querySelector('[data-mobile-chrome-header="true"] button[aria-label="More options"]') as HTMLElement).click()
        );
        await page.waitForTimeout(420);
        const collapsedOpenRect = await page.evaluate(() => {
          const pop = document.querySelector('[data-mobile-more-menu="true"]')!;
          const r = pop.getBoundingClientRect();
          return { x: +r.left.toFixed(2), y: +r.top.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) };
        });
        expect(Math.abs(collapsedOpenRect.y - (rest.btn.y + rest.btn.h + 6))).toBeLessThanOrEqual(1);

        // 4. Interrupted close still restores real button (tests W3)
        await page.keyboard.press("Escape");
        await page.waitForTimeout(60);
        await page.evaluate(() =>
          (document.querySelector('[data-mobile-chrome-header="true"] button[aria-label="More options"]') as HTMLElement).click()
        );
        await page.waitForTimeout(80);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(420);
        const finalBtnOpacity = await page.evaluate(() => {
          const span = document.querySelector(
            '[data-mobile-chrome-header="true"] button[aria-label="More options"] span'
          )!;
          return {
            opacity: getComputedStyle(span).opacity,
            hidden: span.getAttribute("data-morph-source-hidden"),
            popExists: Boolean(document.querySelector('[data-mobile-more-menu="true"]')),
          };
        });
        expect(finalBtnOpacity).toEqual({ opacity: "1", hidden: null, popExists: false });
      } finally {
        await context.close();
      }
    });
  }
});

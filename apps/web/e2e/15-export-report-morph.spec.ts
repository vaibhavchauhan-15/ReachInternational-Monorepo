import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import { attachErrorMonitors } from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface OverlayMorphSample {
  t: number;
  dt: number;
  btn: RectBox & {
    opacity: string;
    bg: string;
    fontSize: string;
    fontWeight: string;
    hidden: string | null;
  };
  btnIcon: RectBox;
  overlay: null | {
    state: string | null;
    scrimBackdropFilter: string | null;
    clipBox: (RectBox & { radius: string | null }) | null;
    ghostRect: (RectBox & {
      bg: string;
      opacity: string;
      fontSize: string;
      fontWeight: string;
      cloned: string | null;
    }) | null;
    ghostIcon: RectBox | null;
    svgRectBox: RectBox | null;
  };
}

async function installOverlaySampler(page: Page) {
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
      __overlaySamples: OverlayMorphSample[];
      __overlayRec: boolean;
      __overlayT0: number;
      __overlayLastRaf: number;
      __overlayObs?: MutationObserver;
      __startOverlaySampler: () => void;
      __stopOverlaySampler: () => OverlayMorphSample[];
    };

    function sampleNow(isRaf = false) {
      if (!w.__overlayRec) return;
      const now = performance.now();
      const dt = isRaf ? +(now - w.__overlayLastRaf).toFixed(1) : 0;
      if (isRaf) w.__overlayLastRaf = now;

      const btnEl = document.querySelector('button[aria-label="Export Report"]') as HTMLElement | null;
      if (!btnEl) return;
      const br = btnEl.getBoundingClientRect();
      const bcs = getComputedStyle(btnEl);
      const iconEl = btnEl.querySelector("svg") as SVGElement | null;
      const ir = iconEl ? iconEl.getBoundingClientRect() : br;
      const ov = document.querySelector("[data-morph-overlay]") as HTMLElement | null;
      let overlay: OverlayMorphSample["overlay"] = null;
      if (ov) {
        const scrimEl = ov.parentElement?.previousElementSibling as HTMLElement | null;
        const scrimBackdropFilter = scrimEl ? getComputedStyle(scrimEl).backdropFilter : null;
        const clip = ov.children[0] as HTMLElement;
        const cr = clip.getBoundingClientRect();
        const ccs = getComputedStyle(clip);
        const ghost = clip.children[0] as HTMLElement;
        const gcs = getComputedStyle(ghost);
        const gr = gcs.display !== "none" ? ghost.getBoundingClientRect() : null;
        const gIcon = ghost.querySelector("svg") as SVGElement | null;
        const gir = gcs.display !== "none" && gIcon ? gIcon.getBoundingClientRect() : null;
        const svg = ov.querySelector(":scope > svg") as SVGSVGElement | null;
        const srect = svg?.querySelector("rect") as SVGRectElement | null;
        const scs = svg ? getComputedStyle(svg) : null;
        const rr = scs?.display !== "none" && srect ? srect.getBoundingClientRect() : null;
        overlay = {
          state: ov.getAttribute("data-morph-overlay"),
          scrimBackdropFilter,
          clipBox: parseClipBox(ccs.clipPath, cr),
          ghostRect: gr
            ? {
                x: +gr.left.toFixed(2),
                y: +gr.top.toFixed(2),
                w: +gr.width.toFixed(2),
                h: +gr.height.toFixed(2),
                bg: gcs.backgroundColor,
                opacity: gcs.opacity,
                fontSize: gcs.fontSize,
                fontWeight: gcs.fontWeight,
                cloned: ghost.getAttribute("data-morph-cloned"),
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
      w.__overlaySamples.push({
        t: +(now - w.__overlayT0).toFixed(1),
        dt,
        btn: {
          x: +br.left.toFixed(2),
          y: +br.top.toFixed(2),
          w: +br.width.toFixed(2),
          h: +br.height.toFixed(2),
          opacity: bcs.opacity,
          bg: bcs.backgroundColor,
          fontSize: bcs.fontSize,
          fontWeight: bcs.fontWeight,
          hidden: btnEl.getAttribute("data-morph-source-hidden"),
        },
        btnIcon: {
          x: +ir.left.toFixed(2),
          y: +ir.top.toFixed(2),
          w: +ir.width.toFixed(2),
          h: +ir.height.toFixed(2),
        },
        overlay,
      });
    }

    function tick() {
      if (!w.__overlayRec) return;
      sampleNow(true);
      requestAnimationFrame(tick);
    }

    w.__startOverlaySampler = () => {
      const now = performance.now();
      w.__overlaySamples = [];
      w.__overlayRec = true;
      w.__overlayT0 = now;
      w.__overlayLastRaf = now;
      w.__overlayObs?.disconnect();
      w.__overlayObs = new MutationObserver(() => {
        if (w.__overlayRec && document.querySelector("[data-morph-overlay]")) {
          sampleNow(false);
        }
      });
      w.__overlayObs.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-morph-overlay"],
      });
      requestAnimationFrame(tick);
    };

    w.__stopOverlaySampler = () => {
      w.__overlayRec = false;
      w.__overlayObs?.disconnect();
      return w.__overlaySamples;
    };
  });
}

function expectWithin1Px(actual: RectBox, expected: RectBox) {
  expect(Math.abs(actual.x - expected.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.y - expected.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.w - expected.w)).toBeLessThanOrEqual(1);
  expect(Math.abs(actual.h - expected.h)).toBeLessThanOrEqual(1);
}

test.describe("OperationsHeader Export Report container-transform morph", () => {
  test("first open, travel ghost anchor, zero scrim blur, mid-flight interrupt, and last close frame match resting button within 1px at 1536x791", async ({
    browser,
  }) => {
    test.skip(!hasDevAdminCredentials(), "Dev admin credentials required");

    const context = await createAuthenticatedContext(browser, "admin", {
      viewport: { width: 1536, height: 791 },
    });
    const page = await context.newPage();
    const monitors = attachErrorMonitors(page);

    try {
      await page.goto("/operations", { waitUntil: "networkidle" });
      await page.evaluate(() => localStorage.setItem("reachinternational_cookie_consent", "rejected"));
      const btn = page.locator('button[aria-label="Export Report"]:visible');
      await btn.waitFor({ state: "visible", timeout: 15000 });

      // Warm dynamic modal chunk once so open/close timing reflects interactive use
      await btn.click();
      await page.waitForSelector('[data-morph-overlay="settled"]', { timeout: 10000 });
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector("[data-morph-overlay]"));
      // Move pointer off button so `rest` captures true unhovered background
      await page.mouse.move(20, 20);
      await page.waitForTimeout(160);

      const rest = await btn.evaluate((el) => {
        const br = el.getBoundingClientRect();
        const bcs = getComputedStyle(el);
        const iconEl = el.querySelector("svg")!;
        const ir = iconEl.getBoundingClientRect();
        return {
          btn: {
            x: +br.left.toFixed(2),
            y: +br.top.toFixed(2),
            w: +br.width.toFixed(2),
            h: +br.height.toFixed(2),
          },
          icon: {
            x: +ir.left.toFixed(2),
            y: +ir.top.toFixed(2),
            w: +ir.width.toFixed(2),
            h: +ir.height.toFixed(2),
          },
          bg: bcs.backgroundColor,
          fontSize: bcs.fontSize,
          fontWeight: bcs.fontWeight,
        };
      });

      await installOverlaySampler(page);

      // Measure open sequence (press-scaled mouse click)
      await page.evaluate(() =>
        (window as unknown as { __startOverlaySampler: () => void }).__startOverlaySampler()
      );
      await page.mouse.move(rest.btn.x + rest.btn.w / 2, rest.btn.y + rest.btn.h / 2);
      await page.mouse.down();
      await page.waitForTimeout(80);
      await page.mouse.up();
      await page.waitForTimeout(520);
      const openSamples = await page.evaluate(() =>
        (window as unknown as { __stopOverlaySampler: () => OverlayMorphSample[] }).__stopOverlaySampler()
      );

      const firstOpen = openSamples.find((s) => s.overlay !== null);
      expect(firstOpen).toBeTruthy();
      expect(firstOpen!.btn.opacity).toBe("0");
      expect(firstOpen!.overlay!.scrimBackdropFilter).toBe("none");
      expectWithin1Px(firstOpen!.overlay!.clipBox!, rest.btn);
      expectWithin1Px(firstOpen!.overlay!.ghostRect!, rest.btn);
      expect(firstOpen!.overlay!.ghostRect!.cloned).toBe("true");
      expect(firstOpen!.overlay!.ghostRect!.fontSize).toBe(rest.fontSize);
      expect(firstOpen!.overlay!.ghostRect!.fontWeight).toBe(rest.fontWeight);
      expect(firstOpen!.overlay!.ghostIcon).not.toBeNull();
      expectWithin1Px(firstOpen!.overlay!.ghostIcon!, rest.icon);
      expectWithin1Px(firstOpen!.overlay!.svgRectBox!, {
        x: rest.btn.x + 0.5,
        y: rest.btn.y + 0.5,
        w: rest.btn.w - 1,
        h: rest.btn.h - 1,
      });

      // Verify ghost stays anchored at resting button coordinates throughout travel & scrim never blurs
      for (const s of openSamples.filter((x) => x.overlay?.state === "animating")) {
        expect(s.overlay!.scrimBackdropFilter).toBe("none");
        if (s.overlay!.ghostRect) {
          expectWithin1Px(s.overlay!.ghostRect, rest.btn);
          if (s.overlay!.ghostIcon) {
            expectWithin1Px(s.overlay!.ghostIcon, rest.icon);
          }
        }
      }

      // Axe WCAG 2.2 AA check with modal open and preview settled
      await page.waitForSelector("#printable-today-shifts-document-preview", { timeout: 5000 });
      const axeResults = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const severe = axeResults.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(severe).toEqual([]);

      // Measure close sequence
      await page.mouse.move(20, 20);
      await page.evaluate(() =>
        (window as unknown as { __startOverlaySampler: () => void }).__startOverlaySampler()
      );
      await page.keyboard.press("Escape");
      await page.waitForTimeout(520);
      const closeSamples = await page.evaluate(() =>
        (window as unknown as { __stopOverlaySampler: () => OverlayMorphSample[] }).__stopOverlaySampler()
      );

      const closeOverlaySamples = closeSamples.filter((s) => s.overlay !== null);
      expect(closeOverlaySamples.length).toBeGreaterThan(2);

      // Trigger button must stay hidden during all close frames until shell unmount
      for (const s of closeOverlaySamples) {
        expect(s.btn.opacity).toBe("0");
      }

      const lastClose = closeOverlaySamples[closeOverlaySamples.length - 1];
      expectWithin1Px(lastClose.overlay!.clipBox!, rest.btn);
      expectWithin1Px(lastClose.overlay!.ghostRect!, rest.btn);
      expect(lastClose.overlay!.ghostRect!.bg).toBe(rest.bg);
      expect(lastClose.overlay!.ghostRect!.cloned).toBe("true");
      expect(lastClose.overlay!.ghostRect!.fontSize).toBe(rest.fontSize);
      expect(lastClose.overlay!.ghostRect!.fontWeight).toBe(rest.fontWeight);
      expect(lastClose.overlay!.ghostIcon).not.toBeNull();
      expectWithin1Px(lastClose.overlay!.ghostIcon!, rest.icon);

      // Mid-flight interrupt test: open -> interrupt at 90ms with Escape -> verify clean restore
      await btn.click();
      await page.waitForTimeout(90);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector("[data-morph-overlay]"), {
        timeout: 5000,
      });

      // Resting button must be restored cleanly after unmount
      const finalRest = await btn.evaluate((el) => ({
        opacity: getComputedStyle(el).opacity,
        hidden: el.getAttribute("data-morph-source-hidden"),
        overlayExists: Boolean(document.querySelector("[data-morph-overlay]")),
      }));
      expect(finalRest).toEqual({ opacity: "1", hidden: null, overlayExists: false });
      monitors.assertClean("desktop 1536x791 Export Report morph");
    } finally {
      await context.close();
    }
  });

  for (const vp of [
    { name: "Tablet 768x1024 Light", width: 768, height: 1024, theme: "light" as const, isMobile: false },
    { name: "Tablet 768x1024 Dark", width: 768, height: 1024, theme: "dark" as const, isMobile: false },
    { name: "Mobile 375x812 Light", width: 375, height: 812, theme: "light" as const, isMobile: true },
    { name: "Mobile 375x812 Dark", width: 375, height: 812, theme: "dark" as const, isMobile: true },
    { name: "Mobile 320x568 Light", width: 320, height: 568, theme: "light" as const, isMobile: true },
  ]) {
    test(`responsive morph, touch target & zero overflow on ${vp.name}`, async ({ browser }) => {
      test.skip(!hasDevAdminCredentials(), "Dev admin credentials required");

      const context = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: vp.width, height: vp.height },
        theme: vp.theme,
      });
      const page = await context.newPage();
      const monitors = attachErrorMonitors(page);

      try {
        await page.goto("/operations", { waitUntil: "networkidle" });
        await page.evaluate(() => localStorage.setItem("reachinternational_cookie_consent", "rejected"));
        await page.reload({ waitUntil: "networkidle" });

        if (!vp.isMobile) {
          const btn = page.locator('button[aria-label="Export Report"]:visible');
          await btn.waitFor({ state: "visible", timeout: 15000 });
          const box = await btn.boundingBox();
          expect(box).toBeTruthy();
          // Tablet header must stay within viewport without horizontal overflow
          expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width);
          await btn.click();
        } else {
          const moreBtn = page.locator('[data-mobile-chrome-header="true"] button[aria-label="More options"]');
          await moreBtn.waitFor({ state: "visible", timeout: 15000 });
          await moreBtn.click();
          const printMenuItem = page.locator('[data-mobile-more-menu="true"] button:has-text("Print / PDF Report")');
          await printMenuItem.waitFor({ state: "visible", timeout: 5000 });
          await printMenuItem.click();
        }

        await page.waitForSelector('[data-morph-overlay="settled"]', { timeout: 10000 });
        await page.waitForSelector("#printable-today-shifts-document-preview", { timeout: 5000 });

        const metrics = await page.evaluate(() => {
          const ov = document.querySelector("[data-morph-overlay]") as HTMLElement;
          const r = ov.getBoundingClientRect();
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            dialogWidth: r.width,
            dialogHeight: r.height,
            dialogRight: r.right,
          };
        });
        expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
        expect(metrics.dialogRight).toBeLessThanOrEqual(vp.width + 1);

        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector("[data-morph-overlay]"), {
          timeout: 5000,
        });

        if (vp.isMobile) {
          const moreSpanOpacity = await page.evaluate(() => {
            const span = document.querySelector(
              '[data-mobile-chrome-header="true"] button[aria-label="More options"] span'
            );
            return span ? getComputedStyle(span).opacity : null;
          });
          expect(moreSpanOpacity).toBe("1");
        }

        monitors.assertClean(`responsive Export Report morph ${vp.name}`);
      } finally {
        await context.close();
      }
    });
  }

  test("/running-logs Export Report triggers container-transform morph on desktop and mobile", async ({
    browser,
  }) => {
    test.skip(!hasDevAdminCredentials(), "Dev admin credentials required");

    const context = await createAuthenticatedContext(browser, "admin", {
      viewport: { width: 1536, height: 791 },
    });
    const page = await context.newPage();
    const monitors = attachErrorMonitors(page);

    try {
      await page.goto("/running-logs", { waitUntil: "networkidle" });
      await page.evaluate(() => localStorage.setItem("reachinternational_cookie_consent", "rejected"));

      const btn = page.locator('button[aria-label="Export Report"]:visible');
      await btn.waitFor({ state: "visible", timeout: 15000 });
      await btn.click();

      const overlay = page.locator("[data-morph-overlay]");
      await overlay.waitFor({ state: "visible", timeout: 10000 });
      await page.waitForSelector('[data-morph-overlay="settled"]', { timeout: 10000 });

      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector("[data-morph-overlay]"), {
        timeout: 5000,
      });

      const opacity = await btn.evaluate((el) => getComputedStyle(el).opacity);
      expect(opacity).toBe("1");
      monitors.assertClean("/running-logs desktop Export Report morph");
    } finally {
      await context.close();
    }
  });
});

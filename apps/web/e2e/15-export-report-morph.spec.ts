import { test, expect, type Page } from "@playwright/test";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface OverlayMorphSample {
  t: number;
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
      __overlayObs?: MutationObserver;
      __startOverlaySampler: () => void;
      __stopOverlaySampler: () => OverlayMorphSample[];
    };

    function sampleNow() {
      if (!w.__overlayRec) return;
      const btnEl = document.querySelector('button[aria-label="Export Report"]') as HTMLElement | null;
      if (!btnEl) return;
      const br = btnEl.getBoundingClientRect();
      const bcs = getComputedStyle(btnEl);
      const iconEl = btnEl.querySelector("svg") as SVGElement | null;
      const ir = iconEl ? iconEl.getBoundingClientRect() : br;
      const ov = document.querySelector("[data-morph-overlay]") as HTMLElement | null;
      let overlay: OverlayMorphSample["overlay"] = null;
      if (ov) {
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
        t: +(performance.now() - w.__overlayT0).toFixed(1),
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
      sampleNow();
      requestAnimationFrame(tick);
    }

    w.__startOverlaySampler = () => {
      w.__overlaySamples = [];
      w.__overlayRec = true;
      w.__overlayT0 = performance.now();
      w.__overlayObs?.disconnect();
      w.__overlayObs = new MutationObserver(() => {
        if (w.__overlayRec && document.querySelector("[data-morph-overlay]")) {
          sampleNow();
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
  test("first open, travel ghost anchor, and last close frame match resting button within 1px at 1536x791", async ({
    browser,
  }) => {
    test.skip(!hasDevAdminCredentials(), "Dev admin credentials required");

    const context = await createAuthenticatedContext(browser, "admin", {
      viewport: { width: 1536, height: 791 },
    });
    const page = await context.newPage();

    try {
      await page.goto("/operations", { waitUntil: "networkidle" });
      const btn = page.locator('button[aria-label="Export Report"]:visible');
      await btn.waitFor({ state: "visible", timeout: 15000 });

      // Warm dynamic modal chunk once so open/close timing reflects interactive use
      await btn.click();
      await page.waitForTimeout(500);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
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

      // Verify ghost stays anchored at resting button coordinates throughout travel
      for (const s of openSamples.filter((x) => x.overlay?.state === "animating" && x.overlay.ghostRect)) {
        expectWithin1Px(s.overlay!.ghostRect!, rest.btn);
        if (s.overlay!.ghostIcon) {
          expectWithin1Px(s.overlay!.ghostIcon, rest.icon);
        }
      }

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

      // Resting button must be restored cleanly after unmount
      const finalRest = await btn.evaluate((el) => ({
        opacity: getComputedStyle(el).opacity,
        hidden: el.getAttribute("data-morph-source-hidden"),
        overlayExists: Boolean(document.querySelector("[data-morph-overlay]")),
      }));
      expect(finalRest).toEqual({ opacity: "1", hidden: null, overlayExists: false });
    } finally {
      await context.close();
    }
  });
});

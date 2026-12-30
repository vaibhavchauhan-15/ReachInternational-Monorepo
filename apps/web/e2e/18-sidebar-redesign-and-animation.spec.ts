import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createAuthenticatedContext, hasDevAdminCredentials } from "./helpers/auth";
import {
  assertThemeApplied,
  assertVisualIntegrity,
  attachErrorMonitors,
} from "./helpers/viewports";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SCREENSHOT_DIR = path.resolve(
  __dirname,
  "../../../reports/ui-qa-screenshots/sidebar"
);

async function runAxeSidebarAudit(
  page: import("@playwright/test").Page,
  label: string
) {
  const results = await new AxeBuilder({ page })
    .include('[data-sidebar="desktop"]')
    .withTags(WCAG_TAGS)
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );
  expect(
    severe,
    `WCAG critical/serious violations in sidebar (${label}): ${JSON.stringify(
      severe.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))
    )}`
  ).toEqual([]);
}

test.describe("18 — Sidebar Redesign, Consistency, Header Swap & Smooth Sub-Tab Animation", () => {
  test.skip(
    !hasDevAdminCredentials(),
    "Dev Supabase credentials missing; skipping authenticated sidebar audit."
  );

  for (const theme of ["light", "dark"] as const) {
    test(`verifies sidebar geometry, rounded corners, left toggle, right logo, smooth sub-tab & WCAG (${theme})`, async ({
      browser,
    }) => {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

      const context = await createAuthenticatedContext(browser, "admin", {
        viewport: { width: 1536, height: 791 },
        theme,
      });
      await context.addInitScript(() => {
        try {
          localStorage.setItem("reachinternational_sidebar_collapsed", "false");
        } catch {
          // ignore
        }
      });

      const page = await context.newPage();
      const monitor = attachErrorMonitors(page);

      try {
        await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
        await assertThemeApplied(page, theme, `/dashboard (${theme})`);
        await assertVisualIntegrity(page, `/dashboard 1536x791 (${theme})`);

        const sidebar = page.locator('[data-sidebar="desktop"]');
        await expect(sidebar).toBeVisible();
        await expect(sidebar).toHaveAttribute("data-collapsed", "false");

        // 1-4. Inspect expanded header, QuickAccess, nav buttons & footer alignment
        const expandedMetrics = await page.evaluate(() => {
          const aside = document.querySelector('[data-sidebar="desktop"]') as HTMLElement;
          const header = aside.firstElementChild as HTMLElement;
          const toggleBtn = header.querySelector("button.group\\/toggle") as HTMLButtonElement;
          const logoLink = header.querySelector('a[href="/dashboard"]') as HTMLAnchorElement;
          const logoImgs = Array.from(logoLink?.querySelectorAll("img") ?? []);
          const visibleLogoImg = logoImgs.find((img) => {
            const rect = img.getBoundingClientRect();
            return getComputedStyle(img).display !== "none" && rect.width > 20;
          });
          const scissorImgs = header.querySelectorAll('img[src*="favicon"]');

          const quickSection = aside.children[1] as HTMLElement;
          const quickBtn = quickSection.querySelector("button") as HTMLButtonElement;
          const quickLabel = quickBtn.querySelector("span.truncate") as HTMLElement;
          const bellBtn = quickSection.querySelector(
            'button[aria-label*="Notifications"]'
          ) as HTMLButtonElement;
          const bellBadge = bellBtn.querySelector("span.rounded-full") as HTMLElement | null;

          const uniqueNavBtns = Array.from(
            aside.querySelectorAll('nav [class*="min-h-9"]')
          ) as HTMLElement[];

          const profileBtn = aside.lastElementChild?.querySelector("button") as HTMLButtonElement;

          const r = (el: Element | null) => {
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { x: b.left, y: b.top, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
          };
          const br = (el: Element | null) => (el ? getComputedStyle(el).borderRadius : "");

          // Check vertical centerline of icons in column 1
          const toggleIconCenter = toggleBtn
            ? toggleBtn.getBoundingClientRect().left + toggleBtn.getBoundingClientRect().width / 2
            : 0;
          const searchIcon = quickBtn?.querySelector("svg");
          const searchIconCenter = searchIcon
            ? searchIcon.getBoundingClientRect().left + searchIcon.getBoundingClientRect().width / 2
            : 0;
          const homeIcon = uniqueNavBtns[0]?.querySelector("svg");
          const homeIconCenter = homeIcon
            ? homeIcon.getBoundingClientRect().left + homeIcon.getBoundingClientRect().width / 2
            : 0;
          const profileAvatar = profileBtn?.querySelector("span.rounded-full");
          const profileAvatarCenter = profileAvatar
            ? profileAvatar.getBoundingClientRect().left + profileAvatar.getBoundingClientRect().width / 2
            : 0;

          return {
            asideRect: r(aside),
            toggleRect: r(toggleBtn),
            toggleRadius: br(toggleBtn),
            toggleAriaLabel: toggleBtn?.getAttribute("aria-label"),
            scissorImgCount: scissorImgs.length,
            logoLinkRect: r(logoLink),
            logoLinkRadius: br(logoLink),
            logoVisible: Boolean(visibleLogoImg),
            quickBtnRect: r(quickBtn),
            quickBtnRadius: br(quickBtn),
            quickLabelTruncated: quickLabel
              ? quickLabel.scrollWidth > quickLabel.clientWidth + 1
              : true,
            quickSectionRect: r(quickSection),
            bellBtnRect: r(bellBtn),
            bellBtnRadius: br(bellBtn),
            bellBadgeRect: r(bellBadge),
            navBtnRadii: uniqueNavBtns.map((el) => br(el)),
            navBtnHeights: uniqueNavBtns.map((el) => Math.round(el.getBoundingClientRect().height)),
            navBtnsCount: uniqueNavBtns.length,
            profileRect: r(profileBtn),
            profileRadius: br(profileBtn),
            iconCenters: {
              toggle: toggleIconCenter,
              search: searchIconCenter,
              home: homeIconCenter,
              avatar: profileAvatarCenter,
            },
          };
        });

        expect(expandedMetrics.asideRect?.w).toBe(256);
        expect(expandedMetrics.scissorImgCount).toBe(0);
        expect(expandedMetrics.toggleAriaLabel).toBe("Collapse sidebar");
        expect(expandedMetrics.logoVisible).toBe(true);
        // Toggle is on the LEFT and Logo is on the RIGHT
        expect(expandedMetrics.toggleRect!.x).toBeLessThan(expandedMetrics.logoLinkRect!.x);
        expect(expandedMetrics.asideRect!.right - expandedMetrics.logoLinkRect!.right).toBeLessThanOrEqual(24);
        // Rounded corners consistency (16px = rounded-lg)
        expect(expandedMetrics.toggleRadius).toBe("16px");
        expect(expandedMetrics.quickBtnRadius).toBe("16px");
        expect(expandedMetrics.bellBtnRadius).toBe("16px");
        expect(expandedMetrics.profileRadius).toBe("16px");
        expect(expandedMetrics.navBtnsCount).toBeGreaterThanOrEqual(10);
        for (const r of expandedMetrics.navBtnRadii) {
          expect(r).toBe("16px");
        }
        for (const h of expandedMetrics.navBtnHeights) {
          expect(h).toBe(36);
        }
        // Quick Access text is NOT truncated and unread badge is NOT clipped
        expect(expandedMetrics.quickLabelTruncated).toBe(false);
        if (expandedMetrics.bellBadgeRect && expandedMetrics.quickSectionRect) {
          expect(expandedMetrics.bellBadgeRect.y).toBeGreaterThanOrEqual(
            expandedMetrics.quickSectionRect.y
          );
        }
        // All left-rail centers align tightly
        expect(Math.abs(expandedMetrics.iconCenters.toggle - expandedMetrics.iconCenters.search)).toBeLessThanOrEqual(2);
        expect(Math.abs(expandedMetrics.iconCenters.toggle - expandedMetrics.iconCenters.home)).toBeLessThanOrEqual(2);
        expect(Math.abs(expandedMetrics.iconCenters.toggle - expandedMetrics.iconCenters.avatar)).toBeLessThanOrEqual(2);

        await runAxeSidebarAudit(page, `expanded-1536x791-${theme}`);
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `sidebar-expanded-${theme}.png`),
          fullPage: false,
          animations: "disabled",
        });

        // 5. Test smooth expand & close animation for Marketing sub-tab
        const marketingBtn = sidebar.getByRole("button", { name: /^Marketing$/i });
        await expect(marketingBtn).toBeVisible();
        await expect(marketingBtn).toHaveAttribute("aria-expanded", "false");

        // Sample CSS grid row height across animation frames while expanding
        const expandFrames = await page.evaluate(() => {
          return new Promise<number[]>((resolve) => {
            const btn = Array.from(
              document.querySelectorAll('[data-sidebar="desktop"] button')
            ).find((b) => b.getAttribute("aria-label") === "Marketing") as HTMLButtonElement | undefined;
            const wrapper = btn?.parentElement?.querySelector("div.grid") as HTMLElement | null;
            const samples: number[] = [];
            const start = performance.now();
            const step = () => {
              if (wrapper) samples.push(Math.round(wrapper.getBoundingClientRect().height));
              if (performance.now() - start < 480) {
                requestAnimationFrame(step);
              } else {
                resolve(samples);
              }
            };
            requestAnimationFrame(step);
            btn?.click();
          });
        });
        await expect(marketingBtn).toHaveAttribute("aria-expanded", "true");
        const distinctExpandHeights = new Set(expandFrames);
        expect(
          distinctExpandHeights.size,
          `Sub-tab expand should animate across multiple frames, got: ${expandFrames.join(",")}`
        ).toBeGreaterThanOrEqual(3);
        expect(expandFrames[expandFrames.length - 1]).toBeGreaterThan(100);

        // Verify sub-tab buttons also share 16px rounded corners
        const subRadii = await page.evaluate(() => {
          const subs = Array.from(
            document.querySelectorAll('[data-sidebar="desktop"] .group\\/collapsible nav a > div, [data-sidebar="desktop"] .group\\/collapsible a > div')
          );
          return subs.map((el) => getComputedStyle(el).borderRadius);
        });
        expect(subRadii.length).toBeGreaterThanOrEqual(2);
        for (const r of subRadii) {
          expect(r).toBe("16px");
        }

        if (theme === "light") {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `sidebar-submenu-${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        // Sample smooth close across animation frames
        const closeFrames = await page.evaluate(() => {
          return new Promise<number[]>((resolve) => {
            const btn = Array.from(
              document.querySelectorAll('[data-sidebar="desktop"] button')
            ).find((b) => b.getAttribute("aria-label") === "Marketing") as HTMLButtonElement | undefined;
            const wrapper = btn?.parentElement?.querySelector("div.grid") as HTMLElement | null;
            const samples: number[] = [];
            const start = performance.now();
            const step = () => {
              if (wrapper) samples.push(Math.round(wrapper.getBoundingClientRect().height));
              if (performance.now() - start < 440) {
                requestAnimationFrame(step);
              } else {
                resolve(samples);
              }
            };
            requestAnimationFrame(step);
            btn?.click();
          });
        });
        await expect(marketingBtn).toHaveAttribute("aria-expanded", "false");
        const distinctCloseHeights = new Set(closeFrames);
        expect(
          distinctCloseHeights.size,
          `Sub-tab close should animate smoothly across multiple frames, got: ${closeFrames.join(",")}`
        ).toBeGreaterThanOrEqual(3);
        expect(closeFrames[closeFrames.length - 1]).toBe(0);

        // 6. Collapse sidebar and verify toggle stays on the exact same LEFT spot without scissor lift icon
        const collapseBtn = sidebar.locator("button.group\\/toggle");
        await collapseBtn.click();
        await expect(sidebar).toHaveAttribute("data-collapsed", "true");
        await page.waitForTimeout(420);

        const collapsedMetrics = await page.evaluate(() => {
          const aside = document.querySelector('[data-sidebar="desktop"]') as HTMLElement;
          const header = aside.firstElementChild as HTMLElement;
          const toggleBtn = header.querySelector("button.group\\/toggle") as HTMLButtonElement;
          const b = toggleBtn.getBoundingClientRect();
          const scissorImgs = header.querySelectorAll('img[src*="favicon"]');
          const openIconSpan = toggleBtn.querySelectorAll("span")[1];
          const openIconOpacity = openIconSpan ? getComputedStyle(openIconSpan).opacity : "0";

          const quickSection = aside.children[1] as HTMLElement;
          const quickBtn = quickSection.querySelector("button") as HTMLButtonElement;
          const bellBtn = quickSection.querySelector(
            'button[aria-label*="Notifications"]'
          ) as HTMLButtonElement;

          return {
            asideWidth: Math.round(aside.getBoundingClientRect().width),
            toggleRect: { x: b.left, y: b.top, w: b.width, h: b.height },
            toggleAriaLabel: toggleBtn.getAttribute("aria-label"),
            scissorImgCount: scissorImgs.length,
            openIconOpacity,
            quickBtnRect: quickBtn.getBoundingClientRect(),
            bellBtnRect: bellBtn.getBoundingClientRect(),
            quickClippedRight: quickBtn.getBoundingClientRect().right > aside.getBoundingClientRect().right,
            bellClippedRight: bellBtn.getBoundingClientRect().right > aside.getBoundingClientRect().right,
          };
        });

        expect(collapsedMetrics.asideWidth).toBe(64);
        expect(collapsedMetrics.scissorImgCount).toBe(0);
        expect(collapsedMetrics.toggleAriaLabel).toBe("Expand sidebar");
        expect(collapsedMetrics.openIconOpacity).toBe("1");
        // Exact same spot!
        expect(Math.abs(collapsedMetrics.toggleRect.x - expandedMetrics.toggleRect!.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(collapsedMetrics.toggleRect.y - expandedMetrics.toggleRect!.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(collapsedMetrics.toggleRect.w - expandedMetrics.toggleRect!.w)).toBeLessThanOrEqual(1);
        expect(Math.abs(collapsedMetrics.toggleRect.h - expandedMetrics.toggleRect!.h)).toBeLessThanOrEqual(1);
        expect(collapsedMetrics.quickClippedRight).toBe(false);
        expect(collapsedMetrics.bellClippedRight).toBe(false);

        await runAxeSidebarAudit(page, `collapsed-1536x791-${theme}`);
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `sidebar-collapsed-${theme}.png`),
          fullPage: false,
          animations: "disabled",
        });

        // Verify clicking collapsed Marketing button opens CollapsedSidebarFlyout cleanly
        await marketingBtn.click();
        const flyout = page.getByRole("dialog", { name: /Marketing submenu/i });
        await expect(flyout).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(flyout).not.toBeVisible();

        // Expand back via the same spot button & verify Quick Access Ctrl+K
        await collapseBtn.click();
        await expect(sidebar).toHaveAttribute("data-collapsed", "false");
        await page.waitForTimeout(420);

        await page.keyboard.press("Control+k");
        const palette = page.getByRole("dialog", { name: /Quick Access Command Palette/i });
        await expect(palette).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(palette).not.toBeVisible();

        // Tablet 768x1024 and Mobile 375x812 responsive checks
        await page.setViewportSize({ width: 768, height: 1024 });
        await page.waitForTimeout(180);
        await assertVisualIntegrity(page, `/dashboard @ tablet 768x1024 (${theme})`);
        if (theme === "light") {
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `sidebar-tablet-${theme}.png`),
            fullPage: false,
            animations: "disabled",
          });
        }

        await page.setViewportSize({ width: 375, height: 812 });
        await page.waitForTimeout(180);
        await assertVisualIntegrity(page, `/dashboard @ mobile 375x812 (${theme})`);
        await expect(sidebar).toBeHidden();

        monitor.assertClean(`sidebar-redesign-${theme}`);
      } finally {
        await context.close();
      }
    });
  }
});

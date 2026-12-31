import { chromium } from "@playwright/test";
import zlib from "node:zlib";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateDevAppBaseUrl } from "../../../scripts/lib/load-dev-env.mjs";

const BASE = validateDevAppBaseUrl(
  process.env.MONITOR_BASE_URL || "http://localhost:3000",
  "MONITOR_BASE_URL"
);
const EMAIL = process.env.MONITOR_EMAIL || "supervisor@reachinternational.co.in";
const PASSWORD = process.env.MONITOR_PASSWORD || "Password@123456";
const OUT = path.join(os.tmpdir(), "reach-monitor-shots");
fs.mkdirSync(OUT, { recursive: true });

function gzipSize(buf) {
  return zlib.gzipSync(buf).length;
}

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  colorScheme: "light",
});
await context.addInitScript(() => {
  localStorage.setItem("reachinternational-theme", "light");
});
const page = await context.newPage();
const rscLog = [];
const rpcLog = [];
page.on("request", (req) => {
  const url = req.url();
  if (url.includes("/rest/v1/rpc/get_today_shift_log_monitor")) rpcLog.push(url);
  if (url.includes("_rsc=") || req.headers()["next-router-state-tree"]) rscLog.push(url);
});

const report = { base: BASE, loginOk: false, rows: 0, payload: null, interactions: [], screenshots: [] };

try {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded", timeout: 120000 });
  // Wait for React to hydrate the form; a native (pre-hydration) submit would GET the
  // credentials back into the URL instead of invoking the server action.
  await page.waitForFunction(
    () => {
      const form = document.querySelector("form");
      return Boolean(
        form && Object.keys(form).some((key) => key.startsWith("__reactProps"))
      );
    },
    null,
    { timeout: 120000 }
  );
  await page.fill("#login-email", EMAIL);
  await page.fill("#login-password", PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 120000 });
  report.loginOk = true;
  report.dashboardUrl = page.url();

  rscLog.length = 0;
  rpcLog.length = 0;
  const nav = await page.goto(`${BASE}/operations`, { waitUntil: "domcontentloaded", timeout: 180000 });
  if (nav) {
    const body = await nav.body();
    report.payload = {
      rawKb: +(body.length / 1024).toFixed(2),
      gzipKb: +(gzipSize(body) / 1024).toFixed(2),
      status: nav.status(),
    };
  }
  await page.waitForSelector("main, h1, table", { state: "attached", timeout: 120000 });
  await page.waitForTimeout(4000);
  report.rows = await page.locator("table tbody tr").count();
  report.footer = await page
    .locator("p[aria-live=\"polite\"]")
    .first()
    .innerText()
    .catch(() => null);
  report.initialRscNavigations = rscLog.length;
  report.initialClientRpcCalls = rpcLog.length;

  const shot = async (name, opts = {}) => {
    if (opts.viewport) await page.setViewportSize(opts.viewport);
    if (opts.theme) {
      await page.evaluate((theme) => {
        localStorage.setItem("reachinternational-theme", theme);
        document.documentElement.classList.toggle("dark", theme === "dark");
        document.documentElement.style.colorScheme = theme;
      }, opts.theme);
      await page.waitForTimeout(400);
    }
    const file = path.join(OUT, `${name}.png`);
    await page.screenshot({ path: file, fullPage: false });
    report.screenshots.push(file);
  };

  await shot("operations-1440-light");
  await shot("operations-1440-dark", { theme: "dark" });
  await shot("operations-820-light", { theme: "light", viewport: { width: 820, height: 1180 } });
  await shot("operations-390-light", { viewport: { width: 390, height: 844 } });
  await shot("operations-390-dark", { theme: "dark" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // One RSC navigation per filter change (no direct roster RPC from the browser).
  if ((await page.getByRole("button", { name: "Status filter" }).count()) > 0) {
    rscLog.length = 0;
    const before = page.url();
    await page.getByRole("button", { name: "Status filter" }).click();
    const pendingOption = page.getByRole("option", { name: /^pending$/i });
    if ((await pendingOption.count()) > 0) {
      await pendingOption.first().click();
      await page.waitForFunction(() => location.search.includes("status=pending"), null, { timeout: 60000 });
      await page.waitForTimeout(1200);
      report.interactions.push({
        action: "status=pending",
        rscRequests: rscLog.length,
        clientRpcCalls: rpcLog.length,
        urlChanged: page.url() !== before,
        url: page.url(),
      });

      rscLog.length = 0;
      await page.goBack({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1200);
      report.backForward = {
        url: page.url(),
        statusRestored: !page.url().includes("status=pending"),
        rscRequests: rscLog.length,
      };
      await page.goForward({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1200);
      report.backForward.forwardUrl = page.url();
      report.backForward.forwardRestored = page.url().includes("status=pending");
    }
  }

  // Load more (if the day has more than one page).
  const loadMore = page.getByRole("button", { name: /load more/i });
  if ((await loadMore.count()) > 0) {
    rscLog.length = 0;
    const rowsBefore = await page.locator("table tbody tr").count();
    await loadMore.first().click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get("page") === "2", null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    report.interactions.push({
      action: "load-more",
      rscRequests: rscLog.length,
      clientRpcCalls: rpcLog.length,
      rowsBefore,
      rowsAfter: await page.locator("table tbody tr").count(),
      footer: await page.locator("p[aria-live=\"polite\"]").first().innerText(),
    });
  }

  report.hydrationErrors = [];
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  console.log(JSON.stringify(report, null, 2));
  await context.close();
  await browser.close();
}

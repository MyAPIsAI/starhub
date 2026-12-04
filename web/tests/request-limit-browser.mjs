import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import net from "node:net";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const vite = await createServer({ server: { host: "127.0.0.1", port, strictPort: true }, logLevel: "error" });
await vite.listen();
const browser = await chromium.launch({ channel: "chrome", headless: true });
await mkdir("test-results/request-limits", { recursive: true });
try {
  for (const [language, width, admissionLabel, httpLabel] of [
    ["zh", 1440, "准入结果", "HTTP 状态"],
    ["en", 390, "Admission outcome", "HTTP status"],
    ["ar", 390, "نتيجة القبول", "حالة HTTP"],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((lang) => localStorage.setItem("xy-language", lang), language);
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!path.startsWith("/api/")) return route.continue();
      let data = {};
      if (path === "/api/user/self") data = { id: 7, role: 100, username: "fixture", group: "default", status: 1, language, quota: 1000, used_quota: 0, request_count: 0 };
      else if (path === "/api/public/region") data = { id: "fixture", default_language: language, supported_languages: ["zh", "en", "ar"], feature_flags: {}, timezone: "UTC" };
      else if (path === "/api/status") data = { resource_provider_mode: false };
      else if (path === "/api/wallet/v2") data = { schema: "wallet_v2", user_id: 7, amount_unit: "usd_nano", balance_nano: "0", reserved_nano: "0", total_nano: "0", spent_nano: "0", revision: 0, api_quota_linked: true, simulation_conversion_available: false };
      else if (path === "/api/token") data = { items: [], total: 0, page: 1, page_size: 20 };
      else if (path === "/api/log") data = {
        filtering_supported: true, items: [], total: 0, page: 1, page_size: 20,
        summary: { observed_requests: 1655, rejected_requests: 219, upstream_attempts: 1450, historical_requests: 1, success_count: 1432, failed_count: 224, cancelled_count: 0, client_429_count: 219, account_concurrency_rejected: 219, replica_concurrency_rejected: 0, upstream_429_attempts: 13, retried_success_requests: 10, unlogged_requests: 7 },
      };
      else if (path.includes("usage")) data = { items: [], by_model: [], by_token: [] };
      else data = [];
      await route.fulfill({ json: { success: true, data } });
    });
    const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
    await page.goto(`${base}/console/requests?range=all`);
    try { await page.getByLabel(admissionLabel, { exact: true }).waitFor({ timeout: 15000 }); }
    catch (error) { console.log("Browser state", page.url(), errors, (await page.locator("body").innerText()).slice(0, 1800)); throw error; }
    await Promise.all([
      page.waitForResponse((response) => response.url().includes("/api/log?") && new URL(response.url()).searchParams.get("admission") === "rejected"),
      page.getByLabel(admissionLabel, { exact: true }).selectOption("rejected"),
    ]);
    await Promise.all([
      page.waitForResponse((response) => response.url().includes("/api/log?") && new URL(response.url()).searchParams.get("http_status") === "429"),
      page.getByLabel(httpLabel, { exact: true }).selectOption("429"),
    ]);
    await page.getByText(/219/).first().waitFor();
    assert.equal(await page.getByLabel(admissionLabel, { exact: true }).inputValue(), "rejected");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: `test-results/request-limits/${language}-${width}.png`, fullPage: true });
    const accessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    assert.deepEqual(accessibility.violations.filter((violation) => ["serious", "critical"].includes(violation.impact)).map((violation) => violation.id), []);
    assert.deepEqual(errors, []);
    console.log(`PASS request limit diagnostics ${language} ${width}`);
    await context.close();
  }
} finally {
  await browser.close();
  await vite.close();
}

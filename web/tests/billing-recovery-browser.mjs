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
await mkdir("test-results/billing-recovery", { recursive: true });
try {
  for (const language of ["zh", "en", "ar"]) for (const width of [1440, 390]) for (const state of ["recovered", "pending", "unknown"]) {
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
        filtering_supported: true, items: [{ id: 42, user_id: 7, token_id: 1, token_name: "fixture", channel_id: 1, model: "glm-5.2", request_id: "fixture-request", status: 2, http_status: 500, error_code: "settlement_failed", failure_stage: "billing", error_message: "Settlement failed", quota: 0, unfunded_quota: 0, prompt_tokens: 0, completion_tokens: 0, used_channels: "1", duration_ms: 300, created_at: Math.floor(Date.now()/1000), billing_recovery_status: state, billing_recovery_completed_at: state === "recovered" ? 1796383000 : 0 }], total: 1, page: 1, page_size: 20,
        summary: { observed_requests: 1655, rejected_requests: 219, upstream_attempts: 1450, historical_requests: 1, success_count: 1432, failed_count: 224, cancelled_count: 0, client_429_count: 219, account_concurrency_rejected: 219, replica_concurrency_rejected: 0, upstream_429_attempts: 13, retried_success_requests: 10, unlogged_requests: 7 },
      };
      else if (path.includes("usage")) data = { items: [], by_model: [], by_token: [] };
      else data = [];
      await route.fulfill({ json: { success: true, data } });
    });
    const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
    await page.goto(`${base}/console/requests?range=all`);
    const opener = page.locator('.request-trace-button').first();
    await opener.waitFor(); await opener.focus(); await page.keyboard.press('Enter');
    const recovery = page.locator(`[data-billing-recovery="${state}"]`);
    await recovery.waitFor();
    await page.waitForFunction(() => { const box = document.querySelector('[data-billing-recovery] dd')?.getBoundingClientRect(); return box && box.left >= 0 && box.right <= innerWidth + 1; });
    const bounds = await recovery.locator('dd').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    assert.ok((await page.getByRole('dialog').innerText()).includes('settlement_failed'));
    assert.ok((await page.getByRole('dialog').innerText()).includes('500'));
    assert.equal(await page.locator('.request-charge span').innerText(), {zh:'原记录金额',en:'Original recorded amount',ar:'المبلغ المسجل أصلاً'}[language]);
    assert.equal(await recovery.locator('time').count(), state === 'recovered' ? 1 : 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: `test-results/billing-recovery/${language}-${width}-${state}.png`, fullPage: true });
    const accessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    assert.deepEqual(accessibility.violations.filter((violation) => ["serious", "critical"].includes(violation.impact)).map((violation) => violation.id), []);
    assert.deepEqual(errors, []);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.ok(await opener.evaluate(el => el === document.activeElement));
    console.log(`PASS billing recovery ${language} ${width} ${state}`);
    await context.close();
  }
} finally {
  await browser.close();
  await vite.close();
}

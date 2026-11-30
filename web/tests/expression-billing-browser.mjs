import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { createServer } from "vite";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const web = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-billing-ui-"));
const vite = await createServer({
  root: web,
  cacheDir: path.join(temp, "vite-cache"),
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
await vite.listen();
const browser = await chromium.launch({ channel: "chrome", headless: true });
const base = "http://127.0.0.1:" + vite.httpServer.address().port;
async function open(mode, language = "zh", theme = "light") {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await context.addInitScript(
    (language) => localStorage.setItem("xy-language", language),
    language,
  );
  await context.addInitScript(
    (theme) => localStorage.setItem("xy-theme", theme),
    theme,
  );
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let calls = 0;
  const payloads = [];
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (!p.startsWith("/api/")) return route.continue();
    let data = [],
      status = 200;
    if (p === "/api/user/self")
      data = {
        id: 7,
        username: "analysis-fixture",
        role: mode === "grant" ? 100 : 1,
        group: "default",
        status: 1,
        language,
      };
    else if (p === "/api/public/region")
      data = {
        id: "fixture",
        default_language: language,
        supported_languages: ["zh", "en", "ar"],
        feature_flags: {},
        timezone: "UTC",
      };
    else if (p === "/api/user/usage")
      data =
        mode === "failed"
          ? {
              items: [
                {
                  date: "2026-11-30",
                  requests: 5,
                  quota: 0,
                  quota_nano: "0",
                  prompt_tokens: 0,
                  completion_tokens: 0,
                  success_count: 0,
                  failed_count: 5,
                },
              ],
              by_model: [
                {
                  date: "2026-11-30",
                  model: "",
                  requests: 5,
                  quota: 0,
                  quota_nano: "0",
                  prompt_tokens: 0,
                  completion_tokens: 0,
                },
              ],
            }
          : { items: [], by_model: [] };
    else if (p === "/api/log")
      data = {
        items: [
          {
            id: 1,
            user_id: 7,
            token_id: 1,
            token_name: "fixture",
            channel_id: 8,
            error_code: "pricing_expression_failed",
            error_message: "Frozen expression failed",
            model: "fixture-model",
            requested_model: "fixture-model",
            status: 2,
            created_at: Math.floor(Date.now() / 1000),
            quota: 0,
            quota_nano: "0",
            unfunded_quota: 0,
            prompt_tokens: 7,
            completion_tokens: 3,
            duration_ms: 100,
            used_channels: "8",
            request_id: "fixture-request",
            billing_details: {
              schema: "billing_details_v1",
              available: true,
              error: "pricing_expression_failed",
              expression: "prompt_tokens < 1000 ? 0.01 : 1 / 0",
              group: "qa-1127-e2e",
              mode: "expression",
              price_version: "123",
              unit: "USD",
              multipliers: { group: "1", time: "1.5", effective: "1.5" },
              charged_nano: "0",
              unfunded_nano: "0",
              reservation_id: "n2:fixture",
              window: "evening",
              timezone: "Asia/Dubai",
            },
          },
        ],
        total: 1,
        page: 1,
        page_size: 20,
        filtering_supported: true,
      };
    else if (p === "/api/wallet/v2")
      data = {
        schema: "wallet_v2",
        user_id: 7,
        amount_unit: "usd_nano",
        balance_nano: "0",
        reserved_nano: "0",
        total_nano: "0",
        spent_nano: "0",
        revision: 0,
        api_quota_linked: true,
        simulation_conversion_available: false,
      };
    else if (p === "/api/user")
      data = [
        {
          id: 2,
          username: "analysis-recipient",
          role: 1,
          status: 1,
          group: "default",
          quota: 0,
          quota_nano: "0",
          used_quota: 0,
          request_count: 0,
        },
      ];
    else if (p === "/api/wallet/adjustments") {
      calls++;
      payloads.push(route.request().postDataJSON());
      status = calls === 1 ? 503 : 409;
      data = null;
    } else if (p === "/api/audit") data = { items: [], total: 0 };
    else if (p === "/api/metrics")
      data = {
        usage: { total_requests: 0, success_count: 0, failed_count: 0 },
        channel_stats: [],
        requests: [],
        window: 100,
      };
    else if (p === "/api/plaza/models")
      data = { items: [], total: 0, page: 1, page_size: 20 };
    await route.fulfill({
      status,
      json:
        status === 200
          ? { success: true, data }
          : {
              success: false,
              message: "Injected balance conflict for analysis",
            },
    });
  });
  await page.goto(base + "/console/requests?range=all&trace=log_1");
  await page.locator("main").waitFor();
  await page.waitForTimeout(700);
  return { context, page, errors, getCalls: () => calls, payloads };
}

try {
  for (const language of ["zh", "en", "ar"])
    for (const theme of ["light", "dark"]) {
      const { context, page, errors } = await open("billing", language, theme);
      await page.getByRole("dialog").waitFor();
      const text = await page.getByRole("dialog").innerText();
      assert.ok(
        text.includes("qa-1127-e2e") &&
          text.includes("v123") &&
          text.includes("1.5") &&
          text.includes("n2:fixture"),
      );
      const message = {
        zh: "本次未扣费",
        en: "No charge was collected",
        ar: "لم تُحصّل رسوم",
      }[language];
      assert.ok(
        text.includes(message) && text.includes("prompt_tokens < 1000"),
      );
      await page.setViewportSize({ width: 390, height: 844 });
      await page
        .getByRole("alert")
        .filter({ hasText: message })
        .scrollIntoViewIfNeeded();
      await mkdir("playwright-report/expression-billing", { recursive: true });
      await page.screenshot({
        path: `playwright-report/expression-billing/billing-${language}-${theme}.png`,
        fullPage: true,
      });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(
    "PASS expression failure, no-charge refund notice, frozen expression and usage shown in three languages in light/dark themes at mobile width; fixture APIs only",
  );
} finally {
  await browser.close();
  await vite.close();
}

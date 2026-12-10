import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import net from "node:net";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
const expect = baseExpect.configure({ timeout: 20000 });

const instant = "2026-12-10T07:47:45.000Z";
const seconds = Date.parse(instant) / 1000;
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = await createServer({
  server: { host: "127.0.0.1", port },
  logLevel: "error",
});
let browser;
let checks = 0;
try {
  await server.listen();
  const base = server.resolvedUrls.local[0];
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/console-time", { recursive: true });
  for (const timezoneId of ["UTC", "Asia/Dubai", "Asia/Shanghai"])
    for (const language of ["zh", "en", "ar", "ko"])
      for (const width of [1440, 390]) {
        if (process.env.CONSOLE_TIME_SMOKE && checks >= 3) continue;
        if (
          process.env.CONSOLE_TIME_LANGUAGE &&
          language !== process.env.CONSOLE_TIME_LANGUAGE
        )
          continue;
        if (
          process.env.CONSOLE_TIME_HOST &&
          timezoneId !== process.env.CONSOLE_TIME_HOST
        )
          continue;
        console.log("START", timezoneId, language, width);
        const context = await browser.newContext({
          timezoneId,
          viewport: { width, height: 960 },
          reducedMotion: "reduce",
        });
        await context.addInitScript(
          ({ language, theme }) => {
            localStorage.setItem("xy-language", language);
            localStorage.setItem("xy-theme", theme);
          },
          { language, theme: process.env.CONSOLE_TIME_THEME || "light" },
        );
        const page = await context.newPage();
        const errors = [],
          logQueries = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.route("**/api/**", async (route) => {
          const url = new URL(route.request().url()),
            path = url.pathname;
          if (!path.startsWith("/api/")) return route.continue();
          let data = [];
          if (path === "/api/user/self")
            data = {
              id: 7,
              username: "timezone-fixture",
              role: 100,
              group: "default",
              status: 1,
              language,
            };
          else if (path === "/api/public/region")
            data = {
              id: "timezone-fixture",
              revision: 1,
              default_language: language,
              supported_languages: ["zh", "en", "ar", "ko"],
              feature_flags: {},
              timezone: "Asia/Dubai",
            };
          else if (path === "/api/wallet/v2")
            data = {
              schema: "wallet_v2",
              user_id: 7,
              amount_unit: "usd_nano",
              balance_nano: "100000000000",
              reserved_nano: "0",
              total_nano: "100000000000",
              spent_nano: "0",
              revision: 1,
              api_quota_linked: true,
              simulation_conversion_available: false,
            };
          else if (path === "/api/wallet")
            data = {
              user_id: 7,
              balance: 100000000000,
              balance_nano: "100000000000",
              created_at: seconds,
              updated_at: seconds,
            };
          else if (path === "/api/ledger/v2")
            data = {
              schema: "money_ledger_v2",
              user_id: 7,
              amount_unit: "usd_nano",
              page: 1,
              page_size: Number(url.searchParams.get("page_size")),
              total: 1,
              items: [
                {
                  id: 1,
                  user_id: 7,
                  sequence: 1,
                  operation_id: "timezone-credit",
                  type: "admin_credit",
                  created_at: seconds,
                  available_delta_nano: "100000000000",
                  reserved_delta_nano: "0",
                  spent_delta_nano: "0",
                  available_after_nano: "100000000000",
                  reserved_after_nano: "0",
                  spent_after_nano: "0",
                  reason: "Timezone fixture",
                  funding_source: "fixture",
                },
              ],
            };
          else if (path === "/api/recharge")
            data = [
              {
                id: 1,
                user_id: 7,
                order_number: "timezone-order",
                status: "paid",
                amount: 100000000000,
                amount_nano: 100000000000,
                amount_usd: "100.00",
                channel: "card",
                failure_reason: "",
                late_payment: false,
                created_at: instant,
                expires_at: instant,
                paid_at: instant,
                funding_source: "simulated",
                api_quota_eligible: false,
              },
            ];
          else if (path === "/api/log") {
            logQueries.push(url.searchParams);
            data = {
              filtering_supported: true,
              total: 1,
              page: 1,
              page_size: 20,
              items: [
                {
                  id: 1,
                  user_id: 7,
                  token_id: 1,
                  token_name: "fixture",
                  channel_id: 8,
                  model: "fixture-model",
                  requested_model: "fixture-model",
                  status: 2,
                  created_at: seconds,
                  quota: 0,
                  quota_nano: "12345",
                  prompt_tokens: 7,
                  completion_tokens: 3,
                  duration_ms: 100,
                  used_channels: "8",
                  request_id: "timezone-request",
                  error_code: "settlement_failed",
                  billing_recovery_status: "recovered",
                  billing_recovery_completed_at: seconds,
                },
              ],
            };
          } else if (path === "/api/metrics")
            data = {
              usage: { total_requests: 0, success_count: 0, failed_count: 0 },
              channel_stats: [],
              requests: [],
              window: 100,
            };
          else if (path === "/api/audit") data = { items: [], total: 0 };
          else if (path === "/api/wallet/v2/overview")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unused fixture endpoint" },
            });
          await route.fulfill({ json: { success: true, data } });
        });
        const verifyLayout = async () => {
          await expect(page.locator(".console-time-context")).toContainText(
            "Asia/Dubai",
          );
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth + 1,
            ),
            `${timezoneId}/${language}/${width} overflow`,
          );
          assert.deepEqual(errors, []);
          checks++;
        };
        try {
          await page.goto(`${base}console/billing`);
          await expect(
            page.locator("[data-money-ledger] time").first(),
          ).toHaveAttribute("datetime", instant);
          await expect(
            page.locator("[data-money-ledger] time").first(),
          ).toContainText("11:47:45 UTC+04:00");
          await page.locator(".bc-history-heading nav button").nth(1).click();
          await page
            .locator('.bc-filters input[type="date"]')
            .first()
            .fill("2026-12-10");
          await page
            .locator('.bc-filters input[type="date"]')
            .last()
            .fill("2026-12-10");
          await expect(page.locator(".bc-table-scroll tbody")).toContainText(
            "11:47:45 UTC+04:00",
          );
          await verifyLayout();
          if (timezoneId === "Asia/Shanghai")
            await page.screenshot({
              path: `test-results/console-time/billing-${language}-${width}-${process.env.CONSOLE_TIME_THEME || "light"}.png`,
              fullPage: true,
            });
          await page.goto(`${base}console/requests?range=all&trace=log_1`);
          await expect(
            page.locator(".request-history-table tbody"),
          ).toContainText("11:47:45 UTC+04:00");
          await expect(
            page.locator('[data-billing-recovery="recovered"] time'),
          ).toContainText("11:47:45 UTC+04:00");
          await expect(
            page.getByRole("dialog").locator("time").first(),
          ).toContainText("11:47:45 UTC+04:00");
          await verifyLayout();
          if (timezoneId === "Asia/Shanghai")
            await page.screenshot({
              path: `test-results/console-time/requests-${language}-${width}-${process.env.CONSOLE_TIME_THEME || "light"}.png`,
              fullPage: true,
            });
          await page.goto(
            `${base}console/requests?from=${seconds - 60}&until=${seconds + 60}`,
          );
          await expect(
            page.locator(".request-history-table tbody"),
          ).toContainText("11:47:45 UTC+04:00");
          await expect
            .poll(() =>
              logQueries.some(
                (query) =>
                  query.get("from") === String(seconds - 60) &&
                  query.get("until") === String(seconds + 60),
              ),
            )
            .toBe(true);
          await verifyLayout();
        } catch (error) {
          console.error(error, errors);
          console.error(
            await page
              .locator("body")
              .innerText({ timeout: 5000 })
              .catch(() => "Body unavailable"),
          );
          await page
            .screenshot({
              path: "test-results/console-time/failure.png",
              fullPage: true,
              timeout: 5000,
            })
            .catch(() => {});
          throw error;
        } finally {
          await context.close();
        }
      }
  console.log(`PASS ${checks} browser checks`);
} finally {
  await browser?.close();
  await server.close();
}

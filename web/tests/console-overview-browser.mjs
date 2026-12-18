import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
const expect = baseExpect.configure({ timeout: 15000 });
import AxeBuilder from "@axe-core/playwright";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const vite = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser;
const out = "test-results/console-overview";
try {
  await vite.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir(out, { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 911 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date("2026-12-01T08:00:00Z"));
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let failUsage = false;
      let foreignLogs = false;
      const logScopes = [];
      let failQuality = false;
      let empty = false;
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const url = new URL(route.request().url());
          const path = url.pathname;
          let data;
          if (path === "/api/user/self")
            data = {
              id: 1,
              username: "noor_labs",
              role: 100,
              status: 1,
              group: "default",
              language,
            };
          else if (path === "/api/wallet/v2")
            data = {
              schema: "wallet_v2",
              user_id: 1,
              amount_unit: "usd_nano",
              balance_nano: "128400000000",
              reserved_nano: "0",
              total_nano: "128400000000",
              spent_nano: "0",
              revision: 1,
              api_quota_linked: true,
              simulation_conversion_available: false,
            };
          else if (path === "/api/token/owned")
            data = empty
              ? []
              : [
                  {
                    id: 1,
                    name: "Content generation",
                    user_id: 1,
                    management_schema: "owned_token_v1",
                    management_revision: "b".repeat(64),
                    key: "sk-fixture-masked",
                    status: 1,
                    expired_time: -1,
                    unlimited_quota: false,
                    group: "default",
                    used_quota: 930000,
                    remain_quota: 70000,
                    pending_quota: 0,
                    quota_period: "never",
                  },
                  {
                    id: 2,
                    name: "Expired fixture",
                    user_id: 1,
                    management_schema: "owned_token_v1",
                    management_revision: "c".repeat(64),
                    key: "sk-fixture-masked",
                    status: 1,
                    expired_time: 1794000000,
                    unlimited_quota: true,
                    group: "default",
                    used_quota: 0,
                    remain_quota: 0,
                    pending_quota: 0,
                  },
                ];
          else if (path === "/api/token/owned-choices")
            data = {
              schema: "owned_token_choices_v1",
              guarded_actions: true,
              user_id: 1,
              revision: "a".repeat(64),
              choices: [
                {
                  group: "default",
                  model: "fixture-model",
                  protocols: ["OpenAI"],
                },
              ],
              groups: [{ group: "default", ratio: 1, state: "available" }],
            };
          else if (path === "/api/user/usage-report") {
            if (failUsage)
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture failure" },
              });
            data = {
              from: Number(url.searchParams.get("from")),
              until: Number(url.searchParams.get("until")),
              timezone: "UTC",
              time_basis: "created_at",
              dimension: url.searchParams.get("dimension"),
              rows: empty
                ? []
                : [
                    {
                      value:
                        url.searchParams.get("dimension") === "model"
                          ? "fixture-model-1"
                          : url.searchParams.get("dimension") === "day_token"
                            ? "2026-11-30/1"
                            : "2026-11-30",
                      requests: 100,
                      amount_nano: "7000000000",
                    },
                    {
                      value:
                        url.searchParams.get("dimension") === "model"
                          ? "fixture-model-2"
                          : url.searchParams.get("dimension") === "day_token"
                            ? "2026-12-01/2"
                            : "2026-12-01",
                      requests: 10,
                      amount_nano: "1234567890",
                    },
                  ],
            };
          } else if (path === "/api/user/quality-report") {
            if (failQuality)
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture failure" },
              });
            data = {
              from: Number(url.searchParams.get("from")),
              until: Number(url.searchParams.get("until")),
              rows: empty
                ? []
                : [
                    {
                      group: "default",
                      model: "fixture-model",
                      requests: 100,
                      success: 95,
                      success_state: "pass",
                      duration_state: "pass",
                    },
                  ],
            };
          } else if (path === "/api/log") {
            if (url.searchParams.get("page_size") === "7")
              logScopes.push(url.searchParams.get("scope"));
            const variants = [
              {
                model: "claude-sonnet-4-20250514",
                actual_model: "claude-sonnet-4-20250514",
                actual_vendor: "Anthropic",
                request_group: "ultra",
                status: 1,
              },
              {
                model: "kimi-k2",
                actual_model: "",
                request_group: "partner-custom",
                status: 2,
                error_code: "key_expired",
              },
              {
                model: "deepseek-chat",
                actual_model: "deepseek-chat",
                requested_model: "myapis-auto",
                request_group: "pro",
                status: 1,
              },
              {
                model: "text-embedding-3-small",
                request_group: "standard",
                status: 1,
              },
              { model: "claude-3-5-haiku-20241022", status: 3 },
              { model: "qwen-plus", request_group: "default", status: 1 },
              {
                model: "glm-5.2",
                request_group: "lite",
                status: 2,
                error_code: "key_quota_exceeded",
              },
            ];
            data = {
              items: empty
                ? []
                : variants.map((variant, index) => ({
                    id: 7 + index,
                    user_id: foreignLogs ? 999 : 1,
                    token_id: 1,
                    token_name: "Content generation",
                    channel_id: 1,
                    created_at: 1796112000 - index * 60,
                    quota: 500,
                    quota_nano: index === 3 ? "1" : "1000000",
                    unfunded_quota: 0,
                    prompt_tokens: 10,
                    completion_tokens: 20,
                    duration_ms: 500,
                    used_channels: "1",
                    ...variant,
                  })),
              total: empty ? 0 : 7,
              page: 1,
              page_size: Number(url.searchParams.get("page_size")),
            };
          } else if (path === "/api/status/overview")
            data = { state: "operational", models: [] };
          else
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          return route.fulfill({ json: { success: true, data } });
        },
      );
      await page.goto(`http://127.0.0.1:${port}/console`, {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      });
      await expect(
        page.locator('[data-overview-metric="month"] > strong'),
      ).toHaveText("$1.2346");
      await expect(
        page.locator('[data-overview-metric="today"] > strong'),
      ).toHaveText("10");
      await expect(
        page.locator('[data-overview-metric="success"] > strong'),
      ).toHaveText("95.00%");
      await expect(page.locator(".overview-wallet > strong")).toHaveText(
        "$128.40",
      );
      await expect(page.locator(".overview-count")).toHaveText("2");
      await expect(page.locator(".overview-model-cost-row")).toHaveCount(2);
      await expect(page.locator(".overview-heading h1")).toContainText(
        "noor_labs",
      );
      await expect(page.locator(".overview-heading p")).toContainText("UTC");
      assert.equal(await page.locator(".overview-wallet").count(), 1);
      if (width === 1920) {
        const rects = await page
          .locator(".console-overview-metrics > section")
          .evaluateAll((items) =>
            items.map((item) => {
              const r = item.getBoundingClientRect();
              return { x: r.x, y: r.y, w: r.width };
            }),
          );
        await page.screenshot({ path: `${out}/${language}-${width}.png` });
        assert.ok(
          Math.max(...rects.map((r) => r.y)) -
            Math.min(...rects.map((r) => r.y)) <
            2,
          JSON.stringify(rects),
        );
        const trend = await page.locator(".overview-trend").boundingBox();
        const side = await page.locator(".overview-side").boundingBox();
        assert.ok(Math.abs(trend.y - side.y) <= 1);
        assert.ok(Math.abs(trend.width / side.width - 3) < 0.2);
        assert.ok(rects.every((r) => Math.abs(r.w - side.width) < 1));
      }
      await page.screenshot({ path: `${out}/${language}-${width}.png` });
      await expect(
        page.locator(".overview-recent tbody a").first(),
      ).toHaveAttribute("href", "/console/usage/logs?trace=log_7");
      await expect(page.locator(".overview-recent tbody tr")).toHaveCount(7);
      await expect(page.locator(".overview-recent th")).toHaveCount(6);
      await expect(page.locator(".overview-auto-badge")).toHaveCount(1);
      await expect(page.locator(".overview-group-unknown")).toHaveCount(1);
      await expect(
        page.locator(".overview-result.is-error").first(),
      ).toHaveText("key_expired");
      assert.ok(
        logScopes.length && logScopes.every((scope) => scope === "mine"),
      );
      await expect(page.locator(".overview-shortcut-card")).toHaveCount(4);
      assert.deepEqual(
        await page
          .locator(".overview-shortcut-grid a")
          .evaluateAll((items) =>
            items.map((item) => item.getAttribute("href")),
          ),
        ["/console/keys", "/console/usage", "/docs"],
      );
      if (width === 1920) {
        const recent = await page.locator(".overview-recent").boundingBox();
        const costs = await page.locator(".overview-model-cost").boundingBox();
        assert.ok(Math.abs(recent.height - costs.height) < 1);
        const shortcuts = await page
          .locator(".overview-shortcut-card")
          .evaluateAll((items) =>
            items.map((item) => item.getBoundingClientRect().y),
          );
        assert.equal(new Set(shortcuts).size, 1);
      }
      if (language === "zh" && width === 1920) {
        await page.locator(".overview-shortcut-grid").scrollIntoViewIfNeeded();
        assert.equal((await page.locator(".xy-topbar").boundingBox()).y, 0);
        await page.screenshot({ path: `${out}/zh-1920-lower.png` });
        await page.locator(".overview-heading").scrollIntoViewIfNeeded();
      }
      if (width === 390) {
        const table = page.locator(".overview-table-scroll");
        await table.scrollIntoViewIfNeeded();
        await table.focus();
        const before = await table.evaluate((element) => element.scrollLeft);
        await page.keyboard.press(
          language === "ar" ? "ArrowLeft" : "ArrowRight",
        );
        await expect
          .poll(() => table.evaluate((element) => element.scrollLeft))
          .not.toBe(before);
        if (["zh", "ar"].includes(language)) {
          await page.screenshot({ path: `${out}/${language}-390-recent.png` });
          await page
            .locator(".overview-shortcut-grid")
            .scrollIntoViewIfNeeded();
          await page.screenshot({ path: `${out}/${language}-390-lower.png` });
        }
      }
      const a11y = await new AxeBuilder({ page })
        .include(".console-overview")
        .analyze();
      assert.deepEqual(
        a11y.violations.map(({ id, nodes }) => ({
          id,
          targets: nodes.map(({ target }) => target),
        })),
        [],
      );
      await page
        .locator('.overview-segments button[aria-pressed="false"]')
        .first()
        .click();
      await expect(
        page.locator(".overview-segments button[aria-pressed=true]").first(),
      ).toContainText("30");
      await page
        .locator(".overview-segments")
        .last()
        .locator("button")
        .last()
        .focus();
      await page.keyboard.press("Enter");
      await expect(
        page.locator(".overview-segments").last().locator("button").last(),
      ).toHaveAttribute("aria-pressed", "true");
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.locator(".overview-shortcut-copy").focus();
      await page.keyboard.press("Enter");
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        `http://127.0.0.1:${port}/v1`,
      );

      await expect(page.locator(".overview-actions a")).toHaveAttribute(
        "href",
        "/console/playground",
      );
      await expect(page.locator(".overview-endpoint a")).toHaveAttribute(
        "href",
        "/console/connect",
      );
      await page.locator(".overview-actions button").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page
        .locator(".overview-recent tbody tr")
        .last()
        .locator("td")
        .first()
        .click();
      await page.waitForURL("**/console/usage/logs?trace=log_13");
      await page.goBack();
      await expect(page.locator(".overview-recent tbody tr")).toHaveCount(7);
      if (language === "zh") {
        failUsage = true;
        failQuality = true;
        await page.reload();
        await expect(
          page.locator(".overview-chart [role=alert]"),
        ).toBeVisible();
        await expect(
          page.locator('[data-overview-metric="month"] > strong'),
        ).toHaveText("—");
        await expect(
          page.locator('[data-overview-metric="success"] > strong'),
        ).toHaveText("—");
        assert.equal(
          await page.locator(".overview-chart .recharts-wrapper").count(),
          0,
        );
        failUsage = false;
        failQuality = false;
        empty = true;
        await page.locator(".overview-chart [role=alert] button").click();
        await expect(
          page.locator('[data-overview-metric="month"] > strong'),
        ).toHaveText("$0.00");
        await expect(page.locator(".overview-chart-empty")).toBeVisible();
        await page.reload();
        await expect(
          page.locator('[data-overview-metric="success"] > strong'),
        ).toHaveText("暂无有效样本");
        await expect(page.locator(".overview-count")).toHaveText("0");
        foreignLogs = true;
        empty = false;
        await page.reload();
        await expect(
          page.locator(".overview-recent .overview-empty"),
        ).toHaveText("读取失败");
        await expect(page.locator(".overview-recent tbody tr")).toHaveCount(0);
      }
      assert.deepEqual(errors, []);
      console.log(
        `${language}/${width}: layout, metrics, controls, accessibility and navigation passed`,
      );
      await context.close();
    }
} finally {
  await browser?.close();
  await vite.close();
}

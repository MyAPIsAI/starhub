import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.REQUEST_CODE_OUTPUT ?? "test-results/keys-request-code-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(60_000);
    return page;
  },
};
const report = [],
  writes = [];
const owner = 7;
const dates = Array.from({ length: 30 }, (_, index) =>
  new Date(Date.UTC(2026, 10, 18 + index)).toISOString().slice(0, 10),
);
const labels = {
  zh: ["近 7 天调用", "近 7 天消费"],
  en: ["7-day requests", "7-day spending"],
  ar: ["طلبات 7 أيام", "إنفاق 7 أيام"],
  ko: ["7-day requests", "7-day spending"],
};
async function checkA11y(page, selector) {
  const result = await new AxeBuilder({ page }).include(selector).analyze();
  assert.deepEqual(
    result.violations
      .filter((item) => ["serious", "critical"].includes(item.impact))
      .map((item) => ({
        id: item.id,
        nodes: item.nodes.map((node) => ({
          target: node.target,
          summary: node.failureSummary,
        })),
      })),
    [],
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
}
try {
  for (const language of (
    process.env.REQUEST_CODE_LANGUAGES ?? "zh,en,ar,ko"
  ).split(",")) {
    for (const width of (process.env.REQUEST_CODE_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const page = await openBuild(
        adapter,
        current,
        language,
        100,
        width === 390 ? "dark" : "light",
      );
      page.setDefaultTimeout(20_000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => {
        let copied = "";
        Object.defineProperty(navigator, "clipboard", {
          value: {
            writeText: async (value) => {
              copied = value;
            },
            readText: async () => copied,
          },
        });
      });
      let failUsage = false,
        zeroUsage = false;
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          path = new URL(request.url()).pathname;
        if (request.method() !== "GET") {
          writes.push({ method: request.method(), path });
          return route.abort();
        }
        let data;
        if (path === "/api/token/owned") {
          data = [1, 2, 3].map((id) => ({
            id,
            user_id: owner,
            name: ["66", "1666", "3234"][id - 1],
            key: "sk-fixture****000" + id,
            status: 1,
            group: "default",
            expired_time: -1,
            remain_quota: 25_000_000,
            used_quota: 100_000,
            pending_quota: 0,
            remain_quota_nano: "50000000000",
            used_quota_nano: "226100000",
            pending_quota_nano: "0",
            unlimited_quota: id !== 1,
            quota_period: "never",
            model_limits: "gpt-4.1",
            created_at: 1,
            management_schema: "owned_token_v1",
            management_revision: "a".repeat(64),
          }));
        } else if (path === "/api/token/owned-choices") {
          data = {
            schema: "owned_token_choices_v1",
            guarded_actions: true,
            user_id: owner,
            revision: "b".repeat(64),
            choices: [
              {
                group: "default",
                model: "gpt-4.1",
                protocols: ["OpenAI", "Anthropic", "Responses", "Gemini"],
              },
            ],
            groups: [{ group: "default", ratio: 1, state: "available" }],
          };
        } else if (/^\/api\/token\/\d+\/usage$/.test(path)) {
          const id = Number(path.split("/")[3]);
          if (id === 1 && failUsage)
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          data = {
            schema: "token_usage_v1",
            user_id: owner,
            token_id: id,
            days: 30,
            observed_at: 1797490800,
            current: {
              period: "never",
              timezone: "UTC",
              period_id: 0,
              start: 0,
              end: 0,
              used_quota: 500000,
              reserved_quota: 0,
              quota_limit: null,
              remaining_quota: null,
              lifetime_used_quota: 500000,
            },
            trend: dates.map((date, index) => ({
              date,
              requests:
                zeroUsage && id === 3
                  ? 0
                  : index < 23
                    ? 1000
                    : index === 29
                      ? [199, 5, 16][id - 1]
                      : 0,
              quota: 0,
              quota_nano:
                zeroUsage && id === 3
                  ? "0"
                  : index < 23
                    ? "1000000000"
                    : index === 29
                      ? "226100000"
                      : "0",
              unfunded_quota: 0,
              prompt_tokens: 0,
              completion_tokens: 0,
              success_count: 0,
              failed_count: 0,
            })),
            models: [],
            periods: [],
            model_page: 1,
            model_total: 0,
            period_page: 1,
            period_total: 0,
            page_size: 20,
          };
        } else if (/^\/api\/playground\/\d+\/status$/.test(path)) {
          data = {
            user_id: owner,
            token_id: Number(path.split("/")[3]),
            unlocked: true,
          };
        } else return route.fallback();
        return route.fulfill({ json: { success: true, data } });
      });
      await page.setViewportSize({ width, height: 911 });
      await page.goto("https://alignment.test/console/keys");
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        width === 390 ? "dark" : "light",
      );
      const row = (id) => page.locator('[data-key-id="' + id + '"]');
      const counts = page.locator(".key-metric-toggle button").first();
      const spending = page.locator(".key-metric-toggle button").last();
      await counts.click();
      await expect(counts).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".key-list-table th").nth(2)).toHaveText(
        labels[language][0],
      );
      for (const [id, total] of [
        [1, "199"],
        [2, "5"],
        [3, "16"],
      ]) {
        await row(id).locator(".key-list-recent").scrollIntoViewIfNeeded();
        await expect(row(id).locator(".key-recent-open bdi")).toHaveText(total);
        await expect(row(id).locator(".key-recent-bars")).toHaveCount(0);
      }
      if (width === 1920) {
        const layout = await page
          .locator(".key-list-table")
          .evaluate((table) => ({
            width: table.getBoundingClientRect().width,
            calls: table
              .querySelector("th:nth-child(3)")
              .getBoundingClientRect().width,
            padding: getComputedStyle(table.parentElement).paddingInlineStart,
          }));
        assert.ok(Math.abs(layout.calls / layout.width - 0.125) < 0.005);
        assert.equal(layout.padding, "0px");
      }
      await checkA11y(page, ".key-manager");
      await page.screenshot({
        path: output + "/keys-" + language + "-" + width + ".png",
        fullPage: true,
      });
      await spending.click();
      await expect(page.locator(".key-list-table th").nth(2)).toHaveText(
        labels[language][1],
      );
      await expect(row(1).locator(".key-recent-open bdi")).toContainText("$");
      await counts.click();
      if (language === "zh" && width === 1920) {
        await row(1).locator(".key-recent-open").click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.keyboard.press("Escape");
        failUsage = true;
        zeroUsage = true;
        await page.reload();
        await counts.click();
        await expect(
          row(1).locator('[data-key-recent-state="error"]'),
        ).toBeVisible();
        await expect(row(1).locator(".key-recent-open")).toHaveCount(0);
        await expect(row(3).locator(".key-recent-open bdi")).toHaveText("0");
        failUsage = false;
        await row(1).locator(".key-recent-retry").click();
        await expect(row(1).locator(".key-recent-open bdi")).toHaveText("199");
      }
      const tableGeometry = await page
        .locator(".key-list-table")
        .evaluate((table) => {
          const data = (el) => ({
            tag: el.tagName,
            display: getComputedStyle(el).display,
            position: getComputedStyle(el).position,
            width: el.getBoundingClientRect().width,
            height: el.getBoundingClientRect().height,
          });
          return {
            table: data(table),
            head: data(table.querySelector("thead")),
            row: data(table.querySelector("tbody tr")),
            cells: [...table.querySelectorAll("tbody tr:first-child > td")].map(
              data,
            ),
          };
        });
      assert.equal(tableGeometry.row.display, "table-row");
      assert.equal(tableGeometry.head.position, "static");
      assert.ok(
        tableGeometry.cells.every((cell) => cell.display === "table-cell"),
      );
      report.push({
        page: "keys",
        tableGeometry,
        language,
        width,
        checked: "counts, headers, spending, a11y",
      });
      await writeFile(
        output + "/report.json",
        JSON.stringify({ report, writes }, null, 2),
      );

      await page.goto(
        "https://alignment.test/console/playground?key=1&model=gpt-4.1",
      );
      await page.locator("#verify-prompt").waitFor();
      const settings = page.locator(".playground-settings-toggle");
      if (await settings.isVisible()) await settings.click();
      await page.locator("#verify-system").fill("Be precise.");
      await page.locator("#verify-stream").check();
      const message =
        "中文 'quotes' \"double\"\n</code><img src=x onerror=window.__unsafe=true>";
      await page.locator("#verify-prompt").fill(message);
      if (await settings.isVisible()) await settings.click();
      await page.locator("#playground-code-tab").click();
      await expect(page.locator(".request-code-panel pre")).toHaveCSS(
        "font-size",
        "12px",
      );
      await page.screenshot({
        path: output + "/code-initial-" + language + "-" + width + ".png",
        fullPage: true,
      });
      const tabs = page.locator(".request-code-languages [role=tab]");
      await expect(tabs).toHaveCount(4);
      for (const index of [0, 1, 2, 3]) {
        await tabs.nth(index).click();
        const value = await page.locator(".request-code-panel pre").innerText();
        if (index === 3) {
          const body = JSON.parse(value);
          assert.equal(body.messages.at(-1).content, message);
          assert.equal(body.messages[0].content, "Be precise.");
          assert.equal(body.stream, true);
        } else {
          assert.ok(value.includes("MYAPIS_API_KEY"));
          assert.ok(!value.includes("sk-fixture"));
        }
        await page.locator("[data-copy-request]").click();
        assert.equal(
          await page.evaluate(() => navigator.clipboard.readText()),
          value,
        );
        await checkA11y(page, "#playground-code-panel");
      }
      await expect(page.locator(".request-code-panel img")).toHaveCount(0);
      assert.equal(await page.evaluate(() => !!window.__unsafe), false);
      await tabs.first().focus();
      await page.keyboard.press("End");
      await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Home");
      await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
      await page.screenshot({
        path: output + "/code-" + language + "-" + width + ".png",
        fullPage: true,
      });
      if (language === "zh" && width === 1920) {
        for (const protocol of ["Anthropic", "Responses", "Gemini"]) {
          await page.locator("#verify-protocol").selectOption(protocol);
          await tabs.nth(3).click();
          const body = JSON.parse(
            await page.locator(".request-code-panel pre").innerText(),
          );
          if (protocol === "Anthropic") {
            assert.equal(body.system, "Be precise.");
            assert.equal(body.messages.length, 1);
          } else if (protocol === "Responses") {
            assert.equal(body.input.at(-1).content, message);
            assert.ok("max_output_tokens" in body);
          } else assert.equal(body.contents[0].parts[0].text, message);
        }
        await page.locator("#verify-protocol").selectOption("OpenAI");
        const large = "L".repeat(51_000);
        await page.locator("#verify-prompt").fill(large);
        assert.equal(
          JSON.parse(
            await page.locator(".request-code-panel pre").innerText(),
          ).messages.at(-1).content,
          large,
        );
        await expect(page.locator(".request-code-panel code span")).toHaveCount(
          0,
        );
      }
      assert.deepEqual(errors, []);
      report.push({
        page: "request-code",
        language,
        width,
        checked: "four formats, clipboard, keyboard, a11y",
      });
      assert.deepEqual(writes, []);
      await writeFile(
        output + "/report.json",
        JSON.stringify({ report, writes }, null, 2),
      );
      console.log("PASS keys and request code " + language + " " + width);
      await page.context().close();
    }
  }
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await browser.close();
}

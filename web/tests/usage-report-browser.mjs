import assert from "node:assert/strict";
import net from "node:net";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const base = `http://127.0.0.1:${port}`;
  await mkdir("test-results/usage-report", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const errors = [],
        calls = [];
      let mode = "data";
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        (route) => {
          const url = new URL(route.request().url()),
            path = url.pathname,
            search = url.searchParams;
          calls.push(url);
          let data;
          if (path === "/api/user/self")
            data = {
              id: 1,
              username: "fixture",
              role: 100,
              group: "default",
              status: 1,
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
          else if (path === "/api/user/usage-report") {
            if (mode === "error")
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture unavailable" },
              });
            const dimension = search.get("dimension");
            const values = {
              token: "5",
              model: "gpt-4.1",
              group: "historical-group",
              vendor: "openai",
              call_type: "chat",
              request_mode: "stream",
              day: "2026-11-29",
              hour: "2026-11-29T01:00:00Z",
            };
            const row = {
              value: values[dimension],
              requests: 3,
              success: 1,
              failed: 1,
              cancelled: 1,
              input_tokens: "9007199254740993",
              output_tokens: "2",
              amount_nano: "2001",
              unfunded_nano: "1",
            };
            const zero = {
              value: "",
              requests: 0,
              success: 0,
              failed: 0,
              cancelled: 0,
              input_tokens: "0",
              output_tokens: "0",
              amount_nano: "0",
              unfunded_nano: "0",
            };
            data = {
              from:
                Number(search.get("from")) + (mode === "wrong-scope" ? 1 : 0),
              until: Number(search.get("until")),
              dimension,
              timezone: "UTC",
              time_basis: "created_at",
              rows: mode === "empty" ? [] : [row],
              total: mode === "empty" ? zero : { ...row, value: "" },
            };
          } else if (path === "/api/user/quality-report")
            data = {
              from: Number(search.get("from")),
              until: Number(search.get("until")),
              rows:
                mode === "empty"
                  ? []
                  : [
                      {
                        requests: 2,
                        success: 1,
                        success_state: "insufficient",
                        duration_state: "insufficient",
                      },
                    ],
            };
          else if (path === "/api/log")
            data = {
              filtering_supported: true,
              items: [],
              total: 0,
              page: 1,
              page_size: 20,
            };
          else
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          return route.fulfill({ json: { success: true, data } });
        },
      );
      const source =
        base +
        "/console/usage?from=1795900000&until=1796072800&group=historical-group&vendor=openai&status=failed&query=trace";
      await page.goto(source);
      await page.locator(".usage-report table tbody tr").waitFor();
      await expect(page.locator(".usage-report-summary")).toContainText(
        "50.00%",
      );
      assert.ok(
        (await page.locator(".usage-report table").innerText())
          .replace(/[^0-9]/g, "")
          .includes("9007199254740993"),
      );
      assert.equal(await page.locator("main > .workspace-tabs").count(), 0);
      await expect(
        page.locator(".usage-heading + .workspace-tabs"),
      ).toBeVisible();
      await page.locator(".usage-ranking").nth(1).getByRole("button").focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/actual_model=gpt-4.1/);
      await expect(page.locator('[data-usage-filter="model"]')).toHaveValue(
        "gpt-4.1",
      );
      await expect(page.locator(".usage-exact-filters")).toContainText(
        "gpt-4.1",
      );
      const summary = page.locator(".usage-report-summary > div");
      if (width === 1920) {
        assert.equal(
          Math.round((await summary.nth(0).boundingBox()).y),
          Math.round((await summary.nth(3).boundingBox()).y),
        );
        const rank = page.locator(".usage-ranking");
        assert.equal(
          Math.round((await rank.nth(0).boundingBox()).y),
          Math.round((await rank.nth(1).boundingBox()).y),
        );
      }
      await page.locator("[data-usage-dimension]").selectOption("group");
      await expect(page.locator(".usage-report table tbody")).toContainText(
        "historical-group",
      );
      const rowHref = new URL(
        await page.locator(".usage-report table tbody a").getAttribute("href"),
        base,
      );
      assert.equal(rowHref.searchParams.get("exact_group"), "historical-group");
      assert.equal(rowHref.searchParams.has("group"), false);
      assert.equal(rowHref.searchParams.get("scope"), "mine");
      await page.locator(".usage-more-filters summary").click();
      await page.locator("[data-usage-unit]").selectOption("input_tokens");
      await page.locator(".usage-more-filters summary").click();
      await page.locator(".usage-chart-data summary").click();
      assert.ok(
        (await page.locator(".usage-chart-data").innerText())
          .replace(/[^0-9]/g, "")
          .includes("9007199254740993"),
      );
      await page.locator(".usage-chart-data summary").click();
      const csv = await page
        .locator('.usage-heading a[href$="format=csv"]')
        .getAttribute("href");
      for (const fragment of [
        "from=1795900000",
        "until=1796072800",
        "group=historical-group",
        "vendor=openai",
        "status=failed",
        "query=trace",
        "dimension=group",
      ])
        assert.ok(csv.includes(fragment));
      await page.locator(".usage-more-filters summary").click();
      await page
        .locator('[data-usage-filter="request_mode"]')
        .selectOption("stream");
      await expect(page).toHaveURL(/request_mode=stream/);
      await expect(page.locator(".usage-report table tbody")).toContainText(
        "historical-group",
      );
      await page.locator("[data-usage-unit]").selectOption("amount_nano");
      await page.locator(".usage-more-filters summary").click();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `test-results/usage-report/${language}-${width}.png`,
        fullPage: true,
      });
      const axe = await new AxeBuilder({ page })
        .include(".usage-dashboard")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((item) =>
          ["serious", "critical"].includes(item.impact),
        ),
        [],
      );
      const request = page.waitForRequest(
        (req) =>
          new URL(req.url()).pathname === "/api/log" &&
          new URL(req.url()).searchParams.get("scope") === "mine",
      );
      await page.locator('.usage-footnotes a[href^="/console"]').click();
      const details = new URL((await request).url());
      for (const key of [
        "from",
        "until",
        "group",
        "vendor",
        "status",
        "query",
        "request_mode",
      ])
        assert.equal(
          details.searchParams.get(key),
          new URL(source).searchParams.get(key) ?? "stream",
        );
      await page.locator(".request-report-scope").waitFor();
      const detailsCSV = await page
        .locator("[data-report-export]")
        .getAttribute("href");
      assert.ok(
        detailsCSV.includes("from=1795900000") &&
          detailsCSV.includes("format=requests_csv"),
      );
      mode = "empty";
      await page.goto(base + "/console/usage");
      await expect(page.locator(".usage-breakdown-empty button")).toBeVisible();
      await expect(page.locator(".usage-report-summary")).toContainText(
        "$0.0000",
      );
      await expect(page.locator(".usage-heading button")).toBeDisabled();
      await page.screenshot({
        path: `test-results/usage-report/${language}-${width}-empty.png`,
        fullPage: true,
      });
      await page.locator(".usage-breakdown-empty button").click();
      const resetURL = new URL(page.url());
      assert.equal(
        Number(resetURL.searchParams.get("until")) -
          Number(resetURL.searchParams.get("from")),
        30 * 86400,
      );
      mode = "wrong-scope";
      await page.goto(source);
      await expect(
        page.locator(".usage-dashboard > [role=alert]"),
      ).toBeVisible();
      await expect(page.locator(".usage-report table tbody tr")).toHaveCount(0);
      mode = "error";
      await page.goto(source);
      await expect(
        page.locator(".usage-dashboard > [role=alert]"),
      ).toBeVisible();
      mode = "data";
      await page.locator(".usage-dashboard > [role=alert] button").click();
      await page.locator(".usage-report table tbody tr").waitFor();
      const reportCalls = calls.filter(
        (url) => url.pathname === "/api/user/usage-report",
      ).length;
      await page.goto(base + "/console/usage?from=0&until=9999999999");
      await expect(
        page.locator(".usage-dashboard > [role=alert]"),
      ).toBeVisible();
      assert.equal(
        calls.filter((url) => url.pathname === "/api/user/usage-report").length,
        reportCalls,
      );
      assert.deepEqual(errors, []);
      console.log(`PASS usage dashboard ${language} ${width}`);
      await context.close();
    }
} finally {
  await browser?.close();
  await server.close();
}

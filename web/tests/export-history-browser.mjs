import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, expect } from "playwright/test";
import { extname, resolve, sep } from "node:path";

const base = "http://page-audit.test";
const assetRoot = resolve("dist");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const created = 1797984000;
const records = ["requests", "ledger", "usage", "money_ledger"].map(
  (type, index) => ({
    id: index + 1,
    user_id: 7,
    type,
    range_days: 7,
    row_count: 1,
    size_kb: 1,
    status: index === 3 ? "processing" : "completed",
    filename: `${type}.csv`,
    created_at: created,
    schema_version: 2,
    from: created - 7 * 86400,
    until: created,
  }),
);
try {
  await mkdir("test-results/export-history", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"]) {
    const labels = JSON.parse(
      await readFile(`src/i18n/${language}.json`, "utf8"),
    );
    for (const width of [1440, 390]) {
      console.log(
        `Checking export history and key details ${language} ${width}`,
      );
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        acceptDownloads: true,
        reducedMotion: "reduce",
      });
      await context.addInitScript(
        (lang) => localStorage.setItem("xy-language", lang),
        language,
      );
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.abort();
        if (url.pathname.startsWith("/api/")) return route.fallback();
        const file = resolve(
          assetRoot,
          url.pathname.startsWith("/assets/")
            ? url.pathname.slice(1)
            : "index.html",
        );
        assert.ok(file.startsWith(assetRoot + sep));
        const types = {
          ".html": "text/html",
          ".js": "text/javascript",
          ".css": "text/css",
          ".woff2": "font/woff2",
          ".woff": "font/woff",
          ".svg": "image/svg+xml",
        };
        await route.fulfill({
          path: file,
          contentType: types[extname(file)] ?? "application/octet-stream",
        });
      });
      await context.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        let data;
        if (path === "/api/user/self")
          data = {
            id: 7,
            username: "fixture",
            role: 1,
            status: 1,
            group: "default",
            language,
          };
        else if (path === "/api/token/owned")
          data = [
            {
              id: 1,
              user_id: 7,
              name: "Fixture key",
              key: "sk-fixture****mask",
              status: 1,
              group: "default",
              expired_time: -1,
              remain_quota: 1000000,
              used_quota: 0,
              unlimited_quota: false,
              model_limits: "fixture,missing",
              allow_ips: "",
              auto_groups: "",
              created_at: 1,
            },
          ];
        else if (path === "/api/token/owned-choices")
          data = {
            schema: "owned_token_choices_v1",
            guarded_actions: true,
            user_id: 7,
            revision: "a".repeat(64),
            choices: [
              { group: "default", model: "fixture", protocols: ["OpenAI"] },
            ],
            groups: [],
          };
        else if (path === "/api/export") data = records;
        else if (path === "/api/export/1/download")
          return route.fulfill({
            contentType: "text/csv",
            body: "request_id\nfixture\n",
          });
        else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        await route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(base + "/console/keys", {
        waitUntil: "domcontentloaded",
      });
      await page.locator("#key-name-1").click();
      await expect(
        page.locator(
          '[data-key-detail="1"] [data-model-availability="available"]',
        ),
      ).toHaveCount(1);
      await expect(
        page.locator(
          '[data-key-detail="1"] [data-model-availability="unavailable"]',
        ),
      ).toHaveCount(1);
      await expect
        .poll(async () => {
          const box = await page.locator(".drawer").boundingBox();
          return Boolean(box && box.x >= -1 && box.x + box.width <= width + 1);
        })
        .toBe(true);
      await page.screenshot({
        path: `test-results/export-history/key-${language}-${width}.png`,
        fullPage: true,
      });
      await page.goto(base + "/console/usage/exports", {
        waitUntil: "domcontentloaded",
      });
      const table = page.locator("main table");
      await expect(table.locator("tbody tr")).toHaveCount(4);
      await expect(table.locator("thead th")).toHaveText([
        labels.exportId,
        labels.exportType,
        labels.dateRange,
        labels.exportCreated,
        labels.status,
        labels.downloadCsv,
      ]);
      for (const [index, label] of [
        labels.requests,
        labels.ledgerCsv,
        labels.usageCsv,
        labels.exportMoneyLedger,
      ].entries()) {
        await expect(
          table.locator("tbody tr").nth(index).locator("td").nth(1),
        ).toHaveText(label);
      }
      await expect(table.locator("tbody tr").first()).toContainText(
        labels.exportCompleted,
      );
      await expect(table.locator("tbody tr").last()).toContainText(
        labels.exportProcessing,
      );
      await expect(
        table.locator("tbody tr").last().getByRole("button"),
      ).toBeDisabled();
      await expect(table.locator("time").first()).toHaveAttribute(
        "datetime",
        new Date(created * 1000).toISOString(),
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `test-results/export-history/${language}-${width}.png`,
        fullPage: true,
      });
      const download = page.waitForEvent("download", { timeout: 10000 });
      await table.locator("tbody tr").first().getByRole("button").click();
      assert.equal((await download).suggestedFilename(), "requests.csv");
      await context.close();
      console.log(`PASS export history ${language} ${width}`);
    }
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}

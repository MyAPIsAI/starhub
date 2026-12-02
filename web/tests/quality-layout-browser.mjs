import assert from "node:assert/strict";
import net from "node:net";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 15000 });
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const vite = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
const names = ["0-1024", "1025-8192", "8193-32768", "32769+", "unknown"];
const row = (changes = {}) => ({
  group: "retained",
  model: "actual",
  requests: 20,
  success: 19,
  cancelled: 1,
  retry_success: 2,
  historical: 3,
  rejected: 4,
  duration_samples: 19,
  duration_p95_ms: 900,
  target: {
    revision: 1,
    updated_at: 1,
    targets: { success_rate_ppm: 990000, p95_latency_ms: 1000 },
  },
  success_state: "below",
  duration_state: "insufficient",
  buckets: names.map((name, index) => ({
    name,
    samples: index === 0 ? 18 : index === 4 ? 1 : 0,
    p95_ms: index === 0 ? 150 : index === 4 ? 170 : null,
  })),
  ...changes,
});
const rows = [
  row(),
  row({
    group: "other",
    model: "passed-model",
    requests: 80,
    success: 80,
    cancelled: 0,
    retry_success: 3,
    duration_samples: 80,
    success_state: "pass",
    duration_state: "pass",
  }),
  row({
    group: "",
    model: "unknown-only",
    requests: 0,
    success: 0,
    cancelled: 0,
    retry_success: 0,
    duration_samples: 0,
    duration_p95_ms: null,
    target: null,
    success_state: "unconfigured",
    duration_state: "unconfigured",
    buckets: names.map((name) => ({ name, samples: 0, p95_ms: null })),
  }),
];
let browser,
  checks = 0;
try {
  await vite.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/quality-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1100 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage(),
        errors = [],
        requests = [];
      let mode = "normal",
        gate,
        release;
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const request = route.request(),
            url = new URL(request.url()),
            path = url.pathname;
          assert.equal(request.method(), "GET");
          let data = [];
          if (path === "/api/user/self")
            data = {
              id: 7,
              username: "quality-fixture",
              role: 100,
              group: "default",
              status: 1,
            };
          else if (path === "/api/public/region")
            data = {
              id: "default",
              default_language: language,
              supported_languages: ["zh", "en", "ar", "ko"],
              timezone: "UTC",
              currency: "USD",
              accounting_currency: "USD",
              feature_flags: {},
              phone_login_enabled: false,
              registration_enabled: true,
              legal_version: "",
            };
          else if (path === "/api/user/quality-report") {
            requests.push(Object.fromEntries(url.searchParams));
            if (mode === "loading") await gate;
            if (mode === "error")
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture unavailable" },
              });
            data = {
              from: Number(url.searchParams.get("from")),
              until: Number(url.searchParams.get("until")),
              minimum_samples: 20,
              rows: mode === "empty" ? [] : rows,
            };
            if (mode === "overview-partial")
              data.rows = [
                {
                  group: "partial",
                  model: "partial",
                  requests: 20,
                  success: 20,
                  success_state: "pass",
                  duration_state: "pass",
                },
              ];
            if (mode === "malformed") data.from++;
          } else
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unused fixture" },
            });
          return route.fulfill({ json: { success: true, data } });
        },
      );
      const base = `http://127.0.0.1:${port}`;
      if (language === "en" && width === 1920) {
        mode = "overview-partial";
        await page.goto(base + "/console");
        await expect(page.locator(".overview-quality strong")).toHaveText(
          "1 / 1",
        );
        mode = "normal";
        requests.length = 0;
        await page
          .locator('.overview-quality a[href="/console/quality"]')
          .click();
        checks++;
      } else await page.goto(base + "/console/quality?customer=99");
      const main = page.locator(".quality-dashboard");
      await expect(
        main.locator(".qr-kpi").first().locator("strong"),
      ).toHaveText("99.00%");
      await expect(main.locator(".qr-kpi").nth(1).locator("strong")).toHaveText(
        "5",
      );
      await expect(main.locator(".qr-kpi").nth(2).locator("strong")).toHaveText(
        "1 / 2",
      );
      await expect(
        main.locator(".qr-kpi").nth(2).locator("strong"),
      ).toHaveAttribute("dir", "ltr");
      await expect(main.locator(".qr-kpi").nth(3).locator("strong")).toHaveText(
        "1",
      );
      assert.equal(await main.locator("thead th").count(), 7);
      assert.equal(await main.locator("tbody tr").count(), 3);
      assert.equal(await main.locator(".qr-mobile-units > article").count(), 3);
      assert.ok(requests.every((params) => !Object.hasOwn(params, "user_id")));
      assert.equal(
        Number(requests[0].until) - Number(requests[0].from),
        30 * 86400,
      );
      assert.equal(
        await main.locator(".qr-table-scroll").isVisible(),
        width !== 390,
      );
      assert.equal(
        await main.locator(".qr-mobile-units").isVisible(),
        width === 390,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      const axe = await new AxeBuilder({ page })
        .include(".quality-dashboard")
        .analyze();
      assert.deepEqual(
        axe.violations
          .filter((issue) => ["serious", "critical"].includes(issue.impact))
          .map((issue) => ({
            id: issue.id,
            nodes: issue.nodes.map((node) => node.target),
          })),
        [],
      );
      await main.screenshot({
        path: `test-results/quality-layout/${language}-${width}.png`,
      });
      checks++;
      const trigger = main.locator(".qr-detail:visible").first();
      await trigger.click();
      await expect(page.locator(".qr-unit-detail")).toContainText("95.00%");
      assert.equal(
        await page.locator(".qr-unit-detail .qr-buckets > span").count(),
        5,
      );
      assert.ok(
        (await page.locator(".qr-unit-detail a").getAttribute("href")).includes(
          "scope=mine",
        ),
      );
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      checks++;
      if (language === "en" && width === 1920) {
        await main
          .locator(".qr-filters select")
          .first()
          .selectOption(JSON.stringify("retained"));
        await expect(main.locator("tbody tr")).toHaveCount(1);
        await expect(
          main.locator(".qr-kpi").first().locator("strong"),
        ).toHaveText("95.00%");
        const download = page.waitForEvent("download");
        await main
          .getByRole("button", { name: "Export filtered results", exact: true })
          .click();
        const file = await download;
        const dest = "test-results/quality-layout/filtered.csv";
        await file.saveAs(dest);
        const csv = await readFile(dest, "utf8");
        assert.ok(csv.includes('"retained","actual"'));
        assert.ok(!csv.includes("passed-model"));
        assert.ok(
          csv.includes("duration_p95_ms") &&
            csv.includes("first_content_unknown_p95_ms"),
        );
        checks++;
        await main.locator(".qr-filters select").last().selectOption("pass");
        await expect(main.locator(".qr-empty")).toBeVisible();
        await expect(
          main.getByRole("button", {
            name: "Export filtered results",
            exact: true,
          }),
        ).toBeDisabled();
        await main
          .getByRole("button", { name: "Clear filters", exact: true })
          .click();
        await expect(main.locator("tbody tr")).toHaveCount(3);
        checks++;
        await main.locator(".qr-periods button").nth(1).click();
        await expect
          .poll(
            () => Number(requests.at(-1).until) - Number(requests.at(-1).from),
          )
          .toBe(7 * 86400);
        await main.locator(".qr-periods button").nth(2).click();
        await expect
          .poll(() =>
            new Date(Number(requests.at(-1).from) * 1000).getUTCDate(),
          )
          .toBe(1);
        await main.locator(".qr-periods button").last().click();
        await main.locator(".qr-dates input").first().fill("2026-01-01");
        await expect(main.getByRole("alert")).toContainText("31 days");
        const count = requests.length;
        await page.waitForTimeout(350);
        assert.equal(requests.length, count);
        await expect(
          main.getByRole("button", {
            name: "Export filtered results",
            exact: true,
          }),
        ).toBeDisabled();
        await main.locator(".qr-dates input").last().fill("2026-01-08");
        await expect(main.locator("tbody tr")).toHaveCount(3);
        assert.equal(
          Number(requests.at(-1).until) - Number(requests.at(-1).from),
          7 * 86400,
        );
        assert.equal(
          Number(requests.at(-1).from),
          Date.parse("2026-01-01T00:00:00Z") / 1000,
        );
        checks++;
        await main.locator(".qr-periods button").first().click();
        await expect(main.locator("tbody tr")).toHaveCount(3);
        checks++;
        await main
          .getByRole("button", { name: "Metric guide", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toContainText("100000");
        await expect(page.getByRole("dialog")).toContainText(
          "not first content",
        );
        await page.keyboard.press("Escape");
        checks++;
        mode = "error";
        await main
          .getByRole("button", { name: "Refresh quality report", exact: true })
          .click();
        await expect(main.getByRole("alert")).toBeVisible();
        await expect(main.locator("tbody tr")).toHaveCount(0);
        await expect(
          main.locator(".qr-kpi").first().locator("strong"),
        ).toHaveText("—");
        mode = "normal";
        await main
          .getByRole("button", { name: "Refresh quality report", exact: true })
          .click();
        await expect(main.locator("tbody tr")).toHaveCount(3);
        checks++;
        for (const next of ["empty", "malformed"]) {
          mode = next;
          await page.reload();
          if (next === "empty")
            await expect(main.locator(".qr-empty")).toBeVisible();
          else await expect(main.getByRole("alert")).toBeVisible();
          await expect(main.locator("tbody tr")).toHaveCount(0);
          checks++;
        }
        mode = "loading";
        gate = new Promise((resolve) => {
          release = resolve;
        });
        await page.reload();
        await expect(main.getByRole("status")).toContainText("Loading quality");
        mode = "normal";
        release();
        await expect(main.locator("tbody tr")).toHaveCount(3);
        checks++;
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`Quality layout: ${checks} checks passed`);
} finally {
  await browser?.close();
  await vite.close();
}

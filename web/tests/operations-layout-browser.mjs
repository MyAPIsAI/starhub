import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";

process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.OPERATIONS_OUTPUT ?? "test-results/operations-layout-20261221";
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
  writes = [],
  errors = [];

function fixture(url, empty = false, verified = true) {
  const from = Number(url.searchParams.get("from"));
  const until = Number(url.searchParams.get("until"));
  const day = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
  const last = day(until - 86400);
  const previous = day(until - 172800);
  const data = {
    from,
    until,
    active_accounts: 2,
    new_accounts: 1,
    consuming_accounts: 2,
    verified_payments_available: verified,
    verified_paying_accounts: verified ? 0 : null,
    collected_nano: "247200000",
    recharge_nano: "0",
    recharging_accounts: 5,
    rankings: [
      { user_id: 8, username: "try", amount_nano: "400000" },
      { user_id: 7, username: "root", amount_nano: "246800000" },
    ],
    usage: {
      requests: 231,
      success: 230,
      failed: 1,
      cancelled: 0,
      trend:
        until - from > 86400
          ? [
              { day: previous, group: "标准分组", amount_nano: "14000000" },
              { day: previous, group: "max", amount_nano: "2000000" },
              { day: last, group: "max", amount_nano: "231200000" },
            ]
          : [
              { day: last, group: "标准分组", amount_nano: "14000000" },
              { day: last, group: "max", amount_nano: "233200000" },
            ],
      groups: [
        { value: "标准分组", amount_nano: "14000000" },
        { value: "max", amount_nano: "233200000" },
      ],
      vendors: [
        { value: "deepseek", amount_nano: "242900000" },
        { value: "doubao", amount_nano: "4300000" },
      ],
      call_types: [
        { value: "chat", amount_nano: "245600000" },
        { value: "responses", amount_nano: "1600000" },
      ],
      models: [
        { value: "doubao-seed-2.0-pro", amount_nano: "4300000" },
        { value: "deepseek-v4.1-flash", amount_nano: "242900000" },
      ],
    },
  };
  if (empty) {
    Object.assign(data, {
      active_accounts: 0,
      new_accounts: 0,
      consuming_accounts: 0,
      collected_nano: "0",
      rankings: [],
    });
    Object.assign(data.usage, {
      requests: 0,
      success: 0,
      failed: 0,
      cancelled: 0,
      trend: [],
      groups: [],
      vendors: [],
      call_types: [],
      models: [],
    });
  }
  return data;
}
async function a11y(page) {
  const result = await new AxeBuilder({ page })
    .include(".operations-dashboard")
    .analyze();
  assert.deepEqual(
    result.violations
      .filter((v) => ["serious", "critical"].includes(v.impact))
      .map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => ({
          target: n.target,
          summary: n.failureSummary,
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
async function capture(page, name) {
  await page.screenshot({
    path: output + "/" + name + ".png",
    fullPage: true,
    animations: "disabled",
  });
}
try {
  for (const language of (
    process.env.OPERATIONS_LANGUAGES ?? "zh,en,ar,ko"
  ).split(",")) {
    for (const width of (process.env.OPERATIONS_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const theme = width < 640 ? "dark" : "light";
      const page = await openBuild(adapter, current, language, 100, theme);
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (e) => errors.push(e.message));
      let fail = false,
        empty = false,
        verified = true,
        badTotal = false,
        failThroughput = false;
      const windows = [];
      await page.route("**/vendor-logos/*.svg", async (route) =>
        route.fulfill({
          body: await readFile(
            "public" + new URL(route.request().url()).pathname,
          ),
          contentType: "image/svg+xml",
        }),
      );
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (request.method() !== "GET") {
          writes.push({ method: request.method(), path: url.pathname });
          return route.abort();
        }
        if (url.pathname === "/api/business-report") {
          windows.push([
            Number(url.searchParams.get("from")),
            Number(url.searchParams.get("until")),
          ]);
          if (fail)
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable fixture" },
            });
          const data = fixture(url, empty, verified);
          if (badTotal) data.usage.groups[0].amount_nano = "1";
          return route.fulfill({ json: { success: true, data } });
        }
        if (url.pathname === "/api/business-throughput") {
          if (failThroughput)
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable fixture" },
            });
          return route.fulfill({
            json: {
              success: true,
              data: {
                realtime_rpm: 0,
                realtime_tpm: 0,
                peak_rpm: 100,
                peak_tpm: 18000,
                peak_rpm_at: 1797530940,
                peak_tpm_at: 1797530940,
                window_seconds: 60,
              },
            },
          });
        }
        return route.fallback();
      });
      await page.setViewportSize({ width, height: 911 });
      await page.goto("https://alignment.test/console/system");
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const kpi = (key) => page.locator(`[data-kpi="${key}"] strong`);
      const refresh = page.locator(".operations-tools > .button");
      await expect(kpi("requests")).toHaveText(
        new Intl.NumberFormat(language).format(231),
      );
      await expect(kpi("success")).toHaveText("99.57%");
      await expect(
        page.locator(".operations-throughput time").first(),
      ).toHaveCSS("unicode-bidi", "isolate");
      await expect(kpi("paying")).toHaveText(
        new Intl.NumberFormat(language).format(0),
      );
      await expect(
        page.locator(".operations-throughput-value strong"),
      ).toHaveText([
        new Intl.NumberFormat(language).format(0),
        new Intl.NumberFormat(language).format(0),
      ]);
      await expect(
        page.locator('[data-ranking="accounts"] li').first().locator("a"),
      ).toHaveText("root");
      await expect(
        page.locator('[data-ranking="accounts"] li').first().locator("a"),
      ).toHaveAttribute("href", "/console/system/accounts?user=7");
      await expect(
        page.locator('[data-ranking="models"] li').first(),
      ).toContainText("deepseek-v4.1-flash");
      await expect(
        page.locator('[data-breakdown="groups"] header a'),
      ).toHaveAttribute("href", "/console/system/groups");
      assert.deepEqual(
        await page
          .locator(".operations-quick-links a")
          .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("href"))),
        [
          "/console/system/requests",
          "/console/system/channels",
          "/console/system/models",
          "/console/system/groups",
          "/console/system/accounts",
        ],
      );
      await expect(
        page.locator(".recharts-xAxis .recharts-cartesian-axis-tick"),
      ).toHaveCount(2);
      const geometry = await page.evaluate(async () => {
        await document.fonts.ready;
        const rects = (selector) =>
          [...document.querySelectorAll(selector)].map((n) => {
            const r = n.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          });
        return {
          shell: [
            ...document.querySelectorAll(
              "main.admin-content, .operations-dashboard",
            ),
          ].map((n) => {
            const r = n.getBoundingClientRect(),
              s = getComputedStyle(n);
            return {
              className: n.className,
              x: r.x,
              width: r.width,
              maxWidth: s.maxWidth,
              padding: s.padding,
              margin: s.margin,
              boxSizing: s.boxSizing,
            };
          }),
          throughput: rects(".operations-throughput .operations-card"),
          kpis: rects(".operations-kpis .operations-card"),
          trend: rects(".operations-trend"),
          breakdowns: rects(".operations-breakdown"),
          rankings: rects(".operations-ranking"),
          links: rects(".operations-quick-links a"),
          groupColors: [
            ...document.querySelectorAll(
              '[data-breakdown="groups"] .operations-bar i',
            ),
          ].map((n) => ({
            color: n.style.background,
            width: parseFloat(n.style.width),
          })),
          legends: [
            ...document.querySelectorAll(".operations-legend span"),
          ].map((n) => ({
            name: n.textContent,
            color: n.querySelector("i").style.background,
          })),
        };
      });
      assert.ok(Math.abs(geometry.groupColors[0].width - 94.3365) < 0.01);
      assert.equal(geometry.groupColors[0].color, "rgb(23, 170, 127)");
      assert.equal(geometry.legends[0].name, "标准分组");
      assert.equal(geometry.legends[0].color, "rgb(81, 73, 232)");
      await writeFile(
        output + "/geometry-" + language + "-" + width + ".json",
        JSON.stringify(geometry, null, 2),
      );
      if (width === 1920) {
        for (const section of [
          "throughput",
          "kpis",
          "breakdowns",
          "rankings",
          "links",
        ]) {
          assert.equal(
            new Set(geometry[section].map((r) => Math.round(r.y))).size,
            1,
            section,
          );
        }
        assert.ok(
          geometry.throughput.every((r) => Math.abs(r.height - 124) < 4),
        );
        assert.ok(geometry.kpis.every((r) => Math.abs(r.height - 92) < 4));
        assert.ok(Math.abs(geometry.trend[0].height - 336) < 5);
        assert.ok(geometry.breakdowns.every((r) => r.height < 220));
        assert.ok(geometry.links.every((r) => Math.abs(r.height - 54) < 4));
      }
      await a11y(page);
      await capture(page, "overview-" + language + "-" + width);
      if (language === "zh" && width === 1920) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: output + "/overview-top.png" });
        await page.evaluate(() => window.scrollTo(0, 455));
        await page.screenshot({ path: output + "/overview-bottom.png" });
        await page.locator(".operations-chart-data summary").click();
        const rows = page.locator(".operations-data-scroll tbody tr");
        await expect(rows).toHaveCount(7);
        await expect(
          page.locator(".operations-data-scroll thead th"),
        ).toHaveText(["UTC", "标准分组", "max"]);
        const penultimate = await rows.nth(5).locator("td").allTextContents();
        assert.ok(penultimate[0].includes("0.014"));
        assert.ok(penultimate[1].includes("0.002"));
        await expect(page.locator(".operations-report-notes")).toContainText(
          "充值账号: 5",
        );
        await page.locator(".operations-chart-data summary").click();
        for (const [index, days, bars] of [
          [0, 1, 1],
          [2, 30, 2],
          [1, 7, 2],
        ]) {
          await page.locator(".operations-period button").nth(index).click();
          await expect(
            page.locator(".operations-period button").nth(index),
          ).toHaveAttribute("aria-pressed", "true");
          await expect
            .poll(() =>
              windows.some(([from, until]) => until - from === days * 86400),
            )
            .toBe(true);
          await expect(
            page.locator(".recharts-xAxis .recharts-cartesian-axis-tick"),
          ).toHaveCount(bars);
        }
        verified = false;
        await refresh.click();
        await expect(kpi("paying")).toHaveText("—");
        await expect(kpi("requests")).toHaveText("231");
        fail = true;
        await refresh.click();
        await expect(page.locator(".operations-error")).toBeVisible();
        await expect(kpi("requests")).toHaveText("—");
        await expect(page.locator(".operations-legend span")).toHaveCount(0);
        await capture(page, "overview-error");
        fail = false;
        await refresh.click();
        await expect(kpi("requests")).toHaveText("231");
        badTotal = true;
        await refresh.click();
        await expect(page.locator(".operations-error")).toBeVisible();
        badTotal = false;
        empty = true;
        failThroughput = true;
        await page.reload();
        await expect(kpi("requests")).toHaveText("0");
        await expect(kpi("success")).toHaveText("—");
        await expect(kpi("paying")).toHaveText("—");
        await expect(page.locator(".operations-throughput-retry")).toHaveCount(
          2,
        );
        await expect(
          page.locator(".operations-throughput-value strong"),
        ).toHaveText(["—", "—"]);
        await expect(page.locator(".operations-ranking li")).toHaveCount(0);
        await a11y(page);
        await capture(page, "overview-empty-throughput-error");
        failThroughput = false;
        await page.locator(".operations-throughput-retry").first().click();
        await expect(
          page.locator(".operations-throughput-value strong"),
        ).toHaveText(["0", "0"]);
        report.push({
          checked:
            "range changes, exact column correspondence, unknown payment, errors, invalid totals, empty, throughput retry",
        });
      }
      report.push({
        language,
        width,
        theme,
        geometry,
        checked:
          "layout, real shares, real identity, shortcuts, a11y, overflow",
      });
      console.log("PASS", language, width);
      await writeFile(
        output + "/report.json",
        JSON.stringify({ report, writes, errors }, null, 2),
      );
      await page.context().close();
    }
  }
  if (!process.env.OPERATIONS_SKIP_ROLES) {
    for (const role of [1, 5, 10]) {
      const page = await openBuild(adapter, current, "zh", role);
      await page.goto("https://alignment.test/console/system");
      if (role === 10)
        await expect(page.locator(".operations-dashboard")).toBeVisible();
      else await expect(page.locator(".operations-dashboard")).toHaveCount(0);
      report.push({ role, checked: "operations permission boundary" });
      console.log("PASS role", role);
      await page.context().close();
    }
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  await writeFile(
    output + "/report.json",
    JSON.stringify({ report, writes, errors }, null, 2),
  );
} finally {
  await browser.close();
}

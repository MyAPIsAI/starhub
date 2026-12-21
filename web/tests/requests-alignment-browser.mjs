import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 20000 });
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.REQUESTS_OUTPUT ?? "test-results/requests-alignment-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options),
      page = await context.newPage();
    page.setDefaultNavigationTimeout(60000);
    return page;
  },
};
const report = [],
  errors = [],
  writes = [];
const entry = (i) => ({
  id: i + 1,
  log_reference: `log_${i + 1}`,
  owner_reference: "7",
  token_reference: "66",
  channel_reference: "1040",
  user_id: 7,
  user_name: "root",
  token_id: 66,
  token_name: "66",
  channel_id: 1040,
  channel_name: "12233",
  model: "deepseek-v4.1-flash",
  requested_model: "deepseek-v4.1-flash",
  actual_model: "deepseek-v4.1-flash",
  prompt_tokens: 61,
  completion_tokens: 128,
  quota: 550,
  quota_nano: "1100000",
  unfunded_quota: 0,
  used_channels: "1040",
  duration_ms: 1660,
  timing_version: 1,
  response_duration_ms: 1660,
  first_content_ms: 701,
  status: 1,
  created_at: 1797511852 - i,
  request_id: `request-fixture-${String(i).padStart(4, "0")}-complete-id`,
  request_group: "max",
  call_type: "chat",
  request_mode: "stream",
  request_observed: true,
  upstream_attempts: 1,
  billing_details: {
    type: "billing_details_v1",
    available: true,
    group: "max",
    price_version: "1",
    mode: "token",
    currency: "USD",
    multipliers: { group: "1", effective: "1" },
    usage: {},
    charged_nano: "1100000",
    unfunded_nano: "0",
  },
  billing_evidence: JSON.stringify({
    version: 1,
    usage: {
      prompt_tokens: 61,
      completion_tokens: 128,
      prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
    },
  }),
});
const summary = () => ({
  charged_nano: "247200000",
  success_count: 230,
  failed_count: 0,
  cancelled_count: 1,
  observed_requests: 231,
  rejected_requests: 0,
  upstream_attempts: 231,
  historical_requests: 0,
  client_429_count: 1,
  account_concurrency_rejected: 0,
  replica_concurrency_rejected: 0,
  upstream_429_attempts: 2,
  retried_success_requests: 1,
  unlogged_requests: 0,
});
async function capture(page, name) {
  await page.screenshot({
    path: `${output}/${name}.png`,
    fullPage: !(await page.getByRole("dialog").count()),
    animations: "disabled",
  });
}
async function a11y(page) {
  const scan = await new AxeBuilder({ page })
    .include(".system-request-history")
    .analyze();
  assert.deepEqual(
    scan.violations
      .filter((v) => ["critical", "serious"].includes(v.impact))
      .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.failureSummary) })),
    [],
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await page.bringToFront();
}
let activePage;
try {
  for (const language of (
    process.env.REQUESTS_LANGUAGES ?? "zh,en,ar,ko"
  ).split(","))
    for (const width of (process.env.REQUESTS_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const page = await openBuild(
        adapter,
        current,
        language,
        100,
        width < 640 ? "dark" : "light",
      );
      activePage = page;
      page.setDefaultTimeout(20000);
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 911 });
      let failure = false,
        empty = false,
        missingAmount = false,
        csvUnsupported = false;
      const reads = [],
        exports = [];
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        if (req.method() !== "GET") {
          writes.push({ method: req.method(), path });
          return route.fulfill({
            status: 500,
            json: { success: false, message: "Unexpected write" },
          });
        }
        if (path === "/api/log") {
          const search = Object.fromEntries(url.searchParams);
          if (search.format === "requests_csv") {
            exports.push({
              search,
              owner: req.headers()["x-starhub-expected-user-id"],
            });
            return csvUnsupported
              ? route.fulfill({ json: { success: true, data: { items: [] } } })
              : route.fulfill({
                  contentType: "text/csv; charset=utf-8",
                  body: "\uFEFFID,Amount (nano-USD)\r\n1,1100000\r\n",
                });
          }
          reads.push(search);
          if (failure)
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Read unavailable" },
            });
          const items = Array.from({ length: 20 }, (_, i) =>
            entry((Number(search.p ?? 1) - 1) * 20 + i),
          );
          items[1] = {
            ...items[1],
            first_content_ms: null,
            timing_version: 0,
            response_duration_ms: null,
            duration_ms: 0,
            request_mode: "nonstream",
            billing_evidence: "",
            billing_details: { available: false },
          };
          items[2] = {
            ...items[2],
            log_reference: "log_9007199254740993",
            token_reference: "9007199254740999",
            channel_reference: "9223372036854775807",
            owner_reference: "9007199254740997",
            user_id: 9007199254740996,
            token_id: 9007199254741000,
            first_content_ms: 0,
            quota_nano: "1",
            status: 3,
          };
          const stats = summary();
          if (empty) {
            for (const key of Object.keys(stats))
              stats[key] = key === "charged_nano" ? "0" : 0;
          }
          if (missingAmount) delete stats.charged_nano;
          return route.fulfill({
            json: {
              success: true,
              data: {
                items: empty ? [] : items,
                total: empty ? 0 : 231,
                page: Number(search.p ?? 1),
                page_size: 20,
                filtering_supported: true,
                summary: stats,
              },
            },
          });
        }
        if (
          path === "/api/log/upstream-events" ||
          path.includes("upstream-events")
        )
          return route.fulfill({
            json: { success: true, data: { items: [], total: 0 } },
          });
        return route.fallback();
      });
      const root = page.locator(".system-request-history"),
        details = root.locator(".srh-summary-toggle"),
        search = root.locator('input[type="search"]');
      const ready = async () => {
        await expect(root.locator("tbody tr")).toHaveCount(20);
        await expect(root.locator(".srh-summary-strip")).toContainText(
          "$0.2472",
        );
      };
      await page.goto("https://alignment.test/console/system/requests");
      await ready();
      assert.equal(await details.getAttribute("aria-expanded"), "false");
      await expect(root.locator(".srh-statistics")).toHaveCount(0);
      await expect(root.locator("thead th")).toHaveCount(12);
      await expect(root.locator(".srh-summary-strip")).toContainText("99.57%");
      const first = root.locator("tbody tr").first();
      await expect(first).toContainText("12233");
      await expect(first).toContainText("root");
      await expect(first).toContainText("0.701 s");
      await expect(first).toContainText("1.660 s");
      await expect(first).toContainText("132.4");
      await expect(first).toContainText("↓0 ↑0");
      await expect(first).toContainText("×1.0");
      await expect(
        root.locator("tbody tr").nth(1).locator("td").nth(9),
      ).toHaveText("—");
      await expect(root.locator("tbody tr").nth(2)).toContainText("<$0.0001");
      await expect(
        root.locator("tbody tr").nth(2).locator("td").nth(9),
      ).toHaveText("0.000 s");
      await expect(root.locator(".srh-pagination bdi")).toHaveText("1 / 12");
      await capture(page, `${language}-${width}-collapsed`);
      await details.click();
      await expect(details).toHaveAttribute("aria-expanded", "true");
      await expect(root.locator(".srh-stat-cards > div")).toHaveCount(6);
      await expect(root.locator(".srh-outcome-ratios > div")).toHaveCount(4);
      assert.deepEqual(
        await root.locator(".srh-outcome-ratios strong").allTextContents(),
        ["—", "99.57%", "—", "—"],
      );
      await a11y(page);
      await capture(page, `${language}-${width}-expanded`);
      const geometry = await root.evaluate((el) =>
        Object.fromEntries(
          [
            ".srh-heading",
            ".srh-filter-card",
            ".srh-summary-strip",
            ".srh-stat-cards",
            ".srh-outcomes",
            ".srh-table-frame",
          ].map((sel) => {
            const rect = el.querySelector(sel).getBoundingClientRect();
            return [
              sel,
              { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            ];
          }),
        ),
      );
      await details.focus();
      await page.keyboard.press("Space");
      await expect(details).toHaveAttribute("aria-expanded", "false");
      await root.getByRole("switch").check();
      await expect(root.locator("thead th")).toHaveCount(13);
      await expect(root.locator(".srh-cost-note")).toBeVisible();
      await root.getByRole("switch").uncheck();
      const before = reads.length;
      await search.fill("root");
      await root.locator("select").nth(0).selectOption("success");
      await root.locator("select").nth(1).selectOption("upstream");
      await page.waitForTimeout(150);
      assert.equal(reads.length, before, "filter edits must remain staged");
      await root.locator('button[type="submit"]').last().click();
      await expect.poll(() => reads.at(-1)?.query).toBe("root");
      assert.equal(reads.at(-1).failure_stage, "upstream");
      assert.equal(reads.at(-1).status, "success");
      await ready();
      const activeQuery = new URL(page.url()).search;
      const refresh = root.locator(".srh-refresh");
      const refreshBefore = reads.length;
      await refresh.click();
      await expect.poll(() => reads.length).toBeGreaterThan(refreshBefore);
      assert.equal(new URL(page.url()).search, activeQuery);
      const downloadButton = root
        .locator(".srh-heading-actions > button")
        .last();
      const downloadWait = page.waitForEvent("download");
      await downloadButton.click();
      const download = await downloadWait;
      assert.equal(download.suggestedFilename(), "matching-requests.csv");
      assert.equal(exports.at(-1).search.query, "root");
      assert.equal(exports.at(-1).search.failure_stage, "upstream");
      assert.equal(exports.at(-1).search.status, "success");
      assert.equal(exports.at(-1).search.from, reads.at(-1).from);
      assert.equal(exports.at(-1).search.p, undefined);
      assert.equal(exports.at(-1).owner, "7");
      csvUnsupported = true;
      await downloadButton.click();
      await expect(root.locator(".srh-error")).toBeVisible();
      csvUnsupported = false;
      await root.locator(".srh-pagination button").last().click();
      await expect.poll(() => reads.at(-1)?.p).toBe("2");
      assert.equal(reads.at(-1).query, "root");
      await ready();
      await root.locator(".srh-time").first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      assert.equal(new URL(page.url()).searchParams.get("query"), "root");
      await page.goto(
        "https://alignment.test/console/system/requests?from=1797494401&until=1797494409&actual_model=&exact_group=&scope=mine&http_status=429",
      );
      await ready();
      await search.fill("precise");
      await root.locator('button[type="submit"]').first().click();
      await expect.poll(() => reads.at(-1)?.query).toBe("precise");
      assert.equal(reads.at(-1).from, "1797494401");
      assert.equal(reads.at(-1).until, "1797494409");
      assert.equal(reads.at(-1).actual_model, "");
      assert.equal(reads.at(-1).exact_group, "");
      assert.equal(reads.at(-1).scope, "mine");
      const dates = root.locator('input[type="date"]');
      await dates.nth(0).fill("2026-12-18");
      await dates.nth(1).fill("2026-12-17");
      const priorURL = page.url();
      await root.locator('button[type="submit"]').last().click();
      await expect(root.locator(".srh-error")).toBeVisible();
      assert.equal(page.url(), priorURL);
      await dates.nth(0).fill("2026-12-16");
      await root.locator('button[type="submit"]').last().click();
      await expect
        .poll(() => new URL(page.url()).searchParams.get("range"))
        .toBe("custom");
      await expect.poll(() => reads.at(-1)?.until).toBe("1797552000");
      assert.equal(reads.at(-1).from, "1797379200");
      await root.locator(".srh-filter-card > button").last().click();
      await expect.poll(() => reads.at(-1)?.query ?? "").toBe("");
      assert.equal(new URL(page.url()).searchParams.get("range"), "all");
      assert.equal(new URL(page.url()).searchParams.get("scope"), "mine");
      assert.equal(reads.at(-1).http_status, undefined);
      missingAmount = true;
      await refresh.click();
      await expect(
        root.locator(".srh-summary-strip > span").last().locator("strong"),
      ).toHaveText("—");
      missingAmount = false;
      failure = true;
      await refresh.click();
      await expect(root.locator(".srh-empty")).toBeVisible();
      await expect(
        root.locator(".srh-summary-strip > span").first().locator("strong"),
      ).toHaveText("—");
      await expect(downloadButton).toBeDisabled();
      failure = false;
      empty = true;
      await refresh.click();
      await expect(root.locator(".srh-summary-strip")).toContainText("$0.00");
      await expect(
        root.locator(".srh-summary-strip > span").nth(1).locator("strong"),
      ).toHaveText("—");
      empty = false;
      await refresh.click();
      await ready();
      await details.click();
      await a11y(page);
      await capture(page, `${language}-${width}-final`);
      assert.equal(
        await page.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .some((e) => e.name.includes("/src/")),
        ),
        false,
      );
      report.push({
        language,
        width,
        passed: true,
        reads: reads.length,
        exports: exports.length,
        geometry,
      });
      console.log("PASS", language, width);
      await page.context().close();
    }
  for (const role of [1, 5, 10]) {
    const page = await openBuild(adapter, current, "zh", role);
    activePage = page;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("https://alignment.test/console/system/requests");
    if (role === 10)
      await expect(page.locator(".system-request-history")).toBeVisible();
    else await expect(page.locator(".system-request-history")).toHaveCount(0);
    if (role === 1) {
      await page.route("**/api/log?**", (route) =>
        route.fulfill({
          json: {
            success: true,
            data: {
              items: [
                {
                  ...entry(0),
                  channel_id: 0,
                  channel_reference: undefined,
                  channel_name: undefined,
                  user_name: undefined,
                },
              ],
              total: 1,
              page: 1,
              page_size: 20,
              filtering_supported: true,
              summary: summary(),
            },
          },
        }),
      );
      await page.goto("https://alignment.test/console/requests?range=all");
      await expect(page.locator(".request-history-table tbody tr")).toHaveCount(
        1,
      );
      await expect(page.locator(".system-request-history")).toHaveCount(0);
      await page
        .getByRole("button", { name: "创建导出任务", exact: true })
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page
        .locator(".request-history-table .request-trace-button")
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      report.push({ personalUsageRegression: true, passed: true });
    }
    report.push({ role, passed: true, checked: "real role boundary" });
    await page.context().close();
    console.log("PASS role", role);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
} catch (error) {
  report.push({ passed: false, error: String(error), stack: error.stack });
  console.error(error);
  if (activePage && !activePage.isClosed()) {
    await capture(activePage, "failure");
    await writeFile(`${output}/failure.html`, await activePage.content());
  }
  process.exitCode = 1;
} finally {
  await writeFile(
    `${output}/report.json`,
    JSON.stringify(
      {
        report,
        errors,
        writes,
        fixturesOnly: true,
        productionAssetsOnly: true,
      },
      null,
      2,
    ),
  );
  await browser.close();
}

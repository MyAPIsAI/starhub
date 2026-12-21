import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const expect = baseExpect.configure({ timeout: 15000 });
const output =
  process.env.QUALITY_OUTPUT ?? "test-results/model-quality-dialog-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options);
    return context.newPage();
  },
};
const report = [],
  errors = [],
  writes = [];
const model = "deepseek-v4.1-flash";
const now = Date.parse("2026-12-21T12:30:00Z") / 1000;
const row = (id = model) => ({
  id,
  name: id,
  vendor: "deepseek",
  vendor_display: "DeepSeek",
  description: "Fixture",
  tags: ["text"],
  context_length: 131072,
  max_output: 4096,
  model_type: "text",
  input_modalities: ["text"],
  output_modalities: ["text"],
  protocols: ["OpenAI"],
  pricing: {
    mode: "per_token",
    input_per_m: 2,
    output_per_m: 8,
    group_ratio: 1,
    currency: "USD",
    explicit: true,
  },
  available_groups: ["default", "max"],
  is_available: true,
  unavailable_reason: null,
  score: null,
  calls_7d: null,
  channel_count: 1,
  created_at: 0,
  sort_weight: 1,
});
function quality(id, group, date) {
  const start = Date.parse(`${date}T00:00:00Z`) / 1000;
  const hours = Array.from({ length: 24 }, (_, i) => {
    const total =
      date === "2026-12-06"
        ? 0
        : i === 0
          ? 1000
          : i === 1
            ? 100
            : i === 2
              ? 2
              : 0;
    const success = !total ? 0 : i === 0 ? 999 : i === 1 ? 99 : 0;
    const from = start + i * 3600,
      until = from + 3600,
      completed = until <= now;
    return {
      from,
      until,
      completed,
      total_requests: completed ? total : 0,
      success_count: completed && total ? success : 0,
      failed_count: completed ? total - success : 0,
      success_rate: completed && total ? success / total : null,
    };
  });
  const total = hours.reduce((n, h) => n + h.total_requests, 0),
    success = hours.reduce((n, h) => n + h.success_count, 0);
  return {
    quality_hours_v1: true,
    model: id,
    group,
    date,
    timezone: "UTC",
    first_date: "2026-09-23",
    last_date: "2026-12-21",
    generated_at: now,
    hours,
    overall: {
      total_requests: total,
      success_count: success,
      failed_count: total - success,
      success_rate: total ? success / total : null,
    },
  };
}
let active;
try {
  for (const language of (process.env.QUALITY_LANGUAGES ?? "zh,en,ar,ko").split(
    ",",
  ))
    for (const width of (process.env.QUALITY_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const page = await openBuild(adapter, current, language);
      active = page;
      await page.clock.setFixedTime(new Date(now * 1000));
      await page.setViewportSize({ width, height: width < 700 ? 844 : 911 });
      page.on("pageerror", (error) => errors.push(error.message));
      let failure = false,
        wrongScope = false;
      const reads = [];
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          url = new URL(request.url()),
          path = url.pathname;
        if (request.method() !== "GET") {
          writes.push({ path, method: request.method() });
          return route.fulfill({ status: 500, json: { success: false } });
        }
        const group = url.searchParams.get("group") || "default";
        if (path === "/api/plaza/models")
          return route.fulfill({
            json: {
              success: true,
              data: {
                browse_controls_v1: true,
                group,
                items: [row(), row("vendor/model,variant")],
                total: 2,
                page: 1,
                page_size: 24,
              },
            },
          });
        if (path === "/api/plaza/filters")
          return route.fulfill({
            json: {
              success: true,
              data: {
                browse_controls_v1: true,
                group,
                total: 2,
                groups: [
                  { id: "default", name: "Default" },
                  { id: "max", name: "max" },
                ],
                vendors: [{ value: "deepseek", label: "DeepSeek", count: 2 }],
                tags: [],
                call_types: [],
                input_modalities: [],
                output_modalities: [],
                price_histogram: [],
              },
            },
          });
        if (path === "/api/plaza/quality") {
          reads.push(Object.fromEntries(url.searchParams));
          if (failure)
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture read failure" },
            });
          const data = quality(
            url.searchParams.get("model"),
            wrongScope ? "different" : group,
            url.searchParams.get("date"),
          );
          return route.fulfill({ json: { success: true, data } });
        }
        return route.fallback();
      });
      await page.goto("https://alignment.test/console/models?view=cards");
      if (process.env.QUALITY_THEME === "dark") {
        await page.locator(".xy-topbar button:has(.lucide-moon)").click();
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "dark",
        );
      }
      const card = page.locator(".mwp-card").first(),
        trigger = card.locator(".mwp-quality");
      await expect(card).toBeVisible();
      assert.equal(reads.length, 0, "Card observers fetched eagerly");
      const oldURL = page.url();
      await card.locator(".mwp-quality-bars i").nth(2).click();
      const dialog = page.locator(".model-quality-dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".mqd-bars button")).toHaveCount(24);
      assert.equal(page.url(), oldURL, "Click navigated away from catalog");
      await expect(
        dialog.locator('.mqd-bars button[data-band="future"]'),
      ).toHaveCount(12);
      await expect(dialog.locator(".mqd-bars button").nth(0)).toHaveAttribute(
        "data-band",
        "good",
      );
      await expect(dialog.locator(".mqd-bars button").nth(1)).toHaveAttribute(
        "data-band",
        "fair",
      );
      await expect(dialog.locator(".mqd-bars button").nth(2)).toHaveAttribute(
        "data-band",
        "poor",
      );
      await dialog.locator("select").selectOption("2026-12-06");
      await expect(
        dialog.locator('.mqd-bars button[data-band="unknown"]'),
      ).toHaveCount(24);
      await expect(dialog.locator(".mqd-bars button").nth(23)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(dialog.locator("select option")).toHaveCount(90);
      await page.screenshot({
        path: `${output}/${language}-${width}-unknown.png`,
        animations: "disabled",
      });
      const geometry = await dialog.boundingBox();
      if (width === 1920) assert.equal(geometry.width, 850);
      const scan = await new AxeBuilder({ page })
        .include(".model-quality-dialog")
        .analyze();
      assert.deepEqual(
        scan.violations
          .filter((v) => ["serious", "critical"].includes(v.impact))
          .map((v) => ({
            id: v.id,
            nodes: v.nodes.map((n) => n.failureSummary),
          })),
        [],
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await dialog.locator(".mqd-bars button").nth(0).click();
      await page.keyboard.press("ArrowRight");
      await expect(dialog.locator(".mqd-bars button").nth(1)).toBeFocused();
      await expect(dialog.locator(".mqd-bars button").nth(1)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await page.keyboard.press("End");
      await expect(dialog.locator(".mqd-bars button").nth(23)).toBeFocused();
      await page.keyboard.press("Home");
      await expect(dialog.locator(".mqd-bars button").nth(0)).toBeFocused();
      await dialog.locator("select").selectOption("2026-12-07");
      await expect(
        dialog.locator('.mqd-bars button[data-band="good"]'),
      ).toHaveCount(1);
      await dialog.locator(".mqd-bars button").nth(1).click();
      await expect(dialog.locator(".mqd-detail")).toContainText("99.00%");
      await page.screenshot({
        path: `${output}/${language}-${width}-samples.png`,
        animations: "disabled",
      });
      const link = new URL(
        await dialog.locator(".mqd-detail a").getAttribute("href"),
        "https://alignment.test",
      );
      assert.equal(link.pathname, "/console/usage/logs");
      assert.equal(link.searchParams.get("actual_model"), model);
      assert.equal(link.searchParams.get("scope"), "mine");
      assert.equal(
        link.searchParams.get("from"),
        String(Date.parse("2026-12-07T01:00:00Z") / 1000),
      );
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await page.keyboard.press("Space");
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".mqd-bars button")).toHaveCount(24);
      await page.keyboard.press("Escape");
      const groupSelect = page.locator(".mwp-group select");
      await groupSelect.selectOption("max");
      await expect(groupSelect).toHaveValue("max");
      await expect(card).toBeVisible();
      await card.locator(".mwp-quality-bars i").last().click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".mqd-bars button")).toHaveCount(24);
      await expect(dialog.locator(".task-dialog-header p")).toContainText(
        "max",
      );
      assert.equal(reads.at(-1).group, "max");
      await dialog.locator(".task-dialog-header button").click();
      await expect(dialog).toHaveCount(0);
      if (language === "zh" && width === 1920) {
        failure = true;
        await trigger.click();
        await expect(dialog.locator('[role="alert"]')).toBeVisible();
        await expect(dialog.locator(".mqd-bars")).toHaveCount(0);
        failure = false;
        await dialog.locator(".mqd-error button").click();
        await expect(dialog.locator(".mqd-bars button")).toHaveCount(24);
        await page.keyboard.press("Escape");
        wrongScope = true;
        await trigger.click();
        await expect(dialog.locator('[role="alert"]')).toBeVisible();
        await expect(dialog.locator(".mqd-bars")).toHaveCount(0);
        wrongScope = false;
        await dialog.locator(".mqd-error button").click();
        await expect(dialog.locator(".mqd-bars button")).toHaveCount(24);
        await page.keyboard.press("Escape");
        await page.locator(".mwp-card").nth(1).locator(".mwp-quality").click();
        await expect(dialog.locator(".mqd-bars button")).toHaveCount(24);
        assert.equal(reads.at(-1).model, "vendor/model,variant");
        await dialog.locator(".mqd-detail a").click();
        await expect(dialog).toHaveCount(0);
        await expect(page).toHaveURL(/\/console\/usage\/logs\?/);
        await expect(page.locator('input[aria-invalid="true"]')).toHaveCount(0);
        assert.equal(
          new URL(page.url()).searchParams.get("actual_model"),
          "vendor/model,variant",
        );
      }
      report.push({
        language,
        width,
        theme: await page.locator("html").getAttribute("data-theme"),
        passed: true,
        geometry,
        reads: reads.length,
      });
      console.log("PASS", language, width);
      await page.context().close();
    }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
} catch (error) {
  report.push({ passed: false, error: String(error), stack: error.stack });
  console.error(error);
  process.exitCode = 1;
  if (active && !active.isClosed()) {
    await active.screenshot({
      path: `${output}/failure.png`,
      animations: "disabled",
    });
    await writeFile(`${output}/failure.html`, await active.content());
  }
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

import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";

const expect = baseExpect.configure({ timeout: 15000 });
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
const metric = (total, successes) => ({
  total_requests: total,
  success_count: successes,
  failed_count: total - successes,
  success_rate: total ? successes / total : null,
  avg_duration_ms: total ? 333 : null,
});
const days = Array.from({ length: 90 }, (_, index) => ({
  date: new Date(Date.UTC(2026, 8, 3 + index)).toISOString().slice(0, 10),
  ...metric(
    index === 0 ? 100 : index === 88 ? 1 : index === 89 ? 9 : 0,
    index === 0 ? 100 : index === 89 ? 9 : 0,
  ),
}));
const model = (id, vendor, state) => ({
  id,
  vendor,
  vendor_display: vendor,
  available: state !== "unavailable",
  state,
  recent: metric(
    state === "unknown" || state === "unavailable" ? 0 : 10,
    state === "degraded" ? 8 : 10,
  ),
  history: metric(110, 109),
  days:
    state === "unknown" || state === "unavailable"
      ? days.map((day) => ({ ...day, ...metric(0, 0) }))
      : days,
});
const models = [
  model("GPT-4.1", "OpenAI", "operational"),
  model("GPT-4.1-mini", "OpenAI", "degraded"),
  model("gemini-fixture", "Google", "unknown"),
  model("deepseek-fixture", "DeepSeek", "unavailable"),
];
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/status-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors = [],
        requests = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let mode = "normal";
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
        requests.push([route.request().method(), path]);
        let data;
        if (path === "/api/user/self")
          return route.fulfill({
            status: 401,
            json: { success: false, message: "Unauthenticated fixture" },
          });
        else if (path === "/api/public/region")
          data = {
            id: "fixture",
            revision: 1,
            default_language: language,
            supported_languages: ["zh", "en", "ar", "ko"],
            feature_flags: {},
            phone_login_enabled: false,
            registration_enabled: false,
            legal_version: "fixture",
            timezone: "UTC",
            country_code: "+86",
          };
        else if (path === "/api/status/overview") {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          data = {
            generated_at: 1796126400,
            window_start: 1796040000,
            window_end: 1796126401,
            history_start: "2026-09-03",
            timezone: "UTC",
            state:
              mode === "healthy-notice-error"
                ? "operational"
                : mode === "empty" || mode === "partial"
                  ? "unknown"
                  : "degraded",
            models:
              mode === "empty"
                ? []
                : mode === "healthy-notice-error"
                  ? [models[0]]
                  : mode === "partial" ? [models[0], models[2]] : models,
          };
        } else if (path === "/api/status/incidents") {
          if (mode === "healthy-notice-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture notices unavailable" },
            });
          data = [
            {
              id: 1,
              title: "Public fixture notice",
              description: "A stored public incident description",
              component: "OpenAI",
              severity: "info",
              status: "monitoring",
              created_at: 1796126300,
              updated_at: 1796126400,
            },
          ];
        } else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        return route.fulfill({ json: { success: true, data } });
      });
      const base = `http://127.0.0.1:${port}/status`;
      const card = page.locator('[data-status-model="GPT-4.1"]');
      await page.goto(base);
      await expect(page.locator("[data-status-model]")).toHaveCount(4);
      if (language === "zh" && width === 1920) {
        mode = "partial";
        await page.reload();
        const heading = page.locator(".public-status-banner h2");
        await expect(heading).toHaveText("已观测请求正常，部分模型暂无近期样本");
        await page.locator('[data-status-filter="unknown"]').click();
        await expect(heading).toHaveText("已观测请求正常，部分模型暂无近期样本");
        mode = "normal";
        await page.reload();
        await expect(page.locator("[data-status-model]")).toHaveCount(4);
      }
      for (const state of ["operational", "degraded", "unknown", "unavailable"])
        await expect(page.locator(`[data-status-count="${state}"]`)).toHaveText(
          "1",
        );
      await expect(card.locator(".public-status-bars span")).toHaveCount(30);
      await expect(card.locator('[data-metric="history-rate"]')).toHaveText(
        "90.00%",
      );
      await expect(
        page.locator(
          '[data-status-model="gemini-fixture"] [data-metric="recent-rate"]',
        ),
      ).toHaveText("—");
      const heading = await page
          .locator(".public-status-page-heading")
          .boundingBox(),
        banner = await page.locator(".public-status-banner").boundingBox(),
        notices = await page.locator(".public-status-notices").boundingBox();
      assert.ok(
        heading.y + heading.height <= banner.y &&
          banner.y + banner.height <= notices.y,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `test-results/status-layout/${language}-${width}.png`,
        fullPage: true,
      });
      const axe = await new AxeBuilder({ page })
        .include("main")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((item) =>
          ["serious", "critical"].includes(item.impact),
        ),
        [],
      );
      await page.locator('[data-status-period="90"]').focus();
      await page.keyboard.press("Enter");
      await expect(card.locator(".public-status-bars span")).toHaveCount(90);
      await expect(card.locator('[data-metric="history-rate"]')).toHaveText(
        "99.09%",
      );
      await card.locator(".public-status-daily summary").focus();
      await page.keyboard.press("Enter");
      await expect(card.locator("tbody tr")).toHaveCount(90);
      await page.keyboard.press("Tab");
      assert.ok(
        await card
          .locator(".public-status-history")
          .evaluate((node) => node === document.activeElement),
      );
      await page.locator('[data-status-period="30"]').click();
      await expect(card.locator("tbody tr")).toHaveCount(30);
      await page.locator('[data-status-filter="affected"]').click();
      await expect(page.locator("[data-status-model]")).toHaveCount(2);
      await page.locator('[data-status-filter="unknown"]').click();
      await expect(page.locator("[data-status-model]")).toHaveCount(1);
      await page.locator('[data-status-filter="all"]').click();
      await page.locator('[data-status-sample="empty"]').click();
      await expect(page.locator("[data-status-model]")).toHaveCount(2);
      await page.locator(".public-status-search input").fill("missing-fixture");
      await expect(page.locator("[data-status-model]")).toHaveCount(0);
      await page
        .locator("[data-status-models] .public-status-feedback button")
        .click();
      await expect(page.locator("[data-status-model]")).toHaveCount(4);
      mode = "error";
      await page.reload();
      await expect(
        page.locator("[data-status-models] [role=alert]"),
      ).toBeVisible();
      await expect(page.locator("[data-status-model]")).toHaveCount(0);
      await expect(page.locator("[data-status-count=operational]")).toHaveText(
        "—",
      );
      mode = "normal";
      await page.locator("[data-status-models] [role=alert] button").click();
      await expect(page.locator("[data-status-model]")).toHaveCount(4);
      mode = "healthy-notice-error";
      await page.reload();
      await expect(
        page.locator(".public-status-notices [role=alert]"),
      ).toBeVisible();
      await expect(page.locator("[data-status-state]")).toHaveAttribute(
        "data-status-state",
        "unknown",
      );
      mode = "empty";
      await page.reload();
      await expect(page.locator("[data-status-count=operational]")).toHaveText(
        "0",
      );
      await expect(page.locator("[data-status-model]")).toHaveCount(0);
      assert.deepEqual(errors, []);
      assert.ok(requests.every(([method]) => method === "GET"));
      assert.ok(!requests.some(([, path]) => path === "/api/service-quality"));
      await context.close();
      console.log(`PASS status layout ${language} ${width}`);
    }
} finally {
  await browser?.close();
  await server.close();
}

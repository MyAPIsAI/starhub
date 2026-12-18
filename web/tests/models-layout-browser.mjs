import assert from "node:assert/strict";
import { assertSingleSelectIndicator } from "./select-indicator.mjs";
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
const pricing = {
  mode: "per_token",
  input_per_m: 1.6,
  output_per_m: 6.4,
  cache_read_per_m: 0,
  cache_write_per_m: null,
  per_request: null,
  expression: null,
  official_input_per_m: 2,
  official_output_per_m: 8,
  official_cache_read_per_m: null,
  official_cache_write_per_m: null,
  official_per_request: null,
  group_ratio: 0.8,
  explicit: true,
  currency: "USD",
};
const models = [
  {
    id: "gpt-4.1",
    name: "GPT-4.1",
    vendor: "openai",
    vendor_display: "OpenAI",
    description: "Text, code, and long-context tasks",
    descriptions: {
      zh: "文本、代码和长上下文任务",
      en: "Text, code, and long-context tasks",
      ar: "النصوص والبرمجة والسياقات الطويلة",
      ko: "텍스트, 코드 및 긴 문맥 작업",
    },
    tags: ["text", "code", "vision"],
    context_length: 1000000,
    max_output: 4096,
    protocols: ["OpenAI"],
    pricing,
    available_groups: ["default"],
    is_available: true,
    unavailable_reason: null,
    score: null,
    calls_7d: null,
    channel_count: 1,
    created_at: 0,
    sort_weight: 0,
  },
  {
    id: "gemini-fixture",
    name: "Gemini fixture",
    vendor: "google",
    vendor_display: "Google",
    description: "Multimodal fixture",
    tags: ["vision"],
    context_length: 200000,
    protocols: ["Gemini"],
    pricing: {
      ...pricing,
      cache_read_per_m: null,
      official_input_per_m: null,
      official_output_per_m: null,
    },
    available_groups: [],
    is_available: false,
  },
  {
    id: "image-fixture",
    name: "Image fixture",
    vendor: "openai",
    vendor_display: "OpenAI",
    description: "Image generation",
    tags: ["image"],
    context_length: 0,
    protocols: ["OpenAI"],
    pricing: {
      ...pricing,
      mode: "per_request",
      per_request: 0.04,
      official_per_request: 0.08,
    },
    available_groups: ["default"],
    is_available: true,
  },
];
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/models-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      const errors = [],
        mutations = [],
        queries = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let fail = false;
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          url = new URL(request.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (request.method() !== "GET") mutations.push(path);
        let data;
        if (path === "/api/user/self")
          data = {
            id: 7,
            username: "catalog_fixture",
            role: 1,
            status: 1,
            group: "default",
            language,
          };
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
        else if (path === "/api/plaza/filters")
          data = {
            vendors: [
              { value: "openai", label: "OpenAI", count: 2 },
              { value: "google", label: "Google", count: 1 },
            ],
            tags: [
              { value: "vision", label: "Vision", count: 2 },
              { value: "image", label: "Image", count: 1 },
            ],
            total: 3,
            group: "default",
            price_histogram: [],
          };
        else if (path === "/api/plaza/rank")
          data = { type: "value", items: [] };
        else if (path === "/api/plaza/models") {
          queries.push(url.search);
          if (fail)
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          let items = models.filter(
            (model) =>
              (!url.searchParams.get("vendors") ||
                model.vendor === url.searchParams.get("vendors")) &&
              (!url.searchParams.get("modes") ||
                model.pricing.mode === url.searchParams.get("modes")) &&
              (!url.searchParams.get("tags") ||
                model.tags.includes(url.searchParams.get("tags"))) &&
              (!url.searchParams.get("available_only") || model.is_available) &&
              (!url.searchParams.get("q") ||
                model.id.includes(url.searchParams.get("q"))),
          );
          data = {
            items,
            total: items.length,
            page: 1,
            page_size: 24,
            group: "default",
          };
        } else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        return route.fulfill({ json: { success: true, data } });
      });
      const base = `http://127.0.0.1:${port}/models?view=cards&keep=fixture`;
      await page.goto(base);
      try {
        await expect(page.locator(".catalog-card")).toHaveCount(3);
      } catch (error) {
        console.log(await page.locator("body").innerText(), errors, queries);
        throw error;
      }
      const card = page.locator('[data-model-id="gpt-4.1"]');
      await expect(card.locator(".catalog-description")).toBeVisible();
      await expect(card.locator(".catalog-description")).toHaveText(
        models[0].descriptions[language],
      );
      await expect(
        card.locator(".catalog-cache-row [data-price-kind=public]"),
      ).toHaveText("$0");
      await expect(
        card.locator(".catalog-cache-row [data-price-kind=official]"),
      ).toHaveText("—");
      await expect(
        page.locator('[data-model-id="gemini-fixture"] .catalog-cache-row'),
      ).toHaveCount(0);
      await expect(
        page.locator(
          '[data-model-id="image-fixture"] .catalog-price-summary-table',
        ),
      ).toHaveCount(0);
      await expect(page.locator(".catalog-group-context bdi")).toHaveText(
        "default",
      );
      const filterBox = await page
        .locator(".catalog-filter-panel")
        .boundingBox();
      const groupBox = await page
        .locator(".catalog-group-context")
        .boundingBox();
      const toolbarBox = await page.locator(".catalog-toolbar").boundingBox();
      assert.ok(
        filterBox.y + filterBox.height <= groupBox.y &&
          groupBox.y + groupBox.height <= toolbarBox.y,
      );
      if (width === 1920) {
        const cards = await page.locator(".catalog-card").all();
        const boxes = await Promise.all(
          cards.map((item) => item.boundingBox()),
        );
        assert.ok(boxes.every((box) => Math.abs(box.y - boxes[0].y) < 1));
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await assertSingleSelectIndicator(page);
      await page.screenshot({
        path: `test-results/models-layout/${language}-${width}.png`,
        fullPage: true,
      });
      const axe = await new AxeBuilder({ page })
        .include(".models-page")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((item) =>
          ["serious", "critical"].includes(item.impact),
        ),
        [],
      );
      await card.locator(".model-id-copy button").focus();
      await page.keyboard.press("Enter");
      await expect(card.locator(".model-id-copy-feedback")).not.toBeEmpty();
      assert.equal(
        await page.evaluate(() => navigator.clipboard.readText()),
        "gpt-4.1",
      );
      await card.locator(".catalog-quote-basis summary").click();
      await expect(card.locator(".catalog-quote-basis")).toHaveAttribute(
        "open",
        "",
      );
      assert.equal(new URL(page.url()).pathname, "/models");
      await page.locator('[data-catalog-view="list"]').click();
      await expect(page.locator(".catalog-list-row")).toHaveCount(3);
      await page.locator('[data-catalog-view="cards"]').click();
      await expect(page.locator(".catalog-card")).toHaveCount(3);
      await page
        .locator(".catalog-filter-main select")
        .first()
        .selectOption("per_request");
      await expect(page.locator(".catalog-card")).toHaveCount(1);
      assert.ok(
        queries.some(
          (query) => new URLSearchParams(query).get("modes") === "per_request",
        ),
      );
      assert.equal(new URL(page.url()).searchParams.get("keep"), "fixture");
      await page
        .locator(".catalog-filter-main select")
        .first()
        .selectOption("");
      await expect(page.locator(".catalog-card")).toHaveCount(3);
      await page
        .locator(".catalog-filter-main select")
        .last()
        .selectOption("vision");
      await expect(page.locator(".catalog-card")).toHaveCount(2);
      await page.locator(".catalog-toolbar select").selectOption("name_asc");
      await expect(page).toHaveURL(/sort=name_asc/);
      assert.ok(
        queries.some(
          (query) => new URLSearchParams(query).get("tags") === "vision",
        ),
      );
      await page.goto(base);
      await expect(page.locator(".catalog-card")).toHaveCount(3);
      await page.locator('[data-catalog-vendor="google"]').click();
      await expect(page.locator(".catalog-card")).toHaveCount(1);
      await expect(
        page.locator('[data-model-id="gemini-fixture"]'),
      ).toBeVisible();
      await page.locator(".catalog-more").click();
      await page.locator(".catalog-advanced input").focus();
      await page.keyboard.press("Space");
      await expect(page.locator(".catalog-advanced input")).toBeChecked();
      await expect(page.locator(".catalog-empty")).toBeVisible();
      await page.locator(".catalog-empty button").click();
      await expect(page.locator(".catalog-card")).toHaveCount(3);
      fail = true;
      await page.locator(".catalog-search input").fill("error");
      await expect(page.locator(".catalog-empty[role=alert]")).toBeVisible();
      await expect(page.locator(".catalog-card")).toHaveCount(0);
      fail = false;
      await page.locator(".catalog-empty button").click();
      await expect(page.locator(".catalog-empty[role=status]")).toBeVisible();
      assert.deepEqual(errors, []);
      assert.deepEqual(mutations, []);
      await context.close();
      console.log(`PASS models layout ${language} ${width}`);
    }
} finally {
  await browser?.close();
  await server.close();
}

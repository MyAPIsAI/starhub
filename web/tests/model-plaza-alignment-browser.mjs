import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 20000 });
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.PLAZA_OUTPUT ?? "test-results/model-plaza-alignment-20261221";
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
const names = [
  "deepseek-v4.1-flash",
  "doubao-seed-2.1-pro",
  "doubao-seed-2.0-pro",
  "doubao-seedance-2-0-260128",
  "glm-5.4",
  "happywan",
  "kimi-3.1-pro",
  "minimax-m3",
  "qwen3.8-max",
];
const vendors = [
  "deepseek",
  "doubao",
  "doubao",
  "doubao",
  "glm",
  "openai",
  "kimi",
  "openai",
  "qwen",
];
const vendorNames = {
  deepseek: "DeepSeek",
  doubao: "Doubao",
  glm: "GLM",
  openai: "OpenAI 兼容",
  kimi: "Kimi",
  qwen: "Qwen",
};
const baseRows = () =>
  names.map((id, i) => ({
    id,
    name: id,
    vendor: vendors[i],
    vendor_display: vendorNames[vendors[i]],
    description: "Fixture metadata",
    tags: [i === 3 ? "video" : "text", ...(i === 0 ? ["reasoning"] : [])],
    context_length: 131072,
    max_output: 4096,
    model_type: i === 3 ? "video" : "text",
    input_modalities: ["text"],
    output_modalities: [i === 3 ? "video" : "text"],
    protocols: i === 0 ? ["OpenAI"] : [],
    supports_chat_completions: i === 0,
    pricing: {
      mode: i === 0 ? "per_token" : "unpriced",
      input_per_m: i === 0 ? 2 : null,
      output_per_m: i === 0 ? 8 : null,
      cache_read_per_m: i === 0 ? 0 : null,
      cache_write_per_m: null,
      per_request: null,
      expression: null,
      official_input_per_m: i === 7 ? 2.1 : null,
      official_output_per_m: i === 7 ? 8.4 : null,
      official_cache_read_per_m: null,
      official_cache_write_per_m: null,
      official_per_request: null,
      group_ratio: 1,
      explicit: i === 0,
      currency: "USD",
    },
    available_groups: i === 0 ? ["default", "max"] : [],
    is_available: i === 0,
    unavailable_reason: i === 0 ? null : "channel_missing",
    score: null,
    calls_7d: null,
    channel_count: i === 0 ? 2 : 0,
    created_at: 0,
    sort_weight: 9 - i,
  }));
const facetsFor = (items, group) => {
  const count = (values) =>
    Object.entries(
      values.reduce(
        (acc, value) => ((acc[value] = (acc[value] ?? 0) + 1), acc),
        {},
      ),
    ).map(([value, count]) => ({
      value,
      label: vendorNames[value] ?? value,
      count,
    }));
  return {
    browse_controls_v1: true,
    total: items.length,
    group,
    groups: [
      { id: "default", name: "Default" },
      { id: "max", name: "max" },
    ],
    vendors: count(items.map((row) => row.vendor)).sort(
      (a, b) => b.count - a.count || a.value.localeCompare(b.value),
    ),
    tags: count(items.flatMap((row) => row.tags)),
    call_types: count(items.map((row) => row.model_type || "unknown")),
    input_modalities: count(
      items.flatMap((row) =>
        row.input_modalities?.length ? row.input_modalities : ["unknown"],
      ),
    ),
    output_modalities: count(
      items.flatMap((row) =>
        row.output_modalities?.length ? row.output_modalities : ["unknown"],
      ),
    ),
    price_histogram: [],
  };
};
async function capture(page, name) {
  await page.screenshot({
    path: `${output}/${name}.png`,
    fullPage: !(await page.getByRole("dialog").count()),
    animations: "disabled",
  });
}
async function a11y(page, selector = "[data-workspace-models]") {
  const scan = await new AxeBuilder({ page }).include(selector).analyze();
  assert.deepEqual(
    scan.violations
      .filter((v) => ["serious", "critical"].includes(v.impact))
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
  for (const language of (process.env.PLAZA_LANGUAGES ?? "zh,en,ar,ko").split(
    ",",
  ))
    for (const width of (process.env.PLAZA_WIDTHS ?? "1920,390")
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
      await page.addInitScript(() => {
        window.__modelCopies = [];
        window.__copyFails = false;
        window.__blockFavorites = false;
        const originalSet = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (
            window.__blockFavorites &&
            key.startsWith("veyra-plaza-favorites-v1:")
          )
            throw new DOMException(
              "Blocked fixture storage",
              "QuotaExceededError",
            );
          return originalSet.call(this, key, value);
        };
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (value) => {
              if (window.__copyFails) throw Error("Clipboard denied");
              window.__modelCopies.push(value);
            },
          },
        });
      });
      let implicitGroup = "default";
      let owner = 7,
        large = false,
        failure = false,
        legacy = false,
        quoteFactor = 1,
        edge = false;
      const reads = [];
      const dataRows = (group) => {
        let items = baseRows();
        if (large)
          items.push(
            ...Array.from({ length: 22 }, (_, i) => ({
              ...items[0],
              id: i === 0 ? "vendor/model,variant" : `extra-model-${i}`,
              name: i === 0 ? "Namespace model" : `Extra model ${i}`,
            })),
          );
        items = items.map((row) => ({
          ...row,
          pricing: {
            ...row.pricing,
            group_ratio: group === "max" ? 2 : 1,
            input_per_m:
              row.pricing.input_per_m === null
                ? null
                : row.pricing.input_per_m *
                  (group === "max" ? 2 : 1) *
                  quoteFactor,
            output_per_m:
              row.pricing.output_per_m === null
                ? null
                : row.pricing.output_per_m *
                  (group === "max" ? 2 : 1) *
                  quoteFactor,
          },
        }));
        if (edge) {
          items[0] = {
            ...items[0],
            context_length: 0,
            model_type: "",
            input_modalities: [],
            output_modalities: [],
            pricing: {
              ...items[0].pricing,
              input_per_m: 0,
              output_per_m: 1e-9,
            },
          };
          items[3] = {
            ...items[3],
            is_available: true,
            pricing: {
              ...items[3].pricing,
              mode: "tiered",
              input_per_m: 2,
              output_per_m: 8,
              explicit: true,
            },
          };
        }
        if (group === "missing")
          items = items.map((row) => ({
            ...row,
            is_available: false,
            unavailable_reason: "group_not_configured",
          }));
        return items;
      };
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname,
          search = Object.fromEntries(url.searchParams);
        if (req.method() !== "GET") {
          writes.push({ path, method: req.method() });
          return route.fulfill({
            status: 500,
            json: { success: false, message: "Unexpected write" },
          });
        }
        if (path === "/api/user/self")
          return route.fulfill({
            json: {
              success: true,
              data: {
                id: owner,
                username: `fixture-${owner}`,
                role: 100,
                status: 1,
                group: "default",
                language,
              },
            },
          });
        if (path.startsWith("/api/plaza/")) {
          reads.push({
            path,
            search,
            owner: req.headers()["x-starhub-expected-user-id"],
          });
          const group = legacy ? "default" : (search.group ?? implicitGroup);
          if (search.group === "private")
            return route.fulfill({
              status: 403,
              json: { success: false, message: "Browsing group unavailable" },
            });
          if (failure && path !== "/api/plaza/filters")
            return route.fulfill({
              status: 400,
              json: { success: false, message: "Fixture read failed" },
            });
          const all = dataRows(group);
          if (path === "/api/plaza/filters") {
            const facets = facetsFor(all, group);
            if (legacy) {
              delete facets.groups;
              delete facets.call_types;
              delete facets.input_modalities;
              delete facets.output_modalities;
              delete facets.browse_controls_v1;
            }
            return route.fulfill({ json: { success: true, data: facets } });
          }
          if (path === "/api/plaza/models") {
            let items = all;
            if (!legacy) {
              if (search.ids !== undefined) {
                const ids = JSON.parse(search.ids);
                items = items.filter((row) => ids.includes(row.id));
              }
              if (search.call_types)
                items = items.filter(
                  (row) => (row.model_type || "unknown") === search.call_types,
                );
              if (search.input_modalities)
                items = items.filter((row) =>
                  search.input_modalities === "unknown"
                    ? !row.input_modalities.length
                    : row.input_modalities.includes(search.input_modalities),
                );
              if (search.output_modalities)
                items = items.filter((row) =>
                  search.output_modalities === "unknown"
                    ? !row.output_modalities.length
                    : row.output_modalities.includes(search.output_modalities),
                );
            }
            if (search.q)
              items = items.filter((row) =>
                `${row.id} ${row.name} ${row.tags.join(" ")}`
                  .toLowerCase()
                  .includes(search.q.toLowerCase()),
              );
            if (search.vendors)
              items = items.filter((row) => row.vendor === search.vendors);
            if (search.tags)
              items = items.filter((row) => row.tags.includes(search.tags));
            if (search.modes)
              items = items.filter((row) => row.pricing.mode === search.modes);
            if (search.available_only === "1")
              items = items.filter((row) => row.is_available);
            if (search.sort === "name_asc")
              items.sort((a, b) => a.name.localeCompare(b.name));
            else if (search.sort === "price_asc")
              items.sort(
                (a, b) =>
                  (a.pricing.input_per_m ?? Infinity) -
                  (b.pricing.input_per_m ?? Infinity),
              );
            const number = Number(search.page ?? 1),
              size = Number(search.page_size ?? 24);
            return route.fulfill({
              json: {
                success: true,
                data: {
                  browse_controls_v1: !legacy,
                  items: items.slice((number - 1) * size, number * size),
                  total: items.length,
                  page: number,
                  page_size: size,
                  group,
                },
              },
            });
          }
          if (path === "/api/plaza/rank")
            return route.fulfill({
              json: { success: true, data: { type: search.type, items: [] } },
            });
          if (path.startsWith("/api/plaza/models/")) {
            const id = decodeURIComponent(
                path.slice("/api/plaza/models/".length),
              ),
              model = all.find((row) => row.id === id);
            return route.fulfill({
              json: {
                success: true,
                data: {
                  model,
                  group,
                  max_output: 4096,
                  meta: null,
                  related: { same_vendor: [], same_price: [] },
                },
              },
            });
          }
        }
        if (path.startsWith("/api/service-quality"))
          return route.fulfill({
            json: {
              success: true,
              data: {
                window_hours: 168,
                window_start: 0,
                window_end: 1,
                overall: {
                  total_requests: 0,
                  success_count: 0,
                  failed_count: 0,
                  success_rate: 0,
                  avg_duration_ms: 0,
                  p95_duration_ms: 0,
                  total_quota: 0,
                  error_rate: 0,
                },
                by_model: [],
                by_day: [],
              },
            },
          });
        return route.fallback();
      });
      const root = page.locator("[data-workspace-models]"),
        cards = root.locator(".mwp-card"),
        filters = root.locator(".mwp-filter-main select"),
        search = root.locator('input[type="search"]'),
        group = root.locator(".mwp-group select");
      const ready = async (count, total = count) => {
        await expect(cards).toHaveCount(count);
        await expect(root.locator(".mwp-group strong")).toContainText(
          String(total),
        );
      };
      await page.goto("https://alignment.test/console/models?view=cards");
      await ready(9);
      assert.equal(new URL(page.url()).pathname, "/models");
      assert.equal(new URL(page.url()).searchParams.get("view"), "cards");
      await expect(
        cards.first().locator('[data-price-kind="platform"]'),
      ).toContainText("$2.00");
      await expect(
        cards.nth(7).locator('[data-price-kind="reference"]'),
      ).toContainText("$2.10");
      await expect(cards.first().locator(".mwp-quality-bars i")).toHaveCount(
        12,
      );
      await page.evaluate(() => document.fonts.ready);
      if (width === 1920)
        await expect
          .poll(async () =>
            Math.round((await cards.first().boundingBox()).width),
          )
          .toBe(292);
      const geometry = await root.evaluate((el) =>
        Object.fromEntries(
          [
            ".mwp-heading",
            ".mwp-tabs",
            ".mwp-filters",
            ".mwp-toolbar",
            ".mwp-models",
            ".mwp-card",
          ].map((selector) => {
            const rect = el.querySelector(selector).getBoundingClientRect();
            return [
              selector,
              { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            ];
          }),
        ),
      );
      if (width === 1920) {
        assert.ok(Math.abs(geometry[".mwp-models"].width - 1216) < 2);
        assert.ok(
          Math.abs(geometry[".mwp-card"].width - 292) < 2,
          JSON.stringify(geometry),
        );
        assert.ok(Math.abs(geometry[".mwp-card"].height - 260) < 4);
        assert.equal(
          await root
            .locator(".mwp-models")
            .evaluate(
              (el) =>
                getComputedStyle(el).gridTemplateColumns.split(" ").length,
            ),
          4,
        );
      }
      await a11y(page);
      await capture(page, `${language}-${width}-cards`);
      await cards.first().locator(".mwp-copy").click();
      assert.deepEqual(await page.evaluate(() => window.__modelCopies), [
        names[0],
      ]);
      assert.equal(new URL(page.url()).pathname, "/models");
      await cards.first().locator(".mwp-favorite").click();
      await expect(cards.first().locator(".mwp-favorite")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await root.locator(".mwp-tabs button").last().click();
      await ready(1);
      await expect
        .poll(
          () =>
            reads.filter((r) => r.path === "/api/plaza/models").at(-1)?.search
              .ids,
        )
        .toBe(JSON.stringify([names[0]]));
      await page.reload();
      await ready(1);
      await expect(cards.first().locator(".mwp-favorite")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await cards.first().locator(".mwp-favorite").click();
      await expect(cards).toHaveCount(0);
      await expect(root.locator(".mwp-empty")).toBeVisible();
      await root.locator(".mwp-tabs button").first().click();
      await ready(9);
      await filters.nth(0).selectOption("video");
      await ready(1);
      assert.equal(await cards.first().getAttribute("data-model-id"), names[3]);
      await filters.nth(0).selectOption("");
      await filters.nth(2).selectOption("video");
      await ready(1);
      await filters.nth(2).selectOption("");
      await filters.nth(1).selectOption("text");
      await filters.nth(3).selectOption("reasoning");
      await ready(1);
      await filters.nth(1).selectOption("");
      await filters.nth(3).selectOption("");
      await ready(9);
      await root.locator('[data-catalog-vendor="doubao"]').click();
      await ready(3);
      await root.locator('[data-catalog-vendor="all"]').click();
      await search.fill("reasoning");
      await ready(1);
      await root.locator(".mwp-search button").click();
      await ready(9);
      await group.selectOption("max");
      await ready(9);
      await expect(cards.first().locator(".mwp-price")).toContainText("$4.00");
      assert.equal(
        reads.filter((r) => r.path === "/api/plaza/models").at(-1).search.group,
        "max",
      );
      await cards.nth(0).locator(".mwp-compare-add").click();
      await cards.nth(1).locator(".mwp-compare-add").click();
      const compare = root.locator(".mwp-comparison-dock .button-primary");
      await expect(page.locator(".mwp-comparison-dialog table")).toBeVisible();
      await expect(page.locator(".mwp-comparison-dialog")).toContainText(
        "$4.00",
      );
      await a11y(page, ".mwp-comparison-dialog");
      await capture(page, `${language}-${width}-comparison`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(cards.nth(1).locator(".mwp-compare-add")).toBeFocused();
      quoteFactor = 1.5;
      const beforeFresh = reads.length;
      await compare.click();
      await expect(page.locator(".mwp-comparison-dialog table")).toBeVisible();
      await expect(page.locator(".mwp-comparison-dialog")).toContainText(
        "$6.00",
      );
      assert.ok(reads.length > beforeFresh);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      quoteFactor = 1;
      await root.locator(".mwp-toolbar-end select").selectOption("name_asc");
      await ready(9);
      await root.locator(".mwp-view button").last().click();
      await expect(root.locator('[data-view="list"]')).toBeVisible();
      await page.reload();
      await ready(9);
      await expect(root.locator('[data-view="list"]')).toBeVisible();
      await root.locator(".mwp-view button").first().click();
      const beforeDetail = new URL(page.url()).search;
      await cards.first().locator(".mwp-model-name").click();
      await expect(page.locator(".access-model-detail")).toBeVisible();
      assert.equal(new URL(page.url()).searchParams.get("group"), "max");
      await page.goBack();
      await ready(9);
      assert.equal(new URL(page.url()).search, beforeDetail);
      await root.locator(".mwp-more").click();
      await root.locator('.mwp-more-filters input[type="checkbox"]').click();
      await expect(
        root.locator('.mwp-more-filters input[type="checkbox"]'),
      ).toBeChecked();
      await ready(1);
      await root.locator(".mwp-clear-filters").click();
      await ready(9);
      await cards.first().locator(".mwp-favorite").click();
      owner = 8;
      await page.reload();
      await ready(9);
      await expect(root.locator(".mwp-tabs button").last()).toContainText("0");
      await expect(cards.first().locator(".mwp-favorite")).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      owner = 7;
      await page.reload();
      await ready(9);
      await expect(root.locator(".mwp-tabs button").last()).toContainText("1");
      edge = true;
      await search.fill("deepseek");
      await ready(1);
      await expect(cards.first().locator(".mwp-price")).toContainText("$0.00");
      await expect(cards.first().locator(".mwp-price")).toContainText(
        "$0.000000001",
      );
      assert.equal(
        await cards
          .first()
          .locator(".mwp-badges")
          .textContent()
          .then((t) => t.includes("128K")),
        false,
      );
      await search.fill("seedance");
      await ready(1);
      assert.equal(
        await cards
          .first()
          .locator(".mwp-price")
          .getAttribute("data-price-kind"),
        "platform",
      );
      assert.equal(
        await cards
          .first()
          .locator(".mwp-price")
          .textContent()
          .then((t) => t.includes("$2.00")),
        false,
      );
      edge = false;
      await root.locator(".mwp-search button").click();
      await ready(9);
      large = true;
      await page.reload();
      await ready(24, 31);
      await root.locator(".mwp-pagination .button").last().click();
      await ready(7, 31);
      assert.equal(new URL(page.url()).searchParams.get("page"), "2");
      await root.locator(".mwp-pagination .button").first().click();
      await ready(24, 31);
      await search.fill("vendor/model,variant");
      await ready(1);
      await cards.first().locator(".mwp-copy").click();
      assert.equal(
        (await page.evaluate(() => window.__modelCopies)).at(-1),
        "vendor/model,variant",
      );
      await cards.first().locator(".mwp-favorite").click();
      await root.locator(".mwp-tabs button").last().click();
      await ready(1);
      await expect
        .poll(
          () =>
            reads.filter((r) => r.path === "/api/plaza/models").at(-1)?.search
              .ids ?? "",
        )
        .toContain("vendor/model,variant");
      assert.ok(
        JSON.parse(
          reads.filter((r) => r.path === "/api/plaza/models").at(-1).search.ids,
        ).includes("vendor/model,variant"),
      );
      await group.selectOption("default");
      await expect
        .poll(() => new URL(page.url()).searchParams.get("group"))
        .toBe("default");
      await ready(1);
      legacy = true;
      await page.reload();
      await expect(root.locator('.mwp-empty[role="alert"]')).toBeVisible();
      await expect(cards).toHaveCount(0);
      legacy = false;
      large = false;
      await root.locator(".mwp-tabs button").first().click();
      await root.locator(".mwp-more").click();
      await root.locator(".mwp-clear-filters").click();
      await ready(9);
      failure = true;
      await search.fill("failure");
      await expect(cards).toHaveCount(0);
      await expect(root.locator('.mwp-empty[role="alert"]')).toBeVisible();
      failure = false;
      await root.locator(".mwp-empty .button").click();
      await expect(cards).toHaveCount(0);
      await expect(root.locator(".mwp-group strong")).toContainText("0");
      await root.locator(".mwp-search button").click();
      await ready(9);
      if (language === "zh" && width === 1920) {
        implicitGroup = "missing";
        await page.goto("https://alignment.test/console/models?view=cards");
        await ready(9);
        await expect(group).toHaveValue("missing");
        await expect(group.locator("option:checked")).toContainText("missing");
        await group.selectOption("default");
        await ready(9);
        await expect(group).toHaveValue("default");
        implicitGroup = "default";
        await page.goto(
          "https://alignment.test/console/models?view=cards&group=private",
        );
        await expect(cards).toHaveCount(0);
        await expect(group).toBeEnabled();
        await group.selectOption("default");
        await ready(9);
        const beforeFavorite = await cards
          .first()
          .locator(".mwp-favorite")
          .getAttribute("aria-pressed");
        await page.evaluate(() => {
          window.__blockFavorites = true;
        });
        await cards.first().locator(".mwp-favorite").click();
        await expect(cards.first().locator(".mwp-favorite")).toHaveAttribute(
          "aria-pressed",
          beforeFavorite,
        );
        await expect(root.locator(".mwp-message")).toContainText("未更改");
        await page.evaluate(() => {
          window.__blockFavorites = false;
        });
        await cards.first().locator(".mwp-favorite").click();
        await cards.first().locator(".mwp-favorite").click();
        for (let i = 0; i < 4; i++) {
          await cards.nth(i).locator(".mwp-compare-add").click();
          if (i === 1) {
            await page.getByRole("dialog").waitFor();
            await page.keyboard.press("Escape");
          }
        }
        await cards.nth(4).locator(".mwp-compare-add").click();
        await expect(root.locator(".mwp-message")).toContainText("最多对比 4");
        await expect(cards.nth(4).locator(".mwp-compare-add")).toHaveAttribute(
          "aria-pressed",
          "false",
        );
        await root.locator(".mwp-comparison-dock .button-primary").click();
        await expect(
          page.locator(".mwp-comparison-dialog thead th"),
        ).toHaveCount(5);
        await a11y(page, ".mwp-comparison-dialog");
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await root.locator(".mwp-comparison-dock > .button-secondary").click();
        await expect(root.locator(".mwp-comparison-dock")).toHaveCount(0);
        await page.evaluate(() => {
          window.__copyFails = true;
          window.__savedCopyCommand = document.execCommand;
          document.execCommand = () => false;
        });
        await cards.first().locator(".mwp-copy").click();
        await expect(page.getByRole("dialog").locator("textarea")).toHaveValue(
          names[0],
        );
        await capture(page, "manual-copy-fallback");
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await page.evaluate(() => {
          window.__copyFails = false;
          document.execCommand = window.__savedCopyCommand;
        });
        await root.locator(".mwp-more").click();
        await root.locator(".mwp-manage-favorites").click();
        const savedUnlisted = page
          .locator(".mwp-favorites-list li")
          .filter({ hasText: "vendor/model,variant" });
        await expect(savedUnlisted).toHaveCount(1);
        await savedUnlisted.locator("button").click();
        await expect(savedUnlisted).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await root.locator(".mwp-heading a").click();
        await expect(page.locator(".key-manager")).toBeVisible();
        await expect(page.getByRole("dialog")).toBeVisible();
        assert.equal(new URL(page.url()).pathname, "/console/keys");
        await capture(page, "create-key-entry");
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await page.goBack();
        await ready(9);
        await root.locator(".mwp-public-link").click();
        await expect(root).toHaveCount(0);
        await expect(page.locator(".catalog-card")).toHaveCount(9);
        await page.locator('[data-catalog-view="list"]').click();
        await expect(page.locator(".catalog-list-row")).toHaveCount(9);
        await page.goto("https://alignment.test/console/models?view=cards");
        await ready(9);
      }
      await a11y(page);
      await capture(page, `${language}-${width}-final`);
      report.push({
        language,
        width,
        passed: true,
        geometry,
        reads: reads.length,
      });
      console.log("PASS", language, width);
      await page.context().close();
    }
  for (const role of [1, 5, 10]) {
    const page = await openBuild(adapter, current, "zh", role);
    activePage = page;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (req.method() !== "GET") {
        writes.push({ role, path: url.pathname, method: req.method() });
        return route.fulfill({
          status: 500,
          json: { success: false, message: "Unexpected write" },
        });
      }
      if (url.pathname === "/api/plaza/models")
        return route.fulfill({
          json: {
            success: true,
            data: {
              browse_controls_v1: true,
              items: baseRows(),
              total: 9,
              page: 1,
              page_size: 24,
              group: "default",
            },
          },
        });
      if (url.pathname === "/api/plaza/filters")
        return route.fulfill({
          json: { success: true, data: facetsFor(baseRows(), "default") },
        });
      return route.fallback();
    });
    await page.goto("https://alignment.test/console/models?view=cards");
    await expect(page.locator("[data-workspace-models] .mwp-card")).toHaveCount(
      9,
    );
    if (role !== 10)
      await expect(
        page.locator('a[href="/console/system/models"]'),
      ).toHaveCount(0);
    else
      await expect(
        page.locator('a[href="/console/system/models"]'),
      ).toHaveCount(1);
    report.push({
      role,
      passed: true,
      checked: "catalog access without administrative privilege grants",
    });
    console.log("PASS role", role);
    await page.context().close();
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

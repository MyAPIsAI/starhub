import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 20000 });
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.MODELS_OUTPUT ?? "test-results/models-alignment-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(60000);
    return page;
  },
};
const report = [],
  errors = [],
  writes = [];
const ids = [
  "deepseek-v4.1-flash",
  "doubao-seed-2.1-pro",
  "glm-5.4",
  "qwen3.8-max",
  "request-image",
  "seedance-unit",
  "video-matrix",
  "video-token",
  "z-expression",
  "z-unpriced",
  "zero-text",
];
const baseMeta = (model) => ({
  model,
  display_name: model,
  vendor: model.split("-")[0],
  vendor_display: model.split("-")[0],
  description: "Isolated fixture",
  tags: /seedance|video/.test(model)
    ? "video"
    : /image|expression/.test(model)
      ? "image"
      : "text",
  model_type: /seedance|video/.test(model)
    ? "video"
    : /image|expression/.test(model)
      ? "image"
      : "text",
  context_length: 128000,
  max_output: 8192,
  max_input: 0,
  official_input_per_m: 9876,
  official_output_per_m: null,
  official_cache_read_per_m: null,
  official_cache_write_per_m: null,
  official_per_request: null,
  per_request_usd: null,
  score: null,
  compatible_groups: "",
  sort_weight: 0,
  created_at: 0,
});
const basePolicy = {
  schema: 1,
  revision: 1,
  mode: "expression",
  currency: "USD",
  engine: "decimal-v1",
  expression: "total_output_seconds * 5",
  max_charge_usd: "100",
  duration_source: "upstream",
  max_seconds: 60,
  max_outputs: 1,
  usage_wait_seconds: 3600,
  on_failure: "refund",
  on_cancel: "usage",
};
async function a11y(page, selector) {
  const scan = await new AxeBuilder({ page }).include(selector).analyze();
  await page.bringToFront();
  assert.deepEqual(
    scan.violations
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
async function capture(page, name, fullPage = true) {
  await page.screenshot({
    path: output + "/" + name + ".png",
    fullPage,
    animations: "disabled",
  });
}
try {
  for (const language of (process.env.MODELS_LANGUAGES ?? "zh,en,ar,ko").split(
    ",",
  ))
    for (const width of (process.env.MODELS_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const theme = width < 640 ? "dark" : "light";
      const page = await openBuild(adapter, current, language, 100, theme);
      page.setDefaultTimeout(20000);
      page.on("pageerror", (e) => errors.push(e.message));
      let models = ids.map(baseMeta),
        catalogVersion = 41,
        priceVersion = 1,
        mode = "normal",
        writeMode = "normal";
      const reads = [];
      const listings = new Map();
      const maps = {
        model_ratio: {
          [ids[0]]: 2,
          [ids[1]]: 6,
          [ids[2]]: 8,
          [ids[3]]: 12,
          "zero-text": 0,
        },
        completion_ratio: {
          [ids[0]]: 4,
          [ids[1]]: 5,
          [ids[2]]: 3.5,
          [ids[3]]: 3,
          "zero-text": 1,
        },
        model_price: { "request-image": 0.04 },
        model_price_expr: { "z-expression": "total_tokens * 0.000001" },
        cache_ratio: 1,
        audio_ratio: 1,
      };
      const policies = {
        "seedance-unit": structuredClone(basePolicy),
        "video-token": {
          ...basePolicy,
          mode: "per_token",
          expression: undefined,
          output_per_m: "7",
        },
        "video-matrix": {
          ...basePolicy,
          schema: 2,
          engine: "task-matrix-v2",
          expression: "",
          matrix: {
            resolutions: ["720p"],
            video_inputs: ["none", "video"],
            token_source: "completion_tokens",
            rows: [
              {
                resolution: "720p",
                video_input: "none",
                label: "standard",
                status: "priced",
                base_usd: "0",
                unit_prices: { tokens: "5" },
              },
              {
                resolution: "720p",
                video_input: "video",
                label: "waiting",
                status: "unpriced",
                base_usd: "0",
                unit_prices: { tokens: "" },
              },
            ],
          },
        },
      };
      await page.route("**/vendor-logos/*.svg", async (route) =>
        route.fulfill({
          body: await readFile(
            "public" + new URL(route.request().url()).pathname,
          ),
          contentType: "image/svg+xml",
        }),
      );
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        if (req.method() !== "GET") {
          const body = req.postDataJSON();
          writes.push({ method: req.method(), path, body });
          if (path === "/api/plaza/listings") {
            const old = listings.get(body.model);
            assert.equal(body.expected_revision, old?.revision ?? 0);
            listings.set(body.model, {
              model: body.model,
              listed: body.listed,
              revision: (old?.revision ?? 0) + 1,
              updated_at: 1,
            });
            return route.fulfill({
              json: { success: true, data: listings.get(body.model) },
            });
          }
          if (path === "/api/option/pricing") {
            assert.equal(body.expected_version, priceVersion);
            for (const option of body.options)
              maps[option.key] = JSON.parse(option.value);
            priceVersion += body.options.length;
            return route.fulfill({
              json: {
                success: true,
                data: { version: priceVersion, loaded_version: priceVersion },
              },
            });
          }
          if (path === "/api/plaza/meta") {
            assert.equal(body.expected_catalog_revision, catalogVersion);
            catalogVersion++;
            if (writeMode === "conflict")
              return route.fulfill({
                status: 409,
                json: { success: false, message: "Catalog changed" },
              });
            const { expected_catalog_revision, ...meta } = body;
            models = models
              .filter((row) => row.model !== meta.model)
              .concat(meta);
            return route.fulfill({
              json: { success: true, data: { meta, revision: catalogVersion } },
            });
          }
          if (
            req.method() === "DELETE" &&
            path.startsWith("/api/plaza/meta/")
          ) {
            assert.equal(body.expected_catalog_revision, catalogVersion);
            const model = decodeURIComponent(path.split("/").at(-1));
            models = models.filter((row) => row.model !== model);
            return route.fulfill({
              json: {
                success: true,
                data: { model, revision: ++catalogVersion },
              },
            });
          }
          throw Error("Unexpected isolated write " + path);
        }
        reads.push(path);
        const fail = (name) =>
          mode === name
            ? route.fulfill({
                status: 503,
                json: { success: false, message: "Unavailable fixture" },
              })
            : null;
        let data;
        if (path === "/api/plaza/meta/configuration") {
          if (mode === "meta-error") return fail("meta-error");
          data = {
            revision: catalogVersion,
            revision_guards: true,
            models: mode === "empty" ? [] : models,
          };
        } else if (path === "/api/option/pricing") {
          if (mode === "pricing-error") return fail("pricing-error");
          data = {
            version: priceVersion,
            loaded_version: priceVersion,
            atomic_batch: true,
            options: Object.entries(maps).map(([key, value]) => ({
              key,
              value: JSON.stringify(value),
            })),
            video_policies: policies,
          };
        } else if (path === "/api/plaza/listings") {
          if (mode === "listing-error") return fail("listing-error");
          data = { schema: "model_listings_v1", items: [...listings.values()] };
        } else if (path === "/api/option/time-token-pricing") {
          if (mode === "schedule-error") return fail("schedule-error");
          data = {
            version: 1,
            loaded_version: 1,
            atomic_batch: true,
            schema: "weekly_token_prices_v1",
            revision_guards: true,
            billing_active: true,
            token_only: true,
            asynchronous_tasks: true,
            multiplier_behavior: "stacked",
            rules: {},
          };
        } else if (path === "/api/resource") {
          data = {
            revision: 1,
            snapshot: null,
            placements: {},
            regions: {},
            updated_at: 0,
            affects_gateway_routing: false,
          };
        } else if (path === "/api/plaza/models") {
          const items = models.map(({ model }) => ({
            id: model,
            available_groups: ["default"],
            channel_count: 2,
            is_available: true,
          }));
          data = {
            total: items.length,
            page: Number(url.searchParams.get("page")),
            page_size: 100,
            items,
          };
        } else if (path.startsWith("/api/plaza/models/"))
          data = {
            model: { protocols: ["OpenAI Chat Completions"], pricing: {} },
          };
        else if (path.startsWith("/api/model-pricing/")) {
          const model = decodeURIComponent(path.split("/").at(-1));
          data = {
            model,
            version: 1,
            loaded_version: 1,
            policy: policies[model] ?? null,
            eligible: true,
            history: [],
          };
        } else if (path === "/api/service-group/configuration")
          data = {
            revision_guards: true,
            option_version_guard: true,
            account_access_guard: true,
            account_list_validation: true,
            option_version: 1,
            loaded_option_version: 1,
            group_ratios: { default: 1 },
            groups: [
              {
                id: 1,
                revision: 1,
                group_id: "default",
                name: "Default",
                description: "",
                enabled: true,
                visibility: "common",
                account_ids: [],
                multiplier: "1",
                created_at: 0,
                updated_at: 0,
              },
            ],
          };
        else if (path === "/api/option/history") data = [];
        else return route.fallback();
        return route.fulfill({ json: { success: true, data } });
      });
      await page.setViewportSize({ width, height: 911 });
      await page.goto("https://alignment.test/console/system/models");
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const row = (id) => page.locator(`[data-server-model="${id}"]`);
      const refresh = page.locator(".sm-list-refresh");
      const search = page.locator(".sm-list-search input");
      const parent = page.locator(".sm-model-inspector");
      const labels =
        language === "zh"
          ? ["取消", "编辑标准定价", "查看详情", "删除元数据"]
          : language === "ar"
            ? ["إلغاء", "تحرير السعر الأساسي", "عرض التفاصيل", "حذف البيانات"]
            : [
                "Cancel",
                "Edit standard pricing",
                "View details",
                "Delete metadata",
              ];
      await expect(page.locator("[data-server-model]")).toHaveCount(ids.length);
      await expect(row(ids[0]).locator(".sm-standard-price")).toContainText(
        "$2.00",
      );
      await expect(row(ids[0]).locator(".sm-standard-price")).toContainText(
        "$8.00",
      );
      await expect(
        row("seedance-unit").locator(".sm-standard-price"),
      ).toContainText("$5.00");
      await expect(
        row("video-token").locator(".sm-standard-price"),
      ).toContainText(
        language === "zh"
          ? "不计费"
          : language === "ar"
            ? "غير مفوتر"
            : "Not billed",
      );
      await expect(row("z-unpriced")).toHaveAttribute(
        "data-pricing-kind",
        "unpriced",
      );
      await expect(
        row("zero-text").locator(".sm-standard-price"),
      ).toContainText("$0.00");
      await expect(row("video-matrix")).toHaveAttribute(
        "data-pricing-kind",
        "matrix",
      );
      await expect(page.locator(".sm-model-table th")).toHaveCount(7);
      assert.ok(
        !(await page.locator(".sm-model-table").innerText()).includes("9876"),
      );
      await capture(page, "models-" + language + "-" + width);
      const geometry = await page.evaluate(async () => {
        await document.fonts.ready;
        const rect = (s) => {
          const r = document.querySelector(s).getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return {
          main: rect("main"),
          card: rect(".standard-model-list"),
          toolbar: rect(".sm-list-toolbar"),
          token: rect('[data-pricing-kind="token"]'),
          unit: rect('[data-pricing-kind="unit"]'),
          columns: [...document.querySelectorAll(".sm-model-table th")].map(
            (n) => n.getBoundingClientRect().width,
          ),
        };
      });
      await writeFile(
        output + "/geometry-" + language + "-" + width + ".json",
        JSON.stringify(geometry, null, 2),
      );
      await capture(page, "models-" + language + "-" + width);
      if (width === 1920) {
        assert.equal(geometry.main.width, 1540);
        assert.equal(geometry.card.width, 1460);
        assert.ok(Math.abs(geometry.card.y - 150) < 4);
        assert.ok(Math.abs(geometry.toolbar.height - 65) < 3);
        assert.ok(Math.abs(geometry.token.height - 93) < 4);
        assert.ok(Math.abs(geometry.unit.height - 69) < 4);
        for (const [i, share] of [26, 9.5, 7.5, 32, 11.5, 6, 7.5].entries())
          assert.ok(
            Math.abs(
              (geometry.columns[i] / geometry.card.width) * 100 - share,
            ) < 0.2,
          );
      }
      await a11y(page, ".server-model-metadata");
      await search.fill("deepseek");
      await expect(page.locator("[data-server-model]")).toHaveCount(1);
      await refresh.click();
      await expect(search).toHaveValue("deepseek");
      await search.fill("");
      await expect(page.locator("[data-server-model]")).toHaveCount(ids.length);
      const more = row(ids[0]).locator(".sm-row-more-trigger");
      const oldHeight = (await row(ids[0]).boundingBox()).height;
      await more.click();
      await expect(page.getByRole("menu")).toBeVisible();
      await expect(page.getByRole("menuitem").first()).toBeFocused();
      assert.equal((await row(ids[0]).boundingBox()).height, oldHeight);
      await a11y(page, ".sm-row-menu-popover");
      await page.getByRole("menuitem").first().focus();
      const menuRect = await page.locator(".sm-row-menu-popover").boundingBox();
      assert.ok(
        menuRect.x >= 0 &&
          menuRect.x + menuRect.width <= width &&
          menuRect.y >= 0 &&
          menuRect.y + menuRect.height <= 911,
      );
      await page.keyboard.press("End");
      await expect(page.getByRole("menuitem").last()).toBeFocused();
      await page.keyboard.press("Home");
      await expect(page.getByRole("menuitem").first()).toBeFocused();
      await capture(page, "menu-" + language + "-" + width, false);
      await expect(page.getByRole("menu")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menuitem").first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("menuitem").nth(1)).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(page.getByRole("menuitem").first()).toBeFocused();
      await page.getByRole("heading", { level: 1 }).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
      await row(ids[0]).locator(".sm-row-edit").click();
      await expect(parent.locator(".sm-price-section")).toBeVisible();
      await expect(parent.getByRole("tab")).toHaveCount(0);
      await expect(parent.getByRole("switch")).toHaveCount(1);
      await parent
        .getByRole("button", { name: labels[0], exact: true })
        .click();
      await row(ids[0]).locator(".sm-standard-price").click();
      await expect(parent.locator(".sm-price-section")).toBeVisible();
      await parent
        .getByRole("button", { name: labels[0], exact: true })
        .click();
      await row("seedance-unit").locator(".sm-standard-price").click();
      await expect
        .poll(() => reads.includes("/api/model-pricing/seedance-unit"))
        .toBe(true);
      await expect(parent.getByRole("tab").nth(1)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await parent
        .getByRole("button", { name: labels[0], exact: true })
        .click();
      const beforeCancel = writes.length;
      await row(ids[0]).getByRole("switch").click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await page
        .getByRole("alertdialog")
        .getByRole("button", {
          name: language === "ko" ? "취소" : labels[0],
          exact: true,
        })
        .click();
      assert.equal(writes.length, beforeCancel);
      if (language === "zh" && width === 1920) {
        await page
          .getByRole("button", { name: "新增模型", exact: true })
          .click();
        await expect(
          parent.getByLabel("稳定调用标识", { exact: false }),
        ).toBeEditable();
        await parent.getByRole("button", { name: "取消", exact: true }).click();
        await more.click();
        await page
          .getByRole("menuitem", { name: "官方参考价", exact: true })
          .click();
        await expect(
          parent.locator("details.sm-inline-fold[open] .sm-official-editor"),
        ).toBeVisible();
        await expect(
          parent.locator(".sm-official-editor input").first(),
        ).toHaveValue("9876");
        await parent.getByRole("button", { name: "取消", exact: true }).click();
        await more.click();
        await page
          .getByRole("menuitem", { name: "查看详情", exact: true })
          .click();
        await expect(page).toHaveURL(/model=deepseek/);
        await page
          .getByRole("button", { name: "返回服务器模型列表", exact: true })
          .click();
        await row(ids[0]).getByRole("switch").click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "确认变更", exact: true })
          .click();
        await expect(row(ids[0]).getByRole("switch")).toHaveAttribute(
          "aria-checked",
          "false",
        );
        await row(ids[0]).locator(".sm-standard-price").click();
        await parent
          .getByRole("button", { name: "编辑平台基准价", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toHaveCount(1);
        const nested = parent.locator(".stp-inline");
        await capture(page, "inline-server-price", false);
        await nested
          .getByLabel("输入基准 USD/百万词元", { exact: true })
          .fill("3");
        await nested
          .getByLabel("输出单价 USD/百万词元（自动换算倍率）", { exact: true })
          .fill("6");
        await nested
          .getByRole("button", { name: "预览服务器变更", exact: true })
          .click();
        const beforeSave = writes.length;
        await nested
          .getByRole("button", { name: "确认服务器定价", exact: true })
          .click();
        await expect.poll(() => writes.length).toBe(beforeSave + 1);
        await expect(page.getByRole("dialog")).toHaveCount(1);
        assert.equal(maps.model_ratio[ids[0]], 3);
        assert.equal(maps.completion_ratio[ids[0]], 2);
        assert.equal(maps.model_ratio[ids[1]], 6);
        await expect(nested).toHaveCount(0);
        await parent.getByRole("button", { name: "取消", exact: true }).click();
        await expect(row(ids[0]).locator(".sm-standard-price")).toContainText(
          "$6.00",
        );
        await row(ids[0]).locator(".sm-row-edit").click();
        await parent
          .getByLabel("显示名称", { exact: true })
          .fill("Updated DeepSeek");
        await parent
          .getByRole("button", { name: "预览元数据变更", exact: true })
          .click();
        await parent
          .getByRole("button", { name: "确认服务器元数据", exact: true })
          .click();
        await expect(parent).not.toBeVisible();
        await expect(page).toHaveURL(/model=deepseek/);
        await page
          .getByRole("button", { name: "返回服务器模型列表", exact: true })
          .click();
        await expect(row(ids[0])).toContainText("Updated DeepSeek");
        await row(ids[0]).locator(".sm-row-edit").click();
        await parent.getByLabel("显示名称", { exact: true }).fill("Keep draft");
        writeMode = "conflict";
        await parent
          .getByRole("button", { name: "预览元数据变更", exact: true })
          .click();
        await parent
          .getByRole("button", { name: "确认服务器元数据", exact: true })
          .click();
        await expect(
          parent.getByRole("button", { name: "确认服务器元数据", exact: true }),
        ).toBeDisabled();
        await parent
          .getByRole("button", { name: "返回编辑", exact: true })
          .click();
        await expect(
          parent.getByLabel("显示名称", { exact: true }),
        ).toHaveValue("Keep draft");
        await parent.getByRole("button", { name: "取消", exact: true }).click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "放弃修改", exact: true })
          .click();
        await expect(parent).not.toBeVisible();
        writeMode = "normal";
        await row("z-unpriced").locator(".sm-row-more-trigger").click();
        await page
          .getByRole("menuitem", { name: "删除元数据", exact: true })
          .click();
        const deleting = page.locator(".server-model-dialog");
        await expect(deleting).toContainText("z-unpriced");
        await deleting
          .getByRole("button", { name: "确认服务器元数据", exact: true })
          .click();
        await expect(row("z-unpriced")).toHaveCount(0);
        for (const next of [
          "pricing-error",
          "schedule-error",
          "listing-error",
          "meta-error",
          "empty",
        ]) {
          mode = next;
          await refresh.click();
          await expect(refresh).toBeEnabled();
          if (next === "pricing-error")
            await expect(
              row(ids[0]).locator(".sm-standard-price"),
            ).not.toContainText("$");
          if (next === "schedule-error") {
            await expect(row(ids[0]).locator(".sm-price-badges")).toContainText(
              "时段价未确认",
            );
            await expect(
              row(ids[0]).locator(".sm-price-badges"),
            ).not.toContainText("缓存读取同输入价");
          }
          if (next === "listing-error")
            await expect(row(ids[0]).getByRole("switch")).toBeDisabled();
          if (next === "meta-error" || next === "empty")
            await expect(page.locator("[data-server-model]")).toHaveCount(0);
          await capture(page, next);
          mode = "normal";
          await refresh.click();
          await expect(page.locator("[data-server-model]")).toHaveCount(
            ids.length - 1,
          );
        }
        for (const endpoint of [
          "/api/plaza/meta/configuration",
          "/api/option/pricing",
          "/api/option/time-token-pricing",
          "/api/resource",
          "/api/plaza/models",
          "/api/plaza/listings",
        ])
          assert.ok(
            reads.filter((value) => value === endpoint).length >= 2,
            endpoint,
          );
        report.push({
          checked:
            "listing confirmation, base-price write and exact output, metadata write, conflict draft retained, metadata deletion, all-source refresh, failures and empty",
        });
      }
      report.push({
        language,
        width,
        theme,
        geometry,
        checked:
          "pricing kinds, layout, menu keyboard and bounds, edit tabs, video contract, listing cancel, a11y",
      });
      await writeFile(
        output + "/report.json",
        JSON.stringify({ report, writes, errors }, null, 2),
      );
      console.log("PASS", language, width);
      await page.context().close();
    }
  if (!process.env.MODELS_SKIP_ROLES)
    for (const role of [1, 5, 10]) {
      const page = await openBuild(adapter, current, "zh", role);
      await page.goto("https://alignment.test/console/system/models");
      if (role === 10) {
        await expect(page.locator('[data-system-page="models"]')).toBeVisible();
        await expect(page.locator(".sm-list-refresh")).toBeVisible();
      } else
        await expect(page.locator('[data-system-page="models"]')).toHaveCount(
          0,
        );
      report.push({ role, checked: "model-page permission boundary" });
      console.log("PASS role", role);
      await page.context().close();
    }
  assert.deepEqual(errors, []);
  await writeFile(
    output + "/report.json",
    JSON.stringify({ report, writes, errors }, null, 2),
  );
} finally {
  await browser.close();
}

import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const base = "https://video-ui.test";
const dist = path.resolve("dist");
function quoteNano(raw) {
  const [whole, fraction = ""] = raw.split(".");
  return BigInt(whole) * 1000000000n + BigInt(fraction.padEnd(9, "0"));
}
function usd(value) {
  const digits = value.toString().padStart(10, "0");
  return digits.slice(0, -9) + "." + digits.slice(-9);
}
function uniformMatrix() {
  return {
    resolutions: ["480p", "720p", "1080p", "4k"],
    video_inputs: ["none", "video"],
    token_source: "completion_tokens",
    rows: ["480p", "720p", "1080p", "4k"].flatMap((resolution) =>
      ["none", "video"].map((video_input) => ({
        resolution,
        video_input,
        label: `uniform (${resolution}/${video_input})`,
        status: "priced",
        unit_prices: { tokens: "37" },
        base_usd: "0",
      })),
    ),
  };
}
let browser;
let checks = 0;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/video-pricing", { recursive: true });
  for (const language of ["zh", "en", "ar"])
    for (const width of [1440, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      await context.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      const page = await context.newPage();
      await page.route(`${base}/**`, async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        const extension = path.extname(pathname);
        const target = path.resolve(
          dist,
          extension ? `.${decodeURIComponent(pathname)}` : "index.html",
        );
        assert.ok(target.startsWith(dist + path.sep));
        const types = {
          ".html": "text/html",
          ".js": "application/javascript",
          ".css": "text/css",
          ".svg": "image/svg+xml",
          ".woff2": "font/woff2",
          ".woff": "font/woff",
          ".png": "image/png",
          ".ico": "image/x-icon",
        };
        try {
          await route.fulfill({
            body: await readFile(target),
            contentType: types[extension] ?? "text/html",
          });
        } catch {
          await route.fulfill({ status: 404, body: "Missing fixture asset" });
        }
      });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let version = 1,
        policy = null,
        writes = 0,
        previews = 0;
      const model = {
        model: width === 390 ? "doubao-seedance-2.5" : "fixture-video",
        display_name: "Video fixture",
        model_type: width === 390 ? "" : "video",
        tags: width === 390 ? "" : "video",
        vendor: "openai",
        vendor_display: "OpenAI",
        description: "Fixture",
        context_length: 0,
        max_output: 0,
        max_input: 0,
        official_input_per_m: null,
        official_output_per_m: null,
        official_cache_read_per_m: null,
        official_cache_write_per_m: null,
        official_per_request: null,
        per_request_usd: null,
        score: null,
        compatible_groups: "",
        sort_weight: 0,
        created_at: 0,
        official_reference: "",
      };
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "video-fixture",
            role: 100,
            group: "default",
            status: 1,
            language,
          };
        else if (path === "/api/public/region")
          data = {
            id: "fixture",
            revision: 1,
            default_language: language,
            supported_languages: ["zh", "en", "ar"],
            feature_flags: {},
            timezone: "UTC",
            phone_login_enabled: false,
            registration_enabled: false,
            legal_version: "fixture",
            country_code: "+86",
          };
        else if (path === "/api/plaza/meta/configuration")
          data = { revision: 1, revision_guards: true, models: [model] };
        else if (path === "/api/plaza/listings")
          data = { schema: "model_listings_v1", items: [] };
        else if (path === "/api/option/pricing")
          data = {
            version,
            loaded_version: version,
            atomic_batch: true,
            video_policies: policy ? { [model.model]: policy } : {},
            options: Object.entries({
              model_ratio: {},
              completion_ratio: {},
              model_price: {},
              model_price_expr: {},
              cache_ratio: 1,
              audio_ratio: 1,
            }).map(([key, value]) => ({ key, value: JSON.stringify(value) })),
          };
        else if (path === "/api/service-group/configuration")
          data = {
            revision_guards: true,
            option_version_guard: true,
            account_access_guard: true,
            account_list_validation: true,
            option_version: version,
            loaded_option_version: version,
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
        else if (
          path === `/api/model-pricing/${model.model}` &&
          req.method() === "GET"
        )
          data = {
            model: model.model,
            version,
            loaded_version: version,
            policy,
            eligible: true,
            history: [],
          };
        else if (path === `/api/model-pricing/${model.model}/compile`) {
          const input = req.postDataJSON();
          if (input.policy.expression.includes("unknown"))
            return route.fulfill({
              status: 400,
              json: {
                success: false,
                message: "Unsupported matrix usage field",
              },
            });
          data = { policy: { ...input.policy, matrix: uniformMatrix() } };
        } else if (path === `/api/model-pricing/${model.model}/preview`) {
          previews++;
          const input = req.postDataJSON();
          assert.equal(input.group, "default");
          if (input.policy.schema === 2) {
            const row = input.policy.matrix.rows.find(
              (row) =>
                row.resolution === input.facts.resolution &&
                row.video_input === input.facts.video_input,
            );
            if (!row || !["priced", "free"].includes(row.status))
              return route.fulfill({
                status: 400,
                json: {
                  success: false,
                  message: "Video combination is unpriced or unsupported",
                },
              });
            const items = [];
            let charge = 0n;
            if (row.status === "priced") {
              charge = quoteNano(row.base_usd);
              if (charge > 0n)
                items.push({
                  field: "base",
                  quantity: "1",
                  unit: "task",
                  unit_usd: row.base_usd,
                  usd: usd(charge),
                });
              for (const field of ["tokens", "input_images"]) {
                if (
                  !row.unit_prices[field] ||
                  quoteNano(row.unit_prices[field]) === 0n
                )
                  continue;
                const quantity =
                  input.facts[field === "tokens" ? "completion_tokens" : field];
                const amount =
                  (BigInt(quantity) * quoteNano(row.unit_prices[field])) /
                  (field === "tokens" ? 1000000n : 1n);
                charge += amount;
                items.push({
                  field: field === "tokens" ? "completion_tokens" : field,
                  quantity,
                  unit: field === "tokens" ? "million_tokens" : "image",
                  unit_usd: row.unit_prices[field],
                  usd: usd(amount),
                });
              }
            }
            return route.fulfill({
              json: {
                success: true,
                data: {
                  version,
                  schema: 2,
                  base_usd: usd(charge),
                  final_nano: charge.toString(),
                  reserve_nano: quoteNano(
                    input.policy.max_charge_usd,
                  ).toString(),
                  time_window: "",
                  evidence: { matched_tier: row.label, items },
                },
              },
            });
          }
          assert.equal("resolution" in input.facts, false);
          assert.equal("video_input" in input.facts, false);
          const nano =
            input.policy.mode === "per_request"
              ? "200000000"
              : input.policy.mode === "per_token"
                ? "160000000"
                : "200000000";
          data = {
            version,
            schema: 1,
            base_usd: "0.200000000",
            final_nano: nano,
            reserve_nano: "1000000000",
            time_window: "",
            evidence: {},
          };
        } else if (
          path === `/api/model-pricing/${model.model}` &&
          req.method() === "PUT"
        ) {
          const input = req.postDataJSON();
          assert.equal(input.expected_version, version);
          writes++;
          version++;
          policy = { ...input.policy, revision: version };
          data = {
            version,
            loaded_version: version,
            current_process_loaded: true,
          };
        } else if (path === "/api/resource")
          data = {
            revision: 1,
            snapshot: null,
            placements: {},
            regions: {},
            updated_at: 0,
            affects_gateway_routing: false,
          };
        else if (path === "/api/plaza/models")
          data = {
            total: 1,
            page: 1,
            page_size: 100,
            group: "default",
            items: [
              {
                id: model.model,
                protocols: ["OpenAI"],
                available_groups: ["default"],
                is_available: true,
                channel_count: 1,
                pricing: {},
              },
            ],
          };
        else if (path === "/api/option/time-token-pricing")
          data = {
            version,
            loaded_version: version,
            schema: "weekly_token_prices_v1",
            revision_guards: true,
            billing_active: true,
            token_only: true,
            asynchronous_tasks: true,
            multiplier_behavior: "stacked",
            rules: {},
          };
        else if (path.startsWith("/api/plaza/models/"))
          data = { model: { protocols: ["OpenAI"], pricing: {} } };
        else if (req.method() !== "GET")
          return route.fulfill({
            status: 400,
            json: { success: false, message: "Unexpected write" },
          });
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`${base}/console/system/models`);
      await page
        .locator('select:has(option[value="video"])')
        .selectOption("video");
      await page
        .locator(`[data-server-model="${model.model}"] .sm-row-edit`)
        .click();
      const dialog = page.locator(".sm-model-inspector");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("tab").nth(1).click();
      const editor = dialog.locator(".video-pricing-editor");
      await expect(editor).toBeVisible();
      await expect(editor.locator(".vp-modes button")).toHaveCount(3);
      await editor.locator(".vp-money input").first().fill("0.20");
      await dialog.getByRole("tab").nth(0).click();
      await dialog.getByRole("tab").nth(1).click();
      await expect(editor.locator(".vp-money input").first()).toHaveValue(
        "0.20",
      );
      assert.equal(await dialog.locator(".server-pricing-dialog").count(), 0);
      const primary = dialog.locator(".task-dialog-footer .button-primary");
      await expect(primary).toBeEnabled();
      await primary.click();
      await expect(editor.locator(".vp-review")).toBeVisible();
      assert.equal(writes, 0);
      assert.ok(previews > 0);
      await primary.click();
      await expect(editor.locator('[role="status"]')).toBeVisible();
      assert.equal(writes, 1);
      assert.equal(policy.mode, "per_request");
      await editor.locator(".vp-modes button").nth(0).click();
      await editor.locator(".vp-money input").nth(0).fill("8");
      await editor.locator(".vp-money input").nth(1).fill("1");
      await expect(primary).toBeEnabled();
      await primary.click();
      await expect(editor.locator(".vp-result")).toContainText("0.160000000");
      await editor.locator(".vp-review button").click();
      await editor.locator(".vp-modes button").nth(2).click();
      await expect(editor.locator("textarea")).toHaveValue(
        "total_output_seconds * 0.05",
      );
      await editor.locator(".vp-visual-fields input").first().fill("0.07");
      await expect(editor.locator("textarea")).toHaveValue(
        "total_output_seconds * 0.07",
      );
      await editor
        .locator("textarea")
        .fill("max(0.10, total_output_seconds * 0.07)");
      await expect(editor.locator(".vp-visual-fields")).toHaveCount(0);
      await editor.locator("textarea").fill("total_output_seconds * 0.07");
      await editor.locator(".vp-money input").nth(1).fill("1");
      await editor.locator(".vp-heading button").click();
      await expect(dialog).toHaveClass(/sm-model-inspector--expanded/);
      await editor
        .locator("[data-video-expression-type]")
        .selectOption("matrix");
      const matrix = editor.locator(".vp-matrix");
      await expect(matrix.locator("tbody tr")).toHaveCount(8);
      const row = matrix.locator('[data-matrix-row="720p/none"]');
      await row.locator("input").nth(0).fill("37");
      await row.locator("input").nth(1).fill("0.1");
      await row.locator("select").selectOption("priced");
      await matrix.locator('input[type="checkbox"]').check();
      await row.locator("input").nth(1).fill("0.02");
      await editor.locator(".vp-samples .vp-money input").nth(1).fill("2");
      await primary.click();
      await expect(editor.locator(".vp-result")).toContainText("0.880000000");
      await expect(editor.locator(".vp-result")).toContainText("720p-none");
      await editor.locator(".vp-review button").click();
      await editor
        .locator("[data-video-expression-type]")
        .selectOption("numeric");
      await expect(editor.locator("textarea")).toHaveValue(
        "total_output_seconds * 0.07",
      );
      await primary.click();
      await expect(editor.locator(".vp-review")).toBeVisible();
      await editor.locator(".vp-review button").click();
      await editor
        .locator("[data-video-expression-type]")
        .selectOption("matrix");
      await expect(row.locator("input").nth(0)).toHaveValue("37");
      await dialog.getByRole("tab").nth(0).click();
      await dialog.getByRole("tab").nth(1).click();
      await expect(row.locator("input").nth(1)).toHaveValue("0.02");
      const fill = matrix.locator(".vp-matrix-fill");
      await matrix.locator("details").first().locator("summary").click();
      await fill.locator("input").fill("0.08");
      await fill.getByRole("button").click();
      await fill.getByRole("button").click();
      await expect(row.locator("input").nth(0)).toHaveValue("0.08");
      await row.locator("input").nth(0).fill("37");
      await matrix.locator(".vp-matrix-tools button").nth(1).click();
      await matrix.locator("textarea").fill('tier("bad", u("unknown") * 1)');
      await matrix.locator(".vp-form button").click();
      await expect(editor.locator('[role="alert"]').last()).toBeVisible();
      await expect(matrix.locator("textarea")).toHaveValue(
        'tier("bad", u("unknown") * 1)',
      );
      await matrix
        .locator("textarea")
        .fill('tier("uniform", u("tokens") * 37 / 1000000)');
      await matrix.locator(".vp-form button").click();
      await expect(matrix.locator("tbody tr")).toHaveCount(8);
      await primary.click();
      await expect(editor.locator(".vp-review")).toBeVisible();
      assert.equal(writes, 1);
      await primary.click();
      await expect(editor.locator('[role="status"]').first()).toBeVisible();
      assert.equal(writes, 2);
      assert.equal(policy.schema, 2);
      await expect(matrix.locator("tbody tr")).toHaveCount(8);
      await matrix.locator("tbody tr").first().scrollIntoViewIfNeeded();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      if (language === "ar")
        assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
      const axe = await new AxeBuilder({ page })
        .include(".sm-model-inspector")
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((item) =>
          ["serious", "critical"].includes(item.impact),
        ),
        [],
      );
      await page.screenshot({
        path: `test-results/video-pricing/${language}-${width}.png`,
        fullPage: true,
      });
      assert.deepEqual(errors, []);
      checks += 27;
      await context.close();
    }
  console.log(
    JSON.stringify({
      checks,
      sizes: [1440, 390],
      languages: ["zh", "en", "ar"],
    }),
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
}

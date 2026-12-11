import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 15000 });
const probe = net.createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser,
  checks = 0;
try {
  await server.listen();
  console.log("Standard models server ready");
  browser = await chromium.launch({ channel: "chrome", headless: true });
  console.log("Standard models browser ready");
  await mkdir("test-results/standard-models-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
          viewport: { width, height: 1000 },
          reducedMotion: "reduce",
        }),
        page = await context.newPage(),
        errors = [],
        reads = [],
        writes = [];
      page.setDefaultTimeout(15_000);
      page.setDefaultNavigationTimeout(30_000);
      console.log(`Checking ${language} at ${width}px`);
      let mode = "normal",
        role = 100,
        revision = 1;
      const models = Array.from({ length: 24 }, (_, i) => ({
        model:
          ["fixture-text", "fixture-image", "fixture-audio", "fixture-video"][
            i
          ] ?? `z-fixture-model-${i}`,
        display_name:
          ["Text model", "Image model", "Audio model", "Video model"][i] ??
          `Model ${i}`,
        vendor: "openai",
        vendor_display: "OpenAI",
        tags: ["text", "image", "audio", "video"][i] ?? "text",
        description: "Server fixture",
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
        official_reference: JSON.stringify({
          source_url: "https://example.test/pricing",
          retrieved_at: "2026-11-30T12:00:00Z",
        }),
      }));
      let listing;
      page.on("pageerror", (e) => errors.push(e.message));
      // Relay local assets through Node to avoid browser loopback restrictions.
      await page.route(`http://127.0.0.1:${port}/**`, async (route) => {
        const response = await fetch(route.request().url());
        await route.fulfill({
          status: response.status,
          contentType: response.headers.get("content-type") ?? "application/octet-stream",
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (req.method() !== "GET") {
          writes.push(path);
          if (path === "/api/plaza/listings") {
            const input = req.postDataJSON();
            assert.equal(input.expected_revision, listing?.revision ?? 0);
            listing = {
              model: input.model,
              listed: input.listed,
              revision: (listing?.revision ?? 0) + 1,
              updated_at: 1,
            };
            return route.fulfill({ json: { success: true, data: listing } });
          }
          if (path === "/api/plaza/meta") {
            const body = req.postDataJSON();
            assert.equal(body.expected_catalog_revision, revision);
            if (mode === "create-metadata") {
              assert.equal(body.model, "nm1-fixture");
              assert.equal(body.context_length, 1279263);
              assert.equal(body.max_input, 1229);
              assert.equal(body.max_output, 1279263);
              const { expected_catalog_revision, ...saved } = body;
              models.push(saved);
              revision++;
              return route.fulfill({
                json: { success: true, data: { meta: saved, revision } },
              });
            }
            if (mode === "save-metadata") {
              assert.equal(body.model, "fixture-text");
              assert.equal(body.official_input_per_m, 0);
              assert.equal(body.official_reference, "");
              const { expected_catalog_revision, ...saved } = body;
              models[models.findIndex(row => row.model === saved.model)] = saved;
              revision++;
              return route.fulfill({ json: { success: true, data: { meta: saved, revision } } });
            }
            assert.equal(body.official_input_per_m, 9876);
            return route.fulfill({
              status: 409,
              json: { success: false, message: "Catalog conflict" },
            });
          }
          return route.fulfill({
            status: 400,
            json: { success: false, message: "Writes are not allowed" },
          });
        }
        reads.push(url);
        let data;
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "models-fixture",
            role,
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
            timezone: "UTC",
            phone_login_enabled: false,
            registration_enabled: false,
            legal_version: "fixture",
            country_code: "+86",
          };
        else if (path === "/api/plaza/listings")
          data = {
            schema: "model_listings_v1",
            items: listing ? [listing] : [],
          };
        else if (path === "/api/plaza/meta/configuration") {
          if (mode === "metadata-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          data = {
            revision,
            revision_guards: true,
            models: mode === "empty" ? [] : models,
          };
        } else if (path === "/api/option/pricing") {
          if (mode === "pricing-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          const maps = {
            model_ratio: Object.fromEntries(
              models.map((m) => [
                m.model,
                m.model === "fixture-audio" ? 0 : 1.25,
              ]),
            ),
            completion_ratio: Object.fromEntries(
              models.map((m) => [m.model, 4]),
            ),
            model_price: { "fixture-image": 0.04 },
            model_price_expr: { "fixture-video": "duration * 0.5" },
            cache_ratio: 1,
            audio_ratio: 1,
          };
          data = {
            version: 1,
            loaded_version: 1,
            atomic_batch: true,
            options: Object.entries(maps).map(([key, value]) => ({
              key,
              value: JSON.stringify(value),
            })),
          };
        } else if (path === "/api/option/history") {
          if (mode === "history-error") return route.fulfill({ status: 503, json: { success: false, message: "Unavailable" } });
          data = [{ id: 1, version: 1, key: "model_ratio", old_value: '{"fixture-text":0.5}', new_value: '{"fixture-text":1.25}', created_at: 1700000000 }];
        } else if (path === "/api/service-group/configuration") {
          data = { revision_guards: true, option_version_guard: true, account_access_guard: true, account_list_validation: true, option_version: 1, loaded_option_version: 1, group_ratios: { default: 1 }, groups: [{ id: 1, revision: 1, group_id: "default", name: "Default", description: "", enabled: true, visibility: "common", account_ids: [], multiplier: "1", created_at: 0, updated_at: 0 }] };
        } else if (path === "/api/option/time-token-pricing") {
          data = { version: 1, loaded_version: 1, atomic_batch: true, schema: "weekly_token_prices_v1", revision_guards: true, billing_active: true, token_only: true, asynchronous_tasks: true, multiplier_behavior: "stacked", rules: {} };
        } else if (path.startsWith("/api/plaza/models/")) {
          data = { model: { protocols: ["OpenAI Chat Completions", "OpenAI Responses"], pricing: {} } };
        } else if (path === "/api/resource") {
          if (mode === "resources-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          data = {
            revision: 1,
            snapshot: null,
            placements: {},
            regions: {},
            updated_at: 0,
            affects_gateway_routing: false,
          };
        } else if (path === "/api/plaza/models") {
          if (mode === "coverage-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          const items = models.map(({ model: id }) => ({
            id,
            available_groups:
              id === "fixture-video"
                ? []
                : ["default", "pro", "ultra", "partner"],
            channel_count: id === "fixture-video" ? 0 : 2,
            is_available: id !== "fixture-video",
          }));
          data = {
            total: items.length,
            page: Number(url.searchParams.get("page")),
            page_size: 100,
            items,
          };
        } else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${port}/console/system/models`);
      await expect(page.locator("[data-server-model]"))
        .toHaveCount(20)
        .catch(async (error) => {
          console.error(
            JSON.stringify({
              errors,
              body: await page.locator("body").innerText(),
              reads: reads.map((u) => u.pathname),
            }),
          );
          throw error;
        });
      await expect(page.locator(".sm-availability.is-available")).toHaveCount(
        19,
      );
      await expect(page.locator(".sm-model-table thead th")).toHaveCount(8);
      assert.ok(
        await page
          .locator(".sm-model-table th")
          .evaluateAll((nodes) =>
            nodes.every((node) => node.scrollWidth <= node.clientWidth + 1),
          ),
      );
      await expect(page.locator(".management-section-navigation")).toHaveCount(
        0,
      );
      await expect(
        page.locator("[data-server-model=fixture-image] .sm-base-price"),
      ).toContainText("$0.04");
      await expect(
        page.locator("[data-server-model=fixture-audio] .sm-base-price"),
      ).toContainText("$0");
      await expect(page.locator(".sm-reference").first()).toContainText(
        "2026-11-30",
      );
      assert.ok(
        await page
          .locator(".sm-model-table")
          .evaluate((node) => node.clientHeight === node.scrollHeight),
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      if (language === "ar")
        assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
      const axe = await new AxeBuilder({ page })
        .include("main")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((v) =>
          ["serious", "critical"].includes(v.impact),
        ),
        [],
      );
      await page.screenshot({
        path: `test-results/standard-models-layout/${language}-${width}.png`,
        fullPage: true,
      });
      checks++;
      {
        const edit = page.locator('[data-server-model="fixture-text"]').getByRole("button").last();
        await edit.click();
        const dialog = page.locator(".sm-model-inspector");
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole("tab")).toHaveCount(4);
        await expect(dialog.locator('input[readonly]')).toHaveValue("fixture-text");
        const rect = await dialog.boundingBox();
        assert.ok(rect.y === 0 && rect.height === 1000 && rect.x >= 0 && rect.x + rect.width <= width + 1);
        assert.ok(language === "ar" ? rect.x < 1 : rect.x + rect.width >= width - 1);
        for (let tab = 0; tab < 4; tab++) {
          await dialog.getByRole("tab").nth(tab).click();
          await expect(dialog.getByRole("tabpanel")).toBeVisible();
          if (tab === 0) await expect(dialog.locator(".sm-protocols input")).toHaveCount(2);
          if (tab === 1) await expect(dialog.locator(".sm-price-estimate output")).toContainText("$0.019000000");
          if (tab === 2) await expect(dialog.locator('.sm-official-editor input').first()).toHaveValue("9876");
          if (tab === 3) await expect(dialog.locator(".sm-price-history li")).toHaveCount(1);
          assert.ok(await dialog.locator("[data-overlay-body]").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
          const scan = await new AxeBuilder({ page }).include(".sm-model-inspector").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
          assert.deepEqual(scan.violations.map(row => ({id: row.id, targets: row.nodes.map(node => node.target)})), []);
          await page.screenshot({ path: `test-results/standard-models-layout/editor-${language}-${width}-${tab}.png` });
          checks++;
        }
        if (language === "en" && width === 1920) {
          mode = "history-error";
          await dialog.getByRole("tab").nth(0).click();
          await dialog.getByRole("tab").nth(3).click();
          await expect(dialog.locator(".sm-price-history [role=alert]")).toBeVisible();
          await expect(dialog.locator(".sm-price-history li")).toHaveCount(0);
          mode = "normal";
          await dialog.getByRole("tab").nth(0).click();
          await dialog.getByRole("textbox", {name: "Display name", exact: true}).fill("Edited model");
          await dialog.getByRole("tab").nth(2).click();
          await dialog.locator(".sm-official-editor input").first().fill("0");
          await dialog.getByRole("tab").nth(0).click();
          await expect(dialog.getByRole("textbox", {name: "Display name", exact: true})).toHaveValue("Edited model");
          await page.keyboard.press("Escape");
          await expect(page.getByRole("alertdialog")).toBeVisible();
          await page.getByRole("button", {name: "Keep editing", exact: true}).click();
          await dialog.getByRole("button", {name: "Review metadata changes", exact: true}).click();
          await expect(dialog.locator(".sm-review .sm-references dd").first()).toHaveText("0");
          mode = "save-metadata";
          await dialog.getByRole("button", {name: "Confirm server metadata", exact: true}).click();
          await expect(dialog).toHaveCount(0);
          assert.deepEqual(writes, ["/api/plaza/meta"]);
          assert.equal(models.find(row => row.model === "fixture-text").official_input_per_m, 0);
          await page.getByRole("button", {name: "Back to server model list", exact: true}).click();
          writes.splice(0);
          mode = "normal";
          checks += 3;
        } else {
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(edit).toBeFocused();
        }
      }
      if (width === 390) {
        const edit = page
          .locator("[data-server-model]")
          .first()
          .getByRole("button")
          .last();
        await edit.scrollIntoViewIfNeeded();
        await edit.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page
          .getByRole("button", {
            name:
              language === "zh"
                ? "取消"
                : language === "ar"
                  ? "إلغاء"
                  : "Cancel",
            exact: true,
          })
          .click();
        await expect(edit).toBeFocused();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        await page.screenshot({
          path: `test-results/standard-models-layout/${language}-${width}-actions.png`,
        });
        checks++;
      }
      if (language === "en" && width === 1920) {
        const control = page.getByRole("button", {
          name: "Change listing fixture-text",
          exact: true,
        });
        await control.click();
        await expect(page.getByRole("alertdialog")).toContainText(
          "rejects new calls",
        );
        await page
          .getByRole("button", { name: "Confirm change", exact: true })
          .click();
        await expect(control).toHaveText("Unlisted");
        assert.equal(listing.listed, false);
        checks++;
        const table = page.locator(".sm-model-table");
        await page.getByRole("button", { name: "Next", exact: true }).click();
        await expect(page.locator("[data-server-model]")).toHaveCount(4);
        await page
          .getByRole("combobox", { name: "Model type", exact: true })
          .selectOption("audio");
        await expect(page.locator("[data-server-model]")).toHaveCount(1);
        await page
          .getByRole("combobox", { name: "Model type", exact: true })
          .selectOption("");
        await page
          .getByRole("textbox", { name: "Search models", exact: true })
          .fill("fixture-image");
        await expect(page.locator("[data-server-model]")).toHaveCount(1);
        await page
          .getByRole("button", {
            name: "Edit model fixture-image",
            exact: true,
          })
          .click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(
          page.getByRole("button", {
            name: "Edit model fixture-image",
            exact: true,
          }),
        ).toBeFocused();
        assert.deepEqual(writes, ["/api/plaza/listings"]);
        await page
          .getByRole("button", {
            name: "Edit model fixture-image",
            exact: true,
          })
          .click();
        await page
          .getByRole("textbox", {
            name: "Display name",
            exact: true,
          })
          .fill("Updated fixture");
        await page
          .getByRole("button", { name: "Review metadata changes", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Confirm server metadata", exact: true })
          .click();
        await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
        await page
          .getByRole("button", { name: "Back to edit", exact: true })
          .click();
        await expect(
          page.getByRole("textbox", {
            name: "Display name",
            exact: true,
          }),
        ).toHaveValue("Updated fixture");
        assert.deepEqual(writes, ["/api/plaza/listings", "/api/plaza/meta"]);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.getByRole("button", { name: "Discard changes", exact: true }).click();
        await page.locator(".sm-model-identity").click();
        await page
          .getByRole("button", {
            name: "Back to server model list",
            exact: true,
          })
          .click();
        await expect(
          page.getByRole("textbox", { name: "Search models", exact: true }),
        ).toHaveValue("fixture-image");
        checks++;
        await page
          .getByRole("textbox", { name: "Search models", exact: true })
          .fill("");
        await page
          .getByRole("button", { name: "+ Add standard model", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.locator(".sm-management-tools summary").click();
        await expect(
          page.getByRole("button", {
            name: "Import official references",
            exact: true,
          }),
        ).toBeVisible();
        const refresh = page.getByRole("button", {
          name: "Refresh models",
          exact: true,
        });
        for (const failure of [
          "pricing-error",
          "resources-error",
          "coverage-error",
        ]) {
          mode = failure;
          await page.reload();
          await expect(
            page.locator(".standard-model-list [role=alert]"),
          ).toBeVisible();
          if (failure === "pricing-error")
            await expect(
              page.locator(".sm-base-price").first(),
            ).not.toContainText("$");
          if (failure === "resources-error")
            await expect(page.locator(".sm-coverage").first()).toContainText(
              "\u2014",
            );
          if (failure === "coverage-error")
            await expect(
              page.locator(".sm-availability.is-available"),
            ).toHaveCount(0);
          checks++;
        }
        mode = "metadata-error";
        await page.reload();
        await expect(
          page.locator(".server-model-metadata > [role=alert]"),
        ).toBeVisible();
        await expect(page.locator("[data-server-model]")).toHaveCount(0);
        await expect(
          page.getByRole("button", {
            name: "+ Add standard model",
            exact: true,
          }),
        ).toBeDisabled();
        mode = "empty";
        await page.reload();
        await expect(page.locator(".sm-model-table tbody")).toContainText(
          "No matching models",
        );
        await expect(page.locator("[data-server-model]")).toHaveCount(0);
        checks += 2;
      }
      mode = "normal";
      await page.goto(`http://127.0.0.1:${port}/console/system/models`);
      await expect(page.locator("[data-server-model]")).toHaveCount(20);
      await page.locator(".cm-heading .cm-actions button").click();
      const createDialog = page.locator(".sm-model-inspector");
      await expect(createDialog).toBeVisible();
      await createDialog
        .locator(".sm-basic-fields .cm-form > label")
        .nth(0)
        .locator("input")
        .fill("GLM fixture");
      await createDialog
        .locator(".sm-basic-fields .cm-form > label")
        .nth(1)
        .locator("input")
        .fill("nm1-fixture");
      const tokenFields = createDialog.locator("input[aria-invalid]");
      const reviewButton = createDialog
        .locator(".task-dialog-footer button")
        .last();
      await tokenFields.nth(0).fill("1Kx");
      await expect(reviewButton).toBeDisabled();
      await expect(createDialog.getByRole("alert")).toBeVisible();
      await expect(tokenFields.nth(0)).toHaveAttribute("aria-invalid", "true");
      await tokenFields.nth(0).fill("1.22M");
      await page.keyboard.press("Tab");
      await expect(tokenFields.nth(0)).toHaveValue("1279263");
      await expect(createDialog.getByRole("alert")).toHaveCount(0);
      await createDialog.locator(".sm-advanced-fields summary").click();
      await tokenFields.nth(1).fill("1.2K");
      await tokenFields.nth(2).fill("1.22M");
      await page.keyboard.press("Tab");
      await expect(tokenFields.nth(1)).toHaveValue("1229");
      await expect(tokenFields.nth(2)).toHaveValue("1279263");
      await createDialog.getByRole("tab").nth(2).click();
      await createDialog.getByRole("tab").nth(0).click();
      await expect(
        createDialog.locator("input[aria-invalid]").nth(0),
      ).toHaveValue("1279263");
      await expect(reviewButton).toBeEnabled();
      await page.screenshot({
        path: `test-results/standard-models-layout/create-${language}-${width}.png`,
      });
      const writeCount = writes.length;
      await reviewButton.click();
      await expect(createDialog.locator(".sm-review")).toContainText(
        "1279263 / 1279263",
      );
      assert.equal(writes.length, writeCount);
      mode = "create-metadata";
      await reviewButton.click();
      await expect(createDialog).toHaveCount(0);
      assert.deepEqual(writes.slice(writeCount), ["/api/plaza/meta"]);
      await expect(page).toHaveURL(/model=nm1-fixture/);
      checks += 4;
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`Standard models layout: ${checks} checks passed`);
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await browser?.close();
  await server.close();
}

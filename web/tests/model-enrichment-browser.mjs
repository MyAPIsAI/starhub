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
let browser;
try {
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/model-enrichment", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors = [],
        writes = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      const stamp = Math.floor(Date.now() / 1000);
      const rows = [
        "glm-5.2",
        "glm-5.3",
        "kimi-k3",
        "deepseek-v4.1-flash-1017",
      ].map((model) => ({
        model,
        model_type: "text",
        vendor: "zai",
        vendor_display: "Fixture",
        display_name: model,
        tags: "",
        description: "Verified source fixture",
        context_length: 0,
        max_input: 0,
        max_output: 0,
        official_input_per_m: 1.4,
        official_output_per_m: 4.4,
        official_cache_read_per_m: 0.26,
        official_cache_write_per_m: null,
        official_per_request: null,
        per_request_usd: null,
        score: null,
        compatible_groups: "",
        sort_weight: 0,
        created_at: 0,
        official_reference: JSON.stringify({
          source_url: "https://docs.z.ai/guides/overview/pricing",
          currency: "USD",
          unit: "per_million_tokens",
          retrieved_at: new Date(stamp * 1000).toISOString(),
        }),
        enrichment: {
          model,
          provider: "zai",
          official_model: "glm-5.2",
          version: "glm-5.2",
          region: "global",
          revision: 1,
          locked: false,
          type_status: "complete",
          price_status: "complete",
          last_error: "",
          fetched_at: stamp,
          type_fetched_at: stamp,
          next_attempt_at: stamp + 3600,
          snapshot: JSON.stringify({
            type_source_url: "https://docs.z.ai/guides/llm/glm-5.2",
            price_source_url: "https://docs.z.ai/guides/overview/pricing",
            conditions:
              "Global USD per million tokens; standard real-time API prices.",
            variants: [
              {
                name: "peak",
                conditions: "UTC weekday peak hours",
                prices: { input_per_m: "1.4", output_per_m: "4.4" },
              },
            ],
          }),
        },
      }));
      let conflict = false;
      let catalogRevision = 1;
      let drifted = false;
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          p = url.pathname;
        if (!p.startsWith("/api/")) return route.continue();
        let data;
        if (req.method() !== "GET") {
          assert.equal(p, "/api/plaza/meta/enrichment");
          const body = req.postDataJSON();
          writes.push(body);
          if (conflict) {
            if (!drifted) {
              rows.find((r) => r.model === body.model).enrichment.revision++;
              catalogRevision++;
              drifted = true;
            }
            return route.fulfill({
              status: 409,
              json: { success: false, message: "Binding changed" },
            });
          }
          const row = rows.find((r) => r.model === body.model);
          assert.equal(body.expected_revision, row.enrichment.revision);
          assert.equal(body.expected_catalog_revision, catalogRevision);
          Object.assign(row.enrichment, {
            locked: body.locked,
            revision: row.enrichment.revision + 1,
            type_status: body.locked ? "locked" : "pending",
            price_status: body.locked ? "locked" : "pending",
          });
          return route.fulfill({
            json: { success: true, data: { queued: !body.locked } },
          });
        }
        if (p === "/api/user/self")
          data = {
            id: 1,
            username: "fixture",
            role: 100,
            status: 1,
            group: "default",
            language,
          };
        else if (p === "/api/public/region")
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
        else if (p === "/api/plaza/meta/configuration")
          data = {
            revision: catalogRevision,
            revision_guards: true,
            models: rows,
          };
        else if (p === "/api/plaza/meta/enrichment/history") {
          assert.equal(url.searchParams.get("model"), "glm-5.2");
          data = [
            {
              id: 1,
              model: "glm-5.2",
              event: "source",
              before: "{}",
              after: JSON.stringify({
                price_source_url: "https://docs.z.ai/guides/overview/pricing",
                input_per_m: "1.4",
              }),
              conflicts: "[]",
              created_at: stamp,
            },
          ];
        } else if (p === "/api/plaza/listings")
          data = { schema: "model_listings_v1", items: [] };
        else if (p === "/api/plaza/models")
          data = {
            total: 4,
            page: 1,
            page_size: 100,
            items: rows.map((r) => ({
              id: r.model,
              available_groups: ["default"],
              channel_count: 1,
              is_available: true,
            })),
          };
        else if (p === "/api/resource")
          data = {
            revision: 1,
            snapshot: null,
            placements: {},
            regions: {},
            updated_at: 0,
            affects_gateway_routing: false,
          };
        else if (p === "/api/option/pricing")
          data = {
            version: 1,
            loaded_version: 1,
            atomic_batch: true,
            options: [
              [
                "model_ratio",
                Object.fromEntries(rows.map((r) => [r.model, 1])),
              ],
              [
                "completion_ratio",
                Object.fromEntries(rows.map((r) => [r.model, 2])),
              ],
              ["model_price", {}],
              ["model_price_expr", {}],
              ["cache_ratio", 1],
              ["audio_ratio", 1],
            ].map(([key, value]) => ({ key, value: JSON.stringify(value) })),
          };
        else if (p === "/api/option/time-token-pricing")
          data = {
            version: 1,
            loaded_version: 1,
            revision_guards: true,
            schema: "weekly_token_prices_v1",
            billing_active: true,
            token_only: true,
            asynchronous_tasks: true,
            multiplier_behavior: "stacked",
            rules: {},
          };
        else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        await route.fulfill({ json: { success: true, data } });
      });
      await page.goto(base + "/console/system/models");
      await expect(page.locator("[data-server-model]"))
        .toHaveCount(4)
        .catch(async (error) => {
          console.error(
            JSON.stringify({
              language,
              width,
              errors,
              body: (await page.locator("body").innerText()).slice(0, 2200),
            }),
          );
          throw error;
        });
      const row = page.locator('[data-server-model="glm-5.2"]');
      await expect(row.locator("td").nth(1)).toHaveText(
        language === "zh"
          ? "文本对话"
          : language === "ar"
            ? "محادثة نصية"
            : "Text chat",
      );
      await expect(row.locator(".sm-reference")).not.toContainText("未填写");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `test-results/model-enrichment/list-${language}-${width}.png`,
        fullPage: true,
      });
      await row.locator(".sm-reference").click();
      const panel = page.locator(".sm-enrichment");
      await expect(panel).toBeVisible();
      await expect(
        panel.locator('a[href="https://docs.z.ai/guides/overview/pricing"]'),
      ).toBeVisible();
      const variants = panel
        .locator("details")
        .filter({ has: page.locator("h3") });
      await variants.locator("summary").focus();
      await page.keyboard.press("Enter");
      await expect(variants).toHaveAttribute("open", "");
      await expect(panel).toContainText("$1.4");
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({
        path: `test-results/model-enrichment/normal-${language}-${width}.png`,
        fullPage: true,
      });
      await panel.getByRole("checkbox").check();
      await panel.getByRole("button").first().click();
      await expect.poll(() => writes.length).toBe(1);
      assert.equal(writes[0].locked, true);
      await expect(panel.locator(":scope > p[role=status]")).toBeVisible();
      await panel.getByRole("checkbox").uncheck();
      conflict = true;
      await panel.getByRole("button").first().click();
      await expect(panel.getByRole("alert")).toBeVisible();
      await expect(panel.getByRole("checkbox")).not.toBeChecked();
      await panel.getByRole("button").nth(1).click();
      await expect(panel.locator(".sm-enrichment-review")).toBeVisible();
      await expect(panel.getByRole("checkbox")).not.toBeChecked();
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({
        path: `test-results/model-enrichment/review-${language}-${width}.png`,
        fullPage: true,
      });
      await panel.locator(".sm-enrichment-review button").click();
      assert.equal(writes.length, 2);
      conflict = false;
      await panel.getByRole("button").first().click();
      await expect.poll(() => writes.length).toBe(3);
      assert.equal(writes[2].expected_catalog_revision, 2);
      assert.equal(writes[2].locked, false);
      await expect(panel.getByRole("alert")).toHaveCount(0);
      const history = panel.locator(".sm-enrichment-history > details").last();
      await history.locator(":scope > summary").click();
      await expect(history.locator("details")).toHaveCount(1);
      await history.locator("details summary").click();
      await expect(history.locator("pre").last()).toContainText("1.4");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({
        path: `test-results/model-enrichment/details-${language}-${width}.png`,
        fullPage: true,
      });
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
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS enrichment ${language} ${width}`);
    }
} finally {
  await browser?.close();
  await server.close();
}

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import net from "node:net";
import { assertSingleSelectIndicator } from "./select-indicator.mjs";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = await createServer({ server: { host: "127.0.0.1", port, strictPort: true }, logLevel: "error" });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/pricing-layout", { recursive: true });
  for (const language of ["zh", "en", "ar"])
    for (const width of [960, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 } });
      const page = await context.newPage();
      const errors = [];
      const writes = [];
      let completion = 28, version = 1;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript((lang) => localStorage.setItem("xy-language", lang), language);
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
        let data = [];
        if (path === "/api/user/self") data = { id: 7, role: 100, username: "fixture", group: "default", status: 1, language };
        else if (path === "/api/public/region") data = { id: "fixture", default_language: language, supported_languages: ["zh", "en", "ar"], feature_flags: {}, timezone: "UTC" };
        else if (path === "/api/status") data = { resource_provider_mode: false };
        else if (path === "/api/option/pricing") {
          if (route.request().method() === "PUT") {
            const body = route.request().postDataJSON();
            writes.push(body);
            assert.equal(body.expected_version, 1);
            assert.equal(JSON.parse(body.options.find((option) => option.key === "model_ratio").value)["glm-5.2"], 8);
            completion = JSON.parse(body.options.find((option) => option.key === "completion_ratio").value)["glm-5.2"];
            assert.equal(completion, 3.5);
            version = 3;
            return route.fulfill({ json: { success: true, data: { version, loaded_version: version } } });
          }
          data = { version, loaded_version: version, atomic_batch: true, options: Object.entries({ model_ratio: '{"glm-5.2":8}', completion_ratio: JSON.stringify({ "glm-5.2": completion }), model_price: "{}", model_price_expr: "{}", cache_ratio: "0.5", audio_ratio: "40" }).map(([key, value]) => ({ key, value })) };
        }
        else if (path === "/api/plaza/meta/configuration") data = { revision: 1, revision_guards: true, models: [{ model: "glm-5.2", vendor: "zai", vendor_display: "ZAI", description: "", tags: "text", compatible_groups: "", context_length: 0, max_output: 0, sort_weight: 0, created_at: 0, score: null, official_input_per_m: null, official_output_per_m: null, official_cache_read_per_m: null, official_cache_write_per_m: null, official_per_request: null, per_request_usd: null }] };
        await route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/console/system/pricing`);
      try { await expect(page.locator(".stp-table tbody")).toContainText("glm-5.2"); }
      catch (error) { console.log(page.url(), errors, (await page.locator("body").innerText()).slice(0, 2600)); throw error; }
      for (const header of await page.locator(".stp-table th").all()) {
        assert.equal(await header.evaluate((element) => getComputedStyle(element).whiteSpace), "nowrap");
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await assertSingleSelectIndicator(page);
      await page.locator(".stp-table").focus();
      await page.keyboard.press(language === "ar" ? "ArrowLeft" : "ArrowRight");
      await page.screenshot({ path: `test-results/pricing-layout/${language}-${width}.png`, fullPage: true });
      await expect(page.locator('[data-server-priced-model="glm-5.2"] td').nth(5)).toHaveText("224");
      await page.locator('[data-server-priced-model="glm-5.2"] button').click();
      const dialog = page.getByRole("dialog");
      const outputInput = dialog.locator("input").last();
      await expect(outputInput).toHaveValue("224");
      await outputInput.fill("2.");
      await expect(outputInput).toHaveValue("2.");
      await outputInput.fill("28");
      await expect(dialog.locator("input").nth(2)).toHaveValue("3.5");
      await dialog.locator(".task-dialog-footer button").last().click();
      await expect(dialog.locator(".stp-review")).toContainText("224 → 28");
      assert.equal(writes.length, 0);
      await page.screenshot({ path: `test-results/pricing-layout/review-${language}-${width}.png`, fullPage: true });
      await dialog.locator(".task-dialog-footer button").last().click();
      await expect(dialog).toHaveCount(0);
      assert.equal(writes.length, 1);
      assert.deepEqual(errors, []);
      console.log(`PASS pricing headers ${language} ${width}`);
      await context.close();
    }
} finally {
  await browser?.close();
  await server.close();
}

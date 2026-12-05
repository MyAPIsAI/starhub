import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import net from "node:net";
import { createServer } from "vite";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const vite = await createServer({ server: { host: "127.0.0.1", port, strictPort: true }, logLevel: "error" });
await vite.listen();
const browser = await chromium.launch({ channel: "chrome", headless: true });
await mkdir("test-results/concurrency-settings", { recursive: true });
const keys = ["ip_rate_limit", "user_rate_limit", "token_rate_limit", "model_rate_limit", "account_concurrency_limit", "global_concurrency_limit", "routing_hard_failure_threshold", "routing_hard_failure_threshold_window_seconds"];
try {
  for (const [language, width] of [["zh", 1440], ["en", 390], ["ar", 390]]) {
    const context = await browser.newContext({ viewport: { width, height: 1100 } });
    await context.addInitScript((language) => { localStorage.setItem("xy-language", language); localStorage.setItem("xy-theme", language === "ar" ? "dark" : "light"); }, language);
    const page = await context.newPage();
    const errors = [], writes = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let version = 1, conflict = false;
    let values = Object.fromEntries(keys.map((key) => [key, key === "account_concurrency_limit" ? "50" : key === "global_concurrency_limit" ? "0" : key === "routing_hard_failure_threshold" ? "5" : key === "routing_hard_failure_threshold_window_seconds" ? "300" : "100"]));
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!path.startsWith("/api/")) return route.continue();
      let data = {};
      if (path === "/api/user/self") data = { id: 7, role: 100, username: "fixture", group: "default", status: 1, quota: 1000, language };
      else if (path === "/api/public/region") data = { id: "fixture", default_language: language, supported_languages: ["zh", "en", "ar"], feature_flags: {}, timezone: "UTC" };
      else if (path === "/api/status") data = { resource_provider_mode: false };
      else if (path === "/api/option/status") data = { database_version: version, loaded_version: version, in_sync: true, instances: [] };
      else if (path === "/api/option/gateway") {
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          writes.push(body);
          assert.equal(body.expected_version, version);
          assert.deepEqual(body.options.map((option) => option.key), keys);
          if (conflict) return route.fulfill({ status: 409, json: { success: false, message: "configuration changed" } });
          values = Object.fromEntries(body.options.map((option) => [option.key, option.value]));
          data = { version: ++version, applied: true };
        } else data = { version, options: keys.map((key) => ({ key, value: values[key] })), history: [] };
      } else return route.fulfill({ status: 404, json: { success: false, message: "Unused fixture" } });
      return route.fulfill({ json: { success: true, data } });
    });
    await page.goto(`http://127.0.0.1:${port}/console/system/gateway?tab=limits`);
    const account = page.locator("#gateway-account_concurrency_limit");
    const global = page.locator("#gateway-global_concurrency_limit");
    await account.waitFor();
    assert.equal(await account.inputValue(), "50");
    assert.equal(await global.isDisabled(), true);
    const threshold = page.locator("#gateway-routing_hard_failure_threshold");
    const windowSeconds = page.locator("#gateway-routing_hard_failure_threshold_window_seconds");
    assert.equal(await threshold.inputValue(), "5");
    assert.equal(await windowSeconds.inputValue(), "300");
    await threshold.fill("1");
    assert.equal(await page.locator("form .gateway-actions button[type=submit]").isDisabled(), true);
    await threshold.fill("4");
    await windowSeconds.fill("120");
    await account.fill("75");
    const save = page.locator("form .gateway-actions button[type=submit]");
    await Promise.all([page.waitForResponse((response) => response.request().method() === "PUT"), save.click()]);
    await page.waitForFunction(() => document.querySelector("form .gateway-actions button[type=submit]")?.disabled);
    assert.equal(values.account_concurrency_limit, "75");
    assert.equal(values.global_concurrency_limit, "0");
    await page.reload();
    await account.waitFor();
    assert.equal(await account.inputValue(), "75");
    assert.equal(await threshold.inputValue(), "4");
    assert.equal(await windowSeconds.inputValue(), "120");
    await account.fill("1000001");
    assert.equal(await save.isDisabled(), true);
    await account.fill("90");
    conflict = true;
    await Promise.all([page.waitForResponse((response) => response.request().method() === "PUT"), save.click()]);
    await page.locator("form .gateway-error[role=alert]").waitFor();
    assert.equal(await account.inputValue(), "90");
    assert.equal(values.account_concurrency_limit, "75");
    await page.screenshot({ path: `test-results/concurrency-settings/${language}-${width}.png`, fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const accessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    assert.deepEqual(accessibility.violations.filter((violation) => ["serious", "critical"].includes(violation.impact)).map((violation) => violation.id), []);
    assert.deepEqual(errors, []);
    console.log(`PASS concurrency settings ${language} ${width}: save, reload, validation, conflict and accessibility`);
    await context.close();
  }
} finally { await browser.close(); await vite.close(); }

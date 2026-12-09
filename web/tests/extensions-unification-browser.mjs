import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import net from "node:net";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
const out = "test-results/extensions-unification";
const keys = [
  "ip_rate_limit",
  "user_rate_limit",
  "token_rate_limit",
  "model_rate_limit",
  "account_concurrency_limit",
  "global_concurrency_limit",
  "routing_hard_failure_threshold",
  "routing_hard_failure_threshold_window_seconds",
];
const report = { checks: [], screenshots: [], errors: [] };
let browser;
await mkdir(out, { recursive: true });
try {
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const language of ["zh", "en", "ar"]) {
    for (const width of [1920, 390, 320]) {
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
      page.setDefaultTimeout(15000);
      const errors = [],
        writes = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let mode = "normal";
      let codes = Array.from({ length: 23 }, (_, i) => ({
        id: i + 1,
        code: `RD-fixture-${String(i).padStart(3, "0")}`,
        quota: 0,
        quota_nano: i === 0 ? "200000000000" : i === 1 ? "1" : "1234500000",
        status: i === 2 ? 2 : 1,
        used_by: i === 2 ? 8 : 0,
        used_at: i === 2 ? 1795000010 : 0,
        created_at: 1795000000,
        expired_at: i === 3 ? 1795000001 : 0,
      }));
      let plugins = [
        {
          id: 77,
          key: "fixture-video",
          version: "1.0.0",
          enabled: true,
          meta_json: "{}",
        },
      ];
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        let data = [];
        if (req.method() !== "GET")
          writes.push({ method: req.method(), path, body: req.postDataJSON() });
        if (path === "/api/user/self")
          data = {
            id: 7,
            username: "fixture-root",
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
          };
        else if (path === "/api/status")
          data = { resource_provider_mode: false };
        else if (path === "/api/redemption" && req.method() === "POST") {
          if (mode === "create-error")
            return route.fulfill({
              status: 400,
              json: { success: false, message: "Fixture create failure" },
            });
          const input = req.postDataJSON();
          data = {
            count: input.count,
            codes: Array.from(
              { length: input.count },
              (_, i) => `RD-created-${i}`,
            ),
          };
          codes = data.codes
            .map((code, i) => ({
              ...codes[0],
              id: 100 + i,
              code,
              quota_nano: input.quota_nano,
              status: 1,
              expired_at: 0,
            }))
            .concat(codes);
        } else if (path === "/api/redemption") {
          if (mode === "list-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          data = codes;
        } else if (
          path.startsWith("/api/redemption/") &&
          req.method() === "DELETE"
        ) {
          if (mode === "delete-error")
            return route.fulfill({
              status: 409,
              json: { success: false, message: "Fixture deletion failure" },
            });
          codes = codes.filter(
            (code) => code.id !== Number(path.split("/").at(-1)),
          );
          data = null;
        } else if (path === "/api/task-plugin" && req.method() === "POST") {
          if (mode === "plugin-error")
            return route.fulfill({
              status: 400,
              json: {
                success: false,
                message: "Fixture plugin validation failure",
              },
            });
          data = {
            id: 78,
            key: "uploaded-video",
            version: "2.0.0",
            enabled: true,
            meta_json: "{}",
          };
          plugins.push(data);
        } else if (path === "/api/task-plugin") data = plugins;
        else if (path.endsWith("/test") && path.startsWith("/api/task-plugin/"))
          data = { transformed: true };
        else if (
          path.startsWith("/api/task-plugin/") &&
          req.method() === "PUT"
        ) {
          plugins = plugins.map((plugin) =>
            plugin.id === Number(path.split("/").at(-1))
              ? { ...plugin, enabled: req.postDataJSON().enabled }
              : plugin,
          );
          data = null;
        } else if (path === "/api/option/gateway")
          data = {
            version: 1,
            options: keys.map((key) => ({
              key,
              value: key === "global_concurrency_limit" ? "0" : "100",
            })),
            history: [],
          };
        else if (path === "/api/option/status")
          data = {
            database_version: 1,
            loaded_version: 1,
            in_sync: true,
            instances: [],
          };
        await route.fulfill({ json: { success: true, data } });
      });
      const pageWidths = [];
      for (const section of ["gateway", "plugins", "redemption"]) {
        await page.goto(`${base}/console/system/${section}`);
        await page.locator(".extension-heading h1").waitFor();
        if (section === "gateway")
          await page.locator("#gateway-ip_rate_limit").waitFor();
        else if (section === "plugins")
          await page.locator(".task-plugin-list li").waitFor();
        else await page.locator("[data-redemption-id]").first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          `${section} overflow ${language} ${width}`,
        );
        const metrics = await page
          .locator(".extension-page")
          .evaluate((el) => ({
            width: el.getBoundingClientRect().width,
            heading: getComputedStyle(el.querySelector("h1")).fontSize,
          }));
        pageWidths.push(metrics.width);
        assert.equal(metrics.heading, width === 1920 ? "26px" : "24px");
        if (width === 1920) assert.equal(metrics.width, 1440);
        if (language === "ar")
          await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
        const a11y = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa"])
          .analyze();
        assert.deepEqual(
          a11y.violations
            .filter((v) => ["critical", "serious"].includes(v.impact))
            .map((v) => v.id),
          [],
          `${section} accessibility`,
        );
        if (width !== 320) {
          const screenshot = `${out}/${section}-${language}-${width}.png`;
          await page.screenshot({ path: screenshot, fullPage: true });
          report.screenshots.push(screenshot);
        }
        const crumb = await page.locator(".xy-breadcrumb").innerText();
        if (section === "plugins" && language === "zh")
          assert.ok(crumb.includes("任务插件"));
        if (section === "redemption" && language === "zh")
          assert.ok(crumb.includes("兑换码管理"));
      }
      assert.ok(
        Math.max(...pageWidths) - Math.min(...pageWidths) < 1,
        "matching content widths",
      );
      assert.equal(writes.length, 0, "viewing pages must not mutate data");
      report.checks.push(
        `layout, breadcrumb, themes, accessibility and no writes: ${language} ${width}`,
      );
      if (language === "zh" && width === 1920) {
        await expect(page.locator("[data-redemption-id]")).toHaveCount(20);
        await expect(
          page.locator('[data-redemption-id="1"] .redemption-value'),
        ).toHaveText("$200.00");
        await expect(
          page.locator('[data-redemption-id="2"] .redemption-value'),
        ).toHaveText("$0.000000001");
        await expect(
          page.locator('[data-redemption-id="4"] .badge'),
        ).toHaveText("已过期");
        assert.equal(
          await page
            .locator('[data-redemption-id="3"] button.button-danger')
            .count(),
          0,
        );
        await page.getByRole("button", { name: "下一页", exact: true }).click();
        await expect(page.locator("[data-redemption-id]")).toHaveCount(3);
        await page
          .getByRole("textbox", { name: "搜索兑换码", exact: true })
          .fill("RD-fixture-021");
        await expect(page.locator("[data-redemption-id]")).toHaveCount(1);
        await page
          .getByRole("textbox", { name: "搜索兑换码", exact: true })
          .fill("");
        await page.getByRole("combobox").click();
        await page.getByRole("option", { name: "已过期", exact: true }).click();
        await expect(page.locator("[data-redemption-id]")).toHaveCount(1);
        await page.getByRole("combobox").click();
        await page
          .getByRole("option", { name: "全部状态", exact: true })
          .click();
        await page
          .getByRole("button", { name: "创建兑换码", exact: true })
          .click();
        const dialog = page.getByRole("dialog");
        await dialog.locator("#redemption-value").fill("0.000000001");
        await dialog.locator("#redemption-quantity").fill("1.5");
        await expect(
          dialog.getByRole("button", { name: "创建", exact: true }),
        ).toBeDisabled();
        await dialog.locator("#redemption-quantity").fill("3");
        await expect(dialog.locator(".redemption-total strong")).toHaveText(
          "$0.000000003 USD",
        );
        mode = "create-error";
        await dialog.getByRole("button", { name: "创建", exact: true }).click();
        await expect(dialog.getByRole("alert")).toContainText(
          "Fixture create failure",
        );
        assert.equal(
          await page
            .locator('.extension-feedback[data-tone="success"]')
            .count(),
          0,
        );
        mode = "normal";
        await dialog.getByRole("button", { name: "创建", exact: true }).click();
        await expect(
          dialog.getByRole("textbox", { name: "生成的兑换码", exact: true }),
        ).toHaveValue("RD-created-0\nRD-created-1\nRD-created-2");
        const creation = writes
          .filter((w) => w.path === "/api/redemption" && w.method === "POST")
          .at(-1);
        assert.deepEqual(creation.body, { quota_nano: "1", count: 3 });
        await expect(
          dialog.getByRole("textbox", { name: "生成的兑换码", exact: true }),
        ).toBeFocused();
        await page.screenshot({ path: `${out}/redemption-created.png` });
        await dialog.getByRole("button", { name: "关闭", exact: true }).click();
        await expect(
          page.getByRole("button", { name: "创建兑换码", exact: true }),
        ).toBeFocused();
        const target = page.locator('[data-redemption-id="1"]');
        await target.getByRole("button", { name: "删除", exact: true }).click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "取消", exact: true })
          .click();
        assert.equal(writes.filter((w) => w.method === "DELETE").length, 0);
        mode = "delete-error";
        await target.getByRole("button", { name: "删除", exact: true }).click();
        await expect(page.getByRole("alertdialog")).toContainText("$200.00");
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "删除", exact: true })
          .click();
        await expect(
          page.locator('.extension-feedback[data-tone="danger"]'),
        ).toContainText("RD-fixture-000");
        mode = "normal";
        await target.getByRole("button", { name: "删除", exact: true }).click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "删除", exact: true })
          .click();
        await expect(target).toHaveCount(0);
        report.checks.push(
          "redemption exact money, pagination, filters, create errors/results, focus and delete confirmation/errors",
        );
        await page.goto(`${base}/console/system/plugins`);
        await page.locator(".extension-heading button").click();
        const picker = dialog.locator('input[type="file"]');
        await picker.setInputFiles({
          name: "large.js",
          mimeType: "application/javascript",
          buffer: Buffer.alloc(262145),
        });
        await expect(dialog.getByRole("alert")).toContainText("256KB");
        await expect(
          dialog.getByRole("button", { name: "确认上传", exact: true }),
        ).toBeDisabled();
        await picker.setInputFiles({
          name: "sample.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("fixture"),
        });
        await expect(
          dialog.getByRole("button", { name: "确认上传", exact: true }),
        ).toBeDisabled();
        await picker.setInputFiles({
          name: "sample.js",
          mimeType: "application/javascript",
          buffer: Buffer.from("fixture"),
        });
        assert.equal(
          writes.filter(
            (w) => w.path === "/api/task-plugin" && w.method === "POST",
          ).length,
          0,
        );
        mode = "plugin-error";
        await dialog
          .getByRole("button", { name: "确认上传", exact: true })
          .click();
        await expect(dialog.getByRole("alert")).toContainText(
          "Fixture plugin validation failure",
        );
        mode = "normal";
        await dialog
          .getByRole("button", { name: "确认上传", exact: true })
          .click();
        await expect(dialog).toHaveCount(0);
        await expect(page.locator(".task-plugin-list li")).toHaveCount(2);
        const plugin = page.locator('[data-plugin-id="77"]');
        await plugin.getByRole("button", { name: "禁用", exact: true }).click();
        await expect(page.getByRole("alertdialog")).toContainText(
          "已有任务仍会继续查询",
        );
        assert.equal(writes.filter((w) => w.method === "PUT").length, 0);
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "禁用", exact: true })
          .click();
        await expect(
          plugin.getByRole("button", { name: "启用", exact: true }),
        ).toBeVisible();
        await plugin
          .getByRole("button", { name: "解析测试", exact: true })
          .click();
        await dialog.locator("textarea").fill("{}");
        await dialog
          .getByRole("button", { name: "运行测试", exact: true })
          .click();
        await expect(dialog.getByRole("alert")).toContainText("参数必须是数组");
        assert.equal(writes.filter((w) => w.path.endsWith("/test")).length, 0);
        await dialog.locator("textarea").fill("[]");
        await dialog
          .getByRole("button", { name: "运行测试", exact: true })
          .click();
        await expect(dialog.locator("pre")).toContainText(
          '"transformed": true',
        );
        await page.keyboard.press("Escape");
        await expect(
          plugin.getByRole("button", { name: "解析测试", exact: true }),
        ).toBeFocused();
        report.checks.push(
          "plugin explicit upload, size/type/server validation, disable confirmation, transform input and focus",
        );
      }
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS extensions ${language} ${width}`);
    }
  }
} catch (error) {
  report.errors.push(String(error));
  throw error;
} finally {
  await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2));
  await browser?.close();
  await server.close();
}

import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const vite = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser;
const out = "test-results/registration-validation";
try {
  await vite.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir(out, { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1440, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 911 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let attempts = 0;
      let serverError = null;
      let lastBody;
      let regionId = "fixture";
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (path === "/api/user/self")
          return route.fulfill({
            status: 401,
            json: { success: false, message: "not logged in" },
          });
        if (path === "/api/public/region")
          return route.fulfill({
            json: {
              success: true,
              data: {
                id: regionId,
                revision: 1,
                default_language: language,
                supported_languages: ["zh", "en", "ar", "ko"],
                legal_version: "",
                registration_enabled: true,
                phone_login_enabled: false,
                feature_flags: {},
                country_code: "CN",
                timezone: "Asia/Shanghai",
              },
            },
          });
        if (path === "/api/user/register") {
          attempts++;
          lastBody = route.request().postDataJSON();
          return route.fulfill(
            serverError
              ? {
                  status: serverError.status,
                  json: { success: false, message: serverError.message },
                }
              : {
                  json: {
                    success: true,
                    data: {
                      id: 2,
                      username: lastBody.username,
                      role: 1,
                      status: 1,
                    },
                  },
                },
          );
        }
        return route.fulfill({
          status: 503,
          json: { success: false, message: "Fixture unavailable" },
        });
      });
      await page.goto(`http://127.0.0.1:${port}/register`);
      await page
        .locator(".auth-dialog")
        .waitFor({ timeout: 20000 })
        .catch(async (error) => {
          console.error({
            url: page.url(),
            errors,
            body: await page.locator("body").innerText(),
          });
          throw error;
        });
      const username = page.locator("#auth-username");
      const password = page.locator("#auth-new-password");
      const confirm = page.locator("#auth-confirm-password");
      const submit = page.locator('.auth-submit[type="submit"]');
      await expect(submit).toBeEnabled();
      await expect(page.locator("#auth-username-hint")).toContainText("2–24");
      await expect(page.locator("#auth-password-hint")).toContainText("8–64");
      await username.fill("test");
      await password.fill("123456");
      await confirm.fill("123456");
      await page.locator("#auth-consent").check();
      await submit.click();
      await expect(password).toBeFocused();
      await expect(password).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator("#auth-new-password-error")).toContainText(
        "8–64",
      );
      assert.equal(attempts, 0);
      assert.equal(await page.locator(".auth-error").count(), 0);

      await password.fill("Admin123");
      await confirm.fill("Admin123");
      await expect(page.locator("#auth-new-password-error")).toHaveCount(0);
      await submit.click();
      await expect(page.locator("#auth-new-password-error")).toBeVisible();
      assert.equal(attempts, 0);
      await page.screenshot({
        path: `${out}/${language}-${width}.png`,
        mask: [password, confirm],
        maskColor: "#d1d5db",
      });
      const a11y = await new AxeBuilder({ page })
        .include(".auth-dialog")
        .analyze();
      assert.deepEqual(
        a11y.violations.map(({ id }) => id),
        [],
      );

      await password.fill("UniquePass93");
      await confirm.fill("UniquePass94");
      await submit.click();
      await expect(confirm).toBeFocused();
      await expect(confirm).toHaveAttribute("aria-invalid", "true");
      assert.equal(attempts, 0);
      await confirm.fill("UniquePass93");
      await expect(page.locator("#auth-confirm-password-error")).toHaveCount(0);

      await username.fill("a b");
      await submit.click();
      await expect(username).toBeFocused();
      await expect(username).toHaveAttribute("aria-invalid", "true");
      assert.equal(attempts, 0);
      await username.fill("ab");
      assert.equal(
        await username.evaluate((element) => element.validity.patternMismatch),
        false,
      );
      await expect(page.locator("#auth-username-error")).toHaveCount(0);

      serverError = {
        status: 400,
        message:
          "password must be 8-64 characters with at least one letter and one digit",
      };
      await submit.click();
      await expect(password).toBeFocused();
      await expect(page.locator("#auth-new-password-error")).toBeVisible();
      assert.equal(
        await page
          .locator(".auth-form")
          .innerText()
          .then((text) => text.includes(serverError.message)),
        false,
      );
      await password.fill("AnotherPass93");
      await confirm.fill("AnotherPass93");
      serverError = { status: 409, message: "username already exists" };
      await submit.click();
      await expect(username).toBeFocused();
      await expect(page.locator("#auth-username-error")).toBeVisible();
      await username.fill("ac");

      serverError = {
        status: 409,
        message:
          "regional registration policy changed; reload and confirm the current terms",
      };
      await submit.click();
      await expect(page.locator(".auth-error")).toBeVisible();
      await expect(page.locator("#auth-consent")).not.toBeChecked();
      await expect(page.locator("#auth-username-error")).toHaveCount(0);
      await expect(submit).toBeEnabled();
      await page.locator("#auth-consent").check();
      serverError = { status: 500, message: "private internal failure" };
      await submit.click();
      await expect(page.locator(".auth-error")).toBeVisible();
      assert.equal(
        await page
          .locator(".auth-form")
          .innerText()
          .then((text) => text.includes(serverError.message)),
        false,
      );
      await expect(password).toHaveValue("AnotherPass93");

      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      assert.equal(
        await submit.evaluate(
          (element) => element.getBoundingClientRect().width > 0,
        ),
        true,
      );
      serverError = null;
      regionId = "updated";
      const beforePolicyChange = attempts;
      await submit.click();
      await expect(page.locator(".auth-error")).toBeVisible();
      await expect(page.locator("#auth-consent")).not.toBeChecked();
      assert.equal(attempts, beforePolicyChange);
      await page.locator("#auth-consent").check();
      await password.fill("中中A1");
      await confirm.fill("中中A1");
      assert.equal(
        await password.evaluate((element) => element.validity.valid),
        true,
      );
      await submit.click();
      await page.waitForURL("**/login");
      assert.equal(lastBody.username, "ac");
      assert.equal(lastBody.password, "中中A1");
      await expect(page.locator("#auth-account")).toHaveValue("ac");
      assert.deepEqual(errors, []);
      console.log(
        `${language}/${width}: validation, localization, accessibility and successful registration passed`,
      );
      await context.close();
    }
} finally {
  await browser?.close();
  await vite.close();
}

import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = fileURLToPath(
  new URL("../test-results/migration/", import.meta.url),
);
await mkdir(out, { recursive: true });
const server = await createServer({
  root,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;
try {
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const language of ["zh", "en", "ar", "ko"]) {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      const errors = [];
      page.on("pageerror", (error) => {
        errors.push(error.message);
        console.error(error.message);
      });
      page.on("console", (message) => {
        if (message.type() === "error") console.error(message.text());
      });
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 1440 ? "light" : "dark");
        },
        { language, width },
      );
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path === "/api/user/self")
            return route.fulfill({
              status: 401,
              json: { success: false, message: "login required" },
            });
          if (path === "/api/public/region")
            return route.fulfill({
              json: {
                success: true,
                data: {
                  id: "test",
                  revision: 1,
                  default_language: "en",
                  supported_languages: ["zh", "en", "ar", "ko"],
                  legal_version: "1",
                  registration_enabled: true,
                  phone_login_enabled: false,
                  feature_flags: {},
                  country_code: "+1",
                  timezone: "UTC",
                },
              },
            });
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture data unavailable" },
          });
        },
      );
      await page.goto(base + "/");
      await page
        .locator(".veyra-public-header .product-brand-byline")
        .waitFor()
        .catch(async (error) => {
          await page.screenshot({ path: `${out}/failure.png` });
          console.log((await page.locator("body").innerText()).slice(0, 1200));
          throw error;
        });
      assert.equal(
        await page
          .locator(".veyra-public-header .product-brand-byline")
          .innerText(),
        "by Shine AI",
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({ path: `${out}/home-${language}-${width}.png` });
      assert.deepEqual(errors, []);
      await page.locator('.reference-steps button').nth(1).click();
      assert.equal(await page.locator('.reference-steps button').nth(1).getAttribute('aria-pressed'), 'true');
      await page.locator('.reference-preview').screenshot({path: `${out}/workflow-${language}-${width}.png`});
      assert.ok(await page.locator('.reference-code pre').innerText().then(text => text.includes('\\\n')));
      await page.locator('.myapis-footer').screenshot({path: `${out}/footer-${language}-${width}.png`});
      if (language === "en" && width === 1440) {
        await page.goto(base + "/");
        await page.locator(".portal-motion").waitFor();
        await page.emulateMedia({reducedMotion: "no-preference"});
        await page.locator('.portal-motion').scrollIntoViewIfNeeded();
        await page.locator('.portal-motion').click();
        assert.equal(await page.locator('.home-portal').getAttribute('data-motion'), 'paused');
        await page.locator('.portal-model').nth(2).click();
        assert.equal(await page.locator('.portal-model').nth(2).getAttribute('aria-pressed'), 'true');
        await page.screenshot({path: `${out}/motion-paused.png`});
      }
      await page.goto(base + "/design-system");
      await page.locator(".button-primary").first().waitFor();
      await page.screenshot({path: `${out}/controls-${language}-${width}.png`});
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`PASS public layout ${language}/${width}`);
    }
  }
} finally {
  await browser?.close();
  await server.close();
}

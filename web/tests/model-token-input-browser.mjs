import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium, expect as baseExpect } from "playwright/test";

const expect = baseExpect.configure({ timeout: 15000 });
const origin = "http://model-token-input.test";
const root = resolve("dist");
const folder = "test-results/model-token-input";
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const results = [];
try {
  for (const language of ["zh", "en", "ar", "ko"]) {
    for (const width of [1440, 390]) {
      console.log(`Checking token drafts: ${language} ${width}px`);
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.setDefaultNavigationTimeout(15000);
      const errors = [],
        writes = [],
        models = [];
      let revision = 1;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      await page.route("**/*", async (route) => {
        const request = route.request(),
          url = new URL(request.url()),
          path = url.pathname;
        if (url.origin !== origin) return route.abort();
        if (!path.startsWith("/api/")) {
          const file = resolve(
            root,
            path.startsWith("/assets/") ? path.slice(1) : "index.html",
          );
          assert.ok(file.startsWith(root + sep));
          return route.fulfill({
            body: await readFile(file),
            contentType: mime[extname(file)] ?? "application/octet-stream",
          });
        }
        let data;
        if (request.method() !== "GET") {
          assert.equal(path, "/api/plaza/meta");
          assert.equal(request.method(), "PUT");
          const body = request.postDataJSON();
          assert.equal(body.expected_catalog_revision, revision);
          assert.equal(body.context_length, 1279263);
          assert.equal(body.max_input, 1229);
          assert.equal(body.max_output, 1024);
          assert.equal(Object.hasOwn(body, "tokenInputs"), false);
          writes.push(body);
          const { expected_catalog_revision, ...saved } = body;
          models.push(saved);
          data = { meta: saved, revision: ++revision };
        } else if (path === "/api/user/self") {
          data = {
            id: 7,
            username: "token-draft-fixture",
            role: 100,
            status: 1,
            group: "default",
            language,
          };
        } else if (path === "/api/public/region") {
          data = {
            id: "fixture",
            revision: 1,
            default_language: language,
            supported_languages: ["zh", "en", "ar", "ko"],
            timezone: "UTC",
            feature_flags: {},
            phone_login_enabled: false,
            registration_enabled: false,
            legal_version: "fixture",
            country_code: "+86",
          };
        } else if (path === "/api/plaza/meta/configuration") {
          data = { revision, revision_guards: true, models };
        } else if (path === "/api/plaza/models") {
          data = { page: 1, page_size: 100, total: 0, items: [] };
        } else if (path === "/api/plaza/listings") {
          data = { schema: "model_listings_v1", items: [] };
        } else if (path === "/api/option/pricing") {
          data = {
            version: 1,
            loaded_version: 1,
            atomic_batch: true,
            options: [
              "model_ratio",
              "completion_ratio",
              "model_price",
              "model_price_expr",
            ].map((key) => ({ key, value: "{}" })),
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
        } else {
          data = [];
        }
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(origin + "/console/system/models", {
        waitUntil: "domcontentloaded",
      });
      const create = page.locator(".cm-heading .cm-actions button");
      await expect(create).toBeEnabled();
      await create.click();
      const dialog = page.locator(".sm-model-inspector");
      const fields = () => dialog.locator("input[aria-invalid]");
      const action = dialog.locator(".task-dialog-footer button").last();
      await dialog
        .locator(".sm-basic-fields .cm-form > label")
        .nth(1)
        .locator("input")
        .fill(`token-draft-${language}-${width}`);
      await dialog.locator(".sm-advanced-fields summary").click();
      for (const [index, text] of ["1Kx", "", "-3"].entries())
        await fields().nth(index).fill(text);
      await expect(action).toBeDisabled();
      await dialog.getByRole("tab").nth(2).click();
      await expect(action).toBeDisabled();
      await dialog.getByRole("tab").nth(0).click();
      await dialog.locator(".sm-advanced-fields summary").click();
      for (const [index, text] of ["1Kx", "", "-3"].entries()) {
        await expect(fields().nth(index)).toHaveValue(text);
        await expect(fields().nth(index)).toHaveAttribute(
          "aria-invalid",
          "true",
        );
      }
      await expect(dialog.getByRole("alert")).toHaveCount(3);
      await page.screenshot({
        path: `${folder}/invalid-${language}-${width}.png`,
      });
      await page.keyboard.press("Escape");
      const discard = page.getByRole("alertdialog");
      await expect(discard).toBeVisible();
      const keep =
        language === "zh"
          ? "继续编辑"
          : language === "ar"
            ? "متابعة التحرير"
            : "Keep editing";
      await discard.getByRole("button", { name: keep, exact: true }).click();
      for (const [index, text] of [
        "1.2200007438659667M",
        "1.2K",
        "1.0004882812499999K",
      ].entries())
        await fields().nth(index).fill(text);
      await page.keyboard.press("Tab");
      await expect(action).toBeEnabled();
      await dialog.getByRole("tab").nth(2).click();
      await dialog.getByRole("tab").nth(0).click();
      await dialog.locator(".sm-advanced-fields summary").click();
      for (const [index, text] of ["1279263", "1229", "1024"].entries())
        await expect(fields().nth(index)).toHaveValue(text);
      for (const index of [0, 1, 2]) await fields().nth(index).fill("0.0001K");
      await expect(action).toBeDisabled();
      await expect(dialog.getByRole("alert")).toHaveCount(3);
      const zeroInstruction = {
        zh: "未知请输入 0",
        en: "enter 0 for unknown",
        ar: "أدخل 0 للقيمة غير المعروفة",
        ko: "알 수 없으면 0을 입력하세요",
      }[language];
      await expect(dialog.getByRole("alert").first()).toContainText(
        zeroInstruction,
      );
      await page.screenshot({
        path: `${folder}/underflow-${language}-${width}.png`,
      });
      for (const index of [0, 1, 2]) await fields().nth(index).fill("0");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await expect(action).toBeEnabled();
      for (const [index, text] of ["1279263", "1229", "1024"].entries())
        await fields().nth(index).fill(text);
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      assert.ok(
        await dialog
          .locator("[data-overlay-body]")
          .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      );
      const button = await action.boundingBox();
      assert.ok(button && button.y >= 0 && button.y + button.height <= 1000);
      if (language === "ar")
        assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
      await page.screenshot({
        path: `${folder}/valid-${language}-${width}.png`,
      });
      await action.click();
      assert.equal(writes.length, 0);
      await expect(dialog.locator(".sm-review")).toContainText(
        "1279263 / 1024",
      );
      await action.click();
      await expect(dialog).toHaveCount(0);
      assert.equal(writes.length, 1);
      await page.goto(origin + "/console/system/models", {
        waitUntil: "domcontentloaded",
      });
      await expect(create).toBeEnabled();
      await create.click();
      await expect(fields().nth(0)).toHaveValue("0");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      assert.deepEqual(errors, []);
      results.push({
        language,
        width,
        rawDrafts: true,
        discardGuard: true,
        exactValues: true,
        singleSave: true,
        freshDraft: true,
        positiveUnderflowRejected: true,
        explicitZeroAllowed: true,
      });
      await context.close();
    }
  }
  await writeFile(`${folder}/results.json`, JSON.stringify(results, null, 2));
  console.log(
    `Token draft browser: ${results.length} language/viewport cases passed`,
  );
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await browser.close();
}

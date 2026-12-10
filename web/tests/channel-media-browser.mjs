// Verify the real channel page with API fixtures; no paid upstream is contacted.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "test-results", "channel-media");
await mkdir(output, { recursive: true });
let browser;
const report = { checks: [], errors: [], screenshots: [] };
try {
  const base = "https://channel-ui.invalid";
  browser = await chromium.launch({
    headless: true,
    ...(process.platform === "win32" ? { channel: "chrome" } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  await context.addInitScript(() => {
    if (!localStorage.getItem("xy-language"))
      localStorage.setItem("xy-language", "en");
  });
  // Fulfill the production bundle directly so no local or external socket is needed.
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    const relative = url.pathname.startsWith("/assets/")
      ? url.pathname.slice(1)
      : "index.html";
    const file = path.resolve(root, "dist", relative);
    if (!file.startsWith(path.resolve(root, "dist") + path.sep))
      return route.abort();
    const types = {
      ".html": "text/html",
      ".js": "application/javascript",
      ".css": "text/css",
      ".woff": "font/woff",
      ".woff2": "font/woff2",
    };
    try {
      await route.fulfill({
        contentType: types[path.extname(file)] || "application/octet-stream",
        body: await readFile(file),
      });
    } catch {
      await route.fulfill({ status: 404, body: "Fixture asset not found" });
    }
  });
  const channels = [
    {
      id: 101,
      name: "Compatible media fixture",
      type: 1,
      models: "doubao-seedance-2.0,doubao-seedream-4-0,chat-model",
      model_capabilities: { "chat-model": "LLM" },
      base_url: "https://fixture.invalid",
      group: "default",
      status: 1,
      key_count: 1,
      protocol_probes: {},
    },
    {
      id: 102,
      name: "Chat only fixture",
      type: 1,
      models: "chat-model",
      model_capabilities: { "chat-model": "LLM" },
      base_url: "https://fixture.invalid",
      group: "default",
      status: 1,
      key_count: 1,
      protocol_probes: {},
    },
  ];
  let task = null,
    videoSubmits = 0,
    imageSubmits = 0,
    catalogChecks = 0;
  let image = null;
  let imageMode = "url",
    previewLoads = 0,
    imageCatalogChecks = 0;
  const inlineData =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  let currentLanguage = "en";
  await context.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname;
    let data = [];
    if (endpoint === "/api/user/self")
      data = {
        id: 1,
        username: "root",
        role: 100,
        status: 1,
        group: "default",
        quota: 1000000,
        used_quota: 0,
        language: currentLanguage,
      };
    else if (endpoint === "/api/status")
      data = { system_name: "MyAPIs", setup: true, currency: "USD" };
    else if (endpoint === "/api/channel") data = channels;
    else if (/\/api\/channel\/video-test\//.test(endpoint)) {
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        assert.equal(body.model, "doubao-seedance-2.0");
        assert.equal(body.protocol, "VideoTasks");
        assert.equal(body.confirm_upstream_charge, true);
        videoSubmits++;
        task = { id: 1, model: body.model, status: "submitted" };
      } else if (task)
        task = {
          ...task,
          status: "succeeded",
          video_url: "https://fixture.invalid/probe.webm",
        };
      data = task;
    } else if (/\/api\/channel\/image-test\//.test(endpoint))
      data = image
        ? {
            ...image,
            image_data: undefined,
            preview_status: image.image_data
              ? "not_saved"
              : image.preview_status,
          }
        : null;
    else if (/\/api\/channel\/test\//.test(endpoint)) {
      const name = url.searchParams.get("model");
      if (url.searchParams.get("mode") === "image") {
        assert.equal(name, "doubao-seedream-4-0");
        imageSubmits++;
        data = image = {
          ok: true,
          scope: "image",
          protocol: "Images",
          model: name,
          elapsed_ms: 2,
          status: 1,
          message: "Image generated",
          image_url:
            imageMode === "url"
              ? "https://fixture.invalid/image.svg"
              : undefined,
          image_data: imageMode === "inline" ? inlineData : undefined,
          preview_status:
            imageMode === "inline"
              ? "inline"
              : imageMode === "url"
                ? "url"
                : imageMode,
        };
        if (imageMode === "response_limit")
          Object.assign(data, {
            ok: false,
            code: "image_probe_result_uncertain",
            message: "Upstream may have charged",
          });
      } else {
        const video = name === "doubao-seedance-2.0";
        assert.equal(
          url.searchParams.get("protocol"),
          video ? "VideoTasks" : "ImageModels",
        );
        if (video) catalogChecks++;
        else imageCatalogChecks++;
        data = {
          ok: true,
          scope: "catalog",
          protocol: "OpenAIModels",
          model: name,
          elapsed_ms: 2,
          status: 1,
          code: "video_model_catalog_only",
          message: "Video catalog accessible; generation was not tested",
        };
        channels[0].protocol_probes[`OpenAIModels|${name}`] = {
          ...data,
          checked_at: 1796820000,
        };
      }
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, data }),
    });
  });
  await context.route("https://fixture.invalid/image.svg", (route) => {
    previewLoads++;
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="80" fill="blue"/></svg>',
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => report.errors.push(String(error)));
  await page.goto(base + "/console/system/platform-channels", {
    waitUntil: "domcontentloaded",
  });
  const media = page
    .getByRole("row")
    .filter({ hasText: "Compatible media fixture" });
  const chat = page.getByRole("row").filter({ hasText: "Chat only fixture" });
  const dialog = page.getByRole("dialog");
  await media.getByRole("button", { name: "Test", exact: true }).waitFor();
  assert.equal(
    await media
      .getByRole("button", {
        name: "Test image generation (upstream charges)",
        exact: true,
      })
      .count(),
    1,
  );
  assert.equal(
    await media
      .getByRole("button", {
        name: "Test video generation (upstream charges)",
        exact: true,
      })
      .count(),
    1,
  );
  assert.equal(await chat.locator(".channel-probe-generate").count(), 0);
  report.checks.push(
    "Compatible media channel shows both generation actions; chat-only channel offers no paid media action",
  );
  await media.getByRole("button", { name: "Test", exact: true }).click();
  assert.equal(
    await dialog.getByLabel("Test protocol", { exact: true }).inputValue(),
    "VideoTasks",
  );
  assert.equal(
    await dialog
      .getByLabel("Test protocol", { exact: true })
      .locator("option")
      .count(),
    1,
  );
  await dialog
    .getByLabel("Test model", { exact: true })
    .selectOption("chat-model");
  assert.equal(
    await dialog.getByLabel("Test protocol", { exact: true }).inputValue(),
    "OpenAI",
  );
  await dialog
    .getByLabel("Test model", { exact: true })
    .selectOption("doubao-seedance-2.0");
  await dialog
    .getByRole("button", { name: "Run connection test", exact: true })
    .click();
  await dialog
    .getByText("Catalog accessible (generation not tested)", { exact: true })
    .waitFor();
  assert.equal(catalogChecks, 1);
  assert.equal(videoSubmits, 0);
  await dialog
    .getByLabel("Test model", { exact: true })
    .selectOption("doubao-seedream-4-0");
  assert.equal(
    await dialog.getByLabel("Test protocol", { exact: true }).inputValue(),
    "ImageModels",
  );
  await dialog
    .getByRole("button", { name: "Run connection test", exact: true })
    .click();
  await dialog
    .getByText("Catalog accessible (generation not tested)", { exact: true })
    .waitFor();
  assert.equal(imageCatalogChecks, 1);
  assert.equal(imageSubmits, 0);
  await dialog
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  report.checks.push(
    "Seedance connection test uses a read-only video check; switching back to chat restores chat protocols",
  );
  await media
    .getByRole("button", {
      name: "Test image generation (upstream charges)",
      exact: true,
    })
    .click();
  await dialog
    .getByRole("button", {
      name: "Generate test image (upstream charges)",
      exact: true,
    })
    .click();
  await dialog.getByText("Image generated", { exact: true }).waitFor();
  assert.equal(imageSubmits, 1);
  assert.equal(await dialog.locator("img").count(), 0);
  assert.equal(previewLoads, 0);
  await dialog
    .getByRole("button", {
      name: "Load preview (may download a large image)",
      exact: true,
    })
    .click();
  await dialog.locator("img").waitFor();
  await dialog
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  await media
    .getByRole("button", {
      name: "Test video generation (upstream charges)",
      exact: true,
    })
    .click();
  assert.equal(
    await dialog.getByLabel("Video protocol", { exact: true }).inputValue(),
    "VideoTasks",
  );
  assert.equal(videoSubmits, 0);
  await dialog
    .getByRole("button", {
      name: "Generate test video (upstream charges)",
      exact: true,
    })
    .click();
  await dialog
    .getByRole("button", { name: "Refresh result", exact: true })
    .click();
  await dialog
    .getByRole("status")
    .filter({ hasText: "Video generated" })
    .waitFor();
  assert.equal(videoSubmits, 1);
  await dialog
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await media
    .getByRole("button", { name: "View video result", exact: true })
    .click();
  await dialog
    .getByRole("status")
    .filter({ hasText: "Video generated" })
    .waitFor();
  assert.equal(videoSubmits, 1);
  await dialog
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  report.checks.push(
    "Image and video require explicit paid actions; video results reload without submitting another task",
  );
  for (const mode of ["inline", "too_large", "response_limit"]) {
    imageMode = mode;
    await media
      .getByRole("button", {
        name: "Test image generation (upstream charges)",
        exact: true,
      })
      .click();
    await dialog
      .getByRole("button", {
        name: "Generate test image (upstream charges)",
        exact: true,
      })
      .click();
    if (mode === "inline") {
      await dialog.locator('img[src^="blob:"]').waitFor();
    } else if (mode === "too_large") {
      await dialog
        .getByText(/The image was generated but exceeds the preview/)
        .waitFor();
      assert.equal(await dialog.locator("img").count(), 0);
      await page.screenshot({
        path: path.join(output, "image-too-large-en.png"),
      });
    } else {
      await dialog
        .getByText("Image outcome unconfirmed (upstream may have charged)", {
          exact: true,
        })
        .waitFor();
    }
    const before = imageSubmits;
    await dialog
      .getByRole("button", { name: "Close", exact: true })
      .last()
      .click();
    if (mode === "inline") {
      await media
        .getByRole("button", { name: "View image result", exact: true })
        .click();
      await dialog.getByText(/Image data was not saved/).waitFor();
      assert.equal(await dialog.locator("img").count(), 0);
      await dialog
        .getByRole("button", { name: "Close", exact: true })
        .last()
        .click();
    }
    assert.equal(imageSubmits, before);
  }
  report.checks.push(
    "Image checks stay read-only; URL previews are opt-in; inline previews are released; large images and uncertain responses remain distinct without automatic generation",
  );
  for (const language of ["zh", "en", "ar"]) {
    for (const width of [1440, 390]) {
      currentLanguage = language;
      await page.evaluate((language) => {
        localStorage.setItem("xy-language", language);
        localStorage.setItem("xy-theme", language === "ar" ? "dark" : "light");
      }, language);
      await page.setViewportSize({ width, height: 1000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await media.locator(".channel-probe-generate").last().click();
      await dialog.locator('select[id^="video-protocol-"]').waitFor();
      assert.ok(
        await dialog.evaluate(
          (node) => node.scrollWidth <= node.clientWidth + 1,
        ),
      );
      await dialog.locator('select[id^="video-protocol-"]').focus();
      await page.keyboard.press("Tab");
      assert.ok(
        await dialog.evaluate((node) => node.contains(document.activeElement)),
      );
      const filename = `video-${language}-${width}.png`;
      await page.screenshot({ path: path.join(output, filename) });
      report.screenshots.push(filename);
      if (width === 390) {
        const accessibility = await new AxeBuilder({ page })
          .include('[role="dialog"]')
          .withTags(["wcag2a", "wcag2aa"])
          .analyze();
        assert.deepEqual(accessibility.violations, []);
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    }
  }
  report.checks.push(
    "Three languages, desktop/mobile, dark mode, keyboard focus, modal width and accessibility passed",
  );
  assert.deepEqual(report.errors, []);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.failure = String(error.stack || error);
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) await page.screenshot({ path: path.join(output, "failure.png") });
  throw error;
} finally {
  await writeFile(
    path.join(output, "report.json"),
    JSON.stringify(report, null, 2),
  );
  await browser?.close();
}

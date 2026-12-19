import assert from "node:assert/strict";
import net from "node:net";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const fromBuild = process.env.PLAYGROUND_BUILD === "1";
const output =
  process.env.PLAYGROUND_OUTPUT ?? "test-results/playground-layout";
let server;
let origin = "https://playground.test";
if (!fromBuild) {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  server = await createServer({
    server: { host: "127.0.0.1", port, strictPort: true },
    logLevel: "error",
  });
  origin = `http://127.0.0.1:${port}`;
}
let browser;
const report = [];
try {
  await server?.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir(output, { recursive: true });
  for (const language of (
    process.env.PLAYGROUND_LANGUAGES ?? "zh,en,ar,ko"
  ).split(","))
    for (const width of (process.env.PLAYGROUND_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      console.log(`CHECK playground ${language} ${width}`);
      const context = await browser.newContext({
        viewport: { width, height: 911 },
        reducedMotion: "reduce",
        permissions: fromBuild ? [] : ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      if (fromBuild)
        await page.addInitScript(() => {
          let copied = "";
          Object.defineProperty(navigator, "clipboard", {
            value: {
              writeText: async (value) => {
                copied = value;
              },
              readText: async () => copied,
            },
          });
        });
      if (fromBuild) {
        const root = resolve("dist");
        const mime = {
          ".html": "text/html",
          ".js": "text/javascript",
          ".css": "text/css",
          ".woff2": "font/woff2",
          ".svg": "image/svg+xml",
          ".png": "image/png",
          ".webp": "image/webp",
        };
        await page.route("**/*", async (route) => {
          const request = route.request(),
            url = new URL(request.url());
          if (url.origin !== origin || request.method() !== "GET")
            return route.abort();
          if (url.pathname.startsWith("/api/")) return route.fallback();
          const file = resolve(
            root,
            url.pathname.startsWith("/assets/")
              ? url.pathname.slice(1)
              : "index.html",
          );
          assert.ok(file.startsWith(root + sep));
          return route.fulfill({
            body: await readFile(file),
            contentType: mime[extname(file)],
          });
        });
      }
      page.setDefaultTimeout(12000);
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      let unlocked = false,
        failKeys = false,
        foreignKeys = false,
        empty = false,
        failRequest = false;
      const calls = [];
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const path = new URL(route.request().url()).pathname;
          let data;
          if (path === "/api/user/self")
            data = {
              id: 1,
              username: "fixture",
              role: 1,
              group: "default",
              status: 1,
              language,
            };
          else if (path === "/api/public/region")
            data = {
              id: "default",
              revision: 0,
              default_language: language,
              supported_languages: ["zh", "en", "ar", "ko"],
              feature_flags: {},
              timezone: "UTC",
              country_code: "",
              legal_version: "",
              registration_enabled: true,
              phone_login_enabled: false,
              runtime_policy: {
                profile_id: "default",
                revision: 0,
                brand_name: "MyAPIs",
                brand_byline: "",
                canonical_origin: "",
                session_ttl_seconds: 604800,
                cookie_same_site: "lax",
                cookie_secure_only: false,
                browser_content_allowed: true,
                browser_retention_seconds: 86400,
                responses_storage_allowed: true,
                async_content_allowed: true,
              },
            };
          else if (path === "/api/wallet/v2")
            data = {
              schema: "wallet_v2",
              user_id: 1,
              amount_unit: "usd_nano",
              balance_nano: "128400000000",
              reserved_nano: "0",
              total_nano: "128400000000",
              spent_nano: "0",
              revision: 1,
              api_quota_linked: true,
              simulation_conversion_available: false,
            };
          else if (path === "/api/token/owned-choices")
            data = {
              schema: "owned_token_choices_v1",
              guarded_actions: true,
              user_id: 1,
              revision: "b".repeat(64),
              choices: [
                {
                  group: "default",
                  model: "doubao-seed-2.0-pro",
                  protocols: ["OpenAI"],
                },
                {
                  group: "default",
                  model: "doubao-seedance-2.0",
                  protocols: ["OpenAI"],
                  video_task: true,
                },
                {
                  group: "default",
                  model: "gpt-4.1",
                  protocols: ["OpenAI", "Anthropic", "Responses", "Gemini"],
                },
              ],
              groups: [{ group: "default", ratio: 1, state: "available" }],
            };
          else if (path === "/api/token/owned") {
            if (failKeys)
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture failure" },
              });
            data = empty
              ? []
              : [1, 2].map((id) => ({
                  id,
                  user_id: foreignKeys ? 2 : 1,
                  name: `Fixture ${id}`,
                  key: "sk-fixture****mask",
                  status: 1,
                  group: "default",
                  expired_time: -1,
                  remain_quota: 4500000,
                  used_quota: 500000,
                  remain_quota_nano: "9000000000",
                  used_quota_nano: "1000000000",
                  pending_quota_nano: "200000000",
                  unlimited_quota: false,
                  model_limits: "gpt-4.1,doubao-seedance-2.0",
                  created_at: 1,
                  management_schema: "owned_token_v1",
                  management_revision: "a".repeat(64),
                }));
          } else if (/^\/api\/playground\/\d+\/status$/.test(path))
            data = {
              user_id: 1,
              token_id: Number(path.split("/")[3]),
              unlocked,
            };
          else if (path === "/api/playground/1/unlock") {
            const body = route.request().postDataJSON();
            assert.equal(body.expected_user_id, 1);
            if (body.password !== "FixturePassword94725")
              return route.fulfill({
                status: 403,
                json: { success: false, message: "Invalid password" },
              });
            unlocked = true;
            data = { verified: true, user_id: 1, token_id: 1 };
          } else if (
            path.startsWith("/api/playground/") &&
            route.request().method() === "POST"
          ) {
            assert.equal(
              route.request().headers()["x-starhub-expected-user-id"],
              "1",
            );
            const input = route.request().postDataJSON();
            calls.push({ path, input });
            if (failRequest)
              return route.fulfill({
                status: 502,
                json: {
                  error: {
                    code: "fixture_failure",
                    message: "Fixture request failed",
                  },
                },
              });
            const text = "Fixture reply " + calls.length;
            if (input.stream)
              return route.fulfill({
                contentType: "text/event-stream",
                body: `data: ${JSON.stringify({ model: "gpt-4.1", choices: [{ index: 0, delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`,
              });
            if (path.endsWith("/messages"))
              return route.fulfill({
                json: {
                  model: "gpt-4.1",
                  content: [{ type: "text", text }],
                  stop_reason: "end_turn",
                  usage: { input_tokens: 3, output_tokens: 2 },
                },
              });
            if (path.endsWith("/responses"))
              return route.fulfill({
                json: {
                  model: "gpt-4.1",
                  status: "completed",
                  output: [
                    {
                      type: "message",
                      status: "completed",
                      content: [{ type: "output_text", text }],
                    },
                  ],
                  usage: { input_tokens: 3, output_tokens: 2 },
                },
              });
            if (path.includes(":generateContent"))
              return route.fulfill({
                json: {
                  modelVersion: "gpt-4.1",
                  candidates: [
                    { content: { parts: [{ text }] }, finishReason: "STOP" },
                  ],
                  usageMetadata: {
                    promptTokenCount: 3,
                    candidatesTokenCount: 2,
                  },
                },
              });
            return route.fulfill({
              json: {
                model: "gpt-4.1",
                choices: [
                  { message: { content: text }, finish_reason: "stop" },
                ],
                usage: { prompt_tokens: 3, completion_tokens: 2 },
              },
            });
          } else
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          return route.fulfill({ json: { success: true, data } });
        },
      );
      const settings = page.locator(".playground-settings-toggle");
      const openSettings = async () => {
        await page.locator(".playground-studio").waitFor();
        if (
          (await settings.isVisible()) &&
          (await settings.getAttribute("aria-expanded")) === "false"
        )
          await settings.click();
      };
      const openAdvanced = async () => {
        await openSettings();
        if (
          (await page.locator(".verify-advanced").getAttribute("open")) === null
        )
          await page.locator(".verify-advanced > summary").click();
      };
      const sendButton = page.locator(".verify-send button").first();
      const send = async (text) => {
        const before = calls.length;
        await page.locator("#verify-prompt").fill(text);
        await page.locator("#verify-prompt").press("Enter");
        await expect.poll(() => calls.length).toBe(before + 1);
        await expect(sendButton).toBeEnabled();
      };
      await page.goto(`${origin}/console/playground`);
      await page.locator("#verify-prompt").waitFor();
      await expect(page.locator(".playground-chat")).toContainText("gpt-4.1");
      await expect(page.locator(".playground-chat")).toContainText("$128.40");
      assert.equal(await settings.getAttribute("aria-expanded"), "false");
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        width === 390 ? "dark" : "light",
      );
      await expect(page.locator("#verify-password")).toHaveCount(0);
      await expect(page.locator("#verify-capability")).toBeHidden();
      await page.waitForFunction(() => document.fonts.status === "loaded");
      const geometry = await page
        .locator(".playground-studio")
        .evaluate((element) => {
          const rect = (selector) => {
            const el = element.querySelector(selector),
              r = el.getBoundingClientRect();
            return {
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              font: getComputedStyle(el).fontSize,
            };
          };
          return {
            title: rect("h1"),
            settings: rect(".playground-settings"),
            chat: rect(".playground-chat"),
            inspector: rect(".playground-inspector"),
            composer: rect(".playground-composer"),
          };
        });
      assert.equal(geometry.title.font, "28px");
      if (width === 1920) {
        assert.equal(Math.round(geometry.settings.width), 272);
        assert.equal(Math.round(geometry.chat.width), 888);
        assert.equal(Math.round(geometry.inspector.width), 300);
        assert.equal(Math.round(geometry.settings.y), 64);
        assert.ok(
          Math.abs(geometry.composer.y + geometry.composer.height - 911) < 2,
        );
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `${output}/initial-${language}-${width}.png`,
        fullPage: true,
      });
      const initialA11y = await new AxeBuilder({ page })
        .include(".playground-studio")
        .analyze();
      assert.deepEqual(
        initialA11y.violations
          .filter((v) => ["serious", "critical"].includes(v.impact))
          .map((v) => ({
            id: v.id,
            nodes: v.nodes.map((n) => ({
              target: n.target,
              summary: n.failureSummary,
            })),
          })),
        [],
      );
      await page.screenshot({
        path: `${output}/initial-${language}-${width}.png`,
        fullPage: true,
      });
      report.push({ language, width, geometry, a11y: "passed" });
      await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
      if (process.env.PLAYGROUND_INITIALIZATION_ONLY === "1") {
        await page.screenshot({
          path: `${output}/initial-${language}-${width}.png`,
          fullPage: true,
        });
        assert.deepEqual(errors, []);
        console.log(
          `PASS collapsed playground initialization ${language} ${width}`,
        );
        await context.close();
        continue;
      }
      await openSettings();
      await page.locator(".playground-key-unlock").click();
      await expect(page.locator("#verify-password")).toBeFocused();
      await page.locator("#verify-password").fill("wrong-fixture-password");
      await page.locator(".verify-unlock button").click();
      await page.locator("#verify-unlock-error").waitFor();
      assert.ok(await sendButton.isDisabled());
      await page.locator("#verify-password").fill("FixturePassword94725");
      await page.locator(".verify-unlock button").click();
      await page.locator(".verify-unlock").waitFor({ state: "hidden" });
      await expect(page.locator("#verify-model")).toHaveValue("gpt-4.1");
      await expect(
        page.locator('#verify-model option[value="doubao-seedance-2.0"]'),
      ).toHaveCount(0);
      await openAdvanced();
      await expect(
        page.locator('#verify-model option[value="doubao-seed-2.0-pro"]'),
      ).toHaveCount(0);
      await page.locator("#verify-custom-model").fill("doubao-seed-2.0-pro");
      if (width === 390) await settings.click();
      await page.locator("#verify-prompt").fill("Grant test");
      await expect(sendButton).toBeDisabled();
      await page.locator("#verify-prompt").press("Enter");
      await expect(page.locator(".playground-welcome")).toContainText(
        "doubao-seed-2.0-pro",
      );
      await expect(
        page.locator('.playground-welcome a[href="/console/keys"]'),
      ).toBeVisible();
      await expect(page.locator(".verify-code pre")).toHaveCount(0);
      assert.equal(calls.length, 0);
      await page.screenshot({
        path: `${output}/grants-${language}-${width}.png`,
      });
      await openSettings();
      await page.locator("#verify-custom-model").fill("doubao-seedance-2.0");
      if (width === 390) await settings.click();
      await page.locator("#verify-prompt").fill("Video test");
      await expect(sendButton).toBeDisabled();
      await page.locator("#verify-prompt").press("Enter");
      await expect(page.locator(".playground-welcome")).toContainText(
        "/v1/video/generations",
      );
      await expect(page.locator(".verify-code pre")).toHaveCount(0);
      await page.reload();
      await expect(page.locator(".playground-welcome")).toContainText(
        "/v1/video/generations",
      );
      await expect(sendButton).toBeDisabled();
      assert.equal(calls.length, 0);
      await page.screenshot({
        path: `${output}/video-${language}-${width}.png`,
      });
      await openSettings();
      await page.locator("#verify-model").selectOption("gpt-4.1");
      await expect(sendButton).toBeEnabled();
      await page.locator("#verify-prompt").fill("");
      if (width === 390) await settings.click();
      await page.evaluate(() => {
        document.querySelector(".playground-settings").scrollTop = 0;
        window.scrollTo(0, 0);
      });
      if (width === 1920) {
        const studio = await page.locator(".playground-studio").boundingBox(),
          left = await page.locator(".playground-settings").boundingBox(),
          chat = await page.locator(".playground-chat").boundingBox(),
          right = await page.locator(".playground-inspector").boundingBox();
        const topbar = await page.locator(".xy-topbar").boundingBox();
        assert.equal(
          Math.round(studio.y),
          Math.round(topbar.y + topbar.height),
        );
        assert.equal(Math.round(studio.height), 911 - Math.round(studio.y));
        assert.equal(Math.round(left.width), 272);
        assert.equal(Math.round(right.width), 300);
        assert.ok(
          language === "ar"
            ? left.x > chat.x && chat.x > right.x
            : left.x < chat.x && chat.x < right.x,
        );
        const composer = await page
          .locator(".playground-composer")
          .boundingBox();
        assert.ok(Math.abs(composer.y + composer.height - 911) < 2);
        assert.ok(
          await page
            .locator(".playground-settings")
            .evaluate((el) => el.scrollHeight > el.clientHeight),
        );
      }
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `${output}/${language}-${width}.png`,
      });
      const a11y = await new AxeBuilder({ page })
        .include(".playground-studio")
        .analyze();
      assert.deepEqual(
        a11y.violations
          .filter((v) => ["serious", "critical"].includes(v.impact))
          .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
        [],
      );
      await page.locator(".verify-presets button").first().click();
      await expect(page.locator("#verify-prompt")).toBeFocused();
      assert.ok((await page.locator("#verify-prompt").inputValue()).length > 0);
      await page.locator("#verify-prompt").fill("Two lines");
      await page.locator("#verify-prompt").press("Shift+Enter");
      assert.equal(calls.length, 0);
      assert.match(await page.locator("#verify-prompt").inputValue(), /\n/);
      await page.locator("#playground-result-tab").focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.locator("#playground-code-tab")).toBeFocused();
      await expect(page.locator("#playground-code-panel")).toBeVisible();
      assert.match(
        await page.locator(".verify-code pre").innerText(),
        /MYAPIS_API_KEY/,
      );
      assert.ok(
        !(await page.locator(".verify-code pre").innerText()).includes(
          "FixturePassword",
        ),
      );
      await page.locator(".verify-code button").click();
      assert.match(
        await page.evaluate(() => navigator.clipboard.readText()),
        /MYAPIS_API_KEY/,
      );
      await page.locator("#playground-result-tab").click();
      await send("First turn");
      assert.equal(calls[0].input.messages.length, 1);
      await expect(page.locator(".verify-output")).toContainText(
        "Fixture reply 1",
      );
      await openSettings();
      await openAdvanced();
      await page.locator("#verify-include-history").check();
      await send("Second turn");
      assert.deepEqual(
        calls[1].input.messages.map((m) => m.content),
        ["First turn", "Fixture reply 1", "Second turn"],
      );
      for (const protocol of ["Anthropic", "Responses", "Gemini"]) {
        await openSettings();
        await page.locator("#verify-protocol").selectOption(protocol);
        await send(protocol + " turn");
        await expect(
          page.locator(".verify-outcome:not(.is-error)"),
        ).toBeVisible();
        assert.equal(
          calls.at(-1).input.messages?.at(-1).content ??
            calls.at(-1).input.input?.at(-1).content ??
            calls.at(-1).input.contents?.at(-1).parts[0].text,
          protocol + " turn",
        );
      }
      await page.reload();
      await openSettings();
      await openAdvanced();
      await expect(page.locator("#verify-include-history")).not.toBeChecked();
      await expect(page.locator("#verify-protocol")).toHaveValue("Gemini");
      await expect(page.locator(".verify-conversation summary")).toContainText(
        "1",
      );
      await page.locator("#verify-protocol").selectOption("OpenAI");
      assert.match(
        await page.locator(".verify-conversation summary").innerText(),
        /2/,
      );
      await page.locator("#verify-key").selectOption("2");
      await expect(page.locator(".verify-conversation summary")).toContainText(
        "0",
      );
      await page.locator("#verify-key").selectOption("1");
      await expect(page.locator(".verify-conversation summary")).toContainText(
        "2",
      );
      failRequest = true;
      await send("Failure turn");
      await page.locator(".verify-outcome.is-error").waitFor();
      assert.match(
        await page.locator(".verify-conversation summary").innerText(),
        /2/,
      );
      assert.equal(calls.length, 6);
      await page.locator(".playground-clear").click();
      await page.locator(".playground-welcome").waitFor();
      assert.match(
        await page.locator(".verify-conversation summary").innerText(),
        /0/,
      );
      await openSettings();
      await page.locator("#verify-stream").check();
      failRequest = false;
      await send("Streaming turn");
      await expect(page.locator(".verify-output")).toContainText(
        "Fixture reply 7",
      );
      await page.locator(".playground-clear").click();
      failKeys = true;
      await page.reload();
      await openSettings();
      await expect(page.locator(".playground-fields")).toContainText(
        language === "zh"
          ? "无法读取密钥"
          : language === "ar"
            ? "تعذر تحميل المفاتيح"
            : "Keys could not be loaded",
      );
      assert.ok(await sendButton.isDisabled());
      failKeys = false;
      foreignKeys = true;
      await page.reload();
      await openSettings();
      assert.equal(await page.locator("#verify-key").count(), 0);
      foreignKeys = false;
      empty = true;
      await page.reload();
      await openSettings();
      await expect(page.locator(".playground-fields button")).toBeVisible();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      assert.deepEqual(errors, []);
      console.log(
        `PASS playground layout ${language} ${width}: panes, keyboard, unlock, protocols, history, tabs, failures and ownership`,
      );
      await context.close();
    }
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await browser?.close();
  await server?.close();
}

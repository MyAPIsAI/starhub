import assert from "node:assert/strict";
import net from "node:net";
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
import { createServer } from "vite";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
const server = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  await mkdir("test-results/playground-conversation", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"]) {
    const width = language === "zh" ? 1440 : 390;
    const page = await browser.newPage({
      viewport: { width, height: 1000 },
      reducedMotion: "reduce",
    });
    let owner = 1;
    const calls = [];
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(
      ({ language }) => {
        localStorage.setItem("xy-language", language);
        localStorage.setItem("xy-theme", language === "ar" ? "dark" : "light");
      },
      { language },
    );
    await page.route(
      (url) => url.pathname.startsWith("/api/"),
      (route) => {
        const path = new URL(route.request().url()).pathname;
        let data;
        if(path==="/api/public/region")data={id:"default",revision:0,default_language:language,supported_languages:["zh","en","ar","ko"],feature_flags:{},timezone:"UTC",country_code:"",legal_version:"",registration_enabled:true,phone_login_enabled:false,runtime_policy:{profile_id:"default",revision:0,brand_name:"MyAPIs",brand_byline:"by Shine AI",canonical_origin:"",session_ttl_seconds:604800,cookie_same_site:"lax",cookie_secure_only:false,browser_content_allowed:true,browser_retention_seconds:86400,responses_storage_allowed:true,async_content_allowed:true}};
        else if (path === "/api/user/self")
          data = {
            id: owner,
            username: "fixture",
            role: 1,
            group: "default",
            status: 1,
          };
        else if (path === "/api/token/owned-choices")
          data = {
            schema: "owned_token_choices_v1",
            guarded_actions: true,
            user_id: owner,
            revision: "b".repeat(64),
            choices: [
              {
                group: "default",
                model: "fixture",
                protocols: ["OpenAI", "Anthropic", "Responses", "Gemini"],
              },
            ],
            groups: [{ group: "default", ratio: 1, state: "available" }],
          };
        else if (path === "/api/token/owned")
          data = [1, 2].map((id) => ({
            id,
            user_id: owner,
            name: `Key ${id}`,
            key: "sk-fixture****mask",
            status: 1,
            group: "default",
            expired_time: 0,
            remain_quota: 1000,
            used_quota: 0,
            unlimited_quota: true,
            model_limits: "fixture",
            allow_ips: "",
            auto_groups: "",
            created_at: 1,
            management_revision: "a".repeat(64),
          }));
        else if (/^\/api\/playground\/\d+\/status$/.test(path))
          data = {
            user_id: owner,
            token_id: Number(path.split("/")[3]),
            unlocked: true,
          };
        else if (path.endsWith("/chat/completions")) {
          const input = route.request().postDataJSON();
          calls.push(input);
          return route.fulfill({
            json: {
              model: "fixture",
              choices: [
                {
                  message: { content: "Answer " + calls.length },
                  finish_reason: "stop",
                },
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
    const send = async (prompt) => {
      await page.locator("#verify-prompt").fill(prompt);
      await page.locator(".verify-send button").click();
      await page.waitForFunction(
        () => !document.querySelector(".verify-send button")?.disabled,
      );
    };
    await page.goto(
      base + "/console/playground?key=1&model=fixture&protocol=OpenAI",
    );
    await page.locator(".playground-studio").waitFor();
    if (await page.locator(".playground-settings-toggle").isVisible())
      await page.locator(".playground-settings-toggle").click();
    await send("First");
    assert.equal(calls[0].messages.length, 1);
    await page.locator(".verify-advanced > summary").click();
    await page.locator("#verify-include-history").check();
    await send("Second");
    assert.deepEqual(
      calls[1].messages.map((m) => m.content),
      ["First", "Answer 1", "Second"],
    );
    await page.reload();
    await page.locator("#verify-prompt").waitFor();
    await page.locator(".playground-studio").waitFor();
    if (await page.locator(".playground-settings-toggle").isVisible())
      await page.locator(".playground-settings-toggle").click();
    assert.equal(
      await page.locator("#verify-include-history").isChecked(),
      false,
    );
    assert.match(
      await page.locator(".verify-conversation summary").innerText(),
      /2/,
    );
    await page.goto(
      base + "/console/playground?key=2&model=fixture&protocol=OpenAI",
    );
    await page.waitForFunction(() =>
      document
        .querySelector(".verify-conversation summary")
        ?.textContent.includes("0"),
    );
    await page.goto(
      base + "/console/playground?key=1&model=fixture&protocol=OpenAI",
    );
    await page.waitForFunction(() =>
      document
        .querySelector(".verify-conversation summary")
        ?.textContent.includes("2"),
    );
    if (
      (await page.locator(".playground-settings-toggle").isVisible()) &&
      (await page
        .locator(".playground-settings-toggle")
        .getAttribute("aria-expanded")) === "false"
    )
      await page.locator(".playground-settings-toggle").click();
    await page
      .locator(".verify-conversation details")
      .evaluate((el) => (el.open = true));
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.screenshot({
      path: `test-results/playground-conversation/${language}.png`,
    });
    await page.locator(".verify-conversation button").click();
    await page.waitForFunction(() =>
      document
        .querySelector(".verify-conversation summary")
        ?.textContent.includes("0"),
    );
    await send("After clear");
    assert.equal(calls.at(-1).messages.length, 1);
    owner = 2;
    await page.reload();
    await page.waitForFunction(() =>
      document
        .querySelector(".verify-conversation summary")
        ?.textContent.includes("0"),
    );
    assert.deepEqual(errors, []);
    console.log(`PASS conversation ${language}`);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}

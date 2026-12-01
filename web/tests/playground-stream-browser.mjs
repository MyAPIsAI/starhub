import assert from "node:assert/strict";
import net from "node:net";
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
import { createServer } from "vite";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
const protocol = process.env.STREAM_PROTOCOL || "OpenAI";
const server = await createServer({
  plugins: [
    {
      name: "stream-fixture",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (
            ![
              "/chat/completions",
              "/messages",
              "/responses",
              ":streamGenerateContent",
            ].some((path) => req.url?.includes(path)) ||
            req.method !== "POST"
          )
            return next();
          let raw = "";
          for await (const chunk of req) raw += chunk;
          const input = JSON.parse(raw);
          if (protocol !== "Gemini") assert.equal(input.stream, true);
          const prompt =
            protocol === "Gemini"
              ? input.contents.at(-1).parts[0].text
              : (input.messages ?? input.input).at(-1).content;
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
          });
          if (protocol === "Anthropic")
            res.write(
              "data: " +
                JSON.stringify({
                  type: "message_start",
                  message: { model: "fixture", usage: { input_tokens: 7 } },
                }) +
                "\n\n",
            );
          res.write(
            "data: " +
              JSON.stringify(
                protocol === "Gemini"
                  ? {
                      candidates: [
                        { content: { parts: [{ text: "Partial 世界" }] } },
                      ],
                    }
                  : protocol === "Responses"
                    ? {
                        type: "response.output_text.delta",
                        delta: "Partial 世界",
                      }
                    : protocol === "Anthropic"
                      ? {
                          type: "content_block_delta",
                          delta: { type: "text_delta", text: "Partial 世界" },
                        }
                      : {
                          model: "fixture",
                          choices: [
                            { index: 0, delta: { content: "Partial 世界" } },
                          ],
                        },
              ) +
              "\n\n",
          );
          if (prompt === "hold") {
            req.on("close", () => res.end());
            return;
          }
          setTimeout(() => {
            if (prompt === "error") {
              res.end(
                'data: {"error":{"message":"fixture stream failure"}}\n\n',
              );
              return;
            }
            if (prompt === "early") {
              res.end();
              return;
            }
            if (protocol === "Gemini") {
              res.end(
                "data: " +
                  JSON.stringify({
                    modelVersion: "fixture",
                    candidates: [{ finishReason: "STOP" }],
                    usageMetadata: {
                      promptTokenCount: 7,
                      candidatesTokenCount: 2,
                    },
                  }) +
                  "\n\n",
              );
              return;
            }
            if (protocol === "Responses") {
              res.end(
                "data: " +
                  JSON.stringify({
                    type: "response.completed",
                    response: {
                      status: "completed",
                      model: "fixture",
                      usage: { input_tokens: 7, output_tokens: 2 },
                    },
                  }) +
                  "\n\n",
              );
              return;
            }
            if (protocol === "Anthropic") {
              res.end(
                "data: " +
                  JSON.stringify({
                    type: "message_delta",
                    delta: { stop_reason: "end_turn" },
                    usage: { output_tokens: 2 },
                  }) +
                  '\n\ndata: {"type":"message_stop"}\n\n',
              );
              return;
            }
            res.end(
              "data: " +
                JSON.stringify({
                  choices: [{ index: 0, finish_reason: "stop" }],
                  usage: { prompt_tokens: 7, completion_tokens: 2 },
                }) +
                "\n\ndata: [DONE]\n\n",
            );
          }, 150);
        });
      },
    },
  ],
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  await mkdir("test-results/playground-stream", { recursive: true });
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
        if (path === "/api/user/self")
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
        else if (
          [
            "/chat/completions",
            "/messages",
            "/responses",
            ":streamGenerateContent",
          ].some((suffix) => path.endsWith(suffix))
        )
          return route.continue();
        else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        return route.fulfill({ json: { success: true, data } });
      },
    );
    const send = async (prompt) => {
      await page.locator("#verify-prompt").fill(prompt);
      await page.locator(".verify-send button").first().click();
    };
    await page.goto(
      base + "/console/playground?key=1&model=fixture&protocol=" + protocol,
    );
    await page.locator(".playground-studio").waitFor();
    if (await page.locator(".playground-settings-toggle").isVisible())
      await page.locator(".playground-settings-toggle").click();
    await page.locator("#verify-stream").check();
    await send("success");
    await page.waitForFunction(() =>
      document
        .querySelector(".verify-conversation summary")
        ?.textContent.includes("1"),
    );
    assert.match(
      await page.locator(".verify-output").innerText(),
      /Partial 世界/,
    );
    assert.match(await page.locator(".verify-metrics").innerText(), /7 \/ 2/);
    for (const scenario of ["early", "error", "hold"]) {
      await send(scenario);
      await page.locator(".verify-output").waitFor();
      if (scenario === "hold") {
        assert.equal(await page.locator("#verify-key").isDisabled(), true);
        assert.equal(await page.locator("#verify-protocol").isDisabled(), true);
        assert.equal(await page.locator("#verify-prompt").isDisabled(), true);
        await page.locator("[data-stop-stream]").click();
      }
      await page.locator(".verify-outcome.is-error").waitFor();
      assert.match(
        await page.locator(".verify-output").innerText(),
        /Partial 世界/,
      );
      assert.match(
        await page.locator(".verify-conversation summary").innerText(),
        /1/,
      );
    }
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.locator(".verify-result").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `test-results/playground-stream/${protocol}-${language}.png`,
    });
    assert.deepEqual(errors, []);
    console.log(`PASS ${protocol} stream ${language}`);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}

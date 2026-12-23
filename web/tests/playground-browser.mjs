// Uses an isolated database and a local upstream; no real credentials are used.
import { createServer as createViteServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import assert from "node:assert/strict";

const web = fileURLToPath(new URL("../", import.meta.url));
const repo = path.resolve(web, "..");
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-playground-"));
const out = path.join(web, "playwright-report", "playground");
await mkdir(out, { recursive: true });
const report = { checks: [], screenshots: [], pageErrors: [] };
let backend, vite, browser, upstream;
let backendLogs = "";
const upstreamCalls = [];
let upstreamFailure = false;
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
try {
  upstream = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    upstreamCalls.push({ input, authorization: req.headers.authorization });
    res.setHeader("Content-Type", "application/json");
    if (upstreamFailure) {
      res.writeHead(401);
      res.end(
        JSON.stringify({
          error: {
            message: "fixture upstream rejected the credential",
            type: "authentication_error",
            code: "invalid_api_key",
          },
        }),
      );
      return;
    }
    if (input.stream || req.url.includes(":streamGenerateContent")) {
      res.setHeader("Content-Type", "text/event-stream");
      // Ensure the measured first-content latency exceeds the timer resolution on loopback.
      await new Promise((resolve) => setTimeout(resolve, 25));
      const event = data => res.write("data: " + JSON.stringify(data) + "\n\n");
      if (req.url.includes(":streamGenerateContent")) {
        event({candidates:[{content:{parts:[{text:"Playground stream OK"}]}}]});
        event({candidates:[{finishReason:"STOP"}],usageMetadata:{promptTokenCount:7,candidatesTokenCount:3}});
      } else if (req.url.endsWith("/responses")) {
        event({type:"response.output_text.delta",delta:"Playground stream OK"});
        event({type:"response.completed",response:{id:"resp_stream_fixture",status:"completed",model:input.model,usage:{input_tokens:7,output_tokens:3}}});
      } else {
        event({model:input.model,choices:[{index:0,delta:{content:"Playground stream OK"}}]});
        event({model:input.model,choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:7,completion_tokens:3}});
        res.write("data: [DONE]\n\n");
      }
      res.end();return;
    }
    if (req.url.endsWith("/v1/responses")) {
      res.end(JSON.stringify({ id: "resp_probe_fixture", object: "response", status: "completed", model: input.model, output: [{ type: "message", content: [{ type: "output_text", text: "OK" }] }], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }));
      return;
    }
    res.end(
      JSON.stringify({
        id: "chatcmpl-playground-fixture",
        object: "chat.completion",
        model: `${input.model}-provider-version`,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "Playground upstream OK" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
      }),
    );
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamBase = `http://127.0.0.1:${upstream.address().port}`;
  const binary = path.join(
    temp,
    process.platform === "win32" ? "starhub.exe" : "starhub",
  );
  execFileSync("go", ["build", "-o", binary, "."], {
    cwd: repo,
    stdio: "pipe",
  });
  const backendPort = await freePort();
  backend = spawn(binary, [], {
    cwd: temp,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      STARHUB_CONFIG: "",
      STARHUB_PORT: String(backendPort),
      STARHUB_BIND_ADDRESS: "127.0.0.1",
      STARHUB_DB: path.join(temp, "starhub.db"),
      STARHUB_COOKIE_SECURE: "false",
      STARHUB_ROOT_PASSWORD: "PlaygroundInitial92",
      STARHUB_ENV: "development",
      STARHUB_CRYPTO_SECRET: "playground-fixture-secret",
      STARHUB_CREDENTIAL_KEYS: JSON.stringify({ fixture: "11".repeat(32) }),
      STARHUB_CREDENTIAL_ACTIVE_KEY: "fixture",
      RESOURCE_CATALOG_NOTIFY_URL: "",
      STARHUB_REGION_PROFILE: "",
    },
  });
  for (const stream of [backend.stdout, backend.stderr])
    stream.on("data", (chunk) => {
      backendLogs = (backendLogs + chunk).slice(-16000);
    });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try {
      ready = (await fetch(`http://127.0.0.1:${backendPort}/api/health`)).ok;
    } catch {}
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, "isolated backend failed to start: " + backendLogs);
  vite = await createViteServer({
    root: web,
    cacheDir: path.join(temp, "vite-cache"),
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: await freePort(),
      proxy: {
        "/api": `http://127.0.0.1:${backendPort}`,
        "/v1": `http://127.0.0.1:${backendPort}`,
      },
    },
  });
  await vite.listen();
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.platform === "win32" ? { channel: "msedge" } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  await context.addInitScript(() => localStorage.setItem("xy-language", "en"));
  const api = async (method, route, data) => {
    const response = await context.request.fetch(base + route, {
      method,
      data,
    });
    const body = await response.json();
    assert.equal(response.status(), 200, JSON.stringify(body));
    assert.equal(body.success, true, JSON.stringify(body));
    return body.data;
  };
  await api("POST", "/api/user/login", {
    username: "root",
    password: "PlaygroundInitial92",
  });
  await api("PUT", "/api/user/self", {
    current_password: "PlaygroundInitial92",
    new_password: "PlaygroundChanged93",
  });
  await api("POST", "/api/user/2fa/skip");
  // Repeated page loads test draft recovery, not management request throttling.
  for (const key of ["ip_rate_limit", "user_rate_limit"])
    await api("PUT", "/api/option", { key, value: "10000" });
  await api("POST", "/api/channel", {
    name: "Playground fixture",
    type: 1,
    key: "fixture-upstream-key",
    base_url: upstreamBase,
    models: "glm-5.2",
    group: "default",
    status: 1,
  });
  const token = await api("POST", "/api/token", {
    name: "Persisted playground key",
    group: "default",
    model_limits: "glm-5.2",
    remain_quota: 1000000,
  });
  const page = await context.newPage();
  let unlockCalls = 0;
  let secretReads = 0;
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/api\/playground\/\d+\/unlock$/.test(path)) unlockCalls++;
    if (/^\/api\/token\/\d+\/reveal$/.test(path)) secretReads++;
    if (/^\/api\/playground\//.test(path)) {
      assert.ok(!request.headers().authorization);
      assert.ok(!request.headers()["x-api-key"]);
      assert.ok(!request.headers()["x-goog-api-key"]);
    }
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => report.pageErrors.push(String(error)));
  const send = () =>
    page.getByRole("button", { name: "Send request", exact: true });
  const usage = async () =>
    (await api("GET", "/api/token/owned")).find((row) => row.id === token.id)
      .used_quota_nano;
  const before = await usage();
  await page.goto(base + "/console/playground?protocol=OpenAI&entry=home");
  await expect(page.locator("#verify-key")).toHaveValue(String(token.id), { timeout: 15000 });
  await expect(page.locator("#verify-model")).toHaveValue("glm-5.2");
  await page.locator("#verify-prompt").fill("Reply with the fixture response.");
  await expect(send()).toBeDisabled();
  assert.equal(upstreamCalls.length, 0);
  if (await page.locator('.playground-key-unlock[aria-expanded="false"]').isVisible()) await page.locator(".playground-key-unlock").click();
  await page.locator("#verify-password").fill("WrongPassword93");
  await page.locator("#verify-password").press("Enter");
  await expect(page.locator("#verify-unlock-error")).toBeVisible();
  await expect(send()).toBeDisabled();
  assert.equal(upstreamCalls.length, 0);
  assert.equal(await usage(), before);
  report.checks.push(
    "persisted masked keys and backend-only models load; locked keys and wrong passwords cannot send or charge",
  );
  if (await page.locator('.playground-key-unlock[aria-expanded="false"]').isVisible()) await page.locator(".playground-key-unlock").click();
  await page.locator("#verify-password").fill("PlaygroundChanged93");
  await page.locator("#verify-password").press("Enter");
  await expect(send()).toBeEnabled();
  await expect(page.locator("#verify-password")).toHaveCount(0);
  assert.equal(upstreamCalls.length, 0);
  await send().click();
  await expect(page.locator(".verify-output")).toHaveText(
    "Playground upstream OK",
  );
  assert.equal(upstreamCalls.length, 1);
  assert.equal(upstreamCalls[0].authorization, "Bearer fixture-upstream-key");
  assert.equal(upstreamCalls[0].input.model, "glm-5.2");
  assert.equal(
    upstreamCalls[0].input.messages[0].content,
    "Reply with the fixture response.",
  );
  assert.ok(BigInt(await usage()) > BigInt(before));
  // Rejected unlock attempts may also appear in the audit/usage log listing.
  const calls = (await api("GET", "/api/log")).items.filter(
    (row) => row.token_id === token.id && BigInt(row.quota_nano ?? "0") > 0n,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "glm-5.2");
  assert.equal(calls[0].prompt_tokens, 7);
  assert.equal(calls[0].completion_tokens, 3);
  await expect(send()).toBeEnabled();
  await expect(page.getByText("Actual model", { exact: true }).locator("..").locator("dd")).toHaveText("glm-5.2");
  await expect(page.getByText("Response model version", { exact: true }).locator("..").locator("dd")).toHaveText("glm-5.2-provider-version");
  await expect(page.locator(".verify-trace")).toHaveText(calls[0].request_id);
  const settledKey = (await api("GET", "/api/token/owned")).find((row) => row.id === token.id);
  const settledQuota = Number(settledKey.remain_quota_nano) / 1e9;
  await expect(page.getByText("Key remaining", { exact: false }).locator("bdi")).toHaveText(`$${settledQuota.toFixed(6)}`);
  report.checks.push("Home protocol selects a current model; gateway identity, request ID and settled key quota match the authoritative log and key API");
  const storage = await page.evaluate(() =>
    JSON.stringify({
      local: { ...localStorage },
      session: { ...sessionStorage },
    }),
  );
  assert.ok(!storage.includes(token.key));
  assert.ok(!storage.includes("PlaygroundChanged93"));
  report.checks.push(
    "session unlock sends one real gateway request without exposing the API key; the backend records usage and charges",
  );
  const successQuota = await usage();
  const relayPath = `**/api/playground/${token.id}/chat/completions`;
  await page.route(relayPath, (route) => route.abort("failed"));
  await send().click();
  await expect(page.locator(".verify-outcome")).toContainText(
    "Request outcome unknown",
  );
  await expect(send()).toBeEnabled();
  assert.equal(upstreamCalls.length, 1);
  assert.equal(await usage(), successQuota);
  assert.ok(
    !(await page.locator(".verify-result").innerText()).includes("SIMULATION"),
  );
  await page.unroute(relayPath);
  report.checks.push(
    "transport failures show an unknown outcome without simulation, automatic retries or local charges",
  );
  await page.reload();
  await expect(send()).toBeEnabled();
  await expect(page.locator("#verify-password")).toHaveCount(0);
  await expect(page.locator("#verify-prompt")).toHaveValue(
    "Reply with the fixture response.",
  );
  report.checks.push(
    "refresh restores both the request draft and the server's session unlock without a password or credential read",
  );
  const confirmSession = () =>
    page.evaluate(async () => {
      const { getSelf } = await import("/src/lib/api/auth.ts");
      const { useSystemAccess } = await import("/src/lib/system-access.ts");
      useSystemAccess.getState().setSession(await getSelf());
    });
  await confirmSession();
  await expect(page.locator("#verify-prompt")).toHaveValue(
    "Reply with the fixture response.",
  );
  const latestDraft = "Latest draft after reconfirming the same account.";
  await page.locator("#verify-prompt").fill(latestDraft);
  await page.reload();
  await expect(page.locator("#verify-prompt")).toHaveValue(latestDraft);
  await expect(send()).toBeEnabled();
  assert.equal(unlockCalls, 2);
  assert.equal(secretReads, 0);
  await page.goto(base + "/console/keys");
  await page.goto(base + "/console/playground");
  await expect(send()).toBeEnabled();
  assert.equal(unlockCalls, 2);
  report.checks.push(
    "the latest account draft survives session epoch changes and refresh without restoring credential plaintext",
  );

  const region = await api("GET", "/api/public/region");
  const otherOwner = await api("POST", "/api/user/register", {
    username: "playground-other",
    password: "PlaygroundOther94",
    agreement_version: region.legal_version,
  });
  await api("POST", "/api/user/login", {
    username: "playground-other",
    password: "PlaygroundOther94",
  });
  const otherToken = await api("POST", "/api/token", {
    name: "Other account key",
    group: "default",
    model_limits: "glm-5.2",
    remain_quota: 1000000,
  });
  await confirmSession();
  await expect(page.locator("#verify-key")).toHaveValue(String(otherToken.id));
  await expect(page.locator("#verify-prompt")).not.toHaveValue(latestDraft);
  await page.locator("#verify-prompt").fill("Other account private draft.");
  await api("POST", "/api/user/login", {
    username: "root",
    password: "PlaygroundChanged93",
  });
  await api("POST", "/api/user/2fa/skip");
  await confirmSession();
  await expect(page.locator("#verify-key")).toHaveValue(String(token.id), { timeout: 15000 });
  await expect(page.locator("#verify-prompt")).toHaveValue(latestDraft);
  const drafts = await page.evaluate(
    ({ owner, other }) => ({
      owner: JSON.parse(
        sessionStorage.getItem("veyra-request-draft-v5:" + owner),
      ),
      other: JSON.parse(
        sessionStorage.getItem("veyra-request-draft-v5:" + other),
      ),
    }),
    { owner: token.user_id, other: otherOwner.id },
  );
  assert.equal(drafts.owner.value.prompt, latestDraft);
  assert.equal(drafts.other.value.prompt, "Other account private draft.");
  report.checks.push(
    "switching accounts in the same tab isolates drafts and restores the correct owner's key and latest input",
  );

  await expect(send()).toBeDisabled();
  if (await page.locator('.playground-key-unlock[aria-expanded="false"]').isVisible()) await page.locator(".playground-key-unlock").click();
  await expect(page.locator("#verify-password")).toBeVisible();
  if (await page.locator('.playground-key-unlock[aria-expanded="false"]').isVisible()) await page.locator(".playground-key-unlock").click();
  await page.locator("#verify-password").fill("PlaygroundChanged93");
  await page.locator("#verify-password").press("Enter");
  await expect(send()).toBeEnabled();
  let releaseResponse;
  const responseGate = new Promise((resolve) => {
    releaseResponse = resolve;
  });
  await page.route(relayPath, async (route) => {
    await responseGate;
    await route
      .fulfill({
        json: {
          choices: [{ message: { content: "Stale session output" } }],
          model: "glm-5.2",
        },
      })
      .catch(() => {});
  });
  const pendingRequest = page.waitForRequest(relayPath);
  await send().click();
  await pendingRequest;
  await confirmSession();
  releaseResponse();
  await expect(send()).toBeEnabled();
  await expect(page.locator("#verify-prompt")).toHaveValue(latestDraft);
  await page.unroute(relayPath);
  // The last completed turn survives session refresh, the delayed response must not replace it.
  await expect(page.locator(".verify-output")).toHaveText("Playground upstream OK");
  await expect(page.locator(".verify-workspace")).not.toContainText("Stale session output");
  assert.equal(upstreamCalls.length, 1);
  assert.equal(await usage(), successQuota);
  report.checks.push(
    "a superseded session cannot publish a late relay result even though its account draft remains available",
  );
  const lockedKey = await api("POST", "/api/token", {
    name: "Separately locked key",
    group: "default",
    model_limits: "glm-5.2",
    remain_quota: 1000000,
  });
  await page.reload();
  await page.locator("#verify-key").selectOption(String(lockedKey.id));
  for (const language of ["en", "zh", "ar"]) {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width: 320, height: 900 });
      await page.reload();
      const settings = page.locator(".playground-settings-toggle");
      await expect(settings).toBeVisible();
      if ((await settings.getAttribute("aria-expanded")) !== "true")
        await settings.click();
      if (await page.locator('.playground-key-unlock[aria-expanded="false"]').isVisible()) await page.locator(".playground-key-unlock").click();
      await expect(page.locator("#verify-password")).toBeVisible();
      await page.evaluate(
        async ({ language, theme }) => {
          const { usePreferences } = await import("/src/lib/preferences.ts");
          usePreferences.getState().setLanguage(language);
          usePreferences.getState().setTheme(theme);
        },
        { language, theme },
      );
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "horizontal overflow",
      );
      const name = `locked-${language}-${theme}-320.png`;
      await page.screenshot({ path: path.join(out, name), fullPage: true });
      report.screenshots.push(name);
      const accessibility = await new AxeBuilder({ page })
        .include(".verify-workspace")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        accessibility.violations.map((v) => ({
          id: v.id,
          targets: v.nodes.map((n) => n.target),
        })),
        [],
      );
    }
  }
  report.checks.push(
    "locked-key flow passes three languages, both themes, 320px layout, keyboard unlock and accessibility checks",
  );
  await page.evaluate(() => {
    localStorage.setItem("xy-language", "en");
    localStorage.setItem("xy-theme", "light");
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await page.locator("#verify-key").selectOption(String(token.id));
  await expect(send()).toBeEnabled();
  upstreamFailure = true;
  await send().click();
  await expect(page.locator(".verify-outcome.is-error")).toBeVisible();
  assert.equal(upstreamCalls.length, 2);
  assert.equal(await usage(), successQuota);
  assert.ok(
    !(await page.locator(".verify-result").innerText()).includes("Not charged"),
  );
  report.checks.push(
    "upstream credential failures remain real API errors and do not fall back to simulated results",
  );
  upstreamFailure = false;
  const responsesChannel = await api("POST", "/api/channel", {name:"Responses stream fixture",type:1,key:"responses-fixture-key",base_url:upstreamBase,models:"gpt-4o",group:"default",status:1});
  const probe = await api("POST", `/api/channel/test/${responsesChannel.id}?model=gpt-4o&protocol=Responses`);
  assert.equal(probe.ok, true, JSON.stringify(probe));
  await api("POST", "/api/channel", {name:"Gemini stream fixture",type:25,key:"gemini-fixture",base_url:upstreamBase,models:"gemini-2.5-flash",group:"default",status:1});
  const streamToken = await api("POST", "/api/token", {name:"Streaming protocols",group:"default",model_limits:"glm-5.2,gpt-4o,gemini-2.5-flash",remain_quota:1000000});
  for (const protocol of ["OpenAI","Anthropic","Responses","Gemini"]) {
    const model = protocol === "Gemini" ? "gemini-2.5-flash" : protocol === "Responses" ? "gpt-4o" : "glm-5.2";
    await page.goto(base+`/console/playground?key=${streamToken.id}&model=${model}&protocol=${protocol}`);
    await expect(page.locator("#verify-key")).toHaveValue(String(streamToken.id));
    await expect(page.locator("#verify-model")).toHaveValue(model);
    if (protocol === "OpenAI") {
      await page.locator(".playground-key-unlock").waitFor();
      if (await page.locator('.playground-key-unlock[aria-expanded="false"]').isVisible()) await page.locator(".playground-key-unlock").click();
      await page.locator("#verify-password").fill("PlaygroundChanged93");
      await page.locator("#verify-password").press("Enter");
    }
    await page.locator("#verify-prompt").fill("Stream a real fixture response.");
    await expect(send()).toBeEnabled();
    await page.locator("#verify-stream").check();
    await send().click();
    await expect(page.locator(".verify-output")).toHaveText("Playground stream OK");
    await expect(page.locator(".verify-outcome")).not.toHaveClass(/is-error/);
    await expect(page.locator(".verify-conversation summary")).toContainText("1");
    await expect.poll(async () => {
      const logs = (await api("GET", "/api/log")).items.filter(row=>row.token_id===streamToken.id && (protocol === "Responses" ? row.request_path?.endsWith("/responses") : row.protocol===protocol && !row.request_path?.endsWith("/responses")));
      return logs.some(row=>BigInt(row.quota_nano ?? "0")>0n && row.first_content_ms>0 && row.request_group==="default" && row.request_mode==="stream");
    }, {timeout:15000,message:`Missing charged ${protocol} log`}).toBe(true);
    report.checks.push(`${protocol} stream passes the real session-owned relay and authoritative usage ledger`);
  }
  assert.equal(secretReads, 0);
  assert.deepEqual(report.pageErrors, []);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.failure = String(error);
  console.error(error);
  process.exitCode = 1;
} finally {
  await writeFile(
    path.join(out, "report.json"),
    JSON.stringify(report, null, 2),
  );
  await browser?.close();
  await vite?.close();
  backend?.kill();
  await new Promise((resolve) =>
    upstream ? upstream.close(resolve) : resolve(),
  );
}

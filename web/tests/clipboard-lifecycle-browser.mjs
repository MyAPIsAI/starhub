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
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-clipboard-"));
const out = path.join(web, "playwright-report", "clipboard-lifecycle");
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
    res.end(
      JSON.stringify({
        id: "chatcmpl-playground-fixture",
        object: "chat.completion",
        model: input.model,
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
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    document.execCommand = () => false;
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => report.pageErrors.push(String(error)));
  const field = () => page.getByLabel("Text to copy", { exact: true });
  const copy = () =>
    page.getByRole("button", {
      name: "Copy key for Persisted playground key",
      exact: true,
    });
  const confirmSession = () =>
    page.evaluate(async () => {
      const { getSelf } = await import("/src/lib/api/auth.ts");
      const { useSystemAccess } = await import("/src/lib/system-access.ts");
      useSystemAccess.getState().setSession(await getSelf());
    });
  await page.goto(base + "/console/keys");
  await expect(copy()).toBeVisible();
  await copy().click();
  await page.locator("#key-auth-password").fill("PlaygroundChanged93");
  await page.locator("#key-auth-password").press("Enter");
  await expect(field()).toHaveValue(token.key);
  await expect(page.locator("#key-auth-password")).toHaveCount(0);
  await expect(field()).toBeFocused();
  await field().press("Escape");
  await expect(copy()).toBeFocused();
  report.checks.push(
    "first password unlock hands manual copying to a stable dialog and restores the original copy button focus",
  );
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("fixture permission denied");
        },
      },
    }),
  );
  await copy().click();
  await expect(field()).toHaveValue(token.key);
  const detached = await field().elementHandle();
  await api("POST", "/api/user/logout-current", {
    schema: "logout_current_v1",
    expected_user_id: 1,
  });
  await page.evaluate(async () =>
    (await import("/src/lib/system-access.ts")).useSystemAccess
      .getState()
      .setSession(null),
  );
  await expect(field()).toHaveCount(0);
  assert.equal(await detached.evaluate((node) => node.value), "");
  assert.ok(!(await page.locator("body").textContent()).includes(token.key));
  report.checks.push(
    "real backend logout removes and wipes manual key contents",
  );
  await api("POST", "/api/user/login", {
    username: "root",
    password: "PlaygroundChanged93",
  });
  await api("POST", "/api/user/2fa/skip");
  await page.goto(base + "/console/keys");
  await api("POST", `/api/token/${token.id}/unlock`, {
    expected_user_id: 1,
    password: "PlaygroundChanged93",
  });
  await page.route(`**/api/token/${token.id}/reveal`, async (route) => {
    const response = await route.fetch({
      headers: {
        ...route.request().headers(),
        "sec-fetch-site": "same-origin",
      },
    });
    const body = await response.json();
    if (!body.data) {
      console.error(
        "Reveal fixture response:",
        response.status(),
        body.message,
      );
      await route.fulfill({ response });
      return;
    }
    body.data.expires_at = Date.now() + 900;
    await route.fulfill({ response, json: body });
  });
  await copy().click();
  await expect(field()).toHaveValue(token.key);
  const expired = await field().elementHandle();
  await expect(field()).toHaveCount(0);
  assert.equal(await expired.evaluate((node) => node.value), "");
  await page.unroute(`**/api/token/${token.id}/reveal`);
  report.checks.push(
    "controlled short grant expires and wipes the detached textarea",
  );
  await copy().click();
  await expect(field()).toHaveValue(token.key);
  await page.evaluate(() => {
    history.pushState(null, "", "/console/settings");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(field()).toHaveCount(0);
  report.checks.push("leaving the owning key surface cancels manual copying");
  for (const mode of ["async", "legacy", "manual"]) {
    await page.evaluate(async (mode) => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: mode === "async" ? { writeText: async () => {} } : undefined,
      });
      document.execCommand = () => mode === "legacy";
      const { copyToClipboard } = await import("/src/lib/clipboard.ts");
      window.copyResult = await copyToClipboard("fixture-text")
        .then(() => "copied")
        .catch(() => "manual");
    }, mode);
    assert.equal(
      await page.evaluate(() => window.copyResult),
      mode === "manual" ? "manual" : "copied",
    );
    if (mode === "manual") {
      await expect(field()).toHaveValue("fixture-text");
      await field().press("Escape");
      await expect(field()).toHaveCount(0);
    }
  }
  report.checks.push(
    "async, legacy and controlled manual paths work; Escape closes",
  );
  await page.evaluate(async () => {
    const { copyToClipboard } = await import("/src/lib/clipboard.ts");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: () =>
          new Promise((resolve, reject) => {
            window.rejectCopy = reject;
          }),
      },
    });
    document.execCommand = () => false;
    void copyToClipboard("fixture-stale").catch(() => {});
  });
  const region = await api("GET", "/api/public/region");
  await api("POST", "/api/user/register", {
    username: "clipboard-other",
    password: "OtherClipboard93",
    agreement_version: region.legal_version,
  });
  await api("POST", "/api/user/login", {
    username: "clipboard-other",
    password: "OtherClipboard93",
  });
  await confirmSession();
  await page.evaluate(() => window.rejectCopy(new Error("fixture denied")));
  await expect(field()).toHaveCount(0);
  assert.ok(
    !(await page.locator("body").textContent()).includes("fixture-stale"),
  );
  report.checks.push(
    "late clipboard failures cannot reopen another account's content",
  );
  for (const language of ["zh", "en", "ar"]) {
    await page.evaluate(async (language) => {
      (await import("/src/lib/preferences.ts")).usePreferences
        .getState()
        .setLanguage(language);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: undefined,
      });
      const { copyToClipboard } = await import("/src/lib/clipboard.ts");
      await copyToClipboard("fixture-layout-text").catch(() => {});
    }, language);
    await page.setViewportSize({
      width: language === "en" ? 1440 : 390,
      height: 900,
    });
    const dialog = page.getByRole("dialog").last();
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    assert.ok(
      bounds.x >= 0 &&
        bounds.x + bounds.width <= (language === "en" ? 1440 : 390),
    );
    await page.screenshot({ path: path.join(out, `manual-${language}.png`) });
    await page.evaluate(async () =>
      (await import("/src/lib/clipboard.ts")).closeManualCopy(),
    );
  }
  report.checks.push(
    "manual dialog fits desktop and 390px in Chinese, English and Arabic",
  );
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

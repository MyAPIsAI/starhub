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
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-identifier-"));
const out = path.join(web, "playwright-report", "model-identifier-pricing");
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
  await api("PUT", "/api/option", {
    key: "model_ratio",
    value: JSON.stringify({ "glm-5.2": 2 }),
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => report.pageErrors.push(String(error)));
  await page.goto(base + "/console/model-pricing?model=glm-5.2");
  await page
    .getByRole("button", { name: "Correct model ID", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New model ID", { exact: true }).fill("gpt-4o");
  await dialog
    .getByRole("button", { name: "Review affected references", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", {
      name: "Target price conflicts",
      exact: true,
    }),
  ).toBeVisible();
  const submit = dialog.getByRole("button", {
    name: "Confirm model ID migration",
    exact: true,
  });
  await expect(submit).toBeDisabled();
  await dialog.getByRole("checkbox").first().check();
  await expect(submit).toBeDisabled();
  await dialog.getByRole("checkbox").last().check();
  await expect(submit).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: path.join(out, "conflict-review-mobile.png") });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  const acknowledged = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/plaza/meta/identifier") &&
      response.request().method() === "PUT",
  );
  await submit.click();
  const receipt = (await (await acknowledged).json()).data;
  assert.equal(receipt.committed, true);
  assert.equal(receipt.pricing_ready, true);
  assert.ok(receipt.active_pricing_version >= receipt.pricing_version);
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/model=gpt-4o/);
  const metadata = await api("GET", "/api/plaza/meta/configuration");
  assert.ok(metadata.models.some((m) => m.model === "gpt-4o"));
  assert.ok(!metadata.models.some((m) => m.model === "glm-5.2"));
  const prices = await api("GET", "/api/option/pricing");
  const ratio = JSON.parse(
    prices.options.find((option) => option.key === "model_ratio").value,
  );
  assert.equal(ratio["gpt-4o"], 2);
  const keys = await api("GET", "/api/token");
  const rows = Array.isArray(keys) ? keys : keys.items;
  assert.ok(
    rows
      .find((key) => key.id === token.id)
      .model_limits.split(",")
      .includes("gpt-4o"),
  );
  report.checks.push(
    "unregistered built-in target requires separate explicit price and impact confirmation; source tariff and key grants survive real migration",
  );
  await expect(
    page.getByRole("status").filter({
      hasText: "Model ID migrated and this process loaded the prices",
    }),
  ).toBeVisible();
  const response = await context.request.post(base + "/v1/chat/completions", {
    headers: { Authorization: "Bearer " + token.key },
    data: {
      model: "gpt-4o",
      messages: [{ role: "user", content: "fixture" }],
      max_tokens: 16,
    },
  });
  assert.equal(response.status(), 200);
  const entries = (await api("GET", "/api/log")).items;
  const entry = entries.find(
    (row) => row.model === "gpt-4o" && row.prompt_tokens === 7,
  );
  assert.ok(entry && entry.price_version >= receipt.pricing_version);
  assert.equal(entry.quota_nano, "38000");
  report.checks.push(
    "real registered gateway request after migration bills 7 input and 3 output tokens at the preserved 2/4 rates and a current snapshot version",
  );
  await page
    .getByRole("button", { name: "Correct model ID", exact: true })
    .click();
  await dialog
    .getByLabel("New model ID", { exact: true })
    .fill("pricing-final");
  await dialog
    .getByRole("button", { name: "Review affected references", exact: true })
    .click();
  await dialog.getByRole("checkbox").last().check();
  const retries = [];
  await page.route("**/api/plaza/meta/identifier", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    retries.push(route.request().postDataJSON());
    const response = await route.fetch({
      headers: {
        ...(await route.request().allHeaders()),
        "sec-fetch-site": "same-origin",
      },
    });
    assert.equal(response.status(), 200);
    if (retries.length === 1)
      return route.fulfill({
        status: 503,
        json: { success: false, message: "fixture acknowledgement lost" },
      });
    const body = await response.json();
    // Backend failure injection is covered in Go; this controls the UI state.
    body.data.reload_pending = true;
    body.data.pricing_ready = false;
    await route.fulfill({ response, json: body });
  });
  await dialog
    .getByRole("button", { name: "Confirm model ID migration", exact: true })
    .click();
  await dialog
    .getByRole("button", {
      name: "Retry and confirm migration result",
      exact: true,
    })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "configuration synchronization is pending" }),
  ).toBeVisible();
  assert.equal(retries.length, 2);
  assert.deepEqual(retries[0], retries[1]);
  report.checks.push(
    "lost commit acknowledgement retains one digest for safe retry; committed-but-pending UI state does not claim complete synchronization",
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

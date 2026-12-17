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
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-key-refresh-"));
const out = path.join(web, "playwright-report", "key-choice-refresh");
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
  await context.addInitScript(() => {
    if (!localStorage.getItem("xy-language"))
      localStorage.setItem("xy-language", "en");
  });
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
  const channel = await api("POST", "/api/channel", {
    name: "Playground fixture",
    type: 1,
    key: "fixture-upstream-key",
    base_url: upstreamBase,
    models: "glm-5.2",
    group: "default",
    status: 1,
  });

  const page = await context.newPage();
  page.on("pageerror", (error) => report.pageErrors.push(String(error)));
  const labels = {
    en: [
      "Reload key choices",
      "Confirm latest group and model choices",
      "Create key",
      "Close",
      "Key created",
    ],
    zh: [
      "重新读取密钥选项",
      "确认使用最新分组与模型选项",
      "创建密钥",
      "关闭",
      "密钥已创建",
    ],
    ar: [
      "إعادة تحميل خيارات المفاتيح",
      "تأكيد أحدث خيارات المجموعة والنماذج",
      "إنشاء مفتاح",
      "إغلاق",
      "أُنشئ المفتاح",
    ],
  };
  for (const language of ["en", "zh", "ar"]) {
    await api("PUT", "/api/channel", { id: channel.id, models: "glm-5.2" });
    await page.goto(base + "/console/keys?create=1");
    await page.evaluate(
      (language) => localStorage.setItem("xy-language", language),
      language,
    );
    await page.reload();
    const [reload, confirm, create, close, success] = labels[language];
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("button", { name: create, exact: true }),
    ).toBeEnabled();
    await dialog.locator("#new-key-name").fill("Review refresh " + language);
    await dialog.locator("#new-key-quota").fill("10");
    await api("PUT", "/api/channel", {
      id: channel.id,
      models: "glm-5.2,refresh-new",
    });
    await dialog.getByRole("button", { name: reload, exact: true }).click();
    await expect(
      dialog.getByRole("button", { name: confirm, exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: create, exact: true }),
    ).toBeDisabled();
    await expect(dialog.getByText("refresh-new", { exact: true })).toHaveCount(
      0,
    );
    await page.setViewportSize({
      width: language === "en" ? 1440 : 390,
      height: 1000,
    });
    await dialog
      .locator("[data-overlay-body]")
      .evaluate((node) => (node.scrollTop = 0));
    await page.screenshot({
      path: path.join(out, "changed-" + language + ".png"),
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await dialog.getByRole("button", { name: confirm, exact: true }).click();
    await expect(dialog.locator("#new-key-name")).toHaveValue(
      "Review refresh " + language,
    );
    await expect(dialog.locator("#new-key-quota")).toHaveValue("10");
    await expect(
      dialog
        .getByText("refresh-new", { exact: true })
        .locator("..")
        .locator("input"),
    ).not.toBeChecked();
    await expect(
      dialog
        .getByText("glm-5.2", { exact: true })
        .locator("..")
        .locator("input"),
    ).toBeChecked();
    await dialog.getByRole("button", { name: create, exact: true }).click();
    await expect(
      dialog.getByRole("heading", { name: success, exact: true }),
    ).toBeVisible();
    const keys = await api("GET", "/api/token/owned");
    const key = keys.find((key) => key.name === "Review refresh " + language);
    assert.equal(key.model_limits, "glm-5.2");
    await dialog
      .getByRole("button", { name: close, exact: true })
      .last()
      .click();
    report.checks.push(
      language +
        ": explicit review recovers the current revision, preserves the draft, and does not grant new models",
    );
  }
  await page.evaluate(() => localStorage.setItem("xy-language", "en"));
  await api("PUT", "/api/channel", { id: channel.id, models: "glm-5.2" });
  await page.goto(base + "/console/keys?create=1");
  await page.reload();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#new-key-name").fill("Removed model draft");
  await api("PUT", "/api/channel", {
    id: channel.id,
    models: "replacement-only",
  });
  await dialog.getByRole("button", { name: labels.en[0], exact: true }).click();
  await dialog.getByRole("button", { name: labels.en[1], exact: true }).click();
  await expect(
    dialog
      .getByText("replacement-only", { exact: true })
      .locator("..")
      .locator("input"),
  ).not.toBeChecked();
  await dialog.getByRole("button", { name: labels.en[2], exact: true }).click();
  await expect(
    dialog.getByText("Select at least one available model in this group.", {
      exact: true,
    }),
  ).toBeVisible();
  const keys = await api("GET", "/api/token/owned");
  assert.ok(!keys.some((key) => key.name === "Removed model draft"));
  report.checks.push(
    "removed selections are cleared and replacement models require an explicit selection",
  );
  await api("PUT", "/api/option", {
    key: "group_ratio",
    value: JSON.stringify({ default: 1, secondary: 1, detached: 1 }),
  });
  await api("PUT", "/api/channel", {
    id: channel.id,
    models: "glm-5.2,refresh-new",
  });
  for (const [group, models] of [
    ["secondary", "glm-5.2,new-only"],
    ["detached", "new-only"],
  ]) {
    await api("POST", "/api/channel", {
      name: group,
      type: 1,
      key: "fixture-key",
      base_url: upstreamBase,
      models,
      group,
      status: 1,
    });
  }
  await page.goto(base + "/console/keys");
  const edited = keys.find((key) => key.name === "Review refresh en");
  await page
    .locator('[data-key-id="' + edited.id + '"] [data-key-more]')
    .click();
  await page.locator('[data-key-action="edit"]:visible').click();
  const groupSelect = dialog.locator("#native-key-group");
  const checkbox = (name) =>
    dialog.getByText(name, { exact: true }).locator("..").locator("input");
  await expect(checkbox("refresh-new")).not.toBeChecked();
  await groupSelect.selectOption("secondary");
  await expect(checkbox("glm-5.2")).toBeChecked();
  await expect(checkbox("new-only")).not.toBeChecked();
  await groupSelect.selectOption("detached");
  await expect(checkbox("new-only")).not.toBeChecked();
  await groupSelect.selectOption("default");
  await expect(checkbox("glm-5.2")).toBeChecked();
  await expect(checkbox("refresh-new")).not.toBeChecked();
  report.checks.push(
    "switching groups preserves only existing grants, including an empty intersection",
  );
  assert.deepEqual(report.pageErrors, []);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  report.failure = String(error);
  console.error(error);
  console.error(backendLogs);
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

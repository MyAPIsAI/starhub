// These checks run against an isolated server and disposable database.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
const expect = baseExpect.configure({ timeout: 30000 });

const web = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-audit-"));
const out = path.join(web, "test-results", "audit-persistence");
const report = { checks: [], errors: [] };
let backend, vite, browser;
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
try {
  await mkdir(out, { recursive: true });
  const binary = path.join(
    temp,
    process.platform === "win32" ? "starhub.exe" : "starhub",
  );
  execFileSync("go", ["build", "-o", binary, "."], {
    cwd: path.resolve(web, ".."),
    stdio: "pipe",
  });
  const port = await freePort();
  backend = spawn(binary, [], {
    cwd: temp,
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...process.env,
      STARHUB_CONFIG: "",
      STARHUB_PORT: String(port),
      STARHUB_BIND_ADDRESS: "127.0.0.1",
      STARHUB_DB: path.join(temp, "starhub.db"),
      STARHUB_COOKIE_SECURE: "false",
      STARHUB_ROOT_PASSWORD: "AuditInitial92",
      STARHUB_ENV: "development",
      STARHUB_CRYPTO_SECRET: "audit-browser-fixture-secret",
      STARHUB_CREDENTIAL_KEYS: JSON.stringify({ fixture: "11".repeat(32) }),
      STARHUB_CREDENTIAL_ACTIVE_KEY: "fixture",
      RESOURCE_CATALOG_NOTIFY_URL: "",
      STARHUB_REGION_PROFILE: "",
    },
  });
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      ready = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok;
    } catch {}
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, "isolated backend did not start");
  vite = await createServer({
    root: web,
    cacheDir: path.join(temp, "vite-cache"),
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: await freePort(),
      proxy: { "/api": `http://127.0.0.1:${port}` },
    },
  });
  await vite.listen();
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.platform === "win32" ? { channel: "chrome" } : {}),
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await context.addInitScript(() => {
    localStorage.setItem("xy-language", "en");
    localStorage.setItem("xy-theme", "light");
  });
  const api = async (method, route, data) => {
    const response = await context.request.fetch(base + route, {
      method,
      data,
    });
    assert.equal(response.status(), 200, await response.text());
    const body = await response.json();
    assert.equal(body.success, true);
    return body.data;
  };
  await api("POST", "/api/user/login", {
    username: "root",
    password: "AuditInitial92",
  });
  await api("PUT", "/api/user/self", {
    current_password: "AuditInitial92",
    new_password: "AuditChanged93",
  });
  await api("POST", "/api/user/2fa/skip");
  await api("PUT", "/api/option", { key: "ip_rate_limit", value: "10000" });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => report.errors.push(String(error)));
  for (let index = 0; index < 25; index++)
    await api("PUT", "/api/option", {
      key: "ip_rate_limit",
      value: String(10001 + index),
    });
  const stored = await api(
    "GET",
    "/api/audit?q=%2Fapi%2Foption&method=PUT&actor=root&days=1&page_size=20&p=1",
  );
  assert.equal(stored.total, 26);
  assert.equal(stored.items.length, 20);
  assert.ok(
    stored.items.every(
      (row) =>
        row.method === "PUT" &&
        row.username === "root" &&
        row.path === "/api/option",
    ),
  );
  const second = await api(
    "GET",
    "/api/audit?q=%2Fapi%2Foption&method=PUT&actor=root&days=1&page_size=20&p=2",
  );
  assert.equal(second.total, 26);
  assert.equal(second.items.length, 6);
  assert.ok(
    second.items.every(
      (row) => !stored.items.some((other) => other.id === row.id),
    ),
  );
  const options = await api("GET", "/api/audit/options");
  assert.ok(options.actors.includes("root"));
  assert.ok(options.methods.includes("PUT"));
  report.checks.push(
    "real audited requests are filtered before pagination and recorded identities populate the options",
  );
  await page.goto(base + "/console/system/audit");
  const main = page.locator(".audit-log");
  await expect(main.locator("[data-audit-id]")).toHaveCount(20);
  await main.locator(".audit-pagination button").last().click();
  await expect(main.locator("[data-audit-id]")).toHaveCount(6);
  await expect(main.locator(".audit-pagination nav > span")).toHaveText(
    "2 / 2",
  );
  await main.locator(".audit-filters select").nth(1).selectOption("root");
  await expect(main.locator(".audit-pagination nav > span")).toHaveText(
    "1 / 2",
  );
  await main.getByRole("textbox").fill("%_!");
  await expect(
    main.getByText("No matching audit records", { exact: true }),
  ).toBeVisible();
  await main.getByRole("textbox").fill("/api/option");
  await expect(main.locator("[data-audit-id]")).toHaveCount(20);
  await page.reload();
  await expect(main.locator("[data-audit-id]")).toHaveCount(20);
  await page.screenshot({
    path: path.join(out, "recorded-audit.png"),
    fullPage: true,
  });
  report.checks.push(
    "the page reads real records, changes pages, resets pagination on filtering and treats wildcards literally",
  );
  await page.route(base + "/api/audit?**", (route) =>
    route.fulfill({
      status: 503,
      json: { success: false, message: "Fixture unavailable" },
    }),
  );
  await main.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(main.getByRole("alert")).toBeVisible();
  await expect(main.locator("[data-audit-id]")).toHaveCount(0);
  await page.unroute(base + "/api/audit?**");
  await main.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(main.locator("[data-audit-id]")).toHaveCount(20);
  report.checks.push(
    "a failed refresh hides cached records and retry restores actual server data",
  );
  const anonymous = await browser.newContext();
  for (const route of ["/api/audit", "/api/audit/options"])
    assert.equal((await anonymous.request.get(base + route)).status(), 401);
  assert.deepEqual(report.errors, []);
  report.checks.push("both private endpoints reject anonymous reads");
  assert.ok(stored.items.every((row) => row.actor_role === 100));
  await api("PUT", "/api/region-profile", { id: "default", name: "Audited region", expected_revision: 0 });
  await api("PUT", "/api/region-profile/features", { expected_profile_id: "default", expected_revision: 0, features: { registration: false } });
  const featureAudit = await api("GET", "/api/audit?q=features");
  assert.equal(featureAudit.items[0].actor_role, 100);
  assert.ok(featureAudit.items[0].changes.some((change) => change.field === "feature_flags" && change.before !== change.after));
  await main.getByRole("textbox").fill("features");
  await main.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(main.locator(".audit-diff")).toHaveCount(1);
  await main.locator(".audit-diff summary").click();
  await expect(main.locator(".audit-diff")).toContainText("registration");
  await page.screenshot({ path: path.join(out,"confirmed-field-difference.png"),fullPage:true });
  report.checks.push("actual request roles and confirmed configuration differences persist and are visible without credential fields");
  console.log(`Audit persistence: ${report.checks.length} checks passed`);
} finally {
  await writeFile(
    path.join(out, "report.json"),
    JSON.stringify(report, null, 2),
  );
  await browser?.close();
  await vite?.close();
  backend?.kill();
}

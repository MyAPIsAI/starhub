// These checks run against an isolated server and disposable database.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";

const web = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-region-"));
const out = path.join(web, "test-results", "region-profile-persistence");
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
      STARHUB_ROOT_PASSWORD: "RegionInitial92",
      STARHUB_ENV: "development",
      STARHUB_CRYPTO_SECRET: "region-browser-fixture-secret",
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
    password: "RegionInitial92",
  });
  await api("PUT", "/api/user/self", {
    current_password: "RegionInitial92",
    new_password: "RegionChanged93",
  });
  await api("POST", "/api/user/2fa/skip");
  await api("PUT", "/api/option", { key: "ip_rate_limit", value: "10000" });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => report.errors.push(String(error)));
  await page.goto(base + "/console/system/region");
  await expect(
    page.getByRole("button", { name: "Edit feature flags", exact: true }),
  ).toBeDisabled();
  assert.equal(
    (await api("GET", "/api/region-profile-overview")).persisted,
    false,
  );
  report.checks.push(
    "compatibility defaults remain read-only without creating a saved region",
  );

  const saved = await api("PUT", "/api/region-profile", {
    expected_revision:0,
    id: "default",
    name: "Persisted region",
    default_language: "en",
    supported_languages: "en,zh,ar",
    currency: "AED",
    timezone: "Asia/Dubai",
    country_code: "AE",
    legal_version: "",
    feature_flags: JSON.stringify({ future_flag: false }),
    enabled: true,
  });
  assert.equal(saved.revision, 0);
  await page.reload();
  await page
    .getByRole("button", { name: "Edit feature flags", exact: true })
    .click();
  const registration = page.locator(
    '[data-region-feature="registration"] [role="switch"]',
  );
  await registration.click();
  await page
    .getByRole("button", { name: "Save new revision", exact: true })
    .click();
  assert.equal((await api("GET", "/api/region-profile/default")).revision, 0);
  await page.getByRole("button", { name: "Confirm save", exact: true }).click();
  await expect(page.locator(".rpd-notice")).toContainText("v1");
  const updated = await api("GET", "/api/region-profile/default");
  assert.equal(updated.revision, 1);
  assert.deepEqual(JSON.parse(updated.feature_flags), {
    future_flag: false,
    registration: false,
  });
  for (const key of [
    "name",
    "currency",
    "timezone",
    "country_code",
    "legal_version",
    "supported_languages",
    "created_at",
  ])
    assert.equal(updated[key], saved[key]);
  const overview = await api("GET", "/api/region-profile-overview");
  assert.deepEqual(
    overview.history.map((row) => [row.revision, row.kind]),
    [
      [1, "features"],
      [0, "profile"],
    ],
  );
  assert.equal(overview.history[0].actor_id, "1");
  report.checks.push(
    "confirmed feature edits persist atomically with actual history and preserve unrelated configuration",
  );

  const anonymous = await browser.newContext();
  const publicRegion = await anonymous.request.get(base + "/api/public/region");
  assert.equal(publicRegion.status(), 200);
  assert.equal((await publicRegion.json()).data.registration_enabled, false);
  const denied = await anonymous.request.post(base + "/api/user/register", {
    data: { username: "region-denied", password: "RegionReader93" },
  });
  assert.equal(denied.status(), 403, await denied.text());
  assert.equal(
    (
      await anonymous.request.get(base + "/api/region-profile-overview")
    ).status(),
    401,
  );
  assert.equal(
    (
      await anonymous.request.put(base + "/api/region-profile/features", {
        data: {
          expected_profile_id: "default",
          expected_revision: 1,
          features: { relay: false },
        },
      })
    ).status(),
    401,
  );
  report.checks.push(
    "the saved policy controls real anonymous registration and private endpoints require authentication",
  );

  for (const [expected_profile_id, expected_revision] of [
    ["default", 0],
    ["another-region", 1],
  ]) {
    const stale = await context.request.put(
      base + "/api/region-profile/features",
      {
        data: {
          expected_profile_id,
          expected_revision,
          features: { relay: false },
        },
      },
    );
    assert.equal(stale.status(), 409, await stale.text());
  }
  assert.equal(
    (await api("GET", "/api/region-profile-overview")).history.length,
    2,
  );
  await page.reload();
  await expect(registration).toHaveAttribute("aria-checked", "false");
  await expect(registration).toBeDisabled();
  await page.screenshot({
    path: path.join(out, "saved-region.png"),
    fullPage: true,
  });
  report.checks.push(
    "refresh retains the saved revision and stale or cross-region writes create no history",
  );
  const runtime=await api("GET","/api/region-runtime");
  const runtimeUpdated=await api("PUT","/api/region-runtime",{...runtime,expected_revision:runtime.revision,brand_name:"Regional Review",cookie_same_site:"strict",session_ttl_seconds:600,browser_content_allowed:false,responses_storage_allowed:false,async_content_allowed:false,canonical_origin:"https://region.example"});
  assert.equal(runtimeUpdated.revision,1);
  assert.equal((await api("GET","/api/public/region")).runtime_policy.browser_content_allowed,false);
  const staleRuntime=await context.request.put(base+"/api/region-runtime",{data:{...runtime,expected_revision:0}});assert.equal(staleRuntime.status(),409);
  await page.reload();await expect(page.locator('.product-wordmark').first()).toHaveText('Regional Review');
  await api("PUT","/api/region-profile/features",{expected_profile_id:"default",expected_revision:1,features:{registration:true}});
  const reader=await browser.newContext();const registrationResponse=await reader.request.post(base+"/api/user/register",{data:{username:"runtime-reader",password:"RegionReader93"}});assert.equal(registrationResponse.status(),200,await registrationResponse.text());
  await api("PUT","/api/region-profile/features",{expected_profile_id:"default",expected_revision:2,features:{registration:false}});
  const readerLogin=await reader.request.post(base+"/api/user/login",{data:{username:"runtime-reader",password:"RegionReader93"}});
  assert.equal(readerLogin.status(),200,await readerLogin.text());const cookieHeader=readerLogin.headers()['set-cookie'];assert.match(cookieHeader,/Max-Age=600/);assert.match(cookieHeader,/SameSite=Strict/i);assert.match(cookieHeader,/HttpOnly/i);
  assert.equal((await reader.request.put(base+"/api/region-runtime",{data:{...runtimeUpdated,expected_revision:1}})).status(),403);
  await reader.close();
  report.checks.push("runtime policy persists, publishes real brand, guards revisions and issues strict 600-second host-only login cookies");
  assert.deepEqual(report.errors, []);
  console.log(
    `Region profile persistence: ${report.checks.length} checks passed`,
  );
} finally {
  await writeFile(
    path.join(out, "report.json"),
    JSON.stringify(report, null, 2),
  );
  await browser?.close();
  await vite?.close();
  backend?.kill();
}

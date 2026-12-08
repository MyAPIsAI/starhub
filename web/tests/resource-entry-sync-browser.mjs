import { createServer as createViteServer } from "vite";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import net from "node:net";
import assert from "node:assert/strict";

const web = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-entry-sync-"));
const out = path.join(web, "playwright-report", "resource-entry-sync");
await mkdir(out, { recursive: true });
let backend, vite, browser, source;
const errors = [];
let passed = false;
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
const names = ["doubao-seedance-2.0", "doubao-seedance-2.5", "glm-5.2", "glm-5.3"];
const input = { schema: 1, revision: 1, channels: [{ id: 100000, name: "Manual source", typeCode: 1, baseUrl: "https://provider.invalid", enabled: true, groups: ["default"], keyMode: "random", endpointGeneration: "endpoint-1", keys: ["fixture-entry-key"], resources: names.map((name) => ({ modelName: name, upstreamModel: name, routeKey: `100000:${name}`, enabled: true, groups: ["default"], endpointTypes: ["openai"], generation: "resource-1" })) }] };
input.channels[0].resources[0].upstreamModel = "provider-seedance-2.0";
try {
  source = http.createServer((request, response) => {
    assert.equal(request.headers.authorization, "Bearer " + "e".repeat(32));
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ success: true, data: { ...input, generatedAt: new Date().toISOString() } }));
  });
  await new Promise((resolve) => source.listen(0, "127.0.0.1", resolve));
  const sourceURL = `http://127.0.0.1:${source.address().port}`;
  const binary = path.join(temp, process.platform === "win32" ? "starhub.exe" : "starhub");
  execFileSync("go", ["build", "-o", binary, "."], { cwd: path.resolve(web, ".."), stdio: "pipe" });
  const port = await freePort();
  backend = spawn(binary, [], {
    cwd: temp, windowsHide: true, stdio: "ignore",
    env: { ...process.env, STARHUB_CONFIG: "", STARHUB_PORT: String(port), STARHUB_BIND_ADDRESS: "127.0.0.1", STARHUB_DB: path.join(temp, "starhub.db"), STARHUB_COOKIE_SECURE: "false", STARHUB_ROOT_PASSWORD: "EntryFixture92", STARHUB_ENV: "production", STARHUB_STAFF_SECURITY_ENFORCED: "false", STARHUB_CRYPTO_SECRET: "entry-sync-browser-fixture-secret-32", STARHUB_CREDENTIAL_KEYS: JSON.stringify({ fixture: "11".repeat(32) }), STARHUB_CREDENTIAL_ACTIVE_KEY: "fixture", STARHUB_REGION_PROFILE: "", RESOURCE_CATALOG_NOTIFY_URL: "", RESOURCE_ENTRY_IMPORT_URL: sourceURL, RESOURCE_ENTRY_IMPORT_TOKEN: "e".repeat(32), RESOURCE_ENTRY_IMPORT_SOURCE: "primary", RESOURCE_ENTRY_IMPORT_INTERVAL: "0", RESOURCE_ENTRY_IMPORT_TIMEOUT: "30s", STARHUB_RESOURCE_ENTRY_BACKUP_DIR: path.join(temp, "backups") },
  });
  let ready = false;
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) { ready = true; break; } } catch {}
    if (backend.exitCode !== null) throw new Error("Fixture backend exited");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, "backend health");
  vite = await createViteServer({ root: web, cacheDir: path.join(temp, "vite-cache"), logLevel: "error", server: { host: "127.0.0.1", port: await freePort(), proxy: { "/api": `http://127.0.0.1:${port}` } } });
  await vite.listen();
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "chrome" } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  await context.addInitScript(() => { if (!localStorage.getItem("xy-language")) localStorage.setItem("xy-language", "en"); });
  const api = async (method, route, data) => {
    const response = await context.request.fetch(base + route, { method, data });
    assert.equal(response.status(), 200, await response.text());
    const body = await response.json(); assert.equal(body.success, true); return body.data;
  };
  const login = await api("POST", "/api/user/login", { username: "root", password: "EntryFixture92" });
  assert.equal(login.user.admin_security_required, false);
  await api("PUT", "/api/option", { key: "ip_rate_limit", value: "10000" });
  await api("PUT", "/api/resource", { expected_revision: 0, snapshot: { id: "legacy-browser", sequence: 100, publishedAt: "2026-11-28T00:00:00Z", source: "legacy", channels: [{ id: "old", name: "Legacy source", enabled: true, provider: "openai" }], instances: [{ id: "old-resource", channelId: "old", upstreamModel: "old-model", canonicalModel: "old-model", protocols: ["OpenAI"], capabilities: ["text"], contextLength: 0, region: "", status: "available", latencyMs: 0 }] } });
  const page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(base + "/console/system/channels");
  const panel = page.locator(".ri-entry-sync");
  await panel.getByText("Connection configured; no successful synchronization yet.", { exact: false }).waitFor();
  await page.reload();
  await panel.getByRole("button", { name: "Preview legacy takeover", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByText("legacy-browser", { exact: false }).waitFor();
  await dialog.getByRole("button", { name: "Back up and take over", exact: true }).isDisabled().then((value) => assert.ok(value));
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal((await api("GET", "/api/resource")).snapshot.id, "legacy-browser");
  await panel.getByRole("button", { name: "Preview legacy takeover", exact: true }).click();
  dialog = page.getByRole("dialog"); await dialog.getByRole("checkbox").check();
  const current = await api("GET", "/api/resource");
  await api("PUT", "/api/placement/old-resource", { expected_revision: current.revision, placement: { modelId: "old-model", groupIds: ["default"], enabled: true } });
  await dialog.getByRole("button", { name: "Back up and take over", exact: true }).click();
  await panel.getByRole("alert").waitFor();
  assert.equal((await api("GET", "/api/resource")).snapshot.id, "legacy-browser");
  await page.reload();
  await panel.getByRole("button", { name: "Preview legacy takeover", exact: true }).click();
  dialog = page.getByRole("dialog");
  for (const name of names) await dialog.getByText(name, { exact: true }).waitFor();
  for (const lang of ["zh", "ar"]) {
    await page.evaluate((value) => localStorage.setItem("xy-language", value), lang);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await page.reload();
      await panel.getByRole("button", { name: lang === "zh" ? "预览接管旧目录" : "معاينة نقل الدليل القديم", exact: true }).click();
      const review = page.getByRole("dialog"); await review.getByRole("checkbox").waitFor();
      const scan = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
      assert.deepEqual(scan.violations.map((row) => row.id), []);
      await page.screenshot({ path: path.join(out, `takeover-${lang}-${width}.png`) });
    }
  }
  await page.evaluate(() => localStorage.setItem("xy-language", "en"));
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.reload();
  await panel.getByRole("button", { name: "Preview legacy takeover", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox").check();
  const scan = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  assert.deepEqual(scan.violations.map((row) => row.id), []);
  await page.screenshot({ path: path.join(out, "takeover-preview-en.png") });
  await dialog.getByRole("button", { name: "Back up and take over", exact: true }).click();
  await panel.getByText("Resources synchronized. Publication remains separate.", { exact: true }).waitFor();
  const imported = await api("GET", "/api/resource");
  assert.equal(imported.snapshot.instances.length, 4);
  assert.ok(imported.snapshot.sequence > 100);
  assert.ok(Object.values(imported.placements).every((row) => !row.enabled));
  await panel.getByRole("button", { name: "Synchronize resource entries", exact: true }).click();
  await panel.getByText("Resources synchronized. Publication remains separate.", { exact: true }).waitFor();
  assert.equal((await api("GET", "/api/resource")).revision, imported.revision);
  const browserPanel = page.locator(".ri-browser");
  await browserPanel.getByRole("button", { name: "By channel", exact: true }).click();
  const tableRows = page.locator("[data-resource-id]");
  await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 4);
  assert.deepEqual(await tableRows.locator(".ri-card-channel bdi").allTextContents().then((rows) => rows.map((value) => value.trim())), Array(4).fill("Manual source"));
  assert.deepEqual(await tableRows.locator("h3 bdi").allTextContents(), names);
  await tableRows.first().getByText("Resource technical details", { exact: true }).click();
  await tableRows.first().getByText("provider-seedance-2.0", { exact: true }).waitFor();
  const search = page.getByRole("textbox", { name: "Search channel, model or resource", exact: true });
  for (const [keyword, count] of [["Manual source", 4], ["glm-5.2", 1], ["provider-seedance", 1], [imported.snapshot.instances[0].id, 1]]) {
    await search.fill(keyword);
    await page.waitForFunction((expected) => document.querySelectorAll("[data-resource-id]").length === expected, count);
  }
  await search.fill("");
  await tableRows.first().getByRole("button", { name: "Resource details", exact: true }).click();
  const details = page.getByRole("dialog");
  await details.getByText(imported.snapshot.instances[0].id, { exact: true }).waitFor();
  await details.getByText("Manual source", { exact: true }).first().waitFor();
  assert.ok(await details.locator(".ri-detail dd").evaluateAll((nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)), "detail values must remain readable inside the drawer");
  await page.screenshot({ path: path.join(out, "resource-name-detail-en.png") });
  await page.keyboard.press("Escape");
  const renamed = "Manual source renamed with a long display name ".repeat(2).trim();
  input.channels[0].name = renamed; input.revision++;
  await panel.getByRole("button", { name: "Synchronize resource entries", exact: true }).click();
  await panel.getByText("Resources synchronized. Publication remains separate.", { exact: true }).waitFor();
  const renamedCatalog = await api("GET", "/api/resource");
  assert.deepEqual(renamedCatalog.snapshot.instances.map((row) => row.id), imported.snapshot.instances.map((row) => row.id));
  await page.waitForFunction((name) => document.querySelector(".ri-card-channel bdi")?.textContent.trim() === name, renamed);
  assert.deepEqual(await tableRows.locator(".ri-card-channel bdi").allTextContents().then((rows) => rows.map((value) => value.trim())), Array(4).fill(renamed));
  const second = JSON.parse(JSON.stringify(input.channels[0])); second.id = 100001;
  second.resources = [second.resources[0]]; second.resources[0].routeKey = "100001:" + second.resources[0].modelName;
  input.channels.push(second); input.revision++;
  await panel.getByRole("button", { name: "Synchronize resource entries", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".ri-browser-options button").length === 2);
  const duplicateIDs = [];
  for (const position of [0, 1]) {
    await browserPanel.locator(".ri-browser-options button").nth(position).click();
    await page.waitForFunction((expected) => document.querySelectorAll("[data-resource-id]").length === expected, position === 0 ? 4 : 1);
    duplicateIDs.push(...await tableRows.evaluateAll((rows) => rows.map((row) => row.dataset.resourceId)));
  }
  assert.equal(new Set(duplicateIDs).size, 5, "same-named channels must remain distinct");
  await browserPanel.getByRole("button", { name: "By model", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 2);
  assert.equal(await browserPanel.locator(".ri-resource-section-heading").count(), 2);
  assert.equal(await browserPanel.locator(".ri-browser-options button").count(), 4);
  const beforePlacement = await api("GET", "/api/resource");
  const firstResourceID = await tableRows.first().getAttribute("data-resource-id");
  const secondResourceID = await tableRows.nth(1).getAttribute("data-resource-id");
  await tableRows.nth(1).getByRole("button", { name: "Edit placement", exact: true }).click();
  const placementEditor = page.getByRole("dialog");
  await placementEditor.getByLabel("Group identifiers (comma-separated)", { exact: true }).fill("");
  await placementEditor.getByRole("button", { name: "Review changes", exact: true }).click();
  await placementEditor.getByRole("button", { name: "Confirm save", exact: true }).click();
  await placementEditor.waitFor({ state: "hidden" });
  const afterPlacement = await api("GET", "/api/resource");
  assert.deepEqual(afterPlacement.placements[firstResourceID], beforePlacement.placements[firstResourceID]);
  assert.deepEqual(afterPlacement.placements[secondResourceID].groupIds, []);
  await page.screenshot({ path: path.join(out, "model-two-sources-en.png"), fullPage: true });
  await browserPanel.locator(".ri-browser-options button").first().focus();
  await page.keyboard.press("ArrowDown");
  assert.equal(await browserPanel.locator(".ri-browser-options button").nth(1).getAttribute("aria-pressed"), "true");
  await browserPanel.getByRole("button", { name: "By channel", exact: true }).click();
  await browserPanel.locator(".ri-browser-options button").first().click();
  input.channels.pop(); input.revision++;
  await panel.getByRole("button", { name: "Synchronize resource entries", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 4);
  input.channels[0].keys = [];
  await panel.getByRole("button", { name: "Synchronize resource entries", exact: true }).click();
  await panel.getByRole("alert").waitFor();
  assert.equal((await api("GET", "/api/resource")).snapshot.instances.length, 4);
  input.channels[0].keys = ["fixture-entry-key"];
  // Exercise large, filtered inventories without modifying the server catalog.
  const originalCatalog = await api("GET", "/api/resource");
  const largeCatalog = structuredClone(originalCatalog);
  const sourceChannel = largeCatalog.snapshot.channels[0];
  largeCatalog.snapshot.channels.push({ ...sourceChannel, id: "second-index-source", enabled: false }, { ...sourceChannel, id: "empty-index-source", name: "Empty source" });
  const template = largeCatalog.snapshot.instances[0];
  largeCatalog.snapshot.instances = Array.from({ length: 21 }, (_, i) => ({ ...template, id: `browser-page-${i}`, upstreamModel: `page-alias-${i}`, channelId: i % 2 ? "second-index-source" : sourceChannel.id, region: i % 2 ? "browser-region" : "", status: i % 2 ? "unavailable" : "available" }));
  largeCatalog.snapshot.instances.push({ ...template, id: "browser-other-model", canonicalModel: "other-browser-model" });
  largeCatalog.placements = Object.fromEntries(largeCatalog.snapshot.instances.map(row => [row.id, { modelId: row.canonicalModel, groupIds: ["default"], enabled: false }]));
  await page.route("**/api/resource", route => route.request().method() === "GET" ? route.fulfill({ json: { success: true, data: largeCatalog } }) : route.continue());
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 20);
  const pagination = browserPanel.getByRole("navigation", { name: "Inventory pagination", exact: true });
  await pagination.getByRole("button", { name: "Next", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 1);
  await search.fill("page-alias-20");
  await browserPanel.getByText("browser-page-20", { exact: true }).waitFor();
  assert.ok(await pagination.getByRole("button", { name: "Previous", exact: true }).isDisabled());
  await search.fill("");
  await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 20);
  await browserPanel.locator(".ri-browser-options button").nth(1).click();
  await browserPanel.getByText("browser-other-model", { exact: true }).waitFor();
  assert.ok(await pagination.getByRole("button", { name: "Next", exact: true }).isDisabled());
  await browserPanel.getByRole("button", { name: "By channel", exact: true }).click();
  assert.equal(await browserPanel.locator(".ri-browser-options button").count(), 3);
  await browserPanel.locator('[data-inventory-group="empty-index-source"]').click();
  await browserPanel.getByText("No matching resources.", { exact: true }).waitFor();
  await page.getByRole("combobox", { name: "Source state", exact: true }).selectOption("unavailable");
  await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 10);
  assert.equal(await browserPanel.locator(".ri-browser-options button").count(), 1);
  await page.getByRole("combobox", { name: "Region", exact: true }).selectOption(JSON.stringify("browser-region"));
  assert.equal(await tableRows.count(), 10);
  await search.fill("does-not-match-any-resource");
  await browserPanel.getByText("No matching resources.", { exact: true }).waitFor();
  assert.equal(await tableRows.count(), 0);
  await page.unroute("**/api/resource");
  assert.deepEqual(await api("GET", "/api/resource"), originalCatalog);
  for (const lang of ["zh", "en", "ar"]) {
    await page.evaluate((value) => localStorage.setItem("xy-language", value), lang);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 }); await page.reload();
      await panel.getByRole("button").first().waitFor();
      await page.locator(".ri-browser-content").waitFor();
      const modelLogos = browserPanel.locator(".ri-browser-options .vendor-mark img");
      await page.waitForFunction(() => [...document.querySelectorAll(".ri-browser-options .vendor-mark img")].length === 4 && [...document.querySelectorAll(".ri-browser-options .vendor-mark img")].every(image => image.complete && image.naturalWidth > 0));
      assert.deepEqual(await modelLogos.evaluateAll(images => images.map(image => image.getAttribute("src"))), ["/vendor-logos/bytedance.svg", "/vendor-logos/bytedance.svg", "/vendor-logos/zai.svg", "/vendor-logos/zai.svg"]);
      assert.equal(await browserPanel.locator(".ri-browser-summary .vendor-mark img").getAttribute("src"), "/vendor-logos/bytedance.svg");
      assert.ok(await page.locator(".ri-resource-card").evaluateAll((nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)), "resource contents must wrap inside their cards");
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const result = await new AxeBuilder({ page }).include(".ri-entry-sync").analyze();
      assert.deepEqual(result.violations.map((row) => row.id), []);
      await page.screenshot({ path: path.join(out, `inventory-${lang}-${width}.png`), fullPage: true });
      await browserPanel.locator(".ri-browser-toolbar button").nth(1).click();
      await page.waitForFunction(() => document.querySelectorAll("[data-resource-id]").length === 4);
      const browserScan = await new AxeBuilder({ page }).include(".ri-browser").analyze();
      assert.deepEqual(browserScan.violations.map(row => row.id), []);
      await page.screenshot({ path: path.join(out, `inventory-channel-${lang}-${width}.png`), fullPage: true });
    }
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.locator("[data-resource-id]").first().getByRole("button", { name: "تفاصيل المورد", exact: true }).click();
  const arabicDetail = page.getByRole("dialog");
  await arabicDetail.getByText(imported.snapshot.instances[0].id, { exact: true }).waitFor();
  assert.ok(await arabicDetail.locator(".ri-detail dd").evaluateAll((nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)), "Arabic detail values must wrap inside the drawer");
  const detailScan = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  assert.deepEqual(detailScan.violations.map((row) => row.id), []);
  await page.screenshot({ path: path.join(out, "resource-name-detail-ar-dark-390.png") });
  await page.keyboard.press("Escape");
  await page.screenshot({ path: path.join(out, "inventory-ar-dark-390.png") });
  assert.deepEqual(errors, []);
  passed = true;
  console.log("Resource entry checks passed: initial admin access, reload, takeover cancel/stale/commit, verified backup, four staged resources, idempotence, keyless failure preservation, three languages, two widths, keyboard, dark theme and accessibility.");
} finally {
  await writeFile(path.join(out, "report.json"), JSON.stringify({ passed, errors, fixtureDirectory: temp }, null, 2));
  await browser?.close(); await vite?.close(); backend?.kill();
  await new Promise((resolve) => source ? source.close(resolve) : resolve());
}

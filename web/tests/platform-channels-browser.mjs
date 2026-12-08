// Verify platform channels against an isolated backend without an inventory snapshot.
import { createServer as createViteServer } from "vite";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import assert from "node:assert/strict";

const web = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(
  path.join(os.tmpdir(), "opencode", "platform-channels-"),
);
let backend, vite, browser;
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
try {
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
      STARHUB_ROOT_PASSWORD: "ChannelFixture92",
      STARHUB_ENV: "development",
      STARHUB_CRYPTO_SECRET: "platform-channel-browser-fixture-secret",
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
  vite = await createViteServer({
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
    assert.equal(response.status(), 200, await response.text());
    const body = await response.json();
    assert.equal(body.success, true);
    return body.data;
  };
  await api("POST", "/api/user/login", {
    username: "root",
    password: "ChannelFixture92",
  });
  await api("PUT", "/api/user/self", {
    current_password: "ChannelFixture92",
    new_password: "ChannelChanged93",
  });
  await api("POST", "/api/user/2fa/skip");
  await api("PUT", "/api/option", { key: "ip_rate_limit", value: "10000" });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(base + "/console/channels?view=publication");
  const panel = page.locator("#platform-channels");
  await panel
    .getByText("No channels have been created on this platform.", {
      exact: true,
    })
    .waitFor();
  for (let i = 1; i <= 21; i++) {
    await api("POST", "/api/channel", {
      name: `Platform fixture ${String(i).padStart(2, "0")}`,
      type: i === 21 ? 45 : 1,
      key: "fixture-key",
      models: i === 21 ? "deepseek-chat" : "gpt-4.1",
      group: "default",
      status: i === 21 ? 2 : 1,
    });
  }
  assert.equal((await api("GET", "/api/resource")).snapshot, null);
  await panel
    .getByRole("button", { name: "Refresh channels", exact: true })
    .click();
  await panel
    .getByRole("heading", { name: "Platform channels · 21", exact: true })
    .waitFor();
  assert.equal(await panel.locator("[data-platform-channel]").count(), 20);
  await panel.getByRole("button", { name: "Next", exact: true }).click();
  assert.equal(await panel.locator("[data-platform-channel]").count(), 1);
  await panel
    .getByLabel("Search platform channels", { exact: true })
    .fill("deepseek-chat");
  const row = panel.locator("[data-platform-channel]");
  await row.getByText("Platform fixture 21", { exact: true }).waitFor();
  await row.getByText("DeepSeek", { exact: true }).waitFor();
  await row.getByText("Closed", { exact: true }).waitFor();
  assert.equal(
    await panel
      .getByRole("link", { name: "Manage channels", exact: true })
      .getAttribute("href"),
    "/admin?tab=channels",
  );
  assert.equal(await page.locator("#platform-channels").count(), 1);
  assert.ok(
    await page.evaluate(() => {
      const publication = document.querySelector("#gateway-publication");
      const channels = document.querySelector("#platform-channels");
      const bindings = document.querySelector("#gateway-bindings");
      return (
        publication.contains(channels) &&
        Boolean(
          channels.compareDocumentPosition(bindings) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        )
      );
    }),
  );
  assert.equal(
    await page.getByLabel("Search source channels", { exact: true }).count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("region", { name: "Source to gateway bindings", exact: true })
      .count(),
    0,
  );
  await panel
    .getByLabel("Search platform channels", { exact: true })
    .fill("missing-channel");
  await panel
    .getByText("No matching platform channels.", { exact: true })
    .waitFor();
  await page.route("**/api/channel", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: '{"success":false,"message":"Fixture unavailable"}',
    }),
  );
  await panel
    .getByRole("button", { name: "Refresh channels", exact: true })
    .click();
  await panel.getByRole("alert").waitFor();
  assert.equal(await panel.locator("[data-platform-channel]").count(), 0);
  await page.unroute("**/api/channel");
  await panel
    .getByRole("button", { name: "Refresh channels", exact: true })
    .click();
  await panel.getByLabel("Search platform channels", { exact: true }).fill("");
  // Start from the empty binding list and follow the guided publication path.
  const gateway = (await api("GET", "/api/channel")).find(
    (channel) => channel.name === "Platform fixture 01",
  );
  const snapshot = {
    id: "platform-state-inventory",
    sequence: 1,
    publishedAt: new Date().toISOString(),
    source: "platform-state-fixture",
    channels: [
      { id: "supplier", name: "Supplier", provider: "", enabled: true },
    ],
    instances: [
      {
        id: "resource",
        channelId: "supplier",
        upstreamModel: "gpt-4.1",
        canonicalModel: "gpt-4.1",
        protocols: ["OpenAI"],
        capabilities: ["text"],
        contextLength: 128000,
        region: "",
        status: "available",
        latencyMs: 0,
      },
    ],
  };
  const dialog = page.getByRole("dialog");
  const saveDraft = async () => {
    await dialog.getByRole("button", { name: "Review changes" }).click();
    await dialog.getByRole("button", { name: "Confirm save" }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  await page.getByRole("button",{name:"New persistent binding",exact:true}).click();
  await dialog.getByText("Other source: resource snapshot",{exact:true}).click();
  await dialog.getByRole("button",{name:"Use the resource snapshot workflow",exact:true}).click();
  await dialog.waitFor({state:"hidden"});
  await page.getByRole("button", {name:"Inventory",exact:true}).click();
  const header = page.locator(".resource-inventory > header");
  assert.equal(await page.getByRole("button", { name: "Publication and bindings", exact: true }).count(), 0);
  assert.equal(await header.getByRole("button", { name: "Inventory", exact: true }).count(), 1);
  assert.equal(await header.getByRole("button", { name: "Failures and recovery", exact: true }).count(), 1);
  assert.equal(await header.getByRole("button", { name: "Refresh", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: /Import.*snapshot/i }).count(), 0);
  assert.equal(await page.getByLabel("Snapshot JSON").count(), 0);
  // Seed inventory through the backend; manual snapshot import is no longer a UI workflow.
  await api("PUT", "/api/resource", {
    expected_revision: (await api("GET", "/api/resource")).revision,
    snapshot,
  });
  await page.getByRole("button", { name: "Gateway publication preview", exact: true }).click();
  await page.getByRole("button", { name: "Refresh publication context", exact: true }).first().click();
  await page.getByRole("button", { name: "Inventory", exact: true }).click();
  await api("PUT", "/api/plaza/meta", { model: "gpt-4.1", model_type: "text" });
  await page.getByRole("button", { name: "Manage mapping", exact: true }).click();
  await dialog.getByLabel("Map to standard model").selectOption("gpt-4.1");
  await saveDraft();
  await page.getByRole("button", { name: "Manage groups", exact: true }).click();
  await dialog.locator('[data-group-id="default"] input').check();
  await saveDraft();
  await page.getByRole("button",{name:"Gateway publication preview",exact:true}).click();
  await page.getByLabel("Source to bind").selectOption("supplier");
  assert.equal(
    await page.getByLabel("Source to bind").inputValue(),
    "supplier",
  );
  await page
    .getByRole("button", { name: "Select gateway and preview" })
    .click();
  assert.equal(
    await page.getByLabel("Gateway channel: supplier").inputValue(),
    "",
  );
  assert.equal((await api("GET", "/api/resource/publication-state")).total, 0);
  await panel
    .getByLabel("Search platform channels", { exact: true })
    .fill(gateway.name);
  const gatewayRow = panel.locator(`[data-platform-channel="${gateway.id}"]`);
  const publication = page.locator("#gateway-publication");
  await publication
    .getByLabel("Gateway channel: supplier", { exact: true })
    .selectOption(String(gateway.id));
  const expectState = async (label) => {
    const tab=page.getByRole("button",{name:"Gateway publication preview",exact:true});
    if(await tab.getAttribute("aria-pressed")!=="true")await tab.click();
    await gatewayRow.getByText(label, { exact: true }).waitFor();
    const current = (await api("GET", "/api/channel")).find(
      (channel) => channel.id === gateway.id,
    );
    assert.equal(
      current.resource_state.state,
      label === "Enabled" ? "enabled" : "closed",
    );
  };
  const publish = async () => {
    const tab=page.getByRole("button",{name:"Gateway publication preview",exact:true});
    if(await tab.getAttribute("aria-pressed")!=="true")await tab.click();
    await publication
      .getByRole("button", { name: "Generate server preview", exact: true })
      .click();
    await publication
      .getByRole("button", { name: "Publish this review", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Confirm publication", exact: true })
      .click();
    await dialog.waitFor({ state: "hidden" });
    await expectState("Enabled");
  };
  const changeBinding = async (operation) => {
    const label = operation === "revoke" ? "Revoke routes" : "Release binding";
    await publication
      .getByRole("button", { name: `${label}: ${gateway.id}`, exact: true })
      .click();
    await dialog
      .getByRole("button", {
        name:
          operation === "revoke"
            ? "Confirm route revocation"
            : "Release and restore routing",
        exact: true,
      })
      .click();
    await dialog.waitFor({ state: "hidden" });
    await expectState(operation === "release" ? "Enabled" : "Closed");
  };
  const placement = async (enabled) => {
    await page.getByRole("button",{name:"Inventory",exact:true}).click();
    await page
      .locator('[data-resource-id="resource"]')
      .getByRole("button", { name: "Manage groups", exact: true })
      .click();
    await dialog
      .locator('[data-group-id="default"] input')
      .setChecked(enabled);
    await dialog
      .getByRole("button", { name: "Review changes", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Confirm save", exact: true })
      .click();
    await dialog.waitFor({ state: "hidden" });
  };
  await publish();
  await page.waitForFunction(
    (id) =>
      document.activeElement?.getAttribute("data-binding-gateway") ===
      String(id),
    gateway.id,
  );
  await placement(false);
  await expectState("Closed");
  await placement(true);
  await publish();
  await page.getByRole("button",{name:"Inventory",exact:true}).click();
  await api("PUT", "/api/resource", {
    expected_revision: (await api("GET", "/api/resource")).revision,
    snapshot: {
      ...snapshot,
      sequence: 2,
      publishedAt: new Date().toISOString(),
      instances: [{ ...snapshot.instances[0], contextLength: 64000 }],
    },
  });
  await page.getByRole("button", { name: "Gateway publication preview", exact: true }).click();
  await page.getByRole("button", { name: "Refresh publication context", exact: true }).first().click();
  await panel.getByRole("button", { name: "Refresh channels", exact: true }).click();
  await expectState("Closed");
  await publish();
  // An uncertain response must still trigger a read of the committed server state.
  await page.route(`**/api/resource/bindings/${gateway.id}`, async (route) => {
    // Preserve the browser's same-origin context when Playwright forwards the request.
    const response = await route.fetch({
      headers: {
        ...(await route.request().allHeaders()),
        "sec-fetch-site": "same-origin",
      },
    });
    assert.equal(response.status(), 200, await response.text());
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: '{"success":false,"message":"Fixture response lost"}',
    });
  });
  await publication
    .getByRole("button", { name: `Release binding: ${gateway.id}`, exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Release and restore routing", exact: true })
    .click();
  await dialog.getByRole("alert").waitFor();
  await gatewayRow.getByText("Enabled",{exact:true}).waitFor();
  await page.unroute(`**/api/resource/bindings/${gateway.id}`);
  await dialog.getByText("Close", { exact: true }).click();
  await publish();
  await changeBinding("release");
  console.log(
    "Platform channel state checks passed: publication, revocation, placement changes, snapshot changes, uncertain response and binding release refresh the mounted list without a manual refresh.",
  );
  await panel.getByLabel("Search platform channels", { exact: true }).fill("");
  if (!process.argv.includes("--state-only")) {
    const bindingsPanel = page.getByRole("region", {
      name: "Persistent gateway bindings",
      exact: true,
    });
    await bindingsPanel
      .getByText("Affinity diagnostics (since replica start)", { exact: true })
      .click();
    await bindingsPanel
      .getByText("Missing session key: 0", { exact: true })
      .waitFor();
    const [cacheResponse] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/option/routing_affinity_cache" &&
          r.ok(),
      ),
      bindingsPanel
        .getByRole("button", { name: "Refresh binding state", exact: true })
        .click(),
    ]);
    const { data: sample } = await cacheResponse.json();
    await bindingsPanel.getByText(sample.instance, { exact: true }).waitFor();
    await bindingsPanel
      .locator(`time[datetime="${new Date(sample.observed_at).toISOString()}"]`)
      .waitFor();
    await bindingsPanel.getByText(/Default TTL \(seconds\): 300/).waitFor();
    const openGlobal = () =>
      bindingsPanel
        .getByRole("button", { name: "Edit global configuration", exact: true })
        .click();
    const saveAffinity = () =>
      dialog
        .getByRole("button", { name: "Save configuration", exact: true })
        .click();
    await openGlobal();
    const ttl = dialog.getByLabel("Default TTL (seconds)", { exact: true });
    const cooldown = dialog.getByLabel("Failure cooldown (seconds)", {
      exact: true,
    });
    await ttl.waitFor();
    assert.equal(await dialog.getByRole("row").count(), 6);
    await cooldown.fill("601");
    await dialog.getByRole("alert").filter({ hasText: "600" }).waitFor();
    assert.ok(
      await dialog
        .getByRole("button", { name: "Save configuration" })
        .isDisabled(),
    );
    await cooldown.fill("45");
    await ttl.fill("360");
    await api("PUT", "/api/option", {
      key: "routing_affinity_ttl_seconds",
      value: "420",
    });
    await saveAffinity();
    await dialog
      .getByRole("alert")
      .filter({ hasText: "Configuration changed" })
      .waitFor();
    assert.equal(await ttl.inputValue(), "360");
    assert.equal(await cooldown.inputValue(), "45");
    await dialog.getByRole("button", { name: "Reload configuration" }).click();
    await page.waitForFunction(
      () =>
        document.querySelector("#affinity-field-ttl_seconds")?.value === "420",
    );
    assert.equal(await cooldown.inputValue(), "30");
    await ttl.fill("360");
    await cooldown.fill("45");
    await page.setViewportSize({ width: 320, height: 720 });
    assert.ok(
      await dialog
        .getByRole("table")
        .evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
    );
    await page.screenshot({
      path: path.join(temp, "affinity-global-mobile.png"),
    });
    await saveAffinity();
    await dialog.waitFor({ state: "hidden" });
    await bindingsPanel.getByText(/Default TTL \(seconds\): 360/).waitFor();
    await bindingsPanel.getByText(/Failure cooldown \(seconds\): 45/).waitFor();
    const openRules = () =>
      bindingsPanel
        .getByRole("button", { name: "Manage affinity rules", exact: true })
        .click();
    await openRules();
    for (const [name, source] of [
      ["by-header", "request_header"],
      ["by-json", "gjson"],
    ]) {
      await dialog
        .getByRole("button", { name: "Add rule", exact: true })
        .click();
      await dialog.getByLabel("Rule name", { exact: true }).fill(name);
      await dialog
        .getByLabel("Model patterns (one per line)", { exact: true })
        .fill("^gpt");
      await dialog.getByLabel(/Source type/).selectOption(source);
      await dialog
        .getByLabel(source === "gjson" ? "Field path" : "Header name", {
          exact: true,
        })
        .fill(source === "gjson" ? "metadata.session" : "X-Session");
      if (source === "request_header") {
        await dialog.getByRole("button", { name: "Add source" }).click();
        await dialog.getByLabel(/2\. Source type/).selectOption("context_int");
      }
    }
    await dialog.getByRole("button", { name: "Move up", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const editorBounds = await dialog.boundingBox();
    assert.ok(
      editorBounds &&
        editorBounds.x >= 0 &&
        editorBounds.x + editorBounds.width <= 391,
    );
    await page.screenshot({
      path: path.join(temp, "affinity-rules-mobile.png"),
    });
    await saveAffinity();
    await dialog.waitFor({ state: "hidden" });
    await bindingsPanel
      .getByRole("button", { name: "Edit rule: by-header", exact: true })
      .click();
    const ruleName = dialog.getByLabel("Rule name", { exact: true });
    assert.equal(await ruleName.inputValue(), "by-header");
    await ruleName.fill("by-header-updated");
    await saveAffinity();
    await dialog.waitFor({ state: "hidden" });
    await openRules();
    await dialog.getByLabel("Rule order").waitFor();
    assert.deepEqual(
      await dialog.getByLabel("Rule order").locator("option").allTextContents(),
      ["1. by-json", "2. by-header-updated"],
    );
    await dialog.getByRole("button", { name: "Remove rule" }).click();
    await saveAffinity();
    await dialog.waitFor({ state: "hidden" });
    const storedRules = (await api("GET", "/api/option")).find(
      (o) => o.key === "routing_affinity_rules",
    );
    assert.deepEqual(
      JSON.parse(storedRules.value).map((r) => r.name),
      ["by-header-updated"],
    );
    assert.deepEqual(JSON.parse(storedRules.value)[0].key_sources, [
      { type: "request_header", key: "X-Session" },
      { type: "context_int", key: "token_id" },
    ]);
    assert.equal(
      await page
        .getByRole("heading", { name: "Gateway affinity cache", exact: true })
        .count(),
      0,
    );
    const cachePath = "**/api/option/routing_affinity_cache";
    await page.route(cachePath, (route) =>
      route.request().method() === "DELETE"
        ? route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          })
        : route.fulfill({
            json: {
              success: true,
              data: {
                enabled: true,
                instance: "test-replica",
                total: 1,
                by_rule_name: { sample: 1 },
                rules: 1,
              },
            },
          }),
    );
    await page.reload();
    const detailPath = "**/api/option/routing_affinity_cache?*";
    await page.route(detailPath, (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            instance: "test-replica",
            observed_at: 5000,
            total: 1,
            entries: [{ channel_id: String(gateway.id), expires_at: 7000 }],
          },
        },
      }),
    );
    await bindingsPanel
      .getByRole("button", { name: "View affinity details" })
      .click();
    await dialog
      .getByText(`#${gateway.id} · ${gateway.name}`, { exact: true })
      .waitFor();
    await dialog
      .getByText("Entries expired or were removed. Refresh to check.")
      .waitFor();
    await dialog
      .getByRole("button", { name: "Close", exact: true })
      .last()
      .click();
    await page.unroute(detailPath);
    await bindingsPanel
      .getByRole("button", { name: "Edit rule: sample", exact: true })
      .click();
    await dialog
      .getByRole("alert")
      .filter({ hasText: "renamed or removed" })
      .waitFor();
    assert.ok(
      await dialog
        .getByRole("button", { name: "Save configuration" })
        .isDisabled(),
    );
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await bindingsPanel
      .getByRole("button", { name: "Clear all rule bindings on this replica" })
      .click();
    await bindingsPanel
      .getByRole("alert")
      .filter({ hasText: "The clear was not confirmed" })
      .waitFor();
    await page.unroute(cachePath);
    for (const lang of ["en", "zh", "ar"]) {
      await page.evaluate(
        (language) => localStorage.setItem("xy-language", language),
        lang,
      );
      await page.reload();
      await panel.locator("[data-platform-channel]").first().waitFor();
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await panel.scrollIntoViewIfNeeded();
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          `${lang}/${width} page overflow`,
        );
        await panel.locator(".rp-table").focus();
        assert.equal(
          await panel
            .locator(".rp-table")
            .evaluate((element) => element === document.activeElement),
          true,
        );
        await page.screenshot({
          path: path.join(temp, `platform-${lang}-${width}.png`),
        });
        for (const [index, header] of (
          await page.locator("#gateway-bindings > header").all()
        ).entries()) {
          await header.screenshot({
            path: path.join(
              temp,
              `binding-actions-${index}-${lang}-${width}.png`,
            ),
          });
        }
      }
    }
    await page.evaluate(
      () => (document.documentElement.dataset.theme = "dark"),
    );
    await page.screenshot({ path: path.join(temp, "platform-dark.png") });
    const accessibility = await new AxeBuilder({ page })
      .include("#platform-channels")
      .analyze();
    assert.deepEqual(
      accessibility.violations.map((entry) => entry.id),
      [],
    );
    await api("POST", "/api/user/logout");
    await page.reload();
    await page.waitForURL((url) => url.pathname === "/login");
    assert.equal(await page.locator("#platform-channels").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      `Platform channel checks passed: empty inventory, 21 real channels, pagination, search, disabled status, refresh/error recovery, management link, three languages, narrow screens, keyboard focus, dark theme, accessibility and logout. Screenshots: ${temp}`,
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await vite?.close();
  backend?.kill();
}

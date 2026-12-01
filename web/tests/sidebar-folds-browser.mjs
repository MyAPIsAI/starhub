import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import net from "node:net";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.addInitScript(() => localStorage.setItem("xy-language", "en"));
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) =>
      new URL(route.request().url()).pathname === "/api/user/self"
        ? route.fulfill({
            json: {
              success: true,
              data: {
                id: 1,
                username: "fixture",
                role: 100,
                status: 1,
                group: "default",
              },
            },
          })
        : route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          }),
  );
  const base = `http://127.0.0.1:${port}`;
  await page.goto(base + "/console/system");
  const group = (id) => page.locator(`[data-nav-group=${id}] > button`);
  const workspace = page.locator(".workspace-nav-section > button").first();
  await expect(workspace).toHaveAttribute("aria-expanded", "false");
  await workspace.click();
  await expect(page.locator("[data-nav-item=keys]")).toBeVisible();
  await group("models").click();
  await page.locator("[data-nav-item=models]").click();
  await page.waitForURL(base + "/console/system/models");
  await page.locator('[data-console-section="model-pricing"]').waitFor();
  await expect(group("models")).toHaveAttribute("aria-expanded", "true");
  await expect(group("business")).toHaveAttribute("aria-expanded", "true");
  await group("models").click();
  await expect(group("models")).toHaveAttribute("aria-expanded", "false");
  await page.locator("[data-nav-item=analytics]").click();
  await page.waitForURL(base + "/console/system");
  await page.locator('[data-admin-tab="analytics"]').waitFor();
  await expect(group("models")).toHaveAttribute("aria-expanded", "false");
  await group("system").click();
  await page.locator("[data-nav-item=audit]").click();
  await page.waitForURL(base + "/console/system/audit");
  await page.locator('[data-admin-tab="audit"]').waitFor();
  await expect(group("system")).toHaveAttribute("aria-expanded", "true");
  const geometry = await page
    .locator("[data-nav-item=audit]")
    .evaluate((element) => ({
      item: element.getBoundingClientRect().toJSON(),
      nav: element.closest("nav").getBoundingClientRect().toJSON(),
    }));
  assert.ok(
    geometry.item.top >= geometry.nav.top &&
      geometry.item.bottom <= geometry.nav.bottom,
  );
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.reload();
  await expect(group("system")).toHaveAttribute("aria-expanded", "true");
  console.log("PASS folds, preserved groups, deep links and internal scroll");
} finally {
  await browser?.close();
  await server.close();
}

import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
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
  await mkdir("test-results/sidebar-alignment", { recursive: true });
  const base = `http://127.0.0.1:${port}`;
  const roles = process.env.TEST_ROLES?.split(",").map(Number) ?? [
    1, 5, 10, 100,
  ];
  const languages = process.env.TEST_LANGUAGES?.split(",") ?? [
    "zh",
    "en",
    "ar",
    "ko",
  ];
  for (const role of roles)
    for (const language of languages)
      for (const width of process.env.TEST_WIDTHS?.split(",").map(Number) ?? [
        1920, 390,
      ]) {
        const context = await browser.newContext({
          viewport: { width, height: 911 },
          reducedMotion: "reduce",
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        let statusFailure = false;
        await page.addInitScript(
          ({ language, width }) => {
            localStorage.setItem("xy-language", language);
            localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
          },
          { language, width },
        );
        await page.route(
          (url) => url.pathname.startsWith("/api/"),
          (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path === "/api/user/self")
              return route.fulfill({
                json: {
                  success: true,
                  data: {
                    id: 1,
                    username: "fixture",
                    role,
                    status: 1,
                    group: "default",
                  },
                },
              });
            if (path === "/api/status/overview" && !statusFailure)
              return route.fulfill({
                json: {
                  success: true,
                  data: {
                    generated_at: 1796000000,
                    window_start: 1795900000,
                    window_end: 1796000000,
                    history_start: "2026-11-01",
                    timezone: "UTC",
                    state: "degraded",
                    models: [],
                  },
                },
              });
            if (path === "/api/token")
              return route.fulfill({ json: { success: true, data: [] } });
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          },
        );
        await page.goto(base + "/console/keys");
        await page.locator(".myapis-workspace").waitFor();
        if (width === 390) await page.locator(".xy-menu-toggle").click();
        for (const id of [
          "overview",
          "keys",
          "playground",
          "usage",
          "quality",
          "billing",
          "account",
          "catalog",
          "docs",
          "status",
        ])
          assert.equal(await page.locator(`[data-nav-item=${id}]`).count(), 1);
        assert.equal(
          await page.locator("[data-administration-entry]").count(),
          role === 10 || role === 100 ? 1 : 0,
        );
        assert.equal(
          await page.locator('.xy-sidebar-nav a[href="/finance"]').count(),
          role === 5 ? 1 : 0,
        );
        await expect(page.locator(".workspace-status-dot")).toHaveAttribute(
          "data-state",
          "degraded",
        );
        if (width === 390) {
          await expect(page.locator(".xy-sidebar")).toHaveAttribute(
            "aria-modal",
            "true",
          );
          assert.equal(
            await page
              .locator(".xy-workspace-body")
              .evaluate((element) => element.inert),
            true,
          );
          const focusable = page
            .locator(".xy-sidebar")
            .locator("a:visible, button:visible");
          await focusable.last().focus();
          await page.keyboard.press("Tab");
          await expect(focusable.first()).toBeFocused();
          await page.keyboard.press("Shift+Tab");
          await expect(focusable.last()).toBeFocused();
          await page.keyboard.press("Escape");
          await expect(page.locator(".xy-menu-toggle")).toBeFocused();
          assert.equal(
            await page
              .locator(".xy-workspace-body")
              .evaluate((element) => element.inert),
            false,
          );
        } else {
          assert.equal(
            await page
              .locator(".xy-sidebar")
              .evaluate((element) => element.getBoundingClientRect().width),
            224,
          );
          await page.locator(".xy-sidebar-collapse").click();
          await expect(page.locator(".myapis-workspace")).toHaveAttribute(
            "data-sidebar-collapsed",
            "true",
          );
          await expect(page.locator(".xy-sidebar-expand")).toBeFocused();
          assert.equal(
            await page
              .locator(".xy-sidebar")
              .evaluate((element) => element.getBoundingClientRect().width),
            60,
          );
          assert.ok(
            await page
              .locator("[data-nav-item=keys]")
              .getAttribute("aria-label"),
          );
          if (role === 5 && language === "en") {
            await expect(
              page.locator('.xy-sidebar-nav a[href="/finance"]'),
            ).toHaveAccessibleName("Finance overview");
            const scan = await new AxeBuilder({ page })
              .include(".xy-sidebar")
              .withTags(["wcag2a", "wcag2aa"])
              .analyze();
            assert.deepEqual(
              scan.violations.map((item) => ({
                id: item.id,
                nodes: item.nodes.map((node) => node.failureSummary),
              })),
              [],
            );
          }
          await page.reload();
          await expect(page.locator(".myapis-workspace")).toHaveAttribute(
            "data-sidebar-collapsed",
            "true",
          );
          await page.locator(".xy-sidebar-expand").click();
          await expect(page.locator(".xy-sidebar-collapse")).toBeFocused();
        }
        await page.goto(base + "/console/system/audit");
        if (role === 1 || role === 5) {
          await page.waitForURL(base + "/console");
        } else {
          await page.locator("[data-admin-tab=audit]").waitFor();
          if (width === 390) await page.locator(".xy-menu-toggle").click();
          await expect(
            page.locator("[data-nav-group=system] > button"),
          ).toHaveAttribute("aria-expanded", "true");
          assert.equal(
            await page.locator(".xy-sidebar-nav a[aria-current=page]").count(),
            1,
          );
          await expect(
            page.locator("[data-administration-entry]"),
          ).toHaveAttribute("aria-current", "location");
          assert.equal(
            await page.locator("[data-nav-item=gateway]").count(),
            role === 100 ? 1 : 0,
          );
          const stripe = await page
            .locator("[data-nav-item=audit]")
            .evaluate(
              (element) =>
                getComputedStyle(element, "::before").insetInlineStart,
            );
          assert.equal(stripe, "0px");
          while (
            await page
              .locator(".workspace-group-toggle[aria-expanded=false]")
              .count()
          )
            await page
              .locator(".workspace-group-toggle[aria-expanded=false]")
              .first()
              .click();
          await page
            .locator(".xy-sidebar-nav")
            .evaluate((element) => (element.scrollTop = 0));
          await page.screenshot({
            path: `test-results/sidebar-alignment/${role}-${language}-${width}-top.png`,
          });
          await page
            .locator(".xy-sidebar-nav")
            .evaluate((element) => (element.scrollTop = element.scrollHeight));
          await page.screenshot({
            path: `test-results/sidebar-alignment/${role}-${language}-${width}-bottom.png`,
          });
          const fixed = await page
            .locator(".xy-sidebar")
            .evaluate((element) => ({
              nav: element
                .querySelector("nav")
                .getBoundingClientRect()
                .toJSON(),
              brand: element
                .querySelector(".xy-sidebar-brand")
                .getBoundingClientRect()
                .toJSON(),
              footer: element
                .querySelector(".xy-sidebar-bottom")
                .getBoundingClientRect()
                .toJSON(),
            }));
          assert.equal(fixed.brand.height, 64);
          assert.ok(fixed.footer.top >= fixed.nav.bottom - 1);
          if (role === 100 && language === "ar" && width === 390) {
            const scan = await new AxeBuilder({ page })
              .include(".xy-sidebar")
              .withTags(["wcag2a", "wcag2aa"])
              .analyze();
            assert.deepEqual(
              scan.violations.map((item) => ({
                id: item.id,
                nodes: item.nodes.map((node) => ({
                  target: node.target,
                  summary: node.failureSummary,
                })),
              })),
              [],
            );
          }
          if (role === 100 && language === "en" && width === 1920) {
            await page.locator(".xy-sidebar-collapse").click();
            await page.screenshot({
              path: "test-results/sidebar-alignment/collapsed.png",
            });
            const scan = await new AxeBuilder({ page })
              .include(".xy-sidebar")
              .withTags(["wcag2a", "wcag2aa"])
              .analyze();
            assert.deepEqual(
              scan.violations.map((item) => ({
                id: item.id,
                nodes: item.nodes.map((node) => ({
                  target: node.target,
                  summary: node.failureSummary,
                })),
              })),
              [],
            );
            await page.setViewportSize({ width: 800, height: 911 });
            await page.locator(".xy-menu-toggle").click();
            assert.equal(
              await page
                .locator(".xy-sidebar")
                .evaluate((element) => element.getBoundingClientRect().width),
              280,
            );
            await page.setViewportSize({ width: 1920, height: 911 });
            await expect(page.locator(".xy-menu-toggle")).not.toBeVisible();
            assert.equal(
              await page
                .locator(".xy-workspace-body")
                .evaluate((element) => element.inert),
              false,
            );
            await page.locator(".xy-sidebar-expand").click();
          }
        }
        if (role === 100 && language === "en" && width === 1920) {
          statusFailure = true;
          await page.reload();
          await expect(page.locator(".workspace-status-dot")).toHaveAttribute(
            "data-state",
            "unknown",
          );
        }
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        assert.deepEqual(errors, []);
        console.log(
          `PASS sidebar role=${role} language=${language} width=${width}`,
        );
        await context.close();
      }
} finally {
  await browser?.close();
  await server.close();
}

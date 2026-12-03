import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";

const expect = baseExpect.configure({ timeout: 15000 });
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
  await mkdir("test-results/account-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      const errors = [],
        mutations = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let mode = "normal";
      const now = Math.floor(Date.now() / 1000);
      await page.route("**/api/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (request.method() !== "GET") mutations.push(path);
        if (
          (mode === "profile-error" && path === "/api/user/profile-state") ||
          (mode === "history-error" && path === "/api/user/security-state") ||
          (mode === "closure-error" &&
            path === "/api/user/deactivation-state") ||
          (mode === "sessions-error" && path === "/api/user/session-state")
        ) {
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        }
        let data;
        if (path === "/api/user/self")
          data = {
            id: 7,
            username: "profile_fixture",
            role: 1,
            status: 1,
            group: "default",
            language,
          };
        else if (path === "/api/user/profile-state")
          data = {
            schema: "profile_state_v1",
            guarded_updates: true,
            user: {
              id: 7,
              username: "profile_fixture",
              email: "owner@example.test",
              role: 1,
              status: 1,
              created_at: 1735689600,
            },
          };
        else if (path === "/api/user/session-state")
          data = {
            schema: "session_state_v1",
            guarded_management: true,
            user_id: 7,
            sessions: [
              {
                created_at: now - 60,
                expires_at: now + 3600,
                is_current: true,
              },
              {
                created_at: now - 120,
                expires_at: now + 3600,
                is_current: false,
              },
            ],
          };
        else if (path === "/api/user/security-state")
          data = {
            schema: "security_state_v1",
            history_scope: "guarded_profile_changes_v1",
            user_id: 7,
            events:
              mode === "empty-history"
                ? []
                : [
                    { id: 3, action: "password_changed", created_at: now - 60 },
                    { id: 2, action: "email_changed", created_at: now - 120 },
                    { id: 1, action: "phone_bound", created_at: now - 180 },
                  ],
          };
        else if (path === "/api/user/deactivation-state")
          data = {
            schema: "deactivation_state_v1",
            policy: "dust_below_cent_v1",
            guarded_deactivation: mode !== "closure-unsupported",
            user_id: mode === "foreign-closure" ? 8 : 7,
            account_revision: "a".repeat(64),
            wallet_balance_nano:
              mode === "closure-dust"
                ? "1"
                : ["closure-ready", "closure-api"].includes(mode)
                  ? "0"
                  : "128400000000",
            pending_recharges: 0,
            last_active_root: false,
            requires_dust_acknowledgement: mode === "closure-dust",
            dust_limit_nano: "10000000",
            ...(mode === "closure-api"
              ? { api_available_nano: "1", api_reserved_nano: "0" }
              : {}),
            blocked_reasons: ["closure-dust", "closure-ready"].includes(mode)
              ? []
              : [
                  mode === "closure-api"
                    ? "api_funds_require_resolution"
                    : "balance_requires_resolution",
                ],
          };
        else if (path === "/api/user/phone")
          data = {
            user_id: mode === "foreign-phone" ? 8 : 7,
            bound: true,
            masked_phone:
              mode === "foreign-phone"
                ? "foreign-phone-marker"
                : "+86 138****0000",
          };
        else if (path === "/api/public/region")
          data = {
            id: "fixture",
            revision: 1,
            default_language: language,
            supported_languages: ["zh", "en", "ar", "ko"],
            feature_flags: {},
            phone_login_enabled: false,
            registration_enabled: false,
            legal_version: "fixture",
            timezone: "UTC",
            country_code: "+86",
          };
        else if (path === "/api/wallet/v2")
          data = {
            schema: "wallet_v2",
            user_id: 7,
            amount_unit: "usd_nano",
            balance_nano: "0",
            reserved_nano: "0",
            total_nano: "0",
            spent_nano: "0",
            revision: 1,
            api_quota_linked: true,
            simulation_conversion_available: false,
          };
        else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        return route.fulfill({ json: { success: true, data } });
      });
      const url = `http://127.0.0.1:${port}/console/account?tab=profile&keep=fixture`;
      await page.goto(url);
      await expect(page.locator("#account-id")).toHaveValue("7");
      await expect(page.locator("#profile-phone")).toHaveValue(
        "+86 138****0000",
      );
      await expect(page.locator("#profile-email")).toHaveValue(
        "ow***@example.test",
      );
      await expect(
        page.locator(".ac-security-shortcut bdi").nth(1),
      ).toHaveAttribute("dir", "ltr");
      await expect(page.locator(".ac-identity-grid > div")).toHaveCount(7);
      await expect(page.locator(".ac-sidebar .ac-events li")).toHaveCount(3);
      const profile = await page.locator(".ac-profile").boundingBox();
      const sidebar = await page.locator(".ac-sidebar").boundingBox();
      if (width === 1920) {
        assert.ok(profile.height >= 580, `Profile height: ${profile.height}`);
        assert.ok(sidebar.height >= 700, `Sidebar height: ${sidebar.height}`);
        assert.equal(Math.round(profile.y), Math.round(sidebar.y));
        assert.ok(
          Math.abs(profile.y + profile.height - sidebar.y - sidebar.height) <=
            1,
        );
        if (language === "ar") assert.ok(sidebar.x < profile.x);
        else assert.ok(sidebar.x > profile.x);
      } else assert.ok(sidebar.y >= profile.y + profile.height);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `test-results/account-layout/${language}-${width}.png`,
        fullPage: true,
      });
      const axe = await new AxeBuilder({ page })
        .include(".account-center")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((violation) =>
          ["serious", "critical"].includes(violation.impact),
        ),
        [],
      );
      await page.locator(".ac-id button").focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".ac-notice")).toBeVisible();
      await page.locator(".ac-account-identity > .button").click();
      await expect(page).toHaveURL(/tab=security/);
      await expect(page.locator(".ac-close")).toHaveCount(0);
      await page.screenshot({
        path: `test-results/account-layout/security-${language}-${width}.png`,
        fullPage: true,
      });
      if (width === 1920) {
        const security = await page
          .locator('[data-account-panel="security"] > .ac-card')
          .boundingBox();
        const sidebar = await page.locator(".ac-sidebar").boundingBox();
        assert.ok(
          Math.abs(security.y + security.height - sidebar.y - sidebar.height) <=
            1,
        );
      }
      assert.ok(new URL(page.url()).searchParams.get("keep") === "fixture");
      await page.locator('[data-account-action="password"]').focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.locator(".ac-device-shortcut").click();
      await expect(page).toHaveURL(/tab=devices/);
      await expect(page.locator(".ac-devices .ac-device")).toHaveCount(2);
      await page.screenshot({
        path: `test-results/account-layout/devices-${language}-${width}.png`,
        fullPage: true,
      });
      if (width === 1920) {
        const devices = await page
          .locator('[data-account-panel="devices"] > .ac-card')
          .boundingBox();
        const sidebar = await page.locator(".ac-sidebar").boundingBox();
        assert.ok(
          devices.height < sidebar.height / 2,
          `Devices must fit their rows: ${devices.height} versus sidebar ${sidebar.height}`,
        );
        assert.equal(Math.round(devices.y), Math.round(sidebar.y));
      }
      await expect(page.locator('.ac-devices-heading > .button')).toBeEnabled();
      await page.locator('.ac-account-header a[href*="tab=close"]').focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/tab=close/);
      assert.equal(new URL(page.url()).searchParams.get("keep"), "fixture");
      await expect(page.locator(".ac-closure-balances dd")).toHaveText(
        "$128.400000000",
      );
      await expect(page.locator(".ac-closure-warning")).toBeVisible();
      await expect(page.locator(".ac-closure .button-danger")).toHaveCount(0);
      const closure = await page.locator(".ac-closure").boundingBox();
      const closureSidebar = await page.locator(".ac-sidebar").boundingBox();
      if (width === 1920) {
        assert.equal(Math.round(closure.y), Math.round(closureSidebar.y));
        assert.ok(
          Math.abs(
            closure.y +
              closure.height -
              closureSidebar.y -
              closureSidebar.height,
          ) <= 1,
        );
      } else assert.ok(closureSidebar.y >= closure.y + closure.height);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `test-results/account-layout/closure-${language}-${width}.png`,
        fullPage: true,
      });
      const closureAxe = await new AxeBuilder({ page })
        .include(".account-center")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        closureAxe.violations.filter((violation) =>
          ["serious", "critical"].includes(violation.impact),
        ),
        [],
      );
      for (const closureMode of [
        "closure-error",
        "foreign-closure",
        "closure-unsupported",
      ]) {
        mode = closureMode;
        await page.goto(url.replace("tab=profile", "tab=close"));
        await expect(page.locator(".ac-closure [role=alert]")).toBeVisible();
        await expect(page.locator(".ac-closure .button-danger")).toHaveCount(0);
        if (mode !== "closure-unsupported")
          await expect(page.locator(".ac-closure-balances dd")).toHaveText("—");
      }
      mode = "closure-dust";
      await page.goto(url.replace("tab=profile", "tab=close"));
      await expect(page.locator(".ac-closure-balances dd")).toHaveText(
        "$0.000000001",
      );
      await page.locator(".ac-closure .button-danger").click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(
        page.getByRole("dialog").locator('input[type="checkbox"]'),
      ).not.toBeChecked();
      await expect(
        page.getByRole("dialog").locator(".button-danger"),
      ).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      mode = "closure-api";
      await page.goto(url.replace("tab=profile", "tab=close"));
      await expect(page.locator(".ac-closure-balances dd")).toHaveText([
        "$0.000000000",
        "$0.000000001",
        "$0.000000000",
      ]);
      await expect(page.locator(".ac-closure-warning")).toBeVisible();
      await expect(page.locator(".ac-closure .button-danger")).toHaveCount(0);
      mode = "closure-ready";
      await page.goto(url.replace("tab=profile", "tab=close"));
      await expect(page.locator(".ac-closure .button-danger")).toBeEnabled();
      mode = "closure-error";
      await page.locator(".ac-closure-actions .button-ghost").click();
      await expect(page.locator(".ac-closure [role=alert]")).toBeVisible();
      await expect(page.locator(".ac-closure-balances dd")).toHaveText("—");
      await expect(page.locator(".ac-closure .button-danger")).toHaveCount(0);
      mode = "normal";
      await page
        .locator(".ac-account-header .workspace-tabs a")
        .first()
        .click();
      await expect(page.locator(".ac-profile")).toBeVisible();
      mode = "profile-error";
      await page.goto(url);
      await expect(page.locator(".ac-profile [role=alert]")).toBeVisible();
      await expect(page.locator("#profile-email")).not.toHaveValue(
        "ow***@example.test",
      );
      await expect(page.locator(".ac-account-meta")).not.toContainText("2025");
      mode = "history-error";
      await page.goto(url);
      await expect(page.locator(".ac-sidebar [role=alert]")).toBeVisible();
      await expect(page.locator(".ac-sidebar .ac-events")).toHaveCount(0);
      mode = "foreign-phone";
      await page.goto(url);
      await expect(page.locator("#profile-phone")).not.toHaveValue(
        "foreign-phone-marker",
      );
      await expect(page.locator(".ac-security-summary")).not.toContainText(
        "foreign-phone-marker",
      );
      mode = "sessions-error";
      await page.goto(url);
      await expect(page.locator(".ac-device-shortcut")).not.toContainText("1 ");
      mode = "empty-history";
      await page.goto(url);
      await expect(
        page.locator(".ac-sidebar .ac-history-status"),
      ).toBeVisible();
      await expect(page.locator(".ac-sidebar .ac-events")).toHaveCount(0);
      assert.deepEqual(mutations, []);
      assert.deepEqual(errors, []);
      console.log(`PASS account layout ${language} ${width}`);
      await context.close();
    }
} finally {
  await browser?.close();
  await server.close();
}

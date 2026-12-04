import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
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
  await mkdir("test-results/key-cards", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 911 },
        reducedMotion: "reduce",
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      await page.clock.install({ time: new Date("2026-12-01T08:00:00Z") });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      const secret = "sk-" + "A".repeat(48);
      let tokenStatus = 1;
      let tokenRevision = "a".repeat(64);
      let unlockedUntil = 0,
        failKeys = false,
        foreignKeys = false,
        empty = false;
      const writes = [];
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const path = new URL(route.request().url()).pathname;
          let data;
          if (path === "/api/user/self")
            data = {
              id: 1,
              username: "fixture",
              role: 1,
              group: "default",
              status: 1,
              language,
            };
          else if (path === "/api/token/owned-choices")
            data = {
              schema: "owned_token_choices_v1",
              guarded_actions: true,
              user_id: 1,
              revision: "b".repeat(64),
              choices: ["default", "partner-custom"].map((group) => ({
                group,
                model: "fixture",
                protocols: ["OpenAI"],
              })),
              groups: ["default", "partner-custom"].map((group) => ({
                group,
                ratio: 1,
                state: "available",
              })),
            };
          else if (path === "/api/token/quota-regions")
            data = [{ id: "us", name: "UTC", timezone: "UTC" }];
          else if (path === "/api/token/owned") {
            if (failKeys)
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture unavailable" },
              });
            data = empty
              ? []
              : [1, 2, 3, 4, 5, 6, 7].map((id) => ({
                  id,
                  last_used_at: id === 2 ? 1793443200 : null,
                  user_id: foreignKeys ? 2 : 1,
                  name: `Fixture ${id}`,
                  key: `sk-fixture****000${id}`,
                  status: id === 1 ? tokenStatus : id === 3 ? 2 : 1,
                  group: id === 2 ? "partner-custom" : "default",
                  expired_time: id === 2 ? 1794000000 : -1,
                  remain_quota: 4500000,
                  used_quota: 500000,
                  remain_quota_nano: "9000000000",
                  used_quota_nano: "1000000000",
                  pending_quota_nano: "200000000",
                  unlimited_quota: id === 2,
                  quota_period: "never",
                  model_limits: "fixture",
                  allow_ips: "127.0.0.1",
                  created_at: 1,
                  management_schema: "owned_token_v1",
                  management_revision:
                    id === 1 ? tokenRevision : "a".repeat(64),
                }));
          } else if (path === "/api/token/1/unlock") {
            const body = route.request().postDataJSON();
            assert.equal(body.expected_user_id, 1);
            if (body.password !== "FixturePassword94725")
              return route.fulfill({
                status: 403,
                json: { success: false, message: "Invalid password" },
              });
            unlockedUntil = await page.evaluate(() => Date.now() + 300000);
            data = { verified: true, user_id: 1, token_id: 1 };
          } else if (path === "/api/token/1/reveal") {
            assert.equal(route.request().postDataJSON().expected_user_id, 1);
            if (unlockedUntil <= (await page.evaluate(() => Date.now())))
              return route.fulfill({
                status: 403,
                json: { success: false, message: "Verification required" },
              });
            data = {
              user_id: 1,
              token_id: 1,
              key: secret,
              expires_at: unlockedUntil,
            };
          } else if (path === "/api/token/owned-action") {
            const body = route.request().postDataJSON();
            writes.push(body);
            assert.equal(body.schema, "owned_token_action_v1");
            assert.equal(body.expected_user_id, 1);
            assert.equal(body.token_id, 1);
            assert.equal(body.action, "update");
            assert.equal(body.revision, tokenRevision);
            assert.equal(body.choices_revision, "b".repeat(64));
            tokenStatus = body.payload.status;
            tokenRevision = (tokenStatus === 2 ? "c" : "d").repeat(64);
            data = {
              schema: "owned_token_receipt_v1",
              user_id: 1,
              operation_id: body.operation_id,
              action: body.action,
              token_id: 1,
              revision: tokenRevision,
            };
          } else
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          return route.fulfill({ json: { success: true, data } });
        },
      );
      const row = (id) => page.locator(`[data-key-id="${id}"]`);
      const expectDisabledStatus = async (id) => {
        const badge = row(id).locator(".key-status-pill.is-disabled");
        await expect(badge).toBeVisible();
        await expect(badge).toHaveCSS(
          "color",
          width === 390 ? "rgb(148, 163, 184)" : "rgb(94, 107, 127)",
        );
        assert.ok((await badge.innerText()).trim().length > 0);
        await expect(badge.locator("svg")).toBeVisible();
        await expect(action(id, "debug")).toBeDisabled();
      };
      const action = (id, name) =>
        row(id).locator(`[data-key-action="${name}"]`);
      const close = async () => {
        await page.keyboard.press("Escape");
        await page.locator(".overlay").waitFor({ state: "hidden" });
      };
      const choose = async (id, name) => {
        await action(id, "more").click();
        await action(id, name).click();
      };
      await page.goto(`http://127.0.0.1:${port}/console/keys`);
      await row(1).waitFor();
      await expect(page.locator("[data-key-id]")).toHaveCount(7);
      assert.match(await page.locator(".key-count").innerText(), /7 \/ 200/);
      assert.match(
        await row(1).locator(".key-quota-values").innerText(),
        /1\.00/,
      );
      assert.match(
        await row(1).locator(".key-quota-values").innerText(),
        /10\.20/,
      );
      assert.ok(await action(2, "debug").isDisabled());
      assert.ok(await action(3, "debug").isDisabled());
      await expectDisabledStatus(3);
      assert.equal(await row(2).locator(".is-expired").count(), 1);
      assert.equal(await row(2).locator('[role="progressbar"]').count(), 0);
      const grid = await page.locator(".key-card-grid").boundingBox(),
        card = await row(1).boundingBox();
      assert.ok(Math.abs(grid.width - card.width) < 2);
      if (width === 1920) {
        assert.ok(
          Math.abs(card.x - (language === "ar" ? 118 : 342)) < 2,
          `card x ${card.x}`,
        );
        assert.ok(Math.abs(card.y - 234) < 3, `card y ${card.y}`);
        assert.ok(
          Math.abs(card.height - 175) < 3,
          `card height ${card.height}`,
        );
        const quotaRect = await row(1).locator(".key-list-quota").boundingBox();
        assert.ok(
          language === "ar"
            ? quotaRect.x < card.x + card.width / 2
            : quotaRect.x > card.x + card.width / 2,
        );
        assert.ok((await row(2).boundingBox()).y > card.y + card.height);
      }
      const noOverflow = () =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        );
      assert.ok(await noOverflow());
      await page.screenshot({
        path: `test-results/key-cards/${language}-${width}.png`,
      });
      const a11y = await new AxeBuilder({ page })
        .include(".key-manager")
        .analyze();
      assert.deepEqual(
        a11y.violations
          .filter((v) => ["serious", "critical"].includes(v.impact))
          .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
        [],
      );
      await page.locator(".key-group-filter").selectOption("partner-custom");
      await expect(page.locator("[data-key-id]")).toHaveCount(1);
      await page.locator(".key-status-filter").selectOption("active");
      await expect(page.locator("[data-key-id]")).toHaveCount(0);
      await page.locator('.key-list-empty[role="status"] button').click();
      await expect(page.locator("[data-key-id]")).toHaveCount(7);
      await page.locator(".key-sort summary").focus();
      await page.keyboard.press("Enter");
      await page.locator("[data-key-sort]").selectOption("last-used");
      await expect(page.locator("[data-key-id]").first()).toHaveAttribute(
        "data-key-id",
        "2",
      );
      await page.locator(".key-sort summary").click();
      await page.locator(".key-card-filters input").fill("Fixture 1");
      await expect(page.locator("[data-key-id]")).toHaveCount(1);
      await page.locator(".key-card-filters input").fill("");
      await action(1, "expand").focus();
      await page.keyboard.press("Enter");
      await expect(row(1).locator(".key-entry-extra")).toBeVisible();
      assert.match(
        await row(1).locator(".key-entry-extra").innerText(),
        /\$1\.00/,
      );
      assert.ok(await noOverflow());
      await action(1, "expand").click();
      await action(1, "more").focus();
      await page.keyboard.press("ArrowDown");
      await expect(action(1, "edit")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(action(1, "more")).toBeFocused();
      await action(2, "more").focus();
      await page.keyboard.press("ArrowDown");
      await expect(action(2, "edit")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(action(2, "reveal")).toBeFocused();
      assert.ok(await action(2, "connect").isDisabled());
      const menuRect = await page.getByRole("menu").boundingBox();
      assert.ok(menuRect.x >= 0 && menuRect.x + menuRect.width <= width);
      await page.keyboard.press("Escape");
      await choose(1, "edit");
      await page.locator("#edit-key-name").waitFor();
      assert.equal(await page.locator("#new-key-quota").inputValue(), "10.2");
      await close();
      await action(1, "usage").click();
      await page.locator("[data-key-detail]").waitFor();
      await close();
      for (const name of ["delete", "regenerate"]) {
        await choose(1, name);
        await page.locator(".overlay").waitFor();
        await close();
      }
      await choose(1, "connect");
      await page.waitForURL("**/console/connect?key=1");
      await page.goBack();
      await row(1).waitFor();
      await action(1, "debug").click();
      await page.waitForURL("**/console/playground?key=1");
      await page.goBack();
      await row(1).waitFor();
      await page.locator(".key-manager-header button").click();
      await page.locator("#new-key-name").fill("Form fixture");
      await page.locator("#native-key-period").selectOption("monthly");
      await page.locator("#native-key-quota-region").waitFor();
      assert.ok(
        await page
          .locator(".native-key-editor")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      await close();
      await action(1, "copy").click();
      await page.locator("#key-auth-password").fill("wrong-fixture-password");
      await page.getByRole("dialog").locator('button[type="submit"]').click();
      await page.locator("#key-auth-error").waitFor();
      assert.ok(!(await row(1).innerText()).includes(secret));
      await page.locator("#key-auth-password").fill("FixturePassword94725");
      await page.getByRole("dialog").locator('button[type="submit"]').click();
      await page.locator(".overlay").waitFor({ state: "hidden" });
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(secret);
      assert.ok(!(await row(1).innerText()).includes(secret));
      await choose(1, "reveal");
      await expect(row(1).locator(".key-list-credential code")).toHaveText(
        secret,
      );
      await page.clock.fastForward(301000);
      await expect(row(1).locator(".key-list-credential code")).not.toHaveText(
        secret,
      );
      await action(1, "copy").click();
      await page.locator("#key-auth-password").waitFor();
      await close();
      assert.deepEqual(writes, []);
      await choose(1, "toggle");
      await expect(action(1, "debug")).toBeDisabled();
      await expectDisabledStatus(1);
      await choose(1, "toggle");
      await expect(action(1, "debug")).toBeEnabled();
      await expect(row(1).locator(".key-status-pill.is-enabled")).toBeVisible();
      assert.deepEqual(
        writes.map((body) => body.payload.status),
        [2, 1],
      );
      failKeys = true;
      await page.reload();
      await page.locator(".key-list-empty h2").waitFor();
      assert.equal(await page.locator(".key-manager").count(), 0);
      failKeys = false;
      foreignKeys = true;
      await page.reload();
      await page.locator(".key-list-empty h2").waitFor();
      assert.equal(await page.locator(".key-manager").count(), 0);
      foreignKeys = false;
      empty = true;
      await page.reload();
      await page.locator(".key-manager .key-list-empty h2").waitFor();
      assert.match(await page.locator(".key-count").innerText(), /0 \/ 200/);
      assert.deepEqual(errors, []);
      console.log(
        `PASS key cards ${language} ${width}: layout, neutral disabled status, filters, keyboard, guarded secrets, actions, errors and ownership`,
      );
      await context.close();
    }
} finally {
  await browser?.close();
  await server.close();
}

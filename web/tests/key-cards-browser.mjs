import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const builtAssets = process.env.KEY_CARDS_BUILT_ASSETS === "1";
const assetRoot = resolve("dist");
const base = builtAssets
  ? "https://key-cards.test"
  : `http://127.0.0.1:${port}`;
const server = builtAssets
  ? null
  : await createServer({
      server: { host: "127.0.0.1", port, strictPort: true },
      logLevel: "error",
    });
let browser;
try {
  await server?.listen();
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
      if (builtAssets)
        await context.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== base) return route.abort();
          if (url.pathname.startsWith("/api/")) return route.fallback();
          const file = resolve(
            assetRoot,
            url.pathname.startsWith("/assets/")
              ? url.pathname.slice(1)
              : "index.html",
          );
          assert.ok(file.startsWith(assetRoot + sep));
          const types = {
            ".html": "text/html",
            ".js": "text/javascript",
            ".css": "text/css",
            ".woff2": "font/woff2",
            ".woff": "font/woff",
          };
          await route.fulfill({
            path: file,
            contentType: types[extname(file)] ?? "application/octet-stream",
          });
        });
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
      const expiredSecret = "sk-" + "C".repeat(48);
      const disabledSecret = "sk-" + "B".repeat(48);
      const credentials = { 1: secret, 2: expiredSecret, 3: disabledSecret };
      let tokenStatus = 1;
      let tokenRevision = "a".repeat(64);
      let failReveal = false;
      let failKeys = false,
        foreignKeys = false,
        empty = false;
      let keyCount = 7,
        failUsage = true,
        foreignUsage = false;
      const usageReads = new Set();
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
              : Array.from({ length: keyCount }, (_, i) => i + 1).map((id) => ({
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
                  remain_quota_nano:
                    id === 4 ? "800000000" : id === 5 ? "0" : "9000000000",
                  used_quota_nano:
                    id === 4
                      ? "9200000000"
                      : id === 5
                        ? "10200000000"
                        : "1000000000",
                  pending_quota_nano: id === 5 ? "0" : "200000000",
                  unlimited_quota: id === 2,
                  quota_period: "never",
                  model_limits: "fixture",
                  allow_ips: "127.0.0.1",
                  created_at: 1,
                  management_schema: "owned_token_v1",
                  management_revision:
                    id === 1 ? tokenRevision : "a".repeat(64),
                }));
          } else if (/^\/api\/token\/\d+\/usage$/.test(path)) {
            const id = Number(path.split("/")[3]);
            usageReads.add(id);
            if (id === 7 && failUsage)
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture usage unavailable" },
              });
            const amounts = [1, 2, 0, 4, 5, 0, 7];
            const spend = [1, 2, 0, 8, 1, 0, 7];
            data = {
              schema: "token_usage_v1",
              user_id: foreignUsage ? 2 : 1,
              token_id: id,
              observed_at: 1796112000,
              days: 30,
              current: {
                period: "never",
                timezone: "UTC",
                period_id: 0,
                start: 0,
                end: 0,
                used_quota: 500000,
                reserved_quota: 0,
                quota_limit: null,
                remaining_quota: null,
                lifetime_used_quota: 500000,
              },
              trend: Array.from({ length: 30 }, (_, i) => ({
                date: `2026-11-${String(i + 1).padStart(2, "0")}`,
                requests: id === 3 ? 0 : i < 23 ? 999 : amounts[i - 23],
                quota: 999,
                quota_nano:
                  id === 3
                    ? "0"
                    : String(
                        BigInt(i < 23 ? 999 : spend[i - 23]) * 10_000_000n,
                      ),
                unfunded_quota: 123,
                unfunded_quota_nano: "123000",
                prompt_tokens: 0,
                completion_tokens: 0,
                success_count: 0,
                failed_count: 0,
              })),
              models: [],
              periods: [],
              model_page: 1,
              model_total: 0,
              period_page: 1,
              period_total: 0,
              page_size: 20,
            };
          } else if (
            /^\/api\/token\/\d+\/(unlock|verify-password)$/.test(path)
          ) {
            assert.fail("Key reads must not request password verification");
          } else if (/^\/api\/token\/[123]\/reveal$/.test(path)) {
            const id = Number(path.split("/")[3]);
            assert.equal(route.request().postDataJSON().expected_user_id, 1);
            if (failReveal)
              return route.fulfill({
                status: 403,
                json: { success: false, message: "Key unavailable" },
              });
            data = {
              user_id: 1,
              token_id: id,
              key: credentials[id],
              expires_at: await page.evaluate(() => Date.now() + 300000),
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
      };
      const action = (id, name) =>
        ["more", "copy", "reveal", "usage", "quota", "status"].includes(name)
          ? row(id).locator(`[data-key-action="${name}"]`)
          : page.getByRole("menu").locator(`[data-key-action="${name}"]`);
      const close = async () => {
        await page.keyboard.press("Escape");
        await page.locator(".overlay").waitFor({ state: "hidden" });
      };
      const choose = async (id, name) => {
        if (name === "reveal") {
          await action(id, name).click();
          return;
        }
        if (name === "connect") {
          await choose(id, "details");
          await page.locator('[data-key-action="connect"]').click();
          return;
        }
        if (name === "toggle") {
          await row(id).getByRole("switch").click();
          await page
            .getByRole("alertdialog")
            .getByRole("button", {
              name: /确认变更|Confirm change|تأكيد التغيير/,
            })
            .click();
          return;
        }
        await action(id, "more").click();
        await action(id, name).click();
      };
      await page.goto(`${base}/console/keys`);
      await row(1).waitFor();
      if (process.env.KEY_PASSWORD_REMOVAL_ONLY === "1") {
        await page.waitForFunction(() => document.fonts.status === "loaded");
        await page.screenshot({
          path: `test-results/key-cards/password-removal-${language}-${width}.png`,
          fullPage: true,
        });
        await expectDisabledStatus(3);
        await expect(
          row(2).locator(".key-status-pill.is-expired"),
        ).toBeVisible();
        for (const id of [2, 3]) {
          const code = row(id).locator(".key-list-credential code");
          await action(id, "copy").click();
          await expect
            .poll(() => page.evaluate(() => navigator.clipboard.readText()))
            .toBe(credentials[id]);
          await expect(code).not.toHaveText(credentials[id]);
          await choose(id, "reveal");
          await expect(code).toHaveText(credentials[id]);
          await expect(page.locator('input[type="password"]')).toHaveCount(0);
        }
        await action(1, "copy").click();
        await expect
          .poll(() => page.evaluate(() => navigator.clipboard.readText()))
          .toBe(secret);
        await expect(page.locator('input[type="password"]')).toHaveCount(0);
        await expect(
          row(1).locator(".key-list-credential code"),
        ).not.toHaveText(secret);
        await choose(1, "reveal");
        await expect(row(1).locator(".key-list-credential code")).toHaveText(
          secret,
        );
        await page.clock.fastForward(301000);
        await expect(
          row(1).locator(".key-list-credential code"),
        ).not.toHaveText(secret);
        await action(1, "copy").click();
        await expect
          .poll(() => page.evaluate(() => navigator.clipboard.readText()))
          .toBe(secret);
        await expect(page.locator('input[type="password"]')).toHaveCount(0);
        await expect(
          row(1).locator(".key-list-credential code"),
        ).not.toHaveText(secret);
        failReveal = true;
        await choose(1, "reveal");
        await expect(page.locator(".key-task-error[role=alert]")).toBeVisible();
        await expect(page.locator('input[type="password"]')).toHaveCount(0);
        await expect(
          row(1).locator(".key-list-credential code"),
        ).not.toHaveText(secret);
        failReveal = false;
        await page.goto(`${base}/console/connect?key=1&model=fixture`);
        const credentialDetails = page.locator(
          ".access-config-fields + .access-details",
        );
        await credentialDetails.locator("summary").click();
        await expect(page.locator('input[type="password"]')).toHaveCount(0);
        await credentialDetails.locator("button").click();
        await expect(page.locator(".access-check input")).toBeChecked();
        assert.deepEqual(writes, []);
        assert.deepEqual(errors, []);
        console.log(
          `PASS direct key copy, reveal, expiry and connection ${language} ${width}`,
        );
        await context.close();
        continue;
      }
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
      await expectDisabledStatus(3);
      assert.equal(await row(2).locator(".is-expired").count(), 1);
      assert.equal(await row(2).locator('[role="progressbar"]').count(), 0);
      const grid = await page.locator(".key-list-table").boundingBox(),
        card = await row(1).boundingBox();
      assert.ok(Math.abs(grid.width - card.width) < 2);
      if (width === 1920) {
        assert.ok(Math.abs(card.x - grid.x) < 2, `row x ${card.x}`);
        assert.ok(
          card.height >= 80 && card.height <= 100,
          `card height ${card.height}`,
        );
        const quotaRect = await row(1).locator(".key-list-quota").boundingBox();
        const quotaHeader = await page
          .locator(".key-list-table thead th")
          .nth(3)
          .boundingBox();
        assert.ok(
          Math.abs(quotaRect.x - quotaHeader.x) < 2 &&
            Math.abs(quotaRect.width - quotaHeader.width) < 2,
          "Usage and limit must remain aligned with column four",
        );
        assert.ok((await row(2).boundingBox()).y >= card.y + card.height - 1);
      }
      await expect(
        row(1).locator('[data-key-recent-state="ready"]'),
      ).toBeVisible();
      await expect(action(1, "usage").locator("bdi")).toHaveText("$0.19");
      await expect(row(1).locator(".key-recent-bars > span")).toHaveCount(7);
      await expect(row(1).locator(".key-recent-bars")).toBeHidden();
      await expect(
        row(3).locator(".key-status-pill.is-disabled"),
      ).toBeVisible();
      await expect(row(4).locator(".key-status-pill.is-warning")).toBeVisible();
      await expect(
        row(5).locator(".key-status-pill.is-exhausted"),
      ).toBeVisible();
      await page.locator(".key-metric-toggle button").first().click();
      await expect(action(1, "usage").locator("bdi")).toHaveText("19");
      assert.match(await action(1, "usage").getAttribute("aria-label"), /19/);
      await expect(row(1).locator(".key-recent-bars")).toHaveCount(0);
      await page.locator(".key-metric-toggle button").last().click();
      await expect(action(1, "usage").locator("bdi")).toHaveText("$0.19");
      assert.equal(
        await row(1)
          .locator(".key-recent-bars > span")
          .nth(3)
          .evaluate((node) => node.style.height),
        "100%",
      );
      await row(3).scrollIntoViewIfNeeded();
      await expect(action(3, "usage").locator("bdi")).toHaveText("$0.00");
      await row(7).scrollIntoViewIfNeeded();
      await expect(
        row(7).locator('[data-key-recent-state="error"]'),
      ).toBeVisible();
      assert.equal(await action(7, "usage").count(), 0);
      failUsage = false;
      await row(7).locator(".key-recent-retry").click();
      await expect(action(7, "usage").locator("bdi")).toHaveText("$0.19");
      await page.evaluate(() => scrollTo(0, 0));
      const noOverflow = () =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        );
      assert.ok(await noOverflow());
      if (width === 1920) {
        for (const narrowWidth of [320, 1024, 1440]) {
          await page.setViewportSize({ width: narrowWidth, height: 911 });
          await expect
            .poll(noOverflow, {
              message: `${language} ${narrowWidth}px page overflow`,
            })
            .toBe(true);
          await action(1, "more").click();
          const rect = await page.getByRole("menu").boundingBox();
          assert.ok(
            rect.x >= 0 &&
              rect.x + rect.width <= narrowWidth &&
              rect.y >= 0 &&
              rect.y + rect.height <= 911,
          );
          await expect(action(1, "edit")).toBeVisible();
          assert.ok(
            await action(1, "edit").evaluate((node) => {
              const rect = node.getBoundingClientRect();
              return node.contains(
                document.elementFromPoint(
                  rect.x + rect.width / 2,
                  rect.y + rect.height / 2,
                ),
              );
            }),
            "Menu must be actionable outside the scrolling table",
          );
          if (narrowWidth === 320)
            await page.screenshot({
              path: `test-results/key-cards/${language}-320-menu.png`,
            });
          await page.keyboard.press("Escape");
          if (narrowWidth === 320 || narrowWidth === 1440)
            await page.screenshot({
              path: `test-results/key-cards/${language}-${narrowWidth}.png`,
            });
        }
        await page.setViewportSize({ width, height: 911 });
      }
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
      await page.locator(".key-card-filters input").fill("0002");
      await expect(page.locator("[data-key-id]")).toHaveCount(1);
      await expect(row(2)).toBeVisible();
      await page.locator(".key-card-filters input").fill("");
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
      await expect(
        page.locator(
          '[data-key-detail="1"] [data-model-availability="available"]',
        ),
      ).toHaveCount(1);
      await expect(
        page.locator(
          '[data-key-detail="1"] [data-model-availability="unavailable"]',
        ),
      ).toHaveCount(0);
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
      await choose(1, "debug");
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
      await expect(page.locator("#key-auth-password")).toHaveCount(0);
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
      await expect(page.locator("#key-auth-password")).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(secret);
      assert.deepEqual(writes, []);
      await choose(1, "toggle");
      await expectDisabledStatus(1);
      await choose(1, "toggle");
      await expect(row(1).getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "true",
      );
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
      foreignUsage = true;
      await page.reload();
      await expect(
        row(1).locator('[data-key-recent-state="error"]'),
      ).toBeVisible();
      assert.equal(await action(1, "usage").count(), 0);
      foreignUsage = false;
      if (language === "zh" && width === 1920) {
        keyCount = 45;
        usageReads.clear();
        await page.reload();
        await expect(page.locator("[data-key-id]")).toHaveCount(20);
        await expect(
          row(1).locator('[data-key-recent-state="ready"]'),
        ).toBeVisible();
        assert.ok([...usageReads].every((id) => id <= 20));
        await page.locator(".key-table-pages button").last().click();
        await expect(row(21)).toBeVisible();
        await expect(page.locator("[data-key-id]")).toHaveCount(20);
        await page.locator(".key-table-pages button").last().click();
        await expect(row(41)).toBeVisible();
        await expect(page.locator("[data-key-id]")).toHaveCount(5);
        await page.locator(".key-card-filters input").fill("Fixture 1");
        await expect(row(1)).toBeVisible();
        await expect(page.locator(".key-table-pages")).toHaveCount(0);
        await page.locator(".key-card-filters input").fill("");
        await expect(page.locator("[data-key-id]")).toHaveCount(20);
        await expect(row(1)).toBeVisible();
      }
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
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
}

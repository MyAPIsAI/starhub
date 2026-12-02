import assert from "node:assert/strict";
import net from "node:net";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 15000 });
const probe = net.createServer();
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const server = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
const out = "test-results/account-detail";
let browser,
  checks = 0;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir(out, { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
          viewport: { width, height: 1000 },
          reducedMotion: "reduce",
        }),
        page = await context.newPage(),
        errors = [],
        writes = [],
        reads = [];
      page.setDefaultTimeout(15000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let mode = "normal",
        role = 100,
        keyStatus = 1,
        accountStatus = 1;
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          url = new URL(request.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        let data = [];
        if (request.method() !== "GET") {
          const input = request.postDataJSON();
          writes.push([path, input]);
          if (path === "/api/token") keyStatus = input.status;
          if (path === "/api/user") accountStatus = input.status;
          return route.fulfill({ json: { success: true, data: null } });
        }
        reads.push(url);
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "target-account",
            group: "default",
            status: 1,
            role,
            language,
          };
        else if (path === "/api/public/region")
          data = {
            id: "fixture",
            revision: 1,
            default_language: language,
            supported_languages: ["zh", "en", "ar", "ko"],
            feature_flags: {},
            timezone: "UTC",
            phone_login_enabled: false,
            registration_enabled: false,
            legal_version: "fixture",
            country_code: "+86",
          };
        else if (path.startsWith("/api/finance/"))
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        else if (path === "/api/user")
          data = [1, 2].map((id) => ({
            id,
            username: id === 1 ? "target-account" : "second-account",
            email: "fixture@example.test",
            role: 1,
            status: accountStatus,
            group: "default",
            quota: 0,
            quota_nano: "197202418500",
            used_quota: 0,
            used_quota_nano: "12345",
            created_at: 1793491200,
            aff_code: "fixture",
            inviter_id: 0,
            directory: {
              masked_phone: "+86****5678",
              month_spend_nano: "12345",
              key_count: 21,
              last_call_at: 1796000000,
              month_from: 1793491200,
              month_until: 1796000001,
            },
          }));
        else if (/^\/api\/user\/\d+\/activity$/.test(path)) {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          const owner = Number(path.split("/")[3]),
            tab = url.searchParams.get("tab"),
            p = Number(url.searchParams.get("page"));
          let rows =
            tab === "keys"
              ? Array.from({ length: p === 1 ? 20 : 1 }, (_, i) => ({
                  id: 101 + (p - 1) * 20 + i,
                  user_id: owner,
                  name: `target-key-${(p - 1) * 20 + i}`,
                  group: "pro",
                  status: i === 0 ? keyStatus : 2,
                  expired_time: -1,
                  amount_nano: "1234567891",
                }))
              : tab === "logs"
                ? [
                    {
                      id: 5,
                      user_id: owner,
                      model: "target-model",
                      requested_model: "target-model",
                      request_id: "req-fixture",
                      status: 2,
                      created_at: 1796000000,
                      amount_nano: "1",
                      token_name: "target-key",
                      error_code: "key_expired",
                      prompt_tokens: "9007199254740993",
                      completion_tokens: "2",
                      duration_ms: 100,
                      http_status: 403,
                      request_group: "pro",
                      protocol: "OpenAI",
                    },
                  ]
                : tab === "ledger"
                  ? [
                      {
                        id: 6,
                        user_id: owner,
                        sequence: 12,
                        type: "adjustment",
                        reason: "target-ledger",
                        amount_nano: "1",
                        spent_nano: "0",
                        balance_nano: "197202418500",
                        created_at: 1796000000,
                      },
                    ]
                  : tab === "orders"
                    ? [
                        {
                          id: 7,
                          user_id: owner,
                          order_number: "target-order",
                          amount_nano: "1000000000",
                          status: "paid",
                          funding_source: "simulation",
                          created_at: 1796000000,
                        },
                      ]
                    : [
                        {
                          user_id: owner,
                          device: "target-device",
                          ip: "192.0.2.1",
                          created_at: 1795000000,
                          last_active: 1796000000,
                          expires_at: 1797000000,
                          is_current: true,
                          session_id: "a".repeat(64),
                        },
                      ];
          if (mode === "foreign")
            rows = rows.map((row) => ({ ...row, user_id: 999 }));
          if (mode === "empty") rows = [];
          if (
            url.searchParams.get("q") === "missing" ||
            url.searchParams.get("reference") === "missing"
          )
            rows = [];
          data = {
            user_id: owner,
            tab,
            page: p,
            page_size: 20,
            total: !rows.length ? 0 : tab === "keys" ? 21 : 1,
            items: rows,
            concurrency_limit: mode === "unlimited" ? 0 : 37,
            concurrency_scope: "platform_per_account",
            concurrency_editable: false,
          };
        } else if (path === "/api/audit") data = { items: [], total: 0 };
        else if (path === "/api/metrics")
          data = {
            usage: { total_requests: 0, success_count: 0, failed_count: 0 },
            requests: [],
            channel_stats: [],
            window: 100,
            generated_at: 100,
          };
        await route.fulfill({ json: { success: true, data } });
      });
      await page.goto(
        `http://127.0.0.1:${port}/console/system/accounts?user=1`,
      );
      await expect(page.locator(".account-detail-heading h1")).toHaveText(
        "target-account",
      );
      await expect(page.locator(".detail-activity tbody tr")).toHaveCount(20);
      await expect(page.locator(".detail-concurrency > strong")).toHaveText(
        "37",
      );
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.locator(".detail-concurrency input")).toHaveCount(0);
      await expect(page.locator(".account-detail-tabs button")).toHaveCount(5);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      if (width === 1920) {
        const cards = await page
          .locator(".account-detail-summary > article")
          .evaluateAll((nodes) =>
            nodes.map((n) => n.getBoundingClientRect().top),
          );
        assert.equal(cards[0], cards[1]);
      }
      if (language === "ar")
        assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
      await page.screenshot({
        path: `${out}/${language}-${width}.png`,
        fullPage: true,
      });
      const axe = await new AxeBuilder({ page })
        .include("main")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((v) =>
          ["serious", "critical"].includes(v.impact),
        ),
        [],
      );
      for (const [index, activityTab] of [
        [1, "logs"],
        [2, "ledger"],
        [3, "orders"],
        [4, "sessions"],
      ]) {
        await page.locator(".account-detail-tabs button").nth(index).click();
        await expect(page.locator(".detail-activity tbody tr")).toHaveCount(1);
        await expect(
          page.locator(".detail-activity .accounts-empty"),
        ).toHaveCount(0);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        await page.screenshot({
          path: `${out}/${language}-${width}-${activityTab}.png`,
          fullPage: true,
        });
        const tabAxe = await new AxeBuilder({ page })
          .include("main")
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze();
        assert.deepEqual(
          tabAxe.violations.filter((v) =>
            ["serious", "critical"].includes(v.impact),
          ),
          [],
        );
        checks++;
      }
      await page.locator(".account-detail-tabs button").nth(0).click();
      if (language === "en" && width === 390) {
        const tabs = page.locator(".account-detail-tabs button"),
          refresh = page.getByRole("button", {
            name: "Refresh account activity",
            exact: true,
          });
        await page.locator('[data-account-key="101"]').click();
        await expect.poll(() => writes.length).toBe(1);
        assert.deepEqual(writes[0], ["/api/token", { id: 101, status: 2 }]);
        await expect(page.locator('[data-account-key="101"]')).toHaveText(
          "Enable",
        );
        await page
          .locator(".detail-activity .accounts-pagination button")
          .last()
          .click();
        await expect(page).toHaveURL(/activity_page=2/);
        await expect(page.locator(".detail-activity tbody tr")).toHaveCount(1);
        for (const [index, needle] of [
          [1, "target-model"],
          [2, "target-ledger"],
          [3, "target-order"],
          [4, "target-device"],
        ]) {
          await tabs.nth(index).click();
          await expect(page.locator(".detail-activity")).toContainText(needle);
          assert.ok(!new URL(page.url()).searchParams.has("activity_page"));
        }
        await tabs.nth(1).click();
        await page
          .getByRole("button", { name: "View details", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toContainText(
          "9007199254740993",
        );
        await expect(page.getByRole("dialog")).toContainText("$0.000000001");
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("button", { name: "View details", exact: true }),
        ).toBeFocused();
        await page
          .getByRole("searchbox", { name: "Search requests" })
          .fill("missing");
        await expect(
          page.locator(".detail-activity .accounts-empty"),
        ).toBeVisible();
        await page.getByRole("button", { name: "Clear filters" }).click();
        await expect(
          page.locator(".detail-activity .accounts-empty"),
        ).toHaveCount(0);
        await page
          .getByRole("combobox", { name: "Request status" })
          .selectOption("2");
        await expect
          .poll(() => reads.at(-1)?.searchParams.get("status"))
          .toBe("2");
        await page.getByLabel("Start date", { exact: true }).fill("2026-11-30");
        await page.getByLabel("End date", { exact: true }).fill("2026-11-30");
        await expect
          .poll(() => reads.at(-1)?.searchParams.get("to"))
          .toBe("2026-11-30");
        await page.reload();
        await expect(
          page.getByLabel("Start date", { exact: true }),
        ).toHaveValue("2026-11-30");
        await tabs.nth(2).click();
        await expect(
          page.locator(".detail-activity .accounts-empty"),
        ).toHaveCount(0);
        assert.equal(
          new URL(page.url()).searchParams.get("activity_status"),
          null,
        );
        await page
          .getByRole("searchbox", { name: "Operation ID" })
          .fill("missing");
        await expect(
          page.locator(".detail-activity .accounts-empty"),
        ).toBeVisible();
        await page.getByRole("button", { name: "Clear filters" }).click();
        await page
          .getByRole("button", { name: "Adjustment", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toContainText("$0.000000001");
        await expect(page.getByRole("dialog")).toContainText("$197.202418500");
        await page.keyboard.press("Escape");
        const reconciliation = page.getByRole("link", {
          name: "Account reconciliation",
        });
        await expect(reconciliation).toHaveAttribute(
          "href",
          "/console/system/finance?account=1#finance-history",
        );
        await tabs.nth(3).click();
        await page
          .getByRole("searchbox", { name: "Order number" })
          .fill("missing");
        await expect(
          page.locator(".detail-activity .accounts-empty"),
        ).toBeVisible();
        await tabs.nth(4).click();
        await page
          .getByRole("button", { name: "Sign out", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toContainText("target-device");
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        assert.equal(writes.length, 1);
        await page
          .getByRole("button", { name: "Sign out", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Confirm sign out", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect.poll(() => writes.length).toBe(2);
        assert.equal(
          writes[1][0],
          `/api/user/1/sessions/${"a".repeat(64)}/terminate`,
        );
        checks += 7;
        await tabs.nth(0).click();
        await expect(page.locator(".detail-activity tbody tr")).toHaveCount(20);
        mode = "error";
        await refresh.click();
        await expect(
          page.locator(".detail-activity [role=alert]"),
        ).toContainText("Activity unavailable");
        await expect(page.locator("[data-account-key]")).toHaveCount(0);
        mode = "foreign";
        await page.getByRole("button", { name: "Retry", exact: true }).click();
        await expect(
          page.locator(".detail-activity [role=alert]"),
        ).toBeVisible();
        await expect(page.locator("[data-account-key]")).toHaveCount(0);
        mode = "unlimited";
        await refresh.click();
        await expect(page.locator(".detail-concurrency > strong")).toHaveText(
          "Unlimited",
        );
        mode = "empty";
        await refresh.click();
        await expect(
          page.locator(".detail-activity .accounts-empty"),
        ).toContainText("No retained records");
        mode = "normal";
        await page.reload();
        await expect(page.locator(".detail-activity tbody tr")).toHaveCount(20);
        await page.locator('[data-admin-money-user="1"]').click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expect(page.locator("#admin-top-up-form")).toContainText(
          "target-account",
        );
        assert.equal(writes.length, 2);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(page).toHaveURL(/user=1/);
        await page.locator(".account-detail-back").click();
        await expect(page).not.toHaveURL(/user=/);
        await expect(
          page.locator('[data-account-open-user="1"]'),
        ).toBeFocused();
        await page.locator('[data-account-open-user="2"]').click();
        await expect(page.locator(".account-detail-heading h1")).toHaveText(
          "second-account",
        );
        await expect
          .poll(
            () =>
              reads.filter((url) => url.pathname === "/api/user/2/activity")
                .length,
          )
          .toBeGreaterThan(0);
        await page.locator(".account-detail-tabs button").nth(2).click();
        await page.getByLabel("End date", { exact: true }).fill("2026-11-30");
        await page
          .getByRole("link", { name: "Account reconciliation" })
          .click();
        await expect(page).toHaveURL(
          /finance\?account=2&date=2026-11-30#finance-history/,
        );
        await expect(page.locator("#finance-history input").nth(0)).toHaveValue(
          "2",
        );
        await expect(page.locator("#finance-history input").nth(1)).toHaveValue(
          "2026-11-30",
        );
        await expect(page.locator("#finance-history input").nth(2)).toHaveValue(
          "2026-12-01",
        );
        checks += 2;
        await page.goto(
          `http://127.0.0.1:${port}/console/system/accounts?user=2`,
        );
        role = 10;
        await page.reload();
        await expect(page.locator(".account-detail-tabs button")).toHaveCount(
          3,
        );
        await expect(page.locator("[data-admin-money-user]")).toHaveCount(0);
        await page.goto(
          `http://127.0.0.1:${port}/console/system/accounts?user=2&detail_tab=sessions`,
        );
        await expect(
          page.locator(".detail-activity [role=alert]"),
        ).toContainText("root access");
        await page.goto(
          `http://127.0.0.1:${port}/console/system/accounts?user=999`,
        );
        await expect(page.locator(".detail-unavailable")).toContainText(
          "Account not found",
        );
        checks += 10;
      }
      assert.deepEqual(errors, []);
      checks++;
      await context.close();
    }
  console.log(
    `PASS ${checks} account detail checks; four languages, responsive layout, themes, RTL, accessibility, scoped tabs, paging, permissions, key action, balance dialog, errors, identity rejection and return focus`,
  );
} finally {
  await browser?.close();
  await server.close();
}

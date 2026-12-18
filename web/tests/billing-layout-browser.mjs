import assert from "node:assert/strict";
import net from "node:net";
import { mkdir, readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { createServer } from "vite";
import { chromium, expect as baseExpect } from "playwright/test";
const expect = baseExpect.configure({ timeout: 15000 });
import AxeBuilder from "@axe-core/playwright";
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const builtAssets = process.env.BILLING_BUILT_ASSETS === "1";
const assetRoot = resolve("dist");
const base = builtAssets
  ? "http://billing-layout.test"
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
  await mkdir("test-results/billing-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
        acceptDownloads: true,
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.setDefaultNavigationTimeout(20000);
      console.log(`Checking billing ${language} ${width}px`);
      if (builtAssets)
        await page.route("**/*", async (route) => {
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
            ".svg": "image/svg+xml",
            ".woff2": "font/woff2",
          };
          return route.fulfill({
            body: await readFile(file),
            contentType: types[extname(file)] ?? "application/octet-stream",
          });
        });
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      const errors = [],
        mutations = [],
        ledgerRequests = [];
      page.on("pageerror", (e) => errors.push(e.message));
      let mode = "normal";
      const now = Math.floor(Date.now() / 1000),
        today = Math.floor(now / 86400) * 86400;
      const row = (
        sequence,
        type,
        ts,
        delta,
        available,
        reserved = "0",
        spent = "0",
        reserveDelta = "0",
        spentDelta = "0",
      ) => ({
        id: sequence,
        user_id: 7,
        sequence,
        operation_id: `fixture-${sequence}`,
        type,
        created_at: ts,
        available_delta_nano: delta,
        reserved_delta_nano: reserveDelta,
        spent_delta_nano: spentDelta,
        available_after_nano: available,
        reserved_after_nano: reserved,
        spent_after_nano: spent,
        reason: "Fixture posting",
        funding_source: "fixture",
      });
      const rows = [
        row(
          5,
          "redemption",
          now - 60,
          "25000000000",
          "170000000000",
          "0",
          "5000000000",
        ),
        row(
          4,
          "consumption",
          today - 3600,
          "15000000000",
          "145000000000",
          "0",
          "5000000000",
          "-20000000000",
          "5000000000",
        ),
        row(
          3,
          "reservation",
          today - 2 * 86400,
          "-20000000000",
          "130000000000",
          "20000000000",
          "0",
          "20000000000",
        ),
        row(
          2,
          "admin_credit",
          today - 3 * 86400,
          "50000000000",
          "150000000000",
        ),
        row(1, "opening", today - 35 * 86400, "100000000000", "100000000000"),
      ];
      const makeOrder = (id, status = "paid", amount = "100.00") => ({
        id,
        user_id: 7,
        order_number: `fixture-order-${id}`,
        status,
        amount: 100000000000,
        amount_nano: 100000000000,
        amount_usd: amount,
        channel: "card",
        failure_reason: "",
        late_payment: false,
        created_at: new Date((now - 60) * 1000).toISOString(),
        expires_at: new Date((now + 1800) * 1000).toISOString(),
        paid_at:
          status === "paid" ? new Date((now - 50) * 1000).toISOString() : null,
        funding_source: "simulated",
        api_quota_eligible: false,
      });
      const orders = [makeOrder(1), makeOrder(2, "expired")];
      await page.route(
        (url) => url.pathname.startsWith("/api/"),
        async (route) => {
          const req = route.request(),
            url = new URL(req.url()),
            path = url.pathname;
          if (req.method() === "POST")
            mutations.push({ path, body: req.postDataJSON() });
          let data;
          if (path === "/api/user/self")
            data = {
              id: 7,
              username: "fixture",
              role: 100,
              status: 1,
              group: "default",
              language,
            };
          else if (path === "/api/wallet/v2") {
            if (mode === "wallet-error")
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture unavailable" },
              });
            const balance =
              mode === "huge"
                ? "9223372036854775807000000000"
                : mode === "low"
                  ? "1500000000"
                  : mode === "empty"
                    ? "0"
                    : "170000000000";
            data = {
              schema: "wallet_v2",
              user_id: mode === "foreign" ? 8 : 7,
              amount_unit: "usd_nano",
              balance_nano: balance,
              reserved_nano: "0",
              total_nano: balance,
              spent_nano: "5000000000",
              revision: 5,
              api_quota_linked: true,
              simulation_conversion_available: false,
            };
          } else if (path === "/api/wallet/v2/overview") {
            if (mode === "history-error")
              return route.fulfill({
                status: 503,
                json: { success: false, message: "Fixture unavailable" },
              });
            data = {
              schema: "billing_overview_v1",
              user_id: mode === "bad-history" ? 8 : 7,
              amount_unit: "usd_nano",
              revision: mode === "partial" ? 9731 : 5,
              as_of: now,
              month: new Date(today * 1000).toISOString().slice(0, 7) + "-01",
              series: Array.from({ length: 30 }, (_, index) => {
                const end = today - (28 - index) * 86400;
                return {
                  date: new Date((end - 86400) * 1000)
                    .toISOString()
                    .slice(0, 10),
                  exact:
                    rows.find((entry) => entry.created_at < end)
                      ?.available_after_nano ?? null,
                };
              }),
              credits: mode === "tiny" ? "296" : "25000000000",
              creditCount: 1,
              debits: "0",
              spent: mode === "tiny" ? "296" : "5000000000",
              latest: {
                amount: mode === "tiny" ? "296" : "25000000000",
                date: new Date(now * 1000).toISOString().slice(0, 10),
              },
              days: "238",
            };
          } else if (path === "/api/wallet")
            data = {
              user_id: 7,
              balance: 50000000000,
              balance_nano: "50000000000",
              created_at: now - 3600,
              updated_at: now,
            };
          else if (path === "/api/ledger/v2") {
            ledgerRequests.push(url.href);
            const size = Number(url.searchParams.get("page_size")),
              pageNum = Number(url.searchParams.get("page"));
            let items = rows;
            let total = 5;
            if (mode === "pagination" && size === 10) {
              const entries = Array.from({ length: 12 }, (_, index) =>
                row(
                  12 - index,
                  "consumption",
                  now - index * 60,
                  "-1000000",
                  "170000000000",
                ),
              );
              total = entries.length;
              items = entries.slice((pageNum - 1) * size, pageNum * size);
            }
            if (mode === "empty-ledger" && size === 10) {
              items = [];
              total = 0;
            }
            data = {
              schema: "money_ledger_v2",
              user_id: 7,
              amount_unit: "usd_nano",
              page: pageNum,
              page_size: size,
              total,
              items,
            };
          } else if (path === "/api/ledger")
            data = [
              {
                id: 1,
                user_id: 7,
                type: "recharge",
                amount: 100000000000,
                amount_nano: "100000000000",
                balance_after: 50000000000,
                balance_after_nano: "50000000000",
                description: "Fixture demo top-up",
                order_id: "1",
                trace_id: "",
                created_at: now - 60,
                funding_source: "simulated",
                api_quota_eligible: false,
              },
            ];
          else if (path === "/api/recharge" && req.method() === "POST") {
            const order = makeOrder(
              3,
              "pending",
              req.postDataJSON().amount_usd,
            );
            orders.push(order);
            data = order;
          } else if (path === "/api/recharge") data = orders;
          else if (path === "/api/recharge/3") data = orders.at(-1);
          else if (path === "/api/export" && req.method() === "POST")
            data = {
              id: 9,
              user_id: 7,
              type: "money_ledger",
              filename: "fixture-ledger.csv",
              status: "completed",
            };
          else if (path === "/api/export/9/download")
            return route.fulfill({
              status: 200,
              headers: {
                "Content-Type": "text/csv",
                "X-StarHub-Owner-Guard": "v1",
                "X-StarHub-User-ID": "7",
              },
              body: "operation_id,amount_nano\nfixture,1\n",
            });
          else if (path === "/api/user/redeem")
            return route.fulfill({
              status: 400,
              json: { success: false, message: "Fixture redemption rejected" },
            });
          else if (path === "/api/log")
            data = {
              filtering_supported: true,
              items: [],
              total: 0,
              page: 1,
              page_size: 20,
            };
          else if (path === "/api/export") data = [];
          else
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          await route.fulfill({ json: { success: true, data } });
        },
      );
      await page.goto(base + "/console/billing");
      await expect(page.locator(".bc-balance strong")).toHaveText("$170.00");
      assert.equal(
        await page
          .locator(".bc-balance strong")
          .evaluate((element) => getComputedStyle(element).overflowY),
        "hidden",
      );
      await expect(page.locator(".bc-wallet-statistics")).toContainText(
        "$25.00",
      );
      if (language === "zh" && width === 1920) {
        for (const limit of [639, 640, 641, 1100, 1101, 1279, 1280, 1281]) {
          await page.setViewportSize({ width: limit, height: 900 });
          const columns = await page.evaluate(() =>
            [
              ".bc-topup-presets",
              ".bc-topup-inputs",
              ".bc-summary-grid",
              ".bc-history-overview",
            ].map(
              (selector) =>
                getComputedStyle(
                  document.querySelector(selector),
                ).gridTemplateColumns.split(" ").length,
            ),
          );
          const wide = limit >= 1280 ? 2 : 1;
          assert.deepEqual(
            columns,
            [limit >= 640 ? 4 : 2, limit >= 640 ? 2 : 1, wide, wide],
            String(limit),
          );
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth + 1,
            ),
          );
        }
        await page.setViewportSize({ width, height: 1000 });
      }
      const walletCard = page.locator(".bc-wallet-card");
      assert.equal(
        await walletCard.evaluate(
          (node) => getComputedStyle(node).backgroundColor,
        ),
        "rgb(48, 57, 143)",
      );
      assert.equal(
        await walletCard
          .locator(".bc-wallet-statistics")
          .evaluate((node) => getComputedStyle(node).marginTop),
        "24px",
      );
      assert.equal(
        await walletCard
          .locator(".bc-runway")
          .evaluate((node) => getComputedStyle(node).marginBottom),
        "0px",
      );
      assert.notEqual(
        await walletCard.evaluate(
          (node) => getComputedStyle(node, "::after").display,
        ),
        "none",
      );
      await expect(walletCard.locator(".bc-wallet-mark")).toBeVisible();
      await expect(walletCard.locator(":scope > p")).toHaveCount(1);
      await expect(walletCard.locator(".bc-wallet-health")).toHaveClass(
        /is-funded/,
      );
      const walletInfo = page.locator(".bc-wallet-info");
      await walletInfo.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".bc-wallet-info-dialog")).toBeVisible();
      await expect(page.locator(".bc-wallet-exact")).toContainText(
        "$25.000000000",
      );
      await expect(page.locator(".bc-wallet-info-dialog")).toContainText("USD");
      await page.locator(".bc-wallet-info-dialog").screenshot({
        path: `test-results/billing-layout/exact-${language}-${width}.png`,
      });
      await page.keyboard.press("Escape");
      await expect(page.locator(".bc-wallet-info-dialog")).toHaveCount(0);
      await expect(walletInfo).toBeFocused();
      await expect(page.locator(".money-ledger-table tbody tr")).toHaveCount(5);
      const pagination = page.locator(".money-ledger-pagination");
      await expect(pagination.locator(".money-ledger-range")).toContainText(
        "1–5",
      );
      await expect(pagination.locator("button").first()).toBeDisabled();
      await expect(pagination.locator("button").last()).toBeDisabled();
      await expect(page.locator(".bc-bottom-grid")).toHaveCount(0);
      await expect(page.locator(".bc-history-note a")).toHaveAttribute(
        "href",
        "/console/usage/logs",
      );
      if (width === 1920) {
        const wallet = await page.locator(".bc-wallet-card").boundingBox(),
          pay = await page.locator(".bc-topup-card").boundingBox();
        assert.equal(Math.round(wallet.y), Math.round(pay.y));
        assert.ok(wallet.width < pay.width);
        assert.ok(Math.abs(wallet.height - pay.height) < 2);
        const runway = await page.locator(".bc-runway").boundingBox(),
          stats = await page.locator(".bc-wallet-statistics").boundingBox();
        assert.ok(Math.abs(stats.y - runway.y - runway.height - 24) < 2);
        const trend = await page.locator(".bc-trend-card").boundingBox(),
          funds = await page.locator(".bc-month-funds").boundingBox();
        assert.equal(Math.round(trend.y), Math.round(funds.y));
      }
      await page.locator(".bc-topup-presets button").nth(2).focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#billing-topup-amount")).toHaveValue("500");
      for (const invalid of ["0", "10000.001", "1e2", ""]) {
        await page.locator("#billing-topup-amount").fill(invalid);
        await expect(page.locator(".bc-topup-footer button")).toBeDisabled();
        await expect(page.locator("#billing-topup-error")).toBeVisible();
      }
      await page.locator("#billing-topup-amount").fill("250.25");
      await expect(page.locator(".bc-topup-footer p")).toContainText("$300.25");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: `test-results/billing-layout/${language}-${width}.png`,
        fullPage: true,
      });
      const axe = await new AxeBuilder({ page })
        .include(".bc-page")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations.filter((v) =>
          ["serious", "critical"].includes(v.impact),
        ),
        [],
      );
      mode = "pagination";
      await page.goto(base + "/console/billing");
      await expect(pagination.locator(".money-ledger-range")).toContainText(
        "1–10",
      );
      await expect(page.locator(".money-ledger-table tbody tr")).toHaveCount(
        10,
      );
      await pagination.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `test-results/billing-layout/footer-${language}-${width}.png`,
      });
      const rangeBox = await pagination
          .locator(".money-ledger-range")
          .boundingBox(),
        previousBox = await pagination.locator("button").first().boundingBox();
      assert.ok(
        Math.abs(
          rangeBox.y +
            rangeBox.height / 2 -
            previousBox.y -
            previousBox.height / 2,
        ) < 2,
      );
      if (language === "ar") assert.ok(rangeBox.x > previousBox.x);
      else assert.ok(rangeBox.x < previousBox.x);
      await pagination.locator("button").last().focus();
      await page.keyboard.press("Enter");
      await expect(pagination.locator(".money-ledger-range")).toContainText(
        "11–12",
      );
      await expect(page.locator(".money-ledger-table tbody tr")).toHaveCount(2);
      await expect(pagination.locator("button").last()).toBeDisabled();
      await expect(pagination.locator('span[dir="ltr"]')).toHaveText("2 / 2");
      await pagination.locator("button").first().click();
      await expect(pagination.locator(".money-ledger-range")).toContainText(
        "1–10",
      );
      mode = "empty-ledger";
      await page.goto(base + "/console/billing");
      await expect(pagination.locator(".money-ledger-range")).toContainText(
        "0–0",
      );
      await expect(pagination.locator("button").first()).toBeDisabled();
      await expect(pagination.locator("button").last()).toBeDisabled();
      mode = "normal";
      await page.goto(base + "/console/billing");
      await expect(page.locator(".money-ledger-table tbody tr")).toHaveCount(5);
      await page.locator("#billing-topup-amount").fill("250.25");
      await page
        .locator(".money-ledger-table tbody tr")
        .first()
        .locator("summary")
        .click();
      await expect(
        page.locator(".money-ledger-table tbody tr").first().locator("details"),
      ).toContainText("fixture-5");
      const download = page.waitForEvent("download");
      await page.locator(".bc-heading-actions .button").first().click();
      assert.equal((await download).suggestedFilename(), "fixture-ledger.csv");
      assert.deepEqual(mutations.find((m) => m.path === "/api/export").body, {
        type: "money_ledger",
        range_days: 31,
      });
      await page.locator(".bc-redemption > summary").click();
      await page.locator("#redeem-code-input").fill("fixture-code");
      await page.locator(".bc-redeem-card button").click();
      await expect(
        page.locator('.bc-redeem-card [role="alert"]'),
      ).toContainText("Fixture redemption rejected");
      await page.locator(".bc-history-heading nav button").nth(1).click();
      await expect(page).toHaveURL(/tab=orders/);
      await expect(page.locator(".bc-history-card table tbody tr")).toHaveCount(
        2,
      );
      await page.locator(".bc-history-heading nav button").nth(2).click();
      await expect(page).toHaveURL(/tab=ledger/);
      await expect(page.locator(".bc-history-card table")).toContainText(
        "100.00",
      );
      await page.locator(".bc-heading-actions .button").last().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.locator(".bc-guide > button").click();
      await expect(page.getByRole("dialog")).toContainText(
        language === "zh"
          ? "线下付款"
          : language === "ar"
            ? "الدفع خارج المنصة"
            : "Offline payments",
      );
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.locator(".bc-topup-footer button").click();
      await expect(page).toHaveURL(/billing\/recharge/);
      await expect(page.locator(".rf-amount-field input")).toHaveValue(
        "250.25",
      );
      assert.equal(
        mutations.filter((m) => m.path === "/api/recharge").length,
        0,
      );
      await page.locator('.rf-footer button[type="submit"]').click();
      await expect(
        page.locator('[data-testid="recharge-flow"]'),
      ).toHaveAttribute("data-stage", "pending");
      assert.equal(
        mutations.find((m) => m.path === "/api/recharge").body.amount_usd,
        "250.25",
      );
      await page.goto(base + "/console/billing?owner=8");
      await expect(page.locator(".bc-history-note a")).toHaveAttribute(
        "href",
        "/console/requests",
      );
      await expect(
        page.locator(".bc-heading-actions .button").first(),
      ).toBeDisabled();
      mode = "partial";
      await page.goto(base + "/console/billing");
      await expect(page.locator(".bc-month-funds dl")).toContainText(
        "$25.0000",
      );
      await expect(
        page.locator(".bc-balance-chart .recharts-area"),
      ).toBeVisible();
      await expect(page.locator(".bc-month-funds button")).toHaveCount(0);
      mode = "bad-history";
      await page.goto(base + "/console/billing");
      await expect(page.locator(".bc-month-funds button")).toBeVisible();
      await expect(page.locator(".bc-month-funds dl")).not.toContainText(
        "$25.0000",
      );
      mode = "history-error";
      await page.goto(base + "/console/billing");
      await expect(page.locator(".bc-month-funds button")).toBeVisible();
      mode = "normal";
      await page.locator(".bc-month-funds button").click();
      await expect(page.locator(".bc-month-funds dl")).toContainText(
        "$25.0000",
      );
      mode = "wallet-error";
      await page.goto(base + "/console/billing");
      await expect(page.locator(".bc-balance strong")).toHaveText("—");
      await expect(page.locator(".bc-wallet-health")).toHaveClass(/is-unknown/);
      assert.ok(ledgerRequests.length > 0);
      assert.ok(ledgerRequests.every((url) => !url.includes("page_size=1000")));
      mode = "foreign";
      await page.goto(base + "/console/billing");
      await expect(page.locator(".bc-balance strong")).toHaveText("—");
      for (const state of ["low", "empty", "tiny", "huge"]) {
        mode = state;
        await page.goto(base + "/console/billing");
        await expect(page.locator(".bc-balance strong")).not.toHaveText("—");
        if (state === "low" || state === "empty")
          await expect(page.locator(".bc-wallet-health")).toHaveClass(
            state === "low" ? /is-low/ : /is-empty/,
          );
        if (state === "tiny") {
          await expect(page.locator(".bc-wallet-statistics strong")).toHaveText(
            ["<$0.01", "<$0.01", "<$0.01"],
          );
          await walletInfo.click();
          await expect(page.locator(".bc-wallet-exact dd").nth(1)).toHaveText(
            "$0.000000296",
          );
          await page.keyboard.press("Escape");
        }
        if (state === "huge") {
          await expect(page.locator(".bc-balance strong")).toHaveClass(
            /is-wide/,
          );
          assert.equal(
            await page
              .locator(".bc-balance strong")
              .evaluate((node) => getComputedStyle(node).overflowY),
            "hidden",
          );
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth + 1,
            ),
          );
        }
        await page.screenshot({
          path: `test-results/billing-layout/${state}-${language}-${width}.png`,
        });
      }
      assert.deepEqual(errors, []);
      console.log(`PASS billing layout ${language} ${width}`);
      await context.close();
    }
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await browser?.close();
  await server?.close();
}

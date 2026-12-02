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
let browser,
  checks = 0;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/finance-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
          viewport: { width, height: 1000 },
          reducedMotion: "reduce",
        }),
        page = await context.newPage(),
        errors = [],
        reads = [],
        writes = [];
      let mode = "normal",
        role = 100;
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (req.method() !== "GET") {
          writes.push(path);
          return route.fulfill({
            status: 400,
            json: { success: false, message: "Writes are not allowed" },
          });
        }
        reads.push(url);
        let data;
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "finance-fixture",
            role,
            status: 1,
            group: "default",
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
        else if (path === "/api/user")
          data = [1, 2].map((id) => ({
            id,
            username: `account-${id}`,
            email: "fixture@example.test",
            role: 1,
            status: 1,
            group: "default",
            quota: 0,
            quota_nano: "1",
            used_quota: 0,
            used_quota_nano: "0",
            created_at: 1793491200,
            aff_code: "",
            inviter_id: 0,
          }));
        else if (path === "/api/finance/history") {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          const owner = Number(url.searchParams.get("user_id")),
            from = Number(url.searchParams.get("from")),
            until = Number(url.searchParams.get("until")),
            readAt = Math.floor(Date.now() / 1000);
          const days = Array.from(
            { length: (until - from) / 86400 },
            (_, i) => ({
              date: new Date((from + i * 86400) * 1000)
                .toISOString()
                .slice(0, 10),
              cutoff: Math.min(from + (i + 1) * 86400, readAt + 1),
              opening: null,
              closing:
                mode === "missing"
                  ? null
                  : {
                      sequence: 1,
                      available_nano:
                        owner === 2 ? "9007199254740993" : "197202418500",
                      reserved_nano: "0",
                      spent_nano: "1",
                    },
              available_change_nano: "0",
              reserved_change_nano: "0",
              spent_change_nano: "1",
              entries: 1,
            }),
          );
          data = {
            user_id: mode === "foreign" ? 999 : owner,
            from,
            until,
            read_at: readAt,
            ledger_available: mode !== "missing",
            current_ledger_verified: mode !== "missing",
            chronology_verified: true,
            current_sequence: 20,
            days,
            entries: [],
            entries_total: 14,
            entries_truncated: false,
            reconciliations:
              mode === "empty" || mode === "missing"
                ? []
                : days.map((day, i) => ({
                    user_id: owner,
                    report_key: `report-${i}`,
                    date: day.date,
                    business_timezone:
                      mode === "calendar" ? "Asia/Dubai" : "UTC",
                    business_start:
                      from + i * 86400 - (mode === "calendar" ? 14400 : 0),
                    business_end:
                      from +
                      (i + 1) * 86400 -
                      (mode === "calendar" ? 14400 : 0),
                    revision: 2,
                    money_sequence: 2,
                    state: i === 0 ? "difference" : "matched",
                    accounting_version: 3,
                    ledger_verified: true,
                    log_quota_nano_sum: "1",
                    ledger_spent_nano: "1",
                    difference_nano: i === 0 ? "1" : "0",
                    funding_difference_nano: "0",
                    funding_credits_nano: "0",
                    unverifiable_logs: 0,
                    unverifiable_funding: 0,
                    created_at: readAt,
                  })),
          };
        } else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(
        `http://127.0.0.1:${port}/console/system/finance?account=2&date=2026-11-30`,
      );
      await expect(page.locator(".reconciliation-scroll tbody tr"))
        .toHaveCount(14)
        .catch(async (error) => {
          console.error(
            JSON.stringify({
              errors,
              reads: reads.map((url) => url.pathname + url.search),
              url: page.url(),
              body: await page.locator("body").innerText(),
            }),
          );
          throw error;
        });
      await expect(page.locator(".reconciliation-cards article")).toHaveCount(
        3,
      );
      await expect(
        page.locator(".finance-reconciliation > .reconciliation-footnote"),
      ).toHaveCount(0);
      await expect(page.locator(".finance-archive")).toHaveCount(0);
      await expect(page.locator(".reconciliation-count")).toContainText("1");
      assert.equal(
        await page
          .locator(".reconciliation-scroll tbody tr")
          .first()
          .locator("td")
          .first()
          .innerText(),
        "2026-11-30",
      );
      assert.ok(!reads.some((url) => url.pathname === "/api/finance/summary"));
      if (width === 1920) {
        const y = await page
          .locator(".reconciliation-cards article")
          .evaluateAll((nodes) =>
            nodes.map((n) => n.getBoundingClientRect().top),
          );
        assert.equal(new Set(y).size, 1);
      }
      if (language === "ar")
        assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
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
      await page.screenshot({
        path: `test-results/finance-layout/${language}-${width}.png`,
        fullPage: true,
      });
      if (language === "en" && width === 390) {
        const refresh = page.getByRole("button", {
          name: "Refresh records",
          exact: true,
        });
        await page.locator(".reconciliation-row-result").first().click();
        await expect(page.getByRole("dialog")).toContainText(
          "$9,007,199.254740993",
        );
        await expect(page.getByRole("dialog")).toContainText("$0.000000001");
        await expect(
          page.getByRole("link", { name: "View account journal" }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(
          page.locator(".reconciliation-row-result").first(),
        ).toBeFocused();
        await page
          .getByRole("combobox", { name: "Reconciliation account" })
          .selectOption("1");
        await expect
          .poll(() =>
            reads
              .filter((url) => url.pathname === "/api/finance/history")
              .at(-1)
              ?.searchParams.get("user_id"),
          )
          .toBe("1");
        await page.getByLabel("End date", { exact: true }).fill("2026-11-29");
        await expect(page).toHaveURL(/date=2026-11-29/);
        await page.reload();
        await expect(
          page.getByRole("combobox", { name: "Reconciliation account" }),
        ).toHaveValue("1");
        await expect(page.getByLabel("End date", { exact: true })).toHaveValue(
          "2026-11-29",
        );
        mode = "calendar";
        await refresh.click();
        await expect(page.locator(".reconciliation-count")).toContainText("14");
        await expect(
          page.locator(".reconciliation-scroll tbody tr[data-state=matched]"),
        ).toHaveCount(0);
        mode = "empty";
        await refresh.click();
        await expect(page.locator(".reconciliation-count")).toContainText("14");
        mode = "error";
        await refresh.click();
        await expect(page.locator(".reconciliation-error")).toContainText(
          "unavailable",
        );
        await expect(page.locator(".reconciliation-scroll table")).toHaveCount(
          0,
        );
        mode = "foreign";
        await refresh.click();
        await expect(page.locator(".reconciliation-scroll table")).toHaveCount(
          0,
        );
        mode = "missing";
        await refresh.click();
        await expect(page.locator(".reconciliation-error")).toContainText(
          "verification failed",
        );
        await expect(page.locator(".reconciliation-count")).toContainText("14");
        mode = "normal";
        await refresh.click();
        await expect(
          page.locator(".reconciliation-scroll tbody tr"),
        ).toHaveCount(14);
        await page.goto(
          `http://127.0.0.1:${port}/finance?account=1&date=2026-11-29`,
        );
        await page.locator(".finance-archive > summary").click();
        await expect(page.locator("#finance-history-archive")).toBeVisible();
        await expect(
          page.locator(".finance-history table tbody tr").first(),
        ).toBeVisible();
        await page.locator(".finance-archive > summary").click();
        await expect(page.locator("#finance-history-archive")).toHaveCount(0);
        role = 10;
        await page.goto(
          `http://127.0.0.1:${port}/console/system/finance?account=2&date=2026-11-30`,
        );
        await expect(
          page.locator(".reconciliation-scroll tbody tr"),
        ).toHaveCount(14);
        await page.locator(".reconciliation-row-result").first().click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await expect(
          page.getByRole("link", { name: "View account journal" }),
        ).toHaveCount(0);
        await page.screenshot({
          path: "test-results/finance-layout/admin-detail.png",
          fullPage: true,
        });
        await page.keyboard.press("Escape");
        role = 5;
        reads.length = 0;
        await page.goto(
          `http://127.0.0.1:${port}/finance?account=2&date=2026-11-30`,
        );
        await expect(
          page.locator(".reconciliation-scroll tbody tr"),
        ).toHaveCount(14);
        await expect(
          page.getByRole("textbox", { name: "Reconciliation account" }),
        ).toHaveValue("2");
        assert.ok(!reads.some((url) => url.pathname === "/api/user"));
        checks += 10;
      }
      assert.deepEqual(writes, []);
      assert.deepEqual(errors, []);
      checks++;
      await context.close();
    }
  console.log(
    `PASS ${checks} financial reconciliation checks; four languages, responsive layout, themes, RTL, accessibility, exact money, calendars, scopes, refresh, details and archive`,
  );
} finally {
  await browser?.close();
  await server.close();
}

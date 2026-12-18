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
const out = "test-results/admin-analytics";
function report(url, mode) {
  const from = Number(url.searchParams.get("from")),
    until = Number(url.searchParams.get("until"));
  const rows =
    mode === "empty"
      ? []
      : ["pro", "ultra", "standard", "lite", "", "custom-a", "custom-b"].map(
          (value, i) => ({ value, amount_nano: String((7 - i) * 1e9) }),
        );
  const total = rows.reduce((s, r) => s + BigInt(r.amount_nano), 0n).toString();
  const data = {
    from,
    until,
    active_accounts: rows.length ? 2 : 0,
    new_accounts: 1,
    consuming_accounts: rows.length ? 2 : 0,
    verified_paying_accounts: null,
    verified_payments_available: false,
    collected_nano: total,
    recharge_nano:
      mode === "empty"
        ? "0"
        : until - from === 86400
          ? "1000000000"
          : "125250000000",
    recharging_accounts: mode === "empty" ? 0 : until - from === 86400 ? 1 : 2,
    rankings: rows.length
      ? [{ user_id: 7, username: "fixture-account", amount_nano: total }]
      : [],
    usage: {
      requests: rows.length ? 5 : 0,
      success: !rows.length || mode === "failed" ? 0 : 3,
      failed: !rows.length ? 0 : mode === "failed" ? 5 : 1,
      cancelled: !rows.length || mode === "failed" ? 0 : 1,
      groups: rows,
      vendors: rows.map((r, i) => ({ ...r, value: i ? `Vendor ${i}` : "" })),
      call_types: rows.length ? [{ value: "chat", amount_nano: total }] : [],
      models: rows.length ? [{ value: "__proto__", amount_nano: total }] : [],
      trend: rows.map((r) => ({
        day: new Date(from * 1000).toISOString().slice(0, 10),
        group: r.value,
        amount_nano: r.amount_nano,
      })),
    },
  };
  if (mode === "legacy") {
    delete data.recharge_nano;
    delete data.recharging_accounts;
  }
  return data;
}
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
        requests = [],
        reports = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let mode = "normal";
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const testLoading = language === "en" && width === 390;
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        requests.push([req.method(), path]);
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 7,
            username: "fixture-account",
            role: 100,
            group: "default",
            status: 1,
            language,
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
        else if (path === "/api/audit") data = { items: [], total: 0 };
        else if (path === "/api/metrics")
          data = {
            usage: { total_requests: 100, success_count: 80, failed_count: 20 },
            requests: [{ class: "success", count: 80 }],
            channel_stats: [],
            window: 100,
            generated_at: 100,
          };
        else if (path === "/api/business-throughput")
          data = {
            realtime_rpm: 3,
            realtime_tpm: 60,
            peak_rpm: 10,
            peak_tpm: 200,
            peak_rpm_at: 100,
            peak_tpm_at: 100,
            window_seconds: 60,
          };
        else if (path === "/api/business-report") {
          if (testLoading) {
            await gate;
          }
          reports.push(url);
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          data = report(url, mode);
        }
        await route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${port}/console/system`, {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      });
      const kpi = (key) => page.locator(`[data-kpi="${key}"] > strong`);
      if (testLoading) {
        await expect(kpi("requests")).toHaveText("Loading…");
        await expect(kpi("success")).toHaveText("Loading…");
        await expect(kpi("recharge")).toHaveText("Loading…");
        await expect(kpi("paying")).toHaveText("Loading…");
        release();
        checks++;
      }
      await expect(kpi("requests"))
        .toHaveText("5")
        .catch(async (error) => {
          await page.screenshot({
            path: `${out}/failure-${language}-${width}.png`,
            fullPage: true,
          });
          console.error(
            JSON.stringify({
              language,
              width,
              url: page.url(),
              errors,
              body: (await page.locator("body").innerText()).slice(0, 2500),
            }),
          );
          throw error;
        });
      await expect(kpi("success")).toHaveText("60.00%");
      await expect(kpi("spend")).toHaveText("$28.00");
      await expect(kpi("recharge")).toHaveText("$125.25");
      await expect(kpi("paying")).toHaveText("2");
      await expect(page.locator(".operations-rankings")).toContainText(
        "__proto__",
      );
      await expect(page.locator(".operations-kpis > article")).toHaveCount(7);
      await expect(page.locator(".operations-notes")).toHaveCount(0);
      await expect(page.locator(".operations-diagnostics")).toHaveCount(0);
      await expect(page.locator('input[type="date"]')).toHaveCount(0);
      await expect(
        page.locator(".operations-breakdowns > article"),
      ).toHaveCount(3);
      await expect(
        page.locator(".recharts-bar-rectangle").first(),
      ).toBeVisible();
      if (width === 1920) {
        const positions = await page
          .locator(".operations-kpis > article")
          .evaluateAll((nodes) =>
            nodes.map((n) => n.getBoundingClientRect().top),
          );
        assert.equal(
          new Set(positions).size,
          2,
          "Seven KPIs use two rows at desktop width",
        );
      }
      if (width === 1920)
        for (const selector of [".operations-breakdowns > article"]) {
          const y = await page
            .locator(selector)
            .evaluateAll((nodes) =>
              nodes.map((n) => n.getBoundingClientRect().top),
            );
          assert.ok(
            y.every((v) => v === y[0]),
            "Desktop cards must share one row",
          );
        }
      if (language === "ar")
        assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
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
      if (language === "en" && width === 390) {
        await page.locator(".operations-chart-data > summary").focus();
        await page.keyboard.press("Enter");
        await expect(
          page.locator(".operations-chart-data tbody tr"),
        ).toHaveCount(7);
        await expect(page.locator(".operations-chart-data")).toContainText(
          "$7.000000000",
        );
        await page.locator(".operations-chart-data > summary").click();
        const periods = page.locator(".operations-period button");
        for (const [index, days] of [
          [2, 30],
          [0, 1],
        ]) {
          await periods.nth(index).click();
          await expect(periods.nth(index)).toHaveAttribute(
            "aria-pressed",
            "true",
          );
          await expect
            .poll(
              () =>
                reports.at(-1).searchParams.get("until") -
                reports.at(-1).searchParams.get("from"),
            )
            .toBe(days * 86400);
          await expect(kpi("recharge")).toHaveText(
            days === 1 ? "$1.00" : "$125.25",
          );
          await expect(kpi("paying")).toHaveText(days === 1 ? "1" : "2");
        }
        await periods.nth(1).click();
        await expect(kpi("requests")).toHaveText("5");
        const refresh = () =>
          page
            .getByRole("button", { name: "Refresh analytics", exact: true })
            .click();
        mode = "error";
        await refresh();
        await expect(page.getByRole("alert")).toContainText(
          "Analytics unavailable",
        );
        await expect(kpi("requests")).toHaveText("—");
        await expect(kpi("recharge")).toHaveText("—");
        await expect(kpi("paying")).toHaveText("—");
        await expect(page.locator(".recharts-bar-rectangle")).toHaveCount(0);
        mode = "empty";
        await refresh();
        await expect(kpi("requests")).toHaveText("0");
        await expect(kpi("success")).toHaveText("—");
        await expect(kpi("spend")).toHaveText("$0.00");
        await expect(kpi("recharge")).toHaveText("$0.00");
        await expect(kpi("paying")).toHaveText("0");
        mode = "legacy";
        await refresh();
        await expect(kpi("requests")).toHaveText("5");
        await expect(kpi("recharge")).toHaveText("—");
        await expect(kpi("paying")).toHaveText("—");
        mode = "failed";
        await refresh();
        await expect(kpi("success")).toHaveText("0.00%");
        checks += 4;
      }
      assert.deepEqual(errors, []);
      assert.ok(requests.every(([method]) => method === "GET"));
      assert.ok(!requests.some(([, path]) => path === "/api/metrics"));
      checks++;
      await context.close();
    }
  console.log(
    `PASS ${checks} admin analytics browser checks; 4 languages, desktop/mobile, light/dark, RTL, accessibility, periods, removed footer/diagnostics, errors/retry, empty and failed requests`,
  );
} finally {
  await browser?.close();
  await server.close();
}

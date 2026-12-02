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
const out = "test-results/accounts-layout";
const fixtures = () =>
  Array.from({ length: 23 }, (_, i) => ({
    id: i + 7,
    username: `fixture-${String(i).padStart(2, "0")}`,
    email: i ? "" : "fixture@example.test",
    role: 1,
    status: i === 1 ? 2 : 1,
    quota: 0,
    quota_nano: i ? "1000000000" : "-1",
    used_quota: 0,
    used_quota_nano: "0",
    group: "default",
    created_at: 1793577600,
    aff_code: "",
    inviter_id: 0,
    directory:
      i === 2
        ? undefined
        : {
            masked_phone: i ? "" : "+86****5678",
            month_spend_nano: i ? "0" : "1000000001",
            key_count: i ? 0 : 3,
            last_call_at: i ? 0 : 1796000000,
            month_from: 1793491200,
            month_until: 1796000001,
          },
  }));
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
      });
      const page = await context.newPage(),
        errors = [],
        requests = [],
        mutations = [];
      page.setDefaultTimeout(15000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      let role = 100;
      let mode = "normal",
        users = fixtures();
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        requests.push([req.method(), url]);
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 7,
            username: "fixture-00",
            role,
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
        else if (path === "/api/user" && req.method() === "PUT") {
          const input = req.postDataJSON();
          mutations.push(input);
          users = users.map((u) =>
            u.id === input.id ? { ...u, status: input.status } : u,
          );
          data = null;
        } else if (path === "/api/user") {
          assert.equal(url.searchParams.get("directory"), "1");
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Fixture unavailable" },
            });
          const query = url.searchParams.get("q") || "";
          const status = url.searchParams.get("status") || "";
          const owner = url.searchParams.get("user_id");
          const normalize = (value) => value.replace(/\s/g, "").toLowerCase();
          const filtered = (mode === "empty" ? [] : users).filter(
            (user) =>
              (!owner || String(user.id) === owner) &&
              (!status || String(user.status) === status) &&
              normalize(
                `${user.username} #${user.id} ${user.directory?.masked_phone || ""}`,
              ).includes(normalize(query)),
          );
          const page = Number(url.searchParams.get("page") || 1);
          data = {
            items: filtered.slice((page - 1) * 20, page * 20),
            total: filtered.length,
            page,
            page_size: 20,
          };
        } else if (/^\/api\/user\/\d+\/activity$/.test(path)) {
          data = {
            user_id: Number(path.split("/")[3]),
            tab: url.searchParams.get("tab"),
            page: Number(url.searchParams.get("page")),
            page_size: 20,
            total: 0,
            items: [],
            concurrency_limit: 37,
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
      await page.goto(`http://127.0.0.1:${port}/console/system/accounts`);
      const table = page.locator(".accounts-table-scroll"),
        rows = table.locator("tbody tr"),
        search = page.locator(".accounts-search input"),
        status = page.locator(".accounts-filters select");
      await expect(page.locator(".accounts-username")).toHaveCount(20);
      await expect(table.locator("thead th")).toHaveCount(10);
      await expect(rows.first()).toContainText("+86****5678");
      await expect(rows.first().locator("td").nth(4)).toHaveText("−<$0.01");
      await expect(rows.first().locator("td").nth(5)).toHaveAttribute(
        "title",
        "$1.000000001",
      );
      await expect(rows.nth(2).locator("td").nth(5)).toHaveText("—");
      await expect(page.locator(".accounts-current")).toHaveCount(1);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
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
      await search.fill("5678");
      await expect(page.locator(".accounts-username")).toHaveCount(1);
      await search.fill("#29");
      await expect(page.locator(".accounts-username")).toHaveText("fixture-22");
      await search.fill("");
      await status.selectOption("2");
      await expect(page.locator(".accounts-username")).toHaveText("fixture-01");
      await status.selectOption("");
      await expect(page.locator(".accounts-username")).toHaveCount(20);
      await page.locator(".accounts-pagination nav button").last().click();
      await expect(page.locator(".accounts-username")).toHaveCount(3);
      await search.fill("fixture-00");
      await expect(page.locator(".accounts-username")).toHaveCount(1);
      await page.locator(".accounts-username").focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".account-detail-heading")).toBeVisible();
      await expect(page.locator("[data-admin-money-user='7']")).toBeVisible();
      await page.screenshot({
        path: `${out}/${language}-${width}-details.png`,
        fullPage: true,
      });
      if (language === "en" && width === 390) {
        await page.locator("[data-admin-money-user='7']").click();
        await expect(page.locator("#admin-top-up-amount")).toBeVisible();
        await expect(page.locator("#admin-top-up-form")).toContainText(
          "fixture-00",
        );
        assert.equal(mutations.length, 0);
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page
          .getByRole("button", { name: "Freeze Account", exact: true })
          .click();
        await expect.poll(() => mutations.length).toBe(1);
        assert.deepEqual(mutations[0], { id: 7, status: 2 });
        await expect(page.locator('.account-detail [data-status="2"]')).toHaveCount(1);
        await page
          .getByRole("button", { name: "Unfreeze Account", exact: true })
          .click();
        await expect.poll(() => mutations.length).toBe(2);
        assert.deepEqual(mutations[1], { id: 7, status: 1 });
        await page.locator(".account-detail-back").click();
        await expect(search).toHaveValue("fixture-00");
        await search.fill("nothing-matches");
        await expect(page.locator(".accounts-empty")).toContainText(
          "No matching accounts",
        );
        await page
          .getByRole("button", { name: "Clear filters", exact: true })
          .click();
        await expect(page.locator(".accounts-username")).toHaveCount(20);
        mode = "error";
        await page.clock.setFixedTime(Date.now() + 120000);
        await page.evaluate(() => {
          window.dispatchEvent(new Event("offline"));
          window.dispatchEvent(new Event("online"));
        });
        await expect(page.getByRole("alert")).toContainText("Failed to load");
        await expect(page.locator(".accounts-username")).toHaveCount(0);
        await expect(page.locator(".accounts-heading")).toContainText(
          "— accounts",
        );
        mode = "empty";
        await page.getByRole("button", { name: "Retry", exact: true }).click();
        await expect(page.locator(".accounts-heading")).toContainText(
          "0 accounts",
        );
        await expect(page.locator(".accounts-empty")).toContainText(
          "No matching accounts",
        );
        role = 10;
        mode = "normal";
        await page.reload();
        await expect(page.locator(".accounts-username")).toHaveCount(20);
        await page.locator(".accounts-username").first().click();
        await expect(page.locator(".account-detail-heading")).toBeVisible();
        await expect(page.locator("[data-admin-money-user]")).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: "Freeze Account", exact: true }),
        ).toBeVisible();
        await page.locator(".account-detail-back").click();
        checks += 7;
      } else await page.locator(".account-detail-back").click();
      assert.deepEqual(errors, []);
      assert.ok(
        requests.every(([method]) => method === "GET" || method === "PUT"),
      );
      checks++;
      await context.close();
    }
  console.log(
    `PASS ${checks} account directory checks; four languages, desktop/mobile, themes, RTL, accessibility, filtering, pagination, details, management, errors and empty data`,
  );
} finally {
  await browser?.close();
  await server.close();
}

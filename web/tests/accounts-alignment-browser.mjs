import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";

process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.ACCOUNTS_OUTPUT ?? "test-results/accounts-alignment-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(60_000);
    return page;
  },
};
const report = [],
  errors = [],
  writes = [];
const time = (value) => Date.parse(value + "Z") / 1000;
const users = [
  {
    id: 6,
    username: "try",
    role: 1,
    quota_nano: "99999577600",
    used_quota_nano: "422400",
    created_at: time("2026-12-16T14:25:00"),
    directory: {
      masked_phone: "+86****5678",
      month_spend_nano: "422400",
      key_count: 1,
      enabled_key_count: 1,
      request_count: "1",
      total_tokens: "90",
      last_call_at: time("2026-12-16T14:27:00"),
      month_from: time("2026-12-01T00:00:00"),
      month_until: time("2026-12-21T15:00:00"),
    },
  },
  {
    id: 7,
    username: "root",
    role: 100,
    quota_nano: "99753208200",
    used_quota_nano: "246791800",
    created_at: time("2026-12-12T18:04:00"),
    directory: {
      masked_phone: "",
      month_spend_nano: "246791800",
      key_count: 4,
      enabled_key_count: 3,
      request_count: "230",
      total_tokens: "42183",
      last_call_at: time("2026-12-21T14:41:00"),
      month_from: time("2026-12-01T00:00:00"),
      month_until: time("2026-12-21T15:00:00"),
    },
  },
].map((user) => ({
  email: "",
  status: 1,
  quota: 0,
  used_quota: 0,
  group: "default",
  aff_code: "",
  inviter_id: 0,
  ...user,
}));

async function a11y(page) {
  const result = await new AxeBuilder({ page })
    .include(".account-directory")
    .analyze();
  assert.deepEqual(
    result.violations
      .filter((v) => ["serious", "critical"].includes(v.impact))
      .map((v) => ({
        id: v.id,
        nodes: v.nodes.map((n) => ({
          target: n.target,
          summary: n.failureSummary,
        })),
      })),
    [],
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
}
async function capture(page, name) {
  await page.screenshot({
    path: output + "/" + name + ".png",
    fullPage: true,
    animations: "disabled",
  });
}
try {
  for (const language of (
    process.env.ACCOUNTS_LANGUAGES ?? "zh,en,ar,ko"
  ).split(",")) {
    for (const width of (process.env.ACCOUNTS_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const theme = width < 640 ? "dark" : "light";
      const page = await openBuild(adapter, current, language, 100, theme);
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (e) => errors.push(e.message));
      let mode = "normal";
      const reads = [];
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (request.method() !== "GET") {
          writes.push({ method: request.method(), path: url.pathname });
          return route.abort();
        }
        if (url.pathname === "/api/user") {
          reads.push(Object.fromEntries(url.searchParams));
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable fixture" },
            });
          let rows = structuredClone(users);
          if (mode === "many")
            rows = Array.from({ length: 23 }, (_, i) => ({
              ...structuredClone(users[0]),
              id: 1000 + i,
              username: "fixture-" + String(i).padStart(2, "0"),
            }));
          if (mode === "legacy")
            rows.forEach((u) => {
              delete u.directory.request_count;
              delete u.directory.total_tokens;
              delete u.directory.enabled_key_count;
            });
          if (mode === "invalid")
            Object.assign(rows[1].directory, {
              request_count: "1e8",
              total_tokens: "-1",
              enabled_key_count: 99,
            });
          if (mode === "large") {
            Object.assign(rows[1], { quota_nano: "-1", used_quota_nano: "1" });
            Object.assign(rows[1].directory, {
              request_count: "9007199254740993",
              total_tokens: "18446744073709551617",
            });
          }
          if (mode === "zero")
            rows.forEach((u) =>
              Object.assign(u.directory, {
                request_count: "0",
                total_tokens: "0",
                key_count: 0,
                enabled_key_count: 0,
                last_call_at: 0,
              }),
            );
          if (mode === "empty") rows = [];
          const q = (url.searchParams.get("q") ?? "")
            .toLowerCase()
            .replace(/\s/g, "");
          const status = url.searchParams.get("status"),
            owner = url.searchParams.get("user_id");
          rows = rows.filter(
            (u) =>
              (!status || String(u.status) === status) &&
              (!owner || String(u.id) === owner) &&
              (!q ||
                u.username.toLowerCase().includes(q) ||
                q.replace(/^#/, "") === String(u.id) ||
                u.directory.masked_phone.endsWith(q)),
          );
          if (mode === "legacy")
            return route.fulfill({ json: { success: true, data: rows } });
          const p = Number(url.searchParams.get("page") ?? 1);
          return route.fulfill({
            json: {
              success: true,
              data: {
                items: rows.slice((p - 1) * 20, p * 20),
                total: rows.length,
                page: p,
                page_size: 20,
              },
            },
          });
        }
        if (/^\/api\/user\/\d+\/activity$/.test(url.pathname))
          return route.fulfill({
            json: {
              success: true,
              data: {
                user_id: Number(url.pathname.split("/")[3]),
                tab: url.searchParams.get("tab"),
                page: Number(url.searchParams.get("page") ?? 1),
                page_size: 20,
                total: 0,
                items: [],
                concurrency_limit: 0,
                concurrency_scope: "platform_per_account",
                concurrency_editable: false,
              },
            },
          });
        return route.fallback();
      });
      await page.setViewportSize({ width, height: 911 });
      await page.goto("https://alignment.test/console/system/accounts");
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const row = (id) => page.locator(`[data-account-id="${id}"]`);
      const search = page.locator(".accounts-search input");
      const status = page.locator(".accounts-filter-actions select").last();
      const refresh = page.locator(".accounts-filter-actions > .button");
      await expect(page.locator(".accounts-username")).toHaveCount(2);
      await expect(page.locator(".accounts-table-scroll th")).toHaveCount(8);
      await expect(
        page.locator(".accounts-filter-actions select").first(),
      ).toBeDisabled();
      await expect(
        page.locator(".accounts-heading-actions > .button"),
      ).toBeDisabled();
      await expect(row(7).locator(".accounts-level-badge")).toHaveText("—");
      await expect(row(6).locator(".accounts-usage > bdi")).toHaveText(
        new Intl.NumberFormat(language).format(1),
      );
      await expect(row(7).locator(".accounts-usage small")).toHaveText(
        new Intl.NumberFormat(language).format(42183),
      );
      await expect(row(7).locator(".accounts-keys")).toHaveText("3 / 4");
      await expect(row(7).locator("td").nth(2)).toHaveAttribute(
        "title",
        "$99.753208200",
      );
      await expect(
        page.locator(".accounts-pagination button").first(),
      ).toBeDisabled();
      await expect(
        page.locator(".accounts-pagination button").last(),
      ).toBeDisabled();
      await expect(page.locator(".accounts-more")).toHaveCount(2);
      const geometry = await page.evaluate(async () => {
        await document.fonts.ready;
        const rect = (selector) => {
          const r = document.querySelector(selector).getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return {
          main: rect("main.admin-content"),
          title: rect(".accounts-title"),
          heading: rect(".account-directory > header"),
          card: rect(".account-directory > .system-table-card"),
          filters: rect(".accounts-filters"),
          search: rect(".accounts-search"),
          actions: rect(".accounts-filter-actions"),
          head: rect(".accounts-table-scroll thead"),
          row: rect("[data-account-id]"),
          footer: rect(".accounts-pagination"),
          columns: [
            ...document.querySelectorAll(".accounts-table-scroll th"),
          ].map((n) => n.getBoundingClientRect().width),
        };
      });
      await writeFile(
        output + "/geometry-" + language + "-" + width + ".json",
        JSON.stringify(geometry, null, 2),
      );
      await capture(page, "accounts-" + language + "-" + width);
      if (width === 1920) {
        assert.equal(geometry.main.width, 1540);
        assert.equal(geometry.card.width, 1460);
        assert.ok(Math.abs(geometry.heading.height - 60) < 3);
        assert.ok(Math.abs(geometry.filters.height - 65) < 3);
        assert.ok(Math.abs(geometry.head.height - 40) < 3);
        assert.ok(Math.abs(geometry.row.height - 71) < 4);
        assert.ok(Math.abs(geometry.footer.height - 58) < 3);
        assert.ok(
          language === "ar"
            ? geometry.search.x >
                geometry.actions.x + geometry.actions.width + 400
            : geometry.actions.x >
                geometry.search.x + geometry.search.width + 400,
        );
        for (const [index, share] of [
          17, 10.5, 13, 13.5, 11, 16, 8, 11,
        ].entries())
          assert.ok(
            Math.abs(
              (geometry.columns[index] / geometry.card.width) * 100 - share,
            ) < 0.2,
          );
      }
      await a11y(page);
      await capture(page, "accounts-" + language + "-" + width);
      await search.fill("try");
      await expect(page.locator(".accounts-username")).toHaveText(["try"]);
      await page
        .locator(".accounts-heading-actions .system-segments button")
        .last()
        .click();
      await expect(page).toHaveURL(/panel=reconciliation/);
      await expect(page.locator(".finance-reconciliation")).toBeVisible();
      await page
        .locator(".accounts-heading-actions .system-segments button")
        .first()
        .click();
      await expect(search).toHaveValue("try");
      await search.fill("5678");
      await expect(page.locator(".accounts-username")).toHaveText(["try"]);
      await search.fill("#7");
      await expect(page.locator(".accounts-username")).toHaveText(["root"]);
      await search.fill("");
      await expect(page.locator(".accounts-username")).toHaveCount(2);
      await row(7).locator(".accounts-more").click();
      await expect(page.locator(".account-detail-heading h1")).toHaveText(
        "root",
      );
      await page.locator(".account-detail-back").click();
      await expect(row(7).locator(".accounts-username")).toBeFocused();
      if (language === "zh" && width === 1920) {
        await row(6).locator(".system-row-actions > .button").first().click();
        await expect(page.locator("#admin-top-up-amount")).toBeVisible();
        await expect(page.locator("#admin-top-up-form")).toContainText("try");
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "取消", exact: true })
          .click();
        await status.selectOption("2");
        await expect(page.locator(".accounts-empty")).toContainText(
          "没有匹配的账号",
        );
        await page
          .getByRole("button", { name: "清除筛选", exact: true })
          .click();
        await expect(page.locator(".accounts-username")).toHaveCount(2);
        mode = "many";
        await refresh.click();
        await expect(page.locator(".accounts-username")).toHaveCount(20);
        await page.locator(".accounts-pagination button").last().click();
        await expect(page.locator(".accounts-username")).toHaveCount(3);
        await expect(page.locator(".accounts-pagination")).toContainText(
          "21–23",
        );
        await search.fill("#1022");
        await expect(page.locator(".accounts-username")).toHaveText([
          "fixture-22",
        ]);
        assert.ok(reads.some((q) => q.page === "1" && q.q === "#1022"));
        mode = "normal";
        await page.reload();
        await expect(page.locator(".accounts-username")).toHaveCount(2);
        for (const next of [
          "legacy",
          "invalid",
          "zero",
          "large",
          "empty",
          "error",
        ]) {
          mode = next;
          const response = page.waitForResponse(
            (res) => new URL(res.url()).pathname === "/api/user",
          );
          await refresh.click();
          await response;
          await expect(refresh).toBeEnabled();
          if (next === "legacy" || next === "invalid") {
            await expect(row(7).locator(".accounts-usage > bdi")).toHaveText(
              "—",
            );
            await expect(row(7).locator(".accounts-usage small")).toHaveText(
              "—",
            );
            await expect(row(7).locator(".accounts-keys")).toHaveText("— / 4");
          } else if (next === "zero") {
            await expect(row(7).locator(".accounts-usage > bdi")).toHaveText(
              "0",
            );
            await expect(row(7).locator(".accounts-keys")).toHaveText("0 / 0");
          } else if (next === "large") {
            await expect(row(7).locator(".accounts-usage > bdi")).toHaveText(
              BigInt("9007199254740993").toLocaleString(language),
            );
            await expect(
              row(7).locator(".accounts-usage small bdi"),
            ).toHaveAttribute(
              "title",
              BigInt("18446744073709551617").toLocaleString(language),
            );
            await expect(row(7).locator(".accounts-negative")).toHaveCount(1);
            await expect(row(7).locator("td").nth(2)).toHaveAttribute(
              "title",
              "−$0.000000001",
            );
          } else if (next === "empty") {
            await expect(page.locator(".accounts-username")).toHaveCount(0);
            await expect(page.locator(".accounts-pagination")).toContainText(
              "共 0 条",
            );
          } else {
            await expect(
              page.locator(".accounts-empty [role=alert]"),
            ).toBeVisible();
            await expect(page.locator(".accounts-pagination")).toHaveCount(0);
          }
          await a11y(page);
          await capture(page, "accounts-" + next);
        }
        mode = "normal";
        await page.getByRole("button", { name: "重试", exact: true }).click();
        await expect(page.locator(".accounts-username")).toHaveCount(2);
        report.push({
          checked:
            "root adjustment cancelled, status, pagination, page reset, legacy, malformed, zero, exact large tokens, negative money, empty, error and retry",
        });
      }
      report.push({
        language,
        width,
        theme,
        geometry,
        checked:
          "layout, search, reconciliation, detail and focus, unknown levels, a11y and overflow",
      });
      await writeFile(
        output + "/report.json",
        JSON.stringify({ report, writes, errors }, null, 2),
      );
      console.log("PASS", language, width);
      await page.context().close();
    }
  }
  if (!process.env.ACCOUNTS_SKIP_ROLES)
    for (const role of [1, 5, 10]) {
      const page = await openBuild(adapter, current, "zh", role);
      await page.route(/\/api\/user\?/, async (route) =>
        route.fulfill({
          json: {
            success: true,
            data: { items: users, total: 2, page: 1, page_size: 20 },
          },
        }),
      );
      await page.goto("https://alignment.test/console/system/accounts");
      if (role === 10) {
        await expect(page.locator(".accounts-username")).toHaveCount(2);
        await expect(
          page.locator(".system-row-actions .button:not(.accounts-more)"),
        ).toHaveCount(0);
      } else await expect(page.locator(".account-directory")).toHaveCount(0);
      report.push({
        role,
        checked: "account page permission and Root-only adjustment",
      });
      console.log("PASS role", role);
      await page.context().close();
    }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  await writeFile(
    output + "/report.json",
    JSON.stringify({ report, writes, errors }, null, 2),
  );
} finally {
  await browser.close();
}

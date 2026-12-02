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
const vite = await createServer({
  server: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
let browser,
  checks = 0;
try {
  await vite.listen();
  browser = await chromium.launch({ channel: "chrome", headless: true });
  await mkdir("test-results/audit-layout", { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  const rows = Array.from({ length: 45 }, (_, index) => ({
    id: 45 - index,
    user_id: index % 3 ? 2 : 1,
    username: index % 3 ? "former-admin" : "recorded-root",
    method: index % 2 ? "POST" : "PUT",
    path: `/api/option/upstream/${45 - index}`,
    status: index % 5 ? 200 : 403,
    ip: "192.0.2.10",
    created_at: now - (index % 4) * 86400,
    reason: index === 0 ? "Literal %_! <script>fixture</script>" : "",
  }));
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage(),
        errors = [],
        requests = [];
      let mode = "normal",
        role = 100,
        optionFailure = false;
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          url = new URL(request.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        requests.push(url.pathname + url.search);
        assert.equal(request.method(), "GET");
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "audit-fixture",
            role,
            group: "default",
            status: 1,
          };
        else if (path === "/api/public/region")
          data = {
            id: "default",
            revision: 1,
            default_language: language,
            supported_languages: ["zh", "en", "ar", "ko"],
            currency: "USD",
            accounting_currency: "USD",
            timezone: "UTC",
            country_code: "",
            feature_flags: {},
            phone_login_enabled: false,
            registration_enabled: true,
            legal_version: "",
          };
        else if (path === "/api/audit/options") {
          if (optionFailure)
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          data = {
            actors: ["recorded-root", "former-admin"],
            methods: ["POST", "PUT"],
            actors_limited: false,
          };
        } else if (path === "/api/audit") {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          const q = url.searchParams;
          let selected = rows.filter(
            (row) =>
              (!q.get("method") || row.method === q.get("method")) &&
              (!q.get("actor") || row.username === q.get("actor")) &&
              (!q.get("q") ||
                `${row.path} ${row.username} ${row.reason} ${row.method}`
                  .toLowerCase()
                  .includes(q.get("q").toLowerCase())) &&
              (!q.get("days") ||
                row.created_at >= now - Number(q.get("days")) * 86400),
          );
          if (mode === "empty") selected = [];
          const p = Number(q.get("p") ?? 1);
          data = {
            items: selected.slice((p - 1) * 20, p * 20),
            total: selected.length,
          };
          if (mode === "malformed")
            data = { items: [rows[0], rows[0]], total: 2 };
        }
        await route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${port}/console/system/audit`);
      const main = page.locator(".audit-log");
      await expect(main.locator("[data-audit-id]")).toHaveCount(20);
      assert.equal(await main.locator("thead th").count(), 6);
      assert.equal(await main.locator(".audit-filters select").count(), 3);
      assert.equal(
        await main
          .locator(".audit-context")
          .evaluate((node) => getComputedStyle(node).paddingTop),
        "0px",
      );
      assert.equal(
        await main
          .locator("tbody td")
          .first()
          .evaluate((node) => getComputedStyle(node).paddingTop),
        "14px",
      );
      await expect(main.locator("[data-audit-id='45']")).toContainText(
        "<script>fixture</script>",
      );
      assert.equal(await main.locator("script").count(), 0);
      assert.ok(
        (await main.locator("time").first().innerText()).endsWith("UTC"),
      );
      assert.equal(
        await page.locator(".management-section-navigation").count(),
        0,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      assert.equal(
        await page.locator("html").getAttribute("dir"),
        language === "ar" ? "rtl" : "ltr",
      );
      const axe = await new AxeBuilder({ page })
        .include(".audit-log")
        .analyze();
      assert.deepEqual(
        axe.violations
          .filter((item) => ["serious", "critical"].includes(item.impact))
          .map((item) => ({
            id: item.id,
            nodes: item.nodes.map((node) => node.target),
          })),
        [],
      );
      await page.screenshot({
        path: `test-results/audit-layout/${language}-${width}.png`,
        fullPage: true,
      });
      checks++;
      if (width === 390 && ["en", "ar"].includes(language)) {
        const scroll = main.locator(".audit-scroll");
        await scroll.focus();
        await page.keyboard.press(
          language === "ar" ? "ArrowLeft" : "ArrowRight",
        );
        await expect
          .poll(() => scroll.evaluate((node) => Math.abs(node.scrollLeft)))
          .toBeGreaterThan(0);
        mode = "empty";
        await page.reload();
        await expect(main.locator(".audit-empty")).toBeVisible();
        const box = await main.locator(".audit-empty").boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width);
        await page.screenshot({
          path: `test-results/audit-layout/${language}-empty-mobile.png`,
          fullPage: true,
        });
        checks++;
        mode = "error";
        await page.reload();
        await expect(main.getByRole("alert")).toBeVisible();
        const errorBox = await main.getByRole("alert").boundingBox();
        assert.ok(errorBox.x >= 0 && errorBox.x + errorBox.width <= width);
        mode = "normal";
        await main.getByRole("alert").getByRole("button").focus();
        await page.keyboard.press("Enter");
        await expect(main.locator("[data-audit-id]")).toHaveCount(20);
        checks++;
      }
      await main.locator(".audit-pagination button").last().click();
      await expect(main.locator("[data-audit-id]").first()).toHaveAttribute(
        "data-audit-id",
        "25",
      );
      await expect(main.locator(".audit-pagination nav > span")).toHaveText(
        "2 / 3",
      );
      assert.ok(requests.some((url) => url.includes("p=2&page_size=20")));
      await main
        .locator(".audit-filters select")
        .nth(1)
        .selectOption("former-admin");
      await expect(main.locator(".audit-pagination nav > span")).toHaveText(
        "1 / 2",
      );
      const filtered = await main.locator("tbody tr").allTextContents();
      assert.ok(filtered.every((text) => text.includes("former-admin")));
      checks++;
      if (language === "en" && width === 1920) {
        await main.locator(".audit-filters select").first().selectOption("PUT");
        await main.locator(".audit-filters select").last().selectOption("1");
        await expect(main.locator(".audit-pagination nav > span")).toHaveText(
          "1 / 1",
        );
        const expected = rows.filter(
          (row) =>
            row.username === "former-admin" &&
            row.method === "PUT" &&
            row.created_at >= now - 86400,
        );
        await expect(main.locator("[data-audit-id]")).toHaveCount(
          expected.length,
        );
        assert.ok(
          requests.some(
            (url) =>
              url.includes("method=PUT") &&
              url.includes("actor=former-admin") &&
              url.includes("days=1"),
          ),
        );
        checks++;
        await main.locator(".audit-filters select").first().selectOption("");
        await main.locator(".audit-filters select").nth(1).selectOption("");
        await main.locator(".audit-filters select").last().selectOption("all");
        await main.getByRole("textbox").fill("%_!");
        await expect(main.locator("[data-audit-id]")).toHaveCount(1);
        await expect(main.locator("[data-audit-id]")).toHaveAttribute(
          "data-audit-id",
          "45",
        );
        assert.ok(requests.some((url) => url.includes("q=%25_%21")));
        checks++;
        await main.getByRole("textbox").fill("no-match");
        await expect(
          main.getByText("No matching audit records", { exact: true }),
        ).toBeVisible();
        await expect(
          main.locator(".audit-pagination button").last(),
        ).toBeDisabled();
        checks++;
        await main.getByRole("textbox").fill("");
        await expect(main.locator("[data-audit-id]")).toHaveCount(20);
        mode = "error";
        await main
          .getByRole("button", { name: "Refresh", exact: true })
          .click();
        await expect(main.getByRole("alert")).toBeVisible();
        await expect(main.locator("[data-audit-id]")).toHaveCount(0);
        await expect(main.locator(".audit-pagination nav > span")).toHaveText(
          "— / —",
        );
        mode = "normal";
        await main.getByRole("button", { name: "Retry", exact: true }).focus();
        await page.keyboard.press("Enter");
        await expect(main.locator("[data-audit-id]")).toHaveCount(20);
        checks++;
        for (const next of ["malformed", "empty"]) {
          mode = next;
          await page.reload();
          if (next === "malformed")
            await expect(main.getByRole("alert")).toBeVisible();
          else
            await expect(
              main.getByText("No matching audit records", { exact: true }),
            ).toBeVisible();
          await expect(main.locator("[data-audit-id]")).toHaveCount(0);
          checks++;
        }
        mode = "normal";
        optionFailure = true;
        role = 10;
        await page.reload();
        await expect(main.getByRole("status")).toContainText(
          "Filter options unavailable",
        );
        await expect(main.locator("[data-audit-id]")).toHaveCount(20);
        await main.getByRole("textbox").fill("former-admin");
        await expect(main.locator(".audit-pagination > span")).toContainText(
          "30",
        );
        checks++;
        role = 1;
        const count = requests.length;
        await page.reload();
        await expect(page.locator(".audit-log")).toHaveCount(0);
        assert.ok(
          !requests.slice(count).some((url) => url.startsWith("/api/audit")),
        );
        checks++;
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`Audit layout: ${checks} checks passed`);
} finally {
  await browser?.close();
  await vite.close();
}

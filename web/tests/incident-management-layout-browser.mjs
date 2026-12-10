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
  await mkdir("test-results/incident-management-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage(),
        errors = [],
        writes = [],
        reads = [];
      let mode = "normal",
        role = 100;
      const incidents = ["monitoring", "resolved"].map((status, i) => ({
        id: i + 1,
        title: i === 0 ? "Saved service incident" : "Saved resolved incident",
        description: "Initial notice from the server.",
        component: i === 0 ? "Anthropic" : "Google",
        severity: "warning",
        status,
        created_at: 1796000000,
        updated_at: 1796001000,
        revision: 0,
        resolved_at: i === 1 ? 1796001000 : undefined,
        latest_update: {
          id: (i + 1) * 10 + 2,
          incident_id: i + 1,
          status,
          message:
            i === 0
              ? "Latest saved monitoring message."
              : "Latest saved recovery message.",
          created_at: 1796001000,
        },
      }));
      const updates = new Map(
        incidents.map((row) => [
          row.id,
          [
            {
              id: row.id * 10 + 1,
              incident_id: row.id,
              status: "identified",
              message: "Earlier saved handling message.",
              created_at: 1796000500,
            },
            row.latest_update,
          ],
        ]),
      );
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (req.method() !== "GET") {
          const body = req.postDataJSON();
          writes.push({ path, method: req.method(), body });
          if (mode === "write-failure")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Injected failure" },
            });
          if (req.method() === "PUT") {
            const id = Number(path.split("/").pop()),
              row = incidents.find((entry) => entry.id === id);
            assert.ok(row);
            assert.deepEqual(Object.keys(body).sort(), [
              "expected_revision",
              "message",
              "public",
              "status",
            ]);
            if (mode === "write-conflict") {
              row.revision++;
              row.status = "resolved";
            }
            if (body.expected_revision !== row.revision)
              return route.fulfill({
                status: 409,
                json: { success: false, message: "Incident changed" },
              });
            const update = {
              id: row.latest_update.id + 1,
              incident_id: id,
              status: body.status,
              message: body.message,
              public: body.public,
              created_at: 1796001500,
            };
            updates.get(id).push(update);
            Object.assign(row, {
              latest_update: update,
              status: body.status,
              updated_at: update.created_at,
              revision: row.revision + 1,
            });
            return route.fulfill({ json: { success: true, data: update } });
          }
          assert.equal(path, "/api/incident");
          const row = {
            ...incidents[0],
            id: 3,
            title: body.title,
            description: body.description,
            component: body.component,
            status: "investigating",
            latest_update: undefined,
          };
          incidents.unshift(row);
          return route.fulfill({ json: { success: true, data: row } });
        }
        reads.push(path);
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "incident-fixture",
            role,
            group: "default",
            status: 1,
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
        else if (path === "/api/incident") {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          data =
            mode === "empty"
              ? null
              : mode === "malformed"
                ? [{ id: "invalid" }]
                : incidents;
        } else if (/^\/api\/incident\/\d+$/.test(path)) {
          const id = Number(path.split("/").pop());
          if (mode === "history-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          data = {
            incident: incidents.find((row) => row.id === id),
            updates: updates.get(id) ?? [],
          };
        } else return route.fulfill({ json: { success: true, data: [] } });
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${port}/console/system/incidents`);
      const main = page.locator(".incident-management"),
        active = () => main.locator('[data-managed-incident="1"]'),
        resolved = () => main.locator('[data-managed-incident="2"]');
      await expect(main.locator("[data-managed-incident]")).toHaveCount(2);
      await expect(
        main.locator(
          '[data-incident-section="active"] [data-managed-incident]',
        ),
      ).toHaveCount(1);
      await expect(
        main.locator(
          '[data-incident-section="resolved"] [data-managed-incident]',
        ),
      ).toHaveCount(1);
      await expect(active()).toContainText("Latest saved monitoring message.");
      await expect(resolved()).toContainText("Latest saved recovery message.");
      assert.ok(!reads.includes("/api/incident/1"));
      await expect(
        main.locator('.im-actions a[href="/status"]'),
      ).toHaveAttribute("target", "_blank");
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
        .include("main")
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      assert.deepEqual(
        axe.violations
          .filter((v) => ["serious", "critical"].includes(v.impact))
          .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
        [],
      );
      await page.screenshot({
        path: `test-results/incident-management-layout/${language}-${width}.png`,
        fullPage: true,
      });
      checks++;
      await active().locator("summary").click();
      await expect(active().locator(".im-timeline")).toContainText(
        "Earlier saved handling message.",
      );
      await expect(active().locator(".im-timeline")).toContainText(
        "Initial notice from the server.",
      );
      checks++;
      const trigger = active().locator(".im-item-actions button");
      await trigger.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(trigger).toBeFocused();
      assert.deepEqual(writes, []);
      checks++;
      if (language === "en" && width === 1920) {
        await trigger.click();
        await page.locator("#incident-update-message").fill("Preserved draft");
        await expect(page.locator("#incident-update-public")).not.toBeChecked();
        await page.screenshot({ path: "test-results/incident-management-layout/internal-note-dialog.png", fullPage: true });
        await page.keyboard.press("Escape");
        await expect(page.getByRole("alertdialog")).toBeVisible();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await expect(page.locator("#incident-update-message")).toHaveValue(
          "Preserved draft",
        );
        checks++;
        mode = "write-failure";
        await page
          .getByRole("button", { name: "Submit update", exact: true })
          .click();
        await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
        await expect(page.locator("#incident-update-message")).toHaveValue(
          "Preserved draft",
        );
        await expect(page.locator(".im-result-check")).toContainText(
          "Latest saved monitoring message.",
        );
        checks++;
        mode = "normal";
        await page.locator("#incident-update-status").selectOption("resolved");
        await page
          .getByRole("button", { name: "Submit update", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(
          main.locator(
            '[data-incident-section="resolved"] [data-managed-incident]',
          ),
        ).toHaveCount(2);
        assert.equal(writes.length, 2);
        assert.deepEqual(writes[1], {
          path: "/api/incident/1",
          method: "PUT",
          body: {
            status: "resolved",
            message: "Preserved draft",
            expected_revision: 0,
            public: false,
          },
        });
        checks++;
        await active().locator(".im-item-actions button").click();
        await page
          .locator("#incident-update-status")
          .selectOption("investigating");
        await page
          .locator("#incident-update-message")
          .fill("Reopened with explanation");
        await page
          .getByRole("button", { name: "Submit update", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(
          main.locator(
            '[data-incident-section="active"] [data-managed-incident]',
          ),
        ).toHaveCount(1);
        checks++;
        await active().locator(".im-item-actions button").click();
        await page.locator("#incident-update-message").fill("Concurrent draft");
        mode = "write-conflict";
        await page
          .getByRole("button", { name: "Submit update", exact: true })
          .click();
        await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
          "Another administrator",
        );
        await page
          .getByRole("button", { name: "Load current state", exact: true })
          .click();
        await expect(page.locator("#incident-update-status")).toHaveValue(
          "resolved",
        );
        await expect(page.locator("#incident-update-message")).toHaveValue(
          "Concurrent draft",
        );
        mode = "normal";
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "Discard draft", exact: true })
          .click();
        checks++;
        await main
          .getByRole("button", { name: "Publish incident", exact: true })
          .click();
        await page.locator("#admin-incident-title").fill("New saved incident");
        await page
          .locator("#admin-incident-content")
          .fill("New incident explanation");
        await page.locator('button[form="admin-incident-form"]').click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(main).toContainText("New saved incident");
        checks++;
        for (const next of ["history-error", "error", "malformed", "empty"]) {
          mode = next;
          await page.reload();
          await expect(main).toBeVisible();
          if (next === "history-error") {
            await active().locator("summary").click();
            await expect(active().getByRole("alert")).toBeVisible();
            mode = "normal";
            await active()
              .getByRole("button", { name: "Retry", exact: true })
              .click();
            await expect(active().locator(".im-timeline")).toContainText(
              "Earlier saved handling message.",
            );
          } else if (next === "empty") {
            await expect(main.locator(".im-empty")).toHaveCount(3);
            await expect(main.getByRole("alert")).toHaveCount(0);
          } else {
            await expect(main.getByRole("alert")).toBeVisible();
            await expect(main.locator("[data-managed-incident]")).toHaveCount(
              0,
            );
            mode = "normal";
            await main
              .getByRole("button", { name: "Retry", exact: true })
              .click();
            await expect(main.locator("[data-managed-incident]")).toHaveCount(
              3,
            );
          }
          checks++;
        }
        role = 1;
        const count = reads.length;
        await page.reload();
        await expect(page.locator(".incident-management")).toHaveCount(0);
        assert.ok(!reads.slice(count).includes("/api/incident"));
        checks++;
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`Incident management layout: ${checks} checks passed`);
} finally {
  await browser?.close();
  await vite.close();
}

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
  await mkdir("test-results/service-groups-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors = [],
        writes = [],
        reads = [];
      let mode = "normal",
        version = 2,
        role = 100;
      const groups = ["common", "private", "disabled"].map((id, i) => ({
        id: i + 1,
        group_id: id,
        name:
          id === "common"
            ? "Public group"
            : id === "private"
              ? "Private group"
              : "Disabled group",
        description: "Stored server definition",
        revision: 1,
        enabled: id !== "disabled",
        visibility: id === "private" ? "custom" : "common",
        account_ids: id === "private" ? ["9223372036854775807"] : [],
        multiplier: id === "private" ? "1.2" : "0.8",
        created_at: 0,
        updated_at: 1,
        sla: {
          revision: id === "common" ? 1 : 0,
          updated_at: id === "common" ? 1793491200 : 0,
          targets:
            id === "common"
              ? { success_rate_ppm: 995000, p95_latency_ms: 800 }
              : null,
        },
      }));
      const ratios = {
        common: 0.8,
        private: 1.2,
        default: 1,
        "legacy-zero": 0,
      };
      let routingPolicy = { group_id: "common", group_record_id: 0, revision: 0, revision_guard: true, max_resource_ratio: "1", minimum_quality: "S2", price_tier: null, require_scored: false };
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
          url = new URL(req.url()),
          path = url.pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (req.method() !== "GET") {
          const body = req.postDataJSON();
          writes.push({ path, body });
          if (mode === "conflict")
            return route.fulfill({
              status: 409,
              json: { success: false, message: "Stale configuration" },
            });
          if (path === "/api/service-group/common/routing") {
            assert.equal(body.expected_group_id, 1);
            assert.equal(body.expected_revision, routingPolicy.revision);
            routingPolicy = { ...routingPolicy, ...body, group_record_id: 1, revision: routingPolicy.revision + 1 };
            return route.fulfill({ json: { success: true, data: routingPolicy } });
          }
          assert.equal(path, "/api/service-group");
          const group = groups.find((g) => g.group_id === body.group_id);
          assert.equal(body.expected_group_id, group.id);
          assert.equal(body.expected_revision, group.revision);
          assert.equal(body.expected_option_version, version);
          assert.deepEqual(body.account_ids, group.account_ids);
          Object.assign(group, { ...body, revision: group.revision + 1 });
          if (group.enabled) ratios[group.group_id] = Number(group.multiplier);
          else delete ratios[group.group_id];
          version++;
          return route.fulfill({ json: { success: true, data: group } });
        }
        reads.push(path);
        let data;
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "groups-fixture",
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
        else if (path === "/api/service-group/common/routing") data = routingPolicy;
        else if (path === "/api/service-group/configuration") {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          assert.equal(url.searchParams.get("overview"), "1");
          data = {
            groups: mode === "empty" ? [] : groups,
            group_ratios: mode === "empty" ? {} : ratios,
            option_version: version,
            loaded_option_version: version,
            revision_guards: true,
            option_version_guard: true,
            account_access_guard: true,
            account_list_validation: true,
          };
          if (mode !== "legacy-server")
            data.overview = Object.fromEntries(
              [
                ...new Set([
                  ...Object.keys(ratios),
                  ...groups.map((g) => g.group_id),
                ]),
              ].map((id) => [
                id,
                {
                  available_models: groups.find((g) => g.group_id === id)
                    ?.enabled
                    ? 3
                    : 0,
                  bound_keys: id === "common" ? 12 : id === "private" ? 4 : 0,
                  status_included: id === "common" && groups[0].enabled,
                  routing_policy: id === "common" ? routingPolicy : undefined,
                },
              ]),
            );
          if (mode === "malformed") data.overview.common.bound_keys = -1;
        } else if (path === "/api/service-group") data = groups;
        else
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${port}/console/system/groups`);
      await expect(page.locator("[data-config-group]"))
        .toHaveCount(5)
        .catch(async (error) => {
          console.error(
            JSON.stringify({
              errors,
              reads,
              text: await page.locator("body").innerText(),
            }),
          );
          throw error;
        });
      await expect(page.locator(".sgm-table th")).toHaveCount(10);
      await expect(
        page.locator("[data-config-group=common] .sgm-targets"),
      ).toContainText("99.5%");
      await expect(
        page.locator("[data-config-group=common] .sgm-number").last(),
      ).toHaveText("12");
      await expect(
        page.locator("[data-config-group=legacy-zero] .sgm-ratio"),
      ).toHaveText("0×");
      await expect(page.locator(".management-section-navigation")).toHaveCount(
        0,
      );
      await expect(page.locator(".service-group-targets")).toHaveCount(0);
      await expect(page.locator(".sgm-additional")).toHaveCount(0);
      await expect(
        page.locator(".service-group-management > .sgm-footnote"),
      ).toBeVisible();
      assert.ok(!reads.includes("/api/service-group"));
      assert.ok(
        await page
          .locator(".sgm-table th")
          .evaluateAll((nodes) =>
            nodes.every((n) => n.scrollWidth <= n.clientWidth + 1),
          ),
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      if (language === "ar")
        assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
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
        path: `test-results/service-groups-layout/${language}-${width}.png`,
        fullPage: true,
      });
      checks++;
      const cancel = () =>
        page.getByRole("button", {
          name:
            language === "zh" ? "取消" : language === "ar" ? "إلغاء" : "Cancel",
          exact: true,
        });
      if (width === 390) {
        const toggle = page
          .locator("[data-config-group=common]")
          .getByRole("switch");
        await toggle.click();
        await expect(page.getByRole("dialog")).toBeVisible();
        assert.equal(writes.length, 0);
        await cancel().click();
        await expect(toggle).toBeFocused();
        await expect(toggle).toHaveAttribute("aria-checked", "true");
        await page.screenshot({
          path: `test-results/service-groups-layout/${language}-${width}-actions.png`,
        });
        checks++;
      }
      if (language === "en" && width === 1920) {
        const toggle = page
          .locator("[data-config-group=private]")
          .getByRole("switch");
        await toggle.focus();
        await page.keyboard.press("Space");
        await expect(page.getByRole("dialog")).toContainText(
          "9223372036854775807",
        );
        assert.equal(writes.length, 0);
        await page
          .getByRole("button", { name: "Confirm group changes", exact: true })
          .click();
        await expect(toggle).toHaveAttribute("aria-checked", "false");
        assert.equal(writes.length, 1);
        assert.equal(writes[0].body.enabled, false);
        assert.deepEqual(writes[0].body.account_ids, ["9223372036854775807"]);
        checks++;
        await page
          .locator("[data-config-group=common]")
          .getByRole("button", { name: "Edit group common", exact: true })
          .click();
        await page
          .getByRole("textbox", { name: "Group name", exact: true })
          .fill("Retained draft");
        await page
          .getByRole("button", { name: "Review group changes", exact: true })
          .click();
        mode = "conflict";
        await page
          .getByRole("button", { name: "Confirm group changes", exact: true })
          .click();
        await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
        await page
          .getByRole("button", { name: "Back to edit", exact: true })
          .click();
        await expect(
          page.getByRole("textbox", { name: "Group name", exact: true }),
        ).toHaveValue("Retained draft");
        await page
          .getByRole("button", { name: "Delete definition", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toContainText(
          "Delete definition and its ratio",
        );
        await cancel().click();
        checks++;
        mode = "normal";
        await page.getByRole("button", { name: "Configure group routing common", exact: true }).click();
        const routingDialog = page.getByRole("dialog");
        await expect(routingDialog.getByRole("button", { name: "Save policy", exact: true })).toBeDisabled();
        await routingDialog.getByRole("checkbox").first().check();
        await routingDialog.locator('input[type="number"]').fill("10");
        await routingDialog.getByRole("textbox", { name: "Maximum procurement ratio", exact: true }).fill("0.7");
        await routingDialog.getByRole("combobox").selectOption("S1");
        await routingDialog.getByRole("checkbox").last().check();
        await page.screenshot({ path: "test-results/service-groups-layout/routing-policy.png" });
        await routingDialog.getByRole("button", { name: "Save policy", exact: true }).click();
        await expect(page.getByRole("button", { name: "Configure group routing common", exact: true })).toHaveText("T10 / S1");
        assert.equal(ratios.common, 0.8);
        assert.equal(routingPolicy.require_scored, true);
        checks++;
        for (const failure of ["error", "malformed"]) {
          mode = failure;
          await page.reload();
          await expect(
            page.locator(".service-group-management > [role=alert]"),
          ).toBeVisible();
          await expect(page.locator("[data-config-group]")).toHaveCount(0);
          await expect(
            page.getByRole("button", { name: "Add group", exact: true }),
          ).toBeDisabled();
          checks++;
        }
        mode = "legacy-server";
        await page.reload();
        await expect(page.locator("[data-config-group]")).toHaveCount(5);
        await expect(
          page.locator("[data-config-group=common] .sgm-number").first(),
        ).toHaveText("—");
        mode = "empty";
        await page.reload();
        await expect(page.locator(".sgm-table tbody")).toHaveText(
          "No matching groups",
        );
        checks++;
        mode = "normal";
        role = 1;
        const before = reads.filter(
          (path) => path === "/api/service-group/configuration",
        ).length;
        await page.reload();
        await expect(page.locator("[data-config-group]")).toHaveCount(0);
        await expect(page.locator("main")).toContainText(
          "System administrator access required",
        );
        assert.equal(
          reads.filter((path) => path === "/api/service-group/configuration")
            .length,
          before,
        );
        checks++;
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`Service group layout: ${checks} checks passed`);
} finally {
  await browser?.close();
  await vite.close();
}

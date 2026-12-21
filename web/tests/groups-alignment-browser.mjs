import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 20000 });
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.GROUPS_OUTPUT ?? "test-results/groups-alignment-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(60000);
    return page;
  },
};
const report = [],
  writes = [],
  errors = [];
const baseGroups = [
  ["default", "Default", "1"],
  ["standard", "标准分组", "0.8"],
  ["economy", "经济分组", "0.4"],
  ["basic", "基础分组", "0.6"],
  ["max", "max", "1"],
].map(([group_id, name, multiplier], i) => ({
  id: i + 1,
  revision: 1,
  group_id,
  name,
  multiplier,
  description: "",
  enabled: true,
  visibility: group_id === "economy" ? "custom" : "common",
  account_ids: group_id === "economy" ? ["1", "9007199254740993"] : [],
  created_at: 0,
  updated_at: 1,
  sla: {
    revision: 1,
    updated_at: 1,
    targets: { success_rate_ppm: 995000, p95_latency_ms: 800 },
  },
}));
function resources() {
  const instances = [],
    placements = {};
  for (const [group, number] of [
    ["default", 1],
    ["standard", 2],
    ["basic", 3],
    ["max", 4],
  ]) {
    for (let i = 0; i < number; i++) {
      const id = group + "-" + i;
      instances.push({
        id,
        channelId: "upstream",
        upstreamModel: "actual-model",
        canonicalModel: "actual-model",
        protocols: ["OpenAI"],
        capabilities: ["text"],
        contextLength: 128000,
        region: "",
        status: "available",
        latencyMs: 80,
      });
      placements[id] = {
        modelId: "actual-model",
        groupIds: [group],
        enabled: true,
      };
    }
  }
  return {
    revision: 1,
    updated_at: 1,
    affects_gateway_routing: false,
    regions: {},
    placements,
    snapshot: {
      id: "fixture",
      sequence: 1,
      source: "isolated",
      publishedAt: "2026-12-21T00:00:00Z",
      receivedAt: "2026-12-21T00:00:01Z",
      channels: [
        { id: "upstream", name: "Upstream", provider: "test", enabled: true },
      ],
      instances,
    },
  };
}
async function a11y(page, selector) {
  const result = await new AxeBuilder({ page }).include(selector).analyze();
  assert.deepEqual(
    result.violations
      .filter((v) => ["serious", "critical"].includes(v.impact))
      .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.failureSummary) })),
    [],
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await page.bringToFront();
}
async function capture(page, name, fullPage = true) {
  await page.screenshot({
    path: output + "/" + name + ".png",
    fullPage,
    animations: "disabled",
  });
}
try {
  for (const language of (process.env.GROUPS_LANGUAGES ?? "zh,en,ar,ko").split(
    ",",
  ))
    for (const width of (process.env.GROUPS_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const theme = width < 640 ? "dark" : "light";
      const page = await openBuild(adapter, current, language, 100, theme);
      page.setDefaultTimeout(20000);
      page.on("pageerror", (error) => errors.push(error.message));
      let groups = structuredClone(baseGroups),
        ratios = Object.fromEntries(
          baseGroups.map((g) => [g.group_id, Number(g.multiplier)]),
        ),
        version = 7,
        mode = "normal",
        writeMode = "normal";
      let routing = {
        group_id: "default",
        group_record_id: 1,
        revision: 0,
        revision_guard: true,
        max_resource_ratio: "1",
        minimum_quality: "S2",
        price_tier: null,
        require_scored: false,
      };
      const reads = [];
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        const fail = (message, status = 503) =>
          route.fulfill({ status, json: { success: false, message } });
        if (req.method() !== "GET") {
          const body = req.postDataJSON();
          writes.push({ method: req.method(), path, body });
          if (path === "/api/service-group/default/routing") {
            assert.equal(body.expected_group_id, 1);
            assert.equal(body.expected_revision, routing.revision);
            routing = { ...routing, ...body, revision: routing.revision + 1 };
            return route.fulfill({ json: { success: true, data: routing } });
          }
          assert.ok(
            path === "/api/service-group" ||
              (req.method() === "DELETE" &&
                path.startsWith("/api/service-group/")),
            path,
          );
          const id =
            req.method() === "DELETE"
              ? decodeURIComponent(path.split("/").at(-1))
              : body.group_id;
          const group = groups.find((g) => g.group_id === id);
          assert.equal(body.expected_group_id, group?.id ?? 0);
          assert.equal(body.expected_revision, group?.revision ?? 0);
          assert.equal(body.expected_option_version, version);
          if (writeMode === "conflict") {
            if (group) group.revision++;
            version++;
            return fail("Conflict", 409);
          }
          if (writeMode === "reject") return fail("Unknown account", 400);
          if (req.method() === "DELETE") {
            groups = groups.filter((g) => g.group_id !== id);
            delete ratios[id];
            version++;
            return route.fulfill({ json: { success: true, data: null } });
          }
          assert.ok(
            Number(body.multiplier) > 0 && Number(body.multiplier) <= 100,
          );
          if (group?.visibility === "custom" && body.visibility === "custom")
            assert.deepEqual(body.account_ids, group.account_ids);
          const next = {
            ...(group ?? { id: 100, created_at: 0, updated_at: 1 }),
            ...body,
            revision: (group?.revision ?? 0) + 1,
          };
          groups = [...groups.filter((g) => g.group_id !== id), next];
          if (next.enabled) ratios[id] = Number(next.multiplier);
          else delete ratios[id];
          version++;
          return route.fulfill({ json: { success: true, data: next } });
        }
        reads.push(path);
        let data;
        if (path === "/api/service-group/configuration") {
          if (mode === "error") return fail("Unavailable");
          let shown = mode === "empty" || mode === "legacy" ? [] : groups;
          if (mode === "paging")
            shown = [
              ...groups,
              ...Array.from({ length: 23 }, (_, i) => ({
                ...baseGroups[0],
                id: i + 20,
                group_id: `zz-${i}`,
                name: `Extra ${i}`,
              })),
            ];
          data = {
            groups: shown,
            group_ratios:
              mode === "empty"
                ? {}
                : mode === "legacy"
                  ? { default: 1, "legacy-zero": 0 }
                  : ratios,
            option_version: version,
            loaded_option_version: version,
            revision_guards: mode !== "guards",
            option_version_guard: true,
            account_access_guard: true,
            account_list_validation: true,
            overview: Object.fromEntries(
              shown.map((g) => [
                g.group_id,
                {
                  available_models: 3,
                  bound_keys: 2,
                  status_included: true,
                  ...(g.group_id === "default"
                    ? { routing_policy: routing }
                    : {}),
                },
              ]),
            ),
          };
        } else if (path === "/api/resource") {
          if (mode === "resource-error") return fail("Resource unavailable");
          data = resources();
          if (mode === "resource-missing") {
            data.snapshot = null;
            data.placements = {};
          }
          if (mode === "resource-disabled") {
            data.snapshot.channels[0].enabled = false;
            data.placements["basic-0"].enabled = false;
            data.snapshot.instances[0].status = "unavailable";
          }
        } else if (path === "/api/service-group/default/routing")
          data = routing;
        else return route.fallback();
        return route.fulfill({ json: { success: true, data } });
      });
      await page.setViewportSize({ width, height: 911 });
      await page.goto("https://alignment.test/console/system/groups");
      const root = page.locator('[data-system-page="groups"]'),
        row = (id) => root.locator(`[data-config-group="${id}"]`),
        modal = page.locator(".service-group-dialog"),
        refresh = root.locator(".sgm-refresh");
      const labels =
        language === "zh"
          ? {
              cancel: "取消",
              save: "保存",
              confirm: "确认分组变更",
              keep: "继续编辑",
              discard: "放弃修改",
            }
          : language === "ar"
            ? {
                cancel: "إلغاء",
                save: "حفظ",
                confirm: "تأكيد تغييرات المجموعة",
                keep: "متابعة التحرير",
                discard: "تجاهل التغييرات",
              }
            : {
                cancel: "Cancel",
                save: "Save",
                confirm: "Confirm group changes",
                keep: "Keep editing",
                discard: "Discard changes",
              };
      const action = (name) => modal.getByRole("button", { name, exact: true });
      await expect(root.locator("[data-config-group]")).toHaveCount(5);
      await expect(root.locator(".sgm-list-toolbar strong")).toContainText("5");
      await expect(row("default").locator("td").nth(3)).toContainText("1 / 1");
      await expect(row("standard").locator("td").nth(3)).toContainText("2 / 2");
      await expect(row("basic").locator("td").nth(3)).toContainText("3 / 3");
      await expect(row("max").locator("td").nth(3)).toContainText("4 / 4");
      await expect(row("economy").locator("td").nth(3)).toContainText("0 / 0");
      await expect(row("economy").locator(".sgm-resource-hint")).toBeVisible();
      await expect(row("default").locator(".sgm-ratio")).toHaveText("1.0×");
      await expect(root.locator(".system-row-more")).toHaveCount(0);
      const geometry = await page.evaluate(() => {
        const rect = (s) => {
          const r = document.querySelector(s).getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return {
          main: rect('main[data-console-section="service-groups"]'),
          card: rect(".sgm-list-card"),
          toolbar: rect(".sgm-list-toolbar"),
          row: rect('[data-config-group="default"]'),
          columns: [...document.querySelectorAll(".sgm-table th")].map(
            (el) => el.getBoundingClientRect().width,
          ),
        };
      });
      if (width === 1920) {
        assert.equal(geometry.main.width, 1540);
        assert.equal(geometry.card.width, 1460);
        assert.equal(geometry.card.y, 150);
        assert.equal(geometry.toolbar.height, 60);
        assert.ok(Math.abs(geometry.row.height - 66) <= 1);
        [22, 13, 22.7, 28.3, 7.5, 6.5].forEach((share, i) =>
          assert.ok(
            Math.abs(
              (geometry.columns[i] / (geometry.card.width - 2)) * 100 - share,
            ) < 0.1,
          ),
        );
      }
      await a11y(page, ".service-group-management");
      await capture(page, `groups-${language}-${width}`);
      const edit = row("default").locator(".sgm-row-edit");
      await edit.click();
      await expect(modal).toBeVisible();
      await expect(modal.locator("h2")).toBeFocused();
      await expect(modal.locator(".sgm-fields input").first()).toHaveValue(
        "Default",
      );
      const layout = await modal.evaluate((el) => {
        const labels = [...el.querySelectorAll(".sgm-fields > label")],
          name = labels[0].getBoundingClientRect(),
          ratio = labels[1].getBoundingClientRect();
        return {
          width: el.getBoundingClientRect().width,
          nameY: name.y,
          ratioY: ratio.y,
          nameWidth: name.width,
          ratioWidth: ratio.width,
        };
      });
      if (width >= 640) {
        assert.equal(layout.width, 600);
        assert.equal(layout.nameY, layout.ratioY);
        assert.equal(layout.nameWidth, layout.ratioWidth);
      } else {
        assert.ok(layout.width <= width - 20);
        assert.ok(layout.ratioY > layout.nameY);
      }
      await a11y(page, ".service-group-dialog");
      await capture(page, `editor-${language}-${width}`, false);
      await action(labels.cancel).click();
      await expect(modal).not.toBeVisible();
      await expect(edit).toBeFocused();
      await edit.click();
      const nameInput = modal.locator(".sgm-fields input").first();
      await nameInput.fill("Unsaved draft");
      await action(labels.cancel).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: labels.keep, exact: true })
        .click();
      await expect(page.locator(".confirm-dialog")).toHaveCount(0);
      await expect(action(labels.cancel)).toBeFocused();
      await expect(nameInput).toHaveValue("Unsaved draft");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: labels.discard, exact: true })
        .click();
      await expect(modal).not.toBeVisible();
      await expect(edit).toBeFocused();
      const beforeCancel = writes.length;
      await row("max").getByRole("switch").click();
      await expect(modal.locator(".sgm-review")).toBeVisible();
      await action(labels.cancel).click();
      assert.equal(writes.length, beforeCancel);
      await expect(row("max").getByRole("switch")).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await refresh.click();
      await expect(refresh).toBeEnabled();
      if (language === "zh" && width === 1920) {
        await root
          .getByRole("button", { name: "新增服务分组", exact: true })
          .click();
        const identifier = modal.getByLabel("分组标识", { exact: false }),
          multiplier = modal.getByRole("textbox", {
            name: "分组倍率",
            exact: true,
          });
        await identifier.fill("UPPER");
        await modal.getByLabel("分组名称", { exact: true }).fill("New group");
        await expect(action("保存")).toBeDisabled();
        await identifier.fill("new-group");
        for (const value of ["0", "-1", "NaN", "100.1"]) {
          await multiplier.fill(value);
          await expect(action("保存")).toBeDisabled();
        }
        await multiplier.fill("0.7");
        await modal
          .getByLabel("分组类型", { exact: false })
          .selectOption("custom");
        const accounts = modal.getByRole("textbox", {
          name: "服务器用户 ID",
          exact: true,
        });
        for (const value of ["1 1", "0", "9223372036854775808"]) {
          await accounts.fill(value);
          await expect(action("保存")).toBeDisabled();
        }
        await accounts.fill("1 9007199254740993");
        await action("保存").click();
        await action("确认分组变更").click();
        await expect(modal).not.toBeVisible();
        await expect(row("new-group")).toContainText("New group");
        assert.deepEqual(
          groups.find((g) => g.group_id === "new-group").account_ids,
          ["1", "9007199254740993"],
        );
        await row("standard").locator(".sgm-row-edit").click();
        await modal
          .getByLabel("分组名称", { exact: true })
          .fill("Updated standard");
        await multiplier.fill("1.2");
        await action("保存").click();
        await expect(modal.locator(".sgm-review")).toContainText("0.8 → 1.2");
        await action("确认分组变更").click();
        await expect(modal).not.toBeVisible();
        await expect(row("standard")).toContainText("Updated standard");
        assert.equal(ratios.standard, 1.2);
        assert.equal(ratios.basic, 0.6);
        await row("economy").locator(".sgm-row-edit").click();
        await modal
          .getByLabel("分组名称", { exact: true })
          .fill("Retained accounts");
        await expect(modal.locator(".sgm-legacy")).toContainText(
          "9007199254740993",
        );
        await action("保存").click();
        await action("确认分组变更").click();
        await expect(modal).not.toBeVisible();
        assert.deepEqual(
          groups.find((g) => g.group_id === "economy").account_ids,
          ["1", "9007199254740993"],
        );
        for (const enabled of [false, true]) {
          await row("max").getByRole("switch").click();
          await action("确认分组变更").click();
          await expect(modal).not.toBeVisible();
          await expect(row("max").getByRole("switch")).toHaveAttribute(
            "aria-checked",
            String(enabled),
          );
          assert.equal(ratios.max, enabled ? 1 : undefined);
        }
        await edit.click();
        await modal.locator(".sgm-editor-metadata summary").click();
        await expect(modal.locator(".sgm-editor-facts")).toContainText("99.5%");
        await expect(modal.locator(".sgm-editor-facts")).toContainText(
          "800 ms",
        );
        await modal
          .getByRole("button", { name: "配置分组路由 default", exact: true })
          .click();
        const routingDialog = page.getByRole("dialog").last();
        await expect(routingDialog).toContainText("分组资源路由策略");
        page.once("dialog", (dialog) => dialog.accept());
        await routingDialog
          .getByRole("button", { name: "取消", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toHaveCount(1);
        await action("取消").click();
        await row("new-group").locator(".sgm-row-edit").click();
        await action("删除").click();
        await expect(modal).toContainText("删除定义及对应倍率");
        await action("返回编辑").click();
        await action("删除").click();
        await action("确认分组变更").click();
        await expect(row("new-group")).toHaveCount(0);
        await edit.click();
        await modal
          .getByLabel("分组名称", { exact: true })
          .fill("Keep on conflict");
        writeMode = "conflict";
        await action("保存").click();
        await action("确认分组变更").click();
        await expect(action("确认分组变更")).toBeDisabled();
        await action("返回编辑").click();
        await expect(modal.getByLabel("分组名称", { exact: true })).toHaveValue(
          "Keep on conflict",
        );
        await capture(page, "conflict", false);
        await action("取消").click();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "放弃修改", exact: true })
          .click();
        writeMode = "normal";
        for (const state of [
          "resource-error",
          "resource-missing",
          "resource-disabled",
          "error",
          "guards",
          "empty",
          "legacy",
          "paging",
        ]) {
          mode = state;
          await refresh.click();
          await expect(refresh).toBeEnabled();
          if (state.startsWith("resource-")) {
            if (state === "resource-disabled") {
              await expect(row("default").locator("td").nth(3)).toContainText(
                "0 / 1",
              );
              await expect(
                row("default").locator(".sgm-resource-hint"),
              ).toBeVisible();
            } else
              await expect(row("default").locator("td").nth(3)).toHaveText("—");
          } else if (["error", "guards", "empty"].includes(state)) {
            await expect(root.locator("[data-config-group]")).toHaveCount(0);
            if (state !== "empty")
              await expect(
                root.getByRole("button", { name: "新增服务分组", exact: true }),
              ).toBeDisabled();
          } else if (state === "legacy") {
            await expect(row("legacy-zero").locator(".sgm-ratio")).toHaveText(
              "0.0×",
            );
            await expect(root.getByRole("switch")).toHaveCount(0);
          } else {
            await expect(root.locator("[data-config-group]")).toHaveCount(20);
            await root
              .getByRole("button", { name: "下一页", exact: true })
              .click();
            await expect(root.locator("[data-config-group]")).toHaveCount(8);
          }
          await capture(page, state);
          mode = "normal";
          await refresh.click();
          await expect(root.locator("[data-config-group]")).toHaveCount(5);
        }
        for (const path of [
          "/api/service-group/configuration",
          "/api/resource",
        ])
          assert.ok(reads.filter((read) => read === path).length >= 2);
        report.push({
          checked:
            "create, invalid ratio and accounts, exact IDs, update and preserved custom list, enable/disable, routing and targets, delete, conflict draft, failures, legacy zero, empty and pagination",
        });
      }
      report.push({
        language,
        width,
        theme,
        geometry,
        editor: layout,
        checked:
          "six columns, live counts, modal layout, focus return, dirty close and Esc, toggle cancel, refresh, a11y",
      });
      await writeFile(
        output + "/report.json",
        JSON.stringify({ report, writes, errors }, null, 2),
      );
      console.log("PASS", language, width);
      await page.context().close();
    }
  if (!process.env.GROUPS_SKIP_ROLES)
    for (const role of [1, 5, 10]) {
      const page = await openBuild(adapter, current, "zh", role);
      await page.goto("https://alignment.test/console/system/groups");
      if (role === 10)
        await expect(page.locator('[data-system-page="groups"]')).toBeVisible();
      else
        await expect(page.locator('[data-system-page="groups"]')).toHaveCount(
          0,
        );
      report.push({ role, checked: "actual role boundary" });
      await page.context().close();
      console.log("PASS role", role);
    }
  assert.deepEqual(errors, []);
  await writeFile(
    output + "/report.json",
    JSON.stringify({ report, writes, errors }, null, 2),
  );
} finally {
  await browser.close();
}

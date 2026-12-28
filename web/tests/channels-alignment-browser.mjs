import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
const expect = baseExpect.configure({ timeout: 20000 });
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output =
  process.env.CHANNELS_OUTPUT ?? "test-results/channels-alignment-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options),
      page = await context.newPage();
    page.setDefaultNavigationTimeout(60000);
    return page;
  },
};
const report = [],
  errors = [],
  writes = [];
const groups = ["default", "basic", "standard", "max"].map((group_id, i) => ({
  group_id,
  id: i + 1,
  revision: 1,
  name:
    group_id === "default"
      ? "Default"
      : group_id === "basic"
        ? "基础分组"
        : group_id === "standard"
          ? "标准分组"
          : "max",
  description: "",
  enabled: true,
  visibility: "common",
  account_ids: [],
  multiplier: "1",
  created_at: 0,
  updated_at: 0,
}));
const fixtureChannel = (id, name, group, count, type = 1) => {
  const models = Array.from({ length: count }, (_, i) =>
    i === 0 && [1002, 1040].includes(id) ? "shared-model" : `model-${id}-${i}`,
  );
  return {
    id,
    name,
    type,
    group,
    models: models.join(","),
    key: "fixture-masked",
    key_mode: "",
    key_count: 1,
    multi_key_status: null,
    base_url: `https://upstream.invalid/channel-${id}`,
    status: 1,
    priority: 0,
    weight: 1,
    response_time: 0,
    used_quota: 0,
    created_at: 0,
    resource_state: {
      state: count ? "enabled" : "closed",
      enabled: count,
      total: count,
      resources: models.map((model) => ({ model, enabled: true })),
    },
  };
};
const sourceCatalog = {
  revision: 1,
  updated_at: 0,
  affects_gateway_routing: false,
  regions: {},
  placements: {
    "imported-resource": {
      modelId: "imported-model",
      groupIds: ["default"],
      enabled: true,
    },
  },
  snapshot: {
    id: "imported-fixture",
    sequence: 1,
    source: "fixture-source",
    publishedAt: "2026-12-21T00:00:00Z",
    receivedAt: "2026-12-21T00:00:01Z",
    channels: [
      {
        id: "source-1030",
        name: "Imported source",
        provider: "Imported",
        enabled: true,
      },
    ],
    instances: [
      {
        id: "imported-resource",
        channelId: "source-1030",
        upstreamModel: "imported-model",
        canonicalModel: "imported-model",
        protocols: ["OpenAI"],
        capabilities: ["text"],
        contextLength: 128000,
        region: "",
        status: "available",
        latencyMs: 10,
      },
    ],
  },
};
const routeStatus = () => ({
  instance_id: "fixture",
  pending_events: 0,
  loaded_snapshot: null,
  events: [],
  synchronization: {
    received: null,
    inventory: null,
    serving_process: {
      instance_id: "fixture",
      snapshot_version: "",
      checksum: "",
      loaded_at: "",
      stale: false,
      last_error: "",
      last_rejected_error: "",
      last_rejected_version: "",
    },
    instances: [],
  },
});
async function capture(page, name, fullPage = true) {
  await page.screenshot({
    path: output + "/" + name + ".png",
    fullPage,
    animations: "disabled",
  });
}
async function a11y(page, selector) {
  const scan = await new AxeBuilder({ page }).include(selector).analyze();
  assert.deepEqual(
    scan.violations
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
let activePage;
try {
  for (const language of (
    process.env.CHANNELS_LANGUAGES ?? "zh,en,ar,ko"
  ).split(","))
    for (const width of (process.env.CHANNELS_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const theme = width < 640 ? "dark" : "light",
        page = await openBuild(adapter, current, language, 100, theme);
      activePage = page;
      page.setDefaultTimeout(20000);
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => {
        window.__clipboard = "";
        window.__failClipboard = false;
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (value) => {
              if (window.__failClipboard) throw Error("denied");
              window.__clipboard = value;
            },
          },
        });
      });
      let channels = [
          fixtureChannel(1030, "星云引力-0.6", "basic", 3),
          fixtureChannel(1034, "星云引力-视频", "standard", 2, 32),
          fixtureChannel(1002, "ingyunyin", "default", 22, 45),
          fixtureChannel(1040, "12233", "max", 22, 24),
        ],
        mode = "normal",
        writeMode = "normal";
      const reads = [];
      const projectStatus = (channel) => {
        const state = channel.resource_state,
          enabled = state.resources.filter((row) => row.enabled).length;
        state.enabled = enabled;
        state.state = !enabled
          ? "closed"
          : enabled === state.total
            ? "enabled"
            : "partial";
      };
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        const fail = (message) =>
          route.fulfill({ status: 503, json: { success: false, message } });
        if (req.method() !== "GET") {
          const body = req.postData() ? req.postDataJSON() : undefined;
          writes.push({ method: req.method(), path, query: url.search, body });
          const channel = channels.find(
            (row) => String(row.id) === path.split("/")[3],
          );
          if (path.startsWith("/api/channel/test/")) {
            assert.equal(req.method(), "POST");
            return route.fulfill({
              json: {
                success: true,
                data: {
                  ok: true,
                  model: url.searchParams.get("model"),
                  protocol: url.searchParams.get("protocol"),
                  elapsed_ms: 12,
                  status: 1,
                  http_status: 200,
                  scope: "text",
                  message: "Fixture connection succeeded",
                  input_tokens: 2,
                  output_tokens: 1,
                },
              },
            });
          }
          assert.ok(channel, path);
          if (writeMode === "fail") return fail("Mutation failed");
          if (req.method() === "DELETE") {
            channels = channels.filter((row) => row.id !== channel.id);
            return route.fulfill({ json: { success: true, data: null } });
          }
          assert.equal(req.method(), "PUT");
          if (path.endsWith("/resource-status")) {
            const resource = channel.resource_state.resources.find(
              (row) => row.model === body.model,
            );
            assert.ok(resource);
            resource.enabled = body.enabled;
          } else if (path.endsWith("/status")) {
            channel.status = body.enabled ? 1 : 2;
            channel.resource_state.resources.forEach((resource) => {
              resource.enabled = body.enabled;
            });
          } else throw Error("Unexpected channel write " + path);
          projectStatus(channel);
          return route.fulfill({ json: { success: true, data: channel } });
        }
        reads.push(path);
        let data;
        if (path === "/api/channel") {
          if (mode === "error") return fail("Channels unavailable");
          data = mode === "empty" ? [] : structuredClone(channels);
          if (mode === "unknown") delete data[0].resource_state;
          if (mode === "corrupt") data[0].resource_state.resources[0] = null;
          if (mode === "paging")
            data.push(
              ...Array.from({ length: 23 }, (_, i) =>
                fixtureChannel(2000 + i, `Extra ${i}`, "default", 0),
              ),
            );
        } else if (path === "/api/service-group/configuration")
          data = {
            groups,
            group_ratios: Object.fromEntries(
              groups.map((g) => [g.group_id, 1]),
            ),
            option_version: 1,
            loaded_option_version: 1,
            revision_guards: true,
            option_version_guard: true,
            account_access_guard: true,
            account_list_validation: true,
          };
        else if (path === "/api/resource/routing-status") {
          if (mode === "routing-error") return fail("Routing unavailable");
          data = routeStatus();
        } else if (path === "/api/resource") {
          if (mode === "inventory-error") return fail("Inventory unavailable");
          data = sourceCatalog;
        } else if (path === "/api/resource/entry-import")
          data = {
            configured: false,
            interval_seconds: 0,
            status: {
              source: "",
              revision: 0,
              imported_at: 0,
              checked_at: 0,
              bindings: [],
            },
          };
        else if (path === "/api/task-plugin") data = [];
        else if (path === "/api/metrics") data = { channels: [] };
        else return route.fallback();
        return route.fulfill({ json: { success: true, data } });
      });
      await page.setViewportSize({ width, height: 911 });
      await page.goto("https://alignment.test/console/system/channels");
      const root = page.locator("[data-channel-directory]"),
        row = (id) => root.locator(`[data-gateway-channel="${id}"]`),
        refresh = root
          .locator(".scd-toolbar-actions button.button-secondary")
          .first(),
        search = root.locator(".scd-search input"),
        modal = page.getByRole("dialog");
      const label =
        language === "zh"
          ? {
              close: "关闭",
              done: "完成",
              allClose: "全部关闭",
              allEnable: "全部启用",
              run: "开始连接测试",
            }
          : language === "ar"
            ? {
                close: "إغلاق",
                done: "تم",
                allClose: "إيقاف الكل",
                allEnable: "تفعيل الكل",
                run: "بدء اختبار الاتصال",
              }
            : {
                close: "Close",
                done: "Done",
                allClose: "Close all",
                allEnable: "Enable all",
                run: "Run connection test",
              };
      await expect(root.locator("[data-gateway-channel]")).toHaveCount(4);
      await expect(row(1030).locator(".scd-count")).toContainText("3 / 3");
      await expect(row(1002).locator(".scd-count")).toContainText("22 / 22");
      await expect(root).not.toContainText("source-1030");
      await expect(root.locator(".scd-source-strip")).not.toContainText(
        "本地优先级与权重",
      );
      await expect(root.locator(".scd-source-strip")).toContainText(
        language === "zh"
          ? "未加载快照"
          : language === "ar"
            ? "لا توجد لقطة محملة"
            : "No loaded snapshot",
      );
      const geometry = await page.evaluate(() => {
        const rect = (selector) => {
          const r = document.querySelector(selector).getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        return {
          main: rect('main[data-console-section="channels"]'),
          card: rect(".scd-card"),
          toolbar: rect(".scd-toolbar"),
          row: rect(".scd-channel-grid"),
        };
      });
      if (width === 1920) {
        assert.equal(geometry.main.width, 1540);
        assert.equal(geometry.card.width, 1460);
        assert.ok(Math.abs(geometry.card.y - 190) <= 1);
        assert.ok(Math.abs(geometry.toolbar.height - 67) <= 1);
        assert.ok(Math.abs(geometry.row.height - 69) <= 1);
      }
      assert.ok(
        await root.locator(".scd-row-actions").evaluateAll((actions) =>
          actions.every((el) => {
            const r = el.getBoundingClientRect(),
              card = el.closest(".scd-card").getBoundingClientRect();
            return r.left >= card.left && r.right <= card.right;
          }),
        ),
        "Channel actions must remain inside the card",
      );
      await a11y(page, ".system-channel-page");
      await capture(page, `channels-${language}-${width}`);
      await search.fill("model-1030-1");
      await expect(root.locator("[data-gateway-channel]")).toHaveCount(1);
      await refresh.click();
      await expect(search).toHaveValue("model-1030-1");
      await search.fill("");
      await root.locator("select").first().selectOption("max");
      await expect(root.locator("[data-gateway-channel]")).toHaveCount(1);
      await root.locator("select").first().selectOption("");
      const channelDetails = row(1002)
        .locator(".scd-row-actions > button")
        .first();
      await channelDetails.click();
      await expect(modal.locator(".scd-facts").first()).toContainText(
        "22 / 22",
      );
      await expect(modal).not.toContainText("fixture-masked");
      await capture(page, `channel-details-${language}-${width}`);
      await page.keyboard.press("Escape");
      await expect(channelDetails).toBeFocused();
      await row(1002).locator(".scd-channel-name").click();
      await expect(row(1002).locator("[data-native-resource]")).toHaveCount(20);
      const resource = row(1002).locator("[data-native-resource]").first();
      const resourceId = await resource.getAttribute("data-native-resource");
      const resourceDetails = resource
        .locator(".scd-row-actions > button")
        .first();
      await resourceDetails.click();
      await expect(modal.locator(".scd-facts")).toContainText(resourceId);
      await capture(page, `resource-details-${language}-${width}`);
      await page.keyboard.press("Escape");
      await expect(resourceDetails).toBeFocused();
      await row(1002).locator(".system-list-pagination button").last().click();
      await expect(row(1002).locator("[data-native-resource]")).toHaveCount(2);
      await row(1002).locator(".scd-channel-name").click();
      await expect(row(1002).locator("[data-native-resource]")).toHaveCount(0);
      await root.locator(".scd-segments button").last().click();
      await search.fill("shared-model");
      await expect(root.locator("[data-directory-row]")).toHaveCount(1);
      await expect(root.locator(".scd-count")).toContainText("2 / 2");
      await root.locator(".scd-channel-name").click();
      await expect(root.locator("[data-native-resource]")).toHaveCount(2);
      await capture(page, `model-${language}-${width}`);
      await root.locator(".scd-segments button").first().click();
      await search.fill("");
      const more = row(1030).locator(".sm-row-more-trigger");
      await more.click();
      await expect(page.getByRole("menuitem").first()).toBeFocused();
      await a11y(page, ".sm-row-menu-popover");
      await page.getByRole("menuitem").first().focus();
      await page.keyboard.press("End");
      await expect(page.getByRole("menuitem").last()).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();
      await more.click();
      await page.getByRole("menuitem").nth(1).click();
      await expect
        .poll(() => page.evaluate(() => window.__clipboard))
        .toBe("1030");
      await more.click();
      await page.getByRole("menuitem").nth(2).click();
      await expect
        .poll(() => page.evaluate(() => window.__clipboard))
        .toBe("https://upstream.invalid/channel-1030");
      const before = writes.length;
      await row(1030).locator(".channel-probe-actions button").click();
      await expect(modal).toContainText(
        language === "zh"
          ? "渠道连接测试"
          : language === "ar"
            ? "اختبار اتصال القناة"
            : "Channel connection test",
      );
      await modal
        .locator(".task-dialog-footer")
        .getByRole("button", { name: label.close, exact: true })
        .click();
      assert.equal(writes.length, before);
      await row(1030).locator("[data-channel-status]").click();
      await expect(modal).toContainText("3/3");
      await capture(page, `resources-${language}-${width}`, false);
      await modal
        .getByRole("button", { name: label.done, exact: true })
        .click();
      assert.equal(writes.length, before);
      if (language === "zh" && width === 1920) {
        await row(1030).locator(".channel-probe-actions button").click();
        await modal
          .getByRole("button", { name: label.run, exact: true })
          .click();
        await expect(modal.locator(".channel-probe-result")).toHaveAttribute(
          "data-ok",
          "true",
        );
        await expect(modal.locator(".channel-probe-result")).toContainText(
          "12ms",
        );
        await modal
          .locator(".task-dialog-footer")
          .getByRole("button", { name: label.close, exact: true })
          .click();
        await row(1030).locator("[data-channel-status]").click();
        await modal
          .locator("[data-resource-model]")
          .first()
          .getByRole("switch")
          .click();
        await expect(
          root.locator('[data-gateway-channel="1030"] .scd-count'),
        ).toContainText("2 / 3");
        await modal
          .getByRole("button", { name: label.done, exact: true })
          .click();
        await row(1030).locator("[data-channel-status]").click();
        await modal
          .getByRole("button", { name: label.allClose, exact: true })
          .click();
        await expect(modal).toContainText("0/3");
        await modal
          .getByRole("button", { name: label.allEnable, exact: true })
          .click();
        await expect(modal).toContainText("3/3");
        await modal
          .getByRole("button", { name: label.done, exact: true })
          .click();
        writeMode = "fail";
        await row(1030).locator("[data-channel-status]").click();
        await modal
          .getByRole("button", { name: label.allClose, exact: true })
          .click();
        await expect(modal.getByRole("alert")).toBeVisible();
        await modal
          .getByRole("button", { name: label.done, exact: true })
          .click();
        writeMode = "normal";
        await expect(row(1030).locator(".scd-count")).toContainText("3 / 3");
        await page.evaluate(() => {
          window.__failClipboard = true;
        });
        await more.click();
        await page.getByRole("menuitem").nth(1).click();
        await expect(root.locator(".scd-notice")).toContainText("复制失败");
        await page.evaluate(() => {
          window.__failClipboard = false;
        });
        await root
          .getByRole("button", { name: "新增渠道", exact: true })
          .click();
        await expect(page.getByRole("dialog")).toContainText("新增渠道");
        await expect(page.locator("#native-channel-name")).toHaveValue("");
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "取消", exact: true })
          .click();
        await expect(page).toHaveURL(/\/console\/system\/channels/);
        await expect(root).toBeVisible();
        await row(1030).locator(".sm-row-more-trigger").click();
        await page.getByRole("menuitem").first().click();
        await expect(page.getByRole("dialog")).toContainText("编辑渠道");
        await expect(page.locator("#native-channel-name")).toHaveValue(
          "星云引力-0.6",
        );
        await expect(page.locator("#native-channel-key")).toHaveValue("");
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "取消", exact: true })
          .click();
        await expect(page).toHaveURL(/\/console\/system\/channels/);
        await expect(root).toBeVisible();
        await row(1040).locator(".sm-row-more-trigger").click();
        await page.getByRole("menuitem").last().click();
        await expect(page.getByRole("alertdialog")).toContainText("#1040");
        await page.getByRole("alertdialog").getByRole("button").first().click();
        await expect(row(1040)).toBeVisible();
        await row(1040).locator(".sm-row-more-trigger").click();
        await page.getByRole("menuitem").last().click();
        await page.getByRole("alertdialog").getByRole("button").last().click();
        await expect(row(1040)).toHaveCount(0);
        for (const state of [
          "error",
          "routing-error",
          "inventory-error",
          "unknown",
          "corrupt",
          "empty",
          "paging",
        ]) {
          if (state === "error")
            await root.locator("select").first().selectOption("basic");
          mode = state;
          await refresh.click();
          await expect(refresh).toBeEnabled();
          if (state === "error" || state === "empty")
            await expect(root.locator("[data-gateway-channel]")).toHaveCount(0);
          else if (state === "unknown" || state === "corrupt") {
            await expect(row(1030).locator(".scd-count")).toContainText("—");
            await expect(
              row(1030).locator("[data-channel-status]"),
            ).toHaveCount(0);
          } else if (state === "routing-error")
            await expect(root.locator(".scd-source-strip")).toContainText(
              "未确认",
            );
          else if (state === "inventory-error")
            await expect(root.locator("[data-gateway-channel]")).toHaveCount(3);
          else {
            await expect(root.locator("[data-gateway-channel]")).toHaveCount(
              20,
            );
            await root
              .locator(".scd-card > .system-list-pagination button")
              .last()
              .click();
            await expect(root.locator("[data-gateway-channel]")).toHaveCount(6);
          }
          await capture(page, state);
          if (state === "error")
            await expect(root.locator("select").first()).toHaveValue("basic");
          mode = "normal";
          await refresh.click();
          if (state === "error")
            await root.locator("select").first().selectOption("");
          await expect(root.locator("[data-gateway-channel]")).toHaveCount(3);
        }
        for (const endpoint of [
          "/api/channel",
          "/api/resource",
          "/api/service-group/configuration",
          "/api/resource/routing-status",
        ])
          assert.ok(
            reads.filter((path) => path === endpoint).length >= 2,
            endpoint,
          );
        report.push({
          checked:
            "test request, individual and bulk status, mutation failure, clipboard failure, actual create/edit forms, deletion cancel/confirm, all-source refresh, errors, imported source separation, unknown/corrupt state and pagination",
        });
      }
      report.push({
        language,
        width,
        theme,
        geometry,
        checked:
          "view switch, search/group filters, refresh preservation, resource pagination, menu keyboard, copy, probe/status cancel, a11y",
      });
      await writeFile(
        output + "/report.json",
        JSON.stringify({ report, writes, errors }, null, 2),
      );
      console.log("PASS", language, width);
      await page.context().close();
      activePage = null;
    }
  if (!process.env.CHANNELS_SKIP_ROLES)
    for (const role of [1, 5, 10]) {
      const page = await openBuild(adapter, current, "zh", role);
      await page.goto("https://alignment.test/console/system/channels");
      if (role === 10)
        await expect(page.locator("[data-channel-directory]")).toBeVisible();
      else
        await expect(page.locator("[data-channel-directory]")).toHaveCount(0);
      report.push({ role, checked: "real role boundary" });
      await page.context().close();
      console.log("PASS role", role);
    }
  assert.deepEqual(errors, []);
  await writeFile(
    output + "/report.json",
    JSON.stringify({ report, writes, errors }, null, 2),
  );
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await capture(activePage, "failure", false).catch(() => {});
    console.log(
      "FAIL STATE",
      await activePage.evaluate(() => ({
        active: document.activeElement?.outerHTML,
        url: location.href,
      })),
    );
  }
  throw error;
} finally {
  await browser.close();
}

import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const output = process.env.ALIGNMENT_OUTPUT ?? "test-results/alignment-round4";
await mkdir(output, { recursive: true });
const now = 1797490800;
const model = {
  model: "fixture-text",
  display_name: "Fixture text",
  vendor: "openai",
  vendor_display: "OpenAI",
  tags: "text",
  description: "Test fixture",
  context_length: 128000,
  max_output: 8192,
  max_input: 0,
  official_input_per_m: null,
  official_output_per_m: null,
  official_cache_read_per_m: null,
  official_cache_write_per_m: null,
  official_per_request: null,
  per_request_usd: null,
  score: null,
  compatible_groups: "",
  sort_weight: 0,
  created_at: 0,
};
const resource = {
  revision: 1,
  updated_at: now,
  affects_gateway_routing: true,
  regions: {},
  snapshot: {
    id: "fixture-1",
    sequence: 1,
    source: "fixture",
    publishedAt: new Date(now * 1000).toISOString(),
    receivedAt: new Date(now * 1000).toISOString(),
    channels: [
      {
        id: "channel-1",
        name: "Fixture channel",
        provider: "OpenAI",
        enabled: true,
      },
    ],
    instances: [
      {
        id: "resource-1",
        channelId: "channel-1",
        canonicalModel: "fixture-text",
        upstreamModel: "fixture-text",
        protocols: ["OpenAI"],
        capabilities: ["text"],
        contextLength: 128000,
        region: "test",
        status: "available",
        latencyMs: 100,
      },
    ],
  },
  placements: {
    "resource-1": {
      modelId: "fixture-text",
      groupIds: ["default"],
      enabled: true,
    },
  },
};
const largeResource = structuredClone(resource);
largeResource.snapshot.channels = Array.from({ length: 25 }, (_, index) => ({
  id: `channel-${index + 1}`,
  name: `Fixture channel ${index + 1}`,
  provider: "OpenAI",
  enabled: true,
}));
largeResource.snapshot.instances = Array.from({ length: 69 }, (_, index) => ({
  ...resource.snapshot.instances[0],
  id: `large-resource-${index + 1}`,
  channelId: index < 45 ? "channel-1" : `channel-${index - 43}`,
}));
largeResource.placements = Object.fromEntries(
  largeResource.snapshot.instances.map((row) => [
    row.id,
    { modelId: "fixture-text", groupIds: ["default"], enabled: true },
  ]),
);
const group = {
  id: 1,
  revision: 1,
  group_id: "default",
  name: "Default",
  description: "",
  enabled: true,
  visibility: "common",
  account_ids: [],
  multiplier: "1",
  created_at: 0,
  updated_at: 0,
};
const account = {
  id: 7,
  username: "fixture",
  email: "fixture@example.test",
  role: 100,
  status: 1,
  quota: 0,
  quota_nano: process.env.ALIGNMENT_NEGATIVE_ACCOUNT ? "-1" : "170000000000",
  used_quota: 0,
  used_quota_nano: "5000000000",
  group: "default",
  created_at: now,
  aff_code: "",
  inviter_id: 0,
  directory: {
    masked_phone: "",
    month_spend_nano: "5000000000",
    key_count: 1,
    last_call_at: now,
    month_from: now - 86400,
    month_until: now + 1,
  },
};
const token = {
  id: 1,
  user_id: 7,
  name: "Fixture key",
  key: "sk-fixture****tail",
  status: 1,
  group: "default",
  expired_time: -1,
  remain_quota: 0,
  unlimited_quota: true,
  used_quota: 0,
  used_quota_nano: "1000",
  model_limits: "fixture-text",
  allow_ips: "",
  auto_groups: "",
  created_time: now,
  accessed_time: now,
  last_used_at: now,
  management_schema: "token_management_v1",
  management_revision: "fixture-revision",
};
const log = {
  id: 1,
  user_id: 7,
  token_id: 1,
  token_name: "Fixture key",
  channel_id: 1,
  model: "fixture-text",
  requested_model: "fixture-text",
  actual_model: "fixture-text",
  actual_vendor: "OpenAI",
  protocol: "OpenAI",
  prompt_tokens: 120,
  completion_tokens: 80,
  quota: 0,
  quota_nano: "1000",
  unfunded_quota: 0,
  used_channels: "1",
  duration_ms: 1200,
  status: 1,
  created_at: now,
  upstream_attempts: 1,
  request_observed: true,
  request_group: "default",
  http_status: 200,
};
const paths = [
  ["overview", "/console", ".console-overview"],
  ["operations", "/console/system", ".operations-page"],
  ["accounts", "/console/system/accounts", '[data-system-page="accounts"]'],
  ["models", "/console/system/models", '[data-system-page="models"]'],
  ["groups", "/console/system/groups", '[data-system-page="groups"]'],
  ["channels", "/console/system/channels", '[data-system-page="channels"]'],
  ["requests", "/console/system/requests", '[data-system-page="requests"]'],
  ["ops", "/console/system/sync", '[data-system-page="ops"]'],
  ["keys", "/console/keys", '[data-system-page="keys"]'],
];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => (await browser.newContext(options)).newPage(),
};
const report = [],
  failures = [],
  requests = [];
try {
  for (const language of process.env.ALIGNMENT_QUICK
    ? ["zh"]
    : ["zh", "en", "ar", "ko"])
    for (const width of [1440, 390]) {
      const page = await openBuild(
        adapter,
        current,
        language,
        100,
        width === 390 ? "dark" : "light",
      );
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let mode = "normal";
      await page.route("**/api/**", async (route) => {
        const request = route.request(),
          url = new URL(request.url()),
          path = url.pathname;
        if (request.method() !== "GET") {
          requests.push({ method: request.method(), path });
          return route.abort();
        }
        if (
          mode === "error" &&
          [
            "/api/user",
            "/api/plaza/meta/configuration",
            "/api/resource",
            "/api/log",
            "/api/service-group/configuration",
          ].includes(path)
        )
          return route.fulfill({
            status: 503,
            json: { success: false, message: "Fixture unavailable" },
          });
        let data;
        if (path === "/api/user/usage-report") {
          const dimension = url.searchParams.get("dimension");
          const entries =
            dimension === "model"
              ? [
                  {
                    value: "fixture-text",
                    requests: 10,
                    amount_nano: "5000000000",
                  },
                ]
              : [
                  {
                    value: `2026-12-16${dimension === "day_token" ? "/1" : ""}`,
                    requests: 6,
                    amount_nano: "3000000000",
                  },
                  {
                    value: `2026-12-17${dimension === "day_token" ? "/1" : ""}`,
                    requests: 4,
                    amount_nano: "2000000000",
                  },
                ];
          data = {
            from: Number(url.searchParams.get("from")),
            until: Number(url.searchParams.get("until")),
            dimension,
            timezone: "UTC",
            time_basis: "created_at",
            rows: mode === "empty" ? [] : entries,
          };
        } else if (path === "/api/user/quality-report")
          data = {
            from: Number(url.searchParams.get("from")),
            until: Number(url.searchParams.get("until")),
            rows: [
              {
                requests: 100,
                success: 95,
                success_state: "pass",
                duration_state: "pass",
              },
            ],
          };
        else if (path === "/api/user")
          data = url.searchParams.has("directory")
            ? {
                page: Number(url.searchParams.get("page") || 1),
                page_size: 20,
                total: mode === "empty" ? 0 : 1,
                items: mode === "empty" ? [] : [account],
              }
            : [account];
        else if (path === "/api/plaza/meta/configuration")
          data = {
            revision: 1,
            revision_guards: true,
            models: mode === "empty" ? [] : [model],
          };
        else if (path === "/api/plaza/listings")
          data = { schema: "model_listings_v1", items: [] };
        else if (path === "/api/option/pricing")
          data = {
            version: 1,
            loaded_version: 1,
            atomic_batch: true,
            options: Object.entries({
              model_ratio: { "fixture-text": 1 },
              completion_ratio: { "fixture-text": 4 },
              model_price: {},
              model_price_expr: {},
              cache_ratio: 1,
              audio_ratio: 1,
            }).map(([key, value]) => ({ key, value: JSON.stringify(value) })),
          };
        else if (path === "/api/resource")
          data =
            mode === "empty"
              ? { ...resource, snapshot: null, placements: {} }
              : mode === "large"
                ? largeResource
                : resource;
        else if (path === "/api/service-group/configuration")
          data = {
            revision_guards: true,
            option_version_guard: true,
            account_access_guard: true,
            account_list_validation: true,
            option_version: 1,
            loaded_option_version: 1,
            group_ratios: mode === "empty" ? {} : { default: 1 },
            groups: mode === "empty" ? [] : [group],
            overview: {
              default: {
                available_models: 1,
                bound_keys: 1,
                status_included: true,
              },
            },
          };
        else if (path === "/api/service-group") data = [group];
        else if (path === "/api/plaza/models")
          data = {
            total: 1,
            page: Number(url.searchParams.get("page") || 1),
            page_size: 100,
            items: [
              {
                id: "fixture-text",
                available_groups: ["default"],
                channel_count: 1,
                is_available: true,
              },
            ],
          };
        else if (path === "/api/user/usage")
          data = {
            days: 7,
            items: [
              {
                date: "2026-12-17",
                requests: 1,
                quota: 0,
                quota_nano: "1000",
                unfunded_quota: 0,
                prompt_tokens: 120,
                completion_tokens: 80,
                success_count: 1,
                failed_count: 0,
              },
            ],
          };
        else if (path === "/api/token/owned")
          data = mode === "empty" ? [] : [token];
        else if (path === "/api/log")
          data = {
            items: mode === "empty" ? [] : [log],
            total: mode === "empty" ? 0 : 1,
            page: 1,
            page_size: 20,
            filtering_supported: true,
            summary: {
              observed_requests: 1,
              rejected_requests: 0,
              upstream_attempts: 1,
              historical_requests: 0,
              success_count: 1,
              failed_count: 0,
              cancelled_count: 0,
            },
          };
        else if (path === "/api/incident") data = [];
        else if (path === "/api/audit")
          data = { items: [], total: 0, page: 1, page_size: 20 };
        else if (path === "/api/option/gateway")
          data = {
            version: 1,
            options: [
              "ip_rate_limit",
              "user_rate_limit",
              "token_rate_limit",
              "model_rate_limit",
              "account_concurrency_limit",
              "global_concurrency_limit",
              "routing_hard_failure_threshold",
              "routing_hard_failure_threshold_window_seconds",
            ].map((key) => ({ key, value: "100" })),
            history: [],
          };
        else if (path === "/api/option/status")
          data = {
            in_sync: true,
            database_version: 1,
            loaded_version: 1,
            instances: [],
          };
        else return route.fallback();
        return route.fulfill({ json: { success: true, data } });
      });
      await page.setViewportSize({ width, height: 1000 });
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        width === 390 ? "dark" : "light",
      );
      for (const [name, path, selector] of paths.filter(
        ([name]) =>
          !process.env.ALIGNMENT_PAGES ||
          process.env.ALIGNMENT_PAGES.split(",").includes(name),
      )) {
        await page.goto("https://alignment.test" + path);
        await page.locator(selector).waitFor();
        if (name === "overview") {
          await expect(
            page.locator(".overview-mini-trend polyline"),
          ).toHaveCount(2);
          await expect(page.locator(".overview-success-meter")).toHaveAttribute(
            "value",
            "95",
          );
        }
        if (name === "models")
          await expect(page.locator("[data-server-model]")).toHaveCount(1);
        if (name === "groups")
          await expect(page.locator("[data-config-group]")).toHaveCount(1);
        if (name === "accounts" && process.env.ALIGNMENT_NEGATIVE_ACCOUNT) {
          await expect(page.locator(".accounts-negative")).toHaveCount(1);
          await expect(page.locator(".accounts-negative")).toContainText(
            "0.0001",
          );
        }
        if (name === "accounts")
          await expect(page.locator("[data-account-open-user]")).toHaveCount(1);
        if (name === "channels") {
          await expect(page.locator(".system-channel-row")).toHaveCount(1);
          await expect(page.locator(".system-channel-row")).not.toHaveAttribute(
            "open",
          );
        }
        if (name === "requests") {
          await expect(page.locator("[data-request-kpis] > div")).toHaveCount(
            6,
          );
          await expect(page.locator(".request-history-table th")).toHaveCount(
            12,
          );
        }
        if (name === "keys")
          await expect(page.locator(".key-list-table th")).toHaveCount(8);
        await page.evaluate(() => document.fonts.ready);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          `${name} ${language} ${width}: document overflow`,
        );
        const a11y = await new AxeBuilder({ page })
          .include(selector)

          .analyze();
        const serious = a11y.violations.filter((row) =>
          ["serious", "critical"].includes(row.impact),
        );
        if (serious.length)
          failures.push({
            name,
            language,
            width,
            a11y: serious.map((row) => ({
              id: row.id,
              nodes: row.nodes.map((node) => ({
                target: node.target,
                html: node.html,
                summary: node.failureSummary,
              })),
            })),
          });
        const geometry = await page.locator(selector).evaluate((element) => {
          const h = element.querySelector("h1");
          const r = h?.getBoundingClientRect();
          return r
            ? {
                titleX: r.x,
                titleY: r.y,
                titleSize: getComputedStyle(h).fontSize,
              }
            : {};
        });
        await page.screenshot({
          path: `${output}/${language}-${width}-${name}.png`,
          fullPage: true,
          animations: "disabled",
        });
        if (width >= 1024 && name !== "overview")
          assert.equal(
            geometry.titleSize,
            "30px",
            `${name}: reference desktop title size`,
          );
        const contrastNodes =
          name === "requests"
            ? a11y.passes
                .find((rule) => rule.id === "color-contrast")
                ?.nodes.map((node) => ({
                  target: node.target,
                  checks: node.any.map((check) => check.data),
                }))
            : undefined;
        report.push({ name, language, width, ...geometry, contrastNodes });
        await writeFile(
          `${output}/report.json`,
          JSON.stringify({ report, failures, requests }, null, 2),
        );
      }
      if (language === "zh" && !process.env.ALIGNMENT_CAPTURE_ONLY) {
        await page.goto("https://alignment.test/console/system/channels");
        await page.locator(".system-channel-row > summary").click();
        await expect(page.locator(".system-channel-resource")).toBeVisible();
        await page.locator(".system-channel-resource button").first().click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await page.keyboard.press("Escape");
        await page.goto("https://alignment.test/console/keys");
        await page.locator('.key-list-state [role="switch"]').click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        assert.equal(
          requests.length,
          0,
          "Opening confirmation must not mutate keys",
        );
        await page.keyboard.press("Escape");
        mode = "large";
        await page.goto("https://alignment.test/console/system/channels");
        const channelList = page.locator("[data-system-channel-list]");
        await expect(channelList.locator(".system-channel-row")).toHaveCount(
          20,
        );
        await channelList
          .locator(":scope > .system-list-pagination button")
          .last()
          .click();
        await expect(channelList.locator(".system-channel-row")).toHaveCount(5);
        await channelList.locator("input").fill("Fixture channel 24");
        await expect(channelList.locator(".system-channel-row")).toHaveCount(1);
        await channelList.locator("input").fill("");
        await expect(channelList.locator(".system-channel-row")).toHaveCount(
          20,
        );
        await channelList
          .locator(".system-channel-row > summary")
          .first()
          .click();
        await expect(
          channelList.locator(".system-channel-resource"),
        ).toHaveCount(20);
        const resourceNext = channelList
          .locator(".system-channel-row[open] .system-list-pagination button")
          .last();
        await resourceNext.click();
        await expect(
          channelList.locator(".system-channel-resource"),
        ).toHaveCount(20);
        await resourceNext.click();
        await expect(
          channelList.locator(".system-channel-resource"),
        ).toHaveCount(5);
        await expect(resourceNext).toBeDisabled();
        mode = "normal";
        await page.goto("https://alignment.test/console/system/sync");
        const gatewayInput = page
          .locator('.gateway-workspace input[type="number"]')
          .first();
        await expect(gatewayInput).toHaveValue("100");
        await gatewayInput.fill("101");
        for (const index of [1, 2, 3, 4, 0]) {
          await page
            .locator(
              ".system-operations > .system-page-heading .system-segments button",
            )
            .nth(index)
            .click();
          await expect(page.locator(".system-ops-body:visible")).toHaveCount(1);
        }
        await expect(gatewayInput).toHaveValue("101");
        await page
          .getByRole("button", { name: "取消更改", exact: true })
          .click();
        await expect(gatewayInput).toHaveValue("100");
        for (const next of ["empty", "error"]) {
          mode = next;
          for (const [, path, selector] of paths.filter(([name]) =>
            ["accounts", "models", "groups", "channels", "requests"].includes(
              name,
            ),
          )) {
            await page.goto("https://alignment.test" + path);
            await page.locator(selector).waitFor();
            if (next === "error")
              await expect(
                page.locator(selector).getByRole("alert").first(),
              ).toBeVisible();
          }
        }
      }
      assert.deepEqual(errors, []);
      await page.context().close();
    }
  for (const role of process.env.ALIGNMENT_CAPTURE_ONLY ? [] : [1, 5, 10]) {
    const page = await openBuild(adapter, current, "zh", role);
    await page.goto("https://alignment.test/console/system/sync?ops=gateway");
    if (role < 10)
      await expect(page.locator('[data-system-page="ops"]')).toHaveCount(0);
    else {
      await page.locator('[data-system-page="ops"]').waitFor();
      await expect(
        page.locator(".system-operations .system-segments button"),
      ).toHaveCount(4);
      await expect(
        page.locator(".system-operations .gateway-settings"),
      ).toHaveCount(0);
    }
    await page.context().close();
  }
  await writeFile(
    `${output}/report.json`,
    JSON.stringify({ report, failures, requests }, null, 2),
  );
  assert.deepEqual(failures, []);
  assert.deepEqual(requests, []);
  console.log(
    `PASS ${report.length} page/language/viewport checks${process.env.ALIGNMENT_CAPTURE_ONLY ? " (capture and accessibility only)" : ", expanded channel details, key confirmation, empty/error states and role boundaries"}`,
  );
} finally {
  await browser.close();
}

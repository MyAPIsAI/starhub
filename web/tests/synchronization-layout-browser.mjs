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
  await mkdir("test-results/synchronization-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const errors = [],
        reads = [],
        writes = [];
      let mode = "normal",
        role = 100;
      let fleetPolicy={revision:0,expected:[],heartbeat_seconds:30,load_lag_seconds:60};
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      const timestamp = new Date(Date.now() - 240000).toISOString();
      const item = (index) => ({
        resource_id: `resource-${index}`,
        channel_id: "7",
        model_id: `model-${index}`,
        model_name: `Model ${index}`,
        price_tier: 4,
        quality_level: "S1",
        state: ["hot", "degraded", "cold_new", "cold_silent", "disabled"][
          index % 5
        ],
        trend: ["stable", "degraded", "degrading"][index % 3],
        score: index === 2 ? 0 : 90,
        local_state: [
          "normal",
          "circuit",
          "unknown",
          "downweight",
          "recovering",
        ][index % 5],
      });
      const makeStatus = () => ({
        instance_id: "responding-node",
        pending_events: 1,
        synchronization: {
          received: {
            snapshot_version: "received-v2",
            checksum: "new-sum",
            published_at: timestamp,
            received_at: timestamp,
          },
          serving_process: {
            instance_id: "responding-node",
            snapshot_version: "loaded-v1",
            checksum: "old-sum",
            loaded_at: timestamp,
            observed_at: new Date().toISOString(),
            stale: true,
            last_error: "",
            last_rejected_error: "Injected rejection",
            last_rejected_version: "rejected-v3",
            last_rejected_at: timestamp,
          },
          instances: [
            {
              instance_id: "peer-node",
              snapshot_version: "loaded-v1",
              checksum: "old-sum",
              last_seen: timestamp,
              last_error: "",
            },
          ],
          inventory: {
            id: "inventory-1",
            sequence: 1,
            source: "fixture",
            revision: 2,
          },
          directory_receipt: {
            snapshot_id: "inventory-2",
            source: "fixture",
            sequence: 2,
            checksum: "directory-sum",
            resource_revision: 3,
            received_at: timestamp,
          },
        },
        loaded_snapshot: {
          snapshot_version: "loaded-v1",
          checksum: "old-sum",
          published_at: timestamp,
          items: Array.from({ length: mode === "many" ? 65 : 5 }, (_, i) =>
            item(i),
          ),
        },
        events: [
          {
            event_id: "event-1",
            path: "/resource-failure",
            created_at: Math.floor(Date.now() / 1000),
            delivered_at: 0,
            attempts: 2,
            last_error: "Injected delivery failure",
          },
        ],
      });
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          path = new URL(req.url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (req.method() !== "GET") {
          if(path==="/api/resource/routing-fleet"){
            const body=req.postDataJSON();assert.equal(body.expected_revision,fleetPolicy.revision);fleetPolicy={revision:fleetPolicy.revision+1,expected:body.expected,heartbeat_seconds:body.heartbeat_seconds,load_lag_seconds:body.load_lag_seconds};
            return route.fulfill({json:{success:true,data:{}}});
          }
          writes.push(path);
          assert.equal(path, "/api/option/reload");
          return route.fulfill({
            json: {
              success: true,
              data: {
                database_version: 3,
                loaded_version: 3,
                in_sync: true,
                instances: [],
              },
            },
          });
        }
        reads.push(path);
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "sync-fixture",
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
        else if(path==="/api/resource/routing-fleet")data={policy:fleetPolicy,complete:false,members:fleetPolicy.expected.map(instance_id=>({instance_id,state:"missing",load_lag_seconds:null})),unexpected:[],instances:[{instance_id:"expected-boot"}],observed_at:new Date().toISOString()};
        else if(path==="/api/resource/routing-tier-events")data={event_limit:200,retention_hours:24,rows:[{event:{event_id:"tier-1",resource_id:"resource-0",snapshot_version:"loaded-v1",checksum:"old-sum",price_tier:5,observed_at:Math.floor(Date.now()/1000)},previous_tier:3,loaded_tier:4,state:"mismatch"}]};
        else if (path === "/api/resource/routing-window") {const until=Math.floor(Date.now()/1000)+1;data={from:until-300,until,complete:true,unattributed:0,truncated:false,rows:[{resource_id:"resource-0",attempts:4,success:3,duration_samples:3,duration_sum_ms:300}]};}
        else if (path === "/api/resource/publication-context") data = {
          schema: "exact_model_pairs_preview_v1", profile: "openai_text_exact_v1",
          supported_endpoints: ["/v1/chat/completions", "/v1/messages"],
          resource_revision: 2, channel_revision: 1, option_version: 1,
          channels: [{ id: "7", name: "Gateway channel", type: 1, status: 1 }],
          preview_only: true, affects_gateway_routing: false,
        };
        else if (path === "/api/resource/routing-status") {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Injected routing failure" },
            });
          data = makeStatus();
          if (mode === "legacy") {
            delete data.loaded_snapshot;
            delete data.events;
            delete data.pending_events;
          }
          if (mode === "malformed") data.loaded_snapshot.items[0].score = -1;
          if (mode === "empty") {
            data.loaded_snapshot = null;
            data.events = [];
            data.synchronization.received = null;
          }
        } else if (path === "/api/resource") {
          if (mode === "inventory-error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Injected inventory failure" },
            });
          data = {
            revision: 2,
            updated_at: 0,
            affects_gateway_routing: false,
            regions: {},
            placements:
              mode === "empty"
                ? {}
                : {
                    "directory-only": {
                      modelId: null,
                      groupIds: [],
                      enabled: false,
                    },
                  },
            snapshot:
              mode === "empty"
                ? null
                : {
                    id: "inventory-1",
                    sequence: 1,
                    source: "fixture",
                    publishedAt: timestamp,
                    receivedAt: timestamp,
                    channels: [
                      {
                        id: "7",
                        name: "Stored channel",
                        provider: "compatible",
                        enabled: true,
                      },
                    ],
                    instances: [
                      {
                        id: "directory-only",
                        channelId: "7",
                        upstreamModel: "unscored-model",
                        canonicalModel: "unscored-model",
                        protocols: ["OpenAI"],
                        capabilities: ["text"],
                        contextLength: 4096,
                        region: "",
                        status: "available",
                        latencyMs: 0,
                      },
                    ],
                  },
          };
        } else if (path === "/api/option/status")
          data = {
            database_version: 3,
            loaded_version: 2,
            in_sync: false,
            instances: [
              {
                id: "peer-old",
                version: 2,
                last_seen: Math.floor(Date.now() / 1000),
              },
            ],
          };
        else return route.fulfill({ json: { success: true, data: [] } });
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${port}/console/system/sync`);
      const main = page.locator(".sync-dashboard");
      await expect(main.locator("[data-sync-resource]")).toHaveCount(6);
      await expect(main.locator("thead th")).toHaveCount(10);
      await expect(main.locator(".sync-tier-events")).toHaveAttribute("tabindex", "0");
      await expect(main.locator(".sync-resource-link")).toHaveText(
        [...Array(5).fill("Gateway channel"), "Stored channel"],
      );
      await expect(main.locator('[data-sync-resource="resource-0"] .sync-resource-link'))
        .toHaveAttribute("title", "resource-0");
      await expect(main.locator(".sync-summary > section")).toHaveCount(3);
      await expect(main.locator(".sync-records > section")).toHaveCount(3);
      await expect(
        main.locator(".sync-footnote, .sync-advanced, .configuration-sync"),
      ).toHaveCount(0);
      await expect(page.locator(".management-section-navigation")).toHaveCount(
        0,
      );
      await expect(main.locator(".sync-age[data-stale=true]")).toBeVisible();
      await expect(main.locator('[data-sync-resource="resource-0"] td').nth(6)).toHaveText("4");
      await expect(main.locator('[data-sync-resource="resource-0"] td').nth(7)).toHaveText("75.00%");
      await expect(
        main.locator('[data-sync-resource="resource-2"] td').nth(5),
      ).toHaveText("0");
      await expect(
        main.locator('[data-sync-resource="directory-only"] td').nth(5),
      ).toHaveText("—");
      await expect(main.locator(".sync-records")).toContainText(
        "Injected rejection",
      );
      await expect(main.locator(".sync-records")).toContainText(
        "Injected delivery failure",
      );
      assert.ok(!reads.includes("/api/option/status"));
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      assert.equal(
        await page.locator("html").getAttribute("dir"),
        language === "ar" ? "rtl" : "ltr",
      );
      if (width === 1920)
        assert.ok(
          await main
            .locator(".sync-summary")
            .evaluate((el) =>
              Array.from(el.children).every(
                (child) =>
                  child.getBoundingClientRect().top ===
                  el.children[0].getBoundingClientRect().top,
              ),
            ),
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
        path: `test-results/synchronization-layout/${language}-${width}.png`,
        fullPage: true,
      });
      checks++;
      const input = main.locator("input");
      await input.fill("Stored channel");
      await expect(main.locator("[data-sync-resource]")).toHaveCount(1);
      await input.fill("Gateway channel");
      await expect(main.locator("[data-sync-resource]")).toHaveCount(5);
      await input.fill("resource-1");
      await expect(main.locator("[data-sync-resource]")).toHaveCount(1);
      await input.fill("");
      await main.locator("select").selectOption("abnormal");
      await expect(main.locator("[data-sync-resource]")).toHaveCount(3);
      await main.locator("select").selectOption("cold");
      await expect(main.locator("[data-sync-resource]")).toHaveCount(2);
      await main.locator("select").selectOption("");
      const scroll = main.locator(".sync-resource-scroll");
      if (width === 390)
        await scroll.evaluate(
          (el) =>
            (el.scrollLeft =
              document.dir === "rtl" ? -el.scrollWidth : el.scrollWidth),
        );
      const button = main
        .locator('[data-sync-resource="resource-0"] td')
        .last()
        .getByRole("button");
      await button.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Model 0");
      await expect(dialog).toContainText("Gateway channel");
      await expect(dialog).toContainText("resource-0");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(button).toBeFocused();
      assert.deepEqual(writes, []);
      checks++;
      if (language === "en" && width === 1920) {
        const before = reads.filter(
          (p) => p === "/api/resource/routing-status",
        ).length;
        await main
          .locator(".sync-actions")
          .getByRole("button", { name: "Refresh status", exact: true })
          .click();
        await expect
          .poll(
            () =>
              reads.filter((p) => p === "/api/resource/routing-status").length,
          )
          .toBeGreaterThan(before);
        assert.deepEqual(writes, []);
        checks++;
        await main.locator('.routing-fleet summary').click();
        await main.getByRole('button',{name:'Edit expected fleet',exact:true}).click();
        await main.getByLabel('Expected boot IDs (one per line)',{exact:true}).fill('expected-boot');
        await main.locator('.routing-fleet input[type=checkbox]').check();
        await page.screenshot({path:'test-results/synchronization-layout/fleet-editor.png',fullPage:true});
        await main.getByRole('button',{name:'Save fleet',exact:true}).click();
        await expect(main.locator('.routing-fleet')).toContainText('Incomplete');
        await expect(main.locator('.sync-tier-events')).toContainText('mismatch');
        checks++;
        for (const next of [
          "error",
          "malformed",
          "inventory-error",
          "legacy",
          "empty",
          "many",
        ]) {
          mode = next;
          await page.reload();
          await expect(page.locator(".sync-dashboard")).toBeVisible();
          if (["error", "malformed"].includes(next)) {
            await expect(page.locator("[data-sync-resource]")).toHaveCount(1);
            await expect(page.locator(".sync-summary")).not.toContainText(
              "loaded-v1",
            );
          } else if (next === "inventory-error")
            await expect(page.locator("[data-sync-resource]")).toHaveCount(5);
          else if (next === "legacy") {
            await expect(page.locator("[data-sync-resource]")).toHaveCount(1);
            await expect(page.locator(".sync-records")).toContainText(
              "unavailable",
            );
          } else if (next === "empty")
            await expect(page.locator("[data-sync-resource]")).toHaveCount(0);
          else {
            await expect(page.locator("[data-sync-resource]")).toHaveCount(30);
            await page
              .getByRole("button", { name: "Next", exact: true })
              .click();
            await expect(
              page.locator('[data-sync-resource="resource-30"]'),
            ).toBeVisible();
          }
          checks++;
        }
        role = 1;
        const start = reads.length;
        await page.reload();
        await expect(page.locator(".sync-dashboard")).toHaveCount(0);
        await expect(page.locator("main")).toContainText(
          "System administrator access required",
        );
        assert.ok(
          !reads
            .slice(start)
            .some((p) =>
              [
                "/api/resource",
                "/api/resource/routing-status",
                "/api/option/status",
              ].includes(p),
            ),
        );
        checks++;
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`Synchronization layout: ${checks} checks passed`);
} finally {
  await browser?.close();
  await vite.close();
}

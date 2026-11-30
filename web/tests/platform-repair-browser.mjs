import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";

const base = process.env.VEYRA_URL || "http://127.0.0.1:5198";
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const phase = process.argv[2] || "keys";
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addInitScript(() => localStorage.setItem("xy-language", "zh"));
const api = async (method, route, data) => {
  const response = await context.request.fetch(base + route, { method, data });
  const body = await response.json();
  assert.equal(response.status(), 200, JSON.stringify(body));
  assert.equal(body.success, true, JSON.stringify(body));
  return body.data;
};
try {
  await api("POST", "/api/user/login", { username: "root", password: "RepairChanged93" }).catch(async () => {
    await api("POST", "/api/user/login", { username: "root", password: "RepairFixture92" });
    await api("PUT", "/api/user/self", { current_password: "RepairFixture92", new_password: "RepairChanged93" });
    await api("POST", "/api/user/2fa/skip");
    await api("PUT", "/api/option", { key: "ip_rate_limit", value: "10000" });
    await api("POST", "/api/channel", { name: "Repair fixture", type: 1, key: "fixture-only", models: "repair-a,repair-b", group: "default", status: 1 });
  });
  await api("POST", "/api/user/2fa/skip");
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await mkdir("test-results/platform-repairs", { recursive: true });
  if (phase === "keys") {
    await page.goto(base + "/console/keys?create=1");
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "清空选择", exact: true }).click();
    await dialog.getByRole("button", { name: "创建密钥", exact: true }).click();
    await dialog.getByText("请至少选择一个当前分组可用的模型。", { exact: true }).waitFor();
    await dialog.getByLabel("搜索授权模型").fill("repair-b");
    assert.equal(await dialog.locator('input[type="checkbox"]').count(), 1);
    await dialog.getByRole("button", { name: "选择当前全部模型", exact: true }).click();
    await dialog.getByText("已选 2 个。", { exact: false }).waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/key-models-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: "test-results/platform-repairs/key-models-mobile.png" });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  if (phase === "key-status") {
    const key = await api("POST", "/api/token", { name: "Disabled fixture", group: "default", model_limits: "repair-a", unlimited_quota: true });
    await api("PUT", `/api/token/${key.id}`, { id: key.id, status: 2 });
    await page.goto(base + "/console/keys");
    const status = page.locator(".key-status-pill.is-disabled").first();
    await status.waitFor();
    assert.equal(await status.evaluate((node) => getComputedStyle(node).color), "rgb(180, 35, 24)");
    await page.screenshot({ path: "test-results/platform-repairs/disabled-key.png" });
  }
  if (phase === "key-unlock") {
    const key = await api("POST", "/api/token", { name: "Unlock fixture", group: "default", model_limits: "repair-a", unlimited_quota: true });
    await api("POST", `/api/token/${key.id}/unlock`, { expected_user_id: 1, password: "RepairChanged93" });
    await page.goto(base + "/console/keys");
    await page.reload();
    await page.getByRole("button", { name: "查看 Unlock fixture 的密钥", exact: true }).click();
    await page.getByRole("button", { name: "隐藏 Unlock fixture 的密钥", exact: true }).waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(await page.locator(`[data-key-id="${key.id}"] .key-list-credential code`).textContent(), key.key);
    await page.getByRole("button", { name: "隐藏 Unlock fixture 的密钥", exact: true }).click();
    assert.notEqual(await page.locator(`[data-key-id="${key.id}"] .key-list-credential code`).textContent(), key.key);
    console.log("PASS refreshed unlock reuses only server-held grant");
  }
  if (phase === "key-groups") {
    await page.route("**/api/token/owned-choices?*", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.data.groups = [{ group: "default", ratio: 1, state: "available" }, { group: "77-private", ratio: 0.5, state: "not_authorized" }, { group: "empty", ratio: 0.5, state: "no_models" }];
      await route.fulfill({ response, json: body });
    });
    await page.goto(base + "/console/keys?create=1");
    const dialog = page.getByRole("dialog");
    await dialog.getByText("为什么有些分组不可选？", { exact: true }).click();
    await dialog.getByText("当前账号未获此专用分组授权，请管理员添加账号 ID。", { exact: false }).waitFor();
    assert.equal(await dialog.locator('#native-key-group option[value="77-private"]').evaluate((node) => node.disabled), true);
    assert.equal(await dialog.locator('#native-key-group option[value="empty"]').evaluate((node) => node.disabled), true);
    await page.screenshot({ path: "test-results/platform-repairs/group-diagnostics.png" });
  }
  if (phase === "connection") {
    const key = await api("POST", "/api/token", { name: "Connection fixture", group: "default", model_limits: "repair-a", unlimited_quota: true });
    await page.goto(base + `/console/connect?key=${key.id}&model=repair-a`);
    await page.getByLabel("接入工具", { exact: true }).selectOption("codex");
    await page.getByText("密钥已授权此模型，但当前分组未声明支持此工具所需协议。", { exact: false }).waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/protocol-diagnostic.png" });
  }
  if (phase === "connection-help") {
    const keys = await api("GET", "/api/token/owned");
    await page.goto(base + `/console/connect?key=${keys.find((key) => key.status === 1).id}&model=repair-a`);
    await page.getByText("这是 MyAPIs 网关配置，请在目标客户端验证连接。", { exact: false }).waitFor();
    assert.match(await page.locator(".access-code").textContent(), /# MyAPIs gateway configuration/);
    await page.screenshot({ path: "test-results/platform-repairs/connection-help.png", fullPage: true });
  }
  if (phase === "account") {
    await page.goto(base + "/console/settings");
    await page.getByRole("button", { name: "刷新账号资料", exact: true }).waitFor();
    assert.equal(await page.getByText("服务器账号", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "重新读取资料", exact: true }).count(), 0);
    await page.getByRole("button", { name: "刷新账号资料", exact: true }).click();
    await page.screenshot({ path: "test-results/platform-repairs/account.png", fullPage: true });
  }
  if (phase === "token-count") {
    await api("PUT", "/api/plaza/meta", { model: "repair-a", vendor: "fixture", vendor_display: "Fixture", context_length: 1048576, max_output: 131072 });
    await page.goto(base + "/console/model-pricing");
    const row = page.locator('[data-server-model="repair-a"]');
    await row.getByText("1M", { exact: true }).waitFor();
    await row.getByText("128K", { exact: true }).waitFor();
    await row.getByRole("button", { name: "编辑元数据", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("上下文上限（0 表示未知）", { exact: true }).fill("2M");
    await dialog.getByRole("button", { name: "预览元数据变更", exact: true }).click();
    await dialog.getByText("2097152 / 131072", { exact: false }).waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/token-count.png" });
  }
  if (phase === "model-metadata") {
    await api("PUT", "/api/plaza/meta", { model: "repair-a", vendor: "fixture", vendor_display: "Fixture", tags: "code,responses", description: "模型说明测试", context_length: 1048576, max_output: 131072 });
    await page.goto(base + "/console/model-pricing");
    await page.getByLabel("搜索服务器模型", { exact: true }).fill("模型说明测试");
    const row = page.locator('[data-server-model="repair-a"]');
    await row.getByText("code,responses", { exact: true }).waitFor();
    await row.getByText("模型说明测试", { exact: true }).waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/model-metadata.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  if (phase === "ledger-link") {
    await page.route("**/api/ledger/v2?*", async (route) => {
      assert.equal(new URL(route.request().url()).searchParams.get("log_id"), "42");
      await route.fulfill({ json: { success: true, data: { schema: "money_ledger_v2", amount_unit: "usd_nano", user_id: 1, page: 1, page_size: 10, total: 1, items: [{ id: 1, user_id: 1, sequence: 1, operation_id: "fixture-settlement", type: "consumption", available_delta_nano: "-1", reserved_delta_nano: "0", spent_delta_nano: "1", available_after_nano: "9", reserved_after_nano: "0", spent_after_nano: "1", log_id: 42, reservation_id: "fixture-reservation", reason: "Fixture", funding_source: "spendable_quota", created_at: 1796000000 }] } } });
    });
    await page.goto(base + "/console/billing?log=42");
    const ledger = page.locator("[data-money-ledger]");
    await ledger.getByRole("link", { name: "调用编号：log_42", exact: true }).waitFor();
    await ledger.getByText("记账依据", { exact: true }).click();
    await ledger.getByText("账本流水号", { exact: true }).waitFor();
    assert.match(await ledger.getByRole("link", { name: "调用编号：log_42", exact: true }).getAttribute("href"), /range=all&query=log_42&trace=log_42/);
    await page.screenshot({ path: "test-results/platform-repairs/ledger-call.png", fullPage: true });
  }
  if (phase === "responses") {
    const catalog = await api("GET", "/api/plaza/meta/configuration");
    const meta = catalog.models.find(item => item.model === "repair-a");
    await api("PUT", "/api/plaza/meta", { ...meta, tags: "responses" });
    const key = await api("POST", "/api/token", { name: "Responses fixture", group: "default", model_limits: "repair-a", unlimited_quota: true });
    await page.route(`**/api/playground/${key.id}/status`, (route) => route.fulfill({ json: { success: true, data: { user_id: 1, token_id: key.id, unlocked: true } } }));
    await page.route(`**/api/playground/${key.id}/responses`, (route) => {
      const body = route.request().postDataJSON();
      assert.equal(body.model, "repair-a");
      assert.ok(Array.isArray(body.input));
      assert.equal(body.messages, undefined);
      return route.fulfill({ json: { id: "resp-fixture", status: "completed", model: "repair-a", output: [{ type: "message", content: [{ type: "output_text", text: "Responses 浏览器验证成功" }] }], usage: { input_tokens: 7, output_tokens: 3 } } });
    });
    await page.goto(base + `/console/playground?key=${key.id}&model=repair-a&protocol=Responses`);
    await page.getByRole("button", { name: "发送请求", exact: true }).click();
    await page.getByText("Responses 浏览器验证成功", { exact: true }).waitFor();
    assert.ok(page.url().includes("/console/connect?"));
    assert.equal(await page.locator('.xy-sidebar-nav a[href="/console/playground"]').count(), 0);
    assert.match(await page.locator("pre").last().textContent(), /\/v1\/responses/);
    await page.screenshot({ path: "test-results/platform-repairs/responses-playground.png", fullPage: true });
  }
  if (phase === "channel-groups") {
    await page.goto(base + "/admin?tab=resources#channels");
    await page.getByRole("button", { name: "新建渠道", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("搜索渠道分组", { exact: true }).fill("default");
    const checkbox = dialog.getByRole("checkbox", { name: /default.*1×/ });
    assert.equal(await checkbox.isChecked(), true);
    await checkbox.uncheck();
    await dialog.getByText("至少选择一个启用的分组。", { exact: true }).waitFor();
    await checkbox.check();
    await page.screenshot({ path: "test-results/platform-repairs/channel-groups.png" });
  }
  if (phase === "admin-navigation") {
    await page.goto(base + "/admin?tab=resources#channels");
    await page.getByRole("button", { name: "新建渠道", exact: true }).waitFor();
    assert.ok(page.url().includes("tab=channels"));
    assert.equal(await page.getByRole("heading", { name: "服务器模型定价", exact: true }).count(), 0);
    await page.locator(".admin-tabbar").getByRole("button", { name: "模型定价", exact: true }).click();
    await page.getByRole("heading", { name: "服务器模型定价", exact: true }).waitFor();
    assert.ok(page.url().includes("tab=pricing"));
    assert.equal(await page.getByRole("button", { name: "新建渠道", exact: true }).count(), 0);
    await page.screenshot({ path: "test-results/platform-repairs/admin-pricing.png" });
    await page.locator(".admin-tabbar").getByRole("button", { name: "配置同步", exact: true }).click();
    await page.waitForURL("**/admin?tab=configuration*");
    assert.equal(await page.getByRole("heading", { name: "服务器模型定价", exact: true }).count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: "test-results/platform-repairs/admin-config-mobile.png" });
  }
  if (phase === "admin-links") {
    await page.goto(base + "/console/model-pricing");
    await page.getByRole("link", { name: "模型计费定价", exact: true }).click();
    await page.waitForURL("**/admin?tab=pricing");
    await page.getByRole("heading", { name: "服务器模型定价", exact: true }).waitFor();
    await page.locator(".server-token-pricing").getByRole("link", { name: "配置同步", exact: true }).click();
    await page.waitForURL("**/admin?tab=configuration");
    await page.goto(base + "/console/channels");
    await page.getByRole("button", { name: "发布与绑定", exact: true }).click();
    await page.getByRole("link", { name: "管理渠道", exact: true }).first().click();
    await page.waitForURL("**/admin?tab=channels");
    await page.getByRole("button", { name: "新建渠道", exact: true }).waitFor();
  }
  if (phase === "inventory-layout") {
    const catalog = await api("GET", "/api/resource");
    await api("PUT", "/api/resource", { expected_revision: catalog.revision, snapshot: { id: "repair-inventory", sequence: (catalog.snapshot?.sequence ?? 0) + 1, publishedAt: new Date().toISOString(), source: "repair-fixture", channels: [{ id: "fixture", name: "Fixture supplier", provider: "", enabled: true }], instances: [{ id: "repair-resource", channelId: "fixture", upstreamModel: "repair-a", canonicalModel: "repair-a", protocols: ["OpenAI"], capabilities: ["text"], contextLength: 1048576, region: "", status: "available", latencyMs: 12 }] } });
    await page.goto(base + "/console/channels");
    await page.goto(base + "/console/channels?view=unknown");
    await page.getByRole("button", { name: "资源详情", exact: true }).click();
    await page.getByRole("dialog").getByText("1048576", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#gateway-publication").isVisible(), false);
    await page.getByRole("button", { name: "发布与绑定", exact: true }).click();
    await page.locator("#gateway-publication").waitFor({ state: "visible" });
    assert.ok(page.url().includes("view=publication"));
    await page.getByRole("button", { name: "故障与恢复", exact: true }).click();
    await page.locator("#gateway-publication").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#gateway-publication").isVisible(), false);
    await page.getByRole("button", { name: "资源清单", exact: true }).click();
    await page.screenshot({ path: "test-results/platform-repairs/inventory-layout.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: "test-results/platform-repairs/inventory-mobile.png" });
  }
  if (phase === "model-prices") {
    await api("PUT", "/api/option", { key: "model_ratio", value: '{"repair-a":2}' });
    await api("PUT", "/api/option", { key: "completion_ratio", value: '{"repair-a":4}' });
    await api("PUT", "/api/plaza/meta", { model: "repair-a", vendor: "fixture", vendor_display: "Fixture", context_length: 1048576, max_output: 131072, official_input_per_m: 3, official_output_per_m: 12 });
    await page.goto(base + "/console/model-pricing?model=repair-a");
    await page.getByRole("heading", { name: "平台计费基准价", exact: true }).waitFor();
    await page.getByText("$2", { exact: true }).waitFor();
    await page.getByText("$8", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "官方参考价", exact: true }).waitFor();
    await page.getByText("最大输入", { exact: true }).waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/model-price-comparison.png" });
  }
  if (phase === "expression") {
    await page.goto(base + "/admin?tab=pricing");
    await page.locator(".server-token-pricing tbody tr").filter({ hasText: "repair-a" }).getByRole("button").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("计价方式", { exact: true }).selectOption("expression");
    await dialog.getByLabel("计费表达式（基础美元金额）", { exact: true }).fill("tier(1)");
    await dialog.getByRole("button", { name: "校验并试算", exact: true }).click();
    await dialog.getByText('function "tier" is not allowed', { exact: false }).waitFor();
    await dialog.getByLabel("计费表达式（基础美元金额）", { exact: true }).fill("prompt_tokens * 0.000002 + completion_tokens * 0.000008");
    await dialog.getByRole("button", { name: "校验并试算", exact: true }).click();
    await dialog.getByText("样例基础费用: $0.006", { exact: true }).waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/expression-preview.png" });
    await dialog.getByRole("button", { name: "预览服务器变更", exact: true }).click();
    await dialog.getByRole("button", { name: "确认服务器定价", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  }
  if (phase === "channel-probe") {
    const channels = await api("GET", "/api/channel");
    const channel = channels.find((item) => item.name === "Repair fixture");
    await page.route(`**/api/channel/test/${channel.id}?*`, (route) => {
      const query = new URL(route.request().url()).searchParams;
      assert.equal(query.get("model"), "repair-b");
      assert.equal(query.get("protocol"), "Responses");
      return route.fulfill({ json: { success: true, data: { ok: true, protocol: "Responses", model: "repair-b", elapsed_ms: 12, message: "Responses probe succeeded", status: 1 } } });
    });
    await page.goto(base + "/admin?tab=channels");
    await page.locator("tbody tr").filter({ hasText: "Repair fixture" }).getByRole("button", { name: "测试连通", exact: true }).click();
    await page.getByRole("heading", { name: "渠道连接测试", exact: true }).waitFor();
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.getByLabel("测试协议", { exact: true }).inputValue(), "OpenAI");
    await dialog.getByLabel("测试模型", { exact: true }).selectOption("repair-b");
    await dialog.getByLabel("测试协议", { exact: true }).selectOption("Responses");
    await dialog.getByRole("button", { name: "开始连接测试", exact: true }).click();
    await dialog.getByText("repair-b", { exact: true }).last().waitFor();
    await dialog.locator('.channel-probe-result[data-ok="true"]').waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/channel-probe-protocol.png" });
  }
  if (phase === "billing-layout") {
    await page.goto(base + "/console/billing");
    await page.getByLabel("兑换码", { exact: true }).waitFor();
    assert.equal(await page.locator(".bc-protection-card").count(), 0);
    assert.equal(await page.locator(".bc-wallet-card").evaluate(node => getComputedStyle(node).borderTopWidth), "0px");
    await page.screenshot({ path: "test-results/platform-repairs/billing-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: "test-results/platform-repairs/billing-mobile.png", fullPage: true });
  }
  if (phase === "vendor-logos") {
    const catalog = await api("GET", "/api/plaza/meta/configuration");
    const meta = catalog.models.find(model => model.model === "repair-a");
    await api("PUT", "/api/plaza/meta", { ...meta, vendor: "zai", vendor_display: "智谱 AI" });
    await page.goto(base + "/models");
    const logo = page.locator('[data-model-id="repair-a"] .vendor-mark img');
    await logo.waitFor();
    assert.equal(await logo.getAttribute("src"), "/vendor-logos/zai.svg");
    await page.waitForFunction(() => [...document.querySelectorAll(".vendor-mark img")].every(image => image.complete && image.naturalWidth > 0));
    await page.getByRole("link", { name: "进入控制台", exact: true }).waitFor();
    await page.screenshot({ path: "test-results/platform-repairs/vendor-logos.png", fullPage: true });
  }
  if (phase === "model-identifier") {
    const oldModel=`repair-typo-${Date.now()}`,newModel=oldModel.replace("typo","corrected");
    const channel=await api("POST","/api/channel",{name:"Identifier fixture",type:1,key:"fixture-only",models:oldModel,group:"default",status:1});
    const key=await api("POST","/api/token",{name:"Identifier fixture",group:"default",model_limits:oldModel,unlimited_quota:true});
    const prices=await api("GET","/api/option/pricing");
    await api("PUT","/api/option/pricing",{expected_version:prices.version,options:prices.options.map(item=>item.key==="model_ratio"||item.key==="completion_ratio"?{...item,value:JSON.stringify({...JSON.parse(item.value),[oldModel]:item.key==="model_ratio"?2:4})}:item)});
    await page.goto(base+`/console/model-pricing?model=${oldModel}`);
    await page.getByRole("button",{name:"编辑元数据",exact:true}).click();
    const edit=page.getByRole("dialog");
    await edit.getByLabel("模型显示名称（不改变API标识）",{exact:true}).fill("Visible fixture model");
    await edit.getByRole("button",{name:"预览元数据变更",exact:true}).click();
    await edit.getByRole("button",{name:"确认服务器元数据",exact:true}).click();
    await edit.waitFor({state:"hidden"});
    await page.getByRole("button",{name:"纠正模型标识",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByLabel("新的模型标识",{exact:true}).fill("repair-a");
    await dialog.getByRole("button",{name:"检查关联范围",exact:true}).click();
    await dialog.getByRole("alert").filter({hasText:"target model already exists"}).waitFor();
    await dialog.getByLabel("新的模型标识",{exact:true}).fill(newModel);
    await dialog.getByRole("button",{name:"检查关联范围",exact:true}).click();
    await dialog.getByRole("button",{name:"确认迁移模型标识",exact:true}).waitFor();
    assert.equal(await dialog.getByRole("button",{name:"确认迁移模型标识",exact:true}).isDisabled(),true);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:"test-results/platform-repairs/model-identifier-mobile.png"});
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button",{name:"确认迁移模型标识",exact:true}).click();
    await dialog.waitFor({state:"hidden"});
    await page.waitForURL(`**/console/model-pricing?model=${newModel}`);
    const updated=await api("GET","/api/option/pricing");
    assert.equal(JSON.parse(updated.options.find(item=>item.key==="model_ratio").value)[newModel],2);
    assert.equal(JSON.parse(updated.options.find(item=>item.key==="completion_ratio").value)[newModel],4);
    assert.equal(JSON.parse(updated.options.find(item=>item.key==="model_ratio").value)[oldModel],undefined);
    const catalog=await api("GET","/api/plaza/meta/configuration");
    assert.ok(catalog.models.some(item=>item.model===newModel));
    assert.ok(!catalog.models.some(item=>item.model===oldModel));
    assert.equal(catalog.models.find(item=>item.model===newModel).display_name,"Visible fixture model");
    const publicModels=await api("GET","/api/plaza/models?group=default");
    assert.equal(publicModels.items.find(item=>item.id===newModel).name,"Visible fixture model");
    const tokens=await api("GET","/api/token");
    const updatedKey=tokens.find(item=>item.id===key.id);
    assert.equal(updatedKey.model_limits,oldModel+","+newModel);
    const choices=await api("GET","/api/token/owned-choices?expected_user_id=1");
    assert.ok(choices.choices.some(item=>item.model===newModel));
  }
  if (phase === "official-import") {
    const billingBefore = await api("GET", "/api/option/pricing");
    await page.goto(base + "/console/model-pricing");
    await page.getByRole("button",{name:"导入官方参考数据",exact:true}).click();
    const dialog = page.getByRole("dialog");
    const snapshot = {source_url:"https://provider.example/pricing",currency:"CNY",unit:"per_million_tokens",conditions:"Isolated fixture reference, not an actual provider quote.",retrieved_at:"2026-01-01T00:00:00Z",models:[{model:"repair-b",prices:{input_per_m:"2.1",output_per_m:"6.1",cache_write_5m_per_m:"2.6",cache_write_1h_per_m:"4.1"},limits:{context_length:131072,max_input:131072,max_output:8192}}]};
    await dialog.getByLabel("官方快照JSON",{exact:true}).fill(JSON.stringify(snapshot,null,2));
    await dialog.getByRole("button",{name:"预览导入差异",exact:true}).click();
    await dialog.getByRole("alert").filter({hasText:"only USD"}).waitFor();
    snapshot.currency="USD";
    await dialog.getByLabel("官方快照JSON",{exact:true}).fill(JSON.stringify(snapshot,null,2));
    await dialog.getByRole("button",{name:"预览导入差异",exact:true}).click();
    await dialog.getByRole("button",{name:"确认导入参考数据",exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:"test-results/platform-repairs/official-import-mobile.png"});
    await dialog.getByRole("button",{name:"确认导入参考数据",exact:true}).click();
    await dialog.waitFor({state:"hidden"});
    const catalog = await api("GET", "/api/plaza/meta/configuration");
    const meta = catalog.models.find(item=>item.model==="repair-b");
    assert.equal(meta.official_cache_write_1h_per_m,4.1);
    assert.equal(JSON.parse(meta.official_reference).source_url,snapshot.source_url);
    assert.deepEqual(await api("GET", "/api/option/pricing"),billingBefore);
    await page.goto(base + "/console/model-pricing?model=repair-b");
    await page.getByRole("link",{name:"官方参考来源",exact:true}).waitFor();
  }
  if (phase === "cache-ttl") {
    const initial = await api("GET", "/api/option/time-token-pricing");
    delete initial.rules["repair-b"];
    await api("PUT", "/api/option/time-token-pricing", {expected_version:initial.version,rules:initial.rules});
    await page.goto(base + "/admin?tab=pricing");
    await page.getByRole("button", {name:"登记独立单价",exact:true}).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("独立单价模型标识",{exact:true}).fill("repair-b");
    for (const [name,price] of [["文字输入","2"],["文字输出","6"],["缓存读取","0.2"],["缓存写入（期限未知）","3"],["缓存写入（5分钟）","2.5"],["缓存写入（1小时）","4"],["音频输入","0"],["音频输出","0"]]) {
      await dialog.getByLabel(name + " · 美元/百万词元",{exact:true}).fill(price);
    }
    await page.screenshot({path:"test-results/platform-repairs/cache-ttl-editor.png"});
    await dialog.getByRole("button",{name:"预览独立单价变更",exact:true}).click();
    await dialog.getByRole("button",{name:"确认独立单价变更",exact:true}).click();
    await dialog.waitFor({state:"hidden"});
    const saved = await api("GET", "/api/option/time-token-pricing");
    assert.equal(saved.rules["repair-b"].windows[0].prices.cache_write_5m_per_m,"2.5");
    assert.equal(saved.rules["repair-b"].windows[0].prices.cache_write_1h_per_m,"4");
    const models = await api("GET", "/api/plaza/models?group=default");
    assert.equal(models.items.find(item => item.id === "repair-b").pricing.cache_write_1h_per_m,4);
    await page.goto(base + "/console/model-pricing?model=repair-b");
    await page.getByRole("heading",{name:"独立时段单价（覆盖常规词元基准）",exact:true}).waitFor();
    await page.getByText("$2.5/1M",{exact:true}).waitFor();
    await page.getByText("$4/1M",{exact:true}).waitFor();
  }
  if (phase === "public-readability") {
    for (const config of [{language:"zh",theme:"light",width:1440},{language:"en",theme:"light",width:390},{language:"ar",theme:"dark",width:390}]) {
      const anonymous=await browser.newContext({viewport:{width:config.width,height:1000},reducedMotion:"reduce"});
      const publicPage=await anonymous.newPage();
      for(const route of ["/","/login","/status"]){
        await publicPage.goto(base+route);
        await publicPage.locator("main").first().waitFor();
        await publicPage.waitForTimeout(400);
        await publicPage.evaluate(async config=>{const {usePreferences}=await import("/src/lib/preferences.ts");usePreferences.getState().setLanguage(config.language);usePreferences.getState().setTheme(config.theme)},config);
        await publicPage.waitForTimeout(200);
        if(route==="/login")await publicPage.getByRole("dialog").waitFor();
        assert.ok(await publicPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),route+" overflow");
        const scan=await new AxeBuilder({page:publicPage}).withRules(["color-contrast"]).analyze();
        if(scan.violations.length)console.log("CONTRAST",route,config.language,JSON.stringify(scan.violations.flatMap(item=>item.nodes.map(node=>({target:node.target,summary:node.failureSummary})))));
        assert.deepEqual(scan.violations.map(item=>item.id),[],route+" contrast");
        await publicPage.screenshot({path:`test-results/platform-repairs/public-readability-${route.slice(1)||"home"}-${config.language}.png`});
      }
      await anonymous.close();
    }
  }
  if (phase === "readability") {
    await page.goto(base + "/models");
    for (const config of [{language:"zh",theme:"light",width:1440},{language:"en",theme:"light",width:390},{language:"ar",theme:"dark",width:390}]) {
      await page.evaluate(async config => { const { usePreferences } = await import("/src/lib/preferences.ts"); usePreferences.getState().setLanguage(config.language); usePreferences.getState().setTheme(config.theme); }, config);
      await page.setViewportSize({ width: config.width, height: 1000 });
      for (const [name,route] of [["models","/models"],["keys","/console/keys"],["metadata","/console/model-pricing"],["billing","/console/billing"],["pricing","/admin?tab=pricing"]]) {
        await page.goto(base + route);
        await page.locator("main").first().waitFor();
        await page.waitForTimeout(400);
        await page.evaluate(async config => { const { usePreferences } = await import("/src/lib/preferences.ts"); usePreferences.getState().setLanguage(config.language); usePreferences.getState().setTheme(config.theme); }, config);
        await page.waitForTimeout(200);
        assert.equal(await page.locator("html").getAttribute("lang"), config.language);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name}/${config.language} overflow`);
        const scan = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
        if (scan.violations.length) console.log("CONTRAST",name,config.language,JSON.stringify(scan.violations.flatMap(item => item.nodes.map(node => ({target:node.target,summary:node.failureSummary})))));
        assert.deepEqual(scan.violations.map(item => item.id), [], `${name}/${config.language} contrast`);
        await page.screenshot({ path: `test-results/platform-repairs/readability-${name}-${config.language}.png` });
        console.log("PASS layout",name,config.language,config.theme,config.width);
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log(`PASS platform repair ${phase}`);
} finally { await browser.close(); }

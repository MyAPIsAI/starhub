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
  await mkdir("test-results/region-profile-layout", { recursive: true });
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1920, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: "reduce",
      });
      const page = await context.newPage(),
        errors = [],
        reads = [],
        writes = [];
      let mode = "normal",
        role = 100;
      const profile = {
        id: "me",
        name: "Saved deployment",
        default_language: "en",
        supported_languages: "zh,en,ar,ko",
        currency: "AED",
        timezone: "Asia/Dubai",
        country_code: "AE",
        allowed_vendors: "OpenAI,Anthropic,Google",
        allowed_models: "saved-model",
        auth_plugins: "password,email",
        payment_plugins: "mock",
        legal_version: "saved-legal-v1",
        feature_flags: '{"sms":false,"future_flag":false}',
        enabled: true,
        revision: 3,
        created_at: 1796000000,
        updated_at: 1796001000,
      };
      const history = [
        {
          profile_id: "me",
          revision: 3,
          feature_flags: profile.feature_flags,
          actor_id: "1",
          created_at: 1796001000,
          kind: "features",
        },
        {
          profile_id: "me",
          revision: 1,
          feature_flags: "{}",
          actor_id: "0",
          created_at: 1796000000,
          kind: "observed",
        },
      ];
      let runtime={profile_id:"me",revision:0,brand_name:"MyAPIs",brand_byline:"by Shine AI",canonical_origin:"",session_ttl_seconds:604800,cookie_same_site:"lax",cookie_secure_only:false,browser_content_allowed:true,browser_retention_seconds:86400,responses_storage_allowed:true,async_content_allowed:true};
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
          writes.push({ path, body });
          if(path==="/api/region-runtime") {assert.equal(body.expected_revision,runtime.revision);runtime={...runtime,...body,revision:runtime.revision+1};return route.fulfill({json:{success:true,data:runtime}});}
          assert.equal(path, "/api/region-profile/features");
          if (mode === "conflict")
            return route.fulfill({
              status: 409,
              json: { success: false, message: "Changed revision" },
            });
          assert.deepEqual(body, {
            expected_profile_id: "me",
            expected_revision: profile.revision,
            features: { registration: false },
          });
          profile.feature_flags = JSON.stringify({
            ...JSON.parse(profile.feature_flags),
            ...body.features,
          });
          profile.revision++;
          profile.updated_at = 1796002000;
          history.unshift({
            profile_id: "me",
            revision: profile.revision,
            feature_flags: profile.feature_flags,
            actor_id: "1",
            created_at: profile.updated_at,
            kind: "features",
          });
          return route.fulfill({ json: { success: true, data: profile } });
        }
        reads.push(path);
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 1,
            username: "region-fixture",
            role,
            group: "default",
            status: 1,
          };
        else if (path === "/api/public/region")
          data = {
            runtime_policy:runtime,
            id: "me",
            revision: profile.revision,
            default_language: language,
            supported_languages: ["zh", "en", "ar", "ko"],
            currency: "AED",
            accounting_currency: "USD",
            feature_flags: {},
            timezone: "Asia/Dubai",
            country_code: "AE",
            phone_login_enabled: false,
            registration_enabled: true,
            legal_version: "fixture",
          };
        else if(path==="/api/region-runtime")data=runtime;
        else if (path === "/api/region-profile-overview") {
          if (mode === "error")
            return route.fulfill({
              status: 503,
              json: { success: false, message: "Unavailable" },
            });
          data = {
            active_id: "me",
            profile: { ...profile },
            persisted: mode !== "legacy",
            policy_available: mode !== "disabled",
            country_calling_code: 971,
            password_login_allowed: true,
            phone_login_available: false,
            accounting_currency: "USD",
            history: mode === "legacy" ? null : history,
          };
          if (mode === "legacy")
            Object.assign(data.profile, {
              id: "",
              name: "",
              revision: 0,
              feature_flags: "{}",
              created_at: 0,
              updated_at: 0,
            });
          if (mode === "disabled") data.profile.enabled = false;
          if (mode === "malformed")
            data.profile.feature_flags = '{"sms":"true"}';
        } else if (path === "/api/service-group/configuration")
          data = {
            groups: [],
            group_ratios: { default: 1 },
            option_version: 0,
            loaded_option_version: 0,
            revision_guards: true,
            option_version_guard: true,
            account_access_guard: true,
            account_list_validation: true,
          };
        else if (path === "/api/resource")
          data = {
            revision: 0,
            snapshot: null,
            placements: {},
            regions: {},
            updated_at: 0,
            affects_gateway_routing: false,
          };
        else return route.fulfill({ json: { success: true, data: [] } });
        return route.fulfill({ json: { success: true, data } });
      });
      await page.goto(`http://127.0.0.1:${port}/console/system/region`);
      const main = page.locator(".region-profile-dashboard");
      await expect(main.locator(".rpd-main > section")).toHaveCount(4);
      await expect(main.locator(".rpd-history")).toBeVisible();
      await expect(main.locator("[role=switch]")).toHaveCount(7);
      await expect(main.locator(".rpd-rows").first()).toContainText(
        "Asia/Dubai",
      );
      await expect(main.locator(".rpd-rows").first()).toContainText(
        "AED / USD",
      );
      assert.ok(!reads.includes("/api/resource"));
      await expect(page.locator(".management-section-navigation")).toHaveCount(
        0,
      );
      for (const toggle of await main.getByRole("switch").all())
        await expect(toggle).toBeDisabled();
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
        path: `test-results/region-profile-layout/${language}-${width}.png`,
        fullPage: true,
      });
      checks++;
      if(width===390){
        await main.locator('.region-runtime-control > button').click();
        await expect(page.getByRole('dialog')).toBeVisible();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.screenshot({path:`test-results/region-profile-layout/runtime-${language}-390.png`});
        page.once('dialog',dialog=>dialog.accept());await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);checks++;
      }
      await main.locator(".rpd-actions button").last().click();
      const registration = main.locator(
        '[data-region-feature="registration"] [role="switch"]',
      );
      await registration.click();
      assert.deepEqual(writes, []);
      await expect(registration).toHaveAttribute("aria-checked", "false");
      checks++;
      if (language === "en" && width === 1920) {
        await main
          .getByRole("button", { name: "Save new revision", exact: true })
          .click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        assert.deepEqual(writes, []);
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await expect(registration).toHaveAttribute("aria-checked", "false");
        checks++;
        mode = "conflict";
        await main
          .getByRole("button", { name: "Save new revision", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Confirm save", exact: true })
          .click();
        await expect(main.getByRole("alert")).toContainText("draft");
        await expect(registration).toHaveAttribute("aria-checked", "false");
        assert.equal(writes.length, 1);
        checks++;
        mode = "normal";
        await main
          .getByRole("button", { name: "Save new revision", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Confirm save", exact: true })
          .click();
        await expect(main.locator(".rpd-notice")).toContainText("v4");
        await expect(registration).toBeDisabled();
        await expect(registration).toHaveAttribute("aria-checked", "false");
        assert.equal(JSON.parse(profile.feature_flags).future_flag, false);
        assert.equal(profile.legal_version, "saved-legal-v1");
        checks++;
        await main.locator(".rpd-actions button").last().click();
        await registration.click();
        await main.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        await page
          .getByRole("alertdialog")
          .getByRole("button", { name: "Discard draft", exact: true })
          .click();
        await expect(registration).toBeDisabled();
        await expect(registration).toHaveAttribute("aria-checked", "false");
        checks++;
        await main.locator("summary").click();
        await expect(main.locator(".resource-regions")).toBeVisible();
        checks++;
        await main.getByRole('button',{name:'Edit brand, cookies and content policy',exact:true}).click();
        const runtimeDialog=page.getByRole('dialog');
        await runtimeDialog.getByLabel('Brand name',{exact:true}).fill('Regional Review');
        await runtimeDialog.getByLabel('Canonical origin (HTTPS, optional)',{exact:true}).fill('https://region.example');
        await runtimeDialog.getByLabel('Session lifetime (seconds)',{exact:true}).fill('600');
        await runtimeDialog.getByLabel('Allow playground drafts and history in browser session storage',{exact:true}).uncheck();
        await runtimeDialog.getByLabel('Allow upstream Responses storage and continuation',{exact:true}).uncheck();
        await runtimeDialog.getByLabel('I reviewed deployment prerequisites and retention effects; confirm save.',{exact:true}).check();
        await page.screenshot({path:'test-results/region-profile-layout/runtime-editor.png'});
        await runtimeDialog.getByRole('button',{name:'Save policy',exact:true}).click();
        await expect(runtimeDialog).toHaveCount(0);
        await expect(page.locator('.product-wordmark').first()).toHaveText('Regional Review');
        assert.equal(await page.locator('link[data-region-canonical]').getAttribute('href'),'https://region.example/console/system/region');
        await page.evaluate(()=>{sessionStorage.setItem('veyra-request-draft-v5:1',JSON.stringify({saved_at:Date.now(),value:{prompt:'Private fixture prompt'}}));sessionStorage.setItem('veyra-request-draft-v5:2','Other owner');sessionStorage.setItem('myapis-conversation-v1:[1,"key","model","OpenAI"]','Private fixture conversation');});
        await page.goto(`http://127.0.0.1:${port}/console/playground`);
        await expect(page.locator('#verify-prompt')).toBeVisible();
        await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('veyra-request-draft-v5:1'))).toBe(null);
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('veyra-request-draft-v5:2')),'Other owner');
        assert.equal(await page.evaluate(()=>sessionStorage.getItem('myapis-conversation-v1:[1,"key","model","OpenAI"]')),null);
        checks++;
        await page.goto(`http://127.0.0.1:${port}/console/system/region`);
        for (const next of ["error", "malformed", "legacy", "disabled"]) {
          mode = next;
          await page.reload();
          await expect(main).toBeVisible();
          if (next === "error" || next === "malformed") {
            await expect(main.getByRole("alert")).toBeVisible();
            await expect(main.locator(".rpd-layout")).toHaveCount(0);
          } else {
            await expect(main.locator(".rpd-layout")).toBeVisible();
            await expect(
              main.locator(".rpd-actions button").last(),
            ).toBeDisabled();
          }
          checks++;
        }
        mode = "normal";
        role = 10;
        await page.reload();
        await expect(main.locator(".rpd-actions button").last()).toBeDisabled();
        checks++;
        role = 1;
        const before = reads.length;
        await page.reload();
        await expect(page.locator(".region-profile-dashboard")).toHaveCount(0);
        assert.ok(
          !reads.slice(before).includes("/api/region-profile-overview"),
        );
        checks++;
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  console.log(`Region profile layout: ${checks} checks passed`);
} finally {
  await browser?.close();
  await vite.close();
}

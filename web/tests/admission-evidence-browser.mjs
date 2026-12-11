import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import net from "node:net";
import { createServer } from "vite";
import { chromium } from "playwright";

const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const server = await createServer({
  server: { host: "127.0.0.1", port },
  logLevel: "error",
});
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const folder = "test-results/admission-evidence";
await mkdir(folder, { recursive: true });
const report = [];
const replayFocus = process.env.REQUEST_REVIEW_FOCUS === "replay";
try {
  for (const language of replayFocus ? ["en"] : ["zh", "en", "ar", "ko"])
    for (const width of replayFocus ? [1440] : [1440, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 960 },
        reducedMotion: "reduce",
      });
      await context.addInitScript(
        ({ language, width }) => {
          localStorage.setItem("xy-language", language);
          localStorage.setItem("xy-theme", width === 390 ? "dark" : "light");
        },
        { language, width },
      );
      const page = await context.newPage();
      const errors = [];
      let paidCalls = 0;
      let failureCode = "insufficient_balance";
      let recoveryStatus;
      let withReplayKey = false;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
        if (
          route.request().method() === "POST" &&
          path.includes("/api/playground/")
        )
          paidCalls++;
        let data = [];
        if (path === "/api/user/self")
          data = {
            id: 7,
            username: "admission-fixture",
            role: 1,
            group: "default",
            status: 1,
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
            runtime_policy: {
              profile_id: "fixture",
              revision: 1,
              brand_name: "StarHub",
              brand_byline: "Fixture",
              canonical_origin: "",
              session_ttl_seconds: 3600,
              cookie_same_site: "lax",
              cookie_secure_only: false,
              browser_content_allowed: true,
              browser_retention_seconds: 3600,
              responses_storage_allowed: false,
              async_content_allowed: false,
            },
          };
        else if (path === "/api/token/owned" && withReplayKey)
          data = [
            {
              id: 1,
              user_id: 7,
              name: "fixture-key",
              key: "fixture-masked",
              status: 1,
              group: "default",
              expired_time: -1,
              remain_quota: 1000000,
              used_quota: 0,
              unlimited_quota: false,
              model_limits: "glm-5.2",
              allow_ips: "",
              auto_groups: "",
              created_at: 1796895384,
            },
          ];
        else if (path === "/api/wallet/v2")
          data = {
            schema: "wallet_v2",
            user_id: 7,
            amount_unit: "usd_nano",
            balance_nano: "1000000000",
            reserved_nano: "0",
            total_nano: "1000000000",
            spent_nano: "0",
            revision: 1,
            api_quota_linked: true,
            simulation_conversion_available: false,
          };
        else if (path === "/api/wallet")
          data = {
            user_id: 7,
            balance_nano: "1000000000",
            balance: 1000000000,
            created_at: 1796895384,
            updated_at: 1796895384,
          };
        else if (path === "/api/log")
          data = {
            total: 1,
            page: 1,
            page_size: 20,
            filtering_supported: true,
            summary: {
              observed_requests: 1,
              rejected_requests: 1,
              upstream_attempts: 0,
              success_count: 0,
              failed_count: 1,
              cancelled_count: 0,
              historical_requests: 0,
            },
            items: [
              {
                id: 1,
                user_id: 7,
                token_id: 1,
                token_name: "fixture",
                channel_id: 0,
                model: "glm-5.2",
                requested_model: "glm-5.2",
                protocol: "OpenAI",
                created_at: 1796895384,
                duration_ms: 1,
                quota: 0,
                quota_nano: "0",
                prompt_tokens: 0,
                completion_tokens: 0,
                status: 2,
                request_observed: true,
                admission_rejected: true,
                upstream_attempts: 0,
                request_id: "admission-fixture",
                request_path: "/v1/chat/completions",
                http_status:
                  failureCode === "insufficient_balance"
                    ? 402
                    : failureCode === "settlement_failed"
                      ? 200
                      : failureCode === "token_not_found"
                        ? 404
                        : 403,
                failure_stage:
                  failureCode === "token_quota_exhausted"
                    ? "authentication"
                    : "billing",
                error_code: failureCode,
                billing_recovery_status: recoveryStatus,
                error_message:
                  failureCode === "token_quota_exhausted"
                    ? "The API key quota is exhausted. The request reservation budget was not calculated."
                    : "Gateway fixture rejection.",
                admission_evidence:
                  failureCode === "insufficient_balance"
                    ? {
                        schema: 1,
                        scope: "account",
                        required_nano: "2002",
                        available_nano: "2001",
                        reserved_nano: "199999",
                        captured_at: 1796895384,
                      }
                    : undefined,
              },
            ],
          };
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ success: true, data }),
        });
      });
      await page.goto(base + "console/usage/logs?range=all");
      const row = page.locator("tbody tr").filter({ hasText: "log_1" }).first();
      try {
        await row.waitFor();
      } catch (error) {
        console.log(
          JSON.stringify({
            url: page.url(),
            body: (await page.locator("body").innerText()).slice(0, 2500),
            errors,
          }),
        );
        throw error;
      }
      await row.click();
      const evidence = page
        .getByRole("dialog")
        .locator("[data-admission-evidence]");
      await evidence.waitFor();
      const balanceHints = {
        zh: "账户可用余额不足以预留本次请求预算",
        en: "The available balance cannot cover the estimated reservation",
        ar: "الرصيد المتاح لا يغطي الحجز المتوقع",
        ko: "가용 잔액이 예상 예약액보다 적습니다",
      };
      assert.ok(
        (await page.locator(".request-outcome p").innerText()).includes(
          balanceHints[language],
        ),
      );
      const text = await evidence.innerText();
      assert.ok(
        text.includes("$0.000002002") &&
          text.includes("$0.000002001") &&
          text.includes("$0.000199999"),
      );
      await evidence.scrollIntoViewIfNeeded();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      const bounds = await evidence.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      assert.deepEqual(errors, []);
      await page.screenshot({
        path: `${folder}/admission-${language}-${width}.png`,
      });
      report.push({ language, width, passed: true });
      console.log(JSON.stringify({ language, width, passed: true }));
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      assert.equal(await page.getByRole("dialog").count(), 0);
      for (const [code, recovery, hints] of [
        [
          "model_pricing_not_configured",
          undefined,
          {
            zh: "暂不可调用",
            en: "cannot be called yet",
            ar: "ولا يمكن استدعاؤه بعد",
            ko: "호출할 수 없습니다",
          },
        ],
        [
          "token_not_found",
          undefined,
          {
            zh: "当前账户不可用",
            en: "unavailable to the current account",
            ar: "غير متاح للحساب الحالي",
            ko: "현재 계정에서",
          },
        ],
        [
          "settlement_failed",
          "recovered",
          {
            zh: "账务恢复不代表当时的响应成功",
            en: "does not change the original response outcome",
            ar: "لا يغير ذلك نتيجة الاستجابة الأصلية",
            ko: "원래 응답 결과가 변경되는 것은 아닙니다",
          },
        ],
        [
          "token_quota_exhausted",
          undefined,
          {
            zh: "预算尚未计算",
            en: "budget was not calculated",
            ar: "ولم تُحسب ميزانية هذا الطلب",
            ko: "예약 예산을 계산하지 않았습니다",
          },
        ],
        [
          "key_unavailable",
          undefined,
          {
            zh: "账户或密钥不可用",
            en: "account or key is unavailable",
            ar: "الحساب أو المفتاح غير متاح",
            ko: "계정 또는 키를 사용할 수 없습니다",
          },
        ],
        [
          "user_unavailable",
          undefined,
          {
            zh: "当前账户不可用",
            en: "account is unavailable",
            ar: "الحساب غير متاح",
            ko: "계정을 사용할 수 없습니다",
          },
        ],
        [
          "key_decryption_failed",
          undefined,
          {
            zh: "服务端密钥配置",
            en: "server credential configuration",
            ar: "إعدادات بيانات الاعتماد",
            ko: "서버 인증 정보 설정",
          },
        ],
        [
          "login_required",
          undefined,
          {
            zh: "重新登录",
            en: "Sign in again",
            ar: "سجّل الدخول مجدداً",
            ko: "다시 로그인하세요",
          },
        ],
        [
          "settlement_failed",
          undefined,
          {
            zh: "尚未确认账务恢复",
            en: "billing recovery is unconfirmed",
            ar: "لم يُؤكد استرداد الفوترة",
            ko: "청구 복구 여부가 확인되지 않았습니다",
          },
        ],
      ].filter((_, index) => !replayFocus || index === 0)) {
        failureCode = code;
        recoveryStatus = recovery;
        await page.reload();
        await row.waitFor();
        await row.click();
        await page.getByRole("dialog").waitFor();
        assert.ok(
          (await page.locator(".request-outcome p").innerText()).includes(
            hints[language],
          ),
          `${language}: ${code}`,
        );
        assert.deepEqual(errors, []);
        const dialogSize = await page.getByRole("dialog").evaluate((node) => ({
          width: node.clientWidth,
          scrollWidth: node.scrollWidth,
        }));
        assert.ok(
          dialogSize.scrollWidth <= dialogSize.width + 1,
          `${language}: ${code} overflows`,
        );
        if (code === "key_decryption_failed")
          await page.screenshot({
            path: `${folder}/key-preparation-${language}-${width}.png`,
          });
        if (code === "model_pricing_not_configured")
          assert.equal(
            await page.getByRole("dialog").locator('a[href="/models"]').count(),
            1,
          );
        if (code === "settlement_failed")
          assert.equal(
            await page
              .getByRole("dialog")
              .locator('a[href="/console/usage/logs?status=failed"]')
              .count(),
            1,
          );
        if (code === "token_quota_exhausted") {
          assert.equal(
            await page.locator("[data-admission-evidence]").count(),
            0,
          );
          await page.screenshot({
            path: `${folder}/early-quota-${language}-${width}.png`,
          });
        }
        report.push({ language, width, code, passed: true });
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
      }
      failureCode = "invalid_json";
      recoveryStatus = undefined;
      await page.evaluate(() =>
        sessionStorage.setItem(
          "veyra-request-draft-v5:7",
          JSON.stringify({
            saved_at: Date.now(),
            value: {
              prompt: "Unrelated private fixture draft",
              model: "glm-5.2",
            },
          }),
        ),
      );
      await page.reload();
      await row.waitFor();
      await row.click();
      const configureLabels = {
        zh: "使用相同模型重新配置",
        en: "Configure the same model",
        ar: "إعداد النموذج نفسه مجدداً",
        ko: "같은 모델로 다시 설정",
      };
      await page
        .getByRole("dialog")
        .getByRole("button", { name: configureLabels[language], exact: true })
        .first()
        .click();
      await page.waitForURL(
        (url) =>
          url.pathname === "/console/playground" &&
          url.searchParams.has("replay"),
      );
      const prompt = page.locator("#verify-prompt");
      await prompt.waitFor();
      assert.equal(await prompt.inputValue(), "");
      assert.equal(
        await page.evaluate(
          () =>
            JSON.parse(sessionStorage.getItem("veyra-request-draft-v5:7")).value
              .prompt,
        ),
        "Unrelated private fixture draft",
      );
      assert.equal(paidCalls, 0);
      assert.deepEqual(errors, []);
      await page.screenshot({
        path: `${folder}/configure-${language}-${width}.png`,
      });
      report.push({
        language,
        width,
        code: "metadata-only-replay",
        passed: true,
      });
      if (language === "en" && width === 1440) {
        withReplayKey = true;
        const path = await page.evaluate(async () => {
          const { prepareRequestReplay } =
            await import("/src/lib/request-replay.ts");
          return prepareRequestReplay(
            {
              trace_id: "local-fixture",
              owner_id: 7,
              key_id: "1",
              model: "glm-5.2",
              request: {
                model: "glm-5.2",
                protocol: "OpenAI",
                temperature: 0.7,
                max_tokens: 512,
                messages: [
                  { role: "user", content: "Earlier fixture question" },
                  { role: "assistant", content: "Earlier fixture response" },
                  { role: "user", content: "Fixture follow-up" },
                ],
              },
            },
            7,
            true,
            ["1"],
          );
        });
        await page.goto(new URL(path, base).toString());
        await page.locator("#verify-prompt").waitFor();
        assert.equal(
          await page.locator("#verify-prompt").inputValue(),
          "Fixture follow-up",
        );
        const history = page.locator("#verify-include-history");
        await history.waitFor();
        assert.equal(await history.isChecked(), true);
        await history.uncheck();
        const intent = new URL(page.url()).searchParams.get("replay");
        await page.waitForFunction(
          (key) =>
            JSON.parse(sessionStorage.getItem(key))?.value.includeHistory ===
            false,
          `veyra-request-replay-v1:7:${intent}`,
        );
        await page.reload();
        await page.locator("#verify-include-history").waitFor();
        assert.equal(
          await page.locator("#verify-include-history").isChecked(),
          false,
        );
        assert.equal(paidCalls, 0);
        assert.deepEqual(errors, []);
        report.push({
          language,
          width,
          code: "replay-history-choice-after-refresh",
          passed: true,
        });
      }
      await context.close();
    }
  await writeFile(
    `${folder}/${replayFocus ? "results-replay" : "results"}.json`,
    JSON.stringify(report, null, 2),
  );
} finally {
  await browser.close();
  await server.close();
}

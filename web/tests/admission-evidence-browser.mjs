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
try {
  for (const language of ["zh", "en", "ar", "ko"])
    for (const width of [1440, 390]) {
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
      let failureCode = "insufficient_balance";
      let recoveryStatus;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith("/api/")) return route.continue();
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
          };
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
                http_status: 402,
                failure_stage:
                  failureCode === "token_quota_exhausted"
                    ? "authentication"
                    : "billing",
                error_code: failureCode,
                billing_recovery_status: recoveryStatus,
                error_message:
                  "Available balance cannot cover the reservation.",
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
      ]) {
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
      await context.close();
    }
  await writeFile(`${folder}/results.json`, JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  await server.close();
}

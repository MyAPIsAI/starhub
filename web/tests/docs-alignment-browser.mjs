import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect } from "playwright/test";
import AxeBuilder from "@axe-core/playwright";
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, current } = await import("./alignment-browser.mjs");
const expect = baseExpect.configure({ timeout: 20000 });
const output =
  process.env.DOCS_OUTPUT ?? "test-results/docs-alignment-20261221";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const adapter = {
  newPage: async (options) => {
    const context = await browser.newContext(options);
    return context.newPage();
  },
};
const report = [],
  errors = [],
  writes = [];
let active;
try {
  for (const language of (process.env.DOCS_LANGUAGES ?? "zh,en,ar,ko").split(
    ",",
  ))
    for (const width of (process.env.DOCS_WIDTHS ?? "1920,390")
      .split(",")
      .map(Number)) {
      const page = await openBuild(adapter, current, language);
      active = page;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript(() => {
        window.__docsClipboard = "";
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (value) => {
              window.__docsClipboard = value;
            },
          },
        });
      });
      await page.evaluate(() => {
        window.__docsClipboard = "";
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (value) => {
              window.__docsClipboard = value;
            },
          },
        });
      });
      let catalog = "ready";
      const model = "gpt-4.1";
      await page.route("**/api/**", async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (req.method() !== "GET") {
          writes.push({ path: url.pathname, method: req.method() });
          return route.fulfill({ status: 500, json: { success: false } });
        }
        if (url.pathname === "/api/plaza/models")
          return route.fulfill(
            catalog === "error"
              ? {
                  status: 503,
                  json: {
                    success: false,
                    message: "Fixture catalog unavailable",
                  },
                }
              : {
                  json: {
                    success: true,
                    data: {
                      group: "default",
                      has_available_models: catalog !== "empty",
                      page: 1,
                      page_size: 1,
                      total: catalog === "empty" ? 0 : 1,
                      items:
                        catalog === "empty"
                          ? []
                          : [
                              {
                                id: model,
                                name: model,
                                vendor: "openai",
                                vendor_display: "OpenAI",
                                is_available: true,
                                supports_chat_completions: true,
                                pricing: {
                                  mode: "per_token",
                                  input_per_m: 2,
                                  output_per_m: 8,
                                  currency: "USD",
                                  group_ratio: 1,
                                },
                              },
                            ],
                    },
                  },
                },
          );
        return route.fallback();
      });
      await page.locator('[data-nav-item="docs"]').click();
      await expect(page).toHaveURL(/\/docs\/quickstart$/);
      await page.setViewportSize({ width, height: width < 700 ? 844 : 911 });
      if (width < 700) {
        await page.locator(".xy-topbar button:has(.lucide-moon)").click();
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "dark",
        );
      }
      const article = page.locator(".docs-article"),
        sidebar = page.locator(".docs-sidebar"),
        body = article.locator(".docs-body");
      await expect(body.locator("h2")).toHaveCount(4);
      const code = article.locator(".docs-code").first(),
        pre = code.locator('[role="tabpanel"][data-state="active"] pre');
      await expect(pre).toContainText(`"model": "${model}"`);
      await expect(page.locator(".xy-sidebar")).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      const geometry = await page.evaluate(() =>
        Object.fromEntries(
          [
            ".docs-layout",
            ".docs-sidebar",
            ".docs-search-box",
            ".docs-article",
            ".docs-article h1",
            ".docs-body h2",
            ".docs-code",
            ".docs-outline",
          ].map((selector) => {
            const r = document.querySelector(selector).getBoundingClientRect();
            return [
              selector,
              { x: r.x, y: r.y, width: r.width, height: r.height },
            ];
          }),
        ),
      );
      if (width === 1920) {
        assert.equal(Math.round(geometry[".docs-article"].width), 768);
        assert.equal(Math.round(geometry[".docs-search-box"].y), 132);
        assert.equal(Math.round(geometry[".docs-sidebar"].width), 220);
      }
      await page.screenshot({
        path: `${output}/${language}-${width}-quickstart.png`,
        animations: "disabled",
        fullPage: false,
      });
      const scan = await new AxeBuilder({ page })
        .include(".docs-layout")
        .analyze();
      assert.deepEqual(
        scan.violations
          .filter((v) => ["serious", "critical"].includes(v.impact))
          .map((v) => ({
            id: v.id,
            nodes: v.nodes.map((n) => n.failureSummary),
          })),
        [],
      );
      await code.getByRole("tab", { name: "Python", exact: true }).click();
      await expect(pre).toContainText('os.environ["MYAPIS_API_KEY"]');
      await page.keyboard.press(language === "ar" ? "ArrowLeft" : "ArrowRight");
      await expect(
        code.getByRole("tab", { name: "Node.js", exact: true }),
      ).toHaveAttribute("data-state", "active");
      await expect(pre).toContainText("process.env.MYAPIS_API_KEY");
      await code.locator(".docs-code-copy").click();
      assert.equal(
        await page.evaluate(() => window.__docsClipboard),
        await pre.textContent(),
      );
      await code.getByRole("tab", { name: "cURL", exact: true }).click();
      await expect(pre).toContainText('"max_tokens": 256');
      const toc =
        width >= 1536
          ? page.locator(".docs-outline")
          : page.locator(".docs-mobile-outline");
      if (width < 1536) await toc.locator("summary").click();
      await toc.locator("a").nth(1).click();
      await expect(page).toHaveURL(/#section-2$/);
      await expect(toc.locator("a").nth(1)).toHaveAttribute(
        "aria-current",
        "location",
      );
      const top = await body
        .locator("h2")
        .nth(1)
        .evaluate((el) => el.getBoundingClientRect().top);
      assert.ok(top >= 64 && top <= 110, `Anchored heading hidden: ${top}`);
      if (width >= 1024) {
        const position = await page.evaluate(() => window.scrollY);
        const field = sidebar.locator('input[type="search"]');
        await field.fill("temporary-no-match");
        await expect(page).toHaveURL(/#section-2$/);
        assert.equal(
          await page.evaluate(() => window.scrollY),
          position,
          "Search moved the reading position",
        );
        await field.press("Escape");
      }
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" }),
      );
      await expect(toc.locator("a").first()).toHaveAttribute(
        "aria-current",
        "location",
      );
      const openNavigation = async () => {
        if (width < 1024 && !(await sidebar.isVisible()))
          await page.locator(".docs-mobile-navigation").click();
      };
      await openNavigation();
      const search = sidebar.locator('input[type="search"]');
      await search.fill("upstream_response_incomplete");
      await expect(sidebar.locator("nav a")).toHaveCount(1);
      assert.equal(
        new URL(page.url()).pathname,
        "/docs/quickstart",
        "Search typed without submission navigated",
      );
      await search.press("Enter");
      await expect(page).toHaveURL(/\/docs\/errors\?/);
      await expect(article).toContainText("upstream_response_incomplete");
      if (language === "zh" && width === 1920) {
        await page.reload();
        await expect(search).toHaveValue("upstream_response_incomplete");
        await expect(sidebar.locator("nav a")).toHaveCount(1);
      }
      await openNavigation();
      await search.fill(
        language === "zh"
          ? "立即复制密钥"
          : language === "ar"
            ? "احفظ المفتاح فورًا"
            : "Save the key immediately",
      );
      await expect(sidebar.locator("nav a")).toHaveCount(1);
      await search.press("ArrowDown");
      await expect(sidebar.locator("nav a").first()).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/docs\/quickstart\?/);
      await openNavigation();
      await search.fill("no-such-document-987654");
      await expect(sidebar.locator("nav a")).toHaveCount(0);
      await expect(sidebar.locator(".docs-search-results")).toBeVisible();
      await search.press("Escape");
      await expect(sidebar.locator("nav a")).toHaveCount(18);
      await expect(search).toHaveValue("");
      if (language === "zh" && width === 1920) {
        const ids = await sidebar
          .locator("nav a")
          .evaluateAll((nodes) => nodes.map((n) => n.dataset.docArticle));
        for (const id of ids) {
          await sidebar.locator(`[data-doc-article="${id}"]`).click();
          await expect(page).toHaveURL(
            new RegExp(`/docs/${id === "claudeCode" ? "claude-code" : id}$`),
          );
          await expect(
            sidebar.locator(`[data-doc-article="${id}"]`),
          ).toHaveAttribute("aria-current", "page");
          await expect(article.locator("h1")).not.toBeEmpty();
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth + 1,
            ),
          );
        }
        await sidebar.locator('[data-doc-article="gemini-cli"]').click();
        await expect(article).toContainText("GOOGLE_GEMINI_BASE_URL");
        await article
          .getByRole("tab", { name: "PowerShell", exact: true })
          .click();
        await expect(article.locator(".docs-code pre")).toContainText(
          "$env:GEMINI_API_KEY",
        );
        await sidebar.locator('[data-doc-article="quickstart"]').click();
        await expect(body.locator("h2")).toHaveCount(4);
        await page.evaluate(() => {
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText: async () => {
                throw Error("Fixture blocked");
              },
            },
          });
          document.execCommand = () => false;
        });
        await code.locator(".docs-code-copy").click();
        const manual = page.getByRole("dialog");
        await expect(manual).toBeVisible();
        await expect(manual.locator("textarea")).toHaveValue(
          await pre.textContent(),
        );
        await page.keyboard.press("Escape");
        await expect(manual).toHaveCount(0);
        catalog = "error";
        await page.reload();
        await expect(
          article.locator('.docs-model-note[role="alert"]'),
        ).toBeVisible();
        await expect(pre).toContainText("<MODEL_ID>");
        catalog = "ready";
        await article
          .locator("button")
          .filter({ hasText: "重试加载目录" })
          .click();
        await expect(pre).toContainText(`"model": "${model}"`);
        catalog = "empty";
        await page.reload();
        await expect(article.locator(".docs-model-note")).toContainText(
          "暂无可用模型",
        );
        await expect(pre).toContainText("<MODEL_ID>");
        catalog = "ready";
        await page.reload();
        await expect(pre).toContainText(`"model": "${model}"`);
        await article.locator(".docs-create-key").click();
        await expect(page.getByRole("dialog")).toBeVisible();
        assert.equal(new URL(page.url()).searchParams.get("create"), "1");
        await page.goto(
          "https://alignment.test/docs?article=responses&source=docs-test#section-1",
        );
        await expect(page).toHaveURL(
          /\/docs\/responses\?source=docs-test#section-1$/,
        );
        await expect(article.locator("h1")).toContainText("Responses");
        await expect(page.locator(".xy-sidebar")).toHaveCount(0);
        await page.reload();
        await expect(page).toHaveURL(
          /\/docs\/responses\?source=docs-test#section-1$/,
        );
        await expect(article.locator("#section-1")).toHaveText("Codex");
        await sidebar.locator('[data-doc-article="auth"]').click();
        await expect(page).toHaveURL(/\/docs\/auth\?source=docs-test$/);
        await page.goBack();
        await expect(page).toHaveURL(
          /\/docs\/responses\?source=docs-test#section-1$/,
        );
      }
      report.push({ language, width, passed: true, geometry });
      console.log("PASS", language, width);
      await page.context().close();
    }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
} catch (error) {
  report.push({ passed: false, error: String(error), stack: error.stack });
  console.error(error);
  process.exitCode = 1;
  if (active && !active.isClosed()) {
    await active.screenshot({
      path: `${output}/failure.png`,
      animations: "disabled",
    });
    await writeFile(`${output}/failure.html`, await active.content());
  }
} finally {
  await writeFile(
    `${output}/report.json`,
    JSON.stringify(
      {
        report,
        errors,
        writes,
        fixturesOnly: true,
        productionAssetsOnly: true,
      },
      null,
      2,
    ),
  );
  await browser.close();
}

import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.goto(process.env.VEYRA_URL || "http://127.0.0.1:5196");
  for (const mode of ["async", "legacy", "manual"]) {
    await page.evaluate(async (mode) => {
      const { copyToClipboard } = await import("/src/lib/clipboard.ts");
      document.documentElement.lang = "zh";
      (await import("/src/lib/preferences.ts")).usePreferences
        .getState()
        .setLanguage("zh");
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value:
          mode === "async"
            ? {
                writeText: async (value) => {
                  window.copied = value;
                },
              }
            : undefined,
      });
      document.execCommand = () => mode === "legacy";
      const button = document.createElement("button");
      button.id = "copy-fixture";
      button.textContent = "Copy fixture";
      button.onclick = () =>
        copyToClipboard("fixture-only")
          .then(() => {
            window.copyResult = "copied";
          })
          .catch(() => {
            window.copyResult = "manual";
          });
      document.body.append(button);
      window.copyResult = "pending";
    }, mode);
    await page.locator("#copy-fixture").click();
    await page.waitForFunction(() => window.copyResult !== "pending");
    assert.equal(
      await page.evaluate(() => window.copyResult),
      mode === "manual" ? "manual" : "copied",
    );
    if (mode === "manual") {
      assert.equal(
        await page.getByLabel("待复制内容").inputValue(),
        "fixture-only",
      );
      await page
        .getByRole("dialog", { name: "手动复制", exact: true })
        .getByRole("button", { name: "关闭" })
        .click();
      await page
        .getByRole("dialog", { name: "手动复制", exact: true })
        .waitFor({ state: "detached" });
      assert.equal(
        await page
          .getByRole("dialog", { name: "手动复制", exact: true })
          .count(),
        0,
      );
    }
    await page.locator("#copy-fixture").evaluate((node) => node.remove());
    console.log(`PASS clipboard ${mode}`);
  }
} finally {
  await browser.close();
}

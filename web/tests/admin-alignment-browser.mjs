import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "playwright/test";
process.env.ALIGNMENT_HELPER_ONLY = "1";
const { openBuild, reference, current, compare } =
  await import("./alignment-browser.mjs");
const output = "test-results/alignment-round3";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const report = [];
const primary = [
  "/console/system",
  "/console/system/accounts",
  "/console/system/models",
  "/console/system/groups",
  "/console/system/channels",
  "/console/system/requests",
  "/console/system/sync",
];
try {
  for (const language of ["zh", "en", "ar", "ko"]) {
    for (const [width, theme] of [
      [1440, "light"],
      [390, "dark"],
      ...(language === "zh" ? [[1440, "dark"], [390, "light"], [320, "dark"]] : []),
    ]) {
      const pages = await Promise.all(
        [reference, current].map((root) =>
          openBuild(browser, root, language, 100, theme),
        ),
      );
      for (let index = 0; index < pages.length; index++) {
        const page = pages[index];
        await page.setViewportSize({ width, height: 900 });
        await page.goto("https://alignment.test/console/system");
        if (
          !index &&
          (await page.locator("html").getAttribute("data-theme")) !== theme
        ) {
          await page.getByTestId("theme-switcher").click();
          await page.getByTestId(`theme-option-${theme}`).click();
        }
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(page.locator("html")).toHaveAttribute("lang", language);
        await page
          .locator(
            index ? "[data-throughput]" : '[aria-labelledby="throughput-rpm"]',
          )
          .waitFor();
        await page.evaluate(() => document.fonts.ready);
        if (width >= 1024) {
          const links = await page
            .locator("aside a")
            .evaluateAll(
              (nodes, primary) =>
                nodes
                  .map((node) => node.getAttribute("href"))
                  .filter((href) => primary.includes(href)),
              primary,
            );
          assert.deepEqual(links, primary);
        }
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        if (index) {
          await expect(
            page.locator(".xy-topbar .workspace-wallet"),
          ).toBeVisible();
          await expect(page.locator("[data-kpi]")).toHaveCount(7);
          await expect(page.locator("[data-throughput]")).toContainText(
            (1200).toLocaleString(language),
          );
          await page
            .locator(".xy-topbar .workspace-account-menu summary")
            .click();
          await expect(
            page.locator(".xy-topbar .workspace-account-time"),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(
            page.locator(".xy-topbar .workspace-account-time"),
          ).toBeHidden();
          if (width < 1024) {
            await page.locator(".xy-menu-toggle").click();
            await expect(
              page.locator(
                '[data-management-extras] a[href="/console/system/gateway"]',
              ),
            ).toBeVisible();
            await page.keyboard.press("Escape");
          }
        }
      }
      await Promise.all(pages.map(async (page) => {
        await page.mouse.move(0, 0);
        await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      }));
      const shots = await Promise.all(
        pages.map((page, index) =>
          page.screenshot({
            path: `${output}/${language}-${width}-${theme}-${index ? "starhub" : "reference"}.png`,
            animations: "disabled",
          }),
        ),
      );
      const { different, total, diff } = await compare(
        pages[0],
        shots.map((shot) => shot.toString("base64")),
      );
      await writeFile(
        `${output}/${language}-${width}-${theme}-diff.png`,
        Buffer.from(diff, "base64"),
      );
      report.push({
        language,
        width,
        theme,
        different,
        total,
        note: "Root system overview, shared navigation and real-data fixture; business explanations remain distinct.",
      });
      await Promise.all(pages.map((page) => page.close()));
    }
  }
  for (const role of [1, 5, 10, 100]) {
    const page = await openBuild(browser, current, "zh", role);
    await expect(page.locator("[data-system-navigation]")).toHaveCount(
      role >= 10 ? 1 : 0,
    );
    await expect(
      page.locator(
        '[data-management-extras] a[href="/console/system/gateway"]',
      ),
    ).toHaveCount(role === 100 ? 1 : 0);
    if (role === 5)
      await expect(page.locator('aside a[href="/finance"]')).toBeVisible();
    await page.goto("https://alignment.test/console/system/requests");
    if (role < 10)
      await expect(
        page.locator('[data-console-section="requests"]'),
      ).toHaveCount(0);
    else
      await expect(
        page.locator('[data-console-section="requests"]'),
      ).toBeVisible();
    await page.close();
  }
  await writeFile(`${output}/admin.json`, JSON.stringify(report, null, 2));
  console.log(
    "PASS root navigation, throughput, menus, narrow layouts and four-role access; eleven paired system-overview screenshots recorded",
  );
} finally {
  await browser.close();
}

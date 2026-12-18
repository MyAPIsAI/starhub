// Run from web after building both apps. The reference build is read-only.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium, expect } from "playwright/test";

const origin = "https://alignment.test";
const output = "test-results/alignment-round2";
const pageErrors = [];
// First-run percentage of changed viewport pixels for the fixed billing fixture.
const previousDifference = {
  320: 24.57,
  390: 24.88,
  640: 18.86,
  768: 25.88,
  1024: 16.44,
  1279: 16.84,
  1280: 32.72,
  1440: 33.42,
  1920: 37.86,
};
const reference = resolve(
  process.env.MYAPIS_DIST ?? "../tmp/myapis-alignment-preview/apps/web/dist",
);
const current = resolve("dist");
const now = new Date("2026-12-17T07:00:00Z");
const dates = Array.from({ length: 30 }, (_, index) =>
  new Date(now.getTime() - (29 - index) * 86400000).toISOString().slice(0, 10),
);
const balance = "170000000000";
const zero = { count: 0, amount_nano_usd: "0" };
const region = {
  region: "test",
  timezone: "UTC",
  currency: "USD",
  languages: { default: "zh", supported: ["zh", "en", "ar", "ko"] },
  cookie_consent: { show: false },
};
const refData = {
  "/public/region": region,
  "/public/incidents": { items: [] },
  "/me": {
    id: "7",
    username: "fixture",
    status: "active",
    role: "user",
    locale: "zh",
  },
  "/billing/summary": {
    balance_nano_usd: balance,
    balance_status: "normal",
    available_days: 238,
    daily_average_cost_nano_usd: "714285714",
    month_cost_nano_usd: "5000000000",
    month_topup_nano_usd: "25000000000",
    last_topup: { amount_nano_usd: "25000000000", time: now.toISOString() },
    daily_balances: dates.map((date) => ({ date, balance_nano_usd: balance })),
    topups: { count: 1, amount_nano_usd: "25000000000" },
    charges: { count: 1, amount_nano_usd: "-5000000000" },
    adjustments: zero,
  },
  "/billing/ledger": { items: [], total: 0, page: 1, page_size: 10 },
  "/billing/orders": { items: [], total: 0, page: 1, page_size: 10 },
};
const wallet = { user_id: 7, amount_unit: "usd_nano", revision: 5 };
const data = {
  "/api/public/region": {
    profile_id: "fixture",
    revision: 1,
    timezone: "UTC",
    default_language: "zh",
    supported_languages: ["zh", "en", "ar", "ko"],
    feature_flags: {},
    brand_name: "MyAPIs",
    brand_byline: "by Shine AI",
    canonical_origin: "",
    session_ttl_seconds: 3600,
    cookie_same_site: "lax",
    cookie_secure_only: true,
    browser_content_allowed: false,
    browser_retention_seconds: 3600,
    responses_storage_allowed: false,
    async_content_allowed: false,
  },
  "/api/ledger": [],
  "/api/wallet": { user_id: 7, balance: 0, balance_nano: "0" },
  "/api/log": {
    items: [],
    total: 0,
    filtering_supported: true,
    page_size: 20,
    page: 1,
  },
  "/api/user/self": {
    id: 7,
    username: "fixture",
    role: 1,
    status: 1,
    group: "default",
    language: "zh",
  },
  "/api/wallet/v2": {
    ...wallet,
    schema: "wallet_v2",
    balance_nano: balance,
    reserved_nano: "0",
    total_nano: balance,
    spent_nano: "5000000000",
    api_quota_linked: true,
    simulation_conversion_available: false,
  },
  "/api/wallet/v2/overview": {
    ...wallet,
    schema: "billing_overview_v1",
    as_of: now.getTime() / 1000,
    month: "2026-12-01",
    series: dates.map((date) => ({ date, exact: balance })),
    credits: "25000000000",
    creditCount: 1,
    debits: "0",
    spent: "5000000000",
    latest: { amount: "25000000000", date: dates.at(-1) },
    days: "238",
  },
  "/api/ledger/v2": {
    ...wallet,
    schema: "money_ledger_v2",
    page: 1,
    page_size: 10,
    total: 0,
    items: [],
  },
  "/api/recharge": [],
  "/api/export": [],
  "/api/token/owned": [],
};
const mime = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".html": "text/html",
};

export async function openBuild(
  browser,
  root,
  language = "zh",
  role = 1,
  theme = "light",
) {
  const page = await browser.newPage({
    locale: language === "zh" ? "zh-CN" : language,
    timezoneId: "UTC",
    reducedMotion: "reduce",
    colorScheme: theme,
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(now);
  await page.addInitScript(
    ({ language, theme }) => {
      localStorage.setItem("xy-language", language);
      localStorage.setItem("xy-theme", theme);
    },
    { language, theme },
  );
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== "GET")
      return route.abort();
    const path = url.pathname;
    if (path.startsWith("/api/")) {
      if (path === "/api/admin/v1/auth/me" && role === 100)
        return route.fulfill({
          json: { login: "fixture", role: "super_admin" },
        });
      if (path === "/api/admin/v1/dashboard")
        return route.fulfill({
          json: {
            metrics: {
              recharge_nano_usd: "0",
              spend_nano_usd: "0",
              calls: 0,
              final_success_rate: 0,
              active_accounts: 0,
              new_accounts: 0,
              paid_accounts: 0,
            },
            throughput: {
              realtime_rpm: 12,
              realtime_tpm: 1200,
              peak_rpm: 30,
              peak_tpm: 3000,
              peak_rpm_at: now.toISOString(),
              peak_tpm_at: now.toISOString(),
              window_seconds: 60,
            },
            daily_group_spend: [],
            by_group: [],
            by_vendor: [],
            by_type: [],
            top_accounts: [],
            top_models: [],
          },
        });
      if (path === "/api/business-throughput")
        return route.fulfill({
          json: {
            success: true,
            data: {
              realtime_rpm: 12,
              realtime_tpm: 1200,
              peak_rpm: 30,
              peak_tpm: 3000,
              peak_rpm_at: now.getTime() / 1000,
              peak_tpm_at: now.getTime() / 1000,
              window_seconds: 60,
            },
          },
        });
      if (path === "/api/business-report")
        return route.fulfill({
          json: {
            success: true,
            data: {
              from: Number(url.searchParams.get("from")),
              until: Number(url.searchParams.get("until")),
              active_accounts: 0,
              new_accounts: 0,
              consuming_accounts: 0,
              verified_paying_accounts: null,
              verified_payments_available: false,
              collected_nano: "0",
              recharge_nano: "0",
              recharging_accounts: 0,
              rankings: [],
              usage: {
                requests: 0,
                success: 0,
                failed: 0,
                cancelled: 0,
                trend: [],
                groups: [],
                vendors: [],
                call_types: [],
                models: [],
              },
            },
          },
        });
      if (path === "/api/user/usage-report")
        return route.fulfill({
          json: {
            success: true,
            data: {
              from: Number(url.searchParams.get("from")),
              until: Number(url.searchParams.get("until")),
              dimension: url.searchParams.get("dimension"),
              timezone: "UTC",
              time_basis: "created_at",
              rows: [],
            },
          },
        });
      if (path === "/api/user/quality-report")
        return route.fulfill({
          json: {
            success: true,
            data: {
              from: Number(url.searchParams.get("from")),
              until: Number(url.searchParams.get("until")),
              rows: [],
            },
          },
        });
      const json =
        root === reference
          ? (path === "/api/console/v1/me" ? { ...refData["/me"], locale: language } : refData[path.replace(/^\/api\/console\/v1/, "")])
          : path in data
            ? {
                success: true,
                data:
                  path === "/api/user/self"
                    ? { ...data[path], language, role }
                    : data[path],
              }
            : null;
      return json
        ? route.fulfill({ json })
        : route.fulfill(
            path === "/api/admin/v1/auth/me"
              ? { status: 401, json: { error: { code: "login_required" } } }
              : {
                  status: 503,
                  json: { success: false, message: "Fixture unavailable" },
                },
          );
    }
    const file = resolve(
      root,
      path.startsWith("/assets/") ? path.slice(1) : "index.html",
    );
    assert.ok(file.startsWith(root + sep));
    return route.fulfill({
      body: await readFile(file),
      contentType: mime[extname(file)],
    });
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(origin + "/console/billing");
  return page;
}

const parts = {
  topbar: [".glass-header", ".xy-topbar"],
  title: [".bil-heading h1", ".bc-heading h1"],
  wallet: [".bil-wallet", ".bc-wallet-card"],
  topup: [".bil-topup", ".bc-topup-card"],
  amount: [".bil-major", ".bc-balance"],
  stats: [".bil-stats", ".bc-wallet-statistics"],
  ...Object.fromEntries(
    [1, 2, 3, 4].map((n) => [
      "preset" + n,
      [
        ".bil-presets button:nth-child(" + n + ")",
        ".bc-topup-presets button:nth-child(" + n + ")",
      ],
    ]),
  ),
  fields: [".bil-fields", ".bc-topup-inputs"],
  trend: [".bil-middle .bil-analysis:first-child", ".bc-trend-card"],
  funds: [".bil-middle .bil-analysis:last-child", ".bc-month-funds"],
  records: [".bil-records", ".bc-history-card"],
};
async function capture(page, width, height, index) {
  await page.setViewportSize({ width, height });
  await page.locator(parts.records[index]).waitFor();
  if (index) {
    await expect(page.locator(".bc-demo-note")).toBeVisible();
    await expect(page.locator(".money-ledger-table")).toBeVisible();
    await expect(page.locator(".money-ledger-pagination")).toBeVisible();
  }
  await page
    .locator(index ? ".bc-balance-chart .recharts-area" : ".bil-plot svg")
    .waitFor();
  await expect(
    page.locator(index ? ".bc-topup-presets button" : ".bil-presets button"),
  ).toHaveCount(4);
  const geometry = await page.evaluate(
    async ({ parts, index }) => {
      await document.fonts.ready;
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return Object.fromEntries(
        Object.entries(parts).map(([name, pair]) => {
          const node = document.querySelector(pair[index]);
          const { x, y, width, height } = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return [
            name,
            {
              x,
              y,
              width,
              height,
              radius: style.borderRadius,
              padding: style.padding,
            },
          ];
        }),
      );
    },
    { parts, index },
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  const png = await page.screenshot({
    path: output + "/" + width + (index ? "-starhub.png" : "-reference.png"),
    animations: "disabled",
  });
  await page.screenshot({
    path:
      output +
      "/" +
      width +
      (index ? "-starhub-full.png" : "-reference-full.png"),
    animations: "disabled",
    fullPage: true,
  });
  const axis = await page
    .locator(
      index
        ? ".bc-balance-chart .recharts-cartesian-axis-tick-value"
        : ".bil-plot text",
    )
    .allTextContents();
  return { geometry, axis: axis.sort(), image: png.toString("base64") };
}

export async function compare(page, images) {
  return page.evaluate(async (images) => {
    const [a, b] = await Promise.all(
      images.map(async (data) => {
        const img = new Image();
        img.src = "data:image/png;base64," + data;
        await img.decode();
        return img;
      }),
    );
    if (a.width !== b.width || a.height !== b.height)
      throw new Error("Viewport mismatch");
    const canvas = document.createElement("canvas");
    canvas.width = a.width;
    canvas.height = a.height;
    const ctx = canvas.getContext("2d");
    const read = (image) => {
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, a.width, a.height);
    };
    const first = read(a),
      second = read(b);
    const pixels = new Uint32Array(first.data.buffer);
    const other = new Uint32Array(second.data.buffer);
    let different = 0;
    for (let i = 0; i < pixels.length; i++) {
      const same = pixels[i] === other[i];
      if (!same) different++;
      pixels[i] = same ? 0xffffffff : 0xff5944d3;
    }
    ctx.putImageData(first, 0, 0);
    return {
      different,
      total: pixels.length,
      diff: canvas.toDataURL().split(",")[1],
    };
  }, images);
}

async function checkRestore(page, content) {
  const url = "**/api/user/self";
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const delay = async (route) => {
    await gate;
    await route.fallback();
  };
  await page.route(url, delay);
  try {
    await Promise.all([
      page.waitForRequest(url),
      page.reload({ waitUntil: "domcontentloaded" }),
    ]);
    await expect(page.locator(".route-loading")).toBeVisible();
    await expect(
      page.locator(".veyra-public-header, .myapis-footer"),
    ).toHaveCount(0);
  } finally {
    release();
  }
  await page.locator(".workspace-resource " + content).waitFor();
  await page.unroute(url, delay);
}

async function checkTopup(page, language) {
  await expect(page.locator("html")).toHaveAttribute("lang", language);
  const input = page.locator("#billing-topup-amount");
  const pay = page.locator(".bc-topup-footer button");
  const options = page.locator(".bc-topup-presets button");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    for (const [index, amount] of ["50", "100", "500", "1000"].entries()) {
      await options.nth(index).click();
      await expect(options.nth(index)).toHaveAttribute("aria-pressed", "true");
      await expect(input).toHaveValue(amount);
    }
    for (const amount of ["100", "10000"]) {
      await input.fill(amount);
      await expect(pay).toBeEnabled();
      assert.ok(
        await pay.evaluate((el) => {
          const bounds = el.getBoundingClientRect();
          const content = document.createRange();
          content.selectNodeContents(el);
          return Array.from(content.getClientRects()).every(
            (r) =>
              r.left >= bounds.left - 1 &&
              r.right <= bounds.right + 1 &&
              r.top >= bounds.top - 1 &&
              r.bottom <= bounds.bottom + 1,
          );
        }),
        [language, width, amount, "payment button overflow"].join(" "),
      );
    }
    await pay.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await page.screenshot({
      path: output + "/maximum-" + width + "-" + language + ".png",
      animations: "disabled",
    });
    await input.fill("0");
    await expect(pay).toBeDisabled();
    await expect(page.locator("#billing-topup-error")).toBeVisible();
    const toggle = page.locator(".bc-redemption summary");
    await toggle.click();
    await expect(page.locator("#redeem-code-input")).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: output + "/payment-" + width + "-" + language + ".png",
      animations: "disabled",
      fullPage: true,
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await toggle.click();
    await input.fill("100");
    const daily = page.locator(".bc-trend-heading button");
    await daily.click();
    await expect(page.locator(".bc-chart-data p")).toHaveCount(30);
    await expect(page.locator(".bc-chart-data")).toBeVisible();
    await daily.click();
    await expect(page.locator(".bc-chart-data")).toBeHidden();
  }
  console.log("PASS mobile top-up and daily balances", language);
}

if (process.env.ALIGNMENT_HELPER_ONLY !== "1") {
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const pages = await Promise.all(
      [reference, current].map((root) => openBuild(browser, root)),
    );
    const report = {};
    for (const [width, height] of [
      [1920, 1080],
      [1440, 900],
      [1024, 768],
      [768, 1024],
      [320, 568],
      [390, 844],
      [640, 900],
      [1279, 900],
      [1280, 900],
    ]) {
      const results = await Promise.all(
        pages.map((page, i) => capture(page, width, height, i)),
      );
      const { different, total, diff } = await compare(
        pages[0],
        results.map((item) => item.image),
      );
      await writeFile(
        output + "/" + width + "-diff.png",
        Buffer.from(diff, "base64"),
      );
      const [target, actual] = results.map((item) => item.geometry);
      report[width] = {
        height,
        target,
        actual,
        different,
        total,
        targetTicks: results[0].axis,
        actualTicks: results[1].axis,
      };
      console.log(
        width,
        different,
        total,
        "wallet height delta",
        actual.wallet.height - target.wallet.height,
      );
      await writeFile(
        output + "/billing.json",
        JSON.stringify(report, null, 2),
      );
    }
    for (const [
      width,
      { target, actual, targetTicks, actualTicks, different, total },
    ] of Object.entries(report)) {
      // A one percentage point increase requires visual review, even if geometry passes.
      assert.ok(
        (different / total) * 100 <= previousDifference[width] + 1,
        "Viewport pixel regression at " + width,
      );
      assert.deepEqual(
        actualTicks,
        targetTicks,
        "Balance chart ticks at " + width,
      );
      for (const name of Object.keys(parts)) {
        for (const key of ["x", "y", "width", "height"]) {
          // StarHub retains a simulation warning and a separate API ledger.
          // Compare the entire record container except its content-driven height.
          if (name === "records" && key === "height") continue;
          assert.ok(
            Math.abs(target[name][key] - actual[name][key]) <= 1,
            [width, name, key, target[name][key], actual[name][key]].join(" "),
          );
        }
      }
    }
    console.log("PASS billing geometry and chart labels at nine viewports");
    const page = pages[1];
    await page.locator(".xy-topbar .workspace-account-menu summary").click();
    await expect(
      page.locator(".xy-topbar .workspace-account-time"),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.locator(".xy-topbar .workspace-account-time"),
    ).toBeHidden();
    await page.setViewportSize({ width: 320, height: 568 });
    const summary = page.locator(".workspace-wallet span");
    await expect(summary).toHaveText("$170.00");
    assert.ok(
      await summary.evaluate((node) => node.scrollWidth <= node.clientWidth),
    );
    await page.locator(".xy-topbar [role=combobox]").click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".xy-menu-toggle").click();
    const drawer = page.locator(".xy-sidebar[role=dialog]");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".xy-mobile-close")).toBeFocused();
    for (const shortcut of ["Control+k", "Meta+k"]) {
      await page.keyboard.press(shortcut);
      await expect(page.locator(".command-modal")).toHaveCount(0);
      assert.ok(
        await drawer.evaluate((el) => el.contains(document.activeElement)),
      );
    }
    await page.keyboard.press("Escape");
    await expect(page.locator(".xy-menu-toggle")).toBeFocused();
    await page.keyboard.press("Control+k");
    await expect(page.locator(".command-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".command-modal")).toHaveCount(0);
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect(page.locator(".xy-sidebar")).toHaveCSS("width", "60px");
    await page.locator(".xy-sidebar-expand").click();
    await expect(page.locator(".xy-sidebar")).toHaveCSS("width", "224px");
    await page.reload();
    await expect(page.locator(".xy-sidebar")).toHaveCSS("width", "224px");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('[data-nav-item="docs"]').click();
    await page.locator(".workspace-resource .docs-article").waitFor();
    await page.locator(".docs-outline a").nth(1).click();
    await expect(page).toHaveURL(/#section-2$/);
    await expect(page.locator(".docs-outline a").nth(1)).toHaveAttribute(
      "aria-current",
      "location",
    );
    await page.screenshot({ path: output + "/docs-console.png" });
    await page.locator(".docs-sidebar nav button").nth(1).click();
    await expect(page).toHaveURL(/docs\/auth$/);
    const outline = page.locator(".docs-outline a");
    for (const index of [0, 1, 2]) {
      await outline.nth(index).click();
      await expect(outline.nth(index)).toHaveAttribute(
        "aria-current",
        "location",
      );
    }
    await page.goBack();
    await expect(outline.nth(1)).toHaveAttribute("aria-current", "location");
    await checkRestore(page, ".docs-article");
    await expect(outline.nth(1)).toHaveAttribute("aria-current", "location");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(outline.first()).toHaveAttribute("aria-current", "location");
    await page.locator('[data-nav-item="catalog"]').click();
    await page.locator(".workspace-resource .models-page").waitFor();
    await checkRestore(page, ".models-page");
    await page.locator('[data-nav-item="status"]').click();
    await page.locator(".workspace-resource .status-content").waitFor();
    await checkRestore(page, ".status-content");
    await page.goBack();
    await page.locator(".workspace-resource .models-page").waitFor();
    await expect(
      page.locator(".veyra-public-header, .myapis-footer"),
    ).toHaveCount(0);
    // A failed restore is indeterminate. Retry must recover the same workspace.
    await page.route(
      "**/api/user/self",
      (route) =>
        route.fulfill({
          status: 503,
          json: { success: false },
        }),
      { times: 1 },
    );
    await page.reload();
    await expect(page.locator(".route-loading[role=alert]")).toBeVisible();
    await expect(
      page.locator(".veyra-public-header, .myapis-footer"),
    ).toHaveCount(0);
    await page.locator(".route-loading button").click();
    await page.locator(".workspace-resource .models-page").waitFor();
    await page.route(
      "**/api/user/self",
      (route) =>
        route.fulfill({
          status: 401,
          json: { success: false },
        }),
      { times: 1 },
    );
    await page.reload();
    await expect(page.locator(".veyra-public-header")).toBeVisible();
    await expect(page.locator(".xy-sidebar")).toHaveCount(0);
    await page.goto(origin + "/console/account");
    const grid = page.locator(".ac-workspace-grid");
    await grid.waitFor();
    for (const width of [1100, 1101, 1280, 1440, 1535, 1536, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const columns = await grid.evaluate((el) =>
        getComputedStyle(el).gridTemplateColumns.split(" "),
      );
      assert.equal(
        columns.length,
        width < 1536 ? 1 : 2,
        "Account columns at " + width,
      );
      if (width >= 1536) assert.equal(columns[1], "360px");
    }
    await page.goto(origin + "/docs/auth#section-2");
    await expect(outline.nth(1)).toHaveAttribute("aria-current", "location");
    await page.goto(origin + "/docs");
    await page.locator(".veyra-public-header").waitFor();
    await expect(page.locator(".xy-sidebar")).toHaveCount(0);
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      await expect(page.locator(".docs-article")).toBeVisible();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({ path: output + "/docs-" + width + ".png" });
    }
    await page.route("**/api/user/self", (route) =>
      route.fulfill({ status: 401, json: { success: false } }),
    );
    await page.goto(origin + "/login");
    const dialog = page.locator(".auth-dialog");
    await expect(dialog).toBeVisible();
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(dialog).toHaveCSS("width", Math.min(416, width - 24) + "px");
      await expect(dialog).toHaveCSS(
        "border-radius",
        width > 540 ? "20px" : "18px",
      );
      await page.screenshot({ path: output + "/login-" + width + ".png" });
    }
    console.log(
      "PASS drawer, shortcuts, account, resource restore, docs and auth",
    );
    for (const language of ["zh", "en", "ar", "ko"]) {
      const mobile = await openBuild(browser, current, language);
      await checkTopup(mobile, language);
      await mobile.close();
    }
    assert.deepEqual(pageErrors, []);
  } finally {
    await browser.close();
  }
}
export { reference, current };

import assert from "node:assert/strict";

export async function assertSingleSelectIndicator(page) {
  const controls = await page.locator('select:not([multiple]):is(:not([size]), [size="1"]):not([aria-hidden="true"])').evaluateAll((elements) =>
    elements.filter((element) => element.getClientRects().length).map((element) => ({
      label: element.getAttribute("aria-label") || element.id,
      appearance: getComputedStyle(element).appearance,
      image: getComputedStyle(element).backgroundImage,
    })),
  );
  for (const control of controls) {
    assert.equal(control.appearance, "none", `${control.label}: native indicator is still enabled`);
    assert.match(control.image, /data:image\/svg\+xml/, `${control.label}: custom indicator is missing`);
  }
}

// Pricing: on a phone-sized window every card folds to one row and a tap (or click) opens it,
// in every browser and at every window height. (It once opened only on short screens, and an
// earlier version never opened at all in Safari.) On a big screen the section scales up.
const { test, expect, kind, openPhotos } = require("./helpers");

test("price cards open and close one at a time", async ({ page }, info) => {
  await openPhotos(page, "pricing");
  const cards = page.locator("#section-pricing .price-card");
  const n = await cards.count();
  expect(n).toBeGreaterThan(0);
  if (!kind(info).narrow) {
    // wide windows: nothing folds, every card shows its prices
    for (let i = 0; i < n; i++) await expect(cards.nth(i).locator(".price-body")).toBeVisible();
    return;
  }
  for (let i = 0; i < n; i++) await expect(cards.nth(i).locator(".price-body")).toBeHidden();
  for (let i = 0; i < n; i++) {
    const card = cards.nth(i), toggle = card.locator(".price-toggle");
    if (kind(info).touch) await toggle.tap(); else await toggle.click();
    await expect(card).toHaveClass(/is-open/);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const body = card.locator(".price-body");
    await expect(body).toBeVisible();
    await page.waitForTimeout(700);           // (its opening animation)
    const box = await body.boundingBox();
    expect(box && box.height, `card ${i + 1}'s prices show`).toBeGreaterThan(20);
    await expect(page.locator("#section-pricing .price-card.is-open")).toHaveCount(1);
  }
  // the open one closes again
  const last = cards.nth(n - 1).locator(".price-toggle");
  if (kind(info).touch) await last.tap(); else await last.click();
  await expect(page.locator("#section-pricing .price-card.is-open")).toHaveCount(0);
});

test("pricing and the form scale up to fill a big screen", async ({ page }, info) => {
  test.skip(!kind(info).big, "big screens only");
  await openPhotos(page, "pricing");
  const fit = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".pricing-inner")).getPropertyValue("--fit")) || 1);
  expect(fit).toBeGreaterThan(1.1);
});

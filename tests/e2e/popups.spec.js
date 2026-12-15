// The photos page's pop-ups: the prices close with a tap anywhere, a long review opens whole in its
// own window, and the bookings ticker opens the inquiry form.
const { test, expect, kind, openPhotos } = require("./helpers");

const press = async (loc, info) => { if (kind(info).touch) await loc.tap(); else await loc.click(); };
const tapAt = async (page, info, x, y) => { if (kind(info).touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); };

test("a tap anywhere but the dial closes the prices; turning the dial doesn't", async ({ page }, info) => {
  await openPhotos(page, "shoot");
  const drawer = page.locator(".price-drawer");
  await press(page.locator(".price-badge"), info);
  await expect(drawer).toHaveClass(/is-open/);
  await page.waitForTimeout(700);
  await press(page.locator(".dial-turn.is-next"), info);       // turning the dial
  await page.waitForTimeout(700);
  await expect(drawer).toHaveClass(/is-open/);
  const photo = await page.locator(".shoot-photos").boundingBox();
  await tapAt(page, info, photo.x + photo.width * 0.9, photo.y + photo.height * 0.12);   // the photo, away from the card
  await expect(drawer).not.toHaveClass(/is-open/);
});

test("a long review is cut short, and read more opens it whole in its own window", async ({ page }, info) => {
  await openPhotos(page, "reviews");
  const card = page.locator(".review-card").first();
  // (a review sure to be long, whatever site.toml holds)
  await card.locator(".review-text").evaluate(el => {
    const p = document.createElement("p");
    p.textContent = "A very long review. ".repeat(60) + "THE END";
    el.append(p);
  });
  const more = card.locator(".review-more");
  await expect(more).toBeVisible();
  await expect(card).toHaveClass(/is-cut/);
  await press(more, info);
  const dlg = page.locator("dialog.review-dialog");
  await expect(dlg).toHaveJSProperty("open", true);
  await expect(dlg.locator(".title")).toHaveText(/^review from /);
  await expect(dlg.locator(".review-text")).toContainText("THE END");
  const text = dlg.locator(".review-text");
  expect(await text.evaluate(el => el.scrollHeight - el.clientHeight), "not cut short in the window").toBeLessThan(3);
  await expect(dlg.locator(".review-more")).toHaveCount(0);
  await press(dlg.getByRole("button", { name: "OK" }), info);
  await expect(dlg).toHaveJSProperty("open", false);
  await press(more, info);
  await expect(dlg).toHaveJSProperty("open", true);
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveJSProperty("open", false);
  await expect(page.locator("#section-reviews")).toBeVisible();   // (the page behind stays put)
});

test("a short review has no read more", async ({ page }) => {
  await openPhotos(page, "reviews");
  const card = page.locator(".review-card").first();
  await card.locator(".review-text").evaluate(el => { el.innerHTML = "<p>Lovely.</p>"; });
  const size = page.viewportSize();                             // (a resize, so the reviews are measured again)
  await page.setViewportSize({ width: Math.min(700, size.width - 40), height: size.height });
  await expect(card.locator(".review-more")).toBeHidden();
  await expect(card).not.toHaveClass(/is-cut/);
});

test("the bookings ticker opens the inquiry form", async ({ page }, info) => {
  await openPhotos(page);
  const ticker = page.locator(".hero-ticker a.ticker-track");
  await expect(ticker).toHaveAttribute("href", "#inquiry");
  // (it glides: held still, then pressed on the part of it that shows in the strip)
  await ticker.evaluate(a => { a.style.animation = "none"; });
  const box = await ticker.boundingBox(), strip = await page.locator(".hero-ticker").boundingBox();
  const left = Math.max(box.x, strip.x + 30), right = Math.min(box.x + box.width, strip.x + strip.width - 30);
  expect(right, "some of it shows").toBeGreaterThan(left);
  await tapAt(page, info, (left + right) / 2, box.y + box.height / 2);
  await expect(page.locator("dialog.inquiry-dialog")).toHaveJSProperty("open", true);
});

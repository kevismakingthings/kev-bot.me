// Prices: a badge under the what-I-shoot dial, the lowest price of the kind of shoot on it. Pressing it
// slides up a card with the details for the kind of shoot on the dial; turning the dial while it's open
// keeps it open and decodes in the new price and details.
const { test, expect, kind, openPhotos, current, settle } = require("./helpers");

const press = async (loc, info) => { if (kind(info).touch) await loc.tap(); else await loc.click(); };
const badge = page => page.locator(".price-badge");
const label = page => page.locator(".price-label.is-shown");
const panel = page => page.locator(".price-panel");
const shownKind = page => page.locator(".price-kind.is-shown h3");
const onDial = page => page.locator(".dial-list li.is-current").first();

test("there is no pricing section any more", async ({ page }) => {
  await openPhotos(page);
  await expect(page.locator("#section-pricing")).toHaveCount(0);
  await expect(page.locator(".pager-dot")).toHaveCount(4);
});

// the lowest price listed for the kind of shoot in the middle of the dial
const lowestOnDial = async page => {
  const name = (await onDial(page).textContent()).trim();
  const kind = page.locator(".price-kind").filter({ has: page.locator("h3", { hasText: new RegExp(`^${name.replace(/[/]/g, "\\/")}$`) }) });
  const dds = await kind.locator("dd").allTextContents();
  const amount = t => { const m = t.match(/\$([\d,]+)/); return m ? Number(m[1].replace(/,/g, "")) : Infinity; };
  return dds.length ? dds.reduce((a, b) => (amount(b) < amount(a) ? b : a)) : "ask me";
};

test("the badge shows the price of the kind of shoot on the dial, and opens and closes the details", async ({ page }, info) => {
  await openPhotos(page, "shoot");
  if (!kind(info).touch) await page.mouse.move(2, 2);
  await expect(label(page)).toHaveText(await lowestOnDial(page));
  await expect(badge(page).locator(".px-caret")).toBeVisible();
  await expect(panel(page)).toBeHidden();
  // under the middle of the dial
  const win = await page.locator("#section-shoot").boundingBox();
  const b = await badge(page).boundingBox(), name = await onDial(page).boundingBox();
  expect(Math.abs(b.x + b.width / 2 - (win.x + win.width / 2)), "centered").toBeLessThan(4);
  expect(b.y, "under the dial's names").toBeGreaterThan(name.y + name.height - 2);
  expect(b.y + b.height, "inside the window").toBeLessThanOrEqual(win.y + win.height + 1);
  const dim = () => page.locator(".shoot-photos").evaluate(e => getComputedStyle(e).filter);
  expect(await dim()).toBe("none");

  await press(badge(page), info);
  await expect(badge(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel(page)).toBeVisible();
  await expect(shownKind(page)).toHaveText(await onDial(page).textContent());
  await page.waitForTimeout(800);              // (sliding up)
  const box = await panel(page).boundingBox(), head = await page.locator(".dial-heading").boundingBox();
  expect(box.y, "inside the window").toBeGreaterThanOrEqual(win.y);
  expect(box.y + box.height, "above the dial's heading").toBeLessThanOrEqual(head.y + 1);
  expect(Math.abs(box.x + box.width / 2 - (win.x + win.width / 2)), "centered").toBeLessThan(4);
  expect(await dim(), "the photo dims").toContain("brightness");

  await press(badge(page), info);
  await expect(badge(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panel(page)).toBeHidden();
  await expect(label(page)).toHaveText(await lowestOnDial(page));
  await expect.poll(dim).toBe("none");
});

test("turning the dial keeps the prices open and decodes in the new ones", async ({ page }, info) => {
  await openPhotos(page, "shoot");
  await press(badge(page), info);
  await page.waitForTimeout(900);
  const names = await page.locator(".dial-list li:not([aria-hidden])").allTextContents();
  let at = names.indexOf(await shownKind(page).textContent());
  expect(at).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < names.length; i++) {
    at = (at + 1) % names.length;
    // (count the scrambling letters from inside the page: it's over in well under a second)
    const scrambled = await page.evaluate(() => new Promise(res => {
      document.querySelector(".dial-turn.is-next").click();
      let most = 0;
      const t0 = performance.now();
      const step = () => {
        most = Math.max(most, document.querySelectorAll(".price-kind.is-shown .dc.is-scr").length);
        if (performance.now() - t0 < 600) requestAnimationFrame(step); else res(most);
      };
      requestAnimationFrame(step);
    }));
    expect(scrambled, "the details decode").toBeGreaterThan(0);
    await expect(badge(page)).toHaveAttribute("aria-expanded", "true");
    await expect(shownKind(page)).toHaveText(names[at]);
    await expect(page.locator(".price-kind.is-shown")).toHaveCount(1);
    await expect(page.locator(".price-kind.is-shown .dc.is-scr, .price-kind.is-shown .dc.is-off")).toHaveCount(0);
    // the badge says one of the prices listed under it
    expect(await page.locator(".price-kind.is-shown dd").allTextContents()).toContain(await label(page).textContent());
  }
});

test("with the prices closed, the badge follows the dial as it ticks on", async ({ page }, info) => {
  await openPhotos(page, "shoot");
  if (!kind(info).touch) await page.mouse.move(2, 2);   // (off the dial: hovering holds it)
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    const name = await onDial(page).textContent();
    await expect(label(page)).toHaveText(await lowestOnDial(page));
    seen.add(await label(page).textContent());
    await expect(onDial(page)).not.toHaveText(name, { timeout: 8000 });   // it ticks on by itself
    await page.waitForTimeout(800);            // (the new price decoding in)
  }
  expect(seen.size, "the badge changed with the dial").toBeGreaterThan(1);
  await expect(panel(page)).toBeHidden();
});

test("the dial rests while the prices are open, and goes on once they close", async ({ page }, info) => {
  await openPhotos(page, "shoot");
  await press(badge(page), info);
  await page.waitForTimeout(900);
  const name = await shownKind(page).textContent();
  if (!kind(info).touch) await page.mouse.move(2, 2);   // (off the dial: hovering holds it too)
  await page.waitForTimeout(4500);
  await expect(onDial(page)).toHaveText(name);
  await press(badge(page), info);
  if (!kind(info).touch) await page.mouse.move(2, 2);
  await expect(onDial(page)).not.toHaveText(name);
});

test("Esc closes the prices, not the window", async ({ page }, info) => {
  test.skip(kind(info).touch, "keyboards: desktop only");
  await openPhotos(page, "shoot");
  await badge(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(page.locator(".sub-window.is-open")).toBeVisible();
});

test("book a shoot, in the prices, opens the form with the kind of shoot on the dial picked", async ({ page }, info) => {
  await openPhotos(page, "shoot");
  await press(badge(page), info);
  await page.waitForTimeout(800);
  for (let i = 0; i < 2; i++) {               // (the first kind, then the next one)
    if (i) {
      await page.locator(".dial-turn.is-next").click();
      await page.waitForTimeout(900);
    }
    const name = (await onDial(page).textContent()).trim();
    await press(page.locator(".price-book a"), info);
    const dlg = page.locator("dialog.inquiry-dialog");
    await expect(dlg).toHaveJSProperty("open", true);
    await expect(page.locator("#inq-shoot")).toHaveValue(name);
    await expect(page.locator("#inquiry .inq-notes li").first()).toBeAttached();
    await page.locator("#inquiry [data-close-inquiry]").first().click();
    await expect(dlg).toHaveJSProperty("open", false);
  }
});

test("the ? icon opens the form without changing the kind of shoot", async ({ page }) => {
  await openPhotos(page);
  await page.locator(".sub-window .icon-book").click();
  await expect(page.locator("dialog.inquiry-dialog")).toHaveJSProperty("open", true);
  await expect(page.locator("#inq-shoot")).toHaveValue(await page.locator("#inq-shoot option").first().textContent());
});

test("an old link to pricing opens the prices on what I shoot", async ({ page }) => {
  await page.goto("/#kbsp/pricing");
  await expect(panel(page)).toBeVisible({ timeout: 20_000 });
  await settle(page);
  expect(await current(page)).toBe("section-shoot");
});

test("a small badge at the top left links to the portfolio, its text sliding out on hover", async ({ page }, info) => {
  await openPhotos(page, "shoot");
  const more = page.locator("#section-shoot a.more-photos");
  await expect(more).toHaveAttribute("href", /pic-time\.com/);
  await expect(more).toHaveAttribute("target", "_blank");
  await expect(more).toHaveAccessibleName("More photos here!");
  const win = await page.locator("#section-shoot").boundingBox();
  await page.waitForTimeout(900);              // (it slides in with the section)
  const icon = await more.boundingBox();
  expect(icon.x - win.x, "at the left").toBeLessThan(40);
  expect(icon.y - win.y, "at the top").toBeLessThan(40);
  expect(icon.width, "just the icon").toBeLessThan(icon.height * 1.4);
  test.skip(kind(info).touch, "hover: mouse only (a tap just opens the link)");
  await more.hover();
  await expect.poll(async () => (await more.boundingBox()).width, { timeout: 3000 }).toBeGreaterThan(icon.width * 3);
  await expect(more.locator(".more-text")).toHaveCSS("opacity", "1");
});

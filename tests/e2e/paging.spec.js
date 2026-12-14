// Moving between the photos page's sections: the keyboard, the dots, and no jumps. Headers
// once "teleported": their entrance animation fought the CSS that centers them, so they sat
// off to one side while sliding in and snapped back at the end.
const { test, expect, kind, openPhotos, current, settle, trace } = require("./helpers");

test("up and down keys move between sections", async ({ page }, info) => {
  test.skip(kind(info).touch, "keyboards: desktop only");
  await openPhotos(page);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  const seen = [];
  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "PageDown", "Home"]) {
    await page.keyboard.press(key);
    await settle(page);
    seen.push(await current(page));
  }
  expect(seen).toEqual(["section-shoot", "section-reviews", "section-shoot", "section-reviews", "section-shots"]);
});

test("typing in the inquiry dialog doesn't move the page behind it", async ({ page }, info) => {
  test.skip(kind(info).touch, "keyboards: desktop only");
  await openPhotos(page);
  await page.locator(".sub-window .icon-book").click();
  const dlg = page.locator("dialog.inquiry-dialog");
  await expect(dlg).toHaveJSProperty("open", true);
  await dlg.locator("textarea").click();
  await page.keyboard.type("hello");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("PageDown");
  await page.waitForTimeout(600);
  expect(await current(page)).toBe("section-shots");
  await page.keyboard.press("Escape");                  // closes the dialog, not the page
  await expect(dlg).toHaveJSProperty("open", false);
  await expect(page.locator(".sub-window.is-open")).toBeVisible();
});

test("the dots go to their sections", async ({ page }) => {
  await openPhotos(page);
  const dots = page.locator(".pager-dot");
  const ids = ["section-shots", "section-shoot", "section-reviews", "section-pricing", "section-about"];
  for (const k of [2, 4, 1, 0]) {
    await dots.nth(k).click();
    await settle(page);
    expect(await current(page)).toBe(ids[k]);
  }
});

const steady = (frames, k) => {
  // the biggest move from one frame to the next, once the slide has begun (before that the
  // section is still off screen, getting ready to come in): sideways at any time, and up/down
  // once the sections have stopped sliding
  let dx = 0, dy = 0;
  const still = frames.map((f, i) => i > 0 && f.slide === frames[i - 1].slide);
  const start = Math.max(1, still.indexOf(false, 1));
  for (let i = start + 1; i < frames.length; i++) {
    const a = frames[i - 1].boxes[k], b = frames[i].boxes[k];
    if (!a || !b || !a[2] || !b[2]) continue;
    dx = Math.max(dx, Math.abs(b[0] - a[0]));
    // up/down: once the slide is over, and not while its own rise-in is still playing (on a slow
    // machine that can be a big step between two frames); the frame it ends on counts: a snap shows there
    if (still[i] && still[i - 1] && !frames[i].anim[k]) dy = Math.max(dy, Math.abs(b[1] - a[1]));
  }
  return { dx, dy };
};

for (const [name, from, to, sel] of [
  ["the header (email, phone, icons)", "pricing", 0, "#section-shots .hero-contact"],
  ["the header icons", "shoot", 0, "#section-shots .hero-icons"],
  ['"what I shoot"', "pricing", 1, ".dial-heading"],
  ['"what I shoot" (from the top)', "shots", 1, ".dial-heading"],
]) {
  test(`${name} doesn't jump when its section arrives (dot press)`, async ({ page }) => {
    await openPhotos(page, from);
    if (!(await page.locator(sel).count())) test.skip(true, `${sel} isn't on this page`);
    const frames = await trace(page, [sel], () => page.locator(".pager-dot").nth(to).click(), 1800);
    const { dx, dy } = steady(frames, 0);
    expect(dx, "sideways jump").toBeLessThanOrEqual(3);
    expect(dy, "jump after the slide ended").toBeLessThanOrEqual(3);
  });
}

test("a short drag turns the page without jumps", async ({ page }, info) => {
  test.skip(kind(info).touch, "mouse drag (touch drags: the pager's own pointer code, same path)");
  await openPhotos(page, "shoot");
  const vp = page.viewportSize();
  const x = vp.width / 2, y = vp.height * 0.6;
  const frames = await trace(page, ["#section-shots .hero-contact"], async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) { await page.mouse.move(x, y + i * vp.height * 0.014); await page.waitForTimeout(16); }   // (a short flick: ~8% of the screen)
    await page.mouse.up();
  }, 1800);
  expect(await current(page)).toBe("section-shots");
  const { dx, dy } = steady(frames, 0);
  expect(dx).toBeLessThanOrEqual(3);
  expect(dy).toBeLessThanOrEqual(3);
});

test("the logo shows on the first section only", async ({ page }) => {
  await openPhotos(page);
  const logo = page.locator(".overlay-logo");
  if (!(await logo.count())) test.skip(true, "no logo");
  await expect(logo).toBeVisible();
  await page.locator(".pager-dot").nth(2).click();
  await settle(page);
  await expect(logo).toBeHidden();
  await page.locator(".pager-dot").nth(0).click();
  await settle(page);
  await expect(logo).toBeVisible();
});

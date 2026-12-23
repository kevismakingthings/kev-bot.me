// About kev: the blurb types itself out (and un-types when you leave), and the pop-up
// photos: hover tilt (the logo doesn't zoom), touch-drag tilt, and the phone's one big photo.
const { test, expect, kind, openPhotos, settle } = require("./helpers");

const typing = page => page.evaluate(() => {
  const d = [...document.querySelectorAll("#section-about .dc")];
  return { n: d.length, off: d.filter(x => x.classList.contains("is-off")).length };
});

test("the heading reads about kev, with no card behind the text", async ({ page }) => {
  await openPhotos(page, "about");
  await expect(page.locator("#intro-heading")).toHaveText(/about kev/i);
  await expect(page.locator("#section-about .intro-box")).toHaveCount(0);
});

test("the blurb types in on arrival and out on leaving", async ({ page }) => {
  await openPhotos(page, "reviews");
  let s = await typing(page);
  expect(s.n).toBeGreaterThan(20);
  expect(s.off, "hidden before you get there").toBe(s.n);
  await page.locator(".pager-dot").nth(3).click();
  await page.waitForTimeout(150);
  s = await typing(page);
  expect(s.off, "still typing a moment after arriving").toBeGreaterThan(0);
  // (about a second; longer while a slow machine is busy popping the photos in)
  await expect.poll(async () => (await typing(page)).off, { timeout: 10_000 }).toBe(0);
  // screen readers get the plain text
  await expect(page.locator("#section-about .intro-text + .sr-only")).toContainText(/\w{4,}/);
  await page.locator(".pager-dot").nth(2).click();
  await expect.poll(async () => (await typing(page)).off, { timeout: 10_000 }).toBe(s.n);   // (a slow machine: longer)
});

test("the pop-up photos keep clear of the text, the heading and the logo", async ({ page }, info) => {
  test.skip(kind(info).phone, "phones show one photo instead");
  for (const from of ["", "reviews"]) {                 // (straight there, and sliding in)
    if (from) { await openPhotos(page, from); await page.locator(".pager-dot").nth(3).click(); }
    else await openPhotos(page, "about");
    await page.waitForTimeout(3000);
    const clash = await page.evaluate(() => {
      const box = e => e.getBoundingClientRect();
      const keep = [...document.querySelectorAll("#section-about #intro-heading, #section-about .intro-text, #section-about .about-book, .intro-logo")].map(e => [e.className || e.id, box(e)]);
      const out = [];
      for (const p of document.querySelectorAll(".pop-layer .pop.is-in:not([hidden])")) {
        const r = box(p);
        for (const [name, k] of keep)
          if (r.left < k.right - 2 && r.right > k.left + 2 && r.top < k.bottom - 2 && r.bottom > k.top + 2) out.push(`${p.getAttribute("aria-label")} covers ${name}`);
      }
      return out;
    });
    expect(clash, from ? "after sliding in" : "opened there").toEqual([]);
  }
});

test("pointing at the logo tilts it without zooming; other photos zoom", async ({ page }, info) => {
  test.skip(kind(info).touch || kind(info).narrow, "mouse, with room for the photos around the window");
  await openPhotos(page, "about");
  await page.waitForTimeout(2500);             // (they pop up one after another)
  const read = sel => page.evaluate(s => {
    const e = document.querySelector(s);
    return { ry: e.style.getPropertyValue("--ry"), zoom: getComputedStyle(e.querySelector(".pop-zoom")).transform };
  }, sel);
  for (const [sel, zooms] of [[".intro-logo .pop", false], [".pop-layer .pop.is-in:not(.is-feature)", true]]) {
    const box = await page.locator(sel).first().boundingBox();
    if (!box) continue;
    await page.mouse.move(box.x + box.width * 0.7 - 4, box.y + box.height * 0.3);
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.3);
    await expect.poll(async () => (await read(sel)).ry, { message: `${sel} tilts`, timeout: 5000 }).not.toBe("");
    await page.waitForTimeout(800);            // (settled into its tilt and zoom)
    const r = await read(sel);
    const scaled = r.zoom !== "none" && !/^matrix\(1, 0, 0, 1,/.test(r.zoom);
    expect(scaled, `${sel} ${zooms ? "zooms" : "doesn't zoom"}`).toBe(zooms);
    await page.mouse.move(2, 2);
  }
});

test("phones: one big photo centered under the blurb, the rest small around it; a glitch swaps them", async ({ page }, info) => {
  test.skip(!kind(info).phone, "phones only");
  await openPhotos(page, "about");
  const big = page.locator(".pop-layer .pop.is-big");
  await expect(big).toHaveClass(/is-in/, { timeout: 15_000 });
  const box = await big.boundingBox(), vp = page.viewportSize();
  expect(Math.abs(box.x + box.width / 2 - vp.width / 2), "centered side to side").toBeLessThanOrEqual(2);
  expect(Math.abs(box.y + box.height - (vp.height - 12)), "at the bottom").toBeLessThanOrEqual(2);
  const win = await page.locator(".sub-window").boundingBox();
  expect(box.y + box.height, "hangs out past the window").toBeGreaterThan(win.y + win.height);
  const text = await page.locator("#section-about .intro-text").boundingBox();
  if (text.y + text.height < vp.height - 180) expect(box.y, "under the blurb").toBeGreaterThanOrEqual(text.y + text.height);
  const small = page.locator(".pop-layer .pop.is-in:not(.is-big):not(.is-feature)");
  await expect(small.first()).toBeVisible();
  for (const s of await small.all()) {
    const r = await s.boundingBox();
    expect(Math.max(r.width, r.height), "smaller than the big one").toBeLessThan(Math.max(box.width, box.height));
  }
  // a glitch every few seconds: the big one's photo trades places with a small one's
  const alt = () => big.locator("img").first().getAttribute("alt");
  const first = await alt();
  await expect.poll(alt, { timeout: 12_000 }).not.toBe(first);
});

test("touch: dragging a photo (or the logo) tilts it, and a drag doesn't open it", async ({ page }, info) => {
  test.skip(!kind(info).touch, "touch screens only");
  await openPhotos(page, "about");
  await expect(page.locator(".pop.is-in").first()).toBeAttached({ timeout: 15_000 });   // (popped in)
  for (const sel of [".pop-layer .pop.is-big", ".intro-logo .pop"]) {
    const el = page.locator(sel);
    if (!(await el.count())) continue;
    await expect(el).toHaveClass(/is-in/, { timeout: 15_000 });
    const result = await el.evaluate(async e => {
      const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const fire = (type, dx, dy) => e.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x + dx, clientY: y + dy }));
      fire("pointerdown", 0, 0);
      for (let i = 1; i <= 6; i++) { fire("pointermove", i * 8, -i * 6); await new Promise(res => requestAnimationFrame(res)); }
      const during = e.style.getPropertyValue("--ry");
      fire("pointerup", 48, -36);
      e.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x + 48, clientY: y - 36 }));
      return { during, after: e.style.getPropertyValue("--ry") };
    });
    expect(result.during, `${sel} tilts while dragged`).not.toBe("");
    expect(result.after, `${sel} settles back`).toBe("");
    await page.waitForTimeout(500);
    await expect(page.locator(".is-viewing"), "a drag doesn't open the photo").toHaveCount(0);
  }
  // a plain tap still opens the phone's photo
  const flip = page.locator(".pop-layer .pop.is-big");
  if (await flip.count() && await flip.isVisible()) {
    await flip.tap();
    await expect(page.locator(".is-viewing")).toHaveCount(1);
  }
});

test("the pop-up photos load ahead, as a smaller copy sized for them, not the full-size file", async ({ page }) => {
  await openPhotos(page);                       // (on the first section: about me not visited yet)
  const imgs = page.locator(".pop-layer img");
  test.skip((await imgs.count()) === 0, "no pop-up photos on this screen");
  await expect.poll(() => imgs.evaluateAll(els => els.filter(i => i.complete && i.naturalWidth).length), { timeout: 15_000 })
    .toBe(await imgs.count());
  const srcs = await imgs.evaluateAll(els => els.map(i => i.getAttribute("src")));
  for (const s of srcs) expect(s, "a sized copy (NAME.480w.jpg…)").toMatch(/\.\d+w\.jpg$/);
});

// Leaving about me while its pop-ups are still growing in froze them as they were then (see through
// and small, in their own style), so on the next visit each grew in and then vanished.
for (const motion of ["no-preference", "reduce"]) {
  test(`the pop-ups come back whole after leaving mid-arrival (${motion} motion)`, async ({ page }, info) => {
    test.skip(kind(info).phone, "phones: covered on a computer");
    await page.emulateMedia({ reducedMotion: motion });
    await openPhotos(page, "reviews");
    const dot = i => page.locator(".pager-dot").nth(i).click();
    for (let i = 0; i < 3; i++) {             // in, and out again before they've finished arriving
      await dot(3);
      await page.waitForTimeout(500);
      await dot(2);
      await page.waitForTimeout(400);
    }
    await dot(3);
    await page.waitForTimeout(4500);           // (all popped up and sharpened)
    const seen = await page.evaluate(() => [...document.querySelectorAll(".pop-layer .pop:not([hidden])")].map(p => {
      let o = 1;
      for (let e = p.querySelector("img") || p; e && e !== document.body; e = e.parentElement) o *= +getComputedStyle(e).opacity;
      return +o.toFixed(2);
    }));
    expect(seen.length, "some pop up").toBeGreaterThan(0);
    expect(seen.filter(o => o < 0.9), "every one that popped up shows").toEqual([]);
  });
}

test("phones: the big photo doesn't cover the Book a shoot button, even with the browser's bars showing", async ({ page }, info) => {
  test.skip(!kind(info).phone, "phones only");
  for (const size of [{ width: 390, height: 664 }, { width: 412, height: 730 }]) {
    await page.setViewportSize(size);
    await openPhotos(page, "about");
    await expect(page.locator(".pop-layer .pop.is-big")).toHaveClass(/is-in/, { timeout: 15_000 });
    await page.waitForTimeout(1500);
    const covered = await page.locator("#section-about .book-btn").evaluate(b => {
      const r = b.getBoundingClientRect();
      return [0.04, 0.5, 0.96].filter(f => document.elementFromPoint(r.left + r.width * f, r.top + r.height * 0.9) !== b);
    });
    expect(covered, `${size.width} x ${size.height}`).toEqual([]);
  }
});

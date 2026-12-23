// Shared bits for the browser tests: a `page` that fails the test on any script error, and
// helpers to open the photos page at a section and read where things are.
const base = require("@playwright/test");

// Every test fails if the page throws, or logs an error that isn't just a missing network
// resource (those depend on the network, not on the site's code).
const test = base.test.extend({
  page: async ({ page }, use, testInfo) => {
    const errors = [];
    page.on("pageerror", e => errors.push(`page error: ${e.message}`));
    page.on("console", m => {
      if (m.type() !== "error") return;
      const t = m.text();
      if (/Failed to load resource|net::ERR_|NetworkError|Load failed|ERR_INTERNET/i.test(t)) return;
      errors.push(`console error: ${t}`);
    });
    // (the tests' visits aren't sent to the site's analytics)
    await page.route(/cloudflareinsights\.com/, r => r.abort());
    await use(page);
    if (errors.length) testInfo.annotations.push({ type: "errors", description: errors.join("\n") });
    base.expect(errors, "the page logged errors").toEqual([]);
  },
});
const { expect } = base;

const kind = testInfo => {
  const u = testInfo.project.use;
  const w = (u.viewport && u.viewport.width) || 1280;
  return {
    touch: !!u.hasTouch,
    phone: !!u.isMobile,
    narrow: w <= 520,                          // the window's inside is phone-sized
    big: w >= 2000,
    webkit: testInfo.project.name.includes("webkit"),
  };
};

// open the photos page (/shots/) at one of its sections and wait until it's there
async function openPhotos(page, section = "") {
  await page.goto("/#kbsp" + (section ? "/" + section : ""));
  await expect(page.locator(".sub-window.is-open")).toBeVisible({ timeout: 20_000 });
  if (section) await expect(page.locator(`#section-${section}`)).toHaveClass(/is-current/);
  await page.waitForTimeout(400);
}

const current = page => page.evaluate(() => (document.querySelector(".snap-section.is-current") || {}).id);

// wait until the sections stop sliding
async function settle(page) {
  await page.waitForFunction(() => new Promise(res => {
    const p = document.querySelector(".pager.is-paged");
    const a = p && p.style.transform;
    setTimeout(() => res(p && p.style.transform === a), 250);
  }), null, { timeout: 8_000 });
}

// Watch elements frame by frame while something happens: each one's box on every frame, and
// whether the sections were still sliding on that frame.
async function trace(page, selectors, action, ms = 2000) {
  await page.evaluate(({ selectors, ms }) => {
    window.__trace = [];
    const t0 = performance.now(), pager = document.querySelector(".pager.is-paged");
    const step = () => {
      window.__trace.push({
        slide: pager ? pager.style.transform : "",
        boxes: selectors.map(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }),
        // (whether each one's own entrance animation was still playing on that frame)
        anim: selectors.map(s => { const e = document.querySelector(s); return !!e && !!e.getAnimations && e.getAnimations().some(a => a.playState === "running"); }),
      });
      if (performance.now() - t0 < ms) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, { selectors, ms });
  await action();
  await page.waitForTimeout(ms + 200);
  return page.evaluate(() => window.__trace);
}

module.exports = { test, expect, kind, openPhotos, current, settle, trace };

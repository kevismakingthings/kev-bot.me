// Each page has its own address (/kbsp/), which search engines can read; old /#page links still work.
const base = require("@playwright/test");
const { test, expect } = require("./helpers");

const PAGES = { kbsp: "kev_bot's shots! · Orange County photographer", about: "about – kev_bot", music: "music – kev_bot" };
const HOME_TITLE = "hi, i’m kev_bot!";
const openWindow = page => expect(page.locator(".sub-window.is-open")).toBeVisible({ timeout: 20_000 });

for (const [id, title] of Object.entries(PAGES)) {
  test(`/${id}/ opens its window and keeps its address`, async ({ page }) => {
    await page.goto(`/${id}/`);
    await openWindow(page);
    await expect(page.locator(`.sub-window.is-open[data-window="${id}"]`)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(`/${id}/`);
    await expect(page).toHaveTitle(title);
    // the page's content is in the document once: in its window, not also in the hidden copy
    await expect(page.locator("[data-page-file]")).toHaveCount(0);
    await expect(page.locator("[data-page-content]")).toHaveCount(1);
  });

  test(`/${id}/ has its own search and link-preview tags`, async ({ request }) => {
    const html = await (await request.get(`/${id}/`)).text();
    expect(html).toContain(`<link rel="canonical" href="https://kev-bot.me/${id}/">`);
    expect(html).toContain('<meta property="og:title"');
    expect(html).toMatch(/<meta name="description" content="[^"]{20,}">/);
    expect(html).not.toContain("location.replace");             // no hand-over to /#page
    expect(html).toContain("data-page-content");                // the content is in the file itself
  });
}

test("opening a page from HOME goes to its address, and closing it goes back to /", async ({ page }) => {
  await page.goto("/");
  const link = page.locator('a[data-page="about"]');
  await expect(link).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => !document.getElementById("desktop").inert, null, { timeout: 20_000 });
  await link.click();
  await openWindow(page);
  expect(new URL(page.url()).pathname).toBe("/about/");
  await expect(page).toHaveTitle(PAGES.about);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sub-window.is-open")).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/");
  await expect(page).toHaveTitle(HOME_TITLE);
});

test("back from a page you landed on shows HOME", async ({ page }) => {
  await page.goto("/kbsp/");
  await openWindow(page);
  await page.goBack();
  await expect(page.locator(".sub-window.is-open")).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe("/");
  await expect(page).toHaveTitle(HOME_TITLE);
});

test("an old /#about link opens about at /about/", async ({ page }) => {
  await page.goto("/#about");
  await openWindow(page);
  await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.hash; }).toBe("/about/");
});

test("an old /#photos link opens the photos page at /kbsp/", async ({ page }) => {
  await page.goto("/#photos");
  await openWindow(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/kbsp/");
});

test("/kbsp/#inquire opens the inquiry dialog", async ({ page }) => {
  await page.goto("/kbsp/#inquire");
  await openWindow(page);
  await expect(page.locator("dialog.inquiry-dialog")).toHaveJSProperty("open", true, { timeout: 10_000 });
});

test("sitemap.xml and robots.txt list the pages", async ({ request }) => {
  const map = await (await request.get("/sitemap.xml")).text();
  for (const id of Object.keys(PAGES)) expect(map).toContain(`<loc>https://kev-bot.me/${id}/</loc>`);
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Sitemap: https://kev-bot.me/sitemap.xml");
});

base.test.describe("without JavaScript", () => {
  base.test.use({ javaScriptEnabled: false });
  base.test("/kbsp/ shows the photos page on its own", async ({ page }) => {
    await page.goto("/kbsp/");
    await base.expect(page.locator(".page-file .page.shots")).toBeVisible();
    await base.expect(page.locator("#home")).toBeHidden();
  });
});

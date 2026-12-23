// Each page has its own address (/shots/), which search engines can read; old /#page links still work.
const base = require("@playwright/test");
const { test, expect } = require("./helpers");

const PAGES = { shots: "kev_bot's shots! · Orange County photographer", about: "about – kev_bot", music: "music – kev_bot" };
const HOME_TITLE = "kev_bot · Orange County photographer";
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
  await page.goto("/shots/");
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

test("an old /#photos link opens the photos page at /shots/", async ({ page }) => {
  await page.goto("/#photos");
  await openWindow(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/shots/");
});

test("/shots/#inquire opens the inquiry dialog", async ({ page }) => {
  await page.goto("/shots/#inquire");
  await openWindow(page);
  await expect(page.locator("dialog.inquiry-dialog")).toHaveJSProperty("open", true, { timeout: 10_000 });
});

test("sitemap.xml and robots.txt list the pages", async ({ request }) => {
  const map = await (await request.get("/sitemap.xml")).text();
  for (const id of Object.keys(PAGES)) expect(map).toContain(`<loc>https://kev-bot.me/${id}/</loc>`);
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Sitemap: https://kev-bot.me/sitemap.xml");
});

test("an old /#kbsp link opens the photos page at /shots/", async ({ page }) => {
  await page.goto("/#kbsp");
  await openWindow(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/shots/");
});

test("the photos page can be found by search engines; private galleries can't", async ({ request }) => {
  const shots = await (await request.get("/shots/")).text();
  expect(shots).toContain('<link rel="canonical" href="https://kev-bot.me/shots/">');
  expect(shots).not.toMatch(/name="robots"[^>]*noindex/);
  // every kev-bot.me/shots/<gallery> shows shots/gallery.html (_redirects)
  const gallery = await (await request.get("/shots/gallery.html")).text();
  expect(gallery).toContain('<meta name="robots" content="noindex, nofollow">');
  expect(gallery).not.toContain('rel="canonical"');
  expect(gallery).not.toContain("application/ld+json");
  const redirects = await (await request.get("/_redirects")).text();
  expect(redirects).toMatch(/^\/shots\/\*\s+\/shots\/gallery\.html\s+200$/m);
});

test("a gallery address opens the photos page with the gallery on top", async ({ page }) => {
  // (the test server has no _redirects: serve the gallery page the way Netlify does)
  await page.route("**/shots/example", route => route.fulfill({ path: require("path").join(__dirname, "../../shots/gallery.html") }));
  await page.goto("/shots/example");
  await openWindow(page);
  await expect(page.locator('.sub-window.is-open[data-window="shots"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!(window.KBSPGallery && window.KBSPGallery.isOpen)), { timeout: 10_000 }).toBe(true);
  expect(new URL(page.url()).pathname).toBe("/shots/example");
});

test("the public pages count visits; private galleries, order tracking and page-not-found don't", async ({ request }) => {
  const beacon = /<script type="module" src="https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js" data-cf-beacon='\{"token": "[0-9a-f]{32}", "spa": false\}'><\/script>/g;
  const count = async path => ((await (await request.get(path)).text()).match(beacon) || []).length;
  for (const path of ["/", "/shots/", "/about/", "/music/"]) expect(await count(path), path).toBe(1);
  for (const path of ["/shots/gallery.html", "/track/", "/404.html"]) expect(await count(path), path).toBe(0);
});

test("the inquiry form sends how they heard about me, and doesn't require it", async ({ page }) => {
  let sent = null;
  await page.route("/", r => r.request().method() === "POST" ? (sent = new URLSearchParams(r.request().postData()), r.fulfill({ status: 200, body: "" })) : r.continue());
  await page.goto("/shots/#inquire");
  const dlg = page.locator("dialog.inquiry-dialog");
  await expect(dlg).toHaveJSProperty("open", true, { timeout: 20_000 });
  await expect(page.locator("#inq-heard")).toHaveValue("");
  await expect(page.locator("#inq-heard")).not.toHaveAttribute("required", /.*/);
  await page.locator("#inq-name").fill("Test");
  await page.locator("#inq-email").fill("test@example.com");
  await page.locator("#inq-message").fill("a test");
  await page.locator("#inq-heard").selectOption("Instagram");
  await dlg.locator('button[type="submit"]').click();
  await expect(dlg.locator(".inquiry-thanks")).toBeVisible();
  expect(sent.get("heard_from")).toBe("Instagram");
});

base.test.describe("without JavaScript", () => {
  base.test.use({ javaScriptEnabled: false });
  base.test("/shots/ shows the photos page on its own", async ({ page }) => {
    await page.goto("/shots/");
    await base.expect(page.locator(".page-file .page.shots")).toBeVisible();
    await base.expect(page.locator("#home")).toBeHidden();
  });
});

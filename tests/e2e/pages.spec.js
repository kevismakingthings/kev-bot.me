// Every page opens without script errors, and deep links land on the right section.
const { test, expect, openPhotos, current } = require("./helpers");

for (const path of ["/", "/#about", "/#music", "/#kbsp", "/about/", "/music/", "/kbsp/", "/track/", "/404.html"]) {
  test(`${path} loads without errors`, async ({ page }) => {
    const res = await page.goto(path);
    if (res) expect(res.status()).toBeLessThan(400);   // (/about/ etc. hand over to /#about: some browsers give no response then)
    await page.waitForTimeout(2500);           // (the boot screen, then the windows opening)
  });
}

for (const section of ["shots", "shoot", "pricing", "about", "inquire"]) {
  test(`deep link /#kbsp/${section} opens that section`, async ({ page }) => {
    await openPhotos(page, section);
    expect(await current(page)).toBe(`section-${section}`);
  });
}

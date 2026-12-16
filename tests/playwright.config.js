// Browser tests for kev-bot.me. They serve the repository as-is (the same files Netlify
// publishes) and drive the real pages in Chrome, Safari (WebKit) and Firefox, on a laptop
// screen, a narrow desktop window, a big monitor and phones.
//   cd tests && npm ci && npx playwright install --with-deps && npm test
// .github/workflows/browsers.yml runs them on pushes to main and manual workflow runs.
const { defineConfig, devices } = require("@playwright/test");

const PORT = 4173;
const desktop = { viewport: { width: 1440, height: 900 } };
const narrow = { viewport: { width: 420, height: 1000 } };   // a tall, thin desktop window (mouse, no touch)
const big = { viewport: { width: 2560, height: 1440 } };

module.exports = defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `python3 -m http.server ${PORT} --bind 127.0.0.1 --directory ..`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    stdout: "ignore",
    stderr: "ignore",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"], ...desktop } },
    { name: "narrow-chromium", use: { ...devices["Desktop Chrome"], ...narrow } },
    { name: "big-chromium", use: { ...devices["Desktop Chrome"], ...big } },
    { name: "phone-chromium", use: { ...devices["Pixel 7"] } },
    { name: "desktop-webkit", use: { ...devices["Desktop Safari"], ...desktop } },
    { name: "narrow-webkit", use: { ...devices["Desktop Safari"], ...narrow } },
    { name: "phone-webkit", use: { ...devices["iPhone 13"] } },
    { name: "desktop-firefox", use: { ...devices["Desktop Firefox"], ...desktop } },
  ],
});

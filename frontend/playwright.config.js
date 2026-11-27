import { defineConfig, devices } from "@playwright/test";

/** Browser journeys against a running stack (start it first with the start script or `npm run dev`). */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.WEB_URL ?? "http://localhost:3000",
    trace: "off",
    viewport: { width: 1366, height: 900 },
    // Optional: use an already installed Chrome or Chromium (PW_CHROMIUM=/path/to/chrome).
    ...(process.env.PW_CHROMIUM ? { launchOptions: { executablePath: process.env.PW_CHROMIUM } } : {}),
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } }],
});

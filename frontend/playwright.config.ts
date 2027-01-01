import { defineConfig } from "@playwright/test";

/** Runs the built app against a real API on a throwaway database. Demo data is never touched. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 3,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    baseURL: "http://localhost:5181",
    channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome",
    viewport: { width: 1440, height: 900 },
    actionTimeout: 10_000,
    trace: "retain-on-failure",
  },
  webServer: [
    { command: "cd ../backend && exec .venv/bin/python -m tests.e2e_server", url: "http://127.0.0.1:8011/health/ready", timeout: 120_000, gracefulShutdown: { signal: "SIGINT", timeout: 8000 } },
    { command: "npm run build && exec npx vite preview --port 5181", url: "http://localhost:5181", timeout: 90_000, env: { API_URL: "http://127.0.0.1:8011" } },
  ],
});

/* Smoke end-to-end test (release 0.14, R14-A08, D-A5). Runs against a running app:
   `make e2e` starts `make demo` (synthetic data, coach off) and points E2E_BASE_URL at it;
   `make e2e-docker` points it at `make up` (nginx on :8080). Uses the Google Chrome
   installed on the machine (channel "chrome"), so no browser download is needed; set
   E2E_CHANNEL= to use Playwright's own Chromium instead. */
import { defineConfig, devices } from '@playwright/test'

const channel = process.env.E2E_CHANNEL ?? 'chrome'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], channel: channel || undefined } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1512, height: 900 }, channel: channel || undefined } },
  ],
})

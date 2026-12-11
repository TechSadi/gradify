import { defineConfig, devices } from '@playwright/test';

const WEB_URL = 'http://localhost:3000';
const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  forbidOnly: isCI,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: devices['Desktop Chrome'] },
    // 390 px wide, the phone width of the mockups.
    { name: 'mobile-webkit', use: devices['iPhone 14'] },
  ],
  webServer: {
    command: 'pnpm --filter @gradify/web dev',
    cwd: '..',
    url: WEB_URL,
    reuseExistingServer: !isCI,
    timeout: 120_000,
  },
});

import { defineConfig, devices } from '@playwright/test';
import { WEB_URL } from './tests/accounts';

const isCI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  // Locally the dev servers, Docker and two browsers share one machine; more workers starve
  // Postgres and Redis of memory and requests time out. CI runners have room for the default.
  ...(isCI ? {} : { workers: 1 }),
  // The dev server compiles each route on its first visit, which can take several seconds.
  timeout: 60_000,
  expect: { timeout: 30_000 },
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
  // Needs Postgres and Redis: `pnpm db:up` and `pnpm db:migrate` first.
  webServer: [
    {
      command: 'pnpm --filter @gradify/api dev',
      cwd: '..',
      url: 'http://localhost:4000/api/health',
      reuseExistingServer: !isCI,
      // The first compile of both apps at once is slow on small machines.
      timeout: 180_000,
    },
    {
      command: 'pnpm --filter @gradify/web dev',
      cwd: '..',
      url: WEB_URL,
      reuseExistingServer: !isCI,
      // The first compile of both apps at once is slow on small machines.
      timeout: 180_000,
    },
  ],
  globalSetup: './global-setup.ts',
});

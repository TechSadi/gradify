import { defineConfig, devices } from '@playwright/test';
import { WEB_URL } from './tests/accounts';

const isCI = Boolean(process.env['CI']);

// The web app runs as a production build (next build + next start): every page is compiled
// before the first test, so no test waits for a compile. E2E_WEB=dev uses the dev server
// instead, which is handier while writing one test (no build, picks up edits).
const useDevServer = process.env['E2E_WEB'] === 'dev';

// Locally the servers, Docker and two browsers share one machine; too many workers starve
// Postgres and Redis of memory and requests time out. Override with E2E_WORKERS=n.
// CI runners have room for Playwright's default.
const requestedWorkers = Number(process.env['E2E_WORKERS']);
const localWorkers =
  Number.isInteger(requestedWorkers) && requestedWorkers >= 1 ? requestedWorkers : 1;

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  ...(isCI ? {} : { workers: localWorkers }),
  timeout: 60_000,
  // Short, so a broken test fails fast. The dev server's first compile of a route can take
  // longer, so it keeps the old 30 s.
  expect: { timeout: useDevServer ? 30_000 : 10_000 },
  forbidOnly: isCI,
  // One retry on CI, where shared runners can stall a dev-server compile; none locally, so a
  // flaky test shows up here first.
  retries: isCI ? 1 : 0,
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
      // Built once and run, like the web app: watch mode can rebuild itself before it listens.
      command: useDevServer
        ? 'pnpm --filter @gradify/api dev'
        : 'pnpm --filter @gradify/api build && pnpm --filter @gradify/api start',
      cwd: '..',
      url: 'http://localhost:4000/api/health',
      reuseExistingServer: !isCI,
      // The first compile of both apps at once is slow on small machines.
      timeout: 360_000,
    },
    {
      command: useDevServer
        ? 'pnpm --filter @gradify/web dev'
        : 'pnpm --filter @gradify/web build && pnpm --filter @gradify/web start',
      cwd: '..',
      url: WEB_URL,
      // A web app already on port 3000 (such as `pnpm dev`) is used as it is, with no build.
      reuseExistingServer: !isCI,
      // A production build takes a few minutes on small machines.
      timeout: 360_000,
    },
  ],
  globalSetup: './global-setup.ts',
});

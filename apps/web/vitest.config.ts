import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    // Component tests ask for jsdom with a comment at the top of the file.
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', '*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
    // Fixed values, so tests never depend on anyone's .env.local.
    env: {
      NEXT_PUBLIC_APP_NAME: 'Test Name',
      NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
      NEXT_PUBLIC_SOCKET_URL: 'http://localhost:4000',
      NEXT_PUBLIC_SENTRY_DSN: '',
      API_ORIGIN: 'http://localhost:4000',
    },
  },
});

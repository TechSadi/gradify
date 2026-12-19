import { defineConfig } from 'vitest/config';

// The logic that decides grades and deadlines. Each folder has to pass on its own.
const gate = { lines: 95, branches: 85 };

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      enabled: true,
      provider: 'v8',
      include: ['src/{exam,grading,session}/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text'],
      thresholds: {
        'src/exam/**/*.ts': gate,
        'src/grading/**/*.ts': gate,
        'src/session/**/*.ts': gate,
      },
    },
  },
});

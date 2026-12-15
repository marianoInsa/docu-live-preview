import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.js'],
    globals: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js'],
      // main.js is UI wiring covered by the Playwright E2E suite, not jsdom unit tests.
      exclude: ['src/main.js'],
      reporter: ['text'],
      thresholds: {
        statements: 80,
        branches: 70,
        functions: 85,
        lines: 80,
      },
    },
  },
});

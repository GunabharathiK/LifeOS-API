import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/support/global-setup.js',
    setupFiles: ['./test/support/env.js'],
    include: ['test/**/*.test.js'],
    maxWorkers: 3, // all files share one MongoDB process, each with its own database
    testTimeout: 15_000, hookTimeout: 60_000,
  },
});

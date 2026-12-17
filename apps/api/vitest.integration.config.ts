import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    setupFiles: ['./vitest.integration.setup.ts'],
    fileParallelism: false,
    testTimeout: 15000,
    hookTimeout: 20000,
  },
});

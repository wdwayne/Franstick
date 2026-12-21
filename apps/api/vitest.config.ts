import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./tests/globalSetup.ts'],
    include: ['tests/**/*.test.ts'],
    fileParallelism: false, // every file shares one test database
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

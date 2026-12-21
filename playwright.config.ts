import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { E2E_ENV } from './e2e/prepare.mjs';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  // E2E_CHROMIUM_PATH lets constrained environments (e.g. CI images with a pre-baked browser) reuse an existing Chromium.
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {} },
    },
  ],
  webServer: [
    {
      command: 'npx tsx src/server.ts',
      cwd: path.resolve('apps/api'),
      url: 'http://localhost:4000/health',
      env: E2E_ENV,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    { command: 'npm run build -w @sticker/web && npm run preview -w @sticker/web', url: 'http://localhost:5173', reuseExistingServer: false, timeout: 120_000 },
  ],
});

import { defineConfig, devices } from '@playwright/test';

/** Drives the built site against the live testnet, with a passkey device made in software. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 240_000,
  expect: { timeout: 60_000 },
  fullyParallel: true,
  workers: 4,
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:4180', trace: 'retain-on-failure' },
  webServer: {
    command: 'npx vite build && npx vite preview --port 4180 --strictPort',
    url: 'http://localhost:4180',
    timeout: 60_000,
  },
});

import { defineConfig, devices } from '@playwright/test';

/** An address to test instead of a fresh local build: SITE=https://usemortmain.vercel.app */
const site = process.env['SITE'];

/** Drives the built site against the live testnet, with a passkey device made in software. */
export default defineConfig({
  testDir: 'e2e',
  // Real transactions on a public network, and one test waits two minutes for a refund to open.
  timeout: 400_000,
  expect: { timeout: 100_000 },
  fullyParallel: true,
  workers: 4,
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: site ?? 'http://localhost:4180', trace: 'retain-on-failure' },
  ...(!site && {
    webServer: {
      command: 'npx vite build && npx vite preview --port 4180 --strictPort',
      url: 'http://localhost:4180',
      timeout: 60_000,
    },
  }),
});

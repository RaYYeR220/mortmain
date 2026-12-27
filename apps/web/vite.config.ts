import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import vercel from '../../vercel.json' with { type: 'json' };

export default defineConfig({
  plugins: [react()],
  // smart-account-kit brings its own copy otherwise, and its transactions would not be ours.
  resolve: { dedupe: ['@stellar/stellar-sdk'] },
  // The same headers as in production, so that the browser tests would notice a policy that is too strict.
  preview: { headers: Object.fromEntries(vercel.headers[0]!.headers.map(({ key, value }) => [key, value])) },
  build: { target: 'es2022', chunkSizeWarningLimit: 1_600 },
});

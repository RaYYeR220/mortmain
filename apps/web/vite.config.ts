import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // smart-account-kit brings its own copy otherwise, and its transactions would not be ours.
  resolve: { dedupe: ['@stellar/stellar-sdk'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1_600 },
});

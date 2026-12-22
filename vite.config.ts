import { defineConfig } from 'vitest/config';

// base relativa: funziona sia su GitHub Pages (/sheep-agents/) sia in locale.
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // Alcuni test simulano partite intere.
    testTimeout: 60000,
  },
});

import { defineConfig } from 'vitest/config';

// base relativa: funziona sia su GitHub Pages (/sheep-agents/) sia in locale.
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    // `index` deve chiamarsi così: `versionIn` legge la versione dal nome del file.
    rollupOptions: { input: { index: 'index.html', panel: 'panel.html' } },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // Alcuni test simulano partite intere.
    testTimeout: 60000,
  },
});

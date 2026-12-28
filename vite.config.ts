import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** `start.ts` avvia il gioco dopo aver mostrato la pagina: qui gli si fa scaricare il gioco da subito, o si aspetterebbe due volte. */
const preloadGame: Plugin = {
  name: 'preload-game',
  transformIndexHtml: {
    order: 'post',
    handler: (html, { bundle, chunk }) => {
      const files = chunk?.name === 'index' ? chunk.dynamicImports.flatMap((f) => {
        const c = bundle?.[f];
        return c?.type === 'chunk' ? [f, ...c.imports.filter((i) => i !== chunk.fileName)] : [];
      }) : [];
      return [...new Set(files)].filter((f) => !html.includes(f)).map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `./${f}` }, injectTo: 'head' as const }));
    },
  },
};

// base relativa: funziona sia su GitHub Pages (/sheep-agents/) sia in locale.
export default defineConfig({
  base: './',
  plugins: [preloadGame],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    // `index` deve chiamarsi così: `versionIn` legge la versione dal nome del file.
    rollupOptions: {
      input: { index: 'index.html', panel: 'panel.html' },
      // Una cartella nuova: con i nomi di prima un telefono può aver conservato per un anno un «non trovato» (PR 111).
      output: { chunkFileNames: 'assets/g/[name]-[hash].js', assetFileNames: 'assets/g/[name]-[hash][extname]' },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // Alcuni test simulano partite intere.
    testTimeout: 60000,
  },
});

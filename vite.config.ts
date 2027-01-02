import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { asCopy, italianPage } from './src/seo';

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

/** Aggiunge la pagina italiana, `/it`. Con `COPIA=1` (GitHub Pages) le pagine rimandano Google al sito vero. */
const searchPages: Plugin = {
  name: 'search-pages',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html'];
    if (page?.type !== 'asset') return;
    const html = String(page.source);
    const copy = process.env.COPIA === '1';
    page.source = copy ? asCopy(html, '') : html;
    const italian = italianPage(html);
    this.emitFile({ type: 'asset', fileName: 'it.html', source: copy ? asCopy(italian, 'it') : italian });
  },
};

// base relativa: funziona sia su GitHub Pages (/sheep-agents/) sia in locale.
export default defineConfig({
  base: './',
  plugins: [preloadGame, searchPages],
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
    // Quelli girano nel motore di Cloudflare: `npm run test:cloudflare`.
    exclude: ['tests/cloudflare/**'],
    // Alcuni test simulano partite intere, e misurando la copertura vanno a metà velocità.
    testTimeout: process.argv.includes('--coverage') ? 180000 : 60000,
    // `npm run test:copertura`. Le soglie stanno poco sotto i valori del 1/1/2027: se scendono, mancano dei test.
    // Grafica e schermate qui contano poco: le provano i browser veri (`npm run prove`).
    coverage: {
      include: ['src/**/*.ts', 'server/**/*.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      // Una parte sola dei test (`--shard`, in CI) non può raggiungerle: si controllano quando le parti si riuniscono.
      thresholds: process.argv.some((a) => a.startsWith('--shard')) ? undefined : {
        statements: 57,
        'src/sim/**': { statements: 97, branches: 93 },
        'src/bots/**': { statements: 95, branches: 90 },
        'server/room.ts': { statements: 95, branches: 92 },
      },
    },
  },
});

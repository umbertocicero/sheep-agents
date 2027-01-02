// La pagina come la vedono Google e le chat. La usa solo la costruzione del sito (`vite.config.ts`), mai il gioco.
import { PAGE_IT } from './i18n';

export const SITE = 'https://sheep-agents.ucicero.workers.dev/';

/** La pagina italiana, `/it`: Google non vede le traduzioni fatte dal browser. Il resto della pagina lo traduce `translatePage`. */
export function italianPage(html: string): string {
  return html
    .replace('<html lang="en">', '<html lang="it">')
    .replace('content="en_US"', 'content="it_IT"')
    .replace(`"url": "${SITE}"`, `"url": "${SITE}it"`)
    .replace(/(content="|"description": "|<title>|<noscript><p>)([^"<]+)/g, (all, before: string, text: string) => (text in PAGE_IT ? before + PAGE_IT[text] : all));
}

/** Per la copia su GitHub Pages, che non ha `_headers`: dice a Google qual è il sito vero. Lì non ci sono stanze, quindi nessun link da rovinare. */
export function asCopy(html: string, path: string): string {
  return html.replace('</head>', `  <link rel="canonical" href="${SITE}${path}" />\n  </head>`);
}

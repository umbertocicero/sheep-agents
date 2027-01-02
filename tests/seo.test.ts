import { describe, expect, it } from 'vitest';
import page from '../index.html?raw';
import headers from '../public/_headers?raw';
import { PAGE_IT } from '../src/i18n';
import { SITE, asCopy, italianPage } from '../src/seo';

const meta = (html: string, name: string) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html)?.[1] ?? '';
const title = (html: string) => /<title>([^<]*)/.exec(html)![1];
const data = (html: string) => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]);

describe('pagina per i motori di ricerca', () => {
  const italian = italianPage(page);

  it('titolo e descrizione ci sono, e Google non li taglia', () => {
    for (const html of [page, italian]) {
      expect(title(html).length).toBeLessThanOrEqual(60);
      expect(meta(html, 'description').length).toBeGreaterThan(70);
      expect(meta(html, 'description').length).toBeLessThanOrEqual(160);
      expect(data(html).description).toBe(meta(html, 'description'));
    }
  });

  it('la pagina /it è in italiano in tutto ciò che si legge senza aprirla', () => {
    expect(italian).toContain('<html lang="it">');
    expect(title(italian)).toBe(PAGE_IT[title(page)]);
    for (const name of ['description', 'og:description', 'og:image:alt']) expect(meta(italian, name)).toBe(PAGE_IT[meta(page, name)]);
    expect(meta(italian, 'og:locale')).toBe('it_IT');
    expect(data(italian).url).toBe(`${SITE}it`);
    expect(italian).toContain('Attiva JavaScript');
  });

  it('i link a stanze e film non perdono il codice quando si condividono', () => {
    for (const html of [page, italian]) expect(html).not.toMatch(/<link rel="canonical"|property="og:url"/);
    expect(headers).toContain(`/\n  Link: <${SITE}>; rel="canonical"`);
    expect(headers).toContain(`/it\n  Link: <${SITE}it>; rel="canonical"`);
    expect(headers.replace(/^#.*$/gm, '')).not.toContain('immutable');
    expect(asCopy(italian, 'it')).toContain(`<link rel="canonical" href="${SITE}it" />`);
  });
});

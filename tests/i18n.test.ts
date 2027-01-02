import { describe, expect, it } from 'vitest';
import page from '../index.html?raw';
import { PAGE_IT, TEXT_ATTRS, pickLang } from '../src/i18n';

/** Uguali nelle due lingue. */
const SAME = [
  'Sheep Agents', 'Tutorial', 'WASD', 'Mouse', 'Shift', 'Esc', 'zoom', 'Start', 'Menu', 'Debug',
  'Three.js', 'Vite', 'TypeScript', 'Vitest',
];

describe('lingue', () => {
  it('sceglie la prima lingua supportata, altrimenti inglese', () => {
    expect(pickLang(['it-IT', 'en-US'])).toBe('it');
    expect(pickLang(['en-GB', 'it'])).toBe('en');
    expect(pickLang(['fr-FR', 'it'])).toBe('it');
    expect(pickLang(['de', 'ja'])).toBe('en');
    expect(pickLang(['', 'IT'])).toBe('it');
    expect(pickLang([])).toBe('en');
  });

  it('ogni testo di index.html ha la traduzione italiana', () => {
    // Il codice degli script non si legge a schermo.
    const html = page.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
    const attrs = [...html.matchAll(new RegExp(`(?:${TEXT_ATTRS.join('|')})="([^"]*)"`, 'g'))].map((m) => m[1]);
    const texts = [...html.split(/<[^>]+>/), ...attrs].map((s) => s.replaceAll('&nbsp;', ' ').trim());
    const missing = texts.filter((s) => /\p{L}{2}/u.test(s) && !(s in PAGE_IT) && !SAME.includes(s));
    expect(missing).toEqual([]);
  });
});

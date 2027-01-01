import { describe, expect, it } from 'vitest';
import page from '../index.html?raw';

describe('Cursori delle impostazioni', () => {
  it('stanno in una scheda .scroll: fuori, main.ts blocca il trascinamento con il dito', () => {
    const total = page.match(/type="range"/g)?.length ?? 0;
    const card = page.match(/<div class="card scroll settings-card">[\s\S]*?<\/div>/)?.[0] ?? '';
    expect(total).toBeGreaterThan(0);
    const film = page.match(/<div class="scroll film-only">.*<\/div>/)?.[0] ?? '';
    expect(`${card}${film}`.match(/type="range"/g)?.length).toBe(total);
  });
});

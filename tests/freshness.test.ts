import { describe, expect, it } from 'vitest';
import { versionIn } from '../src/game/freshness';

describe('versione della pagina', () => {
  it('si legge dal nome del file principale', () => {
    expect(versionIn('<script type="module" crossorigin src="./assets/index-Df_N-jyx.js"></script>')).toBe('Df_N-jyx');
    expect(versionIn('https://esempio.it/assets/index-kDYywgap.js')).toBe('kDYywgap');
    expect(versionIn('<script type="module" src="/src/main.ts"></script>')).toBeNull();
  });
});

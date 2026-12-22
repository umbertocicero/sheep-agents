import { describe, expect, it } from 'vitest';
import { bleatVoices } from '../src/audio/bleats';

describe('belati', () => {
  it('ogni pecora ha un belato, sorteggiato in parti uguali e stabile a parità di partita', () => {
    const v = bleatVoices(50, 123);
    expect(bleatVoices(50, 123)).toEqual(v);
    expect(bleatVoices(50, 124)).not.toEqual(v);
    for (let k = 0; k < 5; k++) expect(v.filter((x) => x === k).length).toBe(10);
  });
});

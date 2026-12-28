import { describe, expect, it } from 'vitest';
import { frontAt, weatherAt } from '../src/render/weather';

describe('meteo', () => {
  it('comincia sereno e non cambia mai di colpo', () => {
    for (const seed of [1, 7, 4_000_000_000]) {
      expect(weatherAt(0, seed)).toEqual(weatherAt(30, seed));
      expect(weatherAt(10, seed).rain).toBe(0);
      let last = weatherAt(0, seed);
      for (let t = 0; t < 600; t += 0.1) {
        const now = weatherAt(t, seed);
        for (const k of ['cover', 'rain', 'mist', 'wind'] as const) expect(Math.abs(now[k] - last[k])).toBeLessThan(0.02);
        last = now;
      }
    }
  });

  it('uno scroscio resta più leggero del temporale, e partite diverse hanno tempi diversi', () => {
    const fronts = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      for (let n = 1; n < 6; n++) expect(frontAt(n, seed)).not.toBe(frontAt(n - 1, seed));
      for (let t = 0; t < 300; t += 5) expect(weatherAt(t, seed).rain).toBeLessThan(0.5);
      fronts.add([1, 2, 3].map((n) => frontAt(n, seed)).join());
    }
    expect(fronts.size).toBeGreaterThan(10);
  });
});

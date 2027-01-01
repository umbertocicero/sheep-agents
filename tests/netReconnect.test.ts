import { describe, expect, it } from 'vitest';
import { runNetMatch, type Link, type NetStats } from '../src/lab/netMatch';

const CLEAN: Link = { delay: 0.02, jitter: 0, stalls: 0, stallTime: 0, dropEvery: 0, dropMin: 0, dropMax: 0, gone: 0 };
const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;

/** Decine di partite: misurando la copertura, sui processori di GitHub, un test può superare il minuto. */
const LONG = 180_000;

describe('riconnessione', () => {
  /** Cade una volta sola, appena la partita comincia, per i secondi indicati; gli altri hanno una rete buona. */
  const fall = (seconds: number): NetStats[] => [1, 3, 5, 6].map((seed) =>
    runNetMatch(seed, [CLEAN, { ...CLEAN, dropEvery: 250, dropMin: seconds, dropMax: seconds }, CLEAN, CLEAN]));

  it.each([0.5, 2, 4, 10, 20, 28])('via per %s s: riprende la sua pecora', (seconds) => {
    const all = fall(seconds);
    expect(all.flatMap((m) => m.problems)).toEqual([]);
    expect(all.every((m) => m.phones[1].drops >= 1)).toBe(true);
    expect(all.some((m) => m.phones[1].lost)).toBe(false);
  }, LONG);

  it('via per più di 30 s: la pecora non è più sua, e la partita degli altri continua', () => {
    const all = fall(33);
    expect(all.flatMap((m) => m.problems)).toEqual([]);
    const long = all.filter((m) => m.duration > 40);
    expect(long.length).toBeGreaterThan(0);
    for (const m of long) expect(m.phones[1]).toMatchObject({ lost: true, won: false });
  }, LONG);

  it('chi cade di continuo non rovina il gioco agli altri', () => {
    const train = { ...CLEAN, delay: 0.05, jitter: 0.03, dropEvery: 10, dropMin: 0.5, dropMax: 6 };
    const all = [1, 3].map((seed) => runNetMatch(seed, [CLEAN, train, CLEAN, train]));
    expect(all.flatMap((m) => m.problems)).toEqual([]);
    const good = all.flatMap((m) => [m.phones[0], m.phones[2]]);
    expect(mean(good.map((p) => p.lag))).toBeLessThan(0.16);
    expect(good.flatMap((p) => p.fixes).filter((f) => f > 1.5)).toEqual([]);
  }, LONG);
});

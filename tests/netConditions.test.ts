import { describe, expect, it } from 'vitest';
import { runNetMatch, type Link, type NetStats } from '../src/lab/netMatch';
import { VISIBLE } from '../src/lab/netSummary';

const CLEAN: Link = { delay: 0.02, jitter: 0, stalls: 0, stallTime: 0, dropEvery: 0, dropMin: 0, dropMax: 0, gone: 0 };
/** Pacchetti persi: quante volte al secondo tutto si ferma ad aspettarli, e quanto oscilla il ritardo (s). */
const LOSS = {
  'senza perdite': { stalls: 0, stallTime: 0, jitter: 0 },
  'qualche perdita': { stalls: 0.1, stallTime: 0.4, jitter: 0.03 },
  'molte perdite': { stalls: 0.4, stallTime: 0.4, jitter: 0.1 },
};
const phones = (all: NetStats[]) => all.flatMap((m) => m.phones);

/** Decine di partite: misurando la copertura, sui processori di GitHub, un test può superare il minuto. */
const LONG = 180_000;

describe('ritardo e pacchetti persi, ogni combinazione', () => {
  const grid = [20, 80, 160, 300].flatMap((ms) => Object.entries(LOSS).map(([loss, l]) => ({ ms, loss, link: { ...CLEAN, ...l, delay: ms / 1000 } })));

  it.each(grid)('$ms ms, $loss: si gioca fino in fondo e si vede il presente', ({ loss, link }) => {
    const all = [1, 3].map((seed) => runNetMatch(seed, [link, link, link, link]));
    expect(all.flatMap((m) => m.problems)).toEqual([]);
    expect(phones(all).filter((p) => p.won)).toHaveLength(all.length);
    expect(phones(all).some((p) => p.lost)).toBe(false);
    // Al ritardo della rete si aggiunge solo quello dell'interpolazione, che cresce con le perdite ma non si accumula.
    expect(Math.max(...phones(all).map((p) => p.lag))).toBeLessThan(link.delay + (loss === 'senza perdite' ? 0.14 : 0.36));
    // Il server sposta la propria pecora di rado, e mai da un'altra parte.
    const fixes = phones(all).flatMap((p) => p.fixes);
    const minutes = all.reduce((n, m) => n + (m.duration / 60) * m.phones.length, 0);
    expect(fixes.filter((f) => f > VISIBLE).length / minutes).toBeLessThan(12);
    expect(Math.max(0, ...fixes)).toBeLessThan(5);
  }, LONG);
});

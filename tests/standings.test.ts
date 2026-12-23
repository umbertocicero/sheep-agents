import { describe, expect, it } from 'vitest';
import { sortStandings, winReason, type Standing } from '../src/net/standings';

const agent = (name: string, over: Partial<Standing> = {}): Standing => ({
  name, color: 0, you: false, alive: false, left: false, kills: 0, innocent: 0, winner: false, ...over,
});

describe('classifica finale', () => {
  it('mette in cima chi ha vinto anche se altri hanno più punti', () => {
    const list = [agent('a', { kills: 2 }), agent('b', { alive: true, innocent: 1, winner: true }), agent('c', { kills: 3 })];
    expect(sortStandings(list).map((a) => a.name)).toEqual(['b', 'c', 'a']);
  });

  it('a pari punti mette prima chi è vivo', () => {
    expect(sortStandings([agent('a'), agent('b', { alive: true })]).map((a) => a.name)).toEqual(['b', 'a']);
  });

  it('mette i vivi prima degli eliminati con più punti', () => {
    const list = [agent('a', { kills: 3 }), agent('b', { alive: true, kills: 1 }), agent('c', { alive: true, kills: 2, winner: true })];
    expect(sortStandings(list).map((a) => a.name)).toEqual(['c', 'b', 'a']);
  });

  it('dice perché vince l’ultimo vivo quando un eliminato ha più punti', () => {
    const last = agent('Bea', { alive: true, kills: 1, winner: true });
    expect(winReason('last-standing', [last, agent('Leo', { kills: 2 })])).toBe('Bea is the last agent alive, so they win, even with fewer points.');
    expect(winReason('last-standing', [last, agent('Leo')])).not.toContain('fewer');
  });

  it('a tempo scaduto dice che contano i punti dei vivi', () => {
    const w = agent('Bea', { alive: true, kills: 2, innocent: 3, winner: true });
    expect(winReason('timeout-points', [w, agent('Leo', { alive: true })])).toContain('Bea has the most points');
    expect(winReason('timeout-points', [w, agent('Leo', { alive: true, kills: 1 })])).toContain('most agents eliminated');
  });
});

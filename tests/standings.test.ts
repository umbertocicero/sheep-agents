import { describe, expect, it } from 'vitest';
import { sortStandings, winReason, type Standing } from '../src/net/standings';

const agent = (name: string, over: Partial<Standing> = {}): Standing => ({
  name, color: 0, you: false, alive: false, left: false, loot: [], winner: false, ...over,
});

describe('classifica finale', () => {
  it('mette in cima chi ha vinto anche se altri hanno eliminato più agenti', () => {
    const list = [agent('a', { loot: [1, 2] }), agent('b', { alive: true, winner: true }), agent('c', { loot: [3, 4, 5] })];
    expect(sortStandings(list).map((a) => a.name)).toEqual(['b', 'c', 'a']);
  });

  it('mette i vivi prima degli eliminati', () => {
    const list = [agent('a', { loot: [1, 2, 3] }), agent('b', { alive: true, loot: [4] }), agent('c', { alive: true, left: true, loot: [5, 6] })];
    expect(sortStandings(list).map((a) => a.name)).toEqual(['b', 'a', 'c']);
  });

  it('dice perché vince chi vince', () => {
    expect(winReason('last-standing', [agent('Leo', { loot: [1, 2] }), agent('Bea', { alive: true, winner: true })])).toBe('Bea is the last agent alive, so they win.');
    expect(winReason('all-dead', [agent('Leo')])).toContain('nobody wins');
  });
});

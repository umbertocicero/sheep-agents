import { describe, expect, it } from 'vitest';
import { sortStandings, type Standing } from '../src/net/standings';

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
});

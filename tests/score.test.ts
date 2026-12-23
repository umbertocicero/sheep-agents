import { describe, expect, it } from 'vitest';
import { leadPoints, pointsNumber } from '../src/sim/score';

const row = (points: number, out = false) => ({ points, out });

describe('punti nell’elenco', () => {
  it('in testa c’è chi ha più punti tra i vivi, e solo se sopra lo zero', () => {
    expect(leadPoints([row(0), row(-1)])).toBeNull();
    expect(leadPoints([row(3), row(2), row(-1)])).toBe(3);
    expect(leadPoints([row(6, true), row(2)])).toBe(2);
    expect(leadPoints([row(6, true), row(0)])).toBeNull();
  });

  it('sotto zero si vede il segno meno', () => {
    expect([3, 0, -2].map(pointsNumber)).toEqual(['3', '0', '−2']);
  });
});

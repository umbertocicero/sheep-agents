import { describe, expect, it } from 'vitest';
import { Droppings, LIFE, PELLETS, PERIOD, dropTime } from '../src/render/droppings';

const DT = 1 / 30;

/** Fa passare il tempo per `n` pecore ferme e dice il massimo di pallini visti insieme e quelli rimasti. */
function run(d: Droppings, n: number, from: number, to: number, grounded = true): { peak: number; left: number } {
  let peak = 0;
  for (let t = from; t < to; t += DT) {
    for (let i = 0; i < n; i++) d.track(i, i * 2, 0, 0, t, grounded);
    d.update(t);
    peak = Math.max(peak, d.count);
  }
  return { peak, left: d.count };
}

describe('cacca a pallini', () => {
  it('ogni pecora la fa una volta per periodo, in momenti diversi', () => {
    const times = Array.from({ length: 50 }, (_, i) => dropTime(i, 0));
    expect(Math.min(...times)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...times)).toBeLessThan(PERIOD);
    // Mai due insieme: tra una pecora e la successiva passa sempre un po'.
    times.sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThan(0.8);
    const at = dropTime(0, 0);
    expect(run(new Droppings(1), 1, 0, at + 2).peak).toBe(PELLETS);
  });

  it('a terra ce n\'è poca per volta', () => {
    expect(run(new Droppings(50), 50, 0, PERIOD * 2).peak).toBeLessThanOrEqual(14 * PELLETS);
  });

  it('dopo un po\' svanisce dal terreno', () => {
    const d = new Droppings(1);
    const at = dropTime(0, 0);
    expect(run(d, 1, 0, at + 2).left).toBe(PELLETS);
    d.update(at + LIFE + 2);
    expect(d.count).toBe(0);
  });

  it('non la fa chi è morto o in salto, e chi entra tardi non recupera quella vecchia', () => {
    expect(run(new Droppings(50), 50, 0, PERIOD, false).peak).toBe(0);
    const at = dropTime(0, 0);
    expect(run(new Droppings(1), 1, at + 4, PERIOD).peak).toBe(0);
  });
});

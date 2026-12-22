import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Dust } from '../src/render/dust';

const DT = 1 / 60;

/** Fa muovere una pecora in linea retta e dice quanti sbuffi si vedono alla fine. */
function move(speed: number, opts: { grounded?: boolean; still?: boolean } = {}): number {
  const d = new Dust(1);
  for (let t = 0; t < 2; t += DT) {
    d.track(0, opts.still ? 0 : speed * t, 0, Math.PI / 2, speed, opts.grounded ?? true);
    d.update(DT);
  }
  return d.count;
}

describe('polvere', () => {
  it('si alza solo correndo', () => {
    expect(move(CONFIG.flock.runSpeed)).toBeGreaterThan(1);
    expect(move(CONFIG.flock.walkSpeed)).toBe(0);
    expect(move(CONFIG.flock.trotSpeed)).toBe(0);
  });

  it('non si alza in salto né a gioco in pausa', () => {
    expect(move(CONFIG.flock.runSpeed, { grounded: false })).toBe(0);
    expect(move(CONFIG.flock.runSpeed, { still: true })).toBe(0);
  });

  it('un riposizionamento non lascia una scia, e la polvere svanisce', () => {
    const d = new Dust(1);
    d.track(0, 0, 0, 0, 5, true);
    d.track(0, 30, 0, 0, 5, true);
    expect(d.count).toBe(0);
    for (let i = 1; i < 60; i++) d.track(0, 30 + i * 0.08, 0, 0, 5, true);
    expect(d.count).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) d.update(DT);
    expect(d.count).toBe(0);
  });
});

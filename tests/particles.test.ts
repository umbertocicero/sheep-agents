import { describe, expect, it } from 'vitest';
import * as blasts from '../src/render/blasts';
import { Fx } from '../src/render/fx';
import { Particles } from '../src/render/particles';

const DT = 1 / 60;
const from = { x: 0, y: 0.9, z: 0 };
const to = { x: 0, y: 0.8, z: 25 };

/** Quante particelle fa un effetto. */
function made(effect: (ps: Particles) => void): number {
  const ps = new Particles();
  effect(ps);
  return ps.count;
}

describe('particelle', () => {
  it('ogni effetto si vede e poi svanisce', () => {
    const all: ((ps: Particles) => void)[] = [
      (ps) => blasts.muzzle(ps, from, to, false),
      (ps) => blasts.trail(ps, from, to, false),
      (ps) => blasts.tufts(ps, to, 0, 1, 0xffffff),
      (ps) => blasts.chip(ps, to, 0, 1, 0xffffff),
      (ps) => blasts.splash(ps, to),
      (ps) => blasts.strike(ps, 0, 0, [from]),
      (ps) => blasts.explosion(ps, 0, 0),
      (ps) => blasts.confetti(ps, 0, 0, 20),
    ];
    for (const effect of all) {
      const ps = new Particles();
      effect(ps);
      expect(ps.count).toBeGreaterThan(0);
      expect(ps.mesh.visible).toBe(true);
      for (let t = 0; t < 6; t += DT) ps.update(DT);
      expect(ps.count).toBe(0);
      expect(ps.mesh.visible).toBe(false);
    }
  });

  it('il proprio sparo ne fa meno: la mira resta libera', () => {
    expect(made((ps) => blasts.muzzle(ps, from, to, true))).toBeLessThan(made((ps) => blasts.muzzle(ps, from, to, false)));
    const near = new Particles();
    blasts.trail(near, from, { x: 0, y: 0.9, z: 2 }, true);
    expect(near.count).toBe(1);
  });

  it('cambiando scena spariscono, anche quelle in arrivo', () => {
    const fx = new Fx();
    fx.shot(0, 0, 0, 0.8, 25, false, null);
    fx.lightning(5, 5);
    expect(fx.particles.count).toBeGreaterThan(50);
    fx.clear();
    expect(fx.particles.count).toBe(0);
  });

  it('una pioggia di fulmini non supera il massimo e ricicla le più vecchie', () => {
    const fx = new Fx();
    for (let i = 0; i < 60; i++) fx.lightning(i, 0);
    expect(fx.particles.count).toBeLessThanOrEqual(1400);
  });
});

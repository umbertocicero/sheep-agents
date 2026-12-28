import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import * as blasts from '../src/render/blasts';
import { Fx } from '../src/render/fx';
import { Boulders } from '../src/render/boulders';
import { MOUTH } from '../src/render/volcano';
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

describe('massi del vulcano', () => {
  const rock = (b: Boulders) => {
    const m = new THREE.Matrix4();
    (b.group.children[0] as THREE.InstancedMesh).getMatrixAt(0, m);
    return new THREE.Vector3().setFromMatrixPosition(m);
  };

  it('partono dal cratere e arrivano sulla pecora anche se intanto si è spostata, poi spariscono', () => {
    const b = new Boulders(new Particles());
    b.launch(3, 100, 2);
    b.update(100, () => ({ x: 0, z: 0 }));
    expect(rock(b).distanceTo(MOUTH)).toBeLessThan(0.1);
    for (let t = 100; t < 101.99; t += 0.05) b.update(t, () => ({ x: t - 100, z: 5 }));
    b.update(101.999, () => ({ x: 2, z: 5 }));
    expect(rock(b).distanceTo(new THREE.Vector3(2, 0.5, 5))).toBeLessThan(0.3);
    b.update(102.01, () => ({ x: 2, z: 5 }));
    expect((b.group.children[0] as THREE.InstancedMesh).count).toBe(0);
  });

  it('in pausa restano a mezz’aria e non lasciano altra scia', () => {
    const ps = new Particles();
    const b = new Boulders(ps);
    b.launch(0, 0, 2);
    b.update(1, () => ({ x: 0, z: 0 }));
    const [at, n] = [rock(b), ps.count];
    for (let i = 0; i < 20; i++) b.update(1, () => ({ x: 0, z: 0 }));
    expect(rock(b)).toEqual(at);
    expect(ps.count).toBe(n);
  });
});

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { DogRenderer } from '../src/render/dogRenderer';
import { SheepRenderer } from '../src/render/sheepRenderer';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

/** Quanto cambia al massimo una matrice in un secondo di disegno. */
function motion(read: () => ArrayLike<number>, frame: () => void): number {
  const first = Array.from(read());
  let most = 0;
  for (let i = 0; i < 60; i++) {
    frame();
    const m = read();
    for (let k = 0; k < first.length; k++) most = Math.max(most, Math.abs(m[k] - first[k]));
  }
  return most;
}

describe('partita ferma (pausa e risultati)', () => {
  it('chi correva ferma le zampe, resta solo un respiro della testa, e poi riparte', () => {
    const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
    for (const s of sim.sheep) Object.assign(s, { vx: 3, vz: 0, grazing: false });
    const r = new SheepRenderer(sim.sheep.length);
    const mesh = (name: 'legs' | 'head') => () => (r as unknown as Record<string, THREE.InstancedMesh>)[name].instanceMatrix.array;
    const play = (): void => r.update(sim, 1, 1 / 60, -1);
    const still = (): void => r.update(sim, 1, 1 / 60, -1, undefined, true);
    for (let i = 0; i < 30; i++) play();
    expect(motion(mesh('legs'), play)).toBeGreaterThan(0.3);
    for (let i = 0; i < 60; i++) still();
    expect(motion(mesh('legs'), still)).toBeLessThan(0.01);
    const head = motion(mesh('head'), still);
    expect(head).toBeGreaterThan(0.005);
    expect(head).toBeLessThan(0.08);
    for (let i = 0; i < 30; i++) play();
    expect(motion(mesh('legs'), play)).toBeGreaterThan(0.3);
    r.dispose();
  });

  it('anche il cane ferma le zampe', () => {
    const r = new DogRenderer();
    const dog = { x: 0, z: 0, px: 0, pz: 0, yaw: 0, pyaw: 0, vx: 5, vz: 0, alive: true, deathTime: -1, barkAt: -99, barks: 3 };
    const legs = (): number[] => [r.rig.armL, r.rig.armR, r.rig.thighL, r.rig.thighR].map((l) => l.rotation.x);
    for (let i = 0; i < 30; i++) r.update(dog, 1, 1, 1 / 60);
    expect(motion(legs, () => r.update(dog, 1, 1, 1 / 60))).toBeGreaterThan(0.3);
    for (let i = 0; i < 60; i++) r.update(dog, 1, 1, 1 / 60, true);
    expect(motion(legs, () => r.update(dog, 1, 1, 1 / 60, true))).toBeLessThan(0.01);
  });
});

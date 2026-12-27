import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import type { GameMode } from '../src/sim/modes/gameMode';
import { Simulation } from '../src/sim/simulation';

const flockOnly: GameMode = { id: 'flock', name: 'Solo gregge', duration: 999, assignRoles: () => {}, evaluate: () => null };

describe('calca al fienile', () => {
  it('col tuono il gregge arriva al fienile senza compenetrarsi né restare bloccato', () => {
    const cfg = cloneConfig();
    const sim = new Simulation({ seed: 4242, config: cfg, mode: flockOnly, scheduledEvents: false });
    for (const s of sim.sheep) s.dumb = false;

    const r = cfg.flock.radius;
    const barn = sim.world.barnFront;
    const near = (d: number) => sim.sheep.filter((s) => Math.hypot(s.x - barn.x, s.z - barn.z) < d).length;
    let maxOverlap = 0;
    let crowdSamples = 0;

    for (let wave = 0; wave < 3; wave++) {
      // Ogni ondata parte dal lato opposto del recinto.
      sim.sheep.forEach((s, i) => {
        s.x = s.px = -26 + (i % 10) * 1.3;
        s.z = s.pz = 5 + Math.floor(i / 10) * 1.3;
        sim.world.resolveCircle(s, r);
      });
      for (let i = 0; i < 30; i++) sim.step([]);
      sim.triggerPanic('thunder');
      sim.panic!.end = sim.time + 12;
      for (let i = 0; i < 30 * 12; i++) {
        sim.step([]);
        if (near(4) >= 6) crowdSamples++;
        for (let a = 0; a < sim.sheep.length; a++) {
          for (let b = a + 1; b < sim.sheep.length; b++) {
            const d = Math.hypot(sim.sheep[a].x - sim.sheep[b].x, sim.sheep[a].z - sim.sheep[b].z);
            maxOverlap = Math.max(maxOverlap, 2 * r - d);
          }
        }
      }
      // Quasi tutte arrivano: nessun gruppo resta incastrato per strada.
      expect(near(cfg.panic.barnHuddleRadius + 3)).toBeGreaterThan(sim.sheep.length * 0.9);
    }

    // Non si attraversano: compenetrazione residua minima.
    expect(maxOverlap).toBeLessThan(r * 0.5);
    // C'è davvero calca davanti al portone.
    expect(crowdSamples).toBeGreaterThan(30);
  });
});

describe('fienile', () => {
  it('chiude l\'angolo: nessuna pecora può stare dietro', () => {
    const w = new Simulation({ seed: 1, config: cloneConfig(), mode: flockOnly, scheduledEvents: false }).world;
    const barn = w.boxes.find((b) => b.kind === 'barn')!;
    const r = w.sheepRadius;
    for (let x = barn.minX; x <= w.halfW; x += 0.25) {
      for (let z = -w.halfD; z <= barn.maxZ; z += 0.25) {
        const p = { x, z };
        for (let i = 0; i < 3; i++) w.resolveCircle(p, r);
        expect(p.x <= barn.minX - r + 1e-6 || p.z >= barn.maxZ + r - 1e-6).toBe(true);
        expect(Math.abs(p.x) <= w.halfW - r + 1e-6 && Math.abs(p.z) <= w.halfD - r + 1e-6).toBe(true);
      }
    }
  });
});

describe('recinto unico', () => {
  it('nessuna barriera divide il prato e nessuno ne esce', () => {
    const sim = new Simulation({ seed: 7, config: cloneConfig(), mode: flockOnly, scheduledEvents: false });
    const w = sim.world;
    // Lungo tutta la vecchia recinzione si passa, tranne dove c'è un oggetto.
    const solids = [...w.boxes, ...w.trees.map((t) => ({ minX: t.x - t.r, maxX: t.x + t.r, minZ: t.z - t.r, maxZ: t.z + t.r }))];
    for (let z = -w.halfD + 1; z <= w.halfD - 1; z += 0.5) {
      if (solids.some((b) => b.minX < 1 && b.maxX > -1 && b.minZ < z + 1 && b.maxZ > z - 1)) continue;
      expect(w.resolveCircle({ x: 0, z }, w.sheepRadius)).toBe(false);
    }
    for (const kind of ['bark', 'shot', 'thunder'] as const) {
      sim.triggerPanic(kind);
      for (let i = 0; i < 30 * 8; i++) sim.step([]);
      for (const s of sim.sheep) {
        expect(Math.abs(s.x)).toBeLessThanOrEqual(w.halfW);
        expect(Math.abs(s.z)).toBeLessThanOrEqual(w.halfD);
      }
    }
  });
});

describe('dopo la calca', () => {
  it('passato lo spavento le pecore si distanziano da sole, senza isolarsi', () => {
    const sim = new Simulation({ seed: 11, config: cloneConfig(), mode: flockOnly, scheduledEvents: false });
    const near = (d: number) => sim.sheep.map((s) => sim.sheep.filter((o) => o !== s && Math.hypot(o.x - s.x, o.z - s.z) < d).length);
    const crowded = () => near(2.5).filter((n) => n >= 5).length;
    sim.triggerPanic('bark');
    do sim.step([]);
    while (sim.sheep.some((s) => s.inPanic) || sim.time < sim.panic!.end);
    const before = crowded();
    expect(before).toBeGreaterThan(25);
    for (let i = 0; i < 30 * 30; i++) sim.step([]);
    expect(crowded()).toBeLessThan(before / 2);
    expect(near(6).filter((n) => n === 0).length).toBeLessThanOrEqual(2);
  });
});

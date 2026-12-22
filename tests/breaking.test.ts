import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import type { GameMode } from '../src/sim/modes/gameMode';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand, type SimEvent } from '../src/sim/types';
import { World, type Prop } from '../src/sim/world';

const cfg = cloneConfig();
const flockOnly: GameMode = { id: 'flock', name: 'Solo gregge', duration: 999, assignRoles: () => {}, evaluate: () => null };

const center = (p: Prop) => {
  if (p.box) return { x: (p.box.minX + p.box.maxX) / 2, z: (p.box.minZ + p.box.maxZ) / 2 };
  if (p.tree) return { x: p.tree.x, z: p.tree.z };
  return { x: (p.panel!.ax + p.panel!.bx) / 2, z: (p.panel!.az + p.panel!.bz) / 2 };
};

const wreck = (w: World): void => {
  for (const p of w.props) w.setHits(p.id, 99);
};

describe('oggetti che si rompono', () => {
  it('ogni oggetto e ogni tratto di recinto si può colpire da qualche parte', () => {
    const w = new World(cfg);
    for (const p of w.props) {
      const c = center(p);
      let hit = false;
      for (let i = 0; i < 32 && !hit; i++) {
        const a = (i / 32) * Math.PI * 2;
        const from = { x: c.x + Math.sin(a) * 4, z: c.z + Math.cos(a) * 4 };
        if (w.resolveCircle({ ...from }, cfg.flock.radius)) continue;
        hit = w.shotHit(from.x, from.z, -Math.sin(a), -Math.cos(a), 35).prop === p;
      }
      expect(hit, `${p.kind} ${p.id}`).toBe(true);
    }
  });

  it('distrutto, un oggetto non copre più: la balla sparisce, il trattore resta d\'intralcio', () => {
    const w = new World(cfg);
    for (const p of w.props.filter((q) => !q.panel)) {
      const c = center(p);
      const across = () => w.rayBlock(c.x, c.z - 2.5, c.x, c.z + 2.5);
      w.setHits(p.id, 1);
      expect(w.stage(p)).toBe(1);
      expect(across()).toBeLessThan(1);
      w.setHits(p.id, cfg.breaking[p.kind]);
      expect(w.stage(p)).toBe(2);
      expect(across(), p.kind).toBe(1);
      expect(w.resolveCircle({ ...c }, 0.55), p.kind).toBe(p.kind !== 'bale' && p.kind !== 'wood');
      w.setHits(p.id, 1);
      expect(w.stage(p), 'i danni non si riparano').toBe(2);
    }
  });

  it('uno sparo a vuoto rompe ciò che trova; poi i colpi passano dal buco', () => {
    const sim = new Simulation({ seed: 4, config: cloneConfig(), mode: new ClassicMode(240, 0), scheduledEvents: false });
    sim.mode.evaluate = () => null;
    const p = sim.player!;
    for (const s of sim.sheep) if (s !== p) s.alive = false;
    Object.assign(p, { x: -6, z: -18, yaw: Math.PI });
    const cmd = { ...emptyCommand(p.id, Math.PI), aim: true };
    const shoot = (): SimEvent[] => {
      for (let i = 0; i < 30; i++) sim.step([cmd]);
      return sim.step([{ ...cmd, fire: true }]);
    };
    const first = shoot();
    const d = first.find((e) => e.type === 'damage');
    expect(d).toMatchObject({ hits: 1, dz: -1 });
    expect(sim.world.props[(d as { prop: number }).prop].kind).toBe('fence');
    const second = shoot();
    expect(second.some((e) => e.type === 'damage')).toBe(false);
    expect((second.find((e) => e.type === 'shot') as { tz: number }).tz).toBeLessThan(-40);
  });

  it('una pecora colpita ferma il colpo: dietro non si rompe nulla', () => {
    const sim = new Simulation({ seed: 4, config: cloneConfig(), mode: new ClassicMode(240, 0), scheduledEvents: false });
    sim.mode.evaluate = () => null;
    const p = sim.player!;
    const other = sim.sheep.find((s) => s !== p)!;
    for (const s of sim.sheep) if (s !== p && s !== other) s.alive = false;
    Object.assign(p, { x: -6, z: -14, yaw: Math.PI });
    const cmd = { ...emptyCommand(p.id, Math.PI), aim: true };
    for (let i = 0; i < 30; i++) sim.step([cmd]);
    Object.assign(other, { x: -6, z: -18, vx: 0, vz: 0 });
    const e = sim.step([{ ...cmd, fire: true }]);
    expect(e.some((x) => x.type === 'eliminated')).toBe(true);
    expect(e.some((x) => x.type === 'damage')).toBe(false);
  });

  it('col recinto a pezzi nessuna pecora esce, nemmeno nel panico', () => {
    for (let seed = 1; seed <= 3; seed++) {
      const sim = new Simulation({ seed, config: cloneConfig(), mode: flockOnly, scheduledEvents: false });
      wreck(sim.world);
      const { halfW, halfD } = sim.world;
      const r = cfg.flock.radius - 1e-6;
      for (const kind of ['shot', 'gate', 'bark', 'thunder', 'bucket'] as const) {
        sim.triggerPanic(kind, 0, 0);
        for (let i = 0; i < 30 * 8; i++) {
          sim.step([]);
          for (const s of sim.sheep) {
            expect(Math.abs(s.x)).toBeLessThanOrEqual(halfW - r);
            expect(Math.abs(s.z)).toBeLessThanOrEqual(halfD - r);
          }
        }
      }
    }
  });

  it('un agente che corre e salta contro il recinto rotto resta dentro', () => {
    const sim = new Simulation({ seed: 4, config: cloneConfig(), mode: new ClassicMode(240, 0), scheduledEvents: false });
    sim.mode.evaluate = () => null;
    wreck(sim.world);
    const p = sim.player!;
    for (const s of sim.sheep) if (s !== p) s.alive = false;
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7]]) {
      Object.assign(p, { x: x * 20, z: z * 12, vx: 0, vz: 0 });
      for (let i = 0; i < 200; i++) {
        sim.step([{ ...emptyCommand(p.id), moveX: x, moveZ: z, run: true, jump: i % 5 === 0 }]);
        expect(Math.abs(p.x)).toBeLessThan(sim.world.halfW);
        expect(Math.abs(p.z)).toBeLessThan(sim.world.halfD);
      }
    }
  });
});

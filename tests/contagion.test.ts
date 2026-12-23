import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { newPanicMemory, panicDesire } from '../src/sim/behavior';
import { LateWatch, followHeading } from '../src/sim/contagion';
import type { GameMode } from '../src/sim/modes/gameMode';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';
import type { PanicKind } from '../src/sim/types';

const flockOnly = { assignRoles() {}, evaluate: () => null } as unknown as GameMode;

function flock(seed: number, smart = true): Simulation {
  const sim = new Simulation({ seed, config: cloneConfig(), mode: flockOnly, scheduledEvents: false });
  if (smart) for (const s of sim.sheep) s.dumb = false;
  return sim;
}

/** Tiene in vita solo tante pecore quanti sono i punti, ferme lì. */
function place(sim: Simulation, pts: [number, number][]): Sheep[] {
  sim.sheep.forEach((s, i) => {
    if (i < pts.length) Object.assign(s, { x: pts[i][0], z: pts[i][1], vx: 0, vz: 0 });
    else s.alive = false;
  });
  return sim.sheep.slice(0, pts.length);
}

/** Quando ogni pecora ha cominciato a scappare, in secondi dallo spavento. */
function reactions(sim: Simulation, kind: PanicKind, x?: number, z?: number): Map<Sheep, number> {
  const ev = sim.triggerPanic(kind, x, z);
  const at = new Map<Sheep, number>();
  while (sim.time < ev.end) {
    sim.step([]);
    for (const s of sim.sheep) if (s.alive && s.panicEv === ev && !at.has(s)) at.set(s, s.panicFrom - ev.start);
  }
  return at;
}

const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

describe('panico che si propaga', () => {
  it('parte da chi è vicino allo sparo e arriva dopo alle lontane, tutte però reagiscono', () => {
    const near: number[] = [];
    const far: number[] = [];
    for (let seed = 1; seed <= 8; seed++) {
      const sim = flock(seed);
      const { x, z } = sim.sheep[seed];
      const dist = new Map(sim.sheep.map((s) => [s, Math.hypot(s.x - x, s.z - z)]));
      const at = reactions(sim, 'shot', x, z);
      expect(at.size).toBe(sim.sheep.length);
      for (const [s, t] of at) {
        // La più tarda vede partire una vicina un attimo prima di muoversi da sola.
        expect(t).toBeLessThan(sim.cfg.panic.aloneMax + sim.cfg.panic.copyMax);
        if (dist.get(s)! < sim.cfg.panic.directRadius) near.push(t);
        else if (dist.get(s)! > 12) far.push(t);
      }
    }
    expect(Math.max(...near)).toBeLessThan(0.95);
    expect(mean(far)).toBeGreaterThan(mean(near) + 0.7);
  });

  it('abbaio, tuono e sparo da fuori partono da poche pecore', () => {
    for (const kind of ['bark', 'thunder', 'shot'] as const) {
      const sim = flock(3);
      sim.triggerPanic(kind);
      const first = sim.sheep.filter((s) => s.panicNext).length;
      expect(first, kind).toBeGreaterThanOrEqual(sim.cfg.panic.directMin);
      expect(first, kind).toBeLessThan(20);
    }
  });

  it('passa lungo una fila, e chi non ha vicine scappa da sola più tardi', () => {
    const sim = flock(5);
    sim.cfg.panic.directMin = 1;
    const row = place(sim, [[-20, 6], [-12, 6], [-8.5, 6], [20, 6]]);
    const at = reactions(sim, 'shot', -24, 6);
    const t = row.map((s) => at.get(s)!);
    expect(t[0]).toBeLessThan(0.95);
    expect(t[1]).toBeGreaterThan(t[0]);
    expect(t[2]).toBeGreaterThan(t[1]);
    expect(t[3]).toBeGreaterThanOrEqual(sim.cfg.panic.aloneMin - 0.1);
  });

  it('le tonte restano lente', () => {
    const sim = flock(3, false);
    for (const s of sim.sheep) s.dumb = s.id % 2 === 0;
    let ignored = 0;
    const at = reactions(sim, 'thunder');
    for (const s of sim.sheep) {
      if (!at.has(s)) ignored++;
      else if (s.dumb) expect(at.get(s)!).toBeGreaterThanOrEqual(sim.cfg.panic.dumbDelayMin);
    }
    expect(ignored).toBeGreaterThan(0);
    expect(ignored).toBeLessThan(25);
  });

  it('un secondo spavento durante il primo: nessuna si ferma e il gregge si divide', () => {
    const sim = flock(2);
    const a = sim.triggerPanic('shot', -15, 1);
    for (let i = 0; i < 45; i++) sim.step([]);
    const b = sim.triggerPanic('shot', 10, 1);
    let split = false;
    const running = new Set(sim.sheep.filter((s) => s.inPanic));
    while (sim.time < Math.min(a.end, b.end)) {
      sim.step([]);
      for (const s of running) expect(s.inPanic).toBe(true);
      if (sim.sheep.some((s) => s.panicEv === a) && sim.sheep.some((s) => s.panicEv === b)) split = true;
    }
    expect(split).toBe(true);
    // Chi era più vicina al primo sparo resta su quello, le altre seguono il secondo.
    expect(sim.sheep.every((s) => s.panicEv === a || s.panicEv === b)).toBe(true);
    expect(sim.sheep.filter((s) => s.panicEv === b).length).toBeGreaterThan(5);
  });

  it('chi imita corre come le vicine, ma mai incontro allo sparo', () => {
    const cfg = cloneConfig();
    const sim = flock(1);
    const self = { x: 0, z: 6 };
    const ev = { x: -10, z: 6 };
    const run = (heading: { x: number; z: number }) => {
      const mem = newPanicMemory(new Rng(1), cfg);
      followHeading(mem, ev, self, heading, 0, new Rng(1), cfg);
      return panicDesire('shot', ev, self, 0, sim.world, null, mem, new Rng(1), cfg);
    };
    expect(run({ x: 1, z: 1 }).vz).toBeGreaterThan(1.5);
    expect(run({ x: 1, z: -1 }).vz).toBeLessThan(-1.5);
    expect(run({ x: -1, z: 0.1 }).vx).toBeGreaterThan(0);
  });

  it('il ritardo si conta da quando il panico arriva, non dallo sparo', () => {
    const late = new LateWatch(cloneConfig());
    const me = { id: 0, x: 0, z: 0, vx: 0, vz: 0, alive: true };
    const near = { id: 1, x: 2, z: 0, vx: 0, vz: 0, alive: true };
    late.heard('shot', -20, 0, 10);
    expect(late.overdue(11.8, me, [me, near])).toBe(false);
    near.vx = 4;
    expect(late.overdue(12, me, [me, near])).toBe(false);
    expect(late.overdue(13.2, me, [me, near])).toBe(false);
    expect(late.overdue(13.5, me, [me, near])).toBe(true);
    // Accanto allo sparo invece non ci sono scuse.
    late.heard('shot', 1, 0, 20);
    near.vx = 0;
    expect(late.overdue(21.4, me, [me, near])).toBe(true);
  });

  it('un bot lontano dallo sparo aspetta di veder correre le vicine', () => {
    const cfg = cloneConfig();
    const level = { ...cfg.bots.difficulty.hard, ignoreChance: 0, wrongReactChance: 0 };
    const start = (runAt: number): number => {
      const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
      sim.mode.evaluate = () => null;
      const w = sim.sheep.find((s) => s.role === 'bot')!;
      const mate = sim.sheep.find((s) => s.role === 'normal')!;
      for (const s of sim.sheep) if (s !== w && s !== mate) s.alive = false;
      const bot = new BotBrain(w.id, level, new Rng(1), cfg, sim.world);
      sim.triggerPanic('shot');
      sim.step([]);
      const view = sim.botView(w.id);
      for (const h of view.heard) Object.assign(h, { x: -40, z: 0 });
      for (let t = 0; t < 4; t += sim.dt) {
        const v = { ...view, now: sim.time + t, heard: t === 0 ? view.heard : [] };
        Object.assign(v.self, { x: 0, z: 6 });
        v.visible = [{ ...sim.toPublic(mate), x: 2, z: 6, vx: t > runAt ? 4 : 0 }];
        if (bot.think(v, sim.dt).run) return t;
      }
      return Infinity;
    };
    expect(start(1)).toBeGreaterThan(1.2);
    expect(start(1)).toBeLessThan(2.05);
    expect(start(99)).toBeGreaterThanOrEqual(cfg.panic.aloneMin - 0.1);
  });
});

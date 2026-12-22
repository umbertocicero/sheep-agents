import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { dancePose } from '../src/render/dancePose';
import { lerpDance } from '../src/sim/dance';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand, type Command } from '../src/sim/types';

function setup() {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 0), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const p = sim.player!;
  for (const s of sim.sheep) if (s !== p) s.alive = false;
  Object.assign(p, { x: -25, z: 0, yaw: Math.PI / 2 });
  const run = (ticks: number, c: Partial<Command> = {}): void => {
    for (let i = 0; i < ticks; i++) sim.step([{ ...emptyCommand(p.id, Math.PI / 2), ...c }]);
  };
  return { cfg, sim, p, run };
}

describe('balletto', () => {
  it('dura quanto previsto e poi finisce da solo', () => {
    const { cfg, sim, p, run } = setup();
    run(1, { dance: true });
    let ticks = 0;
    let top = 0;
    while (p.dance > 0 && ticks < 300) {
      top = Math.max(top, p.dance);
      run(1);
      ticks++;
    }
    expect(Math.abs(ticks * sim.dt - cfg.dance.duration)).toBeLessThan(0.1);
    expect(top).toBeGreaterThan(0.95);
  });

  it('si balla anche al passo; ripremere, correre, brucare, saltare e mirare lo interrompono', () => {
    const { p, run } = setup();
    run(1, { dance: true });
    run(20, { moveX: 1 });
    expect(p.dance).toBeGreaterThan(0.1);
    for (const stop of [{ dance: true }, { run: true }, { graze: true }, { jump: true }, { aim: true }]) {
      run(120);
      run(1, { dance: true });
      run(5);
      expect(p.dance).toBeGreaterThan(0);
      run(1, stop);
      expect(p.dance).toBe(0);
    }
  });

  it('le pecore vere non ballano mai', () => {
    const sim = new Simulation({ seed: 9, mode: { id: 't', name: 't', duration: 1e9, assignRoles: () => undefined, evaluate: () => null }, scheduledEvents: false });
    for (let i = 0; i < 30 * 30; i++) {
      sim.step(sim.sheep.map((s) => ({ ...emptyCommand(s.id), dance: true })));
      expect(sim.sheep.some((s) => s.dance > 0)).toBe(false);
    }
  });

  it('un bot che vede ballare qualcuno si insospettisce', () => {
    const suspicion = (dance: boolean): number => {
      const { cfg, sim, p } = setup();
      const w = sim.sheep.find((s) => s !== p)!;
      Object.assign(w, { alive: true, x: -20, z: 0, yaw: -Math.PI / 2 });
      const bot = new BotBrain(w.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world);
      for (let i = 0; i < 30; i++) {
        bot.think(sim.botView(w.id), sim.dt);
        sim.step([{ ...emptyCommand(p.id), dance: dance && i === 2 }]);
      }
      return bot.suspicionOf(p.id);
    };
    expect(suspicion(true)).toBeGreaterThan(suspicion(false) + 10);
  });

  it('i passi partono e finiscono in piedi sulle quattro zampe, senza scatti', () => {
    for (const at of [0, 1]) {
      const d = dancePose(at);
      for (const v of [d.yaw, d.roll, d.hop, d.rear, d.nod, ...d.legs]) expect(Math.abs(v)).toBeLessThan(1e-6);
    }
    for (let i = 1; i <= 400; i++) {
      const a = dancePose((i - 1) / 400);
      const b = dancePose(i / 400);
      expect(Math.abs(Math.sin((b.yaw - a.yaw) / 2))).toBeLessThan(0.06);
      expect(Math.abs(b.roll - a.roll)).toBeLessThan(0.06);
      expect(Math.abs(b.rear - a.rear)).toBeLessThan(0.1);
    }
    expect(lerpDance(0.9, 0, 0.5)).toBe(0.9);
  });
});

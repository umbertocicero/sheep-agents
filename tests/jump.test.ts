import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { lerpPhase } from '../src/sim/jump';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand, type Command, type SimEvent } from '../src/sim/types';

function setup() {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 0), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const p = sim.player!;
  for (const s of sim.sheep) if (s !== p) s.alive = false;
  Object.assign(p, { x: -25, z: 0, yaw: Math.PI / 2 });
  const events: SimEvent[] = [];
  const run = (ticks: number, c: Partial<Command> = {}): void => {
    for (let i = 0; i < ticks; i++) events.push(...sim.step([{ ...emptyCommand(p.id, Math.PI / 2), ...c }]));
  };
  return { cfg, sim, p, run, events };
}

describe('salto', () => {
  it('da fermi si salta sul posto e si atterra in piedi', () => {
    const { p, run, events } = setup();
    run(1, { jump: true });
    let top = 0;
    for (let i = 0; i < 40; i++) {
      run(1);
      top = Math.max(top, p.jump);
    }
    expect(top).toBeGreaterThan(0.8);
    expect(top).toBeLessThanOrEqual(1);
    expect(Math.abs(p.x + 25)).toBeLessThan(0.01);
    expect(events).toContainEqual(expect.objectContaining({ type: 'land', roll: false }));
  });

  it('in corsa si atterra rotolando, senza poter cambiare direzione', () => {
    const { cfg, p, run, events } = setup();
    run(30, { moveX: 1, run: true });
    run(1, { moveX: 1, run: true, jump: true });
    const x = p.x;
    const phases: number[] = [];
    for (let i = 0; i < 28; i++) {
      run(1, { moveX: -1, run: true });
      phases.push(p.jump);
    }
    expect(Math.max(...phases)).toBeGreaterThan(1.8);
    expect(p.x - x).toBeGreaterThan(cfg.flock.runSpeed * 0.8);
    expect(events).toContainEqual(expect.objectContaining({ type: 'land', roll: true }));
    run(30, { moveX: -1, run: true });
    expect(p.jump).toBe(0);
    expect(p.vx).toBeLessThan(-3);
  });

  it('non si salta di nuovo in aria, né mentre si mira; in salto non si mira', () => {
    const { p, run, events } = setup();
    run(20, { jump: true });
    expect(events.filter((e) => e.type === 'jump').length).toBe(1);
    run(30);
    run(5, { aim: true, jump: true });
    expect(events.filter((e) => e.type === 'jump').length).toBe(1);
    run(20);
    run(1, { jump: true });
    run(5, { aim: true });
    expect(p.agent!.aimT).toBe(0);
  });

  it('le pecore vere non saltano mai, nemmeno nel panico', () => {
    const sim = new Simulation({ seed: 9, mode: { id: 't', name: 't', duration: 1e9, assignRoles: () => undefined, evaluate: () => null }, scheduledEvents: false });
    for (let i = 0; i < 30 * 60; i++) {
      if (i % 450 === 0) sim.triggerPanic('bark');
      expect(sim.step([]).some((e) => e.type === 'jump')).toBe(false);
    }
  });

  it('un bot che vede saltare qualcuno si insospettisce', () => {
    const { cfg, sim, p } = setup();
    const w = sim.sheep.find((s) => s !== p)!;
    Object.assign(w, { alive: true, x: -20, z: 0, yaw: -Math.PI / 2 });
    const suspicion = (jump: boolean): number => {
      const bot = new BotBrain(w.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world);
      for (let i = 0; i < 30; i++) {
        bot.think(sim.botView(w.id), sim.dt);
        sim.step([{ ...emptyCommand(p.id), jump: jump && i === 2, graze: true }]);
      }
      return bot.suspicionOf(p.id);
    };
    expect(suspicion(true)).toBeGreaterThan(suspicion(false) + 10);
  });

  it('la fase interpolata arriva in fondo al salto invece di tornare indietro', () => {
    expect(lerpPhase(0.9, 0, 0.5)).toBeCloseTo(0.95);
    expect(lerpPhase(1.8, 0, 1)).toBe(2);
    expect(lerpPhase(0.9, 1.1, 0.5)).toBeCloseTo(1);
  });
});

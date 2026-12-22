import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { Trigger } from '../src/game/trigger';
import { ClassicMode } from '../src/sim/modes/classic';
import { traceShot } from '../src/sim/shot';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';
import { World } from '../src/sim/world';

const cfg = cloneConfig();
const world = new World(cfg);

describe('chi viene colpito', () => {
  const me = { id: 0, x: -20, z: -5, alive: true };
  const near = { id: 1, x: -19.5, z: -2, alive: true };
  const far = { id: 2, x: -20, z: 2, alive: true };

  it('è la prima pecora sulla traiettoria, non quella mirata', () => {
    expect(traceShot(me, 0, [me, far, near], world, cfg).hitId).toBe(1);
    expect(traceShot(me, 0, [me, far, { ...near, alive: false }], world, cfg).hitId).toBe(2);
    expect(traceShot(me, Math.PI / 2, [me, far, near], world, cfg).hitId).toBeNull();
  });

  it('la previsione coincide col colpo vero, in mezzo al gregge', () => {
    let hits = 0;
    for (let i = 0; i < 40; i++) {
      const sim = new Simulation({ seed: 100 + i, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
      const p = sim.player!;
      const yaw = i * 0.7;
      const aim = { ...emptyCommand(p.id, yaw), aim: true, aimYaw: yaw };
      for (let k = 0; k < 20; k++) sim.step([aim]);
      const expected = traceShot(p, yaw, sim.sheep, sim.world, sim.cfg).hitId;
      const shot = sim.step([{ ...aim, fire: true }]).find((e) => e.type === 'shot');
      expect(shot).toMatchObject({ hitId: expected });
      if (expected !== null) hits++;
    }
    expect(hits).toBeGreaterThan(5);
  });
});

describe('mira a terra', () => {
  const shoot = (aimDist?: number) => {
    const sim = new Simulation({ seed: 4, config: cloneConfig(), mode: new ClassicMode(240, 0), scheduledEvents: false });
    sim.mode.evaluate = () => null;
    const p = sim.player!;
    const other = sim.sheep.find((s) => s !== p)!;
    for (const s of sim.sheep) if (s !== p && s !== other) s.alive = false;
    const place = () => {
      Object.assign(p, { x: -20, z: -5 });
      Object.assign(other, { x: -20, z: 1 });
    };
    const aim = { ...emptyCommand(p.id, 0), aim: true, aimDist };
    for (let k = 0; k < 20; k++) sim.step([aim]);
    place();
    const shot = sim.step([{ ...aim, fire: true }]).find((e) => e.type === 'shot') as { tz: number; hitId: number | null; ground?: boolean };
    return { shot, other: other.id };
  };

  it('il colpo si ferma dove punta il mirino e non prende chi sta dietro', () => {
    const { shot } = shoot(3);
    expect(shot).toMatchObject({ hitId: null, ground: true });
    expect(shot.tz).toBeCloseTo(-2, 1);
  });

  it('chi sta in mezzo viene colpito lo stesso', () => {
    for (const d of [9, undefined]) {
      const { shot, other } = shoot(d);
      expect(shot).toMatchObject({ hitId: other, ground: false });
    }
  });
});

describe('grilletto', () => {
  it('ricorda il tocco fatto durante l\'estrazione e spara una volta sola', () => {
    const t = new Trigger();
    expect(t.tick(true, true, false)).toBe(false);
    expect(t.tick(false, true, false)).toBe(false);
    expect(t.queued).toBe(true);
    expect(t.tick(false, true, true)).toBe(true);
    expect(t.tick(false, true, true)).toBe(false);
  });

  it('abbassare la mira annulla il colpo in attesa', () => {
    const t = new Trigger();
    t.tick(true, true, false);
    t.tick(false, false, false);
    expect(t.tick(false, true, true)).toBe(false);
  });

  it('senza mira non spara', () => {
    expect(new Trigger().tick(true, false, true)).toBe(false);
  });
});

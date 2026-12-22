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

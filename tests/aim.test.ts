import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { Trigger } from '../src/game/trigger';
import { ClassicMode } from '../src/sim/modes/classic';
import { traceShot } from '../src/sim/shot';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';
import { MUZZLE, World } from '../src/sim/world';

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
      const aimSlope = ((i % 5) - 3) * 0.06;
      const aim = { ...emptyCommand(p.id, yaw), aim: true, aimYaw: yaw, aimSlope };
      for (let k = 0; k < 20; k++) sim.step([aim]);
      const expected = traceShot(p, yaw, sim.sheep, sim.world, sim.cfg, aimSlope).hitId;
      const shot = sim.step([{ ...aim, fire: true }]).find((e) => e.type === 'shot');
      expect(shot).toMatchObject({ hitId: expected });
      if (expected !== null) hits++;
    }
    expect(hits).toBeGreaterThan(5);
  });
});

describe('colpi in alto e in basso', () => {
  const at = { id: 0, x: -20, z: -5, alive: true };
  const sheep = { id: 1, x: -20, z: 1, alive: true };
  const shot = (slope: number, targets = [at, sheep]) => traceShot(at, 0, targets, world, cfg, slope);
  const free = new World(cfg);

  it('mirando a terra il colpo si ferma lì e non prende chi sta dietro', () => {
    const s = shot(-MUZZLE / 3);
    expect(s).toMatchObject({ hitId: null, prop: null });
    expect(s.dist).toBeCloseTo(3);
    expect(s.y).toBeCloseTo(0);
  });

  it('prende chi sta in mezzo, ma passa sopra se si mira in alto', () => {
    expect(shot(0).hitId).toBe(1);
    expect(shot(-MUZZLE / 9).hitId).toBe(1);
    expect(shot(0.3).hitId).toBeNull();
  });

  it('sopra la staccionata esce dal prato, più in basso la rompe', () => {
    const from = { id: 0, x: -6, z: 17, alive: true };
    const fence = (slope: number) => traceShot({ ...from, x: 10 }, 0, [], free, cfg, slope);
    expect(fence(0).prop?.kind).toBe('fence');
    expect(fence(0.2)).toMatchObject({ prop: null, dist: cfg.agent.range });
    expect(fence(-1)).toMatchObject({ prop: null });
  });

  it('ogni oggetto si prende alla sua altezza e si scavalca più in alto', () => {
    for (const b of free.boxes) {
      const z = (b.minZ + b.maxZ) / 2;
      const hit = (y: number) => free.shotHit(b.minX - 1, z, 1, 0, 1.5, y).dist;
      expect(hit(b.height - 0.1)).toBeCloseTo(1);
      expect(hit(b.height + 0.1)).toBe(1.5);
      // Dall'alto si colpisce il tetto.
      expect(free.shotHit(b.minX - 1, z, 1, 0, 3, b.height + 1.2, -1).dist).toBeCloseTo(1.2);
    }
  });

  it('di un albero si colpiscono tronco e chioma, non l\'aria attorno', () => {
    const bare = new World(cfg);
    bare.boxes.length = 0;
    for (const t of bare.trees) {
      const s = t.scale;
      const prop = (y: number, aside = 0) => bare.shotHit(t.x - 5, t.z + aside, 1, 0, 9, y).prop?.tree;
      expect(prop(1)).toBe(t);
      expect(prop(3.3 * s)).toBe(t);
      expect(prop(7 * s)).toBeUndefined();
      expect(prop(1, 1.2 * s)).not.toBe(t);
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

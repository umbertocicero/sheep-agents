import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { Trigger } from '../src/game/trigger';
import { ClassicMode } from '../src/sim/modes/classic';
import { shotOrigin, traceShot } from '../src/sim/shot';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';
import { MUZZLE, World } from '../src/sim/world';

const cfg = cloneConfig();
const world = new World(cfg);
type At = { id: number; x: number; z: number; alive: boolean };
/** Colpo dalla zampa, come quello dei bot. */
const fromPaw = (s: At, yaw: number, targets: At[], slope = 0, w = world) => traceShot(s.id, shotOrigin(s), yaw, targets, w, cfg, slope);

describe('chi viene colpito', () => {
  const me = { id: 0, x: -20, z: -5, alive: true };
  const near = { id: 1, x: -19.5, z: -2, alive: true };
  const far = { id: 2, x: -20, z: 2, alive: true };

  it('è la prima pecora sulla traiettoria, non quella mirata', () => {
    expect(fromPaw(me, 0, [me, far, near]).hitId).toBe(1);
    expect(fromPaw(me, 0, [me, far, { ...near, alive: false }]).hitId).toBe(2);
    expect(fromPaw(me, Math.PI / 2, [me, far, near]).hitId).toBeNull();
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
      const expected = fromPaw(p, yaw, sim.sheep, aimSlope, sim.world).hitId;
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
  const shot = (slope: number, targets = [at, sheep]) => fromPaw(at, 0, targets, slope);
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
    const fence = (slope: number) => fromPaw({ ...from, x: 10 }, 0, [], slope, free);
    expect(fence(0).prop?.kind).toBe('fence');
    expect(fence(0.2)).toMatchObject({ prop: null, dist: cfg.agent.range });
    expect(fence(-1)).toMatchObject({ prop: null });
  });

  it('chi è nel mirino si prende da un capo all\'altro del pascolo', () => {
    const open = new World(cfg);
    open.boxes.length = 0;
    open.trees.length = 0;
    const w = open.halfW - 1;
    const d = open.halfD - 1;
    const me = { id: 0, x: -w, z: -d, alive: true };
    const from = { x: me.x, y: 1.6, z: me.z };
    for (const [x, z] of [[w, d], [w, -d], [-w, d], [10, 0]]) {
      const dist = Math.hypot(x - me.x, z - me.z);
      const yaw = Math.atan2(x - me.x, z - me.z);
      expect(traceShot(0, from, yaw, [me, { id: 1, x, z, alive: true }], open, cfg, (0.8 - from.y) / dist).hitId).toBe(1);
    }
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
      // Dal centro del prato verso il bordo: da fuori si prenderebbe il recinto.
      const way = t.x < 0 ? -1 : 1;
      const prop = (y: number, aside = 0) => bare.shotHit(t.x - 5 * way, t.z + aside, way, 0, 9, y).prop?.tree;
      expect(prop(1)).toBe(t);
      expect(prop(3.3 * s)).toBe(t);
      expect(prop(7 * s)).toBeUndefined();
      expect(prop(1, 1.2 * s)).not.toBe(t);
    }
  });
});

describe('colpo lungo la linea del mirino', () => {
  // Una balla a un metro dal naso e una pecora dietro: dalla zampa si colpirebbe la balla.
  const b = world.boxes.find((x) => x.kind === 'bale' && x.minX === 8 && x.minZ === 4)!;
  const setup = () => {
    const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
    const p = sim.player!;
    const other = sim.aliveAgents().find((s) => s !== p)!;
    for (const s of sim.sheep) s.alive = s === p || s === other;
    const z = (b.minZ + b.maxZ) / 2;
    Object.assign(p, { x: b.minX - 0.7, z });
    const target = { x: b.maxX + 2.5, z };
    const aim = { ...emptyCommand(p.id, Math.PI / 2), aim: true };
    for (let k = 0; k < 20; k++) {
      Object.assign(other, target);
      sim.step([aim]);
    }
    Object.assign(other, target);
    return { sim, p, other, aim, z };
  };

  it('passa sopra ciò che la telecamera scavalca con lo sguardo', () => {
    const { sim, p, other, aim, z } = setup();
    const from = { x: p.x, y: 3, z };
    const aimSlope = (0.9 - from.y) / (other.x - from.x);
    expect(sim.step([{ ...aim, fire: true, aimSlope, aimFrom: from }]).find((e) => e.type === 'shot')).toMatchObject({ hitId: other.id });
  });

  it('senza la linea del mirino parte dalla zampa e si ferma sulla balla', () => {
    const { sim, aim } = setup();
    const events = sim.step([{ ...aim, fire: true }]);
    expect(events.find((e) => e.type === 'shot')).toMatchObject({ hitId: null });
    expect(events.some((e) => e.type === 'damage')).toBe(true);
  });

  it('la linea non può cominciare lontano dalla propria pecora', () => {
    expect(shotOrigin({ x: 1, z: 1 }, { x: 21, y: 50, z: 1 })).toEqual({ x: 4, y: 4, z: 1 });
    expect(shotOrigin({ x: 1, z: 1 }, { x: NaN, y: 1, z: 1 })).toEqual({ x: 1, y: MUZZLE, z: 1 });
  });

  it('rasente al recinto, con la spalla fuori, lo colpisce comunque dall\'altra parte', () => {
    const edge = world.halfW + 0.4;
    const s = traceShot(0, { x: edge, y: 0.9, z: 0 }, -Math.PI / 2 - 0.7, [], world, cfg);
    expect(s.prop?.panel).toBeDefined();
    expect(s.dist).toBeLessThan(2);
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

  it('ogni pressione è un colpo vero, anche se si preme prima di poter risparare', () => {
    const sim = new Simulation({ seed: 3, mode: new ClassicMode(240, 1) });
    const p = sim.player!;
    const t = new Trigger(cfg.agent.fireCooldown);
    // La seconda pressione arriva pochi tick dopo il primo colpo, prima che si possa risparare.
    let shots = 0;
    for (let i = 0; i < 40; i++) {
      const ready = p.agent!.aimT >= cfg.agent.drawTime - 1e-6;
      const fire = t.tick(i === 0 || i === 21, true, ready);
      if (fire) shots++;
      sim.step([{ ...emptyCommand(p.id), aim: true, fire }]);
    }
    expect(shots).toBe(2);
    expect(p.agent!.shotsFired).toBe(2);
  });

  it('senza mira non spara', () => {
    expect(new Trigger().tick(true, false, true)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { NetWorld } from '../src/net/netWorld';
import { decodeSnapshot, encodeSnapshot } from '../src/net/protocol';
import { DOG_ID } from '../src/sim/dog';
import { ClassicMode } from '../src/sim/modes/classic';
import type { GameMode } from '../src/sim/modes/gameMode';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand, type SimEvent } from '../src/sim/types';

const flockOnly: GameMode = { id: 'flock', name: 'Solo gregge', duration: 1e9, assignRoles: () => {}, evaluate: () => null };

/** Il giocatore da solo davanti al cane, già in mira. */
function duel(seed = 4) {
  const sim = new Simulation({ seed, config: cloneConfig(), mode: new ClassicMode(240, 0), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const p = sim.player!;
  for (const s of sim.sheep) if (s !== p) s.alive = false;
  Object.assign(p, { x: 0, z: -8, yaw: Math.PI });
  const shoot = (): SimEvent[] => {
    for (let i = 0; i < 30; i++) sim.step([{ ...emptyCommand(p.id), aim: true }]);
    const yaw = Math.atan2(sim.dog.x - p.x, sim.dog.z - p.z);
    return sim.step([{ ...emptyCommand(p.id, yaw), aim: true, fire: true }]);
  };
  return { sim, p, shoot };
}

describe('cane', () => {
  it('gira nel recinto senza attraversare oggetti e pecore, e non si incanta', () => {
    for (const seed of [1, 2, 3, 4]) {
      const sim = new Simulation({ seed, mode: flockOnly });
      const { dog } = sim;
      const seen = new Set<string>();
      let deep = 0;
      for (let i = 0; i < 30 * 120; i++) {
        sim.step([]);
        const p = { x: dog.x, z: dog.z };
        sim.world.resolveCircle(p, sim.cfg.dog.radius);
        expect(Math.hypot(p.x - dog.x, p.z - dog.z)).toBeLessThan(0.05);
        expect(Math.hypot(dog.x - dog.px, dog.z - dog.pz)).toBeLessThan(0.41);
        if (sim.sheep.some((s) => Math.hypot(s.x - dog.x, s.z - dog.z) < 0.7)) deep++;
        seen.add(`${Math.round(dog.x / 4)},${Math.round(dog.z / 4)}`);
      }
      expect(deep / (30 * 120)).toBeLessThan(0.06);
      expect(seen.size, `seed ${seed}`).toBeGreaterThan(8);
    }
  });

  it('non sposta le pecore: la previsione online non lo conosce', () => {
    const run = (dead: boolean) => {
      const sim = new Simulation({ seed: 7, mode: flockOnly, scheduledEvents: false });
      if (dead) sim.dog.die(0);
      for (let i = 0; i < 900; i++) sim.step([]);
      return sim.sheep.map((s) => [s.x, s.z]);
    };
    expect(run(false)).toEqual(run(true));
  });

  it('il primo spavento è un abbaio, e viene da dove sta il cane', () => {
    const sim = new Simulation({ seed: 5, mode: flockOnly });
    let e: SimEvent | undefined;
    while (!e) e = sim.step([]).find((x) => x.type === 'panic');
    expect(e).toMatchObject({ kind: 'bark' });
    expect(Math.hypot((e as { x: number }).x - sim.dog.x, (e as { z: number }).z - sim.dog.z)).toBeLessThan(0.3);
    expect(sim.dog.barkAt).toBe(sim.panic!.start);
  });

  it('quando abbaia corre a ridosso del gregge e gli gira attorno, senza finirci dentro', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const sim = new Simulation({ seed, mode: flockOnly, scheduledEvents: false });
      const { dog } = sim;
      const nearest = () => Math.min(...sim.sheep.map((s) => Math.hypot(s.x - dog.x, s.z - dog.z)));
      for (let i = 0; i < 300; i++) sim.step([]);
      const { end } = sim.triggerPanic('bark');
      const dist: number[] = [];
      let run = 0;
      while (sim.time < end) {
        sim.step([]);
        dist.push(nearest());
        run += Math.hypot(dog.x - dog.px, dog.z - dog.pz);
      }
      const late = dist.slice(-45);
      expect(late.reduce((a, b) => a + b, 0) / late.length, `seed ${seed}`).toBeLessThan(2.7);
      expect(dist.filter((d) => d < 0.7).length / dist.length, `seed ${seed}`).toBeLessThan(0.1);
      expect(run).toBeGreaterThan(8);
    }
  });

  it('un colpo lo abbatte: non è un’uccisione né una penalità, e nessuno abbaia più', () => {
    const { sim, p, shoot } = duel();
    const ev = shoot();
    expect(ev.find((e) => e.type === 'shot')).toMatchObject({ hitId: DOG_ID });
    expect(ev.find((e) => e.type === 'dogDown')).toMatchObject({ by: p.id });
    expect(ev.some((e) => e.type === 'penalty' || e.type === 'eliminated')).toBe(false);
    expect(p.agent).toMatchObject({ kills: 0, innocentHits: 0 });
    expect(sim.dog.alive).toBe(false);
    const at = [sim.dog.x, sim.dog.z];
    sim.scheduledEvents = true;
    const kinds = new Set<string>();
    for (let i = 0; i < 30 * 1200; i++) for (const e of sim.step([])) if (e.type === 'panic') kinds.add(e.kind);
    expect([...kinds].sort()).toEqual(['shot', 'thunder']);
    expect([sim.dog.x, sim.dog.z]).toEqual(at);
    // Il corpo a terra non ferma i colpi.
    expect(shoot().find((e) => e.type === 'shot')).not.toMatchObject({ hitId: DOG_ID });
  });

  it('online tutti vedono lo stesso cane, vivo, che abbaia o morto', () => {
    const sim = new Simulation({ seed: 3, mode: flockOnly, scheduledEvents: false });
    const net = new NetWorld(sim.cfg, sim.sheep.length);
    const sync = (ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        sim.step([]);
        net.push(decodeSnapshot(encodeSnapshot(sim.time, 2, sim.sheep.map((s) => sim.toPublic(s)), sim.dog, () => false))!);
        net.update(sim.dt);
      }
    };
    sync(60);
    expect(net.dog.alive).toBe(true);
    expect(Math.hypot(net.dog.x - sim.dog.x, net.dog.z - sim.dog.z)).toBeLessThan(1);
    sim.triggerPanic('bark');
    sync(20);
    expect(Math.abs(net.dog.barkAt - sim.dog.barkAt)).toBeLessThan(0.1);
    sim.dog.die(sim.time);
    sync(20);
    expect(net.dog.alive).toBe(false);
    expect(net.dog.deathTime).toBeGreaterThan(0);
  });

  it('da fermo si volta verso il gregge con un giro morbido, poi resta fermo', () => {
    const sim = new Simulation({ seed: 3, mode: flockOnly, scheduledEvents: false });
    const { dog } = sim;
    for (let i = 0; i < 60; i++) sim.step([]);
    Object.assign(dog, { resting: true, until: 1e9, vx: 0, vz: 0, yaw: dog.yaw + Math.PI * 0.9 });
    const turn = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b)) * 30;
    let before = 0;
    let total = 0;
    for (let i = 0; i < 90; i++) {
      sim.step([]);
      const rate = turn(dog.yaw, dog.pyaw);
      expect(Math.abs(rate)).toBeLessThanOrEqual(sim.cfg.dog.standTurn + 0.01);
      if (i > 0) expect(Math.abs(rate - before)).toBeLessThanOrEqual(sim.cfg.dog.turnAccel / 30 + 0.01);
      total += Math.abs(rate) / 30;
      before = rate;
    }
    expect(total).toBeGreaterThan(1);
    expect(Math.abs(before)).toBeLessThan(0.05);
  });
});

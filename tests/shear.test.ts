import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { predictStep, type Body } from '../src/net/predict';
import { decodeSnapshot, encodeSnapshot } from '../src/net/protocol';
import { newJump } from '../src/sim/jump';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import * as THREE from 'three';
import { bareBodyGeometry } from '../src/render/sheepGeometry';
import { LEGS } from '../src/render/sheepRenderer';
import { SHORN, bareness, inSight, lerpShear } from '../src/sim/shear';
import { Simulation, type Sheep } from '../src/sim/simulation';
import { emptyCommand, type Command, type SimEvent } from '../src/sim/types';

const EAST = Math.PI / 2;

/** Prato libero: chi gioca guarda verso +x, un bot e una pecora vera lontani finché non servono. */
function field(seed = 4) {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const me = sim.player!;
  const bot = sim.sheep.find((s) => s.role === 'bot')!;
  const wool = sim.sheep.find((s) => s.role === 'normal')!;
  for (const s of sim.sheep) if (![me, bot, wool].includes(s)) s.alive = false;
  const at = (s: Sheep, x: number, z: number, yaw = EAST): void => {
    Object.assign(s, { x, z, px: x, pz: z, yaw, pyaw: yaw, vx: 0, vz: 0, headYaw: 0, targetHeadYaw: 0 });
    if (s.agent) s.agent.lookYaw = yaw;
  };
  at(me, -20, 0);
  at(bot, -20, 12);
  at(wool, -20, -12);
  const events: SimEvent[] = [];
  const step = (mine: Partial<Command> = {}, his: Partial<Command> = {}): void => {
    // La pecora vera sta ferma, a meno che non scappi: così le prove non dipendono da dove va a brucare.
    wool.brain!.reset(sim.time, 'idle');
    events.push(...sim.step([{ ...emptyCommand(me.id, EAST), ...mine }, { ...emptyCommand(bot.id, bot.yaw), ...his }]));
  };
  const run = (secs: number, mine?: Partial<Command>, his?: Partial<Command>): void => {
    for (let i = 0; i < Math.round(secs * 30); i++) step(mine, his);
  };
  /** Davanti a chi gioca, di spalle o girata verso di lui. */
  const put = (s: Sheep, facing = false): void => at(s, me.x + 1.4, me.z, facing ? -EAST : EAST);
  const seen = (type: SimEvent['type']): SimEvent[] => events.filter((e) => e.type === type);
  return { cfg, sim, me, bot, wool, at, step, run, put, events, seen };
}

describe('tosare', () => {
  it('in 3 secondi scopre gli occhiali di un agente, e dopo 30 la lana è ricresciuta', () => {
    const f = field();
    f.put(f.bot);
    f.step({ shear: true });
    expect(f.me.shearing).toBe(f.bot.id);
    f.run(2.8);
    expect(f.sim.isRevealed(f.bot)).toBe(false);
    f.run(0.3);
    expect(f.sim.toPublic(f.bot)).toMatchObject({ unmasked: true, revealed: false });
    expect(f.sim.isRevealed(f.bot)).toBe(true);
    expect(f.me.shearing).toBe(-1);
    expect(f.seen('shorn')).toMatchObject([{ id: f.bot.id, by: f.me.id, agent: true }]);
    f.run(29.5);
    expect(f.sim.isRevealed(f.bot)).toBe(true);
    f.run(0.6);
    expect(f.sim.isRevealed(f.bot)).toBe(false);
    expect(f.bot.shear).toBe(0);
  });

  it('una pecora vera resta nuda senza occhiali', () => {
    const f = field();
    f.put(f.wool);
    f.step({ shear: true });
    f.run(3.1);
    expect(f.wool.shear).toBeGreaterThanOrEqual(SHORN);
    expect(f.sim.isRevealed(f.wool)).toBe(false);
    expect(f.seen('shorn')).toMatchObject([{ agent: false }]);
  });

  it('chi è preso alle spalle non se ne accorge, chi vede arrivare chi tosa sì: agenti e pecore vere allo stesso modo', () => {
    for (const who of ['bot', 'wool'] as const) {
      for (const facing of [false, true]) {
        const f = field();
        f.put(f[who], facing);
        f.step({ shear: true });
        f.run(1);
        expect(f.seen('alarm').length, `${who} ${facing}`).toBe(facing ? 1 : 0);
        if (who === 'bot') {
          const view = f.sim.botView(f.bot.id);
          expect(view.self.shearedBy).toBe(facing ? f.me.id : -1);
          expect(view.snips.length).toBe(facing ? 1 : 0);
        }
      }
    }
  });

  it('chi si volta a metà se ne accorge allora', () => {
    const f = field();
    f.put(f.bot);
    f.step({ shear: true });
    f.run(0.5);
    expect(f.seen('alarm').length).toBe(0);
    f.run(1.5, {}, { lookYaw: -EAST });
    expect(f.seen('alarm').length).toBe(1);
  });

  it('scappando si salva: la lana tolta ricresce e gli occhiali restano nascosti', () => {
    const f = field();
    f.put(f.bot, true);
    f.step({ shear: true });
    f.run(1);
    f.run(1.5, {}, { moveX: 1, run: true });
    expect(f.me.shearing).toBe(-1);
    expect(f.bot.shear).toBeGreaterThan(0);
    expect(f.seen('shorn').length).toBe(0);
    f.run(8);
    expect(f.bot.shear).toBe(0);
  });

  it('chi tosa sta fermo; muovendosi, saltando o estraendo la pistola smette', () => {
    for (const cmd of [{ moveX: -1 }, { jump: true }, { aim: true }, { grab: true }, { dance: true }] as Partial<Command>[]) {
      const f = field();
      f.put(f.wool);
      f.step({ shear: true, moveZ: 1 });
      const { z } = f.me;
      f.run(0.3, { moveZ: 1 });
      expect(Math.abs(f.me.z - z)).toBeLessThan(0.05);
      f.run(0.5);
      expect(f.me.shearing).toBe(f.wool.id);
      f.step(cmd);
      expect(f.me.shearing, JSON.stringify(cmd)).toBe(-1);
      expect(f.wool.shearedBy).toBe(-1);
    }
  });

  it('una pecora vera che se ne accorge a volte scappa e a volte lascia fare', () => {
    let fled = 0;
    const tries = 40;
    for (let seed = 1; seed <= tries; seed++) {
      const f = field(seed);
      f.put(f.wool, true);
      f.step({ shear: true });
      f.run(3.1);
      if (!f.seen('shorn').length) fled++;
    }
    expect(fled).toBeGreaterThan(tries * 0.35);
    expect(fled).toBeLessThan(tries * 0.85);
  });

  it('un colpo, una presa o l’abbandono lasciano tutti liberi', () => {
    const f = field();
    f.put(f.wool);
    f.step({ shear: true });
    f.run(1);
    f.sim.strike(f.wool);
    expect(f.me.shearing).toBe(-1);
    const g = field();
    g.put(g.bot);
    g.step({ shear: true });
    g.sim.releaseAgent(g.me.id);
    expect(g.bot.shearedBy).toBe(-1);
  });

  it('non si tosa chi è già nuda, e una partita uguale va a finire uguale', () => {
    const play = (): number[] => {
      const f = field();
      f.put(f.wool, true);
      f.step({ shear: true });
      f.run(5, { shear: true });
      return [f.wool.x, f.wool.z, f.wool.shear, f.seen('shorn').length];
    };
    expect(play()).toEqual(play());
    const f = field();
    f.put(f.wool);
    f.step({ shear: true });
    f.run(3.2);
    f.step({ shear: true });
    expect(f.me.shearing).toBe(-1);
  });
});

describe('tosatura e bot', () => {
  const brainFor = (f: ReturnType<typeof field>, profile?: 'investigator') =>
    new BotBrain(f.bot.id, f.cfg.bots.difficulty.medium, new Rng(3), f.cfg, f.sim.world, ...(profile ? [Object.values(f.cfg.bots.profiles).reduce((a, b) => (b.shear > a.shear ? b : a))] : []));

  it('un bot che se ne accorge scappa e sa chi è stato; preso alle spalle resta lì', () => {
    for (const facing of [true, false]) {
      const f = field();
      f.put(f.bot, facing);
      const brain = brainFor(f);
      f.step({ shear: true });
      let most = 0;
      for (let i = 0; i < 80; i++) {
        f.step({}, brain.think(f.sim.botView(f.bot.id), f.sim.dt));
        most = Math.max(most, Math.hypot(f.bot.vx, f.bot.vz));
      }
      if (facing) {
        expect(most).toBeGreaterThan(3);
        // Scappando le volta le spalle: lo ricorda, anche se non la vede più.
        expect(brain.opinionOf(f.me.id)!.value).toBeGreaterThan(100);
        expect(f.seen('shorn').length).toBe(0);
      } else {
        expect(most).toBeLessThan(2);
        expect(brain.suspicionOf(f.me.id)).toBeLessThan(20);
      }
    }
  });

  it('vede gli occhiali di un agente nudo solo dalla parte del muso, e scagiona una pecora vera nuda', () => {
    const f = field();
    const look = (mine: number): number => {
      f.at(f.bot, -10, 0, -EAST);
      f.at(f.me, -20, 0, mine);
      f.me.shear = 1.2;
      const brain = brainFor(f);
      brain.sus.clear();
      for (let i = 0; i < 60; i++) {
        f.sim.time += 1 / 30;
        brain.think(f.sim.botView(f.bot.id), 1 / 30);
      }
      return brain.sus.get(f.me.id)?.cues.revealed ?? 0;
    };
    expect(look(EAST)).toBeGreaterThan(0);
    expect(look(-EAST)).toBe(0);

    f.at(f.wool, -20, 1, EAST);
    f.at(f.me, -20, 15);
    f.wool.shear = 1.2;
    const brain = brainFor(f);
    brain.think(f.sim.botView(f.bot.id), 1 / 30);
    brain.sus.get(f.wool.id)!.value = 80;
    f.sim.time += 1;
    brain.think(f.sim.botView(f.bot.id), 1 / 30);
    expect(brain.suspicionOf(f.wool.id)).toBe(0);
  });

  it('un bot curioso tosa il suo sospettato', () => {
    const f = field();
    f.at(f.bot, 0, 0);
    f.at(f.wool, 1.4, 0);
    const brain = brainFor(f, 'investigator');
    (brain as unknown as { suspicionOf: () => number }).suspicionOf = () => 40;
    (brain as unknown as { cooldownUntil: number }).cooldownUntil = 0;
    for (let i = 0; i < 30 * 40 && f.wool.shear < SHORN; i++) f.step({}, brain.think(f.sim.botView(f.bot.id), f.sim.dt));
    expect(f.wool.shear).toBeGreaterThanOrEqual(SHORN);
  });
});

describe('tosatura online', () => {
  it('l’istantanea dice solo ciò che si vede: gli occhiali arrivano a tosatura finita', () => {
    const f = field();
    f.put(f.bot);
    const snap = () => decodeSnapshot(encodeSnapshot(f.sim.time, 2, f.sim.sheep.map((s) => f.sim.toPublic(s)), f.sim.dog, () => false))!.sheep;
    f.step({ shear: true });
    f.run(2.9);
    expect(snap()[f.bot.id]).toMatchObject({ unmasked: false, revealed: false });
    expect(snap()[f.bot.id].shear).toBeLessThan(SHORN);
    expect(snap()[f.me.id].shearing).toBe(f.bot.id);
    f.run(0.2);
    expect(snap()[f.bot.id].unmasked).toBe(true);
    expect(snap()[f.bot.id].shear).toBeGreaterThanOrEqual(SHORN);
    f.wool.shear = 1.5;
    expect(snap()[f.wool.id]).toMatchObject({ unmasked: false });
  });

  it('la previsione resta ferma e si gira come nel server', () => {
    const f = field();
    f.at(f.me, -20, 0, EAST - 1);
    f.put(f.wool);
    const b: Body = { x: -20, z: 0, yaw: EAST - 1, vx: 0, vz: 0, ...newJump() } as Body;
    f.step({ shear: true });
    f.at(f.me, -20, 0, EAST - 1);
    for (let i = 0; i < 40; i++) {
      f.step();
      predictStep(b, { moveX: 1, moveZ: 0, run: true, jump: false, aiming: false, shearing: true, lookYaw: EAST }, [], f.sim.world, f.cfg, f.sim.dt);
    }
    expect(Math.hypot(b.x - f.me.x, b.z - f.me.z)).toBeLessThan(0.05);
    expect(Math.abs(b.yaw - f.me.yaw)).toBeLessThan(0.05);
  });
});

it('fasi della lana: ricresce solo alla fine, e online non torna indietro', () => {
  const cfg = cloneConfig();
  expect(bareness(0.9, cfg)).toBe(0);
  expect(bareness(1, cfg)).toBe(1);
  expect(bareness(1.9, cfg)).toBe(1);
  expect(bareness(1.99, cfg)).toBeLessThan(0.2);
  expect(lerpShear(1.98, 0, 0.5)).toBeGreaterThan(1.98);
  expect(lerpShear(1.98, 0, 1)).toBe(0);
  expect(inSight({ x: 0, z: 0, yaw: 0, headYaw: 0 }, { x: 0, z: -1 }, cfg)).toBe(false);
});

it('senza lana ogni zampa resta attaccata al corpo, e alzandola non lascia niente appeso sotto', () => {
  const body = new THREE.Mesh(bareBodyGeometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  /** Altezza del punto più basso del corpo lì sopra. */
  const under = (x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, 0, z), new THREE.Vector3(0, 1, 0)).intersectObject(body)[0]?.point.y ?? Infinity;
  const belly = under(0.001, -0.03);
  for (const [x, z] of LEGS) {
    // La cima della zampa, a 0,67 m, sta dentro il corpo.
    for (let k = 0; k < 8; k++) expect(under(x + Math.cos(k * 0.785) * 0.04, z + Math.sin(k * 0.785) * 0.04), `zampa ${x} ${z}`).toBeLessThan(0.65);
    for (let dx = -0.15; dx <= 0.15; dx += 0.03) for (let dz = -0.2; dz <= 0.2; dz += 0.04) expect(under(x + dx, z + dz)).toBeGreaterThan(belly - 0.02);
  }
});

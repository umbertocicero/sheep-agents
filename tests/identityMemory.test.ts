import { describe, expect, it } from 'vitest';
import { BotBrain, PLAIN } from '../src/bots/botBrain';
import { SheepIdentityMemory, type Trace } from '../src/bots/sheepIdentityMemory';
import { CONFIG, cloneConfig, type BotProfile, type Config } from '../src/config';
import { runMatch } from '../src/lab/run';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

const DT = CONFIG.bots.senseInterval;
const P = CONFIG.bots.profiles;

interface Spot { x: number; z: number }
interface Scene {
  sim: Simulation;
  bot: BotBrain;
  self: Sheep;
  /** La sospettata, e le altre. */
  v: Sheep;
  flock: Sheep[];
  /** Fa passare dei secondi con tutti fermi dove li mette `at`; `hidden` toglie dalla vista. */
  run(seconds: number, pose?: (t: number) => void): void;
  hide(...who: Sheep[]): void;
  show(s: Sheep, p: Spot): void;
}

/** Un bot fermo al centro che guarda a est, una sospettata e `n` pecore attorno a `around`. Chi è nascosto sta alle sue spalle, lontano. */
function scene(profile: BotProfile, n: number, around: Spot, tweak?: (c: Config) => void, seed = 1): Scene {
  const cfg = cloneConfig();
  cfg.bots.tracking.mixPerSecond = 0;
  tweak?.(cfg);
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const self = sim.sheep.find((s) => s.role === 'bot')!;
  const [v, ...flock] = sim.sheep.filter((s) => s.role === 'normal').slice(0, n + 1);
  const spots = new Map<Sheep, Spot>([[v, { x: 12, z: 0 }]]);
  flock.forEach((s, k) => spots.set(s, { x: around.x + 1.7 * Math.cos(k * 1.3) * (1 + k / 8), z: around.z + 1.7 * Math.sin(k * 1.3) * (1 + k / 8) }));
  for (const s of sim.sheep) if (s !== self && !spots.has(s)) s.alive = false;
  for (const s of sim.sheep) if (!s.alive) Object.assign(s, { x: -27, z: -19 });
  // Non spara: qui conta solo chi crede che sia.
  const bot = new BotBrain(self.id, { ...cfg.bots.difficulty.medium, threshold: 1e6, warmupMin: 0, warmupMax: 0 }, new Rng(seed), cfg, sim.world, profile);
  return {
    sim, bot, self, v, flock,
    run(seconds, pose) {
      for (let i = 0; i < Math.round(seconds * 30); i++) {
        Object.assign(self, { x: 0, z: 0, yaw: Math.PI / 2, headYaw: 0, vx: 0, vz: 0, grazing: false });
        for (const [s, p] of spots) Object.assign(s, { ...p, yaw: 0, headYaw: 0, vx: 0, vz: 0 });
        pose?.(sim.time);
        bot.think(sim.botView(self.id), sim.dt);
        sim.step([emptyCommand(self.id, Math.PI / 2)]);
      }
    },
    hide: (...who) => who.forEach((s, k) => spots.set(s, { x: -20, z: 8 - k * 1.5 })),
    show: (s, p) => spots.set(s, p),
  };
}

/** Sospetta della pecora, poi la perde di vista con tutte le altre per `away` secondi. */
function lose(s: Scene, away: number): Trace {
  s.run(1);
  s.run(0.5);
  // Solo lei è sospetta, e per tutti allo stesso modo.
  for (const [id, rec] of s.bot.sus) rec.value = id === s.v.id ? 60 : 0;
  s.hide(s.v, ...s.flock);
  s.run(away);
  expect(s.bot.memory.traces).toHaveLength(1);
  return s.bot.memory.traces[0];
}

const calm = { ...PLAIN, recognize: 0.6 };
const FAR = { x: 12, z: 14 };
const HERE = { x: 12, z: 0 };

describe('memoria delle pecore', () => {
  it('1. chi ha davanti la riconosce di certo', () => {
    const s = scene(calm, 6, HERE);
    s.run(1);
    s.bot.sus.get(s.v.id)!.value = 60;
    s.run(8);
    expect(s.bot.suspicionOf(s.v.id)).toBeGreaterThan(50);
    expect(s.bot.sus.get(s.v.id)!.identity).toBe(1);
    expect(s.bot.memory.traces).toHaveLength(0);
  });

  it('2. persa da sola, la ritrova con una buona sicurezza', () => {
    const s = scene(calm, 6, FAR);
    const t = lose(s, 5);
    expect(s.bot.memory.confidence(t, s.sim.time)).toBeGreaterThan(0.8);
    s.show(s.v, { x: 13, z: 1 });
    s.run(1);
    expect(t.foundAs).toBe(s.v.id);
    expect(s.bot.suspicionOf(s.v.id)).toBeGreaterThan(50);
    expect(s.bot.sus.get(s.v.id)!.identity).toBeGreaterThan(0.7);
  });

  it('3. persa nel gregge, la sicurezza cade ma il sospetto resta', () => {
    const t = lose(scene(calm, 6, FAR), 5);
    const s = scene(calm, 10, HERE);
    const lost = lose(s, 5);
    const now = s.sim.time;
    expect(s.bot.memory.confidence(lost, now)).toBeLessThan(0.3);
    expect(lost.rec.value).toBeGreaterThan(50);
    // Lo stesso sospetto che avrebbe di una persa da sola: sono due cose diverse.
    expect(Math.abs(lost.rec.value - t.rec.value)).toBeLessThan(5);
    // Ricompaiono tutte: una di loro è la sospettata, ma non sa dire quale.
    s.show(s.v, { x: 12, z: 0.5 });
    s.flock.forEach((o, k) => s.show(o, { x: 12 + 1.7 * Math.cos(k), z: 1.7 * Math.sin(k) }));
    s.run(2);
    expect(lost.foundAs).toBe(-1);
    expect(lost.hypotheses.size).toBeGreaterThan(3);
    expect(s.bot.memory.best(lost, s.sim.time)!.chance).toBeLessThan(0.3);
  });

  it('la sicurezza non cala in linea retta: conta cosa c’è intorno, e uno spavento la fa crollare', () => {
    const at = (n: number, p: Spot, seconds: number, fright = false): number => {
      const s = scene(calm, n, p);
      const t = lose(s, 2);
      if (fright) s.sim.triggerPanic('shot', 0, -15, null);
      s.run(seconds);
      return s.bot.memory.confidence(t, s.sim.time);
    };
    const group = { x: 12, z: 5 };
    const [a, b, c] = [1, 6, 11].map((t) => at(8, group, t));
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(c);
    expect(Math.abs((a - b) - (b - c))).toBeGreaterThan(0.02);
    expect(at(0, group, 11)).toBeGreaterThan(c + 0.2);
    expect(at(8, group, 3, true)).toBeLessThan(at(8, group, 3) - 0.3);
  });

  it('4. il sospetto non passa a nessun’altra senza prove', () => {
    for (const profile of [P.cautious, P.aggressive, P.investigator, P.mimic]) {
      const s = scene(profile, 10, HERE);
      const t = lose(s, 4);
      // La sospettata resta nascosta: in vista tornano solo innocenti.
      s.flock.slice(0, 5).forEach((o, k) => s.show(o, { x: 12 + 1.7 * Math.cos(k), z: 1.7 * Math.sin(k) }));
      s.run(8);
      expect(t.foundAs).toBe(-1);
      for (const o of s.flock) expect(s.bot.suspicionOf(o.id)).toBeLessThan(20);
      expect(t.rec.value).toBeGreaterThan(40);
    }
  });

  it('5. può scambiarla per un’altra ricomparsa al posto suo, e se si sbaglia se ne accorge', () => {
    const s = scene(calm, 1, FAR);
    const t = lose(s, 4);
    const [other] = s.flock;
    s.show(other, { x: 12.3, z: 0.4 });
    s.run(1);
    expect(t.foundAs).toBe(other.id);
    const rec = s.bot.sus.get(other.id)!;
    expect(rec.value).toBeGreaterThan(50);
    expect(rec.identity).toBeLessThan(0.95);
    // Tosata, sotto non ha gli occhiali: il sospettato vero è ancora in giro.
    s.run(0.5, () => Object.assign(other, { yaw: -Math.PI / 2, shear: 1.2 }));
    expect(s.bot.suspicionOf(other.id)).toBe(0);
    expect(s.bot.memory.traces).toHaveLength(1);
    expect(s.bot.memory.traces[0].rec.value).toBeGreaterThan(40);
    expect(s.bot.memory.traces[0].ruledOut.has(other.id)).toBe(true);
  });

  it('6. la ritrova nel gregge quando si tradisce di nuovo', () => {
    const s = scene(calm, 6, HERE);
    const t = lose(s, 4);
    s.show(s.v, { x: 12, z: 0.5 });
    s.flock.forEach((o, k) => s.show(o, { x: 12 + 1.7 * Math.cos(k), z: 1.7 * Math.sin(k) }));
    s.run(2);
    const before = s.bot.memory.chance(t, s.v.id, s.sim.time);
    expect(before).toBeLessThan(0.4);
    s.run(1.5, () => { s.v.dance = 0.5; });
    expect(t.foundAs).toBe(s.v.id);
    expect(s.bot.suspicionOf(s.v.id)).toBeGreaterThan(70);
    expect(s.bot.sus.get(s.v.id)!.identity).toBeGreaterThan(0.6);
  });

  it('confonderla con le vicine mentre la guarda lascia più ipotesi, non uno scambio', () => {
    const s = scene(calm, 6, HERE);
    s.run(1);
    s.bot.sus.get(s.v.id)!.value = 60;
    s.bot.mind.cfg.bots.tracking.mixPerSecond = 1000;
    s.run(0.5);
    const [t] = s.bot.memory.traces;
    expect(t.hypotheses.size).toBeGreaterThan(2);
    expect(t.hypotheses.has(s.v.id)).toBe(true);
    for (const o of [s.v, ...s.flock]) expect(s.bot.suspicionOf(o.id)).toBeLessThan(5);
  });

  it('il ricordo non guarda mai il numero della pecora: scambiando due pecore decide allo stesso modo', () => {
    const back = (swap: boolean) => {
      const s = scene(calm, 5, { x: 12, z: 3 });
      const t = lose(s, 3);
      const [a, b] = swap ? [s.flock[0], s.v] : [s.v, s.flock[0]];
      s.show(a, { x: 12, z: 0.3 });
      s.show(b, { x: 12, z: 3 });
      s.run(1);
      return [a, b].map((o) => s.bot.memory.chance(t, o.id, s.sim.time));
    };
    const [a, b] = [back(true), back(false)];
    a.forEach((chance, i) => expect(chance).toBeCloseTo(b[i], 10));
  });

  it('due bot ricordano cose diverse della stessa pecora', () => {
    const cfg = cloneConfig();
    const world = new Simulation({ seed: 1, config: cfg, mode: new ClassicMode(240, 1) }).world;
    const [a, b] = [new SheepIdentityMemory(cfg, world), new SheepIdentityMemory(cfg, world)];
    const s = scene(calm, 0, HERE);
    lose(s, 2);
    a.see({ ...s.sim.toPublic(s.v), x: 5, z: 5 }, 0);
    a.lose(s.v.id, s.bot.memory.traces[0].rec, 2);
    expect(a.traces).toHaveLength(1);
    expect(b.traces).toHaveLength(0);
  });
});

describe('7. ogni carattere reagisce a modo suo quando perde un sospettato', () => {
  /** Dove vanno i bot e in chi credono di averlo ritrovato, con la sospettata persa nel gregge. */
  const after = (profile: BotProfile, seed: number) => {
    const s = scene(profile, 6, HERE, undefined, seed);
    const t = lose(s, 7);
    s.show(s.v, { x: 12, z: 0.5 });
    s.flock.forEach((o, k) => s.show(o, { x: 12 + 1.7 * Math.cos(k), z: 1.7 * Math.sin(k) }));
    s.run(12);
    return { found: t.foundAs, right: t.foundAs === s.v.id, value: t.rec.value };
  };
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];

  it('il paranoico si convince, e spesso della pecora sbagliata; gli altri aspettano prove', () => {
    const guesses = seeds.map((n) => after(P.paranoid, n));
    expect(guesses.filter((g) => g.found >= 0).length).toBeGreaterThan(5);
    expect(guesses.filter((g) => g.found >= 0 && !g.right).length).toBeGreaterThan(2);
    for (const name of ['cautious', 'aggressive', 'investigator', 'mimic'] as const) expect(after(P[name], 1).found).toBe(-1);
  });

  it('con lo stesso indizio debole l’aggressivo dice «è lei», il prudente no', () => {
    const met = (profile: BotProfile): number => {
      const s = scene(profile, 3, { x: 12, z: 3 });
      const t = lose(s, 9);
      s.show(s.v, { x: 12, z: 2 });
      s.show(s.flock[0], { x: 12, z: 4 });
      s.run(1);
      return t.foundAs;
    };
    expect(met(P.aggressive)).toBeGreaterThanOrEqual(0);
    expect(met(P.cautious)).toBe(-1);
  });

  it('aggressivo e investigatore vanno a cercarlo, prudente e mimetico restano dove sono', () => {
    const goes = (profile: BotProfile): boolean => seeds.some((seed) => {
      const s = scene(profile, 10, { x: 18, z: 0 }, (c) => { c.bots.watch.noise = 0; }, seed);
      s.show(s.v, { x: 18, z: 0 });
      s.bot.mind.d.threshold = 50;
      s.bot.mind.cooldownUntil = 0;
      lose(s, 1.5);
      // In compagnia, o penserebbe prima a tornare nel gregge.
      s.flock.slice(0, 3).forEach((o, k) => s.show(o, { x: 1 + k, z: 2 }));
      let went = false;
      s.run(12, () => { went ||= !!s.bot.mind.plan?.lost; });
      return went;
    });
    expect(goes(P.aggressive)).toBe(true);
    expect(goes(P.investigator)).toBe(true);
    expect(goes(P.cautious)).toBe(false);
    expect(goes(P.mimic)).toBe(false);
  });

  it('il mimetico, se qualcuno lo fissa, torna in mezzo alle altre', () => {
    const hides = (profile: BotProfile): boolean => {
      const s = scene(profile, 6, { x: 12, z: 8 });
      s.show(s.v, { x: 8, z: 0 });
      s.run(4, () => { s.v.yaw = -Math.PI / 2; });
      return s.bot.mind.hideUntil > 0;
    };
    expect(hides(P.mimic)).toBe(true);
    expect(hides(P.cautious)).toBe(false);
  });
});

it('8. stesso seed, stessa partita, ricordi compresi', () => {
  const play = () => JSON.stringify(runMatch({ seed: 77, difficulty: 'hard', player: 'bot' }));
  expect(play()).toBe(play());
}, 60_000);

it(`la memoria costa poco: ogni ${DT} s, con 50 pecore e otto sospettati persi`, () => {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed: 2, config: cfg, mode: new ClassicMode(240, 5) });
  const m = new SheepIdentityMemory(cfg, sim.world);
  const all = sim.sheep.map((s) => sim.toPublic(s));
  const rec = () => ({ ...new BotBrain(0, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world).mind.record(1), value: 50 });
  for (const v of all) m.see(v, 0);
  for (const v of all.slice(0, 12)) m.lose(v.id, rec(), 2);
  expect(m.traces).toHaveLength(cfg.bots.identity.most);
  const start = performance.now();
  for (let i = 1; i <= 200; i++) {
    for (const v of all) m.see(v, 2 + i * 2);
    m.update(2 + i * 2, 0.001, false, 0, Infinity, () => false);
  }
  // Tutte ricompaiono ogni volta: il caso peggiore.
  expect((performance.now() - start) / 200).toBeLessThan(5);
});

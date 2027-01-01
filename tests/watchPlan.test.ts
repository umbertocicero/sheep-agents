import { describe, expect, it } from 'vitest';
import { BotBrain, PLAIN } from '../src/bots/botBrain';
import { chooseWatch, rollNerve, type WatchChoice, type WatchSituation } from '../src/bots/watchPlan';
import { cloneConfig } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';

const cfg = cloneConfig();
const { profiles } = cfg.bots;
const BASE: WatchSituation = { profile: profiles.investigator, evidence: 1, restless: 0.5, gap: 8, watched: false, taken: false, chaos: false, gain: 6, last: null };

function counts(s: Partial<WatchSituation>): Record<WatchChoice, number> {
  const rng = new Rng(5);
  const n: Record<WatchChoice, number> = { stay: 0, cover: 0, open: 0 };
  for (let i = 0; i < 2000; i++) n[chooseWatch({ ...BASE, ...s }, rng, cfg)]++;
  return n;
}

describe('come tenere d\'occhio un sospettato', () => {
  it('nella stessa situazione non sceglie sempre lo stesso modo', () => {
    const n = counts({});
    for (const k of ['stay', 'cover', 'open'] as const) expect(n[k]).toBeGreaterThan(100);
  });

  it('il carattere conta: l\'aggressivo esce allo scoperto, il mimetico quasi mai', () => {
    expect(counts({ profile: profiles.aggressive }).open).toBeGreaterThan(counts({ profile: profiles.cautious }).open * 2);
    expect(counts({ profile: profiles.mimic }).open).toBeLessThan(100);
  });

  it('più rischia di farsi notare, meno esce', () => {
    const { open } = counts({});
    for (const s of [{ gap: 16 }, { watched: true }, { taken: true }]) expect(counts(s).open).toBeLessThan(open);
    expect(counts({ gap: 16, chaos: true }).open).toBeGreaterThan(counts({ gap: 16 }).open);
  });

  it('tende a non ripetersi, e senza un riparo non lo cerca', () => {
    for (const k of ['stay', 'cover', 'open'] as const) expect(counts({ last: k })[k]).toBeLessThan(counts({})[k]);
    expect(counts({ gain: null }).cover).toBe(0);
  });

  it('il coraggio cambia ogni volta e cresce con il carattere', () => {
    const rng = new Rng(2);
    const roll = (b: number): number[] => Array.from({ length: 200 }, () => rollNerve(b, rng, cfg));
    const mean = (l: number[]): number => l.reduce((a, b) => a + b, 0) / l.length;
    expect(new Set(roll(0.5)).size).toBeGreaterThan(100);
    expect(mean(roll(1))).toBeGreaterThan(mean(roll(0)) + 3);
  });
});

/** Un gregge fermo, un bot al suo interno e una pecora isolata molto sospetta. Distanza massima del bot dal gregge. */
function watch(choice: WatchChoice, seed: number, start = { x: -2, z: 0 }): { away: number; end: number; closest: number } {
  const c = cloneConfig();
  Object.assign(c.bots.watch, { noise: 0, again: 0, stay: 0, cover: 0, gain: 0, open: -9, [choice]: 9 });
  Object.assign(c.bots.difficulty.easy, { warmupMin: 0, warmupMax: 0, fireRange: 0, wanderOffChance: 0, straightWalkChance: 0 });
  const sim = new Simulation({ seed: 4, config: c, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const w = sim.sheep.find((s) => s.role === 'bot')!;
  const flockAt = [-8, -4, 0].flatMap((x) => [-6, -2, 2, 6].map((z) => ({ x, z })));
  const others = sim.sheep.filter((s) => s.role === 'normal').slice(0, flockAt.length + 1);
  const alone = others.pop()!;
  for (const s of sim.sheep) if (s !== w && s !== alone && !others.includes(s)) s.alive = false;
  Object.assign(w, start);
  const bot = new BotBrain(w.id, c.bots.difficulty.easy, new Rng(seed), c, sim.world, PLAIN);
  let away = 0;
  let end = 0;
  let closest = Infinity;
  for (let i = 0; i < 30 * 50; i++) {
    others.forEach((s, k) => Object.assign(s, flockAt[k]));
    Object.assign(alone, { x: 21, z: 0 });
    const rec = bot.opinionOf(alone.id);
    if (rec) rec.value = i < 30 * 25 ? 150 : 0;
    sim.step([bot.think(sim.botView(w.id), sim.dt)]);
    end = Math.min(...flockAt.map((p) => Math.hypot(p.x - w.x, p.z - w.z)));
    // Uscendo conta solo finché lo sta guardando: dopo può vagare come le altre.
    if (choice !== 'open' || bot.shotChoice === 'stalk') away = Math.max(away, end);
    closest = Math.min(closest, Math.hypot(w.x - 21, w.z));
  }
  return { away, end, closest };
}

describe('un sospettato lontano dal gregge', () => {
  it('chi resta o cerca riparo non si isola', () => {
    for (let seed = 1; seed <= 4; seed++) {
      expect(watch('stay', seed).away).toBeLessThan(6);
      const cover = watch('cover', seed, { x: -6, z: 0 });
      expect(cover.away).toBeLessThan(6);
      // Partiva da 27 m.
      expect(cover.closest).toBeLessThan(24);
    }
  });

  it('chi esce non va oltre il suo coraggio, poi torna nel gregge anche se accanto ha l\'isolata', () => {
    const { nerve, nerveBold } = cfg.bots.watch;
    for (let seed = 1; seed <= 4; seed++) {
      const r = watch('open', seed);
      expect(r.away).toBeGreaterThan(3);
      expect(r.away).toBeLessThan((nerve + nerveBold * PLAIN.boldness) * 1.3 + 1);
      expect(r.end).toBeLessThan(5);
    }
    expect(watch('open', 1, { x: 19, z: 0 }).end).toBeLessThan(5);
  });
});

import { describe, expect, it } from 'vitest';
import { hoof, loudness } from '../src/audio/hoofSynth';
import { BEATS, Footsteps, STEPS_CALM, STEPS_RANGE, STEPS_RUSH, STEPS_VOICES, SURFACES, type Step } from '../src/audio/steps';
import { cloneConfig } from '../src/config';
import { HEEL, beats, cadence, effort, lift, type Footfall, type Surface } from '../src/render/gait';
import { decking, footing, paving } from '../src/render/footing';
import { SheepRenderer } from '../src/render/sheepRenderer';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { World } from '../src/sim/world';

const ear = { x: 0, z: 0 };
const FRAME = 1 / 60;
const seeded = (seed: number): (() => number) => {
  const r = new Rng(seed);
  return () => r.next();
};

interface Walker { id: number; x: number; speed: number; own?: boolean; surface?: Surface }

/** Gli appoggi di un fotogramma dopo l'altro, come li emette il disegno. */
function walk(flock: Walker[]): () => Footfall[] {
  const phase = flock.map((w) => w.id * 0.7);
  return () => flock.flatMap((w, i) => {
    const before = phase[i];
    phase[i] += cadence(w.speed) * FRAME;
    return beats(before, phase[i], cadence(w.speed)).map((b) => ({
      ...b, id: w.id, x: w.x, z: 0, effort: effort(w.speed), surface: w.surface ?? 'grass', own: w.own ?? false,
    }));
  });
}

function hear(flock: Walker[], seconds = 4, f = new Footsteps(seeded(1))): (Step & { t: number })[] {
  const next = walk(flock);
  const all: (Step & { t: number })[] = [];
  for (let t = 0; t < seconds; t += FRAME) all.push(...f.tick(next(), ear, FRAME).map((s) => ({ ...s, t })));
  return all;
}

describe('passo in due tempi', () => {
  it('ogni passo è un tallone e poi il peso, sempre alternati, a ogni velocità e con ogni telefono', () => {
    for (const speed of [0.4, 1, 1.2, 2.5, 4.8]) {
      for (const dt of [1 / 120, 1 / 60, 1 / 30, 1 / 15]) {
        const rate = cadence(speed);
        const all: { beat: string; t: number }[] = [];
        let phase = 0.1;
        for (let t = 0; t < 4; t += dt) {
          for (const b of beats(phase, phase + rate * dt, rate)) all.push({ beat: b.beat, t: t + b.wait });
          phase += rate * dt;
        }
        expect(Math.abs(all.length - (4 * rate * 2) / Math.PI)).toBeLessThan(3);
        for (let i = 1; i < all.length; i++) expect(all[i].beat).not.toBe(all[i - 1].beat);
        const gaps = all.slice(1).flatMap((b, i) => (b.beat === 'load' ? [b.t - all[i].t] : []));
        for (const g of gaps) expect(Math.abs(g - HEEL / rate)).toBeLessThanOrEqual(dt + 1e-9);
      }
    }
  });

  it('chi cammina ha un ritmo solo, e così chi corre: un agente non si riconosce a orecchio', () => {
    // Un agente cammina a 1,2 m/s, una pecora vera tra 0,9 e 1,2; in fuga 4,8 per tutte.
    expect(cadence(1.2)).toBe(cadence(0.9));
    expect(cadence(4.8)).toBe(cadence(4.3));
    expect(cadence(4.8)).toBeGreaterThan(cadence(1.2) * 2);
  });
});

describe('rumore e zampe insieme', () => {
  it('suona solo quando lo zoccolo disegnato è a terra, nel fotogramma in cui ci arriva', () => {
    for (const speed of [1.1, 4.8]) {
      const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
      for (const s of sim.sheep) Object.assign(s, { vx: speed, vz: 0, grazing: false, headPitch: 0 });
      const r = new SheepRenderer(sim.sheep.length);
      const phase = (id: number): number => (r as unknown as { anim: { phase: number }[] }).anim[id].phase;
      for (let i = 0; i < 60; i++) r.update(sim, 1, FRAME, -1);
      let heard = 0;
      for (let i = 0; i < 120; i++) {
        const before = sim.sheep.map((s) => phase(s.id));
        r.update(sim, 1, FRAME, -1);
        const fell = new Map(r.footfalls.map((f) => [`${f.id}${f.beat}`, f]));
        for (const s of sim.sheep) {
          const [a, b] = [before[s.id], phase(s.id)];
          // Il corpo scende a terra proprio nel fotogramma del tallone.
          const lands = lift(a) > 0 && Math.floor((b + HEEL) / Math.PI) > Math.floor((a + HEEL) / Math.PI);
          expect(fell.has(`${s.id}touch`)).toBe(lands);
          if (lands) {
            heard++;
            if (!fell.has(`${s.id}load`)) expect(lift(b)).toBeCloseTo(0, 6);
          }
        }
      }
      expect(heard).toBeGreaterThan(100);
      r.dispose();
    }
  });

  it('chi è fermo, morto, in aria o balla non fa passi, e nemmeno a partita ferma', () => {
    const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
    const count = (more: object, still = false): number => {
      const r = new SheepRenderer(sim.sheep.length);
      for (const s of sim.sheep) Object.assign(s, { vx: 3, vz: 0, alive: true, jump: 0, pjump: 0, dance: 0, pdance: 0 }, more);
      let n = 0;
      for (let i = 0; i < 60; i++) {
        r.update(sim, 1, FRAME, -1, undefined, still);
        n += r.footfalls.length;
      }
      r.dispose();
      return n;
    };
    expect(count({})).toBeGreaterThan(100);
    for (const more of [{ vx: 0 }, { alive: false, deathTime: 0 }, { jump: 0.5, pjump: 0.5 }, { dance: 0.5, pdance: 0.5 }]) expect(count(more)).toBe(0);
    expect(count({}, true)).toBe(0);
  });
});

describe('quali passi si sentono', () => {
  it('i propri sempre e più forti; chi è lontano no; a partita ferma nessuno', () => {
    const all = hear([{ id: 0, x: 0, speed: 1, own: true }, { id: 1, x: 2, speed: 1 }, { id: 2, x: STEPS_RANGE + 1, speed: 4.8 }]);
    const mine = all.filter((s) => s.seat < 0);
    const others = all.filter((s) => s.seat >= 0);
    expect(mine.length).toBeGreaterThan(20);
    expect(new Set(others.map((s) => s.x))).toEqual(new Set([2]));
    expect(Math.min(...mine.map((s) => s.level))).toBeGreaterThan(Math.max(...others.map((s) => s.level)));
    expect(new Footsteps().tick(walk([{ id: 1, x: 2, speed: 4.8 }])(), ear, 0)).toHaveLength(0);
  });

  it('la fuga del gregge cresce a poco a poco e poi si ferma a un tetto', () => {
    const f = new Footsteps(seeded(2));
    const flock = Array.from({ length: 40 }, (_, id) => ({ id, x: 1 + id * 0.28, speed: 4.8 }));
    const all = hear(flock, 6, f);
    const audible = (from: number, to: number): number => new Set(all.filter((s) => s.t >= from && s.t < to).map((s) => s.seat)).size;
    const power = (from: number): number => all.filter((s) => s.t >= from && s.t < from + 0.5).reduce((n, s) => n + s.level ** 2, 0);
    expect(audible(0, 0.15)).toBeLessThanOrEqual(STEPS_CALM + 1);
    expect(audible(5, 6)).toBeGreaterThan(STEPS_CALM + 2);
    const full = (power(3) + power(4) + power(5)) / 3;
    expect(power(0)).toBeLessThan(power(0.5));
    expect(power(0)).toBeLessThan(full * 0.7);
    expect(power(5)).toBeLessThan(full * 1.3);
    expect(new Set(all.map((s) => s.seat)).size).toBeLessThanOrEqual(STEPS_RUSH);
    // Suoni in corso insieme, con le durate più lunghe possibili.
    for (let t = 0; t < 6; t += 0.05) expect(all.filter((s) => s.t <= t && s.t + (s.beat === 'touch' ? 0.08 : 0.2) > t).length).toBeLessThanOrEqual(STEPS_VOICES);
    // Finita la fuga torna la calma.
    hear(flock.map((w) => ({ ...w, speed: 1 })), 8, f);
    expect(f.rush).toBeLessThan(0.05);
  });

  it('mai lo stesso suono due volte di fila, e sempre un po\' diverso', () => {
    const all = hear([{ id: 0, x: 0, speed: 4.8, own: true }], 10).filter((s) => s.beat === 'load');
    for (let i = 1; i < all.length; i++) expect(all[i].take).not.toBe(all[i - 1].take);
    expect(new Set(all.map((s) => s.pitch)).size).toBe(all.length);
  });
});

describe('superfici', () => {
  const world = new World(cloneConfig());
  const at = footing(world);
  const middle = (r: { minX: number; maxX: number; minZ: number; maxZ: number }): Surface => at((r.minX + r.maxX) / 2, (r.minZ + r.maxZ) / 2);

  it('lastre all\'abbeveratoio, assi al fienile, terra attorno e poi erba', () => {
    expect(middle(paving(world))).toBe('stone');
    expect(middle(decking(world))).toBe('wood');
    expect(at(decking(world).minX - 0.7, (decking(world).minZ + decking(world).maxZ) / 2)).toBe('mud');
    expect(at(-5, 0)).toBe('grass');
    // Chi beve sta sulle lastre.
    for (const p of world.troughSpots) expect(at(p.x, p.z)).toBe('stone');
  });

  it('una catasta distrutta lascia legna a terra', () => {
    const w = new World(cloneConfig());
    const pile = w.props.find((p) => p.kind === 'wood')!;
    const [x, z] = [(pile.box!.minX + pile.box!.maxX) / 2, (pile.box!.minZ + pile.box!.maxZ) / 2];
    expect(footing(w)(x, z)).toBe('grass');
    w.setHits(pile.id, 99);
    expect(footing(w)(x, z)).toBe('wood');
  });
});

describe('voce di ogni superficie', () => {
  const RATE = 44100;
  const R = seeded(9);
  /** Energia per fascia (0,3-0,8, 0,8-2, 2-10 kHz, ciò che un telefono riproduce) e durata fino a -20 dB. */
  const traits = (d: Float32Array): { low: number; mid: number; high: number; length: number } => {
    const bands = [0, 0, 0];
    for (let f = 320; f < 10000; f *= 1.06) {
      let [re, im] = [0, 0];
      for (let i = 0; i < d.length; i++) {
        re += d[i] * Math.cos((2 * Math.PI * f * i) / RATE);
        im += d[i] * Math.sin((2 * Math.PI * f * i) / RATE);
      }
      bands[f < 800 ? 0 : f < 2000 ? 1 : 2] += (re * re + im * im) * f;
    }
    const sum = bands[0] + bands[1] + bands[2];
    const w = Math.floor(RATE * 0.005);
    const env = Array.from({ length: Math.floor(d.length / w) }, (_, i) => Math.sqrt(d.slice(i * w, i * w + w).reduce((s, v) => s + v * v, 0) / w));
    const top = Math.max(...env);
    return { low: bands[0] / sum, mid: bands[1] / sum, high: bands[2] / sum, length: env.reduce((last, v, i) => (v > top * 0.1 ? i + 1 : last), 0) * 0.005 };
  };
  const average = (surface: Surface) => {
    const all = Array.from({ length: 6 }, () => traits(hoof(surface, 'load', RATE, R)));
    const mean = (k: keyof (typeof all)[0]): number => all.reduce((s, t) => s + t[k], 0) / all.length;
    return { low: mean('low'), mid: mean('mid'), high: mean('high'), length: mean('length') };
  };

  it('si distinguono per timbro e durata, non per volume', () => {
    const [grass, mud, stone, wood] = SURFACES.map(average);
    expect(grass.high).toBeGreaterThan(mud.high * 2);
    expect(mud.low + mud.mid).toBeGreaterThan(0.75);
    expect(stone.low).toBeLessThan(0.3);
    expect(stone.length).toBeLessThan(grass.length);
    expect(wood.low).toBeGreaterThan(0.6);
    expect(wood.length).toBeGreaterThan(mud.length);
  });

  it('il primo contatto è più leggero e più breve del secondo, e niente satura', () => {
    for (const surface of SURFACES) {
      const [touch, load] = BEATS.map((b) => hoof(surface, b, RATE, R));
      expect(loudness(touch, RATE)).toBeLessThan(loudness(load, RATE) * 0.65);
      expect(touch.length).toBeLessThan(load.length * 0.7);
      for (const d of [touch, load]) {
        expect(d.every((v) => Number.isFinite(v))).toBe(true);
        expect(d.filter((v) => Math.abs(v) >= 1)).toHaveLength(0);
        expect(Math.abs(d[d.length - 1])).toBeLessThan(0.01);
      }
    }
  });
});

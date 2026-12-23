import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { Suspicion } from '../src/game/suspicion';
import { Director, type Fright } from '../src/sim/director';
import { ClassicMode } from '../src/sim/modes/classic';
import { PanicTrack } from '../src/sim/panicTrack';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';

const flockOnly = (scheduledEvents: boolean, seed: number): Simulation => {
  const sim = new Simulation({ seed, mode: new ClassicMode(240, 1), scheduledEvents });
  sim.mode.evaluate = () => null;
  for (const s of sim.sheep) if (s.agent) s.alive = false;
  return sim;
};

/** Gli spaventi di mezz'ora. */
function events(seed: number): (Fright & { at: number })[] {
  const director = new Director(new Rng(seed), cloneConfig());
  const out: (Fright & { at: number })[] = [];
  for (let t = 0; t < 1800; t += 1 / 30) {
    const e = director.update(t, true);
    if (e) {
      director.heard(t, e.kind);
      out.push({ ...e, at: t });
    }
  }
  return out;
}

const speeds = (sim: Simulation): number[] => sim.sheep.filter((s) => s.alive).map((s) => Math.hypot(s.vx, s.vz));
const run = (sim: Simulation, secs: number): void => { for (let i = 0; i < secs * 30; i++) sim.step([]); };

describe('eventi imprevedibili', () => {
  it('arrivano da soli, ravvicinati, sovrapposti, per finta e poi per davvero', () => {
    let overlap = 0;
    let close = 0;
    let single = 0;
    let faint = 0;
    let trap = 0;
    for (const seed of [1, 2, 3, 4]) {
      const all = events(seed);
      expect(all[0]).toMatchObject({ kind: 'bark', faint: false });
      expect(all[1].at - all[0].at).toBeGreaterThan(10);
      for (let i = 1; i < all.length; i++) {
        const [a, b] = [all[i - 1], all[i]];
        const gap = b.at - a.at;
        if (a.faint) {
          expect(b.faint, 'due falsi allarmi di fila').toBe(false);
          faint++;
          if (gap < 7) trap++;
        } else if (gap < 4) overlap++;
        else if (gap < 12) close++;
        else single++;
        // Due spari di fila arrivano da lati diversi.
        if (a.kind === 'shot' && b.kind === 'shot') expect(a.side).not.toBe(b.side);
      }
    }
    for (const n of [overlap, close, single, faint, trap]) expect(n).toBeGreaterThan(3);
  });

  it('un falso allarme fa scattare poche pecore, altre guardano, e finisce subito', () => {
    for (const kind of ['shot', 'thunder', 'bark'] as const) {
      const sim = flockOnly(false, 11);
      run(sim, 3);
      sim.triggerPanic(kind, undefined, undefined, null, true);
      let most = 0;
      for (let i = 0; i < 60; i++) {
        sim.step([]);
        most = Math.max(most, speeds(sim).filter((v) => v > 1.5).length);
      }
      // All'abbaio si stringono: chi è già in mezzo non si muove.
      if (kind !== 'bark') expect(most, kind).toBeGreaterThan(6);
      expect(most, kind).toBeLessThan(35);
      run(sim, 2);
      expect(speeds(sim).filter((v) => v > 1.5).length, kind).toBeLessThan(3);
    }
  });

  it('tra due spari da lati opposti il gregge si divide', () => {
    const sim = flockOnly(false, 12);
    run(sim, 2);
    const mid = sim.sheep.reduce((n, s) => n + s.x / sim.sheep.length, 0);
    sim.triggerPanic('shot', mid - 30, 0);
    run(sim, 1);
    sim.triggerPanic('shot', mid + 30, 0);
    run(sim, 1.5);
    const vx = sim.sheep.filter((s) => s.alive).map((s) => s.vx);
    expect(vx.filter((v) => v > 1.5).length).toBeGreaterThan(5);
    expect(vx.filter((v) => v < -1.5).length).toBeGreaterThan(5);
  });

  it('due spaventi insieme confondono; dopo un falso allarme si torna calmi prima', () => {
    const cfg = cloneConfig();
    const t = new PanicTrack(cfg);
    t.hear(false, 10);
    expect(t.mixed(11)).toBe(false);
    t.hear(false, 12);
    expect(t.mixed(13)).toBe(true);
    expect(t.mixed(20)).toBe(false);
    t.hear(true, 40);
    expect(t.mixed(41)).toBe(false);
    expect(t.since(44)).toBeGreaterThan(cfg.bots.cues.calmAfterPanic);
    t.hear(false, 60);
    t.hear(true, 61);
    expect(t.since(62)).toBeCloseTo(2);
  });

  it('chi continua a correre dopo un falso allarme si tradisce, per i bot e per l’etichetta', () => {
    const suspected = (faint: boolean): { bot: number; label: boolean } => {
      const cfg = cloneConfig();
      const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
      sim.mode.evaluate = () => null;
      const me = sim.player!;
      const w = sim.sheep.find((s) => s.role === 'bot')!;
      const bot = new BotBrain(w.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world);
      const hint = new Suspicion(cfg, sim.world);
      const ev = sim.triggerPanic('thunder', undefined, undefined, null, faint);
      hint.onPanic(ev.kind, ev.x, ev.z, sim.time, faint);
      let label = false;
      for (let i = 0; i < 30 * 6; i++) {
        Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2, headYaw: 0 });
        Object.assign(me, { x: 3, z: 0, vx: i < 5 ? 0 : 4, vz: 0 });
        bot.think(sim.botView(w.id), sim.dt);
        if (hint.tick(sim.dt, sim.time, sim.toPublic(me), sim.sheep, false) === 'calmRun') label = true;
        sim.step([]);
      }
      return { bot: bot.sus.get(me.id)!.cues.calmRun, label };
    };
    expect(suspected(true).bot).toBeGreaterThan(5);
    expect(suspected(true).label).toBe(true);
    expect(suspected(false)).toEqual({ bot: 0, label: false });
  });
});

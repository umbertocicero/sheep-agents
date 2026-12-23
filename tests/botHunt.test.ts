import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { turnsWithMotion } from '../src/sim/math';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng, deriveSeed } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

/** Un bot in (0, 0) che guarda verso +x, con attorno solo le pecore indicate. */
function scene(places: { x: number; z: number }[]): { sim: Simulation; bot: BotBrain; w: Sheep; others: Sheep[] } {
  const cfg = cloneConfig();
  // L'avvio tranquillo si prova in botPace.test.ts.
  Object.assign(cfg.bots.difficulty.medium, { warmupMin: 0, warmupMax: 0 });
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const w = sim.sheep.find((s) => s.role === 'bot')!;
  const others = sim.sheep.filter((s) => s.role === 'normal').slice(0, places.length);
  for (const s of sim.sheep) if (s !== w && !others.includes(s)) s.alive = false;
  Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2 });
  others.forEach((s, i) => Object.assign(s, places[i]));
  return { sim, w, others, bot: new BotBrain(w.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world) };
}

describe('i bot vanno a caccia', () => {
  it('chi resta da solo diventa sospetto, chi sta in gruppo no', () => {
    const at = [{ x: 14, z: 0 }, { x: 6, z: 6 }, { x: 7.5, z: 6 }];
    const { sim, w, others, bot } = scene(at);
    for (let i = 0; i < 30 * 15; i++) {
      Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2, headYaw: 0 });
      others.forEach((s, k) => Object.assign(s, at[k]));
      bot.think(sim.botView(w.id), sim.dt);
      sim.step([emptyCommand(w.id, Math.PI / 2)]);
    }
    const [alone, a, b] = others.map((s) => bot.suspicionOf(s.id));
    expect(alone).toBeGreaterThan(40);
    expect(Math.max(a, b)).toBeLessThan(alone / 3);
  });

  it('un bot rimasto solo torna vicino alle altre', () => {
    const at = [{ x: 18, z: 0 }, { x: 18, z: 1.5 }];
    const { sim, w, others, bot } = scene(at);
    for (let i = 0; i < 30 * 40; i++) {
      others.forEach((s, k) => Object.assign(s, at[k]));
      sim.step([{ ...bot.think(sim.botView(w.id), sim.dt), fire: false }]);
      if (Math.hypot(w.x - 18, w.z) < 5) return;
    }
    expect.unreachable('è rimasto lontano dal gregge');
  });

  it('non spara se in mezzo c\'è una pecora', () => {
    const shots = (between: boolean): number => {
      const at = [{ x: 12, z: 0 }, between ? { x: 6, z: 0 } : { x: 6, z: 6 }];
      const { sim, w, others, bot } = scene(at);
      let n = 0;
      for (let i = 0; i < 30 * 40; i++) {
        others.forEach((s, k) => Object.assign(s, { ...at[k], alive: true }));
        Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2, headYaw: 0 });
        const view = sim.botView(w.id);
        // Sospetto altissimo sulla pecora in fondo.
        const rec = bot.sus.get(others[0].id);
        if (rec) rec.value = 200;
        const cmd = bot.think(view, sim.dt);
        n += sim.step([cmd]).filter((e) => e.type === 'shot').length;
      }
      return n;
    };
    expect(shots(false)).toBeGreaterThan(0);
    expect(shots(true)).toBe(0);
  });
});

describe('niente testa che dice di no', () => {
  it('il corpo non segue le spinte della calca', () => {
    expect(turnsWithMotion(1, 0, 1, 0)).toBe(true);
    expect(turnsWithMotion(0, 0.8, 1, 0)).toBe(false);
    expect(turnsWithMotion(-0.8, 0, 1, 0)).toBe(false);
    expect(turnsWithMotion(0.1, 0.5, 4.8, 0)).toBe(false);
  });

  it('in partita nessun bot resta a dondolare sul posto a lungo', () => {
    const cfg = cloneConfig();
    const sim = new Simulation({ seed: 7010, config: cfg, mode: new ClassicMode(240, 5) });
    const bots = sim.agentIds.map((id, i) => new BotBrain(id, cfg.bots.difficulty.medium, new Rng(deriveSeed(7010, 1000 + i)), cfg, sim.world));
    // Per ogni bot: verso dell'ultima girata del corpo, cambi di verso e dove si trovava.
    const track = new Map(bots.map((b) => [b.id, { yaw: 0, dir: 0, flips: [] as { t: number; x: number; z: number }[] }]));
    let worst = 0;
    while (!sim.result && sim.time < 150) {
      sim.step(bots.filter((b) => sim.sheep[b.id].alive).map((b) => ({ ...b.think(sim.botView(b.id), sim.dt), fire: false })));
      for (const [id, k] of track) {
        const s = sim.sheep[id];
        const d = Math.atan2(Math.sin(s.yaw - k.yaw), Math.cos(s.yaw - k.yaw));
        if (Math.abs(d) < 0.2) continue;
        if (Math.sign(d) !== k.dir) k.flips.push({ t: sim.time, x: s.x, z: s.z });
        k.dir = Math.sign(d);
        k.yaw = s.yaw;
        k.flips = k.flips.filter((f) => sim.time - f.t < 5 && Math.hypot(f.x - s.x, f.z - s.z) < 1);
        worst = Math.max(worst, k.flips.length);
      }
    }
    expect(worst).toBeLessThan(8);
  });
});

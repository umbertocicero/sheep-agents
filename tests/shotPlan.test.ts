import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { chooseShotResponse, type ShotChoice, type ShotSituation } from '../src/bots/shotPlan';
import { cloneConfig } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';

const BASE: ShotSituation = { dist: 12, boldness: 0.5, ready: true, exposed: false, sawGun: false, progress: 0.5 };

function counts(s: Partial<ShotSituation>): Record<ShotChoice, number> {
  const cfg = cloneConfig();
  const rng = new Rng(5);
  const n: Record<ShotChoice, number> = { blend: 0, investigate: 0, chase: 0 };
  for (let i = 0; i < 2000; i++) n[chooseShotResponse({ ...BASE, ...s }, rng, cfg)]++;
  return n;
}

/** Un bot e uno sparo a 16 m: distanza più piccola e più grande raggiunta dal punto dello sparo. */
function react(choice: ShotChoice): { min: number; max: number; end: number } {
  const cfg = cloneConfig();
  const p = cfg.bots.shotPlan;
  Object.assign(p, { noise: 0, blend: choice === 'blend' ? 9 : 0, investigate: choice === 'investigate' ? 9 : 0, chaseBold: 0, chaseNear: choice === 'chase' ? 9 : 0 });
  Object.assign(cfg.bots.difficulty.medium, { ignoreChance: 0, wrongReactChance: 0, warmupMin: 10, warmupMax: 20 });
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const w = sim.sheep.find((s) => s.role === 'bot')!;
  // Una pecora vera resta viva, lontana e nascosta alla vista: con soli agenti comincerebbe il finale.
  const extra = sim.sheep.find((s) => s.role === 'normal')!;
  for (const s of sim.sheep) if (s !== w && s !== extra) s.alive = false;
  // Qui non ha vicine da imitare: non le aspetta.
  cfg.panic.aloneMin = cfg.panic.aloneMax = 0;
  Object.assign(w, { x: 0, z: 0 });
  const bot = new BotBrain(w.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world);
  const at = { x: -16, z: 0 };
  let min = Infinity;
  let max = 0;
  let d = 0;
  for (let i = 0; i < 30 * 50; i++) {
    // Dopo 20 s la pistola del bot è pronta.
    if (i === 30 * 21) {
      Object.assign(w, { x: 0, z: 0 });
      sim.triggerPanic('shot', at.x, at.z, sim.playerId);
    }
    Object.assign(extra, { x: 27, z: 19, vx: 0, vz: 0 });
    sim.step([bot.think(sim.botView(w.id), sim.dt)]);
    if (i <= 30 * 21) continue;
    d = Math.hypot(w.x - at.x, w.z - at.z);
    min = Math.min(min, d);
    max = Math.max(max, d);
    if (i === 30 * 26 && choice === 'chase') expect(min).toBeLessThan(8);
  }
  return { min, max, end: d };
}

describe('dopo uno sparo altrui', () => {
  it('nella stessa situazione i bot fanno scelte diverse', () => {
    const n = counts({});
    for (const k of ['blend', 'investigate', 'chase'] as const) expect(n[k]).toBeGreaterThan(100);
  });

  it('chi è scoperto si nasconde, chi non può sparare non rincorre', () => {
    expect(counts({ exposed: true }).blend).toBe(2000);
    expect(counts({ ready: false }).chase).toBe(0);
  });

  it('vicinanza e carattere spingono a rincorrere', () => {
    expect(counts({ dist: 4 }).chase).toBeGreaterThan(counts({ dist: 22 }).chase);
    expect(counts({ boldness: 1 }).chase).toBeGreaterThan(counts({ boldness: 0 }).chase);
  });

  it('chi rincorre va subito sul posto, chi indaga prima scappa e poi ci torna, gli altri scappano', () => {
    expect(react('chase').min).toBeLessThan(8);
    const inv = react('investigate');
    expect(inv.max).toBeGreaterThan(18);
    expect(inv.min).toBeLessThan(10);
    expect(react('blend').max).toBeGreaterThan(18);
  });
});

import { describe, expect, it } from 'vitest';
import { createBots, dealProfiles } from '../src/bots/botBrain';
import { chooseShotResponse, type ShotChoice } from '../src/bots/shotPlan';
import { cloneConfig, type ProfileName } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';

const cfg = cloneConfig();
const NAMES = Object.keys(cfg.bots.profiles) as ProfileName[];

/** Cosa sceglie un carattere dopo 400 spari sentiti a media distanza. */
function choices(name: ProfileName): Record<ShotChoice, number> {
  const p = cfg.bots.profiles[name];
  const n: Record<ShotChoice, number> = { blend: 0, investigate: 0, chase: 0 };
  const rng = new Rng(7);
  for (let i = 0; i < 400; i++) {
    n[chooseShotResponse({ dist: 12, boldness: p.boldness, bias: p, ready: true, exposed: false, sawGun: false, progress: 0.4 }, rng, cfg)]++;
  }
  return n;
}

describe('caratteri dei bot', () => {
  it('ogni partita ha tutti e cinque i caratteri, in ordine diverso ma ripetibile', () => {
    for (let seed = 1; seed < 20; seed++) expect([...dealProfiles(seed, cfg)].sort()).toEqual([...NAMES].sort());
    expect(dealProfiles(3, cfg)).toEqual(dealProfiles(3, cfg));
    expect(new Set(Array.from({ length: 20 }, (_, s) => dealProfiles(s, cfg)[0])).size).toBeGreaterThan(2);
  });

  it('dopo uno sparo ognuno sceglie a modo suo', () => {
    expect(choices('aggressive').chase).toBeGreaterThan(300);
    expect(choices('investigator').investigate).toBeGreaterThan(300);
    expect(choices('mimic').blend).toBeGreaterThan(380);
    expect(choices('cautious').chase).toBe(0);
  });

  it('in partita l’aggressivo spara più spesso del prudente e del mimetico', () => {
    const shots: Record<string, number> = {};
    const time: Record<string, number> = {};
    for (let seed = 100; seed < 118; seed++) {
      const c = cloneConfig();
      const sim = new Simulation({ seed, config: c, mode: new ClassicMode(240, c.flock.botAgents) });
      const bots = createBots(sim.agentIds.filter((id) => id !== sim.playerId), c.bots.difficulty.medium, seed, c, sim.world);
      const deal = dealProfiles(seed, c);
      while (!sim.result && sim.time < 200) {
        const alive = bots.filter((b) => sim.sheep[b.id].alive);
        sim.step(alive.map((b) => b.think(sim.botView(b.id), sim.dt)));
        for (const b of alive) time[deal[bots.indexOf(b)]] = (time[deal[bots.indexOf(b)]] ?? 0) + sim.dt;
      }
      bots.forEach((b, i) => { shots[deal[i]] = (shots[deal[i]] ?? 0) + sim.sheep[b.id].agent!.shotsFired; });
    }
    const rate = (n: ProfileName): number => shots[n] / time[n];
    expect(rate('aggressive')).toBeGreaterThan(rate('cautious') * 1.25);
    expect(rate('aggressive')).toBeGreaterThan(rate('mimic') * 1.25);
  }, 60000);
});

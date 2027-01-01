import { describe, expect, it } from 'vitest';
import { createBots } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { MatchRecorder, parseMatchStats, type MatchStats } from '../src/sim/matchStats';
import { ClassicMode } from '../src/sim/modes/classic';
import { OnlineMode } from '../src/sim/modes/online';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand, type SimEvent } from '../src/sim/types';

/** Una partita intera di soli bot. */
function play(seed: number): { stats: MatchStats; events: SimEvent[]; sim: Simulation } {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed, config: cfg, mode: new ClassicMode(cfg.sim.matchDuration, cfg.flock.botAgents) });
  const bots = createBots([...sim.agentIds], cfg.bots.difficulty.medium, seed, cfg, sim.world);
  const rec = new MatchRecorder(sim);
  const events: SimEvent[] = [];
  while (!sim.result && sim.time < 900) {
    const now = sim.step(bots.filter((b) => sim.sheep[b.id].alive).map((b) => b.think(sim.botView(b.id), sim.dt)));
    rec.tick(now);
    events.push(...now);
  }
  return { stats: rec.finish({ source: 'sim', difficulty: 'medium' }), events, sim };
}

describe('statistiche di partita', () => {
  const { stats, events, sim } = play(4242);

  it('contano ciò che è successo', () => {
    const agents = new Set(sim.sheep.filter((s) => s.agent).map((s) => s.id));
    const count = (t: SimEvent['type']) => events.filter((e) => e.type === t).length;
    const sum = (k: 'shots' | 'draws' | 'jumps' | 'kills' | 'innocent' | 'fed' | 'bleats') => stats.agents.reduce((n, a) => n + a[k], 0);
    expect(sum('shots')).toBe(count('shot'));
    expect(sum('draws')).toBe(count('draw'));
    expect(sum('jumps')).toBe(count('jump'));
    expect(sum('bleats')).toBe(events.filter((e) => e.type === 'bleat' && agents.has(e.id)).length);
    expect(sum('kills')).toBe(events.filter((e) => e.type === 'eliminated' && e.wasAgent).length);
    expect(sum('innocent') + sum('fed') + stats.boltKills).toBe(events.filter((e) => e.type === 'eliminated' && !e.wasAgent).length);
    expect(stats.agents.filter((a) => a.won)).toHaveLength(1);
    expect(stats.agents.filter((a) => a.diedAt === null)).toHaveLength(1);
    expect(stats.outcome).toBe('last-standing');
    expect(stats.seed).toBe(4242);
  });

  it('misurano la pausa più lunga senza spari né spaventi', () => {
    const { stats } = play(3);
    expect(stats.quiet).toBeGreaterThan(0);
    expect(stats.quiet).toBeLessThanOrEqual(stats.duration);
  });

  it('sono identiche rigiocando lo stesso seed', () => {
    expect(play(4242).stats).toEqual(stats);
  });

  it('passano intatte dal controllo del server', () => {
    expect(parseMatchStats(JSON.parse(JSON.stringify(stats)))).toEqual(stats);
    const full = { ...stats, player: 'imita', agents: stats.agents.map((a) => ({ ...a, suspectedReal: 3, suspectedAgents: 1 })) };
    expect(parseMatchStats(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it('chi abbandona online resta nel conto, e ciò che fa la sua pecora dopo non è suo', () => {
    const cfg = cloneConfig();
    const mode = new OnlineMode(cfg.sim.matchDuration, 3);
    const s = new Simulation({ seed: 5, config: cfg, mode });
    const rec = new MatchRecorder(s);
    const [gone] = mode.humanIds;
    const dancer = mode.humanIds[1];
    rec.tick(s.step([{ ...emptyCommand(gone), graze: true }, { ...emptyCommand(dancer), dance: true }]));
    s.releaseAgent(gone);
    for (let i = 0; i < 300; i++) rec.tick(s.step([]));
    const r = rec.finish({ source: 'online' });
    expect(r.outcome).toBe('quit');
    expect(r.agents.map((a) => a.left)).toEqual([true, false, false]);
    expect(r.agents[0].grazeTime).toBeLessThan(0.2);
    expect(r.agents[1].dances).toBe(1);
    expect(r.agents.every((a) => a.kind === 'human')).toBe(true);
  });

  it('dati falsi o in più non passano', () => {
    const bad = (change: object) => parseMatchStats({ ...stats, ...change });
    expect(bad({ duration: 1e9 })).toBeNull();
    expect(bad({ seed: -1 })).toBeNull();
    expect(bad({ source: 'altro' })).toBeNull();
    expect(bad({ version: '<img src=x>' })).toBeNull();
    expect(bad({ agents: [] })).toBeNull();
    expect(bad({ agents: [{ ...stats.agents[0], kills: 'tanti' }] })).toBeNull();
    expect(parseMatchStats(null)).toBeNull();
    expect(bad({ name: 'Anna' })).not.toHaveProperty('name');
  });
});

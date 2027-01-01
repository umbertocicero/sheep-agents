import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { LabMatch } from '../src/lab/labMatch';
import { runMatch } from '../src/lab/run';
import { chanceOf, seedReports, situations, spread } from '../src/lab/fairness';
import { share, summarize } from '../src/lab/summary';
import { createBots } from '../src/bots/botBrain';
import { parseMatchStats, type AgentStats, type MatchStats } from '../src/sim/matchStats';
import { Rng } from '../src/sim/rng';

describe('partite simulate', () => {
  it('la stessa partita dà sempre le stesse statistiche, nel formato comune', () => {
    const setup = { seed: 1000, difficulty: 'hard', player: 'bot' } as const;
    const a = runMatch(setup);
    expect(runMatch(setup)).toEqual(a);
    const { botSeed, identity, ...common } = a;
    expect(identity).toHaveLength(6);
    expect(botSeed).toBe(1000);
    expect(parseMatchStats(JSON.parse(JSON.stringify(a)))).toEqual(common);
    expect(a.agents).toHaveLength(6);
    expect(a.agents.every((x) => x.kind === 'bot' && x.profile)).toBe(true);
    // Chi colpisce un agente o una pecora vera aveva puntato qualcuno.
    for (const x of a.agents) if (x.shots) expect(x.suspectedReal! + x.suspectedAgents!).toBeGreaterThan(0);
  }, 60_000);

  it('i bot sono gli stessi che si incontrano nel gioco con quel seed', () => {
    const { brains, sim } = new LabMatch({ seed: 5, difficulty: 'easy', player: 'bot' });
    const cfg = cloneConfig();
    const game = createBots(sim.agentIds.filter((id) => id !== sim.playerId), cfg.bots.difficulty.easy, 5, cfg, sim.world);
    game.forEach((b, i) => {
      expect(brains[i].id).toBe(b.id);
      expect(brains[i].think(sim.botView(b.id), sim.dt)).toEqual(b.think(sim.botView(b.id), sim.dt));
    });
  });

  it('il seme dei bot cambia le decisioni ma non le posizioni', () => {
    const a = new LabMatch({ seed: 5, botSeed: 1, difficulty: 'easy', player: 'bot' });
    const b = new LabMatch({ seed: 5, botSeed: 2, difficulty: 'easy', player: 'bot' });
    expect(a.sim.agentIds).toEqual(b.sim.agentIds);
    expect(a.sim.sheep.map((s) => [s.x, s.z])).toEqual(b.sim.sheep.map((s) => [s.x, s.z]));
    expect([...a.profiles.values()]).not.toEqual([...b.profiles.values()]);
  });

  it('chi imita non spara mai, chi sta fermo non si sposta', () => {
    for (const player of ['imita', 'fermo'] as const) {
      const m = new LabMatch({ seed: 9, difficulty: 'easy', player });
      const p = m.sim.player!;
      let walked = 0;
      while (!m.done && p.alive && m.sim.time < 60) {
        m.step();
        walked = Math.max(walked, Math.hypot(p.dvx, p.dvz));
      }
      expect(p.agent!.shotsFired).toBe(0);
      // Le altre possono spingerlo, anche di qualche metro: conta che non cammini da sé.
      if (player === 'fermo') expect(walked).toBe(0);
    }
  }, 60_000);

  it('l\'intervallo di una percentuale si stringe con le prove', () => {
    const few = share(5, 10);
    const many = share(500, 1000);
    expect(few.value).toBe(many.value);
    expect(few.high - few.low).toBeGreaterThan(3 * (many.high - many.low));
    expect(share(0, 20).low).toBe(0);
    expect(share(0, 20).high).toBeGreaterThan(0.1);
  });

  it('il riassunto non conta come errori dei bot le pecore uccise dai fulmini', () => {
    const m = runMatch({ seed: 1001, difficulty: 'medium', player: 'imita' });
    const s = summarize([m], 240);
    expect(m.boltKills).toBeGreaterThan(0);
    expect(s.innocent).toBe(m.agents.reduce((n, a) => n + a.innocent, 0));
    expect(s.player!.played).toBe(1);
    expect(s.bots.played).toBe(5);
  }, 60_000);
});

describe('bilanciamento per seed', () => {
  /** Una partita finta tra 6 agenti in fila, uno ogni 2 m, vinta da `winner`. */
  const fake = (seed: number, winner: number): MatchStats => ({
    seed, duration: 100, agents: Array.from({ length: 6 }, (_, i) => ({ won: i === winner, innocent: 0, start: { x: i * 2, z: 0 }, diedAt: i === winner ? null : 50 } as AgentStats)),
  } as MatchStats);

  it('trova la partenza in cui vince quasi sempre lo stesso', () => {
    const fair = [0, 1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5].map((w) => fake(1, w));
    const unfair = [2, 2, 2, 2, 2, 2, 2, 2, 2, 0, 1, 5].map((w) => fake(2, w));
    const [worst, best] = seedReports([...fair, ...unfair]);
    expect([worst.seed, worst.best, worst.wins[2]]).toEqual([2, 2, 9]);
    expect(worst.chance).toBeLessThan(0.001);
    expect(best.chance).toBeGreaterThan(0.99);
  });

  it('se decide il caso la partenza non conta e pochi seed sembrano sbilanciati', () => {
    const rng = new Rng(3);
    const all = Array.from({ length: 200 * 12 }, (_, i) => fake(i % 200, rng.int(6)));
    const reports = seedReports(all);
    expect(spread(reports)).toBeGreaterThan(0.85);
    expect(spread(reports)).toBeLessThan(1.15);
    expect(reports.filter((r) => r.chance < 0.05).length).toBeLessThan(20);
    expect(chanceOf(0, 12, 6, rng)).toBe(1);
  });

  it('confronta chi parte in mezzo e chi al bordo', () => {
    const [middle, , edge] = situations(Array.from({ length: 30 }, () => fake(1, 0)), { x: 0, z: 0 }, 240);
    expect([middle.from, edge.to]).toEqual([0, 10]);
    expect(middle.wins.value).toBeCloseTo(0.5);
    expect(edge.wins.value).toBe(0);
    expect(edge.early.value).toBe(1);
  });
});

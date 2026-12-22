import type { GameMode } from './gameMode';
import { compareTally } from '../score';
import type { Sheep, Simulation } from '../simulation';
import type { MatchResult } from '../types';

/** A tempo scaduto vince, tra i vivi, chi è primo in classifica; se i primi sono pari è pareggio. */
export function timeoutResult(alive: readonly Sheep[], endedAt: number): MatchResult {
  const tally = (s: Sheep) => ({ kills: s.agent!.kills, innocent: s.agent!.innocentHits });
  const [first, second] = [...alive].sort((a, b) => compareTally(tally(a), tally(b)));
  if (compareTally(tally(first), tally(second)) === 0) return { winnerId: null, draw: true, reason: 'timeout-draw', endedAt };
  return { winnerId: first.id, draw: false, reason: 'timeout-points', endedAt };
}

/**
 * "Ultimo agente": 1 giocatore + N bot nascosti nel gregge.
 * Vince l'ultimo agente vivo; a tempo scaduto chi ha più punti;
 * altrimenti pareggio. Se il giocatore viene eliminato i bot continuano e lui guarda.
 */
export class ClassicMode implements GameMode {
  readonly id = 'classic';
  readonly name = 'Ultimo agente';

  constructor(readonly duration: number, private readonly bots: number) {}

  assignRoles(sim: Simulation): void {
    const ids = sim.rng.shuffle(sim.sheep.map((s) => s.id));
    sim.makeAgent(ids[0], 'player');
    for (let i = 1; i <= this.bots; i++) sim.makeAgent(ids[i], 'bot');
  }

  evaluate(sim: Simulation): MatchResult | null {
    const agents = sim.sheep.filter((s) => s.agent);
    const alive = agents.filter((s) => s.alive);
    const endedAt = sim.time;
    if (alive.length === 1) return { winnerId: alive[0].id, draw: false, reason: 'last-standing', endedAt };
    if (alive.length === 0) return { winnerId: null, draw: true, reason: 'all-dead', endedAt };
    return sim.time >= this.duration - 1e-9 ? timeoutResult(alive, endedAt) : null;
  }
}

import { compareTally } from '../score';
import type { Sheep, Simulation } from '../simulation';
import type { Storm } from '../storm';
import type { MatchResult } from '../types';

/** Scaduto lo scontro finale vince, tra i vivi, chi è primo in classifica; se i primi sono pari è pareggio. */
function timeoutResult(alive: readonly Sheep[], endedAt: number): MatchResult {
  const tally = (s: Sheep) => ({ kills: s.agent!.kills, innocent: s.agent!.innocentHits });
  const [first, second] = [...alive].sort((a, b) => compareTally(tally(a), tally(b)));
  if (compareTally(tally(first), tally(second)) === 0) return { winnerId: null, draw: true, reason: 'timeout-draw', endedAt };
  return { winnerId: first.id, draw: false, reason: 'timeout-points', endedAt };
}

/**
 * Regola comune alle partite da soli e online: vince l'ultimo agente vivo. A tempo
 * scaduto i fulmini abbattono le pecore vere; se dopo lo scontro finale resta più
 * di un agente, decidono i punti.
 */
export function lastAgentResult(sim: Simulation, duration: number, storm: Storm): MatchResult | null {
  const alive = sim.aliveAgents();
  const endedAt = sim.time;
  if (alive.length === 1) return { winnerId: alive[0].id, draw: false, reason: 'last-standing', endedAt };
  if (alive.length === 0) return { winnerId: null, draw: true, reason: 'all-dead', endedAt };
  if (sim.time < duration - 1e-9) return null;
  storm.update(sim);
  return storm.over(sim) ? timeoutResult(alive, endedAt) : null;
}

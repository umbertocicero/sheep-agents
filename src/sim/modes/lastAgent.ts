import type { Simulation } from '../simulation';
import type { Storm } from '../storm';
import type { MatchResult } from '../types';

/**
 * Regola comune alle partite da soli e online: vince l'ultimo agente vivo, senza
 * limite di tempo. Allo scadere di `duration` i fulmini abbattono le pecore vere.
 */
export function lastAgentResult(sim: Simulation, duration: number, storm: Storm): MatchResult | null {
  const alive = sim.aliveAgents();
  const endedAt = sim.time;
  if (alive.length === 1) return { winnerId: alive[0].id, draw: false, reason: 'last-standing', endedAt };
  if (alive.length === 0) return { winnerId: null, draw: true, reason: 'all-dead', endedAt };
  if (sim.time >= duration - 1e-9) storm.update(sim);
  return null;
}

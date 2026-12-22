import type { GameMode } from './gameMode';
import type { Simulation } from '../simulation';
import type { MatchResult } from '../types';
import { timeoutResult } from './classic';
import { Storm } from '../storm';

/**
 * "Ultimo agente" con più persone: gli agenti sono solo le persone collegate,
 * senza bot. La morte di una persona non chiude la partita: finisce quando
 * resta un agente. A tempo scaduto i fulmini abbattono le pecore vere; se dopo lo
 * scontro finale resta più di un agente, decidono i punti.
 */
export class OnlineMode implements GameMode {
  readonly id = 'online';
  readonly name = 'Ultimo agente online';
  /** Pecore guidate da persone, nell'ordine dei giocatori. */
  humanIds: number[] = [];
  readonly storm = new Storm();

  constructor(readonly duration: number, private readonly humans: number) {}

  assignRoles(sim: Simulation): void {
    const ids = sim.rng.shuffle(sim.sheep.map((s) => s.id));
    this.humanIds = ids.slice(0, this.humans);
    for (const id of this.humanIds) sim.makeAgent(id, 'player');
    // Online non esiste "il" giocatore.
    sim.playerId = -1;
  }

  evaluate(sim: Simulation): MatchResult | null {
    const alive = sim.aliveAgents();
    const endedAt = sim.time;
    if (alive.length === 1) return { winnerId: alive[0].id, draw: false, reason: 'last-standing', endedAt };
    if (alive.length === 0) return { winnerId: null, draw: true, reason: 'all-dead', endedAt };
    if (sim.time < this.duration - 1e-9) return null;
    this.storm.update(sim);
    return this.storm.over(sim) ? timeoutResult(alive, endedAt) : null;
  }
}

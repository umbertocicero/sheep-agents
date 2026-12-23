import type { GameMode } from './gameMode';
import type { Simulation } from '../simulation';
import type { MatchResult } from '../types';
import { lastAgentResult } from './lastAgent';
import { Storm } from '../storm';

/**
 * "Ultimo agente" con più persone: gli agenti sono solo le persone collegate,
 * senza bot. La morte di una persona non chiude la partita: le regole di
 * fine partita sono in `lastAgentResult`.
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
    return lastAgentResult(sim, this.duration, this.storm);
  }
}

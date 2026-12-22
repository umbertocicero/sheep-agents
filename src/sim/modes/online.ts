import type { GameMode } from './gameMode';
import type { Simulation } from '../simulation';
import type { MatchResult } from '../types';
import { timeoutResult } from './classic';

/**
 * "Ultimo agente" con più persone: la morte di una persona non chiude la
 * partita. Finisce quando resta un agente, scade il tempo o non ci sono più
 * persone in gioco.
 */
export class OnlineMode implements GameMode {
  readonly id = 'online';
  readonly name = 'Ultimo agente online';
  /** Pecore guidate da persone, nell'ordine dei giocatori. */
  humanIds: number[] = [];
  /** Pecore ancora guidate da persone (chi abbandona passa a un bot). */
  readonly controlled = new Set<number>();

  constructor(readonly duration: number, private readonly humans: number, private readonly bots: number) {}

  assignRoles(sim: Simulation): void {
    const ids = sim.rng.shuffle(sim.sheep.map((s) => s.id));
    this.humanIds = ids.slice(0, this.humans);
    for (const id of this.humanIds) {
      sim.makeAgent(id, 'player');
      this.controlled.add(id);
    }
    for (const id of ids.slice(this.humans, this.humans + this.bots)) sim.makeAgent(id, 'bot');
    // Online non esiste "il" giocatore.
    sim.playerId = -1;
  }

  evaluate(sim: Simulation): MatchResult | null {
    const alive = sim.aliveAgents();
    const endedAt = sim.time;
    if (alive.length === 1) return { winnerId: alive[0].id, draw: false, reason: 'last-standing', endedAt };
    if (alive.length === 0) return { winnerId: null, draw: true, reason: 'all-dead', endedAt };
    if (!alive.some((s) => this.controlled.has(s.id))) return { winnerId: null, draw: false, reason: 'bots-win', endedAt };
    return sim.time >= this.duration - 1e-9 ? timeoutResult(alive, endedAt) : null;
  }
}

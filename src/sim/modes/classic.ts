import type { GameMode } from './gameMode';
import { lastAgentResult } from './lastAgent';
import type { Simulation } from '../simulation';
import { Storm } from '../storm';
import type { MatchResult } from '../types';

/**
 * "Ultimo agente": 1 giocatore + N bot nascosti nel gregge.
 * Le regole di fine partita sono in `lastAgentResult`. Se il giocatore viene eliminato i bot continuano e lui guarda.
 */
export class ClassicMode implements GameMode {
  readonly id = 'classic';
  readonly name = 'Ultimo agente';

  readonly storm = new Storm();

  constructor(readonly duration: number, private readonly bots: number) {}

  assignRoles(sim: Simulation): void {
    const ids = sim.rng.shuffle(sim.sheep.map((s) => s.id));
    sim.makeAgent(ids[0], 'player');
    for (let i = 1; i <= this.bots; i++) sim.makeAgent(ids[i], 'bot');
  }

  evaluate(sim: Simulation): MatchResult | null {
    return lastAgentResult(sim, this.duration, this.storm);
  }
}

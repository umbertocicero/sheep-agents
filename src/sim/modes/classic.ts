import type { GameMode } from './gameMode';
import type { Sheep, Simulation } from '../simulation';
import type { MatchResult } from '../types';

/** A tempo scaduto vince chi ha più eliminazioni; a pari merito è pareggio. */
export function timeoutResult(alive: readonly Sheep[], endedAt: number): MatchResult {
  let best = -1;
  let bestId: number | null = null;
  let tie = false;
  for (const a of alive) {
    const k = a.agent!.kills;
    if (k > best) {
      best = k;
      bestId = a.id;
      tie = false;
    } else if (k === best) tie = true;
  }
  if (tie || best <= 0) return { winnerId: null, draw: true, reason: 'timeout-draw', endedAt };
  return { winnerId: bestId, draw: false, reason: 'timeout-kills', endedAt };
}

/**
 * "Ultimo agente": 1 giocatore + N bot nascosti nel gregge.
 * Vince l'ultimo agente vivo; a tempo scaduto chi ha più eliminazioni;
 * altrimenti pareggio. Se il giocatore viene eliminato la partita finisce.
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
    const player = sim.sheep[sim.playerId];
    if (player && !player.alive) {
      return { winnerId: alive.length === 1 ? alive[0].id : null, draw: false, reason: 'player-eliminated', endedAt };
    }
    if (alive.length === 1) return { winnerId: alive[0].id, draw: false, reason: 'last-standing', endedAt };
    if (alive.length === 0) return { winnerId: null, draw: true, reason: 'all-dead', endedAt };
    return sim.time >= this.duration - 1e-9 ? timeoutResult(alive, endedAt) : null;
  }
}

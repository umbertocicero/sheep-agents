import type { MatchResult } from '../types';
import type { Simulation } from '../simulation';

/** Interfaccia per le modalità di gioco: se ne possono aggiungere altre. */
export interface GameMode {
  readonly id: string;
  readonly name: string;
  readonly duration: number;
  /** Assegna i ruoli (giocatore, bot) alle pecore appena create. */
  assignRoles(sim: Simulation): void;
  /** Chiamata dopo ogni tick: null se la partita continua. */
  evaluate(sim: Simulation): MatchResult | null;
}

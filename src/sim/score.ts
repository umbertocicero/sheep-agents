import { CONFIG } from '../config';

export interface Tally {
  /** Agenti eliminati. */
  kills: number;
  /** Pecore vere colpite. */
  innocent: number;
}

/** Punti di un agente: può andare sotto zero. */
export function points(t: Tally): number {
  return t.kills * CONFIG.score.agent - t.innocent * CONFIG.score.innocent;
}

/** Ordine di classifica: più punti, poi più agenti eliminati. Zero = parità vera. */
export function compareTally(a: Tally, b: Tally): number {
  return points(b) - points(a) || b.kills - a.kills;
}

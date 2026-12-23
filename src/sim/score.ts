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

/** Punti di chi è in testa tra i vivi; null finché nessuno è sopra lo zero. */
export function leadPoints(list: readonly { points: number; out: boolean }[]): number | null {
  const best = Math.max(0, ...list.filter((x) => !x.out).map((x) => x.points));
  return best > 0 ? best : null;
}

/** Solo il numero, con il segno meno tipografico. */
export function pointsNumber(n: number): string {
  return `${n < 0 ? '−' : ''}${Math.abs(n)}`;
}

export function pointsLabel(n: number): string {
  return `${pointsNumber(n)} ${Math.abs(n) === 1 ? 'punto' : 'punti'}`;
}

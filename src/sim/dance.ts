import type { Config } from '../config';
import { lerp } from './math';

/** Battute del balletto: passi (`dancePose`) e musica (`Sfx.dances`) seguono lo stesso conto. */
export const DANCE_BEATS = 8;

/** Stato del balletto, come il salto un'abilità dei soli agenti: stesse regole per simulazione e previsione online. */
export interface Dancer {
  /** Secondi dall'inizio del balletto; negativo = non balla. */
  danceT: number;
}

/** Avanza il balletto di un tick. Richiederlo mentre si balla lo interrompe; `blocked` è un'altra azione in corso. */
export function stepDance(d: Dancer, wants: boolean, blocked: boolean, cfg: Config, dt: number): void {
  if (blocked) d.danceT = -1;
  else if (wants) d.danceT = d.danceT < 0 ? dt : -1;
  else if (d.danceT >= 0) {
    d.danceT += dt;
    if (d.danceT >= cfg.dance.duration) d.danceT = -1;
  }
}

/** Fase da mostrare: 0 = non balla, poi fino a 1. */
export function dancePhase(d: Dancer, cfg: Config): number {
  return d.danceT < 0 ? 0 : d.danceT / cfg.dance.duration;
}

/** Interpola due fasi; quando il balletto finisce resta sull'ultimo passo invece di tornare indietro. */
export function lerpDance(a: number, b: number, k: number): number {
  return b >= a ? lerp(a, b, k) : k < 1 ? a : b;
}

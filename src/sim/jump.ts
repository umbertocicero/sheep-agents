import * as Math from './exactMath';
import type { Config } from '../config';
import { clamp, lerp } from './math';

/** Stato del salto, abilità dei soli agenti: stesse regole per giocatori, bot e previsione online. */
export interface Jumper {
  vx: number;
  vz: number;
  /** Secondi dallo stacco (grande = non ha saltato di recente). */
  jumpT: number;
  /** Stacco in corsa: all'atterraggio rotola. */
  jumpRoll: boolean;
  /** Velocità allo stacco: fino alla fine del salto non si cambia direzione. */
  jumpVx: number;
  jumpVz: number;
}

export const newJump = () => ({ jumpT: 99, jumpRoll: false, jumpVx: 0, jumpVz: 0 });

const duration = (j: Jumper, cfg: Config): number => cfg.jump.airTime + (j.jumpRoll ? cfg.jump.rollTime : 0);

/** In aria o in rotolata. */
export function isJumping(j: Jumper, cfg: Config): boolean {
  return j.jumpT < duration(j, cfg);
}

/** Fase da mostrare: 0 = a terra, 0..1 = in aria, 1..2 = rotolata. */
export function jumpPhase(j: Jumper, cfg: Config): number {
  if (!isJumping(j, cfg)) return 0;
  const { airTime, rollTime } = cfg.jump;
  return j.jumpT < airTime ? j.jumpT / airTime : 1 + (j.jumpT - airTime) / rollTime;
}

/** Interpola due fasi; quando il salto finisce arriva in fondo invece di tornare indietro. */
export function lerpPhase(a: number, b: number, k: number): number {
  return lerp(a, b >= a ? b : a <= 1 ? 1 : 2, k);
}

/** Avanza il salto di un tick e, se richiesto e possibile, stacca. Restituisce la velocità imposta, o null a terra. */
export function stepJump(j: Jumper, wants: boolean, cfg: Config, dt: number): { vx: number; vz: number } | null {
  j.jumpT = Math.min(99, j.jumpT + dt);
  if (wants && j.jumpT >= duration(j, cfg) + cfg.jump.cooldown) {
    const sp = Math.hypot(j.vx, j.vz);
    const k = clamp(cfg.flock.runSpeed / (sp || 1), 0, 1);
    j.jumpT = 0;
    j.jumpRoll = sp > cfg.jump.rollMinSpeed;
    j.jumpVx = j.vx * k;
    j.jumpVz = j.vz * k;
  }
  if (!isJumping(j, cfg)) return null;
  const k = j.jumpT < cfg.jump.airTime ? 1 : cfg.jump.rollSpeed;
  return { vx: j.jumpVx * k, vz: j.jumpVz * k };
}

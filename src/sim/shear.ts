import * as Math from './exactMath';
import type { Config } from '../config';
import { grabTarget, type Catchable } from './carry';
import { lerp, wrapAngle, yawOf } from './math';

/**
 * Tosare una pecora: regole comuni a simulazione, bot e interfaccia. `shear` dice a che punto è la lana:
 * 0 = intera, fino a 1 = la stanno tosando, da 1 a 2 = nuda, finché non ricresce. Vale allo stesso modo per
 * agenti e pecore vere: la differenza sono gli occhiali, che sotto la lana porta solo un agente.
 */
export const SHORN = 1;
export const REGROWN = 2;

export interface Shearable extends Catchable {
  shear: number;
}

/** La pecora che si toserebbe adesso: la stessa che si prenderebbe in braccio, se ha ancora la lana. */
export function shearTarget(self: { id: number; x: number; z: number }, yaw: number, sheep: readonly Shearable[], cfg: Config): number | null {
  const id = grabTarget(self, yaw, sheep, cfg);
  return id !== null && sheep.some((s) => s.id === id && s.shear < SHORN) ? id : null;
}

/** `at` è nel campo visivo di `s`, cioè non alle sue spalle: da lì si accorge di chi la tosa. */
export function inSight(s: { x: number; z: number; yaw: number; headYaw: number }, at: { x: number; z: number }, cfg: Config): boolean {
  return Math.abs(wrapAngle(yawOf(at.x - s.x, at.z - s.z) - s.yaw - s.headYaw)) < cfg.shear.sight;
}

/** Quanto è nuda da vedere, da 0 a 1: la lana ricresce negli ultimi istanti. */
export function bareness(shear: number, cfg: Config): number {
  if (shear < SHORN) return 0;
  const left = (REGROWN - shear) * cfg.shear.bareTime;
  const k = Math.min(1, Math.max(0, left / cfg.shear.regrow));
  return k * k * (3 - 2 * k);
}

/** Interpola due fasi; quando la lana è ricresciuta arriva in fondo invece di tornare indietro. */
export function lerpShear(a: number, b: number, k: number): number {
  if (a >= SHORN && b < SHORN) return k < 1 ? lerp(a, REGROWN, k) : b;
  return lerp(a, b, k);
}

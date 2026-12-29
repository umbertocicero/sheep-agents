import * as Math from './exactMath';
import type { Config } from '../config';
import { clamp, lerp, wrapAngle, yawOf, type Vec2 } from './math';
import type { World } from './world';

/**
 * Prendere e lanciare una pecora: regole comuni a simulazione, previsione online e interfaccia.
 * `toss` dice a che punto è chi è stato preso: 0 = per conto suo, fino a 1 = in braccio, fino a 2 = in volo,
 * fino a 3 = rotola dopo l'atterraggio. Vale allo stesso modo per agenti e pecore vere.
 */
export const HELD = 1;
export const FLYING = 2;
export const TUMBLING = 3;

/** In braccio o in volo: non tocca terra. */
export const isAloft = (toss: number): boolean => toss > 0 && toss <= FLYING;

/** Altezza degli zoccoli da terra (m). */
export function aloftHeight(toss: number, cfg: Config): number {
  const { height, arc } = cfg.carry;
  if (!isAloft(toss)) return 0;
  if (toss <= HELD) return height * toss * toss * (3 - 2 * toss);
  const p = toss - HELD;
  return height * (1 - p) + 4 * arc * p * (1 - p);
}

/** Interpola due fasi; quando finisce arriva in fondo a quella in corso invece di tornare indietro. */
export function lerpToss(a: number, b: number, k: number): number {
  if (b >= a) return lerp(a, b, k);
  return k < 1 ? lerp(a, a > FLYING ? TUMBLING : a > HELD ? FLYING : b, k) : b;
}

/** Dove sta chi è in braccio a una pecora in (x, z) girata verso `yaw`. */
export function heldAt(s: { x: number; z: number; yaw: number }, cfg: Config): Vec2 {
  return { x: s.x + Math.sin(s.yaw) * cfg.carry.ahead, z: s.z + Math.cos(s.yaw) * cfg.carry.ahead };
}

export interface Catchable {
  id: number;
  x: number;
  z: number;
  alive: boolean;
  toss: number;
  carrying: number;
  jump: number;
}

/** La pecora che si prenderebbe adesso: la più vicina a un passo e davanti. Non dipende dai ruoli. */
export function grabTarget(self: { id: number; x: number; z: number }, yaw: number, sheep: readonly Catchable[], cfg: Config): number | null {
  const { reach, facing } = cfg.carry;
  let best: number | null = null;
  let score = Infinity;
  for (const o of sheep) {
    // Chi salta sfugge; chi ne porta già un'altra non si prende, o si farebbero le torri.
    if (o.id === self.id || !o.alive || o.toss > 0 || o.carrying >= 0 || o.jump > 0) continue;
    const dx = o.x - self.x;
    const dz = o.z - self.z;
    const d = Math.hypot(dx, dz);
    if (d > reach) continue;
    const off = Math.abs(wrapAngle(yawOf(dx, dz) - yaw));
    if (off > facing) continue;
    // Conta più dove si guarda che la distanza: nel gregge sono tutte lì attorno.
    const s = d + off;
    if (s < score) {
      score = s;
      best = o.id;
    }
  }
  return best;
}

/** Dove si atterra. `out`: oltre il recinto, dai lupi. */
export interface Landing extends Vec2 {
  out: boolean;
}

/**
 * Dove cadrà chi viene lanciato: più si guarda in alto, più lontano. Mai dentro un oggetto, e fuori dal recinto
 * solo se è vicino e la pecora è in braccio da abbastanza (`held`, in secondi).
 */
export function landingSpot(from: Vec2, yaw: number, pitch: number, world: World, cfg: Config, held = 0): Landing {
  const c = cfg.carry;
  const w = cfg.wolves;
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const want = lerp(c.throwMin, c.throwMax, clamp((pitch - LOOK_LOW) / (LOOK_HIGH - LOOK_LOW), 0, 1));
  const edge = Math.max(0, world.edge(from.x, from.z, dx, dz));
  if (held >= w.holdMin && edge <= w.reach && want > edge) {
    const far = clamp(want, edge + w.outMin, edge + w.outMax);
    const to = { x: from.x + dx * far, z: from.z + dz * far };
    // Rasente al recinto non lo si scavalca davvero, e il fienile fa da muro.
    if (world.beyond(to.x, to.z) >= 1 && world.shotHit(from.x, from.z, dx, dz, far, c.clears).dist >= far) return { ...to, out: true };
  }
  // Le balle si scavalcano, fienile e tronchi no.
  const { dist } = world.shotHit(from.x, from.z, dx, dz, want, c.clears);
  const d = dist < want ? Math.max(0, dist - cfg.flock.radius) : want;
  return { ...settle({ x: from.x + dx * d, z: from.z + dz * d }, world, cfg), out: false };
}

/** Il posto libero più vicino a un punto. */
export function settle(at: Vec2, world: World, cfg: Config): Vec2 {
  const p = world.clampInside(at.x, at.z, cfg.flock.radius);
  for (let i = 0; i < 3 && world.resolveCircle(p, cfg.flock.radius); i++);
  return p;
}

/** Limiti dello sguardo nei comandi (`lookPitch`). */
const LOOK_LOW = -0.5;
const LOOK_HIGH = 0.4;

/** Portando qualcuno lo sguardo segue la telecamera, perché decide dove va il lancio. */
export function throwPitch(cameraPitch: number, cfg: Config): number {
  return clamp((cfg.camera.pitch - cameraPitch) * 0.8, LOOK_LOW, LOOK_HIGH);
}

/** Quanto dura il volo (s). */
export function flightTime(from: Vec2, to: Vec2, cfg: Config): number {
  return cfg.carry.flightBase + cfg.carry.flightPerMeter * Math.hypot(to.x - from.x, to.z - from.z);
}

import * as Math from './exactMath';
import type { Config } from '../config';
import { MUZZLE, type Prop, type World } from './world';

interface Target {
  id: number;
  x: number;
  z: number;
  alive: boolean;
  /** Senza, è una pecora. */
  shape?: TargetShape;
  /** Quanto sta sopra il prato: in braccio o in volo (m). */
  up?: number;
}

/** Un corpo per i colpi: un uovo largo `radius`, con questo centro e mezza altezza (m). */
export interface TargetShape {
  y: number;
  half: number;
  radius: number;
}

/** Punto da cui parte la linea di un colpo. */
export interface ShotOrigin {
  x: number;
  y: number;
  z: number;
}

/** Il corpo di una pecora per i colpi: largo `hitRadius`, con questo centro e mezza altezza (m). */
const BODY_Y = 0.75;
const BODY_HALF = 0.8;

/** Quanto può stare lontano dalla pecora l'inizio della linea (m): la telecamera guarda da sopra la spalla. */
const MAX_OFFSET = 3;
const MAX_EYE = 4;

export interface Shot {
  hitId: number | null;
  /** Distanza percorsa in pianta e altezza a cui il colpo finisce. */
  dist: number;
  y: number;
  /** L'oggetto che si può rompere su cui è finito. */
  prop: Prop | null;
}

/**
 * Da dove parte la linea di tiro. Chi gioca manda il punto in cui la linea del mirino passa
 * accanto alla sua pecora; i bot sparano dalla zampa. Un punto troppo lontano viene avvicinato.
 */
export function shotOrigin(s: { x: number; z: number }, from?: ShotOrigin | null): ShotOrigin {
  if (!from || ![from.x, from.y, from.z].every(Number.isFinite)) return { x: s.x, y: MUZZLE, z: s.z };
  const dx = from.x - s.x;
  const dz = from.z - s.z;
  const k = Math.min(1, MAX_OFFSET / Math.max(Math.hypot(dx, dz), 1e-6));
  return { x: s.x + dx * k, y: Math.min(MAX_EYE, Math.max(0.05, from.y)), z: s.z + dz * k };
}

/**
 * Un colpo lungo la linea che parte da `from` in direzione `yaw` e sale di `slope`
 * metri ogni metro: prende la prima pecora, il cane o il primo oggetto, o finisce a terra.
 * La usano sia la simulazione sia il mirino, che così promette solo ciò che il
 * colpo farà davvero. `shooter` non può colpire se stesso.
 */
export function traceShot(
  shooter: number, from: ShotOrigin, yaw: number, targets: Iterable<Target>, world: World, cfg: Config, slope = 0,
): Shot {
  const { range, hitRadius } = cfg.agent;
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const stop = world.shotHit(from.x, from.z, dx, dz, range, from.y, slope);
  let { dist } = stop;
  let hitId: number | null = null;
  // Incrocio fra la linea e l'uovo, con l'altezza riportata alla scala della larghezza.
  const sheep: TargetShape = { y: BODY_Y, half: BODY_HALF, radius: hitRadius };
  for (const o of targets) {
    if (o.id === shooter || !o.alive) continue;
    const { y, half, radius } = o.shape ?? sheep;
    const k = radius / half;
    const up = slope * k;
    const a = 1 + up * up;
    const ry = (from.y - y - (o.up ?? 0)) * k;
    const rx = from.x - o.x;
    const rz = from.z - o.z;
    const b = rx * dx + rz * dz + ry * up;
    const disc = b * b - a * (rx * rx + rz * rz + ry * ry - radius * radius);
    if (disc < 0) continue;
    const root = Math.sqrt(disc);
    if (-b + root < 0) continue;
    const t = Math.max(0, (-b - root) / a);
    if (t >= dist) continue;
    hitId = o.id;
    dist = t;
  }
  return { hitId, dist, y: from.y + slope * dist, prop: hitId === null ? stop.prop : null };
}

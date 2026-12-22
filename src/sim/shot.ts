import type { Config } from '../config';
import { MUZZLE, type Prop, type World } from './world';

interface Target {
  id: number;
  x: number;
  z: number;
  alive: boolean;
}

/** Fin dove arriva una pecora in altezza (m): più in su il colpo le passa sopra. */
const SHEEP_TOP = 1.5;

export interface Shot {
  hitId: number | null;
  /** Distanza percorsa in pianta e altezza a cui il colpo finisce. */
  dist: number;
  y: number;
  /** L'oggetto che si può rompere su cui è finito. */
  prop: Prop | null;
}

/**
 * Un colpo sparato da (x, z) in direzione `yaw`, che sale di `slope` metri ogni
 * metro: prende la prima pecora o il primo oggetto sulla traiettoria, o finisce a
 * terra. La usano sia la simulazione sia il mirino, che così promette solo ciò
 * che il colpo farà davvero.
 */
export function traceShot(
  from: { id: number; x: number; z: number }, yaw: number, targets: Iterable<Target>, world: World, cfg: Config, slope = 0,
): Shot {
  const { range, hitRadius } = cfg.agent;
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const stop = world.shotHit(from.x, from.z, dx, dz, range, MUZZLE, slope);
  let { dist } = stop;
  let hitId: number | null = null;
  for (const o of targets) {
    if (o.id === from.id || !o.alive) continue;
    const rx = o.x - from.x;
    const rz = o.z - from.z;
    const t = rx * dx + rz * dz;
    if (t < 0.2 || t > dist || MUZZLE + slope * t > SHEEP_TOP) continue;
    if (Math.abs(rx * dz - rz * dx) < hitRadius) {
      hitId = o.id;
      dist = t;
    }
  }
  return { hitId, dist, y: MUZZLE + slope * dist, prop: hitId === null ? stop.prop : null };
}

import * as Math from './exactMath';
import type { Config } from '../config';
import type { World } from './world';

/** Ciò che si vede di una pecora: basta ai bot e all'etichetta di chi gioca. */
export interface Mover {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** L'ultima volta che una pecora aveva compagnia: dove stava e quando. */
export interface Company {
  x: number;
  z: number;
  at: number;
}

/**
 * Quanto un comportamento resta sospetto visto ciò che succede intorno: 1 = niente lo giustifica, 0 = è normale.
 * Lo usano sia i bot sia l'etichetta che avvisa chi gioca, così non si contraddicono.
 */
export function isolationContext(v: Mover, mate: Mover | null, last: Company | null, now: number, cfg: Config): number {
  const c = cfg.bots.context;
  if (mate && headsTo(v, mate, cfg)) return c.returning;
  // Non si è mossa: è il gregge che si è spostato. Dopo un po' però una pecora vera lo segue.
  if (last && now - last.at < c.leftBehindTime && Math.hypot(v.x - last.x, v.z - last.z) < c.leftBehindDist) return 0;
  return 1;
}

/** Correre a gregge calmo è normale se lì intorno corrono anche altre. */
export function runContext(v: Mover, others: readonly Mover[], cfg: Config): number {
  const c = cfg.bots.context;
  let n = 0;
  for (const o of others) {
    if (o !== v && Math.hypot(o.x - v.x, o.z - v.z) < c.crowdDist && Math.hypot(o.vx, o.vz) > cfg.bots.cues.runningSpeed) n++;
  }
  return n >= c.crowdRunning ? 0 : 1;
}

/** Camminare a lungo è normale se si sta raggiungendo il gregge. */
export function walkContext(v: Mover, mate: Mover | null, cfg: Config): number {
  if (!mate || Math.hypot(mate.x - v.x, mate.z - v.z) <= cfg.bots.cues.isolationDist) return 1;
  return headsTo(v, mate, cfg) ? 0 : 1;
}

/** Contro il recinto si cambia direzione per forza. */
export function fleeContext(v: Mover, world: World, cfg: Config): number {
  const c = cfg.bots.context;
  return Math.abs(v.x) > world.halfW - c.fenceDist || Math.abs(v.z) > world.halfD - c.fenceDist ? c.fence : 1;
}

/** Subito dopo uno sparo tutti si guardano intorno. */
export function stareContext(sinceShot: number, cfg: Config): number {
  const c = cfg.bots.context;
  return sinceShot < c.alertTime ? c.alert : 1;
}

/** Cammina verso `to`. */
function headsTo(v: Mover, to: Mover, cfg: Config): boolean {
  const sp = Math.hypot(v.vx, v.vz);
  const dx = to.x - v.x;
  const dz = to.z - v.z;
  return sp > cfg.bots.cues.walkingSpeed && (v.vx * dx + v.vz * dz) / (sp * (Math.hypot(dx, dz) || 1)) > cfg.bots.context.towards;
}

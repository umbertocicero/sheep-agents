import type { Config } from '../config';
import type { World } from './world';

interface Target {
  id: number;
  x: number;
  z: number;
  alive: boolean;
}

/**
 * Chi colpisce un colpo sparato da (x, z) in direzione `yaw`: la prima pecora
 * sulla traiettoria, se nessun ostacolo la copre. Mirando a terra il colpo si
 * ferma a `reach` metri. La usano sia la simulazione
 * sia il mirino, che così promette solo ciò che il colpo farà davvero.
 */
export function traceShot(
  from: { id: number; x: number; z: number }, yaw: number, targets: Iterable<Target>, world: World, cfg: Config, reach = cfg.agent.range,
): { hitId: number | null; dist: number } {
  const { hitRadius } = cfg.agent;
  const range = Math.min(cfg.agent.range, reach);
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  let hitId: number | null = null;
  let dist = range;
  for (const o of targets) {
    if (o.id === from.id || !o.alive) continue;
    const rx = o.x - from.x;
    const rz = o.z - from.z;
    const t = rx * dx + rz * dz;
    if (t < 0.2 || t > dist) continue;
    if (Math.abs(rx * dz - rz * dx) < hitRadius) {
      hitId = o.id;
      dist = t;
    }
  }
  const blocked = world.rayBlock(from.x, from.z, from.x + dx * range, from.z + dz * range) * range;
  return blocked < dist ? { hitId: null, dist: blocked } : { hitId, dist };
}

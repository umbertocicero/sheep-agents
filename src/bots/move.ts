import * as Math from '../sim/exactMath';
import type { Config } from '../config';
import type { Vec2 } from '../sim/math';
import type { Command, PublicSheep } from '../sim/types';

/** Traduce una velocità (m/s) nel comando del giocatore. */
export function setVelocity(cmd: Command, vx: number, vz: number, cfg: Config): void {
  const f = cfg.flock;
  const sp = Math.hypot(vx, vz);
  if (sp < 1e-3) return;
  if (sp > f.walkSpeed * 1.02) {
    cmd.run = true;
    const m = Math.min(1, sp / f.runSpeed);
    cmd.moveX = (vx / sp) * m;
    cmd.moveZ = (vz / sp) * m;
  } else {
    cmd.moveX = vx / f.walkSpeed;
    cmd.moveZ = vz / f.walkSpeed;
  }
}

/** Il centro delle pecore entro `radius`, compresa la propria; null se non ce n'è nessuna. */
export function centroid(self: Vec2, vs: PublicSheep[], radius: number): Vec2 | null {
  let cx = self.x;
  let cz = self.z;
  let n = 1;
  for (const v of vs) {
    if (Math.hypot(v.x - self.x, v.z - self.z) < radius) {
      cx += v.x;
      cz += v.z;
      n++;
    }
  }
  return n > 1 ? { x: cx / n, z: cz / n } : null;
}

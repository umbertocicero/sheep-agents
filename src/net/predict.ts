import type { Config } from '../config';
import { approachAngle, wrapAngle, yawOf } from '../sim/math';
import type { World } from '../sim/world';

export interface Body {
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
}

export interface LocalInput {
  moveX: number;
  moveZ: number;
  run: boolean;
  aiming: boolean;
  lookYaw: number;
}

/**
 * Un tick di movimento della propria pecora, con le stesse regole di
 * Simulation (updateAgent, integrate, updateOrientation). Gli urti con le
 * altre pecore sono approssimati: il server corregge la differenza.
 */
export function predictStep(b: Body, c: LocalInput, others: readonly { x: number; z: number }[], world: World, cfg: Config, dt: number): void {
  const f = cfg.flock;
  let mx = c.moveX;
  let mz = c.moveZ;
  const m = Math.hypot(mx, mz);
  if (m > 1) {
    mx /= m;
    mz /= m;
  }
  const running = c.run && !c.aiming;
  const speed = running ? f.runSpeed : f.walkSpeed * (c.aiming ? cfg.agent.aimWalkFactor : 1);
  const dvx = mx * speed;
  const dvz = mz * speed;
  const maxDv = (running ? f.panicAccel : f.accel * 1.5) * dt;
  const ex = dvx - b.vx;
  const ez = dvz - b.vz;
  const e = Math.hypot(ex, ez);
  if (e > maxDv) {
    b.vx += (ex / e) * maxDv;
    b.vz += (ez / e) * maxDv;
  } else {
    b.vx = dvx;
    b.vz = dvz;
  }
  const px = b.x;
  const pz = b.z;
  b.x += b.vx * dt;
  b.z += b.vz * dt;
  const minD = f.radius * 2;
  for (const o of others) {
    const dx = b.x - o.x;
    const dz = b.z - o.z;
    const d = Math.hypot(dx, dz);
    if (d >= minD || d < 1e-4) continue;
    const push = (minD - d) * 0.5;
    b.x += (dx / d) * push;
    b.z += (dz / d) * push;
  }
  world.resolveCircle(b, f.radius);
  const k = f.velocityBlend;
  b.vx = k * ((b.x - px) / dt) + (1 - k) * b.vx;
  b.vz = k * ((b.z - pz) / dt) + (1 - k) * b.vz;

  const sp = Math.hypot(b.vx, b.vz);
  if (sp > 0.25 && Math.hypot(dvx, dvz) > 0.2) {
    b.yaw = approachAngle(b.yaw, yawOf(b.vx, b.vz), f.turnRate * dt * Math.min(1.5, 0.4 + sp / 1.5));
  }
  if (Math.abs(wrapAngle(c.lookYaw - b.yaw)) > f.headYawLimit * 0.8 && sp < 0.25) {
    b.yaw = approachAngle(b.yaw, c.lookYaw, f.standTurnRate * dt);
  }
}

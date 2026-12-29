import type { Config } from '../config';
import { stepJump, type Jumper } from '../sim/jump';
import { approachAngle, turnsWithMotion, wrapAngle, yawOf } from '../sim/math';
import type { World } from '../sim/world';

export interface Body extends Jumper {
  x: number;
  z: number;
  yaw: number;
}

export interface LocalInput {
  moveX: number;
  moveZ: number;
  run: boolean;
  jump: boolean;
  aiming: boolean;
  /** Porta in braccio una pecora: passo lento, niente corsa né salto. */
  carrying?: boolean;
  /** Sta tosando una pecora: resta fermo e girato verso di lei. */
  shearing?: boolean;
  lookYaw: number;
}

/**
 * Un tick di movimento della propria pecora, con le stesse regole di
 * Simulation (updateAgent, updateJump, integrate, updateOrientation). Gli urti con le
 * altre pecore sono approssimati: il server corregge la differenza.
 */
export function predictStep(b: Body, c: LocalInput, others: readonly { x: number; z: number }[], world: World, cfg: Config, dt: number): void {
  const f = cfg.flock;
  let mx = c.shearing ? 0 : c.moveX;
  let mz = c.shearing ? 0 : c.moveZ;
  const m = Math.hypot(mx, mz);
  if (m > 1) {
    mx /= m;
    mz /= m;
  }
  const running = c.run && !c.aiming && !c.carrying && !c.shearing;
  const speed = running ? f.runSpeed : f.walkSpeed * (c.aiming ? cfg.agent.aimWalkFactor : c.carrying ? cfg.carry.walkFactor : 1);
  const push = stepJump(b, c.jump && !c.aiming && !c.carrying, cfg, dt);
  const dvx = push ? push.vx : mx * speed;
  const dvz = push ? push.vz : mz * speed;
  const maxDv = (running || push ? f.panicAccel : f.accel * 1.5) * dt;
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
  if (turnsWithMotion(b.vx, b.vz, dvx, dvz)) {
    b.yaw = approachAngle(b.yaw, yawOf(b.vx, b.vz), f.turnRate * dt * Math.min(1.5, 0.4 + sp / 1.5));
  }
  if (Math.abs(wrapAngle(c.lookYaw - b.yaw)) > (c.carrying || c.shearing ? cfg.carry.turnFrom : f.headYawLimit * 0.8) && sp < 0.25) {
    b.yaw = approachAngle(b.yaw, c.lookYaw, f.standTurnRate * dt);
  }
}

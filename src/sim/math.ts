export const TAU = Math.PI * 2;

export function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

export function approach(cur: number, target: number, step: number): number {
  if (cur < target) return Math.min(target, cur + step);
  return Math.max(target, cur - step);
}

export function approachAngle(cur: number, target: number, step: number): number {
  const d = wrapAngle(target - cur);
  if (Math.abs(d) <= step) return wrapAngle(target);
  return wrapAngle(cur + Math.sign(d) * step);
}

/** Convenzione: yaw 0 guarda verso +Z, direzione avanti = (sin yaw, cos yaw). */
export function yawOf(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

export interface Vec2 {
  x: number;
  z: number;
}

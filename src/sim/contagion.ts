import * as Math from './exactMath';
import type { Config } from '../config';
import type { PanicMemory } from './behavior';
import { clamp, wrapAngle, yawOf, type Vec2 } from './math';
import type { Rng } from './rng';
import type { PanicKind } from './types';

/**
 * Il panico passa da pecora a pecora: chi è vicino allo spavento reagisce subito, le altre
 * quando vedono correre una vicina. Qui ci sono le regole comuni a gregge, bot e suggerimenti.
 * Contano solo posizioni e velocità, che tutti vedono: mai i ruoli.
 */
export interface Mover extends Vec2 {
  vx: number;
  vz: number;
}

/** `o` corre, abbastanza vicino a `self` da spaventarla. */
export function alarms(self: Vec2, o: Mover, cfg: Config): boolean {
  const p = cfg.panic;
  const dx = o.x - self.x;
  const dz = o.z - self.z;
  return dx * dx + dz * dz < p.copyRadius ** 2 && o.vx * o.vx + o.vz * o.vz > p.copySpeed ** 2;
}

/** Direzione (non normalizzata) in cui corrono le vicine; null se nessuna corre. */
export function alarmHeading(self: Vec2, others: readonly Mover[], cfg: Config): Vec2 | null {
  let out: Vec2 | null = null;
  for (const o of others) {
    if (!alarms(self, o, cfg)) continue;
    out ??= { x: 0, z: 0 };
    out.x += o.vx;
    out.z += o.vz;
  }
  return out;
}

/** Abbastanza vicino da reagire allo spavento in persona. Il tuono viene dal cielo: non ha un punto. */
export function witnesses(kind: PanicKind, ev: Vec2, self: Vec2, cfg: Config): boolean {
  return kind !== 'thunder' && Math.hypot(self.x - ev.x, self.z - ev.z) < cfg.panic.directRadius;
}

/** Chi imita parte nella direzione delle vicine, non in quella giusta rispetto allo sparo. Mai però incontro allo sparo. */
export function followHeading(mem: PanicMemory, ev: Vec2, self: Vec2, heading: Vec2, now: number, rng: Rng, cfg: Config): void {
  const p = cfg.panic;
  // `fleeAngle` gira nel verso opposto agli angoli di `yawOf`.
  const off = wrapAngle(yawOf(self.x - ev.x, self.z - ev.z) - yawOf(heading.x, heading.z));
  mem.fleeAngle = clamp(off + rng.range(-0.25, 0.25), -p.copyTurn, p.copyTurn);
  mem.zigUntil = now + rng.range(p.shotZigMin, p.shotZigMax);
}

/**
 * Dice se una pecora è in ritardo: il tempo parte da quando lo spavento la raggiunge
 * (era lì vicino, o una vicina ha cominciato a correre), non da quando è successo.
 */
export class LateWatch {
  private ev: { kind: PanicKind; x: number; z: number; at: number } | null = null;
  private readonly reached = new Map<number, number>();

  constructor(private readonly cfg: Config) {}

  heard(kind: PanicKind, x: number, z: number, now: number): void {
    this.ev = { kind, x, z, at: now };
    this.reached.clear();
  }

  /** Quando lo spavento ha raggiunto `s`; Infinity se non ancora. Va chiamato di continuo dallo spavento in poi. */
  reachedAt(now: number, s: Vec2 & { id: number }, others: readonly (Mover & { id: number; alive: boolean })[]): number {
    const ev = this.ev;
    if (!ev) return Infinity;
    let t = this.reached.get(s.id);
    if (t === undefined) {
      // Il rumore l'hanno sentito tutte: dopo un po' si muove anche chi non ha vicine.
      const alone = ev.at + this.cfg.panic.aloneMax;
      if (witnesses(ev.kind, ev, s, this.cfg)) t = ev.at;
      else if (now >= alone) t = alone;
      else if (others.some((o) => o.id !== s.id && o.alive && alarms(s, o, this.cfg))) t = now;
      else return Infinity;
      this.reached.set(s.id, t);
    }
    return t;
  }

  /** A quest'ora `s` dovrebbe già correre. */
  overdue(now: number, s: Vec2 & { id: number }, others: readonly (Mover & { id: number; alive: boolean })[]): boolean {
    const c = this.cfg.bots.cues;
    if (!this.ev || now - this.ev.at >= c.panicWindowEnd) return false;
    return now - this.reachedAt(now, s, others) > c.panicWindowStart;
  }
}

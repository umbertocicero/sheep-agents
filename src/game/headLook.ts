import type { Config } from '../config';
import { clamp, wrapAngle } from '../sim/math';

export interface HeadContext {
  /** Orientamento attuale del corpo. */
  bodyYaw: number;
  cameraYaw: number;
  cameraPitch: number;
  moving: boolean;
  running: boolean;
  grazing: boolean;
}

/**
 * Sguardo della pecora guidata da una persona. Segue la telecamera solo mentre
 * la si muove (e per poco dopo); altrimenti si comporta come quello delle
 * pecore vere, con gli stessi tempi e ampiezze di CalmBrain.
 */
export class HeadLook {
  private hold = 0;
  private until = 0;
  private mode = '';
  /** Occhiata relativa al corpo; da fermi conta la direzione nel mondo. */
  private rel = 0;
  private world = 0;
  private pitch = 0;

  constructor(private readonly cfg: Config, private readonly random: () => number = Math.random) {}

  /** La telecamera è stata trascinata di questi angoli (radianti). */
  cameraMoved(dx: number, dy: number): void {
    if (Math.abs(dx) + Math.abs(dy) > 0.004) this.hold = this.cfg.camera.headHold;
  }

  private range(a: number, b: number): number {
    return a + (b - a) * this.random();
  }

  /** Da chiamare a ogni tick: yaw assoluto e pitch da mettere nel comando. */
  tick(c: HeadContext, dt: number): { yaw: number; pitch: number } {
    this.hold = Math.max(0, this.hold - dt);
    this.until -= dt;
    if (this.hold > 0) {
      this.mode = '';
      return { yaw: c.cameraYaw, pitch: clamp((this.cfg.camera.pitch - c.cameraPitch) * 0.8, -0.5, 0.4) };
    }
    if (c.running) {
      this.mode = '';
      return { yaw: c.bodyYaw, pitch: this.cfg.panic.headPitch };
    }
    const b = this.cfg.behavior;
    const mode = c.moving ? 'walk' : c.grazing ? 'graze' : 'idle';
    if (mode !== this.mode || this.until <= 0) {
      this.mode = mode;
      if (mode === 'graze') {
        this.rel = this.range(-0.25, 0.25);
        this.until = this.range(1.5, 4);
      } else {
        const back = mode === 'idle' && this.random() < b.turnAroundChance;
        const r = mode === 'walk' ? b.walkLookRange : b.lookRange;
        this.rel = back ? (this.random() < 0.5 ? -1 : 1) * this.range(2.0, 2.6) : this.range(-r, r);
        this.until = this.range(b.lookMin, b.lookMax);
      }
      this.pitch = this.range(-0.15, 0.25);
      this.world = wrapAngle(c.bodyYaw + this.rel);
    }
    return { yaw: mode === 'idle' ? this.world : c.bodyYaw + this.rel, pitch: this.pitch };
  }
}

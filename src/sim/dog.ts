import type { Config } from '../config';
import { approachAngle, clamp, lerp, yawOf, type Vec2 } from './math';
import type { Rng } from './rng';
import type { TargetShape } from './shot';
import type { World } from './world';

/** `hitId` di un colpo che ha preso il cane: le pecore partono da 0. */
export const DOG_ID = -2;

/** Il corpo del cane per i colpi: più basso e stretto di una pecora. */
export const DOG_SHAPE: TargetShape = { y: 0.6, half: 0.62, radius: 0.6 };

/** Quando partono i tre «bau» di un abbaio (s): li seguono suono e muso. */
export const BARK_BEATS = [0, 0.38, 0.95] as const;
/** Durata di un abbaio (s): per tutto il tempo il cane sta fermo. */
export const BARK_TIME = 1.5;

/** Ciò che serve per disegnare il cane: lo forniscono la simulazione locale e il client online. */
export interface DogView {
  x: number;
  z: number;
  px: number;
  pz: number;
  yaw: number;
  pyaw: number;
  vx: number;
  vz: number;
  alive: boolean;
  deathTime: number;
  /** Inizio dell'ultimo abbaio. */
  barkAt: number;
}

/**
 * Cane da pastore: gira attorno al gregge, ogni tanto si ferma a guardarlo e abbaia.
 * Le pecore lo spostano ma lui non sposta loro: così la previsione del proprio
 * movimento online non deve conoscerlo.
 */
export class Dog implements DogView {
  x: number;
  z: number;
  px: number;
  pz: number;
  yaw: number;
  pyaw: number;
  vx = 0;
  vz = 0;
  alive = true;
  deathTime = -1;
  barkAt = -99;
  private goal: Vec2;
  /** Entro quando arrivare (altrimenti cambia meta) o fino a quando stare fermo. */
  private until: number;
  private resting = true;
  /** Verso del giro attorno al gregge. */
  private side: number;

  constructor(private readonly rng: Rng, private readonly world: World, private readonly cfg: Config) {
    const p = { x: world.flockStart.x + rng.range(-3, 3), z: world.flockStart.z - 14.5 };
    world.resolveCircle(p, cfg.dog.radius);
    this.x = this.px = p.x;
    this.z = this.pz = p.z;
    this.yaw = this.pyaw = 0;
    this.goal = { ...p };
    this.until = rng.range(1, 3);
    this.side = rng.chance(0.5) ? 1 : -1;
  }

  bark(now: number): void {
    this.barkAt = now;
  }

  die(now: number): void {
    this.alive = false;
    this.deathTime = now;
    this.vx = 0;
    this.vz = 0;
  }

  update(now: number, dt: number, flock: readonly Vec2[]): void {
    this.px = this.x;
    this.pz = this.z;
    this.pyaw = this.yaw;
    if (!this.alive) return;
    const c = this.cfg.dog;
    const n = Math.max(1, flock.length);
    const mid = { x: 0, z: 0 };
    for (const s of flock) {
      mid.x += s.x / n;
      mid.z += s.z / n;
    }
    const barking = now - this.barkAt < BARK_TIME;
    if (now >= this.until || (!this.resting && Math.hypot(this.goal.x - this.x, this.goal.z - this.z) < 0.5)) {
      this.resting = !this.resting;
      if (this.resting) this.until = now + this.rng.range(c.restMin, c.restMax);
      else this.chooseGoal(now, mid, flock);
    }

    let wx = 0;
    let wz = 0;
    if (!this.resting && !barking) {
      const dx = this.goal.x - this.x;
      const dz = this.goal.z - this.z;
      const d = Math.hypot(dx, dz) || 1;
      // Gira al largo dalle pecore che trova davanti.
      let ax = dx / d;
      let az = dz / d;
      for (const s of flock) {
        const ox = this.x - s.x;
        const oz = this.z - s.z;
        const o = Math.hypot(ox, oz) || 1;
        if (o > c.keepAway || (ox * dx + oz * dz) / (o * d) > 0.3) continue;
        const k = (1 - o / c.keepAway) * 1.4;
        ax += (ox / o) * k - (oz / o) * k * this.side;
        az += (oz / o) * k + (ox / o) * k * this.side;
      }
      const l = Math.hypot(ax, az) || 1;
      [wx, wz] = this.world.avoid(this.x, this.z, (ax / l) * c.speed, (az / l) * c.speed, this.goal.x, this.goal.z);
    }
    // Se il gregge gli arriva addosso scappa di corsa, prima di finire nella calca.
    let ax = 0;
    let az = 0;
    let crowd = 0;
    for (const s of flock) {
      const ox = this.x - s.x;
      const oz = this.z - s.z;
      const o = Math.hypot(ox, oz) || 1;
      if (o > c.crowdRange) continue;
      crowd++;
      ax += ox / (o * o);
      az += oz / (o * o);
    }
    if (crowd >= c.crowd) {
      const l = Math.hypot(ax, az) || 1;
      const [sx, sz] = this.world.slide(this.x, this.z, (ax / l) * c.runSpeed, (az / l) * c.runSpeed);
      [wx, wz] = this.world.avoid(this.x, this.z, sx, sz, this.x + sx, this.z + sz);
    }
    const ex = wx - this.vx;
    const ez = wz - this.vz;
    const step = Math.min(1, (c.accel * dt) / (Math.hypot(ex, ez) || 1));
    this.vx += ex * step;
    this.vz += ez * step;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Le pecore lo scansano, ma piano: nella calca può restare stretto un istante, non salta via.
    const near = c.radius + this.cfg.flock.radius;
    let sx = 0;
    let sz = 0;
    for (const s of flock) {
      const ox = this.x + sx - s.x;
      const oz = this.z + sz - s.z;
      const o = Math.hypot(ox, oz);
      if (o >= near || o < 1e-6) continue;
      sx += (ox / o) * (near - o);
      sz += (oz / o) * (near - o);
    }
    const shove = Math.min(1, (c.shoveSpeed * dt) / (Math.hypot(sx, sz) || 1));
    this.x += sx * shove;
    this.z += sz * shove;
    // Per ultimo: spinto dalle pecore non esce mai dal recinto.
    this.world.resolveCircle(this, c.radius);
    // Come per le pecore, conta lo spostamento vero: spinto, muove le zampe.
    this.vx = lerp(this.vx, (this.x - this.px) / dt, 0.8);
    this.vz = lerp(this.vz, (this.z - this.pz) / dt, 0.8);
    const over = Math.hypot(this.vx, this.vz) / c.shoveSpeed;
    if (over > 1) {
      this.vx /= over;
      this.vz /= over;
    }

    const going = Math.hypot(this.vx, this.vz) > 0.4;
    const look = going ? yawOf(this.vx, this.vz) : yawOf(mid.x - this.x, mid.z - this.z);
    this.yaw = approachAngle(this.yaw, look, (going ? 7 : 3.5) * dt);
  }

  /** Il prossimo punto del giro, poco fuori dal gregge. */
  private chooseGoal(now: number, mid: Vec2, flock: readonly Vec2[]): void {
    const c = this.cfg.dog;
    let spread = 0;
    for (const s of flock) spread += Math.hypot(s.x - mid.x, s.z - mid.z) / Math.max(1, flock.length);
    if (this.rng.chance(0.25)) this.side = -this.side;
    const a = yawOf(this.x - mid.x, this.z - mid.z) + this.side * this.rng.range(0.5, 1.1);
    const r = clamp(spread * 1.4 + c.ring, 5, 16);
    this.goal = this.world.clampInside(mid.x + Math.sin(a) * r, mid.z + Math.cos(a) * r, 1.2);
    this.world.resolveCircle(this.goal, this.cfg.flock.radius + 0.2);
    this.until = now + Math.hypot(this.goal.x - this.x, this.goal.z - this.z) / c.speed + 2.5;
  }
}

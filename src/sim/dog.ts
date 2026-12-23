import * as Math from './exactMath';
import type { Config } from '../config';
import { approach, clamp, lerp, wrapAngle, yawOf, type Vec2 } from './math';
import type { Rng } from './rng';
import type { TargetShape } from './shot';
import type { World } from './world';

/** `hitId` di un colpo che ha preso il cane: le pecore partono da 0. */
export const DOG_ID = -2;

/** Il corpo del cane per i colpi: più basso e stretto di una pecora. */
export const DOG_SHAPE: TargetShape = { y: 0.6, half: 0.62, radius: 0.6 };

/** Quando partono i tre «bau» di un abbaio (s): li seguono suono e muso. */
export const BARK_BEATS = [0, 0.38, 0.95] as const;
/** Durata di un abbaio (s). */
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
  /** Inizio dell'ultimo abbaio, e quanti «bau». */
  barkAt: number;
  barks: number;
}

/**
 * Cane da pastore: gira al largo dal gregge e ogni tanto si ferma a guardarlo. Quando abbaia
 * gli corre incontro e gli gira attorno da vicino, come se fosse lui a radunarlo.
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
  barks: number = BARK_BEATS.length;
  private goal: Vec2;
  /** Entro quando arrivare (altrimenti cambia meta) o fino a quando stare fermo. */
  private until: number;
  private resting = true;
  /** Velocità con cui sta girando (rad/s), e se da fermo si sta voltando verso il gregge. */
  private spin = 0;
  private turning = false;
  /** Verso del giro attorno al gregge. */
  private side: number;
  /** Fino a quando raduna il gregge. */
  private herdUntil = -1;
  /** Da quanto è stretto fra le pecore (s), e il posto libero verso cui sguscia. */
  private squeezed = 0;
  private gap: Vec2 | null = null;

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

  /** Abbaia e raduna il gregge fino a `until`. Un «bau» solo è un falso allarme. */
  bark(now: number, until: number, barks: number = BARK_BEATS.length): void {
    this.barkAt = now;
    this.barks = barks;
    this.herdUntil = until;
  }

  /** Un altro spavento: il gregge scappa, non c'è più niente da radunare. */
  stopHerding(): void {
    this.herdUntil = -1;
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
    const herding = now < this.herdUntil && flock.length > 0;
    if (herding) {
      // Finito di radunare si ferma a guardare il risultato.
      this.resting = false;
      this.until = now;
    } else if (now >= this.until || (!this.resting && Math.hypot(this.goal.x - this.x, this.goal.z - this.z) < 0.5)) {
      this.resting = !this.resting;
      if (this.resting) this.until = now + this.rng.range(c.restMin, c.restMax);
      else this.chooseGoal(now, mid, flock);
    }

    let wx = 0;
    let wz = 0;
    if (herding) [wx, wz] = this.herd(flock);
    else if (!this.resting) {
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
      if (o > (herding ? c.herdCrowdRange : c.crowdRange)) continue;
      crowd++;
      ax += ox / (o * o);
      az += oz / (o * o);
    }
    if (crowd >= c.crowd) {
      const l = Math.hypot(ax, az) || 1;
      const [sx, sz] = this.world.slide(this.x, this.z, (ax / l) * c.runSpeed, (az / l) * c.runSpeed);
      [wx, wz] = this.world.avoid(this.x, this.z, sx, sz, this.x + sx, this.z + sz);
    }
    if (this.gap && Math.hypot(this.gap.x - this.x, this.gap.z - this.z) < 0.4) this.gap = null;
    if (this.gap) {
      const dx = this.gap.x - this.x;
      const dz = this.gap.z - this.z;
      const v = c.speed / (Math.hypot(dx, dz) || 1);
      [wx, wz] = this.world.avoid(this.x, this.z, dx * v, dz * v, this.gap.x, this.gap.z);
    }
    // Prima si volta, poi parte: chi scappa, sguscia via o ha una pecora addosso mentre raduna non aspetta.
    const wants = Math.hypot(wx, wz) > 0.1;
    if (wants && !this.gap && crowd < (herding ? 1 : c.crowd)) {
      const k = clamp(Math.cos(wrapAngle(yawOf(wx, wz) - this.yaw)), 0.12, 1);
      wx *= k;
      wz *= k;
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
    // Incastrato fra le pecore e il recinto: sguscia tra le zampe fino al primo posto libero.
    this.squeezed = Math.hypot(sx, sz) > 0.05 ? this.squeezed + dt : 0;
    if (!this.gap && this.squeezed > 0.5) this.gap = this.findGap(flock);
    if (this.gap) sx = sz = 0;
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

    const look = wants ? yawOf(wx, wz) : yawOf(mid.x - this.x, mid.z - this.z);
    const off = wrapAngle(look - this.yaw);
    // Da fermo si volta con un giro solo, quando il gregge si è spostato abbastanza: non insegue ogni passo.
    this.turning = !wants && Math.abs(off) > (this.turning ? 0.08 : 0.6);
    const max = wants ? c.runTurn : this.turning ? c.standTurn : 0;
    this.spin = approach(this.spin, clamp(off * 6, -max, max), c.turnAccel * dt);
    this.yaw = wrapAngle(this.yaw + this.spin * dt);
  }

  /** Il posto più vicino senza pecore attorno e senza oggetti in mezzo: a ridosso di una balla non saprebbe aggirarla. */
  private findGap(flock: readonly Vec2[]): Vec2 | null {
    for (let r = 1.5; r < 14; r += 0.75) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const p = { x: this.x + Math.sin(a) * r, z: this.z + Math.cos(a) * r };
        if (this.world.resolveCircle({ ...p }, this.cfg.flock.radius)) continue;
        if (!this.clearTo(p, r)) continue;
        if (flock.every((s) => Math.hypot(s.x - p.x, s.z - p.z) > 1.8)) return p;
      }
    }
    return null;
  }

  private clearTo(p: Vec2, dist: number): boolean {
    for (let d = 0.3; d < dist; d += 0.3) {
      const k = d / dist;
      const q = { x: this.x + (p.x - this.x) * k, z: this.z + (p.z - this.z) * k };
      if (this.world.resolveCircle(q, this.cfg.dog.radius * 0.9)) return false;
    }
    return true;
  }

  /** Corre verso la pecora più vicina, poi gira attorno al gregge restandogli a ridosso. */
  private herd(flock: readonly Vec2[]): [number, number] {
    const c = this.cfg.dog;
    let near = flock[0];
    let d = Infinity;
    for (const s of flock) {
      const o = Math.hypot(s.x - this.x, s.z - this.z);
      if (o < d) {
        d = o;
        near = s;
      }
    }
    const ux = (near.x - this.x) / (d || 1);
    const uz = (near.z - this.z) / (d || 1);
    const pull = clamp(d - c.herdDistance, -1, 1);
    const turn = (1 - Math.abs(pull) * 0.8) * this.side;
    const ahead = { x: this.x - uz * this.side * 1.2, z: this.z + ux * this.side * 1.2 };
    // Contro il recinto o un ostacolo torna indietro.
    if (Math.abs(pull) < 0.6 && this.world.resolveCircle(ahead, c.radius)) this.side = -this.side;
    const wx = ux * pull - uz * turn;
    const wz = uz * pull + ux * turn;
    const l = Math.hypot(wx, wz) || 1;
    const v = c.herdSpeed / l;
    return this.world.avoid(this.x, this.z, wx * v, wz * v, this.x + (wx / l) * 3, this.z + (wz / l) * 3);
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

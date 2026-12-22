import type { Config } from '../config';
import { clamp, type Vec2 } from './math';

export interface Box {
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  /** Blocca vista e proiettili. */
  blocksSight: boolean;
}

export interface Tree {
  x: number;
  z: number;
  /** Raggio del tronco per le collisioni. */
  r: number;
  /** Raggio che blocca la vista/proiettili. */
  sightR: number;
  kind: 'pine' | 'round';
  scale: number;
}

export interface Segment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

/**
 * Layout statico del pascolo: due prati separati da una recinzione a x = 0
 * con un cancello stretto centrato in z = 0.
 */
export class World {
  readonly halfW: number;
  readonly halfD: number;
  readonly gateHalf: number;
  readonly fenceHalfThick: number;
  readonly sheepRadius: number;
  readonly boxes: Box[];
  readonly trees: Tree[];
  readonly segments: Segment[];
  readonly barnFront: Vec2 = { x: 23.5, z: -18 };
  readonly troughSpots: Vec2[];
  /** Cancelli perimetrali (chiusi) usati dall'evento "cancello che sbatte". */
  readonly outerGates: Vec2[];
  /** Fonti tipiche del secchio che cade. */
  readonly bucketSpots: Vec2[];

  constructor(cfg: Config) {
    this.halfW = cfg.world.halfWidth;
    this.halfD = cfg.world.halfDepth;
    this.gateHalf = cfg.world.gateHalfWidth;
    this.fenceHalfThick = cfg.world.fenceThickness / 2;
    this.sheepRadius = cfg.flock.radius;

    this.boxes = [
      { name: 'barn', minX: 27, maxX: 38.5, minZ: -23.5, maxZ: -12.5, height: 7, blocksSight: true },
      { name: 'tractor', minX: 10, maxX: 14.4, minZ: 15, maxZ: 17.4, height: 2.6, blocksSight: true },
      { name: 'trough', minX: -25, maxX: -20.5, minZ: 15, maxZ: 16, height: 0.7, blocksSight: false },
      { name: 'hay', minX: 24.5, maxX: 26.3, minZ: -11.5, maxZ: -9.7, height: 1.6, blocksSight: true },
    ];

    const t = (x: number, z: number, kind: Tree['kind'], scale = 1): Tree => ({
      x, z, kind, scale, r: 0.35 * scale, sightR: 0.55 * scale,
    });
    this.trees = [
      t(-34, -18, 'pine', 1.2), t(-31, 20, 'round', 1.1), t(-12, -20, 'pine', 1.0),
      t(-8, 19, 'round', 1.2), t(-36, 6, 'pine', 1.1), t(-15, -6, 'round', 0.9),
      t(8, -19, 'pine', 1.3), t(18, 4, 'round', 1.0), t(33, 18, 'pine', 1.1),
      t(6, 9, 'round', 0.9), t(36, -4, 'pine', 1.0), t(-26, -12, 'round', 1.0),
    ];

    const g = this.gateHalf;
    this.segments = [
      { ax: 0, az: -this.halfD, bx: 0, bz: -g },
      { ax: 0, az: g, bx: 0, bz: this.halfD },
    ];

    this.troughSpots = [];
    for (let i = 0; i < 5; i++) this.troughSpots.push({ x: -24.5 + i * 0.95, z: 14.2 });

    this.outerGates = [{ x: -this.halfW, z: 0 }, { x: this.halfW, z: 0 }];
    this.bucketSpots = [{ x: 24, z: -11 }, { x: -22.5, z: 13.5 }, { x: 12, z: 13.5 }];
  }

  side(x: number): number {
    return x < 0 ? -1 : 1;
  }

  /** Spinge un cerchio fuori da recinzioni e ostacoli. Restituisce true se è stato spostato. */
  resolveCircle(p: Vec2, r: number): boolean {
    let moved = false;
    const hw = this.halfW - r;
    const hd = this.halfD - r;
    const nx = clamp(p.x, -hw, hw);
    const nz = clamp(p.z, -hd, hd);
    if (nx !== p.x || nz !== p.z) {
      p.x = nx;
      p.z = nz;
      moved = true;
    }

    const rr = r + this.fenceHalfThick;
    for (const s of this.segments) {
      const sx = s.bx - s.ax;
      const sz = s.bz - s.az;
      const len2 = sx * sx + sz * sz;
      let u = ((p.x - s.ax) * sx + (p.z - s.az) * sz) / len2;
      u = clamp(u, 0, 1);
      const qx = s.ax + sx * u;
      const qz = s.az + sz * u;
      let dx = p.x - qx;
      let dz = p.z - qz;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr) {
        let d = Math.sqrt(d2);
        if (d < 1e-6) {
          dx = p.x >= 0 ? 1 : -1;
          dz = 0;
          d = 1;
          const push = rr;
          p.x = qx + dx * push;
          p.z = qz;
        } else {
          const push = rr - d;
          p.x += (dx / d) * push;
          p.z += (dz / d) * push;
        }
        moved = true;
      }
    }

    for (const b of this.boxes) {
      const cx = clamp(p.x, b.minX, b.maxX);
      const cz = clamp(p.z, b.minZ, b.maxZ);
      const dx = p.x - cx;
      const dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1e-10) {
        if (d2 < r * r) {
          const d = Math.sqrt(d2);
          p.x += (dx / d) * (r - d);
          p.z += (dz / d) * (r - d);
          moved = true;
        }
      } else {
        // Centro dentro il box: esci dal lato più vicino.
        const pen = [p.x - b.minX, b.maxX - p.x, p.z - b.minZ, b.maxZ - p.z];
        let m = 0;
        for (let i = 1; i < 4; i++) if (pen[i] < pen[m]) m = i;
        if (m === 0) p.x = b.minX - r;
        else if (m === 1) p.x = b.maxX + r;
        else if (m === 2) p.z = b.minZ - r;
        else p.z = b.maxZ + r;
        moved = true;
      }
    }

    for (const t of this.trees) {
      const dx = p.x - t.x;
      const dz = p.z - t.z;
      const rr2 = r + t.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr2 * rr2) {
        const d = Math.sqrt(d2) || 1e-6;
        p.x = t.x + (dx / d) * rr2;
        p.z = t.z + (dz / d) * rr2;
        moved = true;
      }
    }
    return moved;
  }

  /** Punto intermedio da seguire per raggiungere (tx,tz) passando dal cancello se serve. */
  navTarget(x: number, z: number, tx: number, tz: number): Vec2 {
    const s = this.side(x);
    const ts = this.side(tx);
    if (s === ts) return { x: tx, z: tz };
    const corridor = this.gateHalf - this.sheepRadius * 0.75;
    if (Math.abs(z) > corridor) return { x: s * 1.2, z: 0 };
    return { x: -s * 3, z: z * 0.5 };
  }

  /** Corregge una direzione di fuga perché scivoli lungo le recinzioni invece di spingerci contro. */
  slide(x: number, z: number, dx: number, dz: number): [number, number] {
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return [0, 0];
    const m = 1.4;
    let ox = dx;
    let oz = dz;
    if ((x > this.halfW - m && ox > 0) || (x < -this.halfW + m && ox < 0)) ox = 0;
    if ((z > this.halfD - m && oz > 0) || (z < -this.halfD + m && oz < 0)) oz = 0;
    if (Math.abs(x) < m && Math.abs(z) > this.gateHalf && ox * -this.side(x) > 0) ox = 0;
    let l2 = Math.hypot(ox, oz);
    if (l2 < 1e-3) {
      // In un angolo: scivola verso il centro del proprio prato.
      ox = this.side(x) * this.halfW * 0.5 - x;
      oz = -z;
      l2 = Math.hypot(ox, oz) || 1;
    }
    return [(ox / l2) * len, (oz / l2) * len];
  }

  /**
   * Frazione [0..1] del segmento A→B percorsa prima di colpire un ostacolo
   * che blocca vista/proiettili (1 = libero).
   */
  rayBlock(ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    let best = 1;
    for (const b of this.boxes) {
      if (!b.blocksSight) continue;
      let t0 = 0;
      let t1 = best;
      const axes: [number, number, number, number][] = [
        [ax, dx, b.minX, b.maxX],
        [az, dz, b.minZ, b.maxZ],
      ];
      let hit = true;
      for (const [o, d, mn, mx] of axes) {
        if (Math.abs(d) < 1e-9) {
          if (o < mn || o > mx) {
            hit = false;
            break;
          }
        } else {
          let ta = (mn - o) / d;
          let tb = (mx - o) / d;
          if (ta > tb) [ta, tb] = [tb, ta];
          t0 = Math.max(t0, ta);
          t1 = Math.min(t1, tb);
          if (t0 > t1) {
            hit = false;
            break;
          }
        }
      }
      if (hit && t0 < best) best = t0;
    }
    const a = dx * dx + dz * dz;
    if (a > 1e-9) {
      for (const t of this.trees) {
        const fx = ax - t.x;
        const fz = az - t.z;
        const bq = 2 * (fx * dx + fz * dz);
        const c = fx * fx + fz * fz - t.sightR * t.sightR;
        const disc = bq * bq - 4 * a * c;
        if (disc < 0) continue;
        const tt = (-bq - Math.sqrt(disc)) / (2 * a);
        if (tt >= 0 && tt < best) best = tt;
      }
    }
    return best;
  }

  clampInside(x: number, z: number, margin: number): Vec2 {
    return {
      x: clamp(x, -this.halfW + margin, this.halfW - margin),
      z: clamp(z, -this.halfD + margin, this.halfD - margin),
    };
  }
}

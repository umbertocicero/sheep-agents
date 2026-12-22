import type { Config } from '../config';
import { clamp, type Vec2 } from './math';

export type BoxKind = 'barn' | 'tractor' | 'trailer' | 'trough' | 'bale' | 'hedge' | 'wood';

export interface Box {
  kind: BoxKind;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  /** Blocca vista e proiettili. */
  blocksSight: boolean;
}

/** Zona rettangolare di granturco: ci si cammina dentro e nasconde alla vista, ma non ferma i colpi. */
export interface CornPatch {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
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

type Rect = CornPatch;

/** Tolleranza: chi striscia già contro un lato non risulta bloccato (m). */
const SKIN = 0.05;

/** Tratto [t0,t1] della retta A + t·d dentro il rettangolo allargato di `pad`, se incrocia il segmento 0..1. */
function raySpan(ax: number, az: number, dx: number, dz: number, r: Rect, pad: number): [number, number] | null {
  // Chiamata migliaia di volte al secondo: niente array finché non c'è un incrocio.
  let t0 = -Infinity;
  let t1 = Infinity;
  if (Math.abs(dx) < 1e-9) {
    if (ax < r.minX - pad || ax > r.maxX + pad) return null;
  } else {
    const a = (r.minX - pad - ax) / dx;
    const b = (r.maxX + pad - ax) / dx;
    t0 = Math.min(a, b);
    t1 = Math.max(a, b);
  }
  if (Math.abs(dz) < 1e-9) {
    if (az < r.minZ - pad || az > r.maxZ + pad) return null;
  } else {
    const a = (r.minZ - pad - az) / dz;
    const b = (r.maxZ + pad - az) / dz;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1 && t1 > 0 && t0 < 1 ? [t0, t1] : null;
}

/** Lunghezza della strada da `p` a `goal` girando attorno agli spigoli di `r`, al massimo `turns` svolte. */
function around(p: Vec2, goal: Vec2, r: Rect, pad: number, wide: number, turns: number): number {
  const direct = Math.hypot(goal.x - p.x, goal.z - p.z);
  if (turns === 0 || !raySpan(p.x, p.z, goal.x - p.x, goal.z - p.z, r, pad)) return direct;
  const nx = p.x < (r.minX + r.maxX) / 2 ? r.maxX + wide : r.minX - wide;
  const nz = p.z < (r.minZ + r.maxZ) / 2 ? r.maxZ + wide : r.minZ - wide;
  return Math.min(
    Math.abs(nx - p.x) + around({ x: nx, z: p.z }, goal, r, pad, wide, turns - 1),
    Math.abs(nz - p.z) + around({ x: p.x, z: nz }, goal, r, pad, wide, turns - 1),
  );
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
  private readonly cornHideDepth: number;
  private readonly avoidLook: number;
  readonly boxes: Box[];
  readonly trees: Tree[];
  readonly corn: CornPatch[];
  readonly segments: Segment[];
  /** Ingombri di ostacoli e tronchi, per aggirarli. */
  private readonly solids: Rect[];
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
    this.cornHideDepth = cfg.world.cornHideDepth;
    this.avoidLook = cfg.world.avoidLook;

    const box = (kind: BoxKind, minX: number, minZ: number, w: number, d: number, height: number): Box => ({
      kind, minX, maxX: minX + w, minZ, maxZ: minZ + d, height, blocksSight: kind !== 'trough',
    });
    const tractor = box('tractor', 10, 15, 4.4, 2.4, 2.6);
    const trailer = box('trailer', 5, 15.1, 5, 2.2, 2.4);
    this.boxes = [
      box('barn', 27, -23.5, 11.5, 11, 7),
      box('trough', -25, 15, 4.5, 1, 0.7),
      // Trattori: il lato lungo indica il verso di marcia. Il primo traina un rimorchio.
      tractor,
      trailer,
      box('tractor', -16, -14.5, 4.4, 2.4, 2.6),
      box('tractor', 31, 4, 2.4, 4.4, 2.6),
      // Balle di fieno grandi: il rullo è lungo quanto il lato maggiore.
      box('bale', 21, -9, 1.8, 2, 1.8),
      box('bale', -30, 2, 1.8, 2, 1.8),
      box('bale', -13, 6, 2, 1.8, 1.8),
      box('bale', -21, -13, 1.8, 2, 1.8),
      box('bale', 11, 5.5, 1.8, 2, 1.8),
      box('bale', 25, 8, 2, 1.8, 1.8),
      // Siepi
      box('hedge', -34, 12, 5.5, 1.1, 1.7),
      box('hedge', -6.5, 7, 1.1, 5.5, 1.7),
      box('hedge', 23, -3, 5.5, 1.1, 1.7),
      // Cataste di legna
      box('wood', -23, -20, 3.4, 1.1, 1.6),
      box('wood', 16, 11, 3.4, 1.1, 1.6),
    ];

    const t = (x: number, z: number, kind: Tree['kind'], scale = 1): Tree => ({
      x, z, kind, scale, r: 0.45 * scale, sightR: 0.5 * scale,
    });
    this.trees = [
      t(-34, -18, 'pine', 2.0), t(-31, 20, 'round', 1.9), t(-12, -20, 'pine', 1.7),
      t(-8, 19, 'round', 2.1), t(-36, 6, 'pine', 1.8), t(-15, -6, 'round', 1.6),
      t(8, -19, 'pine', 2.1), t(18, 4, 'round', 1.8), t(33, 18, 'pine', 1.9),
      t(6, 9, 'round', 1.6), t(36, -4, 'pine', 1.7), t(-26, -12, 'round', 1.8),
    ];

    this.corn = [
      { minX: -38.5, maxX: -32, minZ: -10, maxZ: -3 },
      { minX: -9.5, maxX: -4, minZ: -11, maxZ: -5.5 },
      { minX: 9, maxX: 15, minZ: -14, maxZ: -8 },
      { minX: 20, maxX: 28, minZ: 17, maxZ: 23.5 },
    ];

    // Trattore e rimorchio agganciati si aggirano come un pezzo solo.
    const convoy: Rect = {
      minX: Math.min(tractor.minX, trailer.minX), maxX: Math.max(tractor.maxX, trailer.maxX),
      minZ: Math.min(tractor.minZ, trailer.minZ), maxZ: Math.max(tractor.maxZ, trailer.maxZ),
    };
    this.solids = [
      ...this.boxes.filter((b) => b !== tractor && b !== trailer),
      convoy,
      ...this.trees.map((o) => ({ minX: o.x - o.r, maxX: o.x + o.r, minZ: o.z - o.r, maxZ: o.z + o.r })),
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
      const span = raySpan(ax, az, dx, dz, b, 0);
      if (span) best = Math.min(best, Math.max(0, span[0]));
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

  /** Vero se da A si vede B: nessun ostacolo pieno e non troppo granturco in mezzo. */
  canSee(ax: number, az: number, bx: number, bz: number): boolean {
    if (this.rayBlock(ax, az, bx, bz) < 0.999) return false;
    const len = Math.hypot(bx - ax, bz - az);
    let inside = 0;
    for (const c of this.corn) {
      const span = raySpan(ax, az, bx - ax, bz - az, c, 0);
      if (span) inside += (Math.min(1, span[1]) - Math.max(0, span[0])) * len;
    }
    return inside < this.cornHideDepth;
  }

  /**
   * Devia una velocità diretta verso (tx,tz) perché aggiri gli ostacoli pieni
   * invece di spingerci contro. Punta allo spigolo che allunga meno la strada.
   */
  avoid(x: number, z: number, vx: number, vz: number, tx: number, tz: number): [number, number] {
    const speed = Math.hypot(vx, vz);
    const reach = Math.min(this.avoidLook, Math.hypot(tx - x, tz - z));
    if (speed < 1e-3 || reach < 1e-3) return [vx, vz];
    const hit = this.firstObstacle(x, z, (vx / speed) * reach, (vz / speed) * reach);
    if (!hit) return [vx, vz];
    const mx = (hit.minX + hit.maxX) / 2 - x;
    const mz = (hit.minZ + hit.maxZ) / 2 - z;
    // I due spigoli estremi visti da qui, uno per lato. L'angolo si misura sull'ingombro
    // (da cui siamo sempre fuori), poi si punta un po' più in là per non strisciare.
    const pad = this.sheepRadius - SKIN;
    const wide = this.sheepRadius + 0.12;
    let left: Vec2 = { x, z };
    let right: Vec2 = { x, z };
    let lo = Infinity;
    let hi = -Infinity;
    for (const [cx, ox] of [[hit.minX - pad, hit.minX - wide], [hit.maxX + pad, hit.maxX + wide]]) {
      for (const [cz, oz] of [[hit.minZ - pad, hit.minZ - wide], [hit.maxZ + pad, hit.maxZ + wide]]) {
        const a = Math.atan2(mx * (cz - z) - mz * (cx - x), mx * (cx - x) + mz * (cz - z));
        if (a < lo) {
          lo = a;
          left = { x: ox, z: oz };
        }
        if (a > hi) {
          hi = a;
          right = { x: ox, z: oz };
        }
      }
    }
    let best: [number, number] = [vx, vz];
    let bestCost = Infinity;
    for (const c of [left, right]) {
      const dx = c.x - x;
      const dz = c.z - z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-3) continue;
      let cost = d + around(c, { x: tx, z: tz }, hit, pad, wide, 2);
      // Lato chiuso da un recinto o da un altro ostacolo: solo se non c'è di meglio.
      const k = Math.min(1, this.avoidLook / d);
      if (Math.abs(c.x) > this.halfW - this.sheepRadius || Math.abs(c.z) > this.halfD - this.sheepRadius) cost += 1000;
      else if (this.firstObstacle(x, z, dx * k, dz * k)) cost += 100;
      if (cost < bestCost) {
        bestCost = cost;
        best = [(dx / d) * speed, (dz / d) * speed];
      }
    }
    return best;
  }

  /** Primo ostacolo pieno toccato da una pecora che si sposta di (dx,dz). */
  private firstObstacle(x: number, z: number, dx: number, dz: number): Rect | null {
    const pad = this.sheepRadius - SKIN;
    let best = 1;
    let hit: Rect | null = null;
    for (const o of this.solids) {
      const span = raySpan(x, z, dx, dz, o, pad);
      if (span && span[0] >= 0 && span[0] < best) {
        best = span[0];
        hit = o;
      }
    }
    return hit;
  }

  clampInside(x: number, z: number, margin: number): Vec2 {
    return {
      x: clamp(x, -this.halfW + margin, this.halfW - margin),
      z: clamp(z, -this.halfD + margin, this.halfD - margin),
    };
  }
}

import * as Math from './exactMath';
import type { Config } from '../config';
import { clamp, type Vec2 } from './math';

export type BoxKind = 'barn' | 'tractor' | 'trailer' | 'trough' | 'bale' | 'wood';

export interface Box {
  kind: BoxKind;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  /** Blocca vista e proiettili. */
  blocksSight: boolean;
  /** Blocca il passaggio. */
  solid: boolean;
}

interface Rect {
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
  /** Falso quando ne resta solo il ceppo. */
  blocksSight: boolean;
}

/** Un tratto di recinto fra due pali: si rompe da solo. */
export interface Panel {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export type PropKind = Exclude<BoxKind, 'barn' | 'trough'> | 'tree' | 'fence';

/** Qualcosa che gli spari possono rompere. */
export interface Prop {
  /** Posizione in `World.props`: uguale per server e telefoni. */
  id: number;
  kind: PropKind;
  /** Colpi presi finora. */
  hits: number;
  box?: Box;
  tree?: Tree;
  panel?: Panel;
}

/** 0 = intero, 1 = rovinato, 2 = distrutto. */
export type PropStage = 0 | 1 | 2;

/** Quanto i muri esterni del fienile superano il recinto (m). */
const BARN_OUT = 0.3;

/** Altezza da cui parte un colpo: la zampa con la pistola (m). */
export const MUZZLE = 0.92;

/** Altezza delle staccionate (m). */
const FENCE_HEIGHT = 1.1;

/**
 * Forma delle chiome per un albero di scala 1, dal basso in alto: coni dei pini (base, raggio)
 * e palle degli altri alberi (x, y, z, raggio). I modelli in `src/render/props.ts` partono da qui.
 */
export const CROWNS = {
  pine: [[1.9, 1.75], [2.85, 1.37], [3.8, 0.99], [4.75, 0.61]],
  coneHeight: 1.7,
  round: [[0, 3.7, 0, 1.45], [0.95, 3.2, 0.35, 1.0], [-0.85, 3.35, 0.5, 1.05], [0.1, 3.25, -0.95, 1.0], [0.2, 4.5, 0.1, 0.95]],
} as const;
/** Pezzi della chioma (indici in CROWNS) che cadono con la cima. */
export const TREETOP: Record<Tree['kind'], readonly number[]> = { pine: [2, 3], round: [0, 4] };
/** Quanto sporge al massimo una chioma, e da che altezza comincia. */
const CROWN_REACH = 2.05;
const CROWN_BASE = 1.9;

/** Il punto è dentro la chioma, o nella punta spezzata di un albero senza cima? */
function inTree(t: Tree, topless: boolean, x: number, y: number, z: number): boolean {
  const s = t.scale;
  const px = (x - t.x) / s;
  const py = y / s;
  const pz = (z - t.z) / s;
  const r = Math.hypot(px, pz);
  if (topless && py < 4.5 && r < (t.r / s) * 0.6) return true;
  const there = (_: unknown, i: number) => !topless || !TREETOP[t.kind].includes(i);
  if (t.kind === 'pine') return CROWNS.pine.some(([base, rad], i) => there(0, i) && py >= base && r < rad * (1 - (py - base) / CROWNS.coneHeight));
  return CROWNS.round.some(([cx, cy, cz, rad], i) => there(0, i) && Math.hypot(px - cx, py - cy, pz - cz) < rad);
}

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
 * La meta, portata sul bordo di `r` se ci cade dentro: succede accanto a un tronco, che è tondo
 * ma si aggira come un quadrato. Senza, ogni strada sembra chiusa e si va avanti e indietro.
 */
function outside(x: number, z: number, r: Rect, pad: number, wide: number): Vec2 {
  const out = { x, z };
  const gaps = [x - (r.minX - pad), r.maxX + pad - x, z - (r.minZ - pad), r.maxZ + pad - z];
  const least = Math.min(...gaps);
  if (least < 0) return out;
  if (least === gaps[0]) out.x = r.minX - wide;
  else if (least === gaps[1]) out.x = r.maxX + wide;
  else if (least === gaps[2]) out.z = r.minZ - wide;
  else out.z = r.maxZ + wide;
  return out;
}

/** Direzione presa da chi aggira ostacoli, e per quanti tick la tiene ancora. */
export interface SteerMemory {
  x: number;
  z: number;
  hold: number;
}

export function newSteer(): SteerMemory {
  return { x: 0, z: 0, hold: 0 };
}

/** Oltre 45 gradi è un cambio di direzione: al massimo uno ogni 1,2 s. */
const STEER_COS = Math.SQRT1_2;
const STEER_HOLD = 36;

/**
 * Layout statico del pascolo: un solo prato recintato, con il fienile
 * nell'angolo nord-est e la staccionata tutt'intorno, senza aperture. Gli spari rompono
 * quasi tutto, ma il confine del prato resta invalicabile anche col recinto a pezzi.
 */
export class World {
  readonly halfW: number;
  readonly halfD: number;
  readonly sheepRadius: number;
  private readonly avoidLook: number;
  readonly boxes: Box[];
  readonly trees: Tree[];
  /** Tutto ciò che si può rompere, recinto compreso. */
  readonly props: Prop[];
  /** Tratti dritti del recinto, da palo a palo. */
  readonly fences: Panel[][];
  /** Ingombri degli oggetti pieni, tronchi esclusi: gli stessi per urtarli e per aggirarli. */
  private blocks: Rect[] = [];
  /** Come `blocks`, più i tronchi: tutto ciò che va aggirato. */
  private solids: Rect[] = [];
  private readonly needed: Config['breaking'];
  readonly barnFront: Vec2 = { x: 18, z: -15.5 };
  /** Centro del gregge a inizio partita. */
  readonly flockStart: Vec2 = { x: -6, z: 1 };
  /** Posti davanti all'abbeveratoio, uno per pecora: da qui, guardando +Z, il muso arriva all'acqua. */
  readonly troughSpots: Vec2[];
  readonly trough: Box;

  constructor(cfg: Config) {
    this.halfW = cfg.world.halfWidth;
    this.halfD = cfg.world.halfDepth;
    this.sheepRadius = cfg.flock.radius;
    this.avoidLook = cfg.world.avoidLook;
    this.needed = cfg.breaking;

    const box = (kind: BoxKind, minX: number, minZ: number, w: number, d: number, height: number): Box => ({
      kind, minX, maxX: minX + w, minZ, maxZ: minZ + d, height, blocksSight: kind !== 'trough', solid: true,
    });
    const tractor = box('tractor', 6, 12, 4.4, 2.4, 2.6);
    const trailer = box('trailer', 1, 12.1, 5, 2.2, 2.4);
    this.boxes = [
      // Chiude l'angolo: due muri stanno appena oltre il recinto, così dietro non ci passa nessuno.
      box('barn', this.halfW - 6.5, -this.halfD - BARN_OUT, 6.5 + BARN_OUT, 6 + BARN_OUT, 4.6),
      box('trough', -21, 14.5, 4.5, 1, 0.7),
      // Trattori: il lato lungo indica il verso di marcia. Il primo traina un rimorchio.
      tractor,
      trailer,
      box('tractor', -14, -12, 4.4, 2.4, 2.6),
      box('tractor', 20, 4.5, 2.4, 4.4, 2.6),
      // Balle di fieno grandi: il rullo è lungo quanto il lato maggiore.
      box('bale', 8, -5, 1.8, 2, 1.8),
      box('bale', -22, 3, 1.8, 2, 1.8),
      box('bale', -8, 6, 2, 1.8, 1.8),
      box('bale', -20, -9, 1.8, 2, 1.8),
      box('bale', 8, 4, 1.8, 2, 1.8),
      box('bale', 16, 10, 2, 1.8, 1.8),
      // Cataste di legna
      box('wood', -18, -16, 3.4, 1.1, 1.6),
      box('wood', 13, 0.5, 3.4, 1.1, 1.6),
    ];

    const t = (x: number, z: number, kind: Tree['kind'], scale = 1): Tree => ({
      x, z, kind, scale, r: 0.45 * scale, sightR: 0.5 * scale, blocksSight: true,
    });
    this.trees = [
      t(-24, -15, 'pine', 2.0), t(-24.5, 10.5, 'round', 1.9), t(-7, -16.5, 'pine', 1.7),
      t(-6, 15, 'round', 2.1), t(-12, -3, 'round', 1.6), t(4, -15, 'pine', 2.1),
      t(13.5, 6, 'round', 1.8), t(23.5, 15.5, 'pine', 1.9), t(1.5, 5, 'round', 1.6),
      t(24, -3.5, 'pine', 1.7),
    ];

    this.fences = this.layFences();
    const breakable: Omit<Prop, 'id' | 'hits'>[] = [];
    for (const b of this.boxes) if (b.kind !== 'barn' && b.kind !== 'trough') breakable.push({ kind: b.kind, box: b });
    for (const tree of this.trees) breakable.push({ kind: 'tree', tree });
    for (const panel of this.fences.flat()) breakable.push({ kind: 'fence', panel });
    this.props = breakable.map((p, id) => ({ ...p, id, hits: 0 }));
    this.listSolids();

    this.troughSpots = [];
    const trough = this.boxes.find((b) => b.kind === 'trough')!;
    this.trough = trough;
    for (let i = 0; i < 4; i++) this.troughSpots.push({ x: (trough.minX + trough.maxX) / 2 + (i - 1.5) * 1.18, z: trough.minZ - this.sheepRadius - 0.02 });
  }

  private layFences(): Panel[][] {
    const w = this.halfW;
    const d = this.halfD;
    // Nell'angolo nord-est il recinto si ferma ai muri del fienile, che ne fa le veci.
    const barn = this.boxes.find((b) => b.kind === 'barn')!;
    const sides: [number, number, number, number][] = [
      [-w, -d, barn.minX, -d], [-w, d, w, d],
      [-w, -d, -w, d], [w, barn.maxZ, w, d],
    ];
    return sides.map(([ax, az, bx, bz]) => {
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 2.5));
      const at = (i: number): [number, number] => [ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n];
      return Array.from({ length: n }, (_, i) => {
        const [x0, z0] = at(i);
        const [x1, z1] = at(i + 1);
        return { ax: x0, az: z0, bx: x1, bz: z1 };
      });
    });
  }

  private listSolids(): void {
    const out: Rect[] = [];
    // Trattore e rimorchio agganciati sono un pezzo solo, anche per gli urti: il rimorchio è appena più
    // stretto, e chi finiva nella rientranza non vedeva più l'ostacolo e ci spingeva contro per sempre.
    const trailer = this.boxes.find((b) => b.kind === 'trailer')!;
    const tractor = this.boxes.find((b) => b.kind === 'tractor')!;
    for (const b of this.boxes) if (b.solid && b !== tractor && b !== trailer) out.push(b);
    out.push({
      minX: Math.min(tractor.minX, trailer.minX), maxX: Math.max(tractor.maxX, trailer.maxX),
      minZ: Math.min(tractor.minZ, trailer.minZ), maxZ: Math.max(tractor.maxZ, trailer.maxZ),
    });
    this.blocks = out;
    this.solids = [...out, ...this.trees.map((o) => ({ minX: o.x - o.r, maxX: o.x + o.r, minZ: o.z - o.r, maxZ: o.z + o.r }))];
  }

  // -------------------------------------------------------------- rotture

  stage(p: Prop): PropStage {
    return p.hits >= this.needed[p.kind] ? 2 : p.hits > 0 ? 1 : 0;
  }

  /** Colpi presi da ogni oggetto: tutto ciò che serve a ricostruire i danni. */
  get damage(): number[] {
    return this.props.map((p) => p.hits);
  }

  /** Porta un oggetto a `hits` colpi. I danni non si riparano: un valore più basso si ignora. */
  setHits(id: number, hits: number): void {
    const p = this.props[id];
    if (!p || !(hits > p.hits)) return;
    p.hits = Math.min(hits, this.needed[p.kind]);
    if (this.stage(p) < 2) return;
    // Fieno e legna si spargono e ci si passa sopra; carcasse e ceppi restano d'intralcio, ma non coprono più.
    if (p.box) {
      p.box.blocksSight = false;
      p.box.solid = p.kind === 'tractor' || p.kind === 'trailer';
    } else if (p.tree) p.tree.blocksSight = false;
    this.listSolids();
  }

  /**
   * Dove finisce un colpo che parte da (x,z) all'altezza `y`, in direzione (dx,dz) unitaria,
   * salendo di `slope` metri ogni metro: distanza percorsa in pianta e oggetto colpito, se si
   * può rompere. Passa sopra ciò che è più basso, si ferma a terra ed esce dai buchi del recinto.
   */
  shotHit(x: number, z: number, dx: number, dz: number, range: number, y = MUZZLE, slope = 0): { dist: number; prop: Prop | null } {
    let dist = slope < 0 ? Math.min(range, y / -slope) : range;
    let box: Box | null = null;
    let tree: Tree | null = null;
    for (const b of this.boxes) {
      // L'abbeveratoio non copre la vista, ma un colpo verso il basso lo prende.
      if (!b.blocksSight && b.kind !== 'trough') continue;
      const span = raySpan(x, z, dx * range, dz * range, b, 0);
      if (!span) continue;
      let t = Math.max(0, span[0] * range);
      const over = y + slope * t - b.height;
      if (over > 0) {
        // Entra da sopra, se scende abbastanza prima di averlo superato.
        if (slope >= 0) continue;
        t += over / -slope;
        if (t > span[1] * range) continue;
      }
      if (t < dist) {
        dist = t;
        box = b;
      }
    }
    for (const t of this.trees) {
      const d = this.treeHit(t, x, z, dx, dz, dist, y, slope);
      if (d < dist) {
        dist = d;
        tree = t;
        box = null;
      }
    }
    // Rasente al recinto la linea può cominciare appena fuori: si guardano tutti e quattro i lati.
    const near = 0.02;
    const edges = [(this.halfW - x) / dx, (-this.halfW - x) / dx, (this.halfD - z) / dz, (-this.halfD - z) / dz]
      .filter((t) => t >= 0 && t < dist).sort((p, q) => p - q);
    for (const edge of edges) {
      if (y + slope * edge > FENCE_HEIGHT) continue;
      const px = x + dx * edge;
      const pz = z + dz * edge;
      const panel = this.props.find((p) => p.panel && this.stage(p) !== 2
        && px > p.panel.ax - near && px < p.panel.bx + near && pz > p.panel.az - near && pz < p.panel.bz + near);
      if (panel) return { dist: edge, prop: panel };
    }
    const prop = box || tree ? this.props.find((p) => (box ? p.box === box : p.tree === tree)) ?? null : null;
    return { dist, prop };
  }

  /** Distanza a cui un colpo entra nel tronco o nella chioma, o Infinity. */
  private treeHit(t: Tree, x: number, z: number, dx: number, dz: number, max: number, y: number, slope: number): number {
    if (!t.blocksSight) return Infinity;
    const along = (t.x - x) * dx + (t.z - z) * dz;
    const aside = Math.abs((t.x - x) * dz - (t.z - z) * dx);
    const s = t.scale;
    const wide = CROWN_REACH * s;
    if (aside > wide || along < -wide || along - wide > max) return Infinity;
    const trunkTop = 2.6 * s;
    if (aside < t.sightR) {
      const d = along - Math.sqrt(t.sightR * t.sightR - aside * aside);
      if (d >= 0 && y + slope * d <= trunkTop) return d;
    }
    const half = Math.sqrt(wide * wide - aside * aside);
    if (Math.max(y + slope * (along - half), y + slope * (along + half)) < CROWN_BASE * s) return Infinity;
    const topless = this.stage(this.props.find((p) => p.tree === t)!) === 1;
    for (let d = Math.max(0, along - half); d <= Math.min(max, along + half); d += 0.15) {
      if (inTree(t, topless, x + dx * d, y + slope * d, z + dz * d)) return d;
    }
    return Infinity;
  }

  /** Quanto manca al confine del prato andando da (x,z) verso (dx,dz) unitaria (m). */
  edge(x: number, z: number, dx: number, dz: number): number {
    const side = (at: number, dir: number, half: number): number => (Math.abs(dir) < 1e-6 ? Infinity : ((dir > 0 ? half : -half) - at) / dir);
    return Math.min(side(x, dx, this.halfW), side(z, dz, this.halfD));
  }

  /** Di quanto un punto sta oltre il recinto: 0 = è dentro (m). */
  beyond(x: number, z: number): number {
    return Math.max(0, Math.abs(x) - this.halfW, Math.abs(z) - this.halfD);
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

    for (const b of this.blocks) {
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
        // Centro dentro il box: esci dal lato più vicino, mai da uno oltre il recinto.
        const pen = [
          b.minX - r < -this.halfW ? Infinity : p.x - b.minX,
          b.maxX + r > this.halfW ? Infinity : b.maxX - p.x,
          b.minZ - r < -this.halfD ? Infinity : p.z - b.minZ,
          b.maxZ + r > this.halfD ? Infinity : b.maxZ - p.z,
        ];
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

  /** Corregge una direzione di fuga perché scivoli lungo le recinzioni invece di spingerci contro. */
  slide(x: number, z: number, dx: number, dz: number): [number, number] {
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return [0, 0];
    const m = 1.4;
    let ox = dx;
    let oz = dz;
    if ((x > this.halfW - m && ox > 0) || (x < -this.halfW + m && ox < 0)) ox = 0;
    if ((z > this.halfD - m && oz > 0) || (z < -this.halfD + m && oz < 0)) oz = 0;
    let l2 = Math.hypot(ox, oz);
    if (l2 < 1e-3) {
      // In un angolo: scivola verso il centro del prato.
      ox = -x;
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
        if (!t.blocksSight) continue;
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

  /**
   * Come `avoid`, ma con una memoria: presa una direzione la tiene per un po'. Vicino a due
   * ostacoli il lato migliore cambia a ogni passo, e senza memoria si resta fermi a dondolare.
   */
  steer(m: SteerMemory, x: number, z: number, vx: number, vz: number, tx: number, tz: number): [number, number] {
    const speed = Math.hypot(vx, vz);
    if (speed < 1e-3) return [vx, vz];
    const [ax, az] = this.avoid(x, z, vx, vz, tx, tz);
    const l = Math.hypot(ax, az) || 1;
    m.hold--;
    if (m.hold > 0 && (ax * m.x + az * m.z) / l < STEER_COS) return [m.x * speed, m.z * speed];
    if ((ax * m.x + az * m.z) / l < STEER_COS || m.hold <= 0) m.hold = STEER_HOLD;
    m.x = ax / l;
    m.z = az / l;
    return [ax, az];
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
    const goal = outside(tx, tz, hit, pad, wide);
    // Meta accanto a un tronco e già dal lato giusto: ci si va diritti, il tronco tondo lascia passare.
    if ((goal.x !== tx || goal.z !== tz) && !raySpan(x, z, goal.x - x, goal.z - z, hit, pad)) return [vx, vz];
    let best: [number, number] = [vx, vz];
    let bestCost = Infinity;
    for (const c of [left, right]) {
      const dx = c.x - x;
      const dz = c.z - z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-3) continue;
      let cost = d + around(c, goal, hit, pad, wide, 2);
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

  /** A bordo dell'abbeveratoio: chi ci bruca sta bevendo. */
  atTrough(x: number, z: number): boolean {
    const t = this.trough;
    return Math.hypot(x - clamp(x, t.minX, t.maxX), z - clamp(z, t.minZ, t.maxZ)) < this.sheepRadius + 0.3;
  }

  clampInside(x: number, z: number, margin: number): Vec2 {
    return {
      x: clamp(x, -this.halfW + margin, this.halfW - margin),
      z: clamp(z, -this.halfD + margin, this.halfD - margin),
    };
  }
}

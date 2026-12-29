import * as THREE from 'three';
import type { Prop, World } from '../sim/world';
import { RAIL } from './breakables';
import { POSE, type Launch, type Obstacle } from './debrisWorld';
import type { FromDebris, ToDebris } from './debrisWorker';
import { at, merge } from './geometry';
import { looseParts, type LoosePart } from './props';
import { box, tint } from './soft';
import { followShadow, sunShadow } from './sunShadow';
import { SKIN, skin, surfaceMat } from './surface';

/** Dopo quanti secondi di partita si scarica la fisica (oltre 600 KB): mai mentre il gioco si apre. */
const WARM_AFTER = 4;
/** Rottami insieme, al massimo: ognuno è un disegno. */
export const MOST = 32;
/** Chi è finito lontano dal suo oggetto dopo un po' affonda nell'erba (s). */
const STAY = 12;
const SINK = 1.2;
/** Oltre questa distanza una pecora non può toccare un rottame (m). */
const REACH = 2.6;

interface Piece {
  id: number;
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  home: { minX: number; maxX: number; minZ: number; maxZ: number };
  age: number;
  awake: boolean;
  /** Velocità di caduta dell'ultimo passo: serve a sapere quando tocca terra. */
  y: number;
  vy: number;
  landed: boolean;
  sinking: number;
}

const UP = new THREE.Vector3(0, 1, 0);

/** Gli ingombri del pascolo com'è adesso, per la fisica. */
export function obstacles(world: World): Obstacle[] {
  const out: Obstacle[] = [];
  const flat = [0, 0, 0, 1] as const;
  for (const b of world.boxes) {
    const prop = world.props.find((p) => p.box === b);
    if (prop && world.stage(prop) === 2) {
      const left = wreckage(prop);
      if (left) out.push(left);
    } else {
      out.push({
        prop: prop?.id ?? -1, shape: 'box', q: flat,
        half: [(b.maxX - b.minX) / 2, b.height / 2, (b.maxZ - b.minZ) / 2], p: [(b.minX + b.maxX) / 2, b.height / 2, (b.minZ + b.maxZ) / 2],
      });
    }
  }
  for (const p of world.props) {
    if (p.tree) out.push({ prop: -1, shape: 'drum', q: flat, half: [p.tree.r, 1.3, p.tree.r], p: [p.tree.x, 1.3, p.tree.z] });
    if (!p.panel || world.stage(p) === 2) continue;
    const { ax, az, bx, bz } = p.panel;
    const q = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(bx - ax, bz - az));
    out.push({ prop: p.id, shape: 'box', half: [0.06, 0.55, Math.hypot(bx - ax, bz - az) / 2], p: [(ax + bx) / 2, 0.55, (az + bz) / 2], q: [q.x, q.y, q.z, q.w] });
  }
  return out;
}

/** Ciò che resta d'ingombro di un oggetto distrutto, più stretto di com'era: attorno ci stanno i pezzi appena partiti. */
function wreckage(p: Prop): Obstacle | null {
  if (p.kind !== 'tractor' && p.kind !== 'trailer') return null;
  const b = p.box!;
  const h = p.kind === 'tractor' ? 0.4 : 0.2;
  return {
    prop: p.id, shape: 'box', q: [0, 0, 0, 1],
    half: [(b.maxX - b.minX) / 2 - 0.65, h, (b.maxZ - b.minZ) / 2 - 0.65], p: [(b.minX + b.maxX) / 2, h, (b.minZ + b.maxZ) / 2],
  };
}

/** Le traverse di un tratto di recinto, spezzate in due. */
function railParts(p: Prop, R: () => number): LoosePart[] {
  const { ax, az, bx, bz } = p.panel!;
  const len = Math.hypot(bx - ax, bz - az);
  const q = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(bx - ax, bz - az));
  return [0.45, 0.95].map((y, i) => {
    const l = len * (0.28 + R() * 0.12);
    const k = 0.35 + i * 0.3;
    return {
      geos: [skin(SKIN.woodFlat, tint(at(box(0.09, 0.14, l), 0, 0, 0), RAIL, 0.08, 7 + i))], shape: 'box', half: [0.045, 0.07, l / 2], mass: 6,
      p: new THREE.Vector3(ax + (bx - ax) * k, y, az + (bz - az) * k), q: q.clone(),
    };
  });
}

/**
 * I pezzi degli oggetti distrutti: ruote, assi, balle e tronchi che volano, rotolano, si urtano e che le pecore
 * spostano passando. La fisica è Jolt, in un worker: finché non è arrivata, o se non parte, tutto resta come senza.
 * Solo grafica: dipende da spari e posizioni che tutti vedono, mai dai ruoli, e la simulazione non ne sa niente.
 */
export class Debris {
  readonly group = new THREE.Group();
  /** Un pezzo pesante ha toccato terra. */
  onThud: ((x: number, z: number) => void) | null = null;
  private worker: Worker | null = null;
  private ready = false;
  private waited = 0;
  private started = false;
  private readonly pieces = new Map<number, Piece>();
  private readonly material = surfaceMat();
  private world: World | null = null;
  private next = 0;
  /** Il passo chiesto non è ancora tornato: intanto il tempo si somma. */
  private busy = false;
  private owed = 0;

  /** `create`: come nasce la fisica; `chance`: il caso. Nei test se ne passano di finti. */
  constructor(
    private readonly create: () => Worker = () => new Worker(new URL('./debrisWorker.ts', import.meta.url), { type: 'module' }),
    private readonly chance: () => number = Math.random,
  ) {}

  /** Conta il tempo di gioco, poi scarica la fisica. */
  warm(dt: number): void {
    if (this.started || (this.waited += dt) < WARM_AFTER) return;
    this.started = true;
    try {
      this.worker = this.create();
    } catch {
      return;
    }
    this.worker.onerror = () => this.fail();
    this.worker.onmessage = (e: MessageEvent<FromDebris>) => {
      if (e.data === 'ready') {
        this.ready = true;
        if (this.world) this.send({ t: 'reset', obstacles: obstacles(this.world) });
      } else this.place(e.data);
    };
  }

  private send(m: ToDebris): void {
    this.worker?.postMessage(m);
  }

  /** La fisica si è fermata: via i pezzi, o resterebbero a mezz'aria. */
  private fail(): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    for (const p of [...this.pieces.values()]) this.drop(p);
  }

  /** Partita nuova, sul pascolo com'è in `world`. */
  reset(world: World): void {
    this.world = world;
    for (const p of [...this.pieces.values()]) this.drop(p);
    if (this.ready) this.send({ t: 'reset', obstacles: obstacles(world) });
  }

  private drop(p: Piece): void {
    this.pieces.delete(p.id);
    this.group.remove(p.mesh, p.shadow);
    p.mesh.geometry.dispose();
    if (this.ready) this.send({ t: 'remove', id: p.id });
  }

  /** `p`, il numero `n` del suo tipo, è appena crollato per un colpo nella direzione (dx,dz). Falso se i pezzi non partono. */
  burst(p: Prop, n: number, dx: number, dz: number): boolean {
    if (!this.ready) return false;
    const R = this.chance;
    const parts = p.panel ? railParts(p, R) : p.box ? looseParts(p.box, n, R) : [];
    // Anche senza pezzi l'ingombro cambia: attraverso una balla sfatta si passa.
    const left = wreckage(p);
    const b = p.box;
    const [cx, cz] = b ? [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2] : [parts[0].p.x, parts[0].p.z];
    // Il trattore esplode, il resto crolla sotto il colpo.
    const power = p.kind === 'tractor' ? 1 : 0.55;
    const launches = parts.map((o): Launch => {
      const out = new THREE.Vector3(o.p.x - cx, 0, o.p.z - cz);
      if (out.lengthSq() > 0.01) out.normalize();
      const speed = power * (2.2 + R() * 2);
      const v = [out.x * speed + dx * 2.2, (p.kind === 'wood' ? 1 : 2) + R() * 3.4 * power, out.z * speed + dz * 2.2] as const;
      const w = [(R() - 0.5) * 7, (R() - 0.5) * 5, (R() - 0.5) * 7] as const;
      const id = this.next++;
      this.show(id, o, b ?? { minX: 1, maxX: 0, minZ: 1, maxZ: 0 });
      return { id, shape: o.shape, half: o.half, mass: o.mass, p: [o.p.x, o.p.y, o.p.z], q: [o.q.x, o.q.y, o.q.z, o.q.w], v, w };
    });
    for (const o of this.pieces.values()) o.awake = true;
    this.send({ t: 'burst', prop: p.id, left, pieces: launches });
    // I più vecchi fanno posto. La mappa è in ordine di arrivo.
    for (const old of this.pieces.values()) {
      if (this.pieces.size <= MOST) break;
      this.drop(old);
    }
    return true;
  }

  private show(id: number, o: LoosePart, home: Piece['home']): void {
    const geo = merge(o.geos);
    for (const g of o.geos) g.dispose();
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.position.copy(o.p);
    mesh.quaternion.copy(o.q);
    const shadow = sunShadow(geo);
    this.group.add(mesh, shadow);
    this.pieces.set(id, { id, mesh, shadow, home, age: 0, awake: true, y: o.p.y, vy: 0, landed: false, sinking: 0 });
  }

  private place(poses: Float32Array): void {
    this.busy = false;
    for (let k = 0; k < poses.length; k += POSE) {
      const p = this.pieces.get(poses[k]);
      if (!p || p.sinking) continue;
      p.mesh.position.fromArray(poses, k + 1);
      p.mesh.quaternion.fromArray(poses, k + 4);
      p.awake = poses[k + 8] > 0;
      const { x, y, z } = p.mesh.position;
      const vy = y - p.y;
      // Smette di cadere di colpo: ha toccato terra.
      if (!p.landed && p.vy < -0.04 && vy > p.vy * 0.4 && y < 1.2) {
        p.landed = true;
        this.onThud?.(x, z);
      }
      p.y = y;
      p.vy = vy;
    }
  }

  /** `where` e `height`: dove si vede ogni pecora. */
  update(dt: number, flock: number, where: (id: number) => { x: number; z: number }, height: (id: number) => number): void {
    if (!this.pieces.size) return;
    let moving = false;
    for (const p of [...this.pieces.values()]) {
      const { x, y, z } = p.mesh.position;
      p.age += dt;
      const { home } = p;
      const inside = x > home.minX - 0.4 && x < home.maxX + 0.4 && z > home.minZ - 0.4 && z < home.maxZ + 0.4;
      if (y < -3 || p.sinking > SINK) {
        this.drop(p);
        continue;
      }
      if (p.sinking || (p.age > STAY && !inside)) {
        if (!p.sinking) this.send({ t: 'remove', id: p.id });
        p.sinking += dt;
        p.mesh.position.y -= (dt / SINK) * 1.8;
      }
      moving ||= p.awake;
      p.mesh.updateMatrixWorld();
      followShadow(p.shadow, p.mesh);
    }
    if (dt <= 0) return;
    this.owed = Math.min(0.1, this.owed + dt);
    // Tutto fermo e nessuna pecora accanto: la fisica riposa.
    if (this.busy || !(moving || this.touched(flock, where))) return;
    const spots = new Float32Array(flock * 3);
    for (let i = 0; i < flock; i++) {
      const { x, z } = where(i);
      spots.set([x, height(i), z], i * 3);
    }
    this.busy = true;
    this.worker?.postMessage({ t: 'step', dt: this.owed, flock: spots } satisfies ToDebris, [spots.buffer]);
    this.owed = 0;
  }

  private touched(flock: number, where: (id: number) => { x: number; z: number }): boolean {
    for (let i = 0; i < flock; i++) {
      const s = where(i);
      for (const { mesh: { position: o } } of this.pieces.values()) if (Math.abs(s.x - o.x) < REACH && Math.abs(s.z - o.z) < REACH) return true;
    }
    return false;
  }
}

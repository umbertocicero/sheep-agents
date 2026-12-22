import * as THREE from 'three';
import type { Panel, Prop, PropStage, World } from '../sim/world';
import { at, flatMat, merge, paint } from './geometry';
import { TREETOP, brokenTreeGeometries, coverGeometries, treeGeometries } from './props';

type Rand = () => number;

/** Un pezzo di modello, visibile solo in alcuni stati dell'oggetto. */
interface Slot {
  prop: number;
  stages: readonly PropStage[];
  geos: THREE.BufferGeometry[];
  start: number;
  count: number;
}

/** Tante forme in un'unica mesh: nascondere un pezzo non aggiunge disegni a ogni fotogramma. */
class Batch {
  readonly slots: Slot[] = [];
  mesh!: THREE.Mesh;
  private full!: Float32Array;

  add(prop: number, stages: readonly PropStage[], geos: THREE.BufferGeometry[]): void {
    if (geos.length) this.slots.push({ prop, stages, geos, start: 0, count: 0 });
  }

  build(material: THREE.Material): THREE.Mesh {
    let n = 0;
    for (const s of this.slots) {
      s.start = n;
      for (const g of s.geos) n += g.getAttribute('position').count;
      s.count = n - s.start;
    }
    const geo = merge(this.slots.flatMap((s) => s.geos));
    for (const s of this.slots) s.geos = [];
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    pos.setUsage(THREE.DynamicDrawUsage);
    this.full = (pos.array as Float32Array).slice();
    this.mesh = new THREE.Mesh(geo, material);
    return this.mesh;
  }

  /** Un pezzo nascosto ha tutti i vertici nello stesso punto: non disegna nulla. */
  show(s: Slot, on: boolean): void {
    const pos = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const from = s.start * 3;
    const to = from + s.count * 3;
    if (on) pos.array.set(this.full.subarray(from, to), from);
    else pos.array.fill(0, from, to);
    pos.addUpdateRange(from, to - from);
    pos.needsUpdate = true;
  }

  /** Copia di un pezzo, per animarlo da solo. */
  copy(s: Slot): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const src = this.mesh.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(this.full.slice(s.start * 3, (s.start + s.count) * 3), 3));
    for (const name of ['normal', 'color']) {
      g.setAttribute(name, new THREE.BufferAttribute((src.getAttribute(name).array as Float32Array).slice(s.start * 3, (s.start + s.count) * 3), 3));
    }
    return g;
  }
}

/** Una cima o un albero intero che sta cadendo. */
interface Falling {
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  axis: THREE.Vector3;
  dx: number;
  dz: number;
  top: boolean;
  /** Altezza da cui cade (cima) o lunghezza (albero). */
  size: number;
  scale: number;
  v: number;
  angle: number;
  landed: number;
}

const GRAVITY = 14;

/** Mezzo secondo a terra, poi il legno caduto affonda nell'erba. */
const REST = 0.6;
const SINK = 0.9;

/** Tutto ciò che gli spari rompono: modelli interi e rotti, cadute degli alberi, ingombri per la telecamera. */
export class Breakables {
  readonly root = new THREE.Group();
  /** Da ricontrollare dopo ogni cambio: gli oggetti distrutti non fermano più la telecamera. */
  colliders: THREE.Box3[] = [];
  /** Un albero o una cima ha toccato terra, da (x,z) a (x2,z2). */
  onLand: ((x: number, z: number, x2: number, z2: number, scale: number) => void) | null = null;
  private readonly solid = new Batch();
  private readonly trunks = new Batch();
  private readonly stages: PropStage[];
  private readonly falling: Falling[] = [];
  private readonly fallMaterial = flatMat();
  private readonly gates = new Map<number, { whole: THREE.Object3D; broken: THREE.Object3D }>();

  /** `R` è il caso dello scenario: serve solo ai modelli interi, così il resto del prato non cambia. */
  constructor(private world: World, R: Rand, chance: Rand) {
    this.stages = world.props.map(() => 0);
    for (const p of world.props) {
      if (p.box) {
        const n = this.nth(p);
        this.solid.add(p.id, [0], coverGeometries(p.box, n, 0, R));
        this.solid.add(p.id, [1], coverGeometries(p.box, n, 1, chance));
        this.solid.add(p.id, [2], coverGeometries(p.box, n, 2, chance));
      } else if (p.tree) {
        const { trunk, crown } = treeGeometries(p.tree, R);
        const { jag, stump } = brokenTreeGeometries(p.tree, chance);
        const tops: readonly number[] = TREETOP[p.tree.kind];
        this.trunks.add(p.id, [0, 1], trunk.slice(0, 1));
        this.trunks.add(p.id, [0, 1, 2], trunk.slice(1));
        this.trunks.add(p.id, [1], jag);
        this.trunks.add(p.id, [2], stump);
        this.solid.add(p.id, [0, 1], crown.filter((_, i) => !tops.includes(i)));
        this.solid.add(p.id, [0], crown.filter((_, i) => tops.includes(i)));
      } else if (p.kind === 'fence') {
        this.solid.add(p.id, [0], rails(p.panel!));
        this.solid.add(p.id, [2], brokenRails(p.panel!, chance));
      }
    }
  }

  /** `extraTrunks`: tronchi della cornice, fuori dal recinto. Stesso materiale, mai rotti. */
  build(trunkMaterial: THREE.Material, extraTrunks: THREE.BufferGeometry[]): void {
    this.trunks.add(-1, [0], extraTrunks);
    this.root.add(this.solid.build(flatMat()), this.trunks.build(trunkMaterial));
    this.reset(this.world);
  }

  /** I cancelli si muovono, quindi hanno mesh proprie. */
  addGate(prop: number, whole: THREE.Object3D, broken: THREE.Object3D): void {
    this.gates.set(prop, { whole, broken });
    broken.visible = false;
  }

  /** Quanti oggetti dello stesso tipo precedono questo. */
  nth(p: Prop): number {
    return this.world.props.filter((o) => o.kind === p.kind && o.id < p.id).length;
  }

  /** Mostra il pascolo com'è adesso in `world`, senza animazioni. */
  reset(world: World): void {
    this.world = world;
    for (const f of this.falling.splice(0)) this.drop(f);
    for (const batch of [this.solid, this.trunks]) {
      for (const s of batch.slots) if (s.prop >= 0) batch.show(s, s.stages.includes(world.stage(world.props[s.prop])));
    }
    for (const p of world.props) {
      this.stages[p.id] = world.stage(p);
      this.paintGate(p);
    }
    this.colliders = this.listColliders();
  }

  /** Aggiorna un oggetto appena colpito nella direzione (dx,dz). */
  hit(p: Prop, dx: number, dz: number): void {
    const before = this.stages[p.id];
    const now = this.world.stage(p);
    if (now === before) return;
    this.stages[p.id] = now;
    const gone: THREE.BufferGeometry[] = [];
    for (const batch of [this.solid, this.trunks]) {
      for (const s of batch.slots) {
        if (s.prop !== p.id) continue;
        const was = s.stages.includes(before);
        const is = s.stages.includes(now);
        if (was && !is && p.tree) gone.push(batch.copy(s));
        if (was !== is) batch.show(s, is);
      }
    }
    if (gone.length) this.fall(p, gone, now === 1, dx, dz);
    this.paintGate(p);
    this.colliders = this.listColliders();
  }

  private paintGate(p: Prop): void {
    const g = this.gates.get(p.id);
    if (!g) return;
    g.broken.visible = this.world.stage(p) === 2;
    g.whole.visible = !g.broken.visible;
  }

  private fall(p: Prop, parts: THREE.BufferGeometry[], top: boolean, dx: number, dz: number): void {
    const t = p.tree!;
    const height = top ? (t.kind === 'pine' ? 4.6 : 3.9) * t.scale : 0.5;
    const geo = merge(parts);
    for (const g of parts) g.dispose();
    geo.translate(-t.x, -height, -t.z);
    const mesh = new THREE.Mesh(geo, this.fallMaterial);
    const pivot = new THREE.Group();
    pivot.position.set(t.x, height, t.z);
    pivot.add(mesh);
    this.root.add(pivot);
    this.falling.push({
      pivot, mesh, dx, dz, top, size: top ? height : 5 * t.scale, scale: t.scale,
      // Asse orizzontale perpendicolare al colpo: si cade nel verso dello sparo.
      axis: new THREE.Vector3(dz, 0, -dx).normalize(), v: top ? 0 : 0.35, angle: 0, landed: -1,
    });
  }

  private drop(f: Falling): void {
    this.root.remove(f.pivot);
    f.mesh.geometry.dispose();
  }

  update(dt: number): void {
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i];
      const o = f.pivot.position;
      if (f.landed >= 0) {
        f.landed += dt;
        if (f.landed > REST) o.y -= (dt / SINK) * 2.6 * f.scale;
        if (f.landed > REST + SINK) {
          this.drop(f);
          this.falling.splice(i, 1);
        }
        continue;
      }
      if (f.top) {
        f.v += GRAVITY * dt;
        o.y -= f.v * dt;
        o.x += f.dx * 2.2 * dt;
        o.z += f.dz * 2.2 * dt;
        f.angle = Math.min(1.5, f.angle + dt * 1.7);
      } else {
        f.v += Math.sin(f.angle + 0.12) * 5 * dt;
        f.angle += f.v * dt;
      }
      const ground = 0.7 * f.scale;
      if (f.top ? o.y <= ground : f.angle >= 1.42) {
        if (f.top) o.y = ground;
        else f.angle = 1.42;
        f.landed = 0;
        const reach = f.top ? 1 : f.size;
        this.onLand?.(o.x, o.z, o.x + f.dx * reach, o.z + f.dz * reach, f.scale);
      }
      f.pivot.quaternion.setFromAxisAngle(f.axis, f.angle);
    }
  }

  private listColliders(): THREE.Box3[] {
    const out: THREE.Box3[] = [];
    for (const p of this.world.props) {
      const stage = this.world.stage(p);
      if (p.box) {
        if (p.box.solid) out.push(new THREE.Box3(new THREE.Vector3(p.box.minX, 0, p.box.minZ), new THREE.Vector3(p.box.maxX, stage === 2 ? 1 : p.box.height, p.box.maxZ)));
      } else if (p.tree && stage < 2) out.push(crownBox(p.tree, stage));
    }
    return out;
  }

  /** L'albero la cui chioma è inquadrata dal raggio, entro `max` metri. */
  crownUnder(ray: THREE.Ray, max: number): Prop | null {
    let best: Prop | null = null;
    const hit = new THREE.Vector3();
    for (const p of this.world.props) {
      if (!p.tree || this.stages[p.id] === 2) continue;
      if (!ray.intersectBox(crownBox(p.tree, this.stages[p.id]), hit)) continue;
      const d = hit.distanceTo(ray.origin);
      if (d < max) {
        max = d;
        best = p;
      }
    }
    return best;
  }
}

/** Ingombro della chioma. */
export function crownBox(t: { x: number; z: number; scale: number }, stage: PropStage): THREE.Box3 {
  const s = t.scale;
  return new THREE.Box3(new THREE.Vector3(t.x - 1.4 * s, 2 * s, t.z - 1.4 * s), new THREE.Vector3(t.x + 1.4 * s, (stage ? 4.2 : 5.2) * s, t.z + 1.4 * s));
}

const RAIL = 0xa8703f;

function rails({ ax, az, bx, bz }: Panel): THREE.BufferGeometry[] {
  const len = Math.hypot(bx - ax, bz - az);
  const yaw = Math.atan2(bx - ax, bz - az);
  return [0.45, 0.95].map((y) => paint(at(new THREE.BoxGeometry(0.08, 0.13, len), (ax + bx) / 2, y, (az + bz) / 2, 0, yaw), RAIL, 0.05, 7));
}

/** Traverse spezzate a metà che pendono dai pali: il varco si vede, ma il recinto chiude ancora. */
function brokenRails({ ax, az, bx, bz }: Panel, R: Rand): THREE.BufferGeometry[] {
  const len = Math.hypot(bx - ax, bz - az);
  const yaw = Math.atan2(bx - ax, bz - az);
  const out: THREE.BufferGeometry[] = [];
  const stub = (y: number, from: number, size: number, droop: number) => {
    // Nel sistema del tratto (lungo Z), incernierata al palo `from`.
    const g = new THREE.BoxGeometry(0.08, 0.13, size).translate(0, 0, size / 2);
    at(g, 0, y, 0, droop);
    if (from) g.rotateY(Math.PI);
    g.translate(0, 0, from * len);
    out.push(paint(at(g, ax, 0, az, 0, yaw), RAIL, 0.08, 7 + from));
    // La punta scheggiata, chiara.
    const tip = new THREE.ConeGeometry(0.07, 0.24, 4).rotateX(Math.PI / 2).translate(0, 0, size + 0.08);
    at(tip, 0, y, 0, droop);
    if (from) tip.rotateY(Math.PI);
    tip.translate(0, 0, from * len);
    out.push(paint(at(tip, ax, 0, az, 0, yaw), 0xe3c08d, 0.05, 9));
  };
  const cut = len * (0.35 + R() * 0.3);
  stub(0.95, 0, cut - 0.15, 0.55 + R() * 0.2);
  stub(0.95, 1, (len - cut) * 0.6, 0.35 + R() * 0.3);
  stub(0.45, 0, len * 0.47, 0.22);
  stub(0.45, 1, len * 0.47, 0.18);
  // Un pezzo di traversa finito nell'erba.
  out.push(paint(at(new THREE.BoxGeometry(0.08, 0.1, 0.8), (ax + bx) / 2 + (R() - 0.5), 0.05, (az + bz) / 2 + (R() - 0.5), 0, R() * 3), RAIL, 0.08, 8));
  return out;
}

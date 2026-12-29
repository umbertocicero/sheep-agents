import * as THREE from 'three';
import { TREETOP, type Panel, type Prop, type PropStage, type World } from '../sim/world';
import { at, merge } from './geometry';
import { inBreeze } from './breeze';
import { followShadow, stillShadow, sunShadow } from './sunShadow';
import { box, tint } from './soft';
import { SKIN, skin, surfaceMat } from './surface';
import { brokenTreeGeometries, coverGeometries, treeGeometries } from './props';

type Rand = () => number;

/** Un pezzo di modello, visibile solo in alcuni stati dell'oggetto. */
interface Slot {
  prop: number;
  stages: readonly PropStage[];
  geos: THREE.BufferGeometry[];
  /** Intervallo di vertici e di indici nella mesh comune. */
  start: number;
  count: number;
  from: number;
  size: number;
  on: boolean;
  /** Pezzi sparsi a terra: al loro posto, se la fisica è pronta, volano quelli di `debris.ts`. */
  loose: boolean;
}

/**
 * Tante forme in un'unica mesh, un solo disegno a fotogramma. L'indice contiene solo i pezzi in vista:
 * i modelli rotti, finché nessuno spara, non costano niente.
 */
class Batch {
  readonly slots: Slot[] = [];
  mesh!: THREE.Mesh;
  private full!: Uint32Array;

  add(prop: number, stages: readonly PropStage[], geos: THREE.BufferGeometry[]): void {
    for (const loose of [false, true]) {
      const some = geos.filter((g) => !!g.userData.loose === loose);
      if (some.length) this.slots.push({ prop, stages, geos: some, start: 0, count: 0, from: 0, size: 0, on: true, loose });
    }
  }

  build(material: THREE.Material): THREE.Mesh {
    let n = 0;
    let k = 0;
    for (const s of this.slots) {
      s.start = n;
      s.from = k;
      for (const g of s.geos) {
        n += g.getAttribute('position').count;
        k += g.index!.count;
      }
      s.count = n - s.start;
      s.size = k - s.from;
    }
    const geo = merge(this.slots.flatMap((s) => s.geos));
    for (const s of this.slots) s.geos = [];
    this.full = Uint32Array.from(geo.index!.array);
    geo.setIndex(new THREE.BufferAttribute(this.full.slice(), 1).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(geo, material);
    return this.mesh;
  }

  /** Riscrive l'indice con i soli pezzi accesi (`on`). */
  refresh(): void {
    const { geometry } = this.mesh;
    const index = geometry.index!;
    let n = 0;
    for (const s of this.slots) {
      if (!s.on) continue;
      (index.array as Uint32Array).set(this.full.subarray(s.from, s.from + s.size), n);
      n += s.size;
    }
    index.needsUpdate = true;
    geometry.setDrawRange(0, n);
  }

  /** Copia di un pezzo, per animarlo da solo. */
  copy(s: Slot): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const src = this.mesh.geometry;
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['skin', 1]] as const) {
      g.setAttribute(name, new THREE.BufferAttribute((src.getAttribute(name).array as Float32Array).slice(s.start * size, (s.start + s.count) * size), size));
    }
    g.setIndex(Array.from(this.full.subarray(s.from, s.from + s.size), (i) => i - s.start));
    return g;
  }
}

/** Una cima o un albero intero che sta cadendo. */
interface Falling {
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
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
  /** Fa volare i pezzi di un oggetto distrutto nella direzione (dx,dz). Falso se non può: restano quelli fermi. */
  scatter: ((p: Prop, n: number, dx: number, dz: number) => boolean) | null = null;
  private readonly solid = new Batch();
  private readonly trunks = new Batch();
  private readonly stages: PropStage[];
  private readonly falling: Falling[] = [];
  private readonly fallMaterial = surfaceMat();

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
    this.root.add(this.solid.build(inBreeze(surfaceMat(), 'crowns')), this.trunks.build(trunkMaterial));
    // Stesse geometrie: ciò che si rompe cambia anche ombra.
    this.root.add(stillShadow(this.solid.mesh.geometry), stillShadow(this.trunks.mesh.geometry));
    this.reset(this.world);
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
      for (const s of batch.slots) if (s.prop >= 0) s.on = s.stages.includes(world.stage(world.props[s.prop]));
      batch.refresh();
    }
    for (const p of world.props) {
      this.stages[p.id] = world.stage(p);
    }
    this.colliders = this.listColliders();
  }

  /** Aggiorna un oggetto appena colpito nella direzione (dx,dz). */
  hit(p: Prop, dx: number, dz: number): void {
    const before = this.stages[p.id];
    const now = this.world.stage(p);
    if (now === before) return;
    this.stages[p.id] = now;
    const flown = now === 2 && !p.tree && !!this.scatter?.(p, this.nth(p), dx, dz);
    const gone: THREE.BufferGeometry[] = [];
    for (const batch of [this.solid, this.trunks]) {
      for (const s of batch.slots) {
        if (s.prop !== p.id) continue;
        const was = s.stages.includes(before);
        const is = s.stages.includes(now);
        if (was && !is && p.tree) gone.push(batch.copy(s));
        s.on = is && !(s.loose && flown);
      }
      batch.refresh();
    }
    if (gone.length) this.fall(p, gone, now === 1, dx, dz);
    this.colliders = this.listColliders();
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
    const shadow = sunShadow(geo);
    this.root.add(pivot, shadow);
    this.falling.push({
      pivot, mesh, shadow, dx, dz, top, size: top ? height : 5 * t.scale, scale: t.scale,
      // Asse orizzontale perpendicolare al colpo: si cade nel verso dello sparo.
      axis: new THREE.Vector3(dz, 0, -dx).normalize(), v: top ? 0 : 0.35, angle: 0, landed: -1,
    });
  }

  private drop(f: Falling): void {
    this.root.remove(f.pivot, f.shadow);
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
    for (const f of this.falling) {
      f.shadow.visible = f.landed <= REST;
      f.pivot.updateMatrixWorld();
      followShadow(f.shadow, f.mesh);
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
}

/** Ingombro della chioma. */
export function crownBox(t: { x: number; z: number; scale: number }, stage: PropStage): THREE.Box3 {
  const s = t.scale;
  return new THREE.Box3(new THREE.Vector3(t.x - 1.4 * s, 2 * s, t.z - 1.4 * s), new THREE.Vector3(t.x + 1.4 * s, (stage ? 4.2 : 5.2) * s, t.z + 1.4 * s));
}

export const RAIL = 0xa8703f;

/** Traversa tonda e un po' schiacciata, lungo Z: pochi triangoli, perché ce ne sono quasi duecento. */
const plank = (len: number) => at(new THREE.CylinderGeometry(0.085, 0.085, len, 8), 0, 0, 0, Math.PI / 2, 0, 0, 0.55, 1, 1);

function rails({ ax, az, bx, bz }: Panel): THREE.BufferGeometry[] {
  const len = Math.hypot(bx - ax, bz - az);
  const yaw = Math.atan2(bx - ax, bz - az);
  return [0.45, 0.95].map((y) => skin(SKIN.woodFlat, tint(at(plank(len), (ax + bx) / 2, y, (az + bz) / 2, 0, yaw), RAIL, 0.07, ax * 3 + az + y)));
}

/** Traverse spezzate a metà che pendono dai pali: il varco si vede, ma il recinto chiude ancora. */
function brokenRails({ ax, az, bx, bz }: Panel, R: Rand): THREE.BufferGeometry[] {
  const len = Math.hypot(bx - ax, bz - az);
  const yaw = Math.atan2(bx - ax, bz - az);
  const out: THREE.BufferGeometry[] = [];
  const stub = (y: number, from: number, size: number, droop: number) => {
    // Nel sistema del tratto (lungo Z), incernierata al palo `from`.
    const g = box(0.08, 0.14, size).translate(0, 0, size / 2);
    at(g, 0, y, 0, droop);
    if (from) g.rotateY(Math.PI);
    g.translate(0, 0, from * len);
    out.push(tint(at(g, ax, 0, az, 0, yaw), RAIL, 0.08, 7 + from));
    // La punta scheggiata, chiara.
    const tip = new THREE.ConeGeometry(0.07, 0.24, 4).rotateX(Math.PI / 2).translate(0, 0, size + 0.08);
    at(tip, 0, y, 0, droop);
    if (from) tip.rotateY(Math.PI);
    tip.translate(0, 0, from * len);
    out.push(tint(at(tip, ax, 0, az, 0, yaw), 0xe3c08d, 0.05, 9));
  };
  const cut = len * (0.35 + R() * 0.3);
  stub(0.95, 0, cut - 0.15, 0.55 + R() * 0.2);
  stub(0.95, 1, (len - cut) * 0.6, 0.35 + R() * 0.3);
  stub(0.45, 0, len * 0.47, 0.22);
  stub(0.45, 1, len * 0.47, 0.18);
  // Un pezzo di traversa finito nell'erba.
  const chip = tint(at(box(0.08, 0.1, 0.8), (ax + bx) / 2 + (R() - 0.5), 0.05, (az + bz) / 2 + (R() - 0.5), 0, R() * 3), RAIL, 0.08, 8);
  chip.userData.loose = true;
  out.push(chip);
  return out.map((g) => skin(SKIN.woodFlat, g));
}

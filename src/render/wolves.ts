import * as THREE from 'three';
import { HELD } from '../sim/carry';
import { clamp, lerp, wrapAngle, yawOf } from '../sim/math';
import type { World } from '../sim/world';
import { at, ball, loft, merge, paint, shadowGeometry, share, softMat } from './geometry';
import type { SimView } from './sheepRenderer';
import { sunShadows } from './sunShadow';
import { hillHeight } from './terrain';

const COAT = 0x74747c;
const DARK = 0x45444d;
const PALE = 0xd9d4cb;
const NOSE = 0x17151a;
const EYES = 0xffcf3a;
const TONGUE = 0xd9656c;

const HEAD: [number, number, number] = [0, 0.86, 0.5];
const JAW: [number, number, number] = [0, -0.05, 0.22];
const TAIL: [number, number, number] = [0, 0.7, -0.52];
const HIP_Y = 0.5;
const LEGS: [number, number][] = [[0.15, 0.32], [-0.15, 0.32], [0.14, -0.36], [-0.14, -0.36]];
/** Più grossi di una pecora, da lontano si devono riconoscere subito. */
const SIZE = 1.3;

/** Quanti lupi girano attorno al recinto. */
const PACK = 4;
/** A quanto dal recinto girano di solito e quando adocchiano una pecora in braccio (m): gli alberi cominciano a 5. */
const AWAY = 3.3;
const CLOSE = 2.4;
const PROWL = 1.3;
const STALK = 5;
/** Una pecora in braccio li attira se il recinto è vicino così (m). */
const TEMPTED = 9;
/** Trascinano la preda per tanto, a questa velocità, e da qui in poi spariscono nell'erba (m, m/s). */
const HAUL = 15;
const HAUL_SPEED = 3.6;
const FADE = 9;
/** Un attimo di strattoni prima di partire (s). */
const TUG = 0.45;

const { smoothstep } = THREE.MathUtils;

function bodyGeometry(): THREE.BufferGeometry {
  const [coat, dark, pale, c] = [COAT, DARK, PALE, 0].map((x) => new THREE.Color(x));
  const trunk = loft([
    [-0.58, 0.66, 0.06, 0.07], [-0.5, 0.66, 0.18, 0.19], [-0.32, 0.66, 0.23, 0.23], [-0.08, 0.65, 0.22, 0.22],
    [0.16, 0.66, 0.27, 0.29], [0.34, 0.68, 0.28, 0.31], [0.47, 0.72, 0.2, 0.23], [0.55, 0.75, 0.08, 0.09],
  ], 18, (_x, y) => c.copy(pale).lerp(coat, smoothstep(y, 0.46, 0.6)).lerp(dark, smoothstep(y, 0.78, 0.92) * 0.8));
  // Criniera folta: tre batuffoli attorno al collo.
  const ruff = [[0, 0.86, 0.3, 0.25, 0.22, 0.24], [0, 0.72, 0.44, 0.25, 0.26, 0.18], [0, 0.95, 0.08, 0.17, 0.13, 0.24]]
    .map(([x, y, z, rx, ry, rz], i) => ball(i === 1 ? 0xb9b5b0 : i === 2 ? DARK : COAT, x, y, z, rx, ry, rz, 2));
  return share(merge([trunk, ...ruff]));
}

/** Testa con il perno alla nuca: muso lungo, orecchie dritte, occhi gialli sotto sopracciglia cattive. */
function headGeometry(): THREE.BufferGeometry {
  const [coat, dark, pale, c] = [COAT, DARK, PALE, 0].map((x) => new THREE.Color(x));
  const parts = [
    loft([
      [-0.12, 0.05, 0.1, 0.1], [-0.04, 0.08, 0.19, 0.17], [0.08, 0.09, 0.215, 0.185], [0.18, 0.06, 0.175, 0.145],
      [0.27, 0.03, 0.115, 0.095], [0.4, 0.02, 0.095, 0.072], [0.52, 0.015, 0.082, 0.06], [0.565, 0.015, 0.045, 0.035],
    ], 18, (x, y, z) => c.copy(coat).lerp(pale, Math.max(smoothstep(0.03 - y, 0, 0.05), smoothstep(Math.abs(x), 0.13, 0.19) * smoothstep(z, 0, 0.1)))
      .lerp(dark, (1 - smoothstep(Math.abs(x), 0.03, 0.08)) * smoothstep(y, 0.07, 0.12) * 0.7)),
    ball(NOSE, 0, 0.06, 0.56, 0.048, 0.038, 0.034, 2),
  ];
  for (const sx of [-1, 1]) {
    parts.push(
      ball(EYES, sx * 0.098, 0.135, 0.185, 0.05, 0.046, 0.04, 2),
      ball(NOSE, sx * 0.092, 0.136, 0.222, 0.017, 0.026, 0.012, 1),
      at(ball(DARK, 0, 0, 0, 0.075, 0.022, 0.04, 1), sx * 0.092, 0.187, 0.19, 0, 0, sx * 0.45),
      // Zanne: spuntano anche a bocca chiusa.
      paint(at(new THREE.ConeGeometry(0.014, 0.06, 6).rotateX(Math.PI), sx * 0.05, -0.045, 0.49), 0xfffdf4),
    );
    const ear = loft([[0, 0, 0.082, 0.034], [0.09, 0, 0.07, 0.03], [0.19, 0, 0.035, 0.018], [0.25, 0, 0.004, 0.004]], 10, () => dark).rotateX(-Math.PI / 2);
    const inner = loft([[0.01, 0.02, 0.05, 0.02], [0.1, 0.02, 0.04, 0.016], [0.17, 0.016, 0.01, 0.006]], 8, () => new THREE.Color(0xc79a90)).rotateX(-Math.PI / 2);
    for (const g of [ear, inner]) parts.push(at(g, sx * 0.13, 0.19, 0, 0.05, 0, sx * -0.22));
  }
  return share(merge(parts));
}

function jawGeometry(): THREE.BufferGeometry {
  return share(merge([
    loft([[-0.02, 0, 0.085, 0.022], [0.12, -0.004, 0.075, 0.026], [0.26, -0.002, 0.056, 0.02], [0.3, 0, 0.02, 0.01]], 12, () => new THREE.Color(PALE)),
    ball(0x5a2328, 0, 0.014, 0.12, 0.058, 0.012, 0.13),
    ball(TONGUE, 0, 0.026, 0.17, 0.04, 0.012, 0.12),
    ...[-1, 1].map((sx) => paint(at(new THREE.ConeGeometry(0.012, 0.045, 6), sx * 0.04, 0.03, 0.25), 0xfffdf4)),
  ]));
}

function legGeometry(): THREE.BufferGeometry {
  const [coat, pale, c] = [COAT, PALE, 0].map((x) => new THREE.Color(x));
  const leg = loft([[-0.08, 0, 0.1, 0.12], [0.1, 0, 0.085, 0.095], [0.26, 0, 0.055, 0.06], [0.43, 0, 0.052, 0.056], [0.47, 0, 0.04, 0.045]], 10,
    (_x, _y, z) => c.copy(coat).lerp(pale, smoothstep(z, 0.12, 0.3) * 0.7)).rotateX(Math.PI / 2);
  return share(merge([leg, ball(DARK, 0, -0.455, 0.035, 0.066, 0.044, 0.095, 2)]));
}

function tailGeometry(): THREE.BufferGeometry {
  const [coat, dark, c] = [COAT, DARK, 0].map((x) => new THREE.Color(x));
  return share(loft([[-0.04, 0, 0.05, 0.05], [0.12, 0, 0.09, 0.095], [0.32, -0.01, 0.115, 0.12], [0.48, -0.01, 0.08, 0.085], [0.6, 0, 0.012, 0.015]], 12,
    (_x, _y, z) => c.copy(coat).lerp(dark, smoothstep(z, 0.36, 0.5))).rotateY(Math.PI));
}

interface Wolf {
  /** Posto lungo il giro del recinto (m) e quanto ne sta fuori. */
  s: number;
  away: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  phase: number;
  /** 0 = nascosto nell'erba, 1 = in piedi. */
  up: number;
  jaw: number;
  hunt: Hunt | null;
}

interface Hunt {
  id: number;
  x: number;
  z: number;
  /** Quando mordono (s di gioco). */
  at: number;
  /** Verso cui la trascinano via. */
  dx: number;
  dz: number;
}

/** Dove si vede chi è stato preso dai lupi. `gone`: sparito nell'erba. */
export interface Taken {
  x: number;
  y: number;
  z: number;
  gone: boolean;
}

/** Quanta strada ha fatto la preda, `t` secondi dopo il morso. */
export function hauled(t: number): number {
  const k = Math.max(0, t - TUG);
  // Parte piano, a strattoni.
  return Math.min(HAUL, HAUL_SPEED * (k - 0.35 * (1 - Math.exp(-k / 0.35))));
}

/**
 * I lupi fuori dal recinto. Solo grafica: girano là attorno, si avvicinano dove qualcuno ha una pecora in braccio
 * (cosa che vedono tutti) e portano via chi atterra di là. La sorte della pecora la decide la simulazione.
 */
export class Wolves {
  readonly group = new THREE.Group();
  /** Tronchi fuori dal recinto: la preda si trascina dove non ce ne sono. */
  trees: readonly { x: number; z: number }[] = [];
  private readonly pack: Wolf[] = [];
  private hunts: Hunt[] = [];
  private readonly parts: Record<'body' | 'head' | 'jaw' | 'tail' | 'leg' | 'shadow' | 'castBody' | 'castHead', THREE.InstancedMesh>;
  private readonly m = new THREE.Matrix4();
  private readonly mBody = new THREE.Matrix4();
  private readonly mHead = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly p = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly scale = new THREE.Vector3(SIZE, SIZE, SIZE);
  private clock = 0;
  /** Tempo di gioco dell'ultimo fotogramma. */
  private last = 0;

  constructor(private world: World) {
    const mat = softMat({ emissive: 0x2a292c });
    const make = (g: THREE.BufferGeometry, n = PACK): THREE.InstancedMesh => new THREE.InstancedMesh(g, mat, n);
    const [body, head] = [bodyGeometry(), headGeometry()];
    this.parts = {
      body: make(body), head: make(head), jaw: make(jawGeometry()), tail: make(tailGeometry()), leg: make(legGeometry(), PACK * 4),
      shadow: new THREE.InstancedMesh(shadowGeometry(), new THREE.MeshBasicMaterial({ color: 0x2a3a10, vertexColors: true, transparent: true, opacity: 0.28, depthWrite: false }), PACK),
      castBody: sunShadows(body, PACK), castHead: sunShadows(head, PACK),
    };
    this.parts.shadow.renderOrder = -1;
    for (const mesh of Object.values(this.parts)) {
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(mesh);
    }
    this.group.visible = false;
    this.reset(world);
  }

  reset(world: World): void {
    this.world = world;
    this.hunts = [];
    this.pack.length = 0;
    for (let i = 0; i < PACK; i++) {
      this.pack.push({ s: (this.length * (i + 0.35)) / PACK, away: AWAY, x: 0, z: 0, yaw: 0, speed: 0, phase: i, up: 1, jaw: 0, hunt: null });
      Object.assign(this.pack[i], this.spot(this.pack[i].s, AWAY));
    }
  }

  /** `id` è atterrata in (x,z): tra `bite` secondi i lupi la prendono. */
  hunt(id: number, x: number, z: number, time: number, bite: number): void {
    const { halfW, halfD } = this.world;
    const side = Math.abs(x) - halfW > Math.abs(z) - halfD;
    const straight = side ? yawOf(Math.sign(x), 0) : yawOf(0, Math.sign(z));
    // La strada più sgombra da alberi, a parità la più dritta.
    const clear = (yaw: number): number => Math.min(2, ...this.trees.map((t) => {
      const [ox, oz] = [t.x - x, t.z - z];
      const along = clamp(ox * Math.sin(yaw) + oz * Math.cos(yaw), 0, HAUL);
      return Math.hypot(ox - Math.sin(yaw) * along, oz - Math.cos(yaw) * along);
    }));
    let yaw = straight;
    let best = -Infinity;
    for (const off of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
      const score = clear(straight + off) - Math.abs(off) * 0.3;
      if (score > best) {
        best = score;
        yaw = straight + off;
      }
    }
    const h: Hunt = { id, x, z, at: time + bite, dx: Math.sin(yaw), dz: Math.cos(yaw) };
    this.hunts.push(h);
    const free = this.pack.filter((w) => !w.hunt).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, 2);
    free.forEach((w, i) => {
      w.hunt = h;
      // Troppo lontano, o oltre un angolo: sbuca dall'erba lì vicino.
      const near = Math.hypot(w.x - x, w.z - z) < 14 && (side ? Math.abs(w.x) > halfW && w.x * x > 0 : Math.abs(w.z) > halfD && w.z * z > 0);
      if (near) return;
      const aside = i === 0 ? 2.5 : -3;
      Object.assign(w, { x: x + h.dx * 5.5 + h.dz * aside, z: z + h.dz * 5.5 - h.dx * aside, up: 0 });
      w.yaw = yawOf(x - w.x, z - w.z);
    });
  }

  /** Dove si vede il corpo di chi hanno preso, morta in (x,z). Null se non è roba loro. */
  taken(id: number, x: number, z: number, time: number): Taken | null {
    const h = this.hunts.find((o) => o.id === id);
    if (!h) return null;
    const d = hauled(time - h.at);
    const [px, pz] = [x + h.dx * d, z + h.dz * d];
    return { x: px, y: this.ground(px, pz) - smoothstep(d, FADE, HAUL) * 1.7, z: pz, gone: d >= HAUL };
  }

  private ground(x: number, z: number): number {
    return hillHeight(x, z, this.world.halfW, this.world.halfD);
  }

  // ------------------------------------------------------------ giro attorno al recinto

  private get length(): number {
    return 4 * (this.world.halfW + this.world.halfD);
  }

  /** Il punto a `s` metri lungo il recinto, in senso orario dall'angolo (-,-), `away` metri più fuori. */
  private spot(s: number, away: number): { x: number; z: number } {
    const [w, d] = [this.world.halfW * 2, this.world.halfD * 2];
    let k = ((s % this.length) + this.length) % this.length;
    const [x, z] = k < w ? [k, 0] : (k -= w) < d ? [w, k] : (k -= d) < w ? [w - k, d] : [0, d - (k - w)];
    // Il giro esterno è un po' più lungo: si allarga in proporzione, così agli angoli non ci sono salti.
    return { x: (x - w / 2) * (1 + away / (w / 2)), z: (z - d / 2) * (1 + away / (d / 2)) };
  }

  /** Il posto lungo il recinto più vicino a (x,z). */
  private along(x: number, z: number): number {
    const { halfW, halfD } = this.world;
    const [w, d] = [halfW * 2, halfD * 2];
    const cx = clamp(x, -halfW, halfW) + halfW;
    const cz = clamp(z, -halfD, halfD) + halfD;
    const gaps = [cz, w - cx, d - cz, cx];
    const side = gaps.indexOf(Math.min(...gaps));
    return side === 0 ? cx : side === 1 ? w + cz : side === 2 ? w + d + (w - cx) : 2 * w + d + (d - cz);
  }

  update(sim: SimView, dt: number, where: (id: number) => { x: number; z: number }): void {
    this.group.visible = true;
    this.clock += dt;
    this.last = sim.time;
    const held = sim.sheep.filter((s) => s.alive && s.toss > 0 && s.toss <= HELD)
      .find((s) => Math.min(this.world.halfW - Math.abs(s.x), this.world.halfD - Math.abs(s.z)) < TEMPTED);
    const bait = held ? this.along(held.x, held.z) : null;
    this.pack.forEach((w, i) => {
      if (w.hunt) this.chase(w, w.hunt, this.pack.findIndex((o) => o.hunt === w.hunt) === i, sim.time, dt, where);
      else this.prowl(w, i, bait, dt);
      w.phase += dt * w.speed * 3.6;
      this.draw(w, i);
    });
    for (const mesh of Object.values(this.parts)) mesh.instanceMatrix.needsUpdate = true;
  }

  private prowl(w: Wolf, i: number, bait: number | null, dt: number): void {
    let want = 0;
    let away = AWAY;
    if (bait !== null) {
      const goal = bait + (i - (PACK - 1) / 2) * 2.1;
      const gap = ((goal - w.s) % this.length + this.length * 1.5) % this.length - this.length / 2;
      want = clamp(gap * 2, -STALK, STALK);
      if (Math.abs(gap) < 6) away = CLOSE + (i % 2) * 0.7;
    } else {
      // Un tratto al passo, una sosta: ognuno con i suoi tempi e il suo verso.
      const beat = Math.sin(this.clock * 0.23 + i * 1.9) + 0.6 * Math.sin(this.clock * 0.41 + i * 4.1);
      want = (i % 2 ? -1 : 1) * PROWL * smoothstep(beat, -0.5, 0.1);
    }
    const from = { x: w.x, z: w.z };
    w.s += want * dt;
    w.away = lerp(w.away, away, Math.min(1, dt * 1.5));
    Object.assign(w, this.spot(w.s, w.away));
    w.up = Math.min(1, w.up + dt * 1.2);
    w.jaw = lerp(w.jaw, bait !== null ? 0.35 : 0.12, Math.min(1, dt * 5));
    this.walk(w, from, dt, bait !== null && Math.abs(want) < 0.6 ? yawOf(-w.x, -w.z) : null);
  }

  /** Corre dalla preda, la morde e la trascina via camminando all'indietro; l'altro le trotta accanto. */
  private chase(w: Wolf, h: Hunt, first: boolean, time: number, dt: number, where: (id: number) => { x: number; z: number }): void {
    const t = time - h.at;
    const d = hauled(t);
    const from = { x: w.x, z: w.z };
    if (d >= HAUL) {
      // Spariti nell'erba: ricompare più in là, lungo il recinto.
      w.hunt = null;
      w.s = this.along(h.x, h.z) + (first ? 13 : -13);
      w.away = AWAY + 1;
      w.up = 0;
      w.speed = 0;
      Object.assign(w, this.spot(w.s, w.away));
      return;
    }
    const prey = where(h.id);
    const [ahead, aside] = first ? [1.45, 0] : [0.3, 1.7];
    const [gx, gz] = [prey.x + h.dx * ahead + h.dz * aside, prey.z + h.dz * ahead - h.dx * aside];
    const gap = Math.hypot(gx - w.x, gz - w.z);
    // Arriva di sicuro in tempo per il morso; dopo resta attaccato.
    const speed = t < 0 ? Math.max(4, gap / Math.max(0.1, -t - 0.15)) : 14;
    const k = gap > 0 ? Math.min(1, (speed * dt) / gap) : 0;
    w.x += (gx - w.x) * k;
    w.z += (gz - w.z) * k;
    w.up = Math.min(w.up + dt * 3, 1);
    w.jaw = lerp(w.jaw, t < -0.25 ? 0.5 : t < 0 ? 1 : first ? 0.25 : 0.45, Math.min(1, dt * 14));
    const facing = gap > 1.2 && t < 0 ? null : first ? yawOf(prey.x - w.x, prey.z - w.z) : t < TUG ? yawOf(prey.x - w.x, prey.z - w.z) : yawOf(h.dx, h.dz);
    this.walk(w, from, dt, facing);
  }

  private walk(w: Wolf, from: { x: number; z: number }, dt: number, facing: number | null): void {
    if (dt <= 0) return;
    const [vx, vz] = [(w.x - from.x) / dt, (w.z - from.z) / dt];
    const speed = Math.min(8, Math.hypot(vx, vz));
    w.speed = lerp(w.speed, speed, Math.min(1, dt * 8));
    const yaw = facing ?? (speed > 0.15 ? yawOf(vx, vz) : w.yaw);
    w.yaw += wrapAngle(yaw - w.yaw) * Math.min(1, dt * (speed > 3 ? 12 : 5));
  }

  private put(mesh: THREE.InstancedMesh, i: number, parent: THREE.Matrix4, x: number, y: number, z: number, rx: number, ry = 0, rz = 0): void {
    this.q.setFromEuler(this.e.set(rx, ry, rz));
    mesh.setMatrixAt(i, this.m.compose(this.p.set(x, y, z), this.q, this.one).premultiply(parent));
  }

  private draw(w: Wolf, i: number): void {
    const { parts } = this;
    const h = w.hunt;
    const t = h ? this.last - h.at : -1;
    const sink = h ? smoothstep(hauled(t), FADE, HAUL) : 0;
    const biting = h !== null && t >= 0 && this.pack.findIndex((o) => o.hunt === h) === i;
    const move = clamp(w.speed / 2, 0, 1);
    const run = clamp((w.speed - 2.5) / 3, 0, 1);
    const y = this.ground(w.x, w.z) - (1 - smoothstep(w.up, 0, 1)) * 1.6 - sink * 1.7;
    const hop = Math.abs(Math.sin(w.phase)) * (0.03 * move + 0.12 * run);
    const tug = biting ? Math.sin(this.clock * 17) : 0;
    this.q.setFromEuler(this.e.set(Math.sin(w.phase * 2) * 0.08 * run + (biting ? 0.12 : 0), w.yaw + tug * 0.08, 0));
    this.mBody.compose(this.p.set(w.x, y + hop, w.z), this.q, this.scale);
    parts.body.setMatrixAt(i, this.mBody);
    parts.castBody.setMatrixAt(i, this.mBody);
    // A caccia tiene la testa bassa; di solito si guarda attorno.
    const low = h ? 0.24 : 0.08;
    const look = h ? tug * 0.35 : Math.sin(this.clock * 0.7 + i * 2.3) * 0.45 * (1 - move * 0.6);
    this.q.setFromEuler(this.e.set(biting ? 0.55 : 0.1 * run, look, tug * 0.18));
    this.mHead.compose(this.p.set(HEAD[0], HEAD[1] - low, HEAD[2] + 0.05), this.q, this.one).premultiply(this.mBody);
    parts.head.setMatrixAt(i, this.mHead);
    parts.castHead.setMatrixAt(i, this.mHead);
    this.put(parts.jaw, i, this.mHead, ...JAW, w.jaw * 0.6);
    this.put(parts.tail, i, this.mBody, ...TAIL, -0.75 + 0.6 * run, Math.sin(this.clock * 2.4 + i) * 0.2, 0);
    LEGS.forEach(([x, z], l) => {
      const sign = l === 0 || l === 3 ? 1 : -1;
      this.put(parts.leg, i * 4 + l, this.mBody, x, HIP_Y, z, Math.sin(w.phase) * sign * (0.5 * move + 0.35 * run));
    });
    this.q.setFromEuler(this.e.set(0, w.yaw, 0));
    const dim = Math.max(0.01, w.up * (1 - sink));
    parts.shadow.setMatrixAt(i, this.m.compose(this.p.set(w.x, this.ground(w.x, w.z) + 0.03, w.z), this.q, new THREE.Vector3(0.9 * dim, 1, 1.05 * dim)));
  }
}

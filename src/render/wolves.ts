import * as THREE from 'three';
import { HELD } from '../sim/carry';
import { clamp, lerp, wrapAngle, yawOf } from '../sim/math';
import type { World } from '../sim/world';
import { shadowGeometry } from './geometry';
import { hash01 } from './hash';
import { feltMat } from './sheepGeometry';
import type { SimView } from './sheepRenderer';
import { bentShadow } from './sunShadow';
import { hillHeight } from './terrain';
import { pace, poseGait, STANDING, type Stance } from './gaitPose';
import type { Rig } from './pelt';
import { WOLF, wolfGeometry, wolfRig } from './wolfGeometry';

/** Quanti lupi girano attorno al recinto. */
const PACK = 5;
/** Quanti accorrono da chi ha una pecora in braccio; gli altri restano al loro posto. */
const EAGER = 3;
/** Passo, trotto e galoppo (m/s). */
const WALK = 1.15;
const TROT = 2.7;
const GALLOP = 6.2;
/** Più vicino di così al recinto non vanno: di traverso la coda non deve entrarci (m). */
const NEAREST = 1.5;
/** Quanto si allontanano, tra gli alberi (m). */
const DEEPEST = 11;
/** Lungo il recinto il giro si fa a tratti corti, tenendosi a questa distanza, o agli angoli lo si taglierebbe (m). */
const LEG = 6;
/** Una pecora in braccio li attira se il recinto è vicino così (m). */
const TEMPTED = 9;
/** Con meno pecore vive di così non si tengono più dalla parte del gregge: direbbero dove sono gli agenti. */
const FLOCK = 10;
/** Trascinano la preda per tanto, a questa velocità, e da qui in poi sparisce nell'erba (m, m/s). */
const HAUL = 15;
const HAUL_SPEED = 3.6;
const FADE = 10;
/** Un attimo di strattoni prima di partire (s). */
const TUG = 0.45;
/** Poi restano un po' lì, con il muso nell'erba (s). */
const FEAST = 3.5;
/** Da qui in poi basta il modello semplice (m). */
const FAR = 17;
/** Tinta e taglia di ognuno: il capobranco è più grosso e scuro. */
const LOOKS: [tint: number, size: number][] = [[0xd2d0dc, 1.08], [0xffffff, 1], [0xffe9cf, 0.96], [0xf2f4ff, 1.02], [0xe6d3c2, 0.93]];

const { smoothstep } = THREE.MathUtils;

/** Che cosa fa quando arriva: guarda il gregge, annusa, si siede, o tira dritto. */
type Act = 'watch' | 'sniff' | 'sit' | 'pass';

interface Wolf {
  x: number;
  z: number;
  yaw: number;
  /** In avanti; all'indietro se negativa (m/s). */
  speed: number;
  spin: number;
  phase: number;
  /** 0 = nascosto nell'erba, 1 = in piedi. */
  up: number;
  stance: Stance;
  /** Dove sta andando: posto lungo il recinto e quanto fuori (m). */
  s: number;
  away: number;
  act: Act;
  trot: boolean;
  /** Arrivato: quanto resta ancora (s). Negativo: è in cammino. */
  rest: number;
  /** Da quanto è in cammino (s): se non arriva cambia idea. */
  going: number;
  hunt: Hunt | null;
}

/** Ciò che serve a disegnarne uno. */
interface Body {
  rig: Rig;
  mesh: THREE.SkinnedMesh;
  shadow: THREE.SkinnedMesh;
  patch: THREE.Mesh;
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
  /** Da che parte le trotta accanto il secondo lupo: 1 o -1. */
  side: number;
  /** Da quando la preda è sparita nell'erba (s di gioco). */
  fed?: number;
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
 * I lupi fuori dal recinto. Solo grafica: girano là attorno, accorrono dove qualcuno ha una pecora in braccio
 * (cosa che vedono tutti) e portano via chi atterra di là. La sorte della pecora la decide la simulazione.
 * Forma in `wolfGeometry.ts`, andatura in `gaitPose.ts`.
 */
export class Wolves {
  readonly group = new THREE.Group();
  /** Tronchi fuori dal recinto: ci girano attorno, e la preda si trascina dove non ce ne sono. */
  trees: readonly { x: number; z: number; r: number }[] = [];
  /** Grafica leggera: sempre il modello semplice. */
  light = false;
  private readonly pack: Wolf[] = [];
  private readonly bodies: Body[] = [];
  private hunts: Hunt[] = [];
  private readonly near = wolfGeometry();
  private readonly far = wolfGeometry(true);
  private readonly frustum = new THREE.Frustum();
  private readonly view = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 2.2);
  private clock = 0;
  /** Tempo di gioco dell'ultimo fotogramma. */
  private last = 0;
  /** Il posto del recinto più vicino al gregge (m). */
  private hub = 0;
  private dice = 0;

  constructor(private world: World) {
    const mat = feltMat({ emissive: 0x2a292c }, 0.9, 0.4, 0.25);
    const dark = new THREE.MeshBasicMaterial({ color: 0x2a3a10, vertexColors: true, transparent: true, opacity: 0.28, depthWrite: false });
    const round = shadowGeometry();
    for (let i = 0; i < PACK; i++) {
      const { rig, skeleton } = wolfRig();
      const own = mat.clone();
      // `clone` non porta con sé i pezzi aggiunti allo shader.
      own.onBeforeCompile = mat.onBeforeCompile;
      own.customProgramCacheKey = mat.customProgramCacheKey;
      own.color.set(LOOKS[i][0]);
      const mesh = new THREE.SkinnedMesh(this.near, own);
      mesh.bind(skeleton, new THREE.Matrix4());
      const shadow = bentShadow(this.far, skeleton);
      const patch = new THREE.Mesh(round, dark);
      patch.renderOrder = -1;
      // Le ossa si muovono nel mondo e la pelle le segue: il riquadro calcolato da Three.js non varrebbe. Ci pensa `draw`.
      mesh.frustumCulled = false;
      this.group.add(rig.root, mesh, shadow, patch);
      this.bodies.push({ rig, mesh, shadow, patch });
    }
    this.group.visible = false;
    this.reset(world);
  }

  reset(world: World): void {
    this.world = world;
    this.hunts = [];
    this.pack.length = 0;
    this.hub = 0;
    for (let i = 0; i < PACK; i++) {
      const s = this.beat(i);
      const away = 3 + this.roll() * 4;
      const w: Wolf = {
        ...this.spot(s, away), yaw: this.roll() * 6, speed: 0, spin: 0, phase: i * 0.37, up: 1, stance: { ...STANDING },
        s, away, act: 'watch', trot: false, rest: i % 2 ? this.roll() * 4 : -1, going: 0, hunt: null,
      };
      this.pack.push(w);
      if (w.rest < 0) this.choose(w, i);
    }
  }

  private roll(): number {
    return hash01(77, ++this.dice);
  }

  /** `id` è atterrata in (x,z): tra `bite` secondi i lupi la prendono. */
  hunt(id: number, x: number, z: number, time: number, bite: number): void {
    const { halfW, halfD } = this.world;
    const side = Math.abs(x) - halfW > Math.abs(z) - halfD;
    const straight = side ? yawOf(Math.sign(x), 0) : yawOf(0, Math.sign(z));
    // La strada più sgombra da alberi, a parità la più dritta.
    const clear = (yaw: number, px = x, pz = z): number => Math.min(2, ...this.trees.map((t) => {
      const [ox, oz] = [t.x - px, t.z - pz];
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
    const h: Hunt = { id, x, z, at: time + bite, dx: Math.sin(yaw), dz: Math.cos(yaw), side: 1 };
    this.hunts.push(h);
    // I due più vicini, ma mai uno già preso da un'altra preda.
    const free = this.pack.filter((w) => !w.hunt).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, 2);
    // Il secondo sta dalla parte più sgombra, e se si equivalgono da quella dov'è già.
    const flank = (k: number): number => clear(yaw, x + h.dz * k * 1.9, z - h.dx * k * 1.9) + (free[1] && ((free[1].x - x) * h.dz - (free[1].z - z) * h.dx) * k > 0 ? 0.6 : 0);
    h.side = flank(1) >= flank(-1) ? 1 : -1;
    free.forEach((w, i) => {
      w.hunt = h;
      // Troppo lontano, o oltre un angolo: sbuca dall'erba lì vicino, già in corsa.
      const near = Math.hypot(w.x - x, w.z - z) < 14 && (side ? Math.abs(w.x) > halfW && w.x * x > 0 : Math.abs(w.z) > halfD && w.z * z > 0);
      if (near) return;
      const aside = (i === 0 ? -3 : 4) * h.side;
      Object.assign(w, { x: x + h.dx * 8 + h.dz * aside, z: z + h.dz * 8 - h.dx * aside, up: 0, speed: GALLOP * 0.7 });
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

  /**
   * Il posto di ognuno lungo il recinto: tutt'attorno, ma più fitti dalla parte del gregge. Non un cerchio di sentinelle:
   * ognuno ha un tratto suo e dentro quello va dove gli pare.
   */
  private beat(i: number): number {
    const k = ((i + 0.5) / PACK) * 2 - 1;
    return this.hub + Math.sign(k) * Math.abs(k) ** 1.25 * (this.length / 2) + (this.roll() - 0.5) * (this.length / PACK) * 0.9;
  }

  /** Sceglie dove andare adesso e che cosa farci. */
  private choose(w: Wolf, i: number): void {
    const dice = this.roll();
    w.act = dice < 0.38 ? 'watch' : dice < 0.64 ? 'sniff' : dice < 0.78 ? 'sit' : 'pass';
    w.trot = this.roll() < 0.35;
    w.rest = -1;
    w.going = 0;
    for (let tries = 0; tries < 8; tries++) {
      w.s = this.beat(i);
      // A guardare vanno vicino alle assi; il resto lo fanno tra gli alberi.
      w.away = w.act === 'watch' ? 2 + this.roll() * 1.8 : 2.6 + this.roll() ** 1.3 * (DEEPEST - 2.6);
      const p = this.spot(w.s, w.away);
      if (this.trees.every((t) => Math.hypot(t.x - p.x, t.z - p.z) > t.r + 1.7)) return;
    }
  }

  update(sim: SimView, dt: number, where: (id: number) => { x: number; z: number }, camera?: THREE.Camera, still = false): void {
    this.group.visible = true;
    this.clock += dt;
    // Tornando indietro in un film le cacce di prima non valgono più.
    if (sim.time < this.last - 1) for (const w of this.pack) w.hunt = null;
    this.last = sim.time;
    if (camera) this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!still && dt > 0) {
      this.follow(sim, dt);
      const held = sim.sheep.find((s) => s.alive && s.toss > 0 && s.toss <= HELD && Math.min(this.world.halfW - Math.abs(s.x), this.world.halfD - Math.abs(s.z)) < TEMPTED);
      const bait = held ? where(held.id) : null;
      const close = bait ? this.pack.filter((w) => !w.hunt).sort((a, b) => this.lap(a, bait) - this.lap(b, bait)).slice(0, EAGER) : [];
      this.pack.forEach((w, i) => {
        if (w.hunt) this.chase(w, w.hunt, this.pack.findIndex((o) => o.hunt === w.hunt) === i, sim.time, dt, where);
        else if (bait && close.includes(w)) this.lurk(w, bait, close, dt);
        else this.prowl(w, i, sim, dt);
        w.up = Math.min(1, w.up + dt * 2.5);
        w.phase += pace(w.speed, w.spin, WOLF.size) * dt;
      });
    }
    this.pack.forEach((w, i) => this.draw(w, i, camera, still));
  }

  /** Il gregge si sposta e i lupi con lui, con calma. */
  private follow(sim: SimView, dt: number): void {
    const alive = sim.sheep.filter((s) => s.alive);
    if (alive.length < FLOCK) return;
    const goal = this.along(alive.reduce((n, s) => n + s.x, 0) / alive.length, alive.reduce((n, s) => n + s.z, 0) / alive.length);
    this.hub += clamp(this.gap(this.hub, goal), -1.5, 1.5) * Math.min(1, dt);
  }

  /** Strada da `a` a `b` lungo il recinto, dalla parte più corta: negativa all'indietro (m). */
  private gap(a: number, b: number): number {
    const l = this.length;
    return ((((b - a) % l) + l * 1.5) % l) - l / 2;
  }

  private lap(w: Wolf, p: { x: number; z: number }): number {
    return Math.abs(this.gap(this.along(w.x, w.z), this.along(p.x, p.z)));
  }

  /** Quanto è fuori dal recinto (m). */
  private out(w: { x: number; z: number }): number {
    return Math.max(Math.abs(w.x) - this.world.halfW, Math.abs(w.z) - this.world.halfD);
  }

  /** Un tratto al passo o al trotto, una sosta, e via: ognuno con i suoi tempi. */
  private prowl(w: Wolf, i: number, sim: SimView, dt: number): void {
    const s = { ...STANDING, jaw: 0.1 };
    if (w.rest >= 0) {
      w.rest -= dt;
      if (w.rest < 0) this.choose(w, i);
      let face: number | null = null;
      if (w.act === 'watch' || w.act === 'sit') {
        // Guarda la pecora più vicina: agente o no, per un lupo sono tutte uguali.
        const prey = this.closest(w, sim);
        if (prey) {
          const to = yawOf(prey.x - w.x, prey.z - w.z);
          const off = wrapAngle(to - w.yaw);
          // Finché basta la testa il corpo sta fermo.
          if (Math.abs(off) > (w.act === 'sit' ? 1.3 : 0.7)) face = to;
          s.look = clamp(off, -0.95, 0.95);
        }
        s.stalk = w.act === 'watch' ? 0.3 : 0;
        if (w.act === 'sit') Object.assign(s, { sit: face === null ? 1 : 0, jaw: 0.3 + Math.sin(this.clock * 8 + i) * 0.06 });
      } else {
        s.sniff = smoothstep(Math.sin(this.clock * 0.55 + i * 2), -0.75, -0.35);
        s.look = Math.sin(this.clock * 1.4 + i) * (0.3 + 0.4 * (1 - s.sniff));
      }
      this.drive(w, null, 0, face, dt);
    } else {
      w.going += dt;
      const speed = w.trot ? TROT : WALK;
      const left = this.travel(w, w.s, w.away, speed, dt);
      // Camminando ogni tanto segue una traccia con il naso.
      s.sniff = w.trot ? 0 : 0.55 * smoothstep(Math.sin(this.clock * 0.4 + i * 2.7), 0.55, 0.85);
      s.look = Math.sin(this.clock * 0.6 + i * 2.3) * 0.35 * (1 - s.sniff);
      s.jaw = w.trot ? 0.35 : 0.1;
      if (left < 0.7 || w.going > 40) {
        if (w.act === 'pass') this.choose(w, i);
        else w.rest = 4 + this.roll() * 6;
      }
    }
    this.ease(w, s, dt);
  }

  private closest(w: Wolf, sim: SimView): { x: number; z: number } | null {
    let best: { x: number; z: number } | null = null;
    let least = Infinity;
    for (const p of sim.sheep) {
      const d = p.alive ? Math.hypot(p.x - w.x, p.z - w.z) : Infinity;
      if (d < least) [best, least] = [p, d];
    }
    return best;
  }

  /** Qualcuno ha una pecora in braccio vicino al recinto: accorrono e aspettano acquattati, uno accanto all'altro. */
  private lurk(w: Wolf, bait: { x: number; z: number }, close: Wolf[], dt: number): void {
    const centre = this.along(bait.x, bait.z);
    // I posti in fila li prendono nell'ordine in cui arrivano lungo il recinto, così non si incrociano.
    const row = close.map((o) => ({ o, d: this.gap(centre, this.along(o.x, o.z)) })).sort((a, b) => a.d - b.d).findIndex((r) => r.o === w);
    const place = centre + (row - (close.length - 1) / 2) * 2.9;
    const away = row === 1 ? 2.2 : 2.7;
    const p = this.spot(place, away);
    const left = Math.hypot(p.x - w.x, p.z - w.z);
    const s: Stance = { ...STANDING, stalk: smoothstep(6 - left, 0, 4), jaw: 0.45 };
    if (left > 0.9) this.travel(w, place, away, left > 7 ? GALLOP : left > 2.5 ? TROT : WALK, dt);
    else {
      const to = yawOf(bait.x - w.x, bait.z - w.z);
      s.look = clamp(wrapAngle(to - w.yaw), -0.6, 0.6);
      this.drive(w, null, 0, to, dt);
    }
    w.rest = 1 + this.roll() * 2;
    w.act = 'watch';
    this.ease(w, s, dt);
  }

  /** Va verso un posto lungo il recinto, girandogli attorno. Restituisce quanto manca (m). */
  private travel(w: Wolf, s: number, away: number, speed: number, dt: number): number {
    const here = this.along(w.x, w.z);
    const gap = this.gap(here, s);
    const long = Math.abs(gap) > LEG;
    const now = this.out(w);
    const p = long ? this.spot(here + Math.sign(gap) * LEG, lerp(now, away, Math.min(1, LEG / Math.abs(gap)))) : this.spot(s, away);
    const left = long ? Math.abs(gap) : Math.hypot(p.x - w.x, p.z - w.z);
    this.drive(w, p, Math.min(speed, 0.55 + left * 0.9), null, dt);
    return left;
  }

  /**
   * Un lupo va dove guarda: per cambiare strada curva, e per curvare stretto rallenta. `to` null: resta fermo, e si gira
   * verso `face`.
   */
  private drive(w: Wolf, to: { x: number; z: number } | null, speed: number, face: number | null, dt: number): void {
    let want = face ?? w.yaw;
    if (to) {
      let [dx, dz] = [to.x - w.x, to.z - w.z];
      const d = Math.hypot(dx, dz) || 1;
      [dx, dz] = [dx / d, dz / d];
      // Passa accanto a tronchi e compagni, dalla parte più comoda.
      const around = (x: number, z: number, r: number): void => {
        const [ox, oz] = [x - w.x, z - w.z];
        const ahead = ox * dx + oz * dz;
        if (ahead < -0.3 || ahead > Math.min(d, 2 + speed)) return;
        const side = ox * dz - oz * dx;
        const miss = r - Math.abs(side);
        if (miss <= 0) return;
        const push = (miss / r) * 1.5 * (side > 0 ? -1 : 1);
        [dx, dz] = [dx + dz * push, dz - dx * push];
      };
      for (const t of this.trees) around(t.x, t.z, t.r + 1);
      for (const o of this.pack) if (o !== w) around(o.x, o.z, 1.3);
      want = yawOf(dx, dz);
    }
    const off = wrapAngle(want - w.yaw);
    const limit = to ? 1.5 + Math.abs(w.speed) * 0.4 : 1.5;
    const spin = Math.abs(off) < 0.02 ? 0 : clamp(off * 3, -limit, limit);
    w.spin = lerp(w.spin, spin, Math.min(1, dt * 7));
    w.yaw += w.spin * dt;
    const goal = to ? speed * clamp(1.15 - Math.abs(off) * 0.75, 0.22, 1) : 0;
    w.speed += clamp(goal - w.speed, -5 * dt, 3.2 * dt);
    w.x += Math.sin(w.yaw) * w.speed * dt;
    w.z += Math.cos(w.yaw) * w.speed * dt;
    this.keepOut(w);
  }

  /** Mai dentro un tronco né a cavallo del recinto. */
  private keepOut(w: Wolf): void {
    // Muso, pancia e coda.
    for (const k of [1.15, 0, -0.95]) {
      const [x, z] = [Math.sin(w.yaw) * k, Math.cos(w.yaw) * k];
      for (const t of this.trees) {
        const [dx, dz] = [w.x + x - t.x, w.z + z - t.z];
        const d = Math.hypot(dx, dz) || 0.01;
        const gap = t.r + (k ? 0.3 : 0.5) - d;
        if (gap <= 0) continue;
        w.x += (dx / d) * gap;
        w.z += (dz / d) * gap;
      }
    }
    const short = NEAREST - this.out(w);
    if (short <= 0) return;
    if (Math.abs(w.x) - this.world.halfW > Math.abs(w.z) - this.world.halfD) w.x += Math.sign(w.x) * short;
    else w.z += Math.sign(w.z) * short;
  }

  private ease(w: Wolf, to: Stance, dt: number, fast = 1): void {
    const s = w.stance;
    for (const k of Object.keys(s) as (keyof Stance)[]) s[k] = lerp(s[k], to[k], Math.min(1, dt * fast * (k === 'sit' ? 2.6 : k === 'jaw' ? 9 : 3.5)));
  }

  /** Corre dalla preda, la morde e la trascina via camminando all'indietro; l'altro le trotta accanto. */
  private chase(w: Wolf, h: Hunt, first: boolean, time: number, dt: number, where: (id: number) => { x: number; z: number }): void {
    const t = time - h.at;
    const d = hauled(t);
    const from = { x: w.x, z: w.z };
    if (d >= HAUL) {
      // La preda è sparita nell'erba: un boccone, poi si torna a girare.
      h.fed ??= time;
      this.drive(w, null, 0, null, dt);
      this.ease(w, { ...STANDING, sniff: 1, jaw: 0.35 + 0.3 * Math.sin(this.clock * 9 + (first ? 0 : 2)) }, dt);
      if (time - h.fed < FEAST) return;
      w.hunt = null;
      w.rest = -1;
      this.choose(w, this.pack.indexOf(w));
      return;
    }
    const prey = where(h.id);
    const [ahead, aside] = first ? [1.75, 0] : [0.5, 1.9 * h.side];
    const [gx, gz] = [prey.x + h.dx * ahead + h.dz * aside, prey.z + h.dz * ahead - h.dx * aside];
    const gap = Math.hypot(gx - w.x, gz - w.z);
    // Arriva di sicuro in tempo per il morso; dopo resta attaccato.
    const speed = t < 0 ? Math.max(3, gap / Math.max(0.1, -t - 0.15)) : 14;
    const k = gap > 0 ? Math.min(1, (speed * dt) / gap) : 0;
    w.x += (gx - w.x) * k;
    w.z += (gz - w.z) * k;
    // Prima del morso le girano attorno, senza passarle attraverso.
    const [ox, oz] = [w.x - prey.x, w.z - prey.z];
    const close = 1.65 - Math.hypot(ox, oz);
    if (t < 0 && close > 0) {
      const d2 = Math.hypot(ox, oz) || 1;
      w.x += (ox / d2) * close;
      w.z += (oz / d2) * close;
    }
    const [vx, vz] = [(w.x - from.x) / dt, (w.z - from.z) / dt];
    const moving = Math.hypot(vx, vz);
    const at = yawOf(prey.x - w.x, prey.z - w.z);
    const yaw = t < 0 && gap > 1.2 ? yawOf(vx, vz) : first || t < TUG ? at : yawOf(h.dx, h.dz);
    const turned = wrapAngle(yaw - w.yaw) * Math.min(1, dt * 9);
    w.yaw += turned;
    w.spin = lerp(w.spin, clamp(turned / dt, -4, 4), Math.min(1, dt * 8));
    w.speed = lerp(w.speed, moving < 0.05 ? 0 : Math.min(8, moving) * (vx * Math.sin(w.yaw) + vz * Math.cos(w.yaw) < 0 ? -1 : 1), Math.min(1, dt * 12));
    const tug = first && t >= 0 ? Math.sin(this.clock * 17) : 0;
    this.ease(w, {
      ...STANDING, jaw: t < -0.25 ? 0.5 : t < 0 ? 1 : first ? 0.3 : 0.5, bite: t < -0.3 ? 0 : first ? 1 : t < TUG ? 0.7 : 0, stalk: t < -0.3 ? 0.35 : 0,
      look: tug * 0.4, tilt: tug * 0.25,
    }, dt, 3);
  }

  private draw(w: Wolf, i: number, camera: THREE.Camera | undefined, still: boolean): void {
    const { rig, mesh, shadow, patch } = this.bodies[i];
    const size = WOLF.size * LOOKS[i][1];
    const y = this.ground(w.x, w.z);
    this.sphere.center.set(w.x, y + 0.8, w.z);
    mesh.visible = patch.visible = !camera || this.frustum.intersectsSphere(this.sphere);
    // L'ombra è lunga: si vede anche quando chi la getta è appena fuori dall'inquadratura.
    this.sphere.radius = 5;
    shadow.visible = !camera || this.frustum.intersectsSphere(this.sphere);
    this.sphere.radius = 2.2;
    if (!shadow.visible) return;
    mesh.geometry = this.light || (camera && camera.position.distanceTo(this.sphere.center) > FAR) ? this.far : this.near;
    const [fx, fz] = [Math.sin(w.yaw) * 0.5, Math.cos(w.yaw) * 0.5];
    rig.root.position.set(w.x, y - (1 - smoothstep(w.up, 0, 1)) * 1.7, w.z);
    rig.root.rotation.set(0, w.yaw, 0);
    rig.root.scale.setScalar(size);
    poseGait(rig, WOLF, {
      // A partita ferma le zampe stanno giù: resta solo il respiro.
      speed: still ? 0 : w.speed, spin: still ? 0 : w.spin, phase: w.phase, clock: this.clock + i * 7.3,
      slope: this.ground(w.x + fx, w.z + fz) - this.ground(w.x - fx, w.z - fz),
    }, w.stance);
    patch.position.set(w.x, y + 0.03, w.z);
    patch.rotation.y = w.yaw;
    patch.scale.set(0.85 * Math.max(0.01, w.up), 1, 1.2 * Math.max(0.01, w.up));
  }
}

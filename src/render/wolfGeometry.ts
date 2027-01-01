import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ball, loft } from './geometry';
import { blotch } from './soft';

/**
 * Il lupo: una pelle sola tesa sopra ossa e muscoli, zampe comprese, che si piega con lo scheletro. Niente pezzi
 * appoggiati l'uno sull'altro: con quelli la criniera sembrava uno zaino. Guarda verso +Z, a terra è y = 0.
 */

/** Ossa: il padre e il perno, nella posa di riposo. Nessuna è ruotata, quindi un angolo vale per tutto il mondo. */
const SKELETON = {
  root: [null, 0, 0, 0],
  pelvis: ['root', 0, 0.78, -0.36],
  spine: ['pelvis', 0, 0.79, -0.12],
  chest: ['spine', 0, 0.79, 0.12],
  neck: ['chest', 0, 0.82, 0.34],
  head: ['neck', 0, 1.06, 0.58],
  jaw: ['head', 0, 1.0, 0.72],
  earL: ['head', 0.1, 1.21, 0.6],
  earR: ['head', -0.1, 1.21, 0.6],
  tail1: ['pelvis', 0, 0.83, -0.53],
  tail2: ['tail1', 0, 0.69, -0.69],
  tail3: ['tail2', 0, 0.5, -0.79],
  armL: ['chest', 0.11, 0.7, 0.32], foreL: ['armL', 0.12, 0.5, 0.16], pawL: ['foreL', 0.115, 0.17, 0.24],
  armR: ['chest', -0.11, 0.7, 0.32], foreR: ['armR', -0.12, 0.5, 0.16], pawR: ['foreR', -0.115, 0.17, 0.24],
  thighL: ['pelvis', 0.1, 0.73, -0.4], shankL: ['thighL', 0.125, 0.48, -0.27], hockL: ['shankL', 0.115, 0.27, -0.52], toesL: ['hockL', 0.115, 0.07, -0.47],
  thighR: ['pelvis', -0.1, 0.73, -0.4], shankR: ['thighR', -0.125, 0.48, -0.27], hockR: ['shankR', -0.115, 0.27, -0.52], toesR: ['hockR', -0.115, 0.07, -0.47],
} as const;

export type BoneName = keyof typeof SKELETON;
export const BONES = Object.keys(SKELETON) as BoneName[];
export const pivot = (b: BoneName): THREE.Vector3 => new THREE.Vector3(SKELETON[b][1], SKELETON[b][2], SKELETON[b][3]);

export type Rig = Record<BoneName, THREE.Bone>;

export function wolfRig(): { rig: Rig; skeleton: THREE.Skeleton } {
  const rig = {} as Rig;
  for (const name of BONES) {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.rotation.order = 'YXZ';
    const parent = SKELETON[name][0];
    bone.position.copy(pivot(name));
    if (parent) {
      bone.position.sub(pivot(parent));
      rig[parent].add(bone);
    }
    rig[name] = bone;
  }
  const inverses = BONES.map((name) => new THREE.Matrix4().makeTranslation(pivot(name).negate()));
  return { rig, skeleton: new THREE.Skeleton(BONES.map((n) => rig[n]), inverses) };
}

// ------------------------------------------------------------ forme

/** Un pezzo del corpo: quanto dista un punto dalla sua superficie (m), e quali ossa segue. */
interface Flesh {
  bone: BoneName;
  far(x: number, y: number, z: number): number;
}
type V3 = readonly [number, number, number];

const blob = (bone: BoneName, [cx, cy, cz]: V3, [rx, ry, rz]: V3): Flesh => ({
  bone,
  far(x, y, z) {
    const [dx, dy, dz] = [(x - cx) / rx, (y - cy) / ry, (z - cz) / rz];
    const k = Math.hypot(dx, dy, dz);
    return k < 1e-4 ? -Math.min(rx, ry, rz) : (k * (k - 1)) / Math.hypot(dx / rx, dy / ry, dz / rz);
  },
});

/** Da `a` a `b`, con i due raggi. */
const limb = (bone: BoneName, a: V3, b: V3, ra: number, rb: number): Flesh => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  return {
    bone,
    far(x, y, z) {
      const t = Math.min(1, Math.max(0, ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / l2));
      return Math.hypot(x - a[0] - d[0] * t, y - a[1] - d[1] * t, z - a[2] - d[2] * t) - ra - (rb - ra) * t;
    },
  };
};

const two = (make: (s: 1 | -1, side: 'L' | 'R') => Flesh[]): Flesh[] => [...make(1, 'L'), ...make(-1, 'R')];

const BODY: Flesh[] = [
  blob('chest', [0, 0.74, 0.2], [0.17, 0.225, 0.23]),
  blob('chest', [0, 0.84, 0.16], [0.13, 0.13, 0.24]),
  blob('spine', [0, 0.765, -0.03], [0.16, 0.17, 0.24]),
  blob('spine', [0, 0.79, -0.22], [0.125, 0.125, 0.2]),
  blob('pelvis', [0, 0.79, -0.4], [0.14, 0.14, 0.17]),
  limb('neck', [0, 0.81, 0.28], [0, 1.03, 0.55], 0.175, 0.135),
  limb('tail1', [0, 0.83, -0.52], [0, 0.69, -0.69], 0.045, 0.075),
  limb('tail2', [0, 0.69, -0.69], [0, 0.5, -0.79], 0.08, 0.09),
  limb('tail3', [0, 0.5, -0.79], [0, 0.34, -0.82], 0.085, 0.03),
  ...two((s, side) => [
    limb(`arm${side}`, [s * 0.1, 0.74, 0.3], [s * 0.12, 0.5, 0.17], 0.1, 0.058),
    limb(`fore${side}`, [s * 0.12, 0.5, 0.165], [s * 0.115, 0.17, 0.24], 0.056, 0.04),
    limb(`paw${side}`, [s * 0.115, 0.17, 0.24], [s * 0.115, 0.065, 0.265], 0.041, 0.044),
    blob(`paw${side}`, [s * 0.115, 0.045, 0.3], [0.062, 0.047, 0.088]),
    limb(`thigh${side}`, [s * 0.085, 0.73, -0.41], [s * 0.12, 0.5, -0.29], 0.125, 0.07),
    limb(`shank${side}`, [s * 0.125, 0.48, -0.28], [s * 0.115, 0.27, -0.51], 0.064, 0.038),
    limb(`hock${side}`, [s * 0.115, 0.28, -0.52], [s * 0.115, 0.08, -0.47], 0.037, 0.037),
    blob(`toes${side}`, [s * 0.115, 0.043, -0.42], [0.058, 0.045, 0.085]),
  ]),
];

const HEAD: Flesh[] = [
  blob('head', [0, 1.12, 0.64], [0.155, 0.135, 0.16]),
  blob('head', [0, 1.16, 0.73], [0.1, 0.07, 0.1]),
  limb('head', [0, 1.075, 0.76], [0, 1.05, 1.0], 0.082, 0.046),
  ...[1, -1].flatMap((s) => [
    blob('head', [s * 0.095, 1.07, 0.67], [0.085, 0.09, 0.11]),
    blob('head', [s * 0.068, 1.18, 0.755], [0.062, 0.032, 0.055]),
    blob('head', [s * 0.03, 1.03, 0.95], [0.036, 0.034, 0.075]),
    // Guance folte, a punte.
    limb('head', [s * 0.12, 1.1, 0.66], [s * 0.25, 1.11, 0.5], 0.062, 0.006),
    limb('head', [s * 0.115, 1.05, 0.68], [s * 0.25, 0.98, 0.51], 0.066, 0.006),
    limb('head', [s * 0.09, 1.0, 0.69], [s * 0.185, 0.87, 0.56], 0.055, 0.006),
  ]),
];

const JAW: Flesh[] = [limb('jaw', [0, 0.998, 0.72], [0, 0.99, 0.95], 0.056, 0.03)];

/** Quanto si fondono l'uno nell'altro i pezzi (m). */
function field(flesh: Flesh[], soft: number): (x: number, y: number, z: number) => number {
  return (x, y, z) => {
    let sum = 0;
    for (const f of flesh) sum += Math.exp(-f.far(x, y, z) / soft);
    return -soft * Math.log(sum + 1e-30);
  };
}

type Paint = (p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) => void;

const index4 = new THREE.Vector4();
const weight4 = new THREE.Vector4();
/** Le quattro ossa che tirano di più la pelle in un punto. */
function bind(flesh: Flesh[], x: number, y: number, z: number): void {
  const pull = new Map<BoneName, number>();
  for (const f of flesh) pull.set(f.bone, (pull.get(f.bone) ?? 0) + Math.exp(-Math.max(-0.05, f.far(x, y, z)) / 0.022));
  const top = [...pull].filter((t) => t[1] > 1e-9).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (!top.length) top.push([flesh.reduce((a, b) => (b.far(x, y, z) < a.far(x, y, z) ? b : a)).bone, 1]);
  const sum = top.reduce((n, t) => n + t[1], 0);
  for (let i = 0; i < 4; i++) {
    index4.setComponent(i, top[i] ? BONES.indexOf(top[i][0]) : 0);
    weight4.setComponent(i, top[i] ? (sum > 0 ? top[i][1] / sum : i ? 0 : 1) : 0);
  }
}

function pack(pos: number[], normal: number[], color: number[], skin: number[], weight: number[], index: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  g.setIndex(index);
  return g;
}

/** La pelle sopra i pezzi, a maglie larghe `cell` metri: un vertice per ogni cubetto attraversato dalla superficie. */
function hide(flesh: Flesh[], soft: number, cell: number, lo: V3, hi: V3, paint: Paint): THREE.BufferGeometry {
  const f = field(flesh, soft);
  const n = lo.map((l, a) => Math.ceil((hi[a] - l) / cell) + 1);
  const at = (i: number, j: number, k: number): number => i + n[0] * (j + n[1] * k);
  const v = new Float32Array(n[0] * n[1] * n[2]);
  // Prima a blocchi: dove la superficie è lontana basta sapere se si è dentro o fuori, e il gioco parte prima.
  const B = 4;
  for (let k = 0; k < n[2]; k += B) for (let j = 0; j < n[1]; j += B) for (let i = 0; i < n[0]; i += B) {
    const mid = f(lo[0] + (i + 1.5) * cell, lo[1] + (j + 1.5) * cell, lo[2] + (k + 1.5) * cell);
    const clear = Math.abs(mid) > cell * 4.5;
    for (let c = k; c < Math.min(n[2], k + B); c++) for (let b = j; b < Math.min(n[1], j + B); b++) for (let a = i; a < Math.min(n[0], i + B); a++) {
      v[at(a, b, c)] = clear ? mid : f(lo[0] + a * cell, lo[1] + b * cell, lo[2] + c * cell);
    }
  }
  const made = new Int32Array(v.length).fill(-1);
  const [pos, normal, color, skin, weight, index]: number[][] = [[], [], [], [], [], []];
  const [p, g, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
  const slope = (): void => {
    const e = 0.004;
    g.set(f(p.x + e, p.y, p.z) - f(p.x - e, p.y, p.z), f(p.x, p.y + e, p.z) - f(p.x, p.y - e, p.z), f(p.x, p.y, p.z + e) - f(p.x, p.y, p.z - e)).divideScalar(2 * e);
  };
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    let [inside, sum] = [0, 0];
    p.set(0, 0, 0);
    for (let q = 0; q < 8; q++) {
      const [a, b, d] = [q & 1, (q >> 1) & 1, q >> 2];
      const val = v[at(i + a, j + b, k + d)];
      if (val < 0) inside++;
      for (const [bit, da, db, dd] of [[a, 1, 0, 0], [b, 0, 1, 0], [d, 0, 0, 1]]) {
        if (bit) continue;
        const next = v[at(i + a + da, j + b + db, k + d + dd)];
        if (val < 0 === next < 0) continue;
        const t = val / (val - next);
        p.x += i + a + da * t;
        p.y += j + b + db * t;
        p.z += k + d + dd * t;
        sum++;
      }
    }
    if (inside === 0 || inside === 8) continue;
    p.multiplyScalar(cell / sum).add(new THREE.Vector3(...lo));
    for (let s = 0; s < 2; s++) {
      slope();
      p.addScaledVector(g, -f(p.x, p.y, p.z) / Math.max(0.2, g.lengthSq()));
    }
    slope();
    g.normalize();
    made[at(i, j, k)] = pos.length / 3;
    pos.push(p.x, p.y, p.z);
    normal.push(g.x, g.y, g.z);
    paint(p, g, c);
    color.push(c.r, c.g, c.b);
    bind(flesh, p.x, p.y, p.z);
    skin.push(...index4.toArray());
    weight.push(...weight4.toArray());
  }
  // Una faccia per ogni lato della griglia che entra o esce dal corpo.
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const here = v[at(i, j, k)] < 0;
    for (const [da, db, dd, u, w] of [[1, 0, 0, [0, 1, 0], [0, 0, 1]], [0, 1, 0, [0, 0, 1], [1, 0, 0]], [0, 0, 1, [1, 0, 0], [0, 1, 0]]] as const) {
      if (here === v[at(i + da, j + db, k + dd)] < 0) continue;
      const corner = (s: number, t: number): number => made[at(i - u[0] * s - w[0] * t, j - u[1] * s - w[1] * t, k - u[2] * s - w[2] * t)];
      const [a, b, c2, d] = [corner(1, 1), corner(0, 1), corner(0, 0), corner(1, 0)];
      if (here) index.push(a, b, c2, a, c2, d);
      else index.push(a, c2, b, a, d, c2);
    }
  }
  return pack(pos, normal, color, skin, weight, index);
}

/** Lega una forma già colorata a un osso solo. */
function rigid(g: THREE.BufferGeometry, bone: BoneName): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  const b = BONES.indexOf(bone);
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : b)), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
  if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

// ------------------------------------------------------------ pelo

const tone = (hex: number): THREE.Color => new THREE.Color(hex);
const COAT = tone(0x8b8a96);
const DARK = tone(0x4a4856);
const PALE = tone(0xf1e8da);
const TAN = tone(0xb89a7c);
const BLACK = tone(0x1b181d);
const MOUTH = tone(0x5a2328);
const { smoothstep } = THREE.MathUtils;

/** Mantello: sella scura, fianchi grigi che scaldano verso il basso, pancia e zampe chiare, punta della coda nera. */
const coat: Paint = (p, n, c) => {
  const wild = blotch(p.x * 9, p.y * 9, p.z * 9) * 0.035;
  const y = p.y + wild;
  c.copy(COAT);
  if (p.z < -0.56 && p.y < 0.83 && p.y > 0.3 && Math.abs(p.x) < 0.1 + (p.y > 0.36 ? 0.2 : 0)) {
    c.lerp(DARK, smoothstep(n.y * 0.5 - n.z * 0.6, 0.1, 0.6) * 0.5).lerp(PALE, smoothstep(n.z, 0.3, 0.9) * 0.25);
    c.lerp(DARK, smoothstep(0.5 - y, 0, 0.07));
    return;
  }
  // Zampe.
  const leg = 1 - smoothstep(y, 0.42, 0.62);
  c.lerp(TAN, (1 - smoothstep(y, 0.5, 0.72)) * 0.5);
  c.lerp(PALE, leg * (0.25 + 0.6 * smoothstep(0.3 - y, 0, 0.2)));
  // Pancia e petto.
  const torso = 1 - leg;
  c.lerp(PALE, torso * smoothstep(-n.y, 0.25, 0.8) * 0.9);
  c.lerp(PALE, smoothstep(p.z, 0.3, 0.45) * smoothstep(n.z * 0.8 - n.y * 0.6, 0.35, 0.8) * 0.9);
  // Sella.
  c.lerp(DARK, torso * smoothstep(y - 0.02 * Math.cos(p.z * 9), 0.83, 0.92) * smoothstep(n.y, 0.1, 0.7) * 0.9);
};

/** Muso: maschera chiara su guance e labbra, riga scura dalla fronte al naso. */
const mask: Paint = (p, n, c) => {
  const x = Math.abs(p.x);
  const up = smoothstep(n.y, 0.2, 0.75);
  c.copy(COAT);
  c.lerp(PALE, smoothstep(p.z, 0.6, 0.72) * (1 - smoothstep(p.y, 1.085, 1.125)) * 0.95);
  c.lerp(PALE, smoothstep(x, 0.035, 0.06) * (1 - smoothstep(x, 0.1, 0.12)) * smoothstep(p.y, 1.16, 1.19) * smoothstep(p.z, 0.72, 0.78) * 0.9);
  c.lerp(DARK, up * (1 - smoothstep(x, 0.02, 0.065)) * smoothstep(p.y, 1.06, 1.1) * 0.75);
  c.lerp(DARK, smoothstep(p.y, 1.2, 1.25) * 0.5);
  // Labbra e palato: si vedono a bocca aperta.
  c.lerp(MOUTH, smoothstep(-n.y, 0.75, 0.95) * smoothstep(p.z, 0.78, 0.82));
  c.lerp(BLACK, smoothstep(-n.y, 0.35, 0.6) * (1 - smoothstep(-n.y, 0.75, 0.95)) * smoothstep(p.z, 0.76, 0.82) * 0.75);
};

const chin: Paint = (p, n, c) => c.copy(PALE).lerp(BLACK, smoothstep(n.y, 0.1, 0.45) * (p.z > 0.74 ? 0.8 : 0)).lerp(MOUTH, smoothstep(n.y, 0.6, 0.9) * (p.z > 0.74 ? 1 : 0));

/** Un ciuffo di pelo: nasce in `at` e punta verso `to`, lungo `len` e largo `wide`; `flat` è il verso in cui è sottile. */
function tuft(flesh: Flesh[], paint: Paint, at: V3, to: V3, flat: V3, len: number, wide: number, tip: THREE.Color | null, rings: number): THREE.BufferGeometry {
  const dir = new THREE.Vector3(...to).normalize();
  const thin = new THREE.Vector3(...flat);
  thin.addScaledVector(dir, -thin.dot(dir)).normalize();
  const side = new THREE.Vector3().crossVectors(dir, thin);
  const [pos, normal, color, skin, weight, index]: number[][] = [[], [], [], [], [], []];
  const [p, n, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
  const base = new THREE.Color();
  paint(new THREE.Vector3(...at), thin, base);
  const SEG = 5;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    // Panciuto vicino alla base, a punta in fondo, e si piega verso il corpo.
    const w = wide * (r === rings ? 0.02 : (1 - t ** 1.7) ** 0.9);
    // La punta segue la pelle su cui posa, non quella da cui nasce: abbassando la testa il pelo resta disteso.
    p.set(...at).addScaledVector(dir, len * t * 0.9).addScaledVector(thin, -wide * 0.3);
    bind(flesh, p.x, p.y, p.z);
    const [si, sw] = [index4.toArray(), weight4.toArray()];
    for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2;
      // Alla radice ha la stessa luce della pelle sotto, così nasce dal mantello invece di sembrare una squama.
      const own = smoothstep(t, 0.15, 0.95) * 0.6;
      n.copy(side).multiplyScalar(Math.cos(a) * 0.5).addScaledVector(thin, Math.sin(a)).normalize();
      p.set(...at).addScaledVector(dir, len * (t - 0.2)).addScaledVector(side, Math.cos(a) * w).addScaledVector(thin, Math.sin(a) * w * 0.42 + wide * (0.55 * Math.sin(t * 2.9) - 0.42));
      pos.push(p.x, p.y, p.z);
      n.addScaledVector(dir, 0.25).multiplyScalar(own).addScaledVector(thin, 1 - own).normalize();
      normal.push(n.x, n.y, n.z);
      c.copy(base).multiplyScalar(0.97 + 0.07 * t);
      if (tip) c.lerp(tip, smoothstep(t, 0.35, 1) * 0.7);
      color.push(c.r, c.g, c.b);
      skin.push(...si);
      weight.push(...sw);
      if (r === rings) continue;
      const [i, j] = [r * SEG + s, r * SEG + ((s + 1) % SEG)];
      index.push(i, i + SEG, j, j, i + SEG, j + SEG);
    }
  }
  return pack(pos, normal, color, skin, weight, index);
}

/** Dove la pelle esce dal corpo partendo da `from` in direzione `d`. */
function surface(f: (x: number, y: number, z: number) => number, from: V3, d: V3): V3 {
  let t = 0;
  for (let i = 0; i < 40; i++) {
    const far = f(from[0] + d[0] * t, from[1] + d[1] * t, from[2] + d[2] * t);
    if (far > -0.002) break;
    t += Math.max(0.003, -far * 0.8);
  }
  return [from[0] + d[0] * t, from[1] + d[1] * t, from[2] + d[2] * t];
}

function fur(rings: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const body = field(BODY, 0.03);
  let k = 0;
  const jig = (): number => Math.sin(++k * 12.9898) * 0.5;
  // Criniera: giri sfalsati attorno al collo, dal petto alla nuca, con le punte all'indietro.
  const A = new THREE.Vector3(0, 0.8, 0.27);
  const B = new THREE.Vector3(0, 1.05, 0.57);
  const axis = B.clone().sub(A).normalize();
  const upish = new THREE.Vector3(0, axis.z, -axis.y);
  for (let ring = 0; ring < 4; ring++) {
    const n = [9, 10, 9, 8][ring];
    const c = A.clone().lerp(B, [0.06, 0.36, 0.64, 0.9][ring]);
    for (let i = 0; i < n; i++) {
      const a = ((i + (ring % 2) * 0.5 + jig() * 0.2) / n) * Math.PI * 2;
      const d = new THREE.Vector3(Math.sin(a), 0, 0).addScaledVector(upish, Math.cos(a));
      const at = surface(body, [c.x, c.y, c.z], [d.x, d.y, d.z]);
      // Indietro lungo il corpo in alto, in giù sul petto.
      const low = smoothstep(-Math.cos(a), -0.2, 0.9);
      const to = new THREE.Vector3(0, -0.15, -1).lerp(new THREE.Vector3(d.x * 0.2, -1, -0.25), low).addScaledVector(d, 0.34);
      out.push(tuft(BODY, coat, at, [to.x, to.y, to.z], [d.x, d.y, d.z], 0.27 + jig() * 0.07, 0.078 + jig() * 0.014, Math.cos(a) > 0.35 ? DARK : null, rings));
    }
  }
  // Cresta lungo la schiena.
  for (let i = 0; i < 7; i++) {
    const z = 0.13 - i * 0.1;
    for (const s of i % 2 ? [0] : [-1, 1]) out.push(tuft(BODY, coat, surface(body, [0, 0.79, z], [s * 0.28, 0.96, 0]), [s * 0.1, 0.1, -1], [s * 0.2, 1, 0.1], 0.22, 0.06, DARK, rings));
  }
  for (const s of [-1, 1]) {
    // Gomiti e dietro delle cosce.
    for (const [from, d, to, len, w] of [
      [[0, 0.6, 0.12], [s, -0.3, -0.2], [s * 0.05, -0.7, -1], 0.17, 0.05],
      [[s * 0.1, 0.7, -0.44], [s * 0.4, 0.1, -1], [s * 0.05, -1, -0.4], 0.24, 0.07],
      [[s * 0.1, 0.6, -0.38], [s * 0.4, 0, -1], [s * 0.05, -1, -0.45], 0.19, 0.055],
    ] as [V3, V3, V3, number, number][]) out.push(tuft(BODY, coat, surface(body, from, new THREE.Vector3(...d).normalize().toArray()), to, d, len, w, null, rings));
  }
  // Coda folta.
  for (const [y, z, len] of [[0.72, -0.66, 0.2], [0.58, -0.75, 0.21], [0.46, -0.8, 0.19]]) {
    for (let i = 0; i < 5; i++) {
      const a = ((i + y * 7) / 5) * Math.PI * 2;
      const d: V3 = [Math.sin(a), Math.cos(a) * 0.45, Math.cos(a) * -0.9];
      out.push(tuft(BODY, coat, surface(body, [0, y, z], d), [d[0] * 0.3, -1, -0.3 + d[2] * 0.2], d, len + 0.05, 0.062, y < 0.5 ? BLACK : null, rings));
    }
  }
  return out;
}

/** Occhi, naso, denti, lingua, orecchie. */
function features(far: boolean): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, bone: BoneName = 'head'): void => void parts.push(rigid(g, bone));
  const round = far ? 0 : 2;
  const turned = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx: number, ry: number, rz: number): THREE.BufferGeometry =>
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)));
  add(ball(0x1b181d, 0, 1.073, 1.03, 0.042, 0.032, 0.034, round));
  if (!far) for (const s of [-1, 1]) add(ball(0x6d6670, s * 0.014, 1.09, 1.047, 0.009, 0.005, 0.008, 1));
  for (const s of [-1, 1]) {
    // Occhio a mandorla, inclinato verso il naso: contorno nero, iride d'ambra, pupilla, luce; la palpebra lo taglia in alto.
    const eye = (g: THREE.BufferGeometry): void => add(turned(g, s * 0.083, 1.127, 0.797, -0.12, s * 0.5, s * 0.32));
    eye(ball(0x1b181d, 0, 0, 0, 0.05, 0.036, 0.024, round));
    eye(ball(0xffc12e, -s * 0.003, -0.001, 0.012, 0.035, 0.026, 0.019, round));
    eye(ball(0x120d0a, -s * 0.006, 0, 0.026, 0.014, 0.017, 0.008, 1));
    if (!far) eye(ball(0xffffff, -s * 0.001 + 0.006, 0.01, 0.032, 0.006, 0.006, 0.004, 1));
    eye(ball(0x4a4856, 0, 0.03, 0.008, 0.058, 0.014, 0.028, round));
    // Orecchie dritte, a coppa.
    const seg = far ? 6 : 12;
    const shell = loft([[-0.03, 0, 0.07, 0.04], [0.05, 0, 0.075, 0.034], [0.13, 0, 0.056, 0.026], [0.2, 0, 0.028, 0.015], [0.235, 0, 0.004, 0.004]], seg,
      (_x, _y, z) => COAT.clone().lerp(DARK, 0.35 + 0.65 * smoothstep(z, 0.08, 0.2))).rotateX(-Math.PI / 2);
    const inner = loft([[0, 0.022, 0.05, 0.02], [0.07, 0.02, 0.05, 0.018], [0.14, 0.014, 0.03, 0.013], [0.185, 0.008, 0.005, 0.005]], far ? 5 : 10,
      (_x, _y, z) => tone(0xcf9d90).lerp(PALE, 1 - smoothstep(z, 0, 0.06))).rotateX(-Math.PI / 2);
    for (const g of [shell, inner]) add(turned(g.rotateY(Math.PI), s * 0.1, 1.2, 0.6, -0.08, s * 0.4, s * -0.24), s > 0 ? 'earL' : 'earR');
    if (far) continue;
    // Zanne.
    const fang = (len: number, r: number, x: number, y: number, z: number, down: boolean): THREE.BufferGeometry => {
      const g = new THREE.ConeGeometry(r, len, 6).toNonIndexed();
      g.deleteAttribute('uv');
      if (down) g.rotateX(Math.PI);
      g.translate(x, y, z);
      g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.getAttribute('position').count }, () => [1, 0.98, 0.92]).flat(), 3));
      return g;
    };
    add(fang(0.05, 0.011, s * 0.036, 0.985, 0.985, true));
    for (const z of [0.93, 0.89]) add(fang(0.022, 0.008, s * 0.045, 0.998, z, true));
    add(fang(0.04, 0.009, s * 0.024, 1.022, 0.955, false), 'jaw');
  }
  if (!far) add(ball(0xe0777c, 0, 1.022, 0.85, 0.034, 0.011, 0.1, 2), 'jaw');
  return parts;
}

const made: { near?: THREE.BufferGeometry; far?: THREE.BufferGeometry } = {};
/** `far`: per quando è lontano o con la grafica leggera, con meno della metà dei triangoli. Si calcola una volta sola. */
export const wolfGeometry = (far = false): THREE.BufferGeometry => (made[far ? 'far' : 'near'] ??= build(far));

function build(far: boolean): THREE.BufferGeometry {
  const cell = far ? 0.06 : 0.04;
  const g = mergeGeometries([
    hide(BODY, 0.03, cell, [-0.34, -0.06, -0.98], [0.34, 1.26, 0.78], coat),
    hide(HEAD, 0.022, far ? 0.046 : 0.027, [-0.3, 0.82, 0.4], [0.3, 1.32, 1.12], mask),
    hide(JAW, 0.02, far ? 0.035 : 0.024, [-0.12, 0.9, 0.62], [0.12, 1.1, 1.02], chin),
    ...fur(far ? 1 : 3),
    ...features(far),
  ]);
  if (!g) throw new Error('lupo non riuscito');
  return g;
}

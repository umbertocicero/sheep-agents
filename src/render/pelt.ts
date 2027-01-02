import * as THREE from 'three';

/**
 * Animali a quattro zampe fatti di una pelle sola, tesa sopra ossa e muscoli e legata a uno scheletro: lupi e cane.
 * Qui c'è ciò che hanno in comune; forma e colori stanno in `wolfGeometry.ts` e `dogGeometry.ts`, i movimenti in
 * `gaitPose.ts`. Guardano verso +Z, a terra è y = 0.
 */

/** Ossa: di ognuna il padre. Nella posa di riposo nessuna è ruotata, quindi un angolo vale per tutto il mondo. */
const PARENTS = {
  root: null,
  pelvis: 'root', spine: 'pelvis', chest: 'spine', neck: 'chest', head: 'neck', jaw: 'head', earL: 'head', earR: 'head',
  tail1: 'pelvis', tail2: 'tail1', tail3: 'tail2',
  armL: 'chest', foreL: 'armL', pawL: 'foreL',
  armR: 'chest', foreR: 'armR', pawR: 'foreR',
  thighL: 'pelvis', shankL: 'thighL', hockL: 'shankL', toesL: 'hockL',
  thighR: 'pelvis', shankR: 'thighR', hockR: 'shankR', toesR: 'hockR',
} as const;

export type BoneName = keyof typeof PARENTS;
export const BONES = Object.keys(PARENTS) as BoneName[];

export type V3 = readonly [number, number, number];
type Single = 'root' | 'pelvis' | 'spine' | 'chest' | 'neck' | 'head' | 'jaw' | 'tail1' | 'tail2' | 'tail3';
type Double = 'ear' | 'arm' | 'fore' | 'paw' | 'thigh' | 'shank' | 'hock' | 'toes';
/** I perni: quelli doppi sono dati a sinistra (x positiva), a destra sono allo specchio. */
export type Pivots = Record<Single | Double, V3>;

/** Com'è fatto un animale, per chi lo muove. */
export interface Build {
  pivots: Pivots;
  /** Quanto è ingrandito il modello. */
  size: number;
  /** Quanto presto passa a trotto e galoppo: chi è più piccolo lo fa a velocità minori. */
  pace: number;
}

export function pivot(p: Pivots, b: BoneName): THREE.Vector3 {
  if (b in p) return new THREE.Vector3(...p[b as Single]);
  const [x, y, z] = p[b.slice(0, -1) as Double];
  return new THREE.Vector3(b.endsWith('L') ? x : -x, y, z);
}

export type Rig = Record<BoneName, THREE.Bone>;
export interface Skin {
  rig: Rig;
  skeleton: THREE.Skeleton;
}

export function boneRig(p: Pivots): Skin {
  const rig = {} as Rig;
  for (const name of BONES) {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.rotation.order = 'YXZ';
    const parent = PARENTS[name];
    bone.position.copy(pivot(p, name));
    if (parent) {
      bone.position.sub(pivot(p, parent));
      rig[parent].add(bone);
    }
    rig[name] = bone;
  }
  const inverses = BONES.map((name) => new THREE.Matrix4().makeTranslation(pivot(p, name).negate()));
  return { rig, skeleton: new THREE.Skeleton(BONES.map((n) => rig[n]), inverses) };
}

const { smoothstep } = THREE.MathUtils;

// ------------------------------------------------------------ forme

/** Un pezzo del corpo: quanto dista un punto dalla sua superficie (m), e quali ossa segue. */
export interface Flesh {
  bone: BoneName;
  far(x: number, y: number, z: number): number;
}

export const blob = (bone: BoneName, [cx, cy, cz]: V3, [rx, ry, rz]: V3): Flesh => ({
  bone,
  far(x, y, z) {
    const [dx, dy, dz] = [(x - cx) / rx, (y - cy) / ry, (z - cz) / rz];
    const k = Math.hypot(dx, dy, dz);
    return k < 1e-4 ? -Math.min(rx, ry, rz) : (k * (k - 1)) / Math.hypot(dx / rx, dy / ry, dz / rz);
  },
});

/** Da `a` a `b`, con i due raggi. */
export const limb = (bone: BoneName, a: V3, b: V3, ra: number, rb: number): Flesh => {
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

export const two = (make: (s: 1 | -1, side: 'L' | 'R') => Flesh[]): Flesh[] => [...make(1, 'L'), ...make(-1, 'R')];

/** Quanto si fondono l'uno nell'altro i pezzi (m). */
export function field(flesh: Flesh[], soft: number): (x: number, y: number, z: number) => number {
  return (x, y, z) => {
    let sum = 0;
    for (const f of flesh) sum += Math.exp(-f.far(x, y, z) / soft);
    return -soft * Math.log(sum + 1e-30);
  };
}

export type Paint = (p: THREE.Vector3, n: THREE.Vector3, out: THREE.Color) => void;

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
export function hide(flesh: Flesh[], soft: number, cell: number, lo: V3, hi: V3, paint: Paint): THREE.BufferGeometry {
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
export function rigid(g: THREE.BufferGeometry, bone: BoneName): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  const b = BONES.indexOf(bone);
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : b)), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
  if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

/** Un ciuffo di pelo: nasce in `at` e punta verso `to`, lungo `len` e largo `wide`; `flat` è il verso in cui è sottile. */
export function tuft(flesh: Flesh[], paint: Paint, at: V3, to: V3, flat: V3, len: number, wide: number, tip: THREE.Color | null, rings: number): THREE.BufferGeometry {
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
export function surface(f: (x: number, y: number, z: number) => number, from: V3, d: V3): V3 {
  let t = 0;
  for (let i = 0; i < 40; i++) {
    const far = f(from[0] + d[0] * t, from[1] + d[1] * t, from[2] + d[2] * t);
    if (far > -0.002) break;
    t += Math.max(0.003, -far * 0.8);
  }
  return [from[0] + d[0] * t, from[1] + d[1] * t, from[2] + d[2] * t];
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { at, ball, crossGeometry, loft } from './geometry';
import { blob, boneRig, hide, limb, rigid, two, type BoneName, type Build, type Flesh, type Paint, type Pivots, type Skin, type V3 } from './pelt';
import { blotch } from './soft';

/**
 * Il cane da pastore: un border collie da cartone, fatto come il lupo di una pelle sola (`pelt.ts`) ma tondo come le
 * pecore. Il pelo lungo è a ciocche morbide modellate nella pelle stessa, non a ciuffi appuntiti: quelli sono del lupo.
 */

const PIVOTS: Pivots = {
  root: [0, 0, 0],
  pelvis: [0, 0.72, -0.31],
  spine: [0, 0.73, -0.1],
  chest: [0, 0.73, 0.12],
  neck: [0, 0.79, 0.3],
  head: [0, 1.02, 0.45],
  jaw: [0, 0.985, 0.6],
  ear: [0.135, 1.24, 0.47],
  tail1: [0, 0.77, -0.47],
  tail2: [0, 0.69, -0.65],
  tail3: [0, 0.6, -0.82],
  arm: [0.115, 0.64, 0.28],
  fore: [0.125, 0.45, 0.14],
  paw: [0.12, 0.155, 0.2],
  thigh: [0.1, 0.67, -0.34],
  shank: [0.13, 0.44, -0.22],
  hock: [0.122, 0.245, -0.44],
  toes: [0.122, 0.07, -0.4],
};

/** Alto quasi quanto una pecora, ma più snello. */
export const DOG: Build = { pivots: PIVOTS, size: 0.95, pace: 1.17 };
export const dogRig = (): Skin => boneRig(PIVOTS);

// ------------------------------------------------------------ forme

/** Una ciocca: nasce larga `r` in `a`, si piega in `b` e finisce sottile in `c`. */
const lock = (bone: BoneName, a: V3, b: V3, c: V3, r: number): Flesh[] => [limb(bone, a, b, r, r * 0.8), limb(bone, b, c, r * 0.8, r * 0.16)];

const BODY: Flesh[] = [
  blob('chest', [0, 0.69, 0.18], [0.185, 0.21, 0.21]),
  blob('chest', [0, 0.76, 0.14], [0.155, 0.14, 0.22]),
  blob('spine', [0, 0.69, -0.04], [0.17, 0.165, 0.22]),
  blob('spine', [0, 0.72, -0.18], [0.15, 0.14, 0.18]),
  blob('pelvis', [0, 0.71, -0.34], [0.165, 0.155, 0.165]),
  limb('neck', [0, 0.77, 0.26], [0, 0.98, 0.43], 0.165, 0.135),
  limb('tail1', [0, 0.77, -0.45], [0, 0.69, -0.65], 0.05, 0.078),
  limb('tail2', [0, 0.69, -0.65], [0, 0.6, -0.82], 0.08, 0.1),
  limb('tail3', [0, 0.6, -0.82], [0, 0.58, -0.96], 0.1, 0.06),
  limb('tail3', [0, 0.58, -0.96], [0, 0.62, -1.08], 0.06, 0.012),
  ...lock('tail2', [0, 0.66, -0.68], [0, 0.56, -0.76], [0, 0.48, -0.88], 0.055),
  ...lock('tail3', [0, 0.58, -0.84], [0, 0.49, -0.92], [0, 0.45, -1.03], 0.055),
  // Petto folto: una ciocca grande al centro.
  ...lock('chest', [0, 0.72, 0.33], [0, 0.6, 0.42], [0, 0.47, 0.41], 0.095),
  ...two((s, side) => [
    limb(`arm${side}`, [s * 0.1, 0.68, 0.26], [s * 0.125, 0.45, 0.15], 0.105, 0.066),
    limb(`fore${side}`, [s * 0.125, 0.45, 0.145], [s * 0.12, 0.155, 0.2], 0.063, 0.05),
    limb(`paw${side}`, [s * 0.12, 0.155, 0.2], [s * 0.12, 0.07, 0.22], 0.051, 0.055),
    blob(`paw${side}`, [s * 0.12, 0.052, 0.25], [0.076, 0.056, 0.098]),
    limb(`thigh${side}`, [s * 0.09, 0.67, -0.35], [s * 0.125, 0.46, -0.24], 0.14, 0.08),
    limb(`shank${side}`, [s * 0.13, 0.44, -0.23], [s * 0.122, 0.245, -0.435], 0.074, 0.047),
    limb(`hock${side}`, [s * 0.122, 0.25, -0.44], [s * 0.122, 0.08, -0.4], 0.046, 0.047),
    blob(`toes${side}`, [s * 0.122, 0.05, -0.35], [0.072, 0.054, 0.094]),
    // Gorgiera attorno al collo, frange dei gomiti e «calzoni» dietro le cosce.
    ...lock('chest', [s * 0.09, 0.76, 0.32], [s * 0.15, 0.66, 0.37], [s * 0.13, 0.52, 0.4], 0.075),
    ...lock('chest', [s * 0.13, 0.84, 0.27], [s * 0.215, 0.74, 0.27], [s * 0.235, 0.6, 0.25], 0.07),
    ...lock('chest', [s * 0.1, 0.9, 0.22], [s * 0.19, 0.83, 0.13], [s * 0.225, 0.72, 0.06], 0.06),
    ...lock(`arm${side}`, [s * 0.12, 0.56, 0.13], [s * 0.13, 0.46, 0.06], [s * 0.125, 0.36, 0.02], 0.045),
    ...lock(`thigh${side}`, [s * 0.1, 0.68, -0.44], [s * 0.125, 0.57, -0.47], [s * 0.122, 0.45, -0.46], 0.065),
    ...lock('spine', [s * 0.09, 0.57, -0.02], [s * 0.1, 0.52, -0.1], [s * 0.09, 0.49, -0.2], 0.05),
  ]),
  // Nuca: ciocche che scendono sulla schiena.
  ...lock('chest', [0, 0.95, 0.24], [0, 0.94, 0.1], [0, 0.89, -0.04], 0.06),
];

const HEAD: Flesh[] = [
  blob('head', [0, 1.13, 0.52], [0.195, 0.165, 0.175]),
  blob('head', [0, 1.19, 0.56], [0.14, 0.115, 0.13]),
  limb('head', [0, 1.06, 0.66], [0, 1.05, 0.86], 0.1, 0.066),
  ...[1, -1].flatMap((s) => [
    blob('head', [s * 0.11, 1.06, 0.55], [0.1, 0.095, 0.12]),
    // Labbra cascanti ai lati del tartufo.
    blob('head', [s * 0.042, 1.02, 0.85], [0.05, 0.046, 0.075]),
    // Arcata sopra l'occhio.
    blob('head', [s * 0.088, 1.23, 0.64], [0.062, 0.03, 0.05]),
    // Ganasce folte.
    ...lock('head', [s * 0.14, 1.1, 0.5], [s * 0.205, 1.02, 0.47], [s * 0.225, 0.92, 0.47], 0.065),
    ...lock('head', [s * 0.1, 1.02, 0.5], [s * 0.15, 0.94, 0.5], [s * 0.145, 0.86, 0.52], 0.06),
  ]),
  // Ciuffo sulla fronte.
  ...lock('head', [0, 1.27, 0.52], [0.015, 1.325, 0.57], [0.035, 1.325, 0.64], 0.042),
  ...lock('head', [-0.035, 1.27, 0.5], [-0.05, 1.33, 0.5], [-0.085, 1.345, 0.54], 0.034),
];

const JAW: Flesh[] = [
  limb('jaw', [0, 0.985, 0.58], [0, 0.972, 0.81], 0.088, 0.056),
  // Un po' di barba sotto il mento.
  ...lock('jaw', [0, 0.95, 0.66], [0, 0.915, 0.7], [0, 0.89, 0.69], 0.04),
];

// ------------------------------------------------------------ colori

const tone = (hex: number): THREE.Color => new THREE.Color(hex);
const COAT = tone(0x34323e);
const SHINE = tone(0x565468);
const WHITE = tone(0xfff6e8);
const TAN = tone(0xc9803f);
const BLACK = tone(0x17141a);
const MOUTH = tone(0x7a2a33);
const PINK = tone(0xe8a093);
const TONGUE = 0xf07f86;
const { smoothstep } = THREE.MathUtils;

const ruffled = (p: THREE.Vector3): number => blotch(p.x * 8, p.y * 8, p.z * 8) * 0.03;

/** Dorso nero lucido; bianchi gorgiera, petto, pancia, calze e punta della coda; un velo fulvo tra il nero e il bianco. */
const coat: Paint = (p, n, c) => {
  const w = ruffled(p);
  const [y, z] = [p.y + w, p.z + w];
  c.copy(COAT).lerp(SHINE, smoothstep(n.y, 0.35, 0.95) * 0.45);
  if (z < -0.5) {
    c.lerp(WHITE, smoothstep(-z, 0.88, 0.93));
    return;
  }
  const front = z > -0.08;
  // Calze: davanti lunghe, dietro corte con il fulvo sopra.
  const sock = front ? 1 - smoothstep(y, 0.42, 0.47) : 1 - smoothstep(y, 0.25, 0.29);
  const tan = front ? (1 - smoothstep(y, 0.5, 0.55)) * (1 - smoothstep(p.z, 0.2, 0.26)) : (1 - smoothstep(y, 0.36, 0.42)) * 0.9;
  c.lerp(TAN, tan);
  // Gorgiera: gira attorno al collo, larga davanti e stretta sulla nuca.
  const ruff = smoothstep(z - (0.84 - y) * 0.16, 0.215, 0.25);
  const belly = smoothstep(-n.y, 0.35, 0.7) * (1 - smoothstep(y, 0.6, 0.66));
  c.lerp(WHITE, Math.max(sock, ruff, belly * smoothstep(z, -0.34, -0.2)));
};

/** Muso bianco con la riga che sale in fronte, maschera nera sugli occhi, guance fulve. */
const mask: Paint = (p, n, c) => {
  const w = ruffled(p) * 0.5;
  const x = Math.abs(p.x);
  c.copy(COAT).lerp(SHINE, smoothstep(n.y, 0.35, 0.95) * 0.45);
  // Bianco: muso, gola e una riga stretta tra gli occhi, che si perde in fronte.
  const blaze = (1 - smoothstep(x + w, 0.02, 0.036)) * smoothstep(p.z, 0.52, 0.6) * (1 - smoothstep(p.y + w, 1.25, 1.29));
  const snout = smoothstep(p.z + w - x * 0.2 - Math.max(0, p.y - 1.06) * 0.9, 0.655, 0.685);
  const throat = (1 - smoothstep(p.y + w * 1.5 + (0.6 - p.z) * 0.25, 0.975, 1.01)) * smoothstep(p.z, 0.36, 0.42);
  const white = Math.max(blaze, snout, throat);
  // Fulvo sulla guancia, sfumato nel nero sopra e nel bianco sotto.
  const cheek = 1 - smoothstep(Math.hypot((p.z - 0.6) * 0.75, (p.y + w - 1.03) * 1.25), 0.05, 0.105);
  c.lerp(TAN, cheek * smoothstep(x, 0.07, 0.11));
  c.lerp(WHITE, white);
  // Labbra e palato.
  const under = smoothstep(p.z, 0.69, 0.73);
  c.lerp(BLACK, smoothstep(-n.y, 0.45, 0.65) * under * 0.85);
  c.lerp(MOUTH, smoothstep(-n.y, 0.8, 0.95) * under);
};

const chin: Paint = (p, n, c) => {
  const top = p.z > 0.64 ? 1 : 0;
  c.copy(WHITE).lerp(BLACK, smoothstep(n.y, 0.25, 0.5) * top * 0.85).lerp(MOUTH, smoothstep(n.y, 0.65, 0.9) * top);
};

// ------------------------------------------------------------ particolari

/** Orecchio: dritto alla base, con la punta che ricade in avanti. Prima è dritto lungo Y, poi si piega. */
function ear(s: number, far: boolean): THREE.BufferGeometry[] {
  const seg = far ? 6 : 12;
  const tall: [number, number, number][] = [[-0.03, 0.085, 0.04], [0.03, 0.09, 0.038], [0.08, 0.084, 0.033], [0.12, 0.074, 0.03], [0.16, 0.06, 0.025], [0.2, 0.043, 0.02], [0.235, 0.022, 0.014], [0.255, 0.005, 0.005]];
  const fold = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      // Da qui in su si arrotola in avanti, su un arco stretto.
      const [y, z] = [pos.getY(i), pos.getZ(i)];
      const t = Math.max(0, y - 0.1);
      const r = 0.05;
      const a = Math.min(t / r, 2.25);
      const rest = Math.max(0, t - 2.25 * r);
      const [ny, nz] = [Math.cos(a), -Math.sin(a)];
      pos.setY(i, Math.min(y, 0.1) + Math.sin(a) * r + Math.cos(a) * rest + nz * z);
      pos.setZ(i, (1 - Math.cos(a)) * r + Math.sin(a) * rest + ny * z);
    }
    g.computeVertexNormals();
    return g;
  };
  const up = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateX(-Math.PI / 2);
  const shell = fold(up(loft(tall.map(([h, rx, rz]) => [h, 0, rx, rz]), seg, (_x, _y, z) => COAT.clone().lerp(SHINE, smoothstep(z, 0.06, 0.16) * 0.5))));
  const inner = fold(up(loft(tall.slice(1, 6).map(([h, rx, rz]) => [h, -rz * 0.62, rx * 0.68, rz * 0.5]), seg, () => PINK)));
  return [shell, inner].map((g) => at(g, s * 0.135, 1.22, 0.475, 0, s * 0.35, s * -0.42));
}

/** Orecchie, tartufo, collare, denti e lingua. */
function features(far: boolean): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, bone: BoneName = 'head'): void => void parts.push(rigid(g, bone));
  const round = far ? 1 : 3;
  add(ball(0x1a171c, 0, 1.098, 0.915, 0.058, 0.043, 0.042, round));
  if (!far) {
    add(ball(0x77727e, 0.004, 1.126, 0.935, 0.024, 0.008, 0.012, 2));
    for (const s of [-1, 1]) add(ball(0x060507, s * 0.022, 1.09, 0.952, 0.011, 0.009, 0.008, 1));
  }
  for (const s of [-1, 1]) {
    for (const g of ear(s, far)) add(g, s > 0 ? 'earL' : 'earR');
    // Sopracciglia fulve: due macchie tonde, come nei pastori veri.
    add(at(ball(0xc9803f, 0, 0, 0, 0.034, 0.019, 0.016, far ? 1 : 2), s * 0.09, 1.25, 0.688, -0.5, s * 0.35, s * 0.25));
  }
  // Collare rosso con la medaglietta.
  const band = loft([[-0.026, 0, 0.17, 0.165], [-0.018, 0, 0.184, 0.179], [0.018, 0, 0.18, 0.175], [0.026, 0, 0.166, 0.161]], far ? 14 : 28, () => tone(0xe03c2c));
  add(at(band, 0, 0.905, 0.375, -0.89), 'neck');
  add(at(ball(0xf7c531, 0, 0, 0, 0.042, 0.046, 0.014, far ? 1 : 3), 0, 0.77, 0.525, -0.35), 'neck');
  return parts;
}

/** Lingua: nasce in fondo alla mandibola, esce di lato e penzola. Il perno è quello della mandibola. */
export function tongueGeometry(): THREE.BufferGeometry {
  const line = new THREE.CatmullRomCurve3([[0, 0.022, 0.06], [0.004, 0.034, 0.15], [0.014, 0.036, 0.225], [0.022, 0.004, 0.272], [0.026, -0.05, 0.28], [0.027, -0.095, 0.27]].map((p) => new THREE.Vector3(...(p as [number, number, number]))));
  const N = 14;
  const g = loft(Array.from({ length: N + 1 }, (_, i) => [i / N, 0, 0.041 * Math.sqrt(Math.max(0.02, 1 - Math.max(0, (i / N - 0.72) / 0.28) ** 2)), 0.011]), 12, (x) => tone(TONGUE).lerp(tone(0xc9545f), 1 - smoothstep(Math.abs(x), 0.002, 0.012)));
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const t = Math.min(1, Math.max(0, pos.getZ(i)));
    const [p, d] = [line.getPointAt(t), line.getTangentAt(t)];
    const y = pos.getY(i) - Math.max(0, 1 - Math.abs(pos.getX(i)) / 0.014) * 0.005 * Math.sign(pos.getY(i) + 1e-6);
    pos.setXYZ(i, p.x + pos.getX(i), p.y + y * d.z, p.z - y * d.y);
  }
  g.computeVertexNormals();
  return g;
}

/** Centro e raggio dell'occhio, nello spazio della testa. */
export const EYE = { x: 0.082, y: 0.135, z: 0.212, r: 0.07, yaw: 0.3 };

/** Bianco, iride, pupilla e luce: guarda verso +Z, col perno al centro. */
export function eyeGeometry(): THREE.BufferGeometry {
  const { r } = EYE;
  const g = mergeGeometries([
    ball(0xffffff, 0, 0, 0, r, r * 1.08, r * 0.8, 3),
    ball(0x8a4a1e, 0, 0, r * 0.4, r * 0.62, r * 0.68, r * 0.46, 3),
    ball(0x120c0a, 0, 0, r * 0.57, r * 0.4, r * 0.45, r * 0.34, 3),
  ]);
  if (!g) throw new Error('occhio del cane non riuscito');
  return g;
}

/** La luce negli occhi: sta ferma quando lo sguardo si sposta. */
export const glintGeometry = (): THREE.BufferGeometry => ball(0xffffff, EYE.r * 0.24, EYE.r * 0.34, EYE.r * 0.84, EYE.r * 0.15, EYE.r * 0.16, EYE.r * 0.07, 2);

/** Palpebra: mezzo guscio di raggio 1, da far ruotare dentro un gruppo schiacciato come l'occhio (`LID`), o il bianco sbucherebbe. */
export const LID: V3 = [EYE.r * 1.09, EYE.r * 1.17, EYE.r * 0.92];
export function lidGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
  g.deleteAttribute('uv');
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.getAttribute('position').count }, () => COAT.toArray()).flat(), 3));
  return g;
}

/** Occhio da morto: X da fumetto su un occhio un po' più grande, perché si legga da lontano. */
export function deadEyeGeometry(): THREE.BufferGeometry {
  const r = EYE.r * 1.25;
  const g = mergeGeometries([ball(0xffffff, 0, 0, 0, r, r, r * 0.8, 3), crossGeometry(r * 0.8, r * 0.68, r * 0.2, 0x0d0b0b).toNonIndexed()]);
  if (!g) throw new Error('occhio del cane non riuscito');
  return g;
}

const made: { near?: THREE.BufferGeometry; far?: THREE.BufferGeometry } = {};
/** `far`: per quando è lontano o con la grafica leggera. Si calcola una volta sola. */
export const dogGeometry = (far = false): THREE.BufferGeometry => (made[far ? 'far' : 'near'] ??= build(far));

/** Pelle di corpo e testa: sono i conti più lunghi, e si possono fare uno alla volta mentre il gioco si prepara. */
const hides = new Map<string, THREE.BufferGeometry>();
export function dogHide(part: 'body' | 'head', far = false): THREE.BufferGeometry {
  const key = `${part} ${far}`;
  const g = hides.get(key) ?? (part === 'body'
    ? hide(BODY, 0.022, far ? 0.052 : 0.033, [-0.32, -0.06, -1.14], [0.32, 1.18, 0.62], coat)
    : hide(HEAD, 0.018, far ? 0.042 : 0.023, [-0.3, 0.82, 0.28], [0.3, 1.42, 1.0], mask));
  hides.set(key, g);
  return g;
}

function build(far: boolean): THREE.BufferGeometry {
  const parts = [
    dogHide('body', far),
    dogHide('head', far),
    hide(JAW, 0.014, far ? 0.035 : 0.022, [-0.14, 0.84, 0.48], [0.14, 1.12, 0.94], chin),
    ...features(far),
  ];
  for (const p of parts) p.deleteAttribute('uv');
  const g = mergeGeometries(parts);
  if (!g) throw new Error('cane non riuscito');
  hides.clear();
  return g;
}

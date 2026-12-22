import * as THREE from 'three';
import type { Box, PropStage, Tree } from '../sim/world';
import { at, flatMat, paint } from './geometry';

type Parts = THREE.BufferGeometry[];
type Rand = () => number;

/** Livree dei trattori, nell'ordine in cui compaiono nella mappa. */
const LIVERIES = [
  { body: 0xd9542b, rim: 0xe9c046 },
  { body: 0x3f7fb0, rim: 0xf3ecd8 },
  { body: 0xe3a92f, rim: 0xb8452f },
];
const DARK = 0x33312f;
const RUBBER = 0x2a2a2a;

/** Ruota con battistrada, asse lungo Z. */
function wheel(parts: Parts, x: number, z: number, r: number, w: number, rim: number): void {
  parts.push(paint(at(new THREE.CylinderGeometry(r, r, w, 14), x, r, z, Math.PI / 2), RUBBER, 0.04, 56));
  parts.push(paint(at(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.04, 10), x, r, z, Math.PI / 2), rim, 0.04, 57));
  parts.push(paint(at(new THREE.CylinderGeometry(r * 0.16, r * 0.16, w + 0.1, 6), x, r, z, Math.PI / 2), DARK, 0, 58));
  const lugs = Math.round(r * 16);
  for (let i = 0; i < lugs; i++) {
    const a = (i / lugs) * Math.PI * 2;
    parts.push(paint(at(new THREE.BoxGeometry(0.1, 0.09, w * 0.96), x + Math.cos(a) * r, r + Math.sin(a) * r, z, 0, 0, a + Math.PI / 2), RUBBER, 0.05, i + 1));
  }
}

/** Trattore lungo 4,4 m e largo 2,4 m, muso verso +X, centrato nell'origine. */
function tractor(livery: { body: number; rim: number }, stage: PropStage): Parts {
  if (stage === 2) return tractorWreck(livery);
  const p: Parts = [];
  const { body, rim } = livery;
  // Rovinato: tetto e marmitta storti, un fanale in meno.
  const bent = stage === 1;
  // telaio, cofano, griglia e fari
  p.push(paint(at(new THREE.BoxGeometry(3.5, 0.35, 0.8), 0.15, 0.72, 0), DARK, 0.03, 50));
  p.push(paint(at(new THREE.BoxGeometry(2.0, 0.75, 1.0), 0.95, 1.25, 0), body, 0.05, 51));
  p.push(paint(at(new THREE.BoxGeometry(1.8, 0.14, 0.8), 0.95, bent ? 1.82 : 1.68, 0, 0, 0, bent ? 0.2 : 0), body, 0.05, 52));
  p.push(paint(at(new THREE.BoxGeometry(0.08, 0.6, 0.8), 1.98, 1.2, 0), DARK, 0.03, 53));
  for (const s of [-1, 1]) {
    if (!bent || s > 0) p.push(paint(at(new THREE.BoxGeometry(0.08, 0.18, 0.2), 2.02, 1.42, s * 0.28), 0xfff2b0, 0, 54));
    for (let i = 0; i < 3; i++) p.push(paint(at(new THREE.BoxGeometry(0.3, 0.08, 0.04), 0.5 + i * 0.42, 1.25, s * 0.51), DARK, 0, 55));
  }
  p.push(paint(at(new THREE.CylinderGeometry(0.06, 0.07, 0.8, 7), 1.35, 2.1, 0.28, bent ? 0.6 : 0, 0, bent ? -0.4 : 0), DARK, 0, 59));
  // cabina: base, montanti, tetto, sedile e volante
  p.push(paint(at(new THREE.BoxGeometry(1.5, 0.5, 1.2), -0.95, 1.1, 0), body, 0.05, 60));
  for (const [x, z] of [[-0.3, -0.62], [-1.65, -0.62], [-0.3, 0.62], [-1.65, 0.62]]) {
    p.push(paint(at(new THREE.BoxGeometry(0.08, 1.2, 0.08), x, 1.92, z), DARK, 0, 61));
  }
  p.push(paint(at(new THREE.BoxGeometry(1.75, 0.12, 1.55), -0.97, bent ? 2.48 : 2.56, 0, bent ? 0.2 : 0, 0, bent ? 0.14 : 0), body, 0.05, 62));
  p.push(paint(at(new THREE.BoxGeometry(0.5, 0.14, 0.55), -1.15, 1.42, 0), 0x4a3a30, 0, 63));
  p.push(paint(at(new THREE.BoxGeometry(0.12, 0.55, 0.55), -1.42, 1.7, 0), 0x4a3a30, 0, 64));
  p.push(paint(at(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 9), -0.5, 1.72, 0, 0, 0, 0.6), DARK, 0, 65));
  // ruote e parafanghi
  for (const s of [-1, 1]) {
    wheel(p, -1.15, s * 0.94, 0.9, 0.46, rim);
    wheel(p, 1.35, s * 0.8, 0.52, 0.32, rim);
    p.push(paint(at(new THREE.BoxGeometry(1.3, 0.1, 0.5), -1.05, 1.9, s * 0.92), body, 0.05, 66));
    p.push(paint(at(new THREE.BoxGeometry(0.1, 0.45, 0.5), -0.4, 1.68, s * 0.92, 0, 0, 0.35), body, 0.05, 67));
  }
  return p;
}

/** Carcassa a terra, bassa quanto una pecora: ingombra ma non copre. */
function tractorWreck({ body, rim }: { body: number; rim: number }): Parts {
  const p: Parts = [];
  const soot = new THREE.Color(body).lerp(new THREE.Color(DARK), 0.45);
  p.push(paint(at(new THREE.BoxGeometry(3.5, 0.3, 0.8), 0.15, 0.22, 0, 0, 0, 0.03), DARK, 0.03, 50));
  p.push(paint(at(new THREE.BoxGeometry(1.9, 0.55, 1.0), 0.95, 0.6, 0, 0.1, 0, -0.06), soot, 0.1, 51));
  p.push(paint(at(new THREE.BoxGeometry(0.7, 0.3, 0.6), 0.9, 0.86, 0), DARK, 0.08, 53));
  // cofano saltato, appoggiato di lato
  p.push(paint(at(new THREE.BoxGeometry(1.7, 0.1, 0.8), 0.8, 0.45, 0.85, 1.0, 0.1), body, 0.08, 52));
  p.push(paint(at(new THREE.BoxGeometry(1.4, 0.4, 1.2), -0.95, 0.5, 0, -0.08), soot, 0.1, 60));
  p.push(paint(at(new THREE.BoxGeometry(0.5, 0.14, 0.55), -1.1, 0.77, 0), 0x3a2e27, 0, 63));
  p.push(paint(at(new THREE.BoxGeometry(0.12, 0.45, 0.55), -1.4, 0.95, 0, 0, 0, 0.35), 0x3a2e27, 0, 64));
  // tetto accartocciato e montanti spezzati
  p.push(paint(at(new THREE.BoxGeometry(1.5, 0.1, 1.2), -1.1, 0.42, -0.85, -0.75, 0.15, 0.1), body, 0.1, 62));
  for (const [x, z, a] of [[-0.3, 0.55, 0.5], [-1.6, 0.55, -0.4], [-0.35, -0.5, -0.6]]) {
    p.push(paint(at(new THREE.BoxGeometry(0.08, 0.5, 0.08), x, 0.9, z, a, 0, a), DARK, 0, 61));
  }
  // ruote staccate: le grandi sdraiate, le piccole sbilenche
  const flat = (x: number, y: number, z: number, r: number, w: number, tilt: number) => {
    const w0: Parts = [];
    wheel(w0, 0, 0, r, w, rim);
    for (const g of w0) p.push(at(at(g, 0, -r, 0), x, y, z, tilt));
  };
  flat(-1.35, 0.25, 0.65, 0.8, 0.4, Math.PI / 2 - 0.1);
  flat(1.45, 0.45, -0.75, 0.5, 0.3, 0.35);
  flat(1.75, 0.18, 0.55, 0.5, 0.3, Math.PI / 2);
  return p;
}

/** Mucchio di fieno sparso, largo circa 2·r. */
function looseHay(p: Parts, r: number, height: number, n: number, R: Rand): void {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + R();
    const d = i ? r * (0.35 + R() * 0.6) : 0;
    const s = (0.9 - (d / r) * 0.45) * r * 0.7;
    p.push(paint(at(new THREE.IcosahedronGeometry(1, 0), Math.sin(a) * d, 0, Math.cos(a) * d, 0, R() * 3, 0, s, height * (1 - (d / r) * 0.5), s), i % 2 ? 0xe2c25a : 0xcfa944, 0.14, i + 5));
  }
}

/** Rimorchio carico di fieno, timone verso +X: occupa 5 × 2,2 m. */
function trailer(R: Rand, stage: PropStage): Parts {
  const p: Parts = [];
  if (stage === 2) {
    // Pianale a terra, sponde divelte e fieno rovesciato.
    p.push(paint(at(new THREE.BoxGeometry(4.1, 0.16, 2.0), -0.4, 0.3, 0, 0.09, 0, 0.04), 0x8b5a34, 0.08, 1));
    p.push(paint(at(new THREE.BoxGeometry(1.2, 0.12, 0.16), 2.0, 0.2, 0, 0, 0.3), DARK, 0, 2));
    p.push(paint(at(new THREE.BoxGeometry(3.6, 0.16, 0.07), -0.5, 0.55, -0.95, 0, 0.08, 0.1), 0xa8703f, 0.06, 3));
    p.push(paint(at(new THREE.BoxGeometry(2.4, 0.16, 0.07), -0.9, 0.12, 1.0, 1.4, -0.15), 0xa8703f, 0.06, 4));
    for (const x of [-2.4, -0.4, 1.5]) p.push(paint(at(new THREE.BoxGeometry(0.1, 0.6, 0.1), x, 0.5, -0.98, 0.2, 0, x * 0.1), 0x8b5a34, 0.05, 4));
    const hay: Parts = [];
    looseHay(hay, 1.0, 0.45, 7, R);
    for (const g of hay) p.push(at(g, -0.6, 0.35, 0.05, 0, 0, 0, 1.6, 1, 0.9));
    return p;
  }
  p.push(paint(at(new THREE.BoxGeometry(4.1, 0.16, 2.0), -0.4, 0.95, 0), 0x8b5a34, 0.06, 1));
  p.push(paint(at(new THREE.BoxGeometry(1.2, 0.12, 0.16), 2.0, 0.75, 0), DARK, 0, 2));
  for (const s of [-1, 1]) {
    for (const y of [1.18, 1.45]) p.push(paint(at(new THREE.BoxGeometry(4.1, 0.16, 0.07), -0.4, y, s * 1.0), 0xa8703f, 0.06, 3));
    for (const x of [-2.4, -0.4, 1.6]) p.push(paint(at(new THREE.BoxGeometry(0.1, 0.7, 0.1), x, 1.25, s * 1.02), 0x8b5a34, 0.05, 4));
    wheel(p, -1.4, s * 0.88, 0.48, 0.28, 0xb8452f);
    wheel(p, 0.7, s * 0.88, 0.48, 0.28, 0xb8452f);
    // Sponda bassa: sotto il pianale non si vede dall'altra parte.
    p.push(paint(at(new THREE.BoxGeometry(4.0, 0.62, 0.06), -0.4, 0.58, s * 0.62), 0x6b4428, 0.06, 5));
  }
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 2; k++) {
      p.push(paint(at(new THREE.BoxGeometry(0.94, 0.62, 0.92), -1.9 + i, 1.34, -0.47 + k * 0.94, 0, (R() - 0.5) * 0.1), 0xe2c25a, 0.12, i * 2 + k + 7));
    }
  }
  // Rovinato: le balle in cima sono cadute.
  if (stage === 0) for (let i = 0; i < 3; i++) p.push(paint(at(new THREE.BoxGeometry(0.94, 0.6, 1.3), -1.4 + i, 1.95, 0, 0, (R() - 0.5) * 0.2), 0xd9b64c, 0.12, i + 20));
  return p;
}

/** Balla cilindrica grande, rullo lungo Z. */
function bale(w: number, d: number, h: number, R: Rand, stage: PropStage): Parts {
  const p: Parts = [];
  if (stage === 2) {
    looseHay(p, 1.3, 0.2, 11, R);
    return p;
  }
  const r = h / 2;
  p.push(paint(at(new THREE.CylinderGeometry(r, r, d, 14), 0, r, 0, Math.PI / 2, 0, 0, w / h), 0xdcb94f, 0.12, 30));
  for (const s of [-1, 1]) {
    p.push(paint(at(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 0.03, 12), 0, r, s * d / 2, Math.PI / 2), 0xc9a23f, 0.1, 31));
    p.push(paint(at(new THREE.CylinderGeometry(r * 0.38, r * 0.38, 0.06, 9), 0, r, s * d / 2, Math.PI / 2), 0xe8cf78, 0.1, 32));
    // Rovinata: senza spago si affloscia.
    if (stage === 0) p.push(paint(at(new THREE.CylinderGeometry(r + 0.012, r + 0.012, 0.06, 14, 1), 0, r, s * d * 0.25, Math.PI / 2), 0xf3ecd8, 0, 33));
  }
  if (stage === 1) {
    for (const g of p) at(g, 0, 0, 0, 0, 0, 0, 1.12, 0.82, 1);
    looseHay(p, 1.35, 0.22, 9, R);
  }
  return p;
}

/** Catasta di tronchi, lunga `len` lungo X. */
function woodpile(len: number, d: number, h: number, R: Rand, stage: PropStage): Parts {
  const p: Parts = [];
  const r = 0.18;
  const log = (x: number, y: number, z: number, l: number, yaw: number, seed: number) => {
    p.push(paint(at(new THREE.CylinderGeometry(r, r, l, 7).rotateX(Math.PI / 2), x, y, z, 0, yaw), 0x7a5232, 0.08, seed));
    p.push(paint(at(new THREE.CylinderGeometry(r * 0.78, r * 0.78, l + 0.02, 7).rotateX(Math.PI / 2), x, y, z, 0, yaw), 0xdcb27c, 0.08, seed + 1));
  };
  if (stage === 2) {
    // Ceppi rotolati, mezzi affondati nell'erba: ci si passa sopra.
    for (let i = 0; i < 9; i++) log((i / 8 - 0.5) * (len + 0.6), 0.03, (R() - 0.5) * 1.6, d * 0.85, R() * 3, i * 2 + 1);
    return p;
  }
  const rows = Math.floor(h / (r * 1.75)) - stage;
  for (let row = 0; row < rows; row++) {
    const cols = Math.floor((len - 0.2) / (r * 2)) - (row % 2);
    for (let i = 0; i < cols; i++) {
      log((i - (cols - 1) / 2) * r * 2, r + row * r * 1.75, 0, d - R() * 0.12, 0, row * 20 + i + 1);
    }
  }
  for (const s of [-1, 1]) p.push(paint(at(new THREE.BoxGeometry(0.1, h, 0.1), s * (len / 2 - 0.05), h / 2, 0, 0, 0, stage && s > 0 ? -0.25 : 0), 0x5c4128, 0.05, 3));
  return p;
}

/**
 * Un oggetto dietro cui nascondersi, intero o rotto (il fienile e l'abbeveratoio
 * restano in environment.ts). `n`: quanti dello stesso tipo lo precedono.
 */
export function coverGeometries(b: Box, n: number, stage: PropStage, R: Rand): Parts {
  const w = b.maxX - b.minX;
  const d = b.maxZ - b.minZ;
  // I modelli si sviluppano lungo X (la balla lungo Z): se serve si ruotano di 90°.
  const turned = d > w;
  const len = Math.max(w, d);
  const depth = Math.min(w, d);
  let parts: Parts = [];
  let yaw = turned ? -Math.PI / 2 : 0;
  if (b.kind === 'tractor') parts = tractor(LIVERIES[n % LIVERIES.length], stage);
  else if (b.kind === 'trailer') parts = trailer(R, stage);
  else if (b.kind === 'wood') parts = woodpile(len, depth, b.height, R, stage);
  else if (b.kind === 'bale') {
    parts = bale(depth, len, b.height, R, stage);
    yaw = turned ? 0 : Math.PI / 2;
  }
  for (const g of parts) at(g, (b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2, 0, yaw);
  return parts;
}

export const liveryColor = (n: number): number => LIVERIES[n % LIVERIES.length].body;

/** Ciò che si aggiunge a un albero rotto: la punta scheggiata senza cima e il ceppo quando è caduto. */
export function brokenTreeGeometries({ x, z, r, kind, scale: s }: Tree, R: Rand): { jag: Parts; stump: Parts } {
  const bark = kind === 'pine' ? 0x5f3d26 : 0x74502f;
  const inside = 0xdcb27c;
  const splinters = (p: Parts, y: number, rad: number, h: number) => {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + R();
      p.push(paint(at(new THREE.ConeGeometry(rad * 0.45, h * (0.6 + R() * 0.7), 4), x + Math.sin(a) * rad * 0.5, y + h * 0.25, z + Math.cos(a) * rad * 0.5, Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2), inside, 0.1, i + 1));
    }
  };
  const jag: Parts = [];
  const top = kind === 'pine' ? 4.5 : 3.9;
  jag.push(paint(at(new THREE.CylinderGeometry(r * 0.4, r * 0.62, (top - 2.6) * s, 7), x, ((top + 2.6) / 2) * s, z), bark, 0.06, 3));
  splinters(jag, top * s, r * 0.4, 0.5 * s);
  const stump: Parts = [];
  stump.push(paint(at(new THREE.CylinderGeometry(r * 0.88, r, 0.6, 9), x, 0.3, z), bark, 0.06, 4));
  splinters(stump, 0.6, r * 0.8, 0.35);
  return { jag, stump };
}

/** Pezzi della chioma (indici di `crown`) che cadono con la cima. */
export const TREETOP = { pine: [2, 3], round: [0, 4] } as const;

/** Un albero grande: chioma alta, così la telecamera passa sotto. `r` è il raggio del tronco; in `trunk` il fusto viene prima delle radici. */
export function treeGeometries(t: Pick<Tree, 'x' | 'z' | 'r' | 'kind' | 'scale'>, R: Rand, detail = 1): { trunk: Parts; crown: Parts } {
  const { x, z, r, kind, scale: s } = t;
  const trunk: Parts = [];
  const crown: Parts = [];
  const bark = kind === 'pine' ? 0x5f3d26 : 0x74502f;
  trunk.push(paint(at(new THREE.CylinderGeometry(r * 0.62, r, 2.6 * s, 9), x, 1.3 * s, z), bark, 0.06, Math.floor(Math.abs(x) * 10) + 1));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + R();
    trunk.push(paint(at(new THREE.ConeGeometry(r * 0.3, r * 1.3, 5), x + Math.sin(a) * r * 0.85, r * 0.35, z + Math.cos(a) * r * 0.85, 0, R() * 3), bark, 0.06, i + 1));
  }
  if (kind === 'pine') {
    for (let i = 0; i < 4; i++) {
      crown.push(paint(at(new THREE.ConeGeometry((1.75 - i * 0.38) * s, 1.7 * s, 9), x, (2.75 + i * 0.95) * s, z, 0, R() * 3), i % 2 ? 0x37783f : 0x2f6b3a, 0.08, i + 60));
    }
  } else {
    const puffs = [[0, 3.7, 0, 1.45], [0.95, 3.2, 0.35, 1.0], [-0.85, 3.35, 0.5, 1.05], [0.1, 3.25, -0.95, 1.0], [0.2, 4.5, 0.1, 0.95]];
    puffs.forEach(([dx, y, dz, pr], i) => {
      crown.push(paint(at(new THREE.IcosahedronGeometry(pr * s, detail), x + dx * s, y * s, z + dz * s, R(), R()), i % 2 ? 0x6aa843 : 0x5c9a3a, 0.1, 70 + i));
    });
  }
  return { trunk, crown };
}

/**
 * Materiale dei tronchi: si apre tra la telecamera e la propria pecora, così un
 * albero alle spalle non la copre mai a chi la guida.
 */
export class SeeThrough {
  /** xy = telecamera, zw = propria pecora (coordinate x, z del mondo). */
  private readonly view = { value: new THREE.Vector4() };
  readonly material = flatMat({ side: THREE.DoubleSide });

  constructor() {
    this.update(null, 0, 0);
    this.material.onBeforeCompile = (sh) => {
      sh.uniforms.uView = this.view;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uView;\nvarying vec2 vGround;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          vec2 arm = uView.zw - uView.xy;
          float k = dot(vGround - uView.xy, arm) / max(dot(arm, arm), 1e-4);
          float gap = distance(vGround, uView.xy + arm * clamp(k, 0.0, 1.0));
          // Retino al posto della trasparenza: nessun ordinamento da fare.
          float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (gap < mix(0.9, 1.5, dither) && k < 1.0) discard;`);
    };
  }

  update(camera: THREE.Vector3 | null, x: number, z: number): void {
    if (camera) this.view.value.set(camera.x, camera.z, x, z);
    else this.view.value.set(1e4, 1e4, 1e4, 1e4);
  }
}

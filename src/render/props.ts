import * as THREE from 'three';
import type { Box, CornPatch, Tree } from '../sim/world';
import { at, flatMat, merge, paint } from './geometry';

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
function tractor(livery: { body: number; rim: number }): Parts {
  const p: Parts = [];
  const { body, rim } = livery;
  // telaio, cofano, griglia e fari
  p.push(paint(at(new THREE.BoxGeometry(3.5, 0.35, 0.8), 0.15, 0.72, 0), DARK, 0.03, 50));
  p.push(paint(at(new THREE.BoxGeometry(2.0, 0.75, 1.0), 0.95, 1.25, 0), body, 0.05, 51));
  p.push(paint(at(new THREE.BoxGeometry(1.8, 0.14, 0.8), 0.95, 1.68, 0), body, 0.05, 52));
  p.push(paint(at(new THREE.BoxGeometry(0.08, 0.6, 0.8), 1.98, 1.2, 0), DARK, 0.03, 53));
  for (const s of [-1, 1]) {
    p.push(paint(at(new THREE.BoxGeometry(0.08, 0.18, 0.2), 2.02, 1.42, s * 0.28), 0xfff2b0, 0, 54));
    for (let i = 0; i < 3; i++) p.push(paint(at(new THREE.BoxGeometry(0.3, 0.08, 0.04), 0.5 + i * 0.42, 1.25, s * 0.51), DARK, 0, 55));
  }
  p.push(paint(at(new THREE.CylinderGeometry(0.06, 0.07, 0.8, 7), 1.35, 2.1, 0.28), DARK, 0, 59));
  // cabina: base, montanti, tetto, sedile e volante
  p.push(paint(at(new THREE.BoxGeometry(1.5, 0.5, 1.2), -0.95, 1.1, 0), body, 0.05, 60));
  for (const [x, z] of [[-0.3, -0.62], [-1.65, -0.62], [-0.3, 0.62], [-1.65, 0.62]]) {
    p.push(paint(at(new THREE.BoxGeometry(0.08, 1.2, 0.08), x, 1.92, z), DARK, 0, 61));
  }
  p.push(paint(at(new THREE.BoxGeometry(1.75, 0.12, 1.55), -0.97, 2.56, 0), body, 0.05, 62));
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

/** Rimorchio carico di fieno, timone verso +X: occupa 5 × 2,2 m. */
function trailer(R: Rand): Parts {
  const p: Parts = [];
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
  for (let i = 0; i < 3; i++) p.push(paint(at(new THREE.BoxGeometry(0.94, 0.6, 1.3), -1.4 + i, 1.95, 0, 0, (R() - 0.5) * 0.2), 0xd9b64c, 0.12, i + 20));
  return p;
}

/** Balla cilindrica grande, rullo lungo Z. */
function bale(w: number, d: number, h: number): Parts {
  const p: Parts = [];
  const r = h / 2;
  p.push(paint(at(new THREE.CylinderGeometry(r, r, d, 14), 0, r, 0, Math.PI / 2, 0, 0, w / h), 0xdcb94f, 0.12, 30));
  for (const s of [-1, 1]) {
    p.push(paint(at(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 0.03, 12), 0, r, s * d / 2, Math.PI / 2), 0xc9a23f, 0.1, 31));
    p.push(paint(at(new THREE.CylinderGeometry(r * 0.38, r * 0.38, 0.06, 9), 0, r, s * d / 2, Math.PI / 2), 0xe8cf78, 0.1, 32));
    p.push(paint(at(new THREE.CylinderGeometry(r + 0.012, r + 0.012, 0.06, 14, 1), 0, r, s * d * 0.25, Math.PI / 2), 0xf3ecd8, 0, 33));
  }
  return p;
}

/** Siepe squadrata ma irregolare, lunga `len` lungo X. */
function hedge(len: number, d: number, h: number, R: Rand): Parts {
  const p: Parts = [];
  p.push(paint(at(new THREE.BoxGeometry(len - 0.15, h - 0.25, d - 0.2), 0, (h - 0.25) / 2, 0), 0x3b7034, 0.05, 40));
  const n = Math.round(len / 0.55);
  for (let i = 0; i < n; i++) {
    const x = -len / 2 + 0.35 + (i / (n - 1)) * (len - 0.7);
    for (const [y, z, r] of [[h - 0.32, 0, 0.42], [h * 0.5, d * 0.27, 0.46], [h * 0.5, -d * 0.27, 0.46], [0.3, d * 0.3, 0.4], [0.3, -d * 0.3, 0.4]]) {
      p.push(paint(at(new THREE.IcosahedronGeometry(r * (0.9 + R() * 0.25), 0), x + (R() - 0.5) * 0.2, y, z, R() * 3, R() * 3), R() < 0.5 ? 0x457f3a : 0x55913f, 0.1, i + 41));
    }
    if (R() < 0.5) p.push(paint(at(new THREE.OctahedronGeometry(0.08, 0), x, h * (0.4 + R() * 0.5), (R() < 0.5 ? -1 : 1) * d * 0.62), 0xf4d5e4, 0, i + 1));
  }
  return p;
}

/** Catasta di tronchi, lunga `len` lungo X. */
function woodpile(len: number, d: number, h: number, R: Rand): Parts {
  const p: Parts = [];
  const r = 0.18;
  const rows = Math.floor(h / (r * 1.75));
  for (let row = 0; row < rows; row++) {
    const cols = Math.floor((len - 0.2) / (r * 2)) - (row % 2);
    for (let i = 0; i < cols; i++) {
      const x = (i - (cols - 1) / 2) * r * 2;
      const y = r + row * r * 1.75;
      const l = d - R() * 0.12;
      p.push(paint(at(new THREE.CylinderGeometry(r, r, l, 7), x, y, 0, Math.PI / 2), 0x7a5232, 0.08, row * 20 + i + 1));
      p.push(paint(at(new THREE.CylinderGeometry(r * 0.78, r * 0.78, l + 0.02, 7), x, y, 0, Math.PI / 2), 0xdcb27c, 0.08, row * 20 + i + 2));
    }
  }
  for (const s of [-1, 1]) p.push(paint(at(new THREE.BoxGeometry(0.1, h, 0.1), s * (len / 2 - 0.05), h / 2, 0), 0x5c4128, 0.05, 3));
  return p;
}

/** Oggetti pieni dietro cui nascondersi (il fienile e l'abbeveratoio restano in environment.ts). */
export function coverGeometries(boxes: readonly Box[], R: Rand): Parts {
  const out: Parts = [];
  let tractors = 0;
  for (const b of boxes) {
    const w = b.maxX - b.minX;
    const d = b.maxZ - b.minZ;
    // I modelli si sviluppano lungo X (la balla lungo Z): se serve si ruotano di 90°.
    const turned = d > w;
    const len = Math.max(w, d);
    const depth = Math.min(w, d);
    let parts: Parts;
    let yaw = turned ? -Math.PI / 2 : 0;
    if (b.kind === 'tractor') parts = tractor(LIVERIES[tractors++ % LIVERIES.length]);
    else if (b.kind === 'trailer') parts = trailer(R);
    else if (b.kind === 'hedge') parts = hedge(len, depth, b.height, R);
    else if (b.kind === 'wood') parts = woodpile(len, depth, b.height, R);
    else if (b.kind === 'bale') {
      parts = bale(depth, len, b.height);
      yaw = turned ? 0 : Math.PI / 2;
    } else continue;
    for (const g of parts) out.push(at(g, (b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2, 0, yaw));
  }
  return out;
}

/** Un albero grande: chioma alta, così la telecamera passa sotto. `r` è il raggio del tronco. */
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
 * Materiali che si aprono tra la telecamera e la propria pecora, così granturco
 * e tronchi non la coprono mai a chi la guida.
 */
export class SeeThrough {
  private readonly time = { value: 0 };
  /** xy = telecamera, zw = propria pecora (coordinate x, z del mondo). */
  private readonly view = { value: new THREE.Vector4() };

  constructor() {
    this.update(0, null, 0, 0);
  }

  update(t: number, camera: THREE.Vector3 | null, x: number, z: number): void {
    this.time.value = t;
    if (camera) this.view.value.set(camera.x, camera.z, x, z);
    else this.view.value.set(1e4, 1e4, 1e4, 1e4);
  }

  /** `around`: si apre anche tutt'intorno alla pecora. `sway`: ondeggia al vento. */
  material(around: boolean, sway: boolean): THREE.MeshLambertMaterial {
    const mat = flatMat({ side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.time;
      sh.uniforms.uView = this.view;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec2 vGround;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vGround = position.xz;
          ${sway ? 'transformed.x += sin(uTime * 1.6 + position.x * 0.5 + position.z * 0.35) * 0.035 * position.y;' : ''}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uView;\nvarying vec2 vGround;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          vec2 arm = uView.zw - uView.xy;
          float k = dot(vGround - uView.xy, arm) / max(dot(arm, arm), 1e-4);
          float gap = distance(vGround, uView.xy + arm * clamp(k, 0.0, 1.0));
          // Retino al posto della trasparenza: nessun ordinamento da fare.
          float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (gap < mix(0.9, 1.5, dither)${around ? '' : ' && k < 1.0'}) discard;`);
    };
    mat.customProgramCacheKey = () => `apri-${around}-${sway}`;
    return mat;
  }
}

/** Granturco alto quasi due metri: nasconde chi è dentro, tranne la propria pecora. */
export function buildCorn(patches: readonly CornPatch[], R: Rand, material: THREE.Material): THREE.Group {
  const parts: Parts = [];
  const soil: Parts = [];
  const step = 0.62;
  for (const c of patches) {
    soil.push(paint(at(new THREE.BoxGeometry(c.maxX - c.minX, 0.04, c.maxZ - c.minZ), (c.minX + c.maxX) / 2, 0.01, (c.minZ + c.maxZ) / 2), 0x8a6b3f, 0.04, 3));
    for (let x = c.minX + step / 2; x < c.maxX; x += step) {
      for (let z = c.minZ + step / 2; z < c.maxZ; z += step) {
        const px = x + (R() - 0.5) * 0.3;
        const pz = z + (R() - 0.5) * 0.3;
        const h = 1.75 + R() * 0.35;
        const turn = R() * Math.PI;
        parts.push(paint(at(new THREE.CylinderGeometry(0.025, 0.045, h, 3, 1, true), px, h / 2, pz), 0x7f9a3a, 0.06, 1));
        parts.push(paint(at(new THREE.ConeGeometry(0.07, 0.3, 4, 1, true), px, h + 0.1, pz), 0xd9b65a, 0.08, 2));
        for (let i = 0; i < 5; i++) parts.push(leaf(px, 0.3 + i * 0.3, pz, turn + i * 2.4, 0.5 + R() * 0.15, i % 2 ? 0x6f9f3c : 0x86ad45));
        if (R() < 0.6) parts.push(paint(at(new THREE.OctahedronGeometry(0.09, 0), px + Math.sin(turn) * 0.08, 1.05, pz + Math.cos(turn) * 0.08, 0, 0, 0, 1, 1.9, 1), 0xf0cd4e, 0.06, 4));
      }
    }
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merge(soil), flatMat()), new THREE.Mesh(merge(parts), material));
  return group;
}

/** Foglia ricurva: due triangoli larghi e uno di punta. */
function leaf(x: number, y: number, z: number, yaw: number, len: number, color: number): THREE.BufferGeometry {
  const w = 0.075;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -w, 0, 0, w, 0, 0, w, 0.24, len * 0.55,
    -w, 0, 0, w, 0.24, len * 0.55, -w, 0.24, len * 0.55,
    -w, 0.24, len * 0.55, w, 0.24, len * 0.55, 0, 0.08, len,
  ], 3));
  g.computeVertexNormals();
  return paint(at(g, x, y, z, 0, yaw), color, 0.08, Math.floor(y * 100));
}

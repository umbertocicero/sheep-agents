import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Rende una geometria non indicizzata con colore per vertice (per il merge). */
export function paint(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, jitter = 0, seed = 1): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  let s = seed;
  for (let i = 0; i < n; i += 3) {
    // Variazione per faccia: look low-poly.
    s = (s * 16807) % 2147483647;
    const j = jitter ? ((s / 2147483647) - 0.5) * jitter : 0;
    for (let k = 0; k < 3 && i + k < n; k++) {
      arr[(i + k) * 3] = Math.min(1, Math.max(0, c.r + j));
      arr[(i + k) * 3 + 1] = Math.min(1, Math.max(0, c.g + j));
      arr[(i + k) * 3 + 2] = Math.min(1, Math.max(0, c.b + j));
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

export function at(geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  geo.applyMatrix4(m);
  return geo;
}

export function merge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(geos, false);
  if (!g) throw new Error('merge fallito');
  g.computeBoundingSphere();
  return g;
}

export const flatMat = (opts: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...opts });

// ------------------------------------------------------------ pecora

/** Appena fredda: la luce calda del tramonto la riporta al bianco panna. */
const WOOL = 0xf6f8ff;
/** Lana in ombra: fessure tra i riccioli e pancia. */
const WOOL_DEEP = 0x85797a;
const FACE = 0x574a48;
const MUZZLE = 0x8d7872;
const HOOF = 0x2a2220;

type ColorFn = (x: number, y: number, z: number) => THREE.Color;

/** Come `flatMat`, ma con le normali della geometria: forme tonde e morbide. */
export const softMat = (opts: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ vertexColors: true, ...opts });

/** Colora ogni vertice in base alla posizione e prepara la geometria per il merge. */
function shade(geo: THREE.BufferGeometry, fn: ColorFn): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) fn(pos.getX(i), pos.getY(i), pos.getZ(i)).toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function ball(color: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, detail = 1): THREE.BufferGeometry {
  return paint(at(smoothSphere(detail), x, y, z, 0, 0, 0, rx, ry, rz), color);
}

/** Icosfera con vertici condivisi, quindi con normali continue. */
function smoothSphere(detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  return m;
}

/** Ellissoide di lana: un'unica superficie coperta di riccioli, più scura nelle fessure e in basso. */
function woolBlob(rx: number, ry: number, rz: number, curls: number, depth: number, detail: number): THREE.BufferGeometry {
  const centers: THREE.Vector3[] = [];
  for (let i = 0; i < curls; i++) {
    // Spirale di Fibonacci con un po' di disordine (fisso: tutte le pecore hanno la stessa forma).
    const y = 1 - (2 * (i + 0.5)) / curls;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.39996 + Math.sin(i * 7.3) * 0.22;
    centers.push(new THREE.Vector3(Math.cos(a) * r, y + Math.sin(i * 3.1) * 0.05, Math.sin(a) * r).normalize());
  }
  const reach = Math.sqrt((4 * Math.PI) / curls) * 0.78;
  const g = smoothSphere(detail);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const light = new THREE.Color(WOOL);
  const deep = new THREE.Color(WOOL_DEEP);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    let d = Infinity;
    for (const k of centers) d = Math.min(d, v.distanceTo(k));
    const puff = Math.sqrt(Math.max(0, 1 - (d / reach) ** 2));
    const belly = Math.max(0, -v.y);
    c.copy(deep).lerp(light, Math.min(1, 0.12 + puff * 1.05) * (1 - belly * 0.35));
    c.toArray(col, i * 3);
    const k = 1 - depth + depth * puff;
    // La pancia è un po' più piatta del dorso.
    pos.setXYZ(i, v.x * rx * k, v.y * ry * k * (1 - belly * 0.15), v.z * rz * k);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g.toNonIndexed();
}

/** Sezione di un solido lungo Z: posizione, centro in Y, semiassi. */
type Section = [z: number, cy: number, rx: number, ry: number];

/** Superficie liscia che unisce sezioni ellittiche lungo Z. */
function loft(sections: Section[], seg: number, color: ColorFn): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const [z, cy, rx, ry] of sections) {
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * rx, cy + Math.sin(a) * ry, z);
    }
  }
  for (let i = 0; i < sections.length - 1; i++) {
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k;
      const b = i * seg + ((k + 1) % seg);
      idx.push(a, b, a + seg, b, b + seg, a + seg);
    }
  }
  // Chiusura delle due estremità.
  for (const [ring, flip] of [[0, true], [sections.length - 1, false]] as const) {
    const o = pos.length / 3;
    pos.push(0, sections[ring][1], sections[ring][0]);
    for (let k = 0; k < seg; k++) {
      const a = ring * seg + k;
      const b = ring * seg + ((k + 1) % seg);
      if (flip) idx.push(o, b, a);
      else idx.push(o, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return shade(g, color);
}

const solid = (hex: number): ColorFn => {
  const c = new THREE.Color(hex);
  return () => c;
};

export function sheepBodyGeometry(): THREE.BufferGeometry {
  const body = at(woolBlob(0.53, 0.48, 0.73, 50, 0.25, 8), 0, 0.84, -0.02);
  const tail = at(woolBlob(0.1, 0.17, 0.1, 9, 0.2, 1), 0, 0.84, -0.71, 0.35);
  return merge([body, tail]);
}

/** Collo di lana: lungo 1 su Z, viene teso tra il petto e la testa. */
export function sheepNeckGeometry(): THREE.BufferGeometry {
  return at(woolBlob(0.26, 0.27, 0.74, 22, 0.22, 4), 0, 0, 0.42);
}

export function sheepHeadGeometry(): THREE.BufferGeometry {
  // Pivot al collo: la testa sporge in avanti (+Z).
  const face = new THREE.Color(FACE);
  const muzzle = new THREE.Color(MUZZLE);
  const c = new THREE.Color();
  const parts: THREE.BufferGeometry[] = [];
  parts.push(loft([
    [-0.06, 0.03, 0.07, 0.08], [0, 0.03, 0.135, 0.145], [0.1, 0.03, 0.165, 0.165], [0.19, 0.01, 0.15, 0.148],
    [0.265, -0.02, 0.122, 0.12], [0.33, -0.042, 0.11, 0.1], [0.385, -0.05, 0.1, 0.086], [0.42, -0.052, 0.062, 0.054],
  ], 12, (_x, _y, z) => c.copy(face).lerp(muzzle, THREE.MathUtils.smoothstep(z, 0.2, 0.36))));
  // naso e narici
  parts.push(ball(0xc98d86, 0, -0.012, 0.408, 0.054, 0.031, 0.026));
  for (const sx of [-1, 1]) parts.push(ball(0x4a2f2e, sx * 0.025, -0.011, 0.43, 0.011, 0.012, 0.008, 0));
  for (const sx of [-1, 1]) {
    // orecchie: orizzontali e un po' cadenti, rosa all'interno
    const ear = loft([[0, 0, 0.03, 0.02], [0.07, 0, 0.062, 0.026], [0.15, 0, 0.058, 0.022], [0.22, 0, 0.03, 0.014], [0.245, 0, 0.008, 0.006]], 8, solid(FACE));
    const inner = ball(0xc08c84, 0, 0.018, 0.12, 0.036, 0.012, 0.082, 0);
    for (const g of [ear, inner]) {
      at(g, 0, 0, 0, 0, 0, sx * -1.15); // l'interno guarda avanti
      at(g, 0, 0, 0, 0, sx * Math.PI / 2, 0);
      at(g, sx * 0.125, 0.085, 0.06, 0, sx * 0.25, sx * -0.38);
      parts.push(g);
    }
    // occhi ambrati con la pupilla orizzontale, come le pecore vere
    const eye = (geo: THREE.BufferGeometry) => parts.push(at(geo, sx * 0.108, 0.066, 0.2, 0, sx * 0.55, 0));
    eye(ball(0xffedc4, 0, 0, 0, 0.06, 0.064, 0.044));
    eye(ball(0x17110f, 0, -0.008, 0.035, 0.036, 0.024, 0.014));
    eye(ball(0xffffff, 0.013, 0.004, 0.047, 0.01, 0.01, 0.006, 0));
    // palpebra: sguardo placido
    eye(at(ball(0x4b3f3d, 0, 0, 0, 0.064, 0.026, 0.046), 0, 0.056, -0.008, 0, 0, sx * -0.3));
  }
  // ciuffo di lana
  parts.push(at(woolBlob(0.18, 0.13, 0.17, 13, 0.27, 3), 0, 0.175, 0.03));
  return merge(parts);
}

/** Mandibola: si apre belando e si muove brucando. Il pivot è la cerniera. */
export function sheepJawGeometry(): THREE.BufferGeometry {
  const lip = new THREE.Color(0x7c6862);
  const tongue = new THREE.Color(0xc46a6a);
  return loft([
    [0, 0, 0.05, 0.03], [0.06, -0.012, 0.084, 0.036], [0.14, -0.012, 0.08, 0.032], [0.19, -0.008, 0.05, 0.02],
  ], 10, (_x, y) => (y > 0.004 ? tongue : lip));
}

export function sheepLegGeometry(): THREE.BufferGeometry {
  // Pivot in alto: la gamba scende verso -Y.
  const leg = loft([
    [0.06, 0, 0.075, 0.085], [0.2, 0, 0.062, 0.068], [0.28, 0.006, 0.06, 0.064], [0.4, 0, 0.048, 0.05], [0.46, 0, 0.057, 0.06],
  ], 8, solid(FACE)).rotateX(Math.PI / 2);
  const parts = [leg, at(woolBlob(0.115, 0.17, 0.14, 12, 0.2, 1), 0, 0, 0)];
  // zoccolo diviso in due
  for (const sx of [-1, 1]) {
    parts.push(loft([[0.44, 0.005, 0.026, 0.05], [0.518, 0.012, 0.034, 0.068]], 7, solid(HOOF)).rotateX(Math.PI / 2).translate(sx * 0.03, 0, 0));
  }
  return merge(parts);
}

/** Occhiali da agente: lenti nere strette e squadrate, montatura sottile di metallo. */
export function glassesGeometry(): THREE.BufferGeometry {
  const LENS = 0x070b09;
  const METAL = 0x8b939c;
  // Profilo della lente, da interno a esterno: bordo alto dritto, angolo esterno affilato.
  const outline: [number, number][] = [
    [-0.09, 0.03], [-0.075, 0.05], [0.1, 0.06], [0.122, 0.042], [0.1, -0.02], [0.055, -0.045], [-0.05, -0.042], [-0.085, -0.014],
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const place = (geo: THREE.BufferGeometry) => parts.push(at(geo, sx * 0.112, 0.068, 0.27, 0, sx * 0.4, 0));
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x * sx, y)));
    place(paint(new THREE.ExtrudeGeometry(shape, { depth: 0.018, bevelEnabled: false }), LENS));
    // bordo superiore
    place(paint(at(new THREE.BoxGeometry(0.2, 0.01, 0.026), sx * 0.014, 0.058, 0.009, 0, 0, sx * 0.055), METAL));
    // riflesso obliquo
    place(paint(at(new THREE.BoxGeometry(0.01, 0.055, 0.002), sx * 0.035, 0.01, 0.0195, 0, 0, -0.6), 0x6fae8e));
    // guscio scuro: di lato l'occhio non si vede
    parts.push(at(ball(LENS, 0, 0, 0, 0.068, 0.067, 0.052), sx * 0.108, 0.066, 0.2, 0, sx * 0.55, 0));
    // stanghette
    parts.push(paint(at(new THREE.BoxGeometry(0.01, 0.014, 0.26), sx * 0.2, 0.095, 0.1, 0, sx * 0.08), METAL));
  }
  parts.push(paint(at(new THREE.BoxGeometry(0.075, 0.01, 0.014), 0, 0.09, 0.318), METAL));
  return merge(parts);
}

/** Pistola: l'origine è l'impugnatura, la canna punta verso +Z. */
export function gunGeometry(): THREE.BufferGeometry {
  const STEEL = 0x6a717b;
  const DARK = 0x23262b;
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(at(new THREE.BoxGeometry(0.066, 0.07, 0.4), 0, 0.105, 0.13), STEEL, 0.02, 1)); // carrello
  parts.push(paint(at(new THREE.BoxGeometry(0.058, 0.04, 0.34), 0, 0.055, 0.12), DARK, 0.02, 2)); // fusto
  parts.push(paint(at(new THREE.BoxGeometry(0.056, 0.2, 0.09), 0, -0.04, -0.01, 0.22), DARK, 0.02, 3)); // impugnatura
  parts.push(paint(at(new THREE.TorusGeometry(0.036, 0.008, 4, 10), 0, 0.02, 0.085, 0, Math.PI / 2), DARK)); // ponticello
  parts.push(paint(at(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 8), 0, 0.105, 0.34, Math.PI / 2), 0x0b0c0e)); // volata
  for (const z of [-0.05, 0.31]) parts.push(paint(at(new THREE.BoxGeometry(0.014, 0.018, 0.02), 0, 0.148, z), DARK)); // mire
  return merge(parts);
}

/** Ombra morbida: opaca al centro, sfuma verso il bordo (alfa per vertice). */
export function shadowGeometry(): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(0.001, 0.72, 20, 4);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i)) / 0.72;
    col.set([1, 1, 1, 1 - THREE.MathUtils.smoothstep(r, 0.3, 1)], i * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.rotateX(-Math.PI / 2);
  g.scale(1, 1, 1.35);
  return g;
}

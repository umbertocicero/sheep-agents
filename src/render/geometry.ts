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
const WOOL = 0xfbfcff;
/** Lana in ombra: fessure tra i riccioli e pancia. */
const WOOL_DEEP = 0x9c908c;
const FACE = 0x5f5d63;
const MUZZLE = 0x716c70;
const LID = 0x4b494f;
const HOOF = 0x35302f;
const PINK = 0xb07a7e;
const NOSTRIL = 0x2e2224;

/** Inclinazione del muso verso il basso, già dentro la geometria della testa. */
const SNOUT_TILT = 0.8;
/** Centro dell'occhio sinistro nello spazio della testa (il destro è speculare in X) e raggio. */
export const EYE = { x: 0.112, y: 0.1, z: 0.2, r: 0.1 };
/** Bocca, nello spazio della testa. */
export const MOUTH = { y: -0.325, z: 0.402, tilt: 0.55 };

/** Muso, prima di `SNOUT_TILT`. Ci si appoggia anche il ghigno. */
const SNOUT: Section[] = [
  [-0.12, 0.0, 0.09, 0.09], [-0.06, 0.01, 0.165, 0.155], [0.03, 0.015, 0.2, 0.19], [0.14, 0.01, 0.195, 0.182], [0.25, 0, 0.172, 0.16],
  [0.35, 0, 0.162, 0.148], [0.43, 0, 0.158, 0.142], [0.49, 0, 0.13, 0.118], [0.522, 0, 0.075, 0.07],
];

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

/** Riusa i vertici uguali: la scheda grafica ne calcola molti di meno. */
export function share(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = mergeVertices(g, 1e-4);
  m.computeBoundingSphere();
  return m;
}

export function ball(color: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, detail = 1): THREE.BufferGeometry {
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

/**
 * Batuffoli di lana: l'involucro di tante sfere disposte su un ellissoide, più
 * scuro nelle fessure e in basso. Le normali sono quelle delle sfere, così i
 * batuffoli restano tondi anche con pochi triangoli.
 */
function woolBlob(rx: number, ry: number, rz: number, curls: number, detail: number): THREE.BufferGeometry {
  // Raggio medio delle sfere: quanto basta perché ognuna tocchi le vicine.
  const mean = Math.cbrt(rx * ry * rz);
  const k = 0.7 * Math.sqrt((4 * Math.PI) / curls);
  const puff = (mean * k) / (1 + k);
  const balls: { c: THREE.Vector3; r: number }[] = [];
  for (let i = 0; i < curls; i++) {
    // Spirale di Fibonacci con un po' di disordine (fisso: tutte le pecore hanno la stessa forma).
    const y = 1 - (2 * (i + 0.5)) / curls;
    const ring = Math.sqrt(1 - y * y);
    const a = i * 2.39996 + Math.sin(i * 7.3) * 0.16;
    const c = new THREE.Vector3(Math.cos(a) * ring, y + Math.sin(i * 3.1) * 0.04, Math.sin(a) * ring).normalize();
    const r = puff * (1 + Math.sin(i * 5.7) * 0.09);
    balls.push({ c: c.multiply(new THREE.Vector3(rx - puff, ry - puff, rz - puff)), r });
  }
  const g = smoothSphere(detail);
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const size = new THREE.Vector3(rx, ry, rz);
  const light = new THREE.Color(WOOL);
  const deep = new THREE.Color(WOOL_DEEP);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).multiply(size);
    const reach = v.length();
    v.divideScalar(reach);
    // Il punto più lontano in cui il raggio dal centro esce da una sfera.
    let t = reach - puff * 1.15;
    n.copy(v);
    let round = 0.4;
    for (const b of balls) {
      const along = b.c.dot(v);
      const disc = b.r * b.r - b.c.lengthSq() + along * along;
      if (disc < 0 || along + Math.sqrt(disc) <= t) continue;
      t = along + Math.sqrt(disc);
      n.copy(v).multiplyScalar(t).sub(b.c).divideScalar(b.r);
      round = n.dot(v);
    }
    const belly = Math.max(0, -v.y);
    c.copy(deep).lerp(light, THREE.MathUtils.smoothstep(round, 0.2, 0.8) * (1 - belly * 0.35));
    c.toArray(col, i * 3);
    // La pancia è un po' più piatta del dorso.
    const flat = 1 - belly * 0.15;
    pos.setXYZ(i, v.x * t, v.y * t * flat, v.z * t);
    nor.setXYZ(i, n.x, n.y, n.z);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.toNonIndexed();
}

/** Sezione di un solido lungo Z: posizione, centro in Y, semiassi. */
type Section = [z: number, cy: number, rx: number, ry: number];

/** Superficie liscia che unisce sezioni ellittiche lungo Z. */
export function loft(sections: Section[], seg: number, color: ColorFn): THREE.BufferGeometry {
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

export const solid = (hex: number): ColorFn => {
  const c = new THREE.Color(hex);
  return () => c;
};

/** Corpo tondo coperto di riccioli. `detail` più basso per le pecore lontane. */
export function sheepBodyGeometry(detail: number): THREE.BufferGeometry {
  const body = at(woolBlob(0.62, 0.58, 0.74, 56, detail), 0, 0.82, -0.04);
  const tail = at(woolBlob(0.13, 0.14, 0.13, 6, 3), 0, 1.0, -0.72);
  return share(merge([body, tail]));
}

/** Collo di lana: lungo 1 su Z, viene teso tra il petto e la testa. */
export function sheepNeckGeometry(): THREE.BufferGeometry {
  // Due batuffoli in fila: uno solo, così allungato, verrebbe scheggiato.
  return share(merge([
    at(woolBlob(0.29, 0.3, 0.38, 12, 3), 0, 0, 0.1),
    at(woolBlob(0.27, 0.28, 0.42, 12, 3), 0, 0, 0.7),
  ]));
}

/** Porta al suo posto un orecchio disteso lungo +Z; `sx` è il lato. */
function placeEar(g: THREE.BufferGeometry, sx: number): THREE.BufferGeometry {
  at(g, 0, 0, 0, 0, 0, sx * -1.1); // l'interno guarda avanti
  at(g, 0, 0, 0, 0, sx * Math.PI / 2, 0);
  return at(g, sx * 0.165, 0.09, 0.03, 0, sx * 0.3, sx * -0.24);
}

export function sheepHeadGeometry(): THREE.BufferGeometry {
  // Pivot alla nuca: il muso scende in avanti (+Z).
  const face = new THREE.Color(FACE);
  const muzzle = new THREE.Color(MUZZLE);
  const pink = new THREE.Color(PINK);
  const c = new THREE.Color();
  const snout: THREE.BufferGeometry[] = [];
  snout.push(loft(SNOUT, 16, (x, y, z) => {
    c.copy(face).lerp(muzzle, THREE.MathUtils.smoothstep(z, 0.2, 0.4));
    // Il rosa del naso sfuma sul dorso del muso.
    const bridge = THREE.MathUtils.smoothstep(z, 0.2, 0.42) * THREE.MathUtils.smoothstep(y, 0.07, 0.14) * (1 - THREE.MathUtils.smoothstep(Math.abs(x), 0.03, 0.1));
    return c.lerp(pink, bridge * 0.45);
  }));
  // naso: triangolo morbido, largo in alto, con le narici oblique che scendono verso il centro
  snout.push(loft([
    [0.33, 0.112, 0.03, 0.02], [0.375, 0.118, 0.066, 0.04], [0.42, 0.118, 0.074, 0.047], [0.46, 0.112, 0.052, 0.044], [0.495, 0.1, 0.02, 0.03],
  ], 12, (_x, _y, z) => c.copy(muzzle).lerp(pink, THREE.MathUtils.smoothstep(z, 0.33, 0.44))));
  for (const sx of [-1, 1]) snout.push(at(ball(NOSTRIL, 0, 0, 0, 0.034, 0.011, 0.012), sx * 0.045, 0.143, 0.458, 0.5, sx * 0.62, sx * -0.3));
  // solco tra naso e bocca
  snout.push(paint(at(new THREE.BoxGeometry(0.009, 0.012, 0.05), 0, 0.105, 0.502, 0.95), NOSTRIL));
  const parts = snout.map((g) => at(g, 0, 0, 0, SNOUT_TILT));
  for (const sx of [-1, 1]) {
    // orecchie: larghe, orizzontali, rosa all'interno
    const ear = loft([[0, 0, 0.04, 0.026], [0.08, 0, 0.078, 0.03], [0.18, 0, 0.076, 0.026], [0.27, 0, 0.04, 0.017], [0.3, 0, 0.012, 0.008]], 8, solid(FACE));
    const inner = ball(PINK, 0, 0.02, 0.15, 0.047, 0.014, 0.1);
    for (const g of [ear, inner]) parts.push(placeEar(g, sx));
  }
  return share(merge(parts));
}

/** Cuffia di riccioli sulla testa. */
/** Sagoma leggera per le sole ombre: testa con orecchie e ciuffo, senza i dettagli che a terra non si vedono. */
export function sheepHeadShadowGeometry(): THREE.BufferGeometry {
  const parts = [
    at(loft([[-0.12, 0, 0.09, 0.09], [0.03, 0.015, 0.2, 0.19], [0.43, 0, 0.158, 0.142], [0.522, 0, 0.075, 0.07]], 7, solid(FACE)), 0, 0, 0, SNOUT_TILT),
    ball(FACE, 0, 0.245, 0.03, 0.27, 0.19, 0.24, 1),
  ];
  for (const sx of [-1, 1]) {
    const ear = loft([[0, 0, 0.04, 0.026], [0.12, 0, 0.08, 0.03], [0.3, 0, 0.02, 0.01]], 5, solid(FACE));
    parts.push(placeEar(ear, sx));
  }
  return merge(parts);
}

export function sheepLegShadowGeometry(): THREE.BufferGeometry {
  return loft([[0.06, 0, 0.082, 0.088], [0.42, 0, 0.07, 0.076], [0.518, 0.01, 0.083, 0.09]], 5, solid(FACE)).rotateX(Math.PI / 2);
}

export function sheepCapGeometry(): THREE.BufferGeometry {
  return share(at(woolBlob(0.265, 0.19, 0.24, 17, 6), 0, 0.245, 0.03, 0.15));
}

/** Bulbo dell'occhio, centrato nell'origine. */
export function eyeballGeometry(): THREE.BufferGeometry {
  return share(ball(0xffffff, 0, 0, 0, EYE.r, EYE.r, EYE.r, 1));
}

/** Pupilla: sporge verso +Z dal centro dell'occhio, si orienta ruotandola. */
export function pupilGeometry(): THREE.BufferGeometry {
  return share(merge([
    ball(0x0d0b0b, 0, 0, EYE.r * 0.93, 0.03, 0.034, 0.012),
    ball(0xffffff, 0.01, 0.013, EYE.r * 1.04, 0.009, 0.009, 0.004, 0),
  ]));
}

/**
 * X da fumetto per gli occhi di chi è morto, rivolta verso +Z e curva come un
 * occhio di raggio `r`. Mezzo braccio lungo `arm`, spesso `thick`.
 */
export function crossGeometry(r: number, arm: number, thick: number, color = 0xffffff): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const turn of [-1, 1]) {
    const bar = new THREE.CapsuleGeometry(thick, arm * 2, 3, 8, 8);
    const pos = bar.getAttribute('position');
    // Le punte scendono verso il muso seguendo l'occhio, senza entrarci.
    for (let i = 0; i < pos.count; i++) pos.setZ(i, r + pos.getZ(i) * 0.6 - (pos.getY(i) ** 2 / r) * 0.35);
    parts.push(paint(at(bar, 0, 0, 0, 0, 0, turn * 0.8), color));
  }
  return share(merge(parts));
}

/** Palpebra: calotta sopra l'occhio. Ruotata in avanti lo chiude. */
export function eyelidGeometry(): THREE.BufferGeometry {
  const r = EYE.r * 1.07;
  const g = new THREE.SphereGeometry(r, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  return share(merge([shade(g, solid(LID)), shade(new THREE.TorusGeometry(r * 0.985, 0.007, 3, 12).rotateX(Math.PI / 2), solid(LID))]));
}

/** Bocca: alta 1 di scala quando è spalancata, una linea quando è chiusa. */
export function mouthGeometry(): THREE.BufferGeometry {
  const g = merge([
    ball(0x3a1b1e, 0, 0, 0, 0.088, 0.07, 0.03, 2),
    ball(0xd0696c, 0, -0.033, 0.014, 0.05, 0.024, 0.022),
    paint(at(new THREE.BoxGeometry(0.108, 0.022, 0.014, 6), 0, 0.037, 0.022), 0xfffaf0),
  ]);
  // Si piega attorno al muso: dritta, ai lati ne sporgerebbe.
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) - pos.getX(i) ** 2 * 2.5);
  return share(g);
}

/** Lingua a penzoloni da un lato, nello spazio della bocca. Da morto si è a testa in giù: ricade verso +Y. */
export function tongueGeometry(): THREE.BufferGeometry {
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.02, 0.02), new THREE.Vector3(0.07, -0.022, 0.062), new THREE.Vector3(0.15, 0.005, 0.06), new THREE.Vector3(0.195, 0.085, 0.04),
  ]);
  const g = smoothSphere(4);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const pink = new THREE.Color(0xe8757d);
  const groove = new THREE.Color(0xb94f5a);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const [u, v, w] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const p = path.getPoint((u + 1) / 2);
    const t = path.getTangent((u + 1) / 2);
    const k = Math.hypot(t.x, t.y);
    pos.setXYZ(i, p.x - (t.y / k) * v * 0.046, p.y + (t.x / k) * v * 0.046, p.z + w * 0.018);
    // Il solco in mezzo.
    c.copy(pink).lerp(groove, w > 0 ? (1 - THREE.MathUtils.smoothstep(Math.abs(v), 0.04, 0.16)) * (1 - THREE.MathUtils.smoothstep(u, 0.4, 0.8)) : 0).toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Guance piene e fili d'erba: si gonfiano brucando. */
export function mouthfulGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    parts.push(ball(MUZZLE, sx * 0.125, 0.035, -0.085, 0.105, 0.105, 0.105, 2));
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.ConeGeometry(0.013, 0.17 + (i % 2) * 0.05, 4).translate(0, 0.085, 0);
      parts.push(paint(at(blade, sx * (0.03 + i * 0.013), 0, 0.02, 0.5, 0, sx * -(1.75 + i * 0.27)), i % 2 ? 0x6fb52e : 0x549a24));
    }
  }
  return share(merge(parts));
}

export function sheepLegGeometry(): THREE.BufferGeometry {
  // Pivot in alto: la gamba scende verso -Y.
  const leg = loft([
    [0.06, 0, 0.082, 0.088], [0.25, 0, 0.076, 0.08], [0.4, 0, 0.07, 0.074], [0.46, 0, 0.074, 0.08],
  ], 8, solid(FACE)).rotateX(Math.PI / 2);
  const parts = [leg];
  // zoccolo diviso in due
  for (const sx of [-1, 1]) {
    parts.push(loft([[0.425, 0.005, 0.036, 0.07], [0.518, 0.014, 0.043, 0.09]], 8, solid(HOOF)).rotateX(Math.PI / 2).translate(sx * 0.04, 0, 0));
  }
  return share(merge(parts));
}

/** Centro della lente sinistra degli occhiali e sua inclinazione (la destra è speculare). */
export const LENS = { x: 0.122, y: 0.09, z: 0.262, rx: 0.1, ry: 0.3 };

/** Travestimento svelato: occhiali neri spessi e sopracciglia. Il ghigno è a parte. */
export function glassesGeometry(): THREE.BufferGeometry {
  const FRAME = 0x17171b;
  const top = new THREE.Color(0x0c0d11);
  const low = new THREE.Color(0x59606e);
  const c = new THREE.Color();
  // Profilo da interno a esterno: più largo e alto verso la tempia.
  const outline: [number, number][] = [
    [-0.1, 0.03], [-0.085, 0.058], [0.1, 0.074], [0.128, 0.058], [0.112, -0.03], [0.078, -0.072], [-0.03, -0.076], [-0.082, -0.05],
  ];
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const place = (geo: THREE.BufferGeometry) => parts.push(at(geo, sx * LENS.x, LENS.y, LENS.z, LENS.rx, sx * LENS.ry, 0));
    // Angoli smussati: una curva attorno a ogni vertice del profilo.
    const shape = (k: number) => {
      const p = outline.map(([x, y]) => new THREE.Vector2(x * k * sx, y * k));
      const sh = new THREE.Shape();
      p.forEach((v, i) => {
        const from = v.clone().lerp(p[(i + p.length - 1) % p.length], 0.35);
        const to = v.clone().lerp(p[(i + 1) % p.length], 0.35);
        if (i === 0) sh.moveTo(from.x, from.y);
        else sh.lineTo(from.x, from.y);
        sh.quadraticCurveTo(v.x, v.y, to.x, to.y);
      });
      return sh;
    };
    place(paint(new THREE.ExtrudeGeometry(shape(1), { depth: 0.034, bevelEnabled: false, curveSegments: 3 }), FRAME));
    place(shade(new THREE.ExtrudeGeometry(shape(0.8), { depth: 0.038, bevelEnabled: false, curveSegments: 3 }), (_x, y) => c.copy(low).lerp(top, THREE.MathUtils.smoothstep(y, -0.06, 0.03))));
    for (const [x, w] of [[-0.02, 0.016], [0.012, 0.007]]) {
      place(paint(at(new THREE.BoxGeometry(w, 0.085, 0.002), x, 0, 0.0385, 0, 0, -0.45), 0x8b93a3));
    }
    // stanghette
    parts.push(paint(at(new THREE.BoxGeometry(0.02, 0.034, 0.27), sx * 0.232, 0.125, 0.1, 0, sx * 0.08), FRAME));
    // sopracciglia
    parts.push(paint(at(new THREE.BoxGeometry(0.13, 0.024, 0.03), sx * 0.115, 0.19, 0.285, 0, sx * 0.3, sx * 0.22), 0x2c2626));
  }
  parts.push(paint(at(new THREE.BoxGeometry(0.07, 0.026, 0.03), 0, 0.115, 0.302), FRAME));
  return merge(parts);
}

/** Auricolare con il filo a spirale, sull'orecchio sinistro (la pistola sta a destra). Il filo finisce nella lana del collo. */
export function earpieceGeometry(): THREE.BufferGeometry {
  const BLACK = 0x141417;
  const EAR = new THREE.Vector3(0.275, 0.05, 0.075);
  // Linea centrale: scende dall'orecchio e rientra dietro la guancia.
  const line = new THREE.CatmullRomCurve3([
    EAR.clone(), new THREE.Vector3(0.292, -0.03, 0.095), new THREE.Vector3(0.305, -0.15, 0.07), new THREE.Vector3(0.3, -0.28, 0.02), new THREE.Vector3(0.24, -0.38, -0.04),
  ]);
  const TURNS = 7;
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= TURNS * 8; i++) {
    const t = i / (TURNS * 8);
    const r = 0.026 * THREE.MathUtils.smoothstep(t, 0.12, 0.28);
    const a = t * TURNS * Math.PI * 2;
    points.push(line.getPoint(t).add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)));
  }
  return share(merge([
    ball(BLACK, EAR.x, EAR.y, EAR.z, 0.046, 0.046, 0.036, 2),
    ball(0x4a4d57, EAR.x, EAR.y + 0.004, EAR.z + 0.026, 0.024, 0.024, 0.016, 1),
    paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), TURNS * 10, 0.0095, 5), BLACK),
  ]));
}

/** Ghigno storto dell'agente svelato, steso sulla superficie del muso. Da morto lo perde. */
export function grinGeometry(): THREE.BufferGeometry {
  const snout = new THREE.Mesh(at(loft(SNOUT, 16, solid(MUZZLE)), 0, 0, 0, SNOUT_TILT));
  const ray = new THREE.Raycaster();
  const place = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(MOUTH.tilt, 0, 0.2)).setPosition(0, MOUTH.y - 0.005, MOUTH.z);
  const inward = new THREE.Vector3(0, 0, -1).transformDirection(place);
  const from = new THREE.Vector3();
  /** Mezzaluna larga `w` per lato, sollevata di `lift` dalla pelle. */
  const smile = (w: number, up: number, down: number, lift: number, color: number) => {
    // Fitta anche all'interno: una sagoma con i soli bordi taglierebbe dentro il muso o ne resterebbe staccata.
    const g = new THREE.PlaneGeometry(2, 1, 24, 6);
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i);
      const bend = 1 - u * u;
      const top = up - bend * up * 0.95;
      const bottom = up - (bend * (up + down)) / 2;
      from.set(u * w, THREE.MathUtils.lerp(bottom, top, pos.getY(i) + 0.5), 0.3).applyMatrix4(place);
      ray.set(from, inward);
      const hit = ray.intersectObject(snout)[0];
      from.copy(hit.point).addScaledVector(hit.face!.normal, lift);
      pos.setXYZ(i, from.x, from.y, from.z);
    }
    // Normali verso la luce: i denti restano bianchi anche sotto il muso.
    const nor = g.getAttribute('normal');
    for (let i = 0; i < nor.count; i++) nor.setXYZ(i, 0, 0.8, 0.6);
    return paint(g, color);
  };
  return merge([smile(0.12, 0.048, 0.135, 0.004, 0x2b1c1e), smile(0.098, 0.032, 0.102, 0.009, 0xfffaf0)]);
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
  const g = new THREE.RingGeometry(0.001, 0.72, 26, 5);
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

/** La stessa lana con chiazze di fumo, dappertutto: da morte le pecore stanno a pancia in su. */
export function sootyGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = geo.clone();
  const pos = out.getAttribute('position');
  const col = out.getAttribute('color');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const blot = Math.sin(x * 6.1 + z * 2.3) + Math.sin(z * 5.3 - y * 4.1 + 1.7) + Math.sin(y * 6.7 + x * 3.1 + 0.6);
    const k = 1 - 0.68 * THREE.MathUtils.smoothstep(blot, -0.2, 1.3);
    col.setXYZ(i, col.getX(i) * k, col.getY(i) * k * 0.98, col.getZ(i) * k * 0.95);
  }
  return out;
}

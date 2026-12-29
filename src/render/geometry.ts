import * as THREE from 'three';
import { inSun } from './sunShadow';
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
  // Se anche un solo pezzo dice di che cosa è fatto (`skin` in surface.ts), lo devono dire tutti.
  if (geos.some((g) => g.userData.skin !== undefined || g.getAttribute('skin'))) {
    for (const g of geos) {
      if (g.getAttribute('skin')) continue;
      g.setAttribute('skin', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill((g.userData.skin as number | undefined) ?? 0), 1));
    }
  }
  const g = mergeGeometries(geos, false);
  if (!g) throw new Error('merge fallito');
  g.computeBoundingSphere();
  return g;
}

export const flatMat = (opts: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...opts });

// ------------------------------------------------------------ pecora

type ColorFn = (x: number, y: number, z: number) => THREE.Color;

/** Come `flatMat`, ma con le normali della geometria: forme tonde e morbide. */
export const softMat = (opts: THREE.MeshLambertMaterialParameters = {}) =>
  inSun(new THREE.MeshLambertMaterial({ vertexColors: true, ...opts }));

/** Colora ogni vertice in base alla posizione e prepara la geometria per il merge. */
export function shade(geo: THREE.BufferGeometry, fn: ColorFn): THREE.BufferGeometry {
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
export function smoothSphere(detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  return m;
}

/** Sezione di un solido lungo Z: posizione, centro in Y, semiassi. */
export type Section = [z: number, cy: number, rx: number, ry: number];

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

/** Mezzo paio di forbici da tosatore: lama lungo +Z e manico, con il perno nell'origine. L'altra metà è la stessa, specchiata. */
export function shearsGeometry(): THREE.BufferGeometry {
  return merge([
    paint(at(new THREE.ConeGeometry(0.05, 0.4, 4), 0.014, 0, 0.24, Math.PI / 2, 0, 0, 1, 1, 0.3), 0xc9d2dc, 0.02, 1),
    paint(at(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 6), -0.02, 0, -0.03, Math.PI / 2, 0.35), 0x8d97a3),
    paint(at(new THREE.TorusGeometry(0.058, 0.019, 5, 14), -0.05, 0, -0.14, Math.PI / 2), 0xe0402f),
  ]);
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


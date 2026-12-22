import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

const WOOL = 0xf6eedd;
const FACE = 0x3b3030;

export function sheepBodyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const puffs: [number, number, number, number][] = [
    [0, 0.78, 0, 0.42], [0.22, 0.8, 0.28, 0.3], [-0.22, 0.8, 0.28, 0.3], [0.22, 0.8, -0.28, 0.3],
    [-0.22, 0.8, -0.28, 0.3], [0, 0.98, 0.15, 0.3], [0, 0.98, -0.2, 0.3], [0, 0.78, 0.42, 0.3],
    [0, 0.8, -0.45, 0.28], [0.28, 0.66, 0, 0.28], [-0.28, 0.66, 0, 0.28],
  ];
  puffs.forEach(([x, y, z, r], i) => parts.push(paint(at(new THREE.IcosahedronGeometry(r, 0), x, y, z, i, i * 2, 0), WOOL, 0.07, i + 3)));
  // coda
  parts.push(paint(at(new THREE.IcosahedronGeometry(0.11, 0), 0, 0.85, -0.66), WOOL, 0.05, 99));
  return merge(parts);
}

export function sheepHeadGeometry(): THREE.BufferGeometry {
  // Pivot al collo: la testa sporge in avanti (+Z).
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(at(new THREE.BoxGeometry(0.28, 0.3, 0.36), 0, 0, 0.2), FACE, 0.04, 5));
  parts.push(paint(at(new THREE.BoxGeometry(0.2, 0.16, 0.12), 0, -0.06, 0.4), 0x4a3c3a, 0.03, 6));
  // orecchie
  parts.push(paint(at(new THREE.BoxGeometry(0.22, 0.07, 0.1), 0.22, 0.08, 0.12, 0, 0, -0.4), FACE, 0, 7));
  parts.push(paint(at(new THREE.BoxGeometry(0.22, 0.07, 0.1), -0.22, 0.08, 0.12, 0, 0, 0.4), FACE, 0, 8));
  // ciuffo di lana
  parts.push(paint(at(new THREE.IcosahedronGeometry(0.15, 0), 0, 0.17, 0.12), WOOL, 0.05, 9));
  // occhi
  for (const sx of [-1, 1]) {
    parts.push(paint(at(new THREE.BoxGeometry(0.07, 0.08, 0.03), sx * 0.09, 0.05, 0.385), 0xffffff, 0, 10));
    parts.push(paint(at(new THREE.BoxGeometry(0.035, 0.045, 0.02), sx * 0.09, 0.045, 0.4), 0x111111, 0, 11));
  }
  return merge(parts);
}

export function sheepLegGeometry(): THREE.BufferGeometry {
  // Pivot in alto: la gamba scende verso -Y.
  const g = paint(at(new THREE.BoxGeometry(0.11, 0.5, 0.11), 0, -0.25, 0), FACE, 0.03, 12);
  const hoof = paint(at(new THREE.BoxGeometry(0.13, 0.07, 0.13), 0, -0.47, 0.01), 0x1d1717, 0, 13);
  return merge([g, hoof]);
}

export function glassesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) parts.push(paint(at(new THREE.BoxGeometry(0.13, 0.08, 0.03), sx * 0.085, 0.055, 0.41), 0x101015, 0, 1));
  parts.push(paint(at(new THREE.BoxGeometry(0.05, 0.02, 0.02), 0, 0.07, 0.41), 0x101015, 0, 2));
  for (const sx of [-1, 1]) parts.push(paint(at(new THREE.BoxGeometry(0.02, 0.02, 0.24), sx * 0.15, 0.06, 0.29), 0x101015, 0, 3));
  // riflesso
  parts.push(paint(at(new THREE.BoxGeometry(0.04, 0.015, 0.01), -0.11, 0.075, 0.428), 0x9fd2ff, 0, 4));
  return merge(parts);
}

export function gunGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(at(new THREE.BoxGeometry(0.08, 0.1, 0.32), 0, 0, 0.12), 0x2b2f36, 0.03, 1));
  parts.push(paint(at(new THREE.BoxGeometry(0.07, 0.16, 0.08), 0, -0.1, 0.0, -0.3), 0x5a3b26, 0.03, 2));
  parts.push(paint(at(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 6), 0, 0.01, 0.36, Math.PI / 2), 0x1a1c20, 0, 3));
  return merge(parts);
}

export function shadowGeometry(): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(0.6, 10);
  g.rotateX(-Math.PI / 2);
  g.scale(1, 1, 1.35);
  return g;
}

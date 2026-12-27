import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { at } from './geometry';

/**
 * Forme morbide dello scenario, nello stesso stile delle pecore: spigoli arrotondati,
 * normali continue e ombre dipinte nelle fessure. Tutto nei vertici: niente texture né luci in più.
 */

type Geo = THREE.BufferGeometry;

/** Macchie morbide nello spazio, da -1 a 1. */
export function blotch(x: number, y: number, z: number): number {
  return (Math.sin(x * 1.7 + Math.sin(z * 1.3 + y) * 1.4) + Math.sin(z * 2.1 - y * 1.9 + Math.sin(x * 1.1) * 1.7) + Math.sin(y * 2.7 + x * 0.9 - z * 0.7)) / 3;
}

/**
 * Colora ogni vertice secondo la posizione. Il risultato è pronto per `merge` e ha sempre un indice:
 * i vertici in comune si calcolano una volta sola, e su un telefono conta.
 */
export function dye(geo: Geo, fn: (x: number, y: number, z: number, out: THREE.Color) => void): Geo {
  const g = geo;
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  if (!g.index) g.setIndex(Array.from({ length: pos.count }, (_, i) => i));
  const arr = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), c);
    c.toArray(arr, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Come `paint`, ma le variazioni sfumano da un vertice all'altro; `seed` cambia un po' anche il tono di tutto il pezzo. */
export function tint(geo: Geo, color: THREE.ColorRepresentation, jitter = 0, seed = 1): Geo {
  const base = new THREE.Color(color);
  const whole = 1 + Math.sin(seed * 12.9898) * jitter * 1.4;
  return dye(geo, (x, y, z, c) => c.copy(base).multiplyScalar(whole + blotch(x * 3 + seed, y * 3, z * 3) * jitter * 1.6));
}

/** Più scuro vicino a terra, dove l'oggetto tocca l'erba. */
export function ground(geos: Geo[], height = 0.7, dark = 0.62): Geo[] {
  for (const g of geos) {
    const pos = g.getAttribute('position');
    const col = g.getAttribute('color');
    for (let i = 0; i < pos.count; i++) {
      const k = THREE.MathUtils.lerp(dark, 1, THREE.MathUtils.smoothstep(pos.getY(i), 0, height));
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
    }
  }
  return geos;
}

/** Triangoli della scatola smussata: 6 facce, 12 spigoli, 8 angoli. Il vertice è angolo·3 + asse della faccia. */
const BOX_INDEX = (() => {
  const out: number[] = [];
  const bit = (c: number, a: number) => (c >> a) & 1;
  const quad = (q: number[]) => out.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  for (let a = 0; a < 3; a++) {
    const [b, c] = [(a + 1) % 3, (a + 2) % 3];
    for (const s of [0, 1]) {
      const v = (i: number, j: number) => ((s << a) | (i << b) | (j << c)) * 3 + a;
      quad([v(0, 0), v(1, 0), v(1, 1), v(0, 1)]);
      for (const t of [0, 1]) {
        const e = (i: number, axis: number) => ((i << a) | (s << b) | (t << c)) * 3 + axis;
        quad([e(0, b), e(1, b), e(1, c), e(0, c)]);
      }
    }
  }
  for (let c = 0; c < 8; c++) out.push(c * 3, c * 3 + 1, c * 3 + 2);
  // Tutte le facce guardano in fuori.
  const at = (i: number) => new THREE.Vector3(...[0, 1, 2].map((a) => (bit(Math.floor(i / 3), a) ? 1 : -1) * (i % 3 === a ? 1 : 0.6)) as [number, number, number]);
  for (let i = 0; i < out.length; i += 3) {
    const [p, q, r] = [at(out[i]), at(out[i + 1]), at(out[i + 2])];
    if (q.clone().sub(p).cross(r.clone().sub(p)).dot(p.clone().add(q).add(r)) < 0) [out[i + 1], out[i + 2]] = [out[i + 2], out[i + 1]];
  }
  return out;
})();

/** Scatola con gli spigoli smussati: le normali delle facce sfumano sullo smusso, che così sembra tondo. */
export function box(w: number, h: number, d: number, r = 0.07): Geo {
  const half = [w / 2, h / 2, d / 2];
  const cut = Math.min(r, Math.min(w, h, d) * 0.42);
  const pos: number[] = [];
  const nor: number[] = [];
  for (let c = 0; c < 8; c++) {
    for (let face = 0; face < 3; face++) {
      for (let a = 0; a < 3; a++) {
        const s = (c >> a) & 1 ? 1 : -1;
        pos.push(s * (half[a] - (a === face ? 0 : cut)));
        nor.push(a === face ? s : 0);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(BOX_INDEX);
  return g;
}

/** Solido di rotazione attorno a Y. `wobble` sposta il raggio secondo angolo e altezza. */
export function turned(profile: readonly (readonly [r: number, y: number])[], sides: number, wobble?: (a: number, row: number) => { r: number; y: number }): Geo {
  const pos: number[] = [];
  const index: number[] = [];
  profile.forEach(([r, y], row) => {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const w = wobble?.(a, row) ?? { r: 1, y: 0 };
      pos.push(Math.sin(a) * r * w.r, y + w.y, Math.cos(a) * r * w.r);
      if (row === 0) continue;
      const j = (i + 1) % sides;
      const [p, q, s, t] = [(row - 1) * sides + i, (row - 1) * sides + j, row * sides + i, row * sides + j];
      index.push(p, q, t, p, t, s);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Sfera ammaccata, per sassi e mucchi. */
export function lump(seed: number, detail = 3, dent = 0.16): Geo {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const m = mergeVertices(g, 1e-4);
  const pos = m.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const k = 1 + blotch(x * 1.6 + seed, y * 1.6, z * 1.6 - seed) * dent;
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  m.computeVertexNormals();
  return m;
}

/** Un batuffolo di foglie di raggio 1: posizione, normale e quanto ogni punto è esposto (0 nelle fessure). */
interface Puff {
  geo: Geo;
  open: Float32Array;
}
const puffs = new Map<string, Puff>();

/** Involucro di tante sferette su una sfera, come la lana. Se ne calcolano poche e si riusano girate. */
function puff(kind: number, detail: number): Puff {
  const key = `${kind}/${detail}`;
  const known = puffs.get(key);
  if (known) return known;
  const curls = 25 + kind * 2;
  const r = 0.34;
  const centers = Array.from({ length: curls }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / curls;
    const ring = Math.sqrt(1 - y * y);
    const a = i * 2.39996 + Math.sin(i * 7.3 + kind) * 0.3;
    return new THREE.Vector3(Math.cos(a) * ring, y, Math.sin(a) * ring).multiplyScalar(1 - r - Math.max(0, Math.sin(i * 5.1 + kind)) * 0.07);
  });
  const ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('uv');
  const src = mergeVertices(ico, 1e-4);
  const pos = src.getAttribute('position');
  const nor = src.getAttribute('normal');
  const open = new Float32Array(pos.count);
  const n = new THREE.Vector3();
  const best = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(pos, i).normalize();
    let far = 0;
    for (const c of centers) {
      const along = c.dot(n);
      const inside = r * r - (c.lengthSq() - along * along);
      if (inside <= 0) continue;
      const t = along + Math.sqrt(inside);
      if (t > far) {
        far = t;
        best.copy(c);
      }
    }
    open[i] = THREE.MathUtils.smoothstep(far, 0.84, 0.985);
    pos.setXYZ(i, n.x * far, n.y * far, n.z * far);
    best.set(n.x * far - best.x, n.y * far - best.y, n.z * far - best.z).normalize();
    nor.setXYZ(i, best.x, best.y, best.z);
  }
  const made = { geo: src, open };
  puffs.set(key, made);
  return made;
}

/** Chioma tonda di raggio `r`: chiara in cima e sulle punte, scura sotto e nelle fessure. */
export function foliage(r: number, kind: number, detail: number, light: number, deep: number, yaw: number): Geo {
  const { geo, open } = puff(kind % 3, detail);
  const g = at(geo.clone(), 0, 0, 0, 0, yaw, 0, r, r, r);
  const a = new THREE.Color(deep);
  const b = new THREE.Color(light);
  let i = 0;
  return dye(g, (_x, y, _z, c) => c.copy(a).lerp(b, THREE.MathUtils.clamp((0.08 + open[i++] * 0.92) * (0.66 + (y / r) * 0.4), 0, 1)));
}

/** Un palco di abete: orlo a festoni che pende, chiaro sulle punte e scuro sotto il palco di sopra. */
export function bough(r: number, h: number, light: number, deep: number, sides: number, phase: number): Geo {
  const lobes = 7;
  const rows = [[0.04, 1], [0.3, 0.74], [0.58, 0.46], [0.84, 0.19], [1, 0.03], [0.88, 0.0], [0.02, 0.24]] as const;
  const g = turned(rows.slice().reverse().map(([x, y]) => [x * r, y * h] as const), sides, (a, i) => {
    // Le righe sono dal basso: l'orlo è il più mosso, la punta non si muove.
    const edge = [0, 0.9, 1, 0.75, 0.35, 0.1, 0][i];
    const wave = Math.abs(Math.sin((a * lobes) / 2 + phase));
    return { r: 1 - (1 - wave) * 0.2 * edge, y: (1 - wave) * 0.09 * h * edge };
  });
  const a = new THREE.Color(deep);
  const b = new THREE.Color(light);
  return dye(g, (x, y, z, c) => {
    const d = Math.hypot(x, z) / r;
    const under = y < 0.25 * h && d < 0.5 ? 0 : 1;
    c.copy(a).lerp(b, under * THREE.MathUtils.smoothstep(d, 0.2, 0.98) * 0.9 + 0.05);
  });
}

/** Fili di paglia che spuntano: `spot` dice da dove e verso dove. */
export function straws(n: number, length: number, R: () => number, spot: (i: number) => { p: THREE.Vector3; dir: THREE.Vector3 }): Geo {
  const pos: number[] = [];
  const side = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const { p, dir } = spot(i);
    dir.x += (R() - 0.5) * 1.1;
    dir.y += (R() - 0.5) * 1.1;
    dir.z += (R() - 0.5) * 1.1;
    dir.normalize().multiplyScalar(length * (0.5 + R() * 0.7));
    side.set(-dir.z, 0.3 * length, dir.x).normalize().multiplyScalar(0.016);
    const [a, b, c] = [p.clone().add(side), p.clone().sub(side), p.clone().add(dir)];
    // Due facce: il materiale mostra solo il davanti.
    for (const v of [a, b, c, b, a, c]) pos.push(v.x, v.y, v.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return tint(g, 0xf0d478, 0.1, n);
}

/**
 * Pecora di prova nello stile delle figure del tutorial: batuffoli distinti con le ombre nelle fessure, superficie di
 * feltro, muso largo con occhi grandi. Perni e misure sono quelli di `geometry.ts`, così le parti si scambiano.
 */
import * as THREE from 'three';
import { at, ball, loft, merge, share, softMat, solid } from './geometry';

const WOOL = new THREE.Color(0xfcfdff);
/** Fondo delle fessure tra i batuffoli: caldo, come se la luce passasse nella lana. */
const CREASE = new THREE.Color(0xa08e88);
const SKIN = new THREE.Color(0x625653);
const SKIN_DEEP = new THREE.Color(0x423835);
const EAR_PINK = new THREE.Color(0xc98079);
const DARK = 0x1a1413;
const HOOF = 0x352e2d;

const { smoothstep, clamp } = THREE.MathUtils;

interface Puff { c: THREE.Vector3; r: number }

/** Colora i vertici secondo la posizione. */
function tone(g: THREE.BufferGeometry, fn: (p: THREE.Vector3, c: THREE.Color) => void): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(p.fromBufferAttribute(pos, i), c);
    c.toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Batuffoli su un ellissoide, di grandezza diversa: si respingono finché coprono tutto, senza file né varchi. */
function scatter(rx: number, ry: number, rz: number, count: number, spread: number, seed: number): Puff[] {
  const mean = Math.cbrt(rx * ry * rz);
  const k = spread * Math.sqrt((4 * Math.PI) / count);
  const puff = (mean * k) / (1 + k);
  const axes = new THREE.Vector3(rx - puff, ry - puff, rz - puff);
  const dirs: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - (2 * (i + 0.5)) / count;
    const ring = Math.sqrt(1 - y * y);
    const a = i * 2.39996 + Math.sin(i * 7.3 + seed) * 0.5;
    dirs.push(new THREE.Vector3(Math.cos(a) * ring, y + Math.sin(i * 3.1 + seed) * 0.12, Math.sin(a) * ring).normalize());
  }
  const spots = dirs.map((d) => d.clone().multiply(axes));
  const reach = puff * 2.6;
  const push = new THREE.Vector3();
  const gap = new THREE.Vector3();
  for (let step = 0; step < 60; step++) {
    spots.forEach((p, i) => {
      push.set(0, 0, 0);
      spots.forEach((q, j) => {
        const d = i === j ? reach : gap.subVectors(p, q).length();
        if (d < reach) push.addScaledVector(gap, ((reach - d) / reach) ** 2 / Math.max(d, 1e-4));
      });
      p.addScaledVector(push, puff * 0.35);
      // Di nuovo sull'ellissoide.
      p.multiplyScalar(1 / Math.hypot(p.x / axes.x, p.y / axes.y, p.z / axes.z));
    });
  }
  return spots.map((c, i) => ({ c, r: puff * (1 + Math.sin(i * 5.7 + seed * 3) * 0.11) }));
}

/**
 * Sfere vere, tagliate dove entrano l'una nell'altra: le fessure restano nette, come tra batuffoli di feltro.
 * Vicino a un altro batuffolo il colore scurisce.
 */
function puffs(balls: Puff[], detail: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const unit = new THREE.IcosahedronGeometry(1, detail).getAttribute('position');
  const p = [0, 1, 2].map(() => new THREE.Vector3());
  const n = [0, 1, 2].map(() => new THREE.Vector3());
  const c = new THREE.Color();
  for (const b of balls) {
    const near = balls.filter((o) => o !== b && o.c.distanceTo(b.c) < o.r + b.r + 0.12);
    for (let i = 0; i < unit.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        n[k].fromBufferAttribute(unit, i + k);
        p[k].copy(n[k]).multiplyScalar(b.r).add(b.c);
      }
      if (near.some((o) => p.every((v) => v.distanceTo(o.c) < o.r))) continue;
      for (let k = 0; k < 3; k++) {
        let open = 1;
        for (const o of near) open *= 0.42 + 0.58 * smoothstep(p[k].distanceTo(o.c) - o.r, -0.012, b.r * 0.42);
        c.copy(CREASE).lerp(WOOL, clamp(open, 0, 1));
        pos.push(...p[k].toArray());
        nor.push(...n[k].toArray());
        col.push(...c.toArray());
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

const move = (balls: Puff[], x: number, y: number, z: number): Puff[] => balls.map((b) => ({ c: b.c.clone().add(new THREE.Vector3(x, y, z)), r: b.r }));

/** `detail`: 4 da vicino, 1 da lontano. */
export function feltBody(detail: number): THREE.BufferGeometry {
  const body = move(scatter(0.67, 0.61, 0.77, 84, 0.8, 1), 0, 0.84, -0.04);
  const tail = move(scatter(0.17, 0.18, 0.15, 11, 0.8, 2), 0, 1.0, -0.79);
  // Un nucleo scuro chiude i pochi varchi tra un batuffolo e l'altro.
  const core = tone(ball(0, 0, 0.84, -0.04, 0.54, 0.48, 0.64, 2), (_p, c) => c.copy(CREASE));
  const g = merge([puffs([...body, ...tail], detail), core]);
  // Sotto la pancia arriva meno luce, e quella che arriva è riflessa dal prato.
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  for (let i = 0; i < pos.count; i++) {
    const k = 0.62 + 0.38 * smoothstep(pos.getY(i), 0.25, 0.8);
    col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k * 0.97);
  }
  return share(g);
}

export function feltNeck(): THREE.BufferGeometry {
  return share(puffs([...move(scatter(0.3, 0.3, 0.36, 14, 0.74, 3), 0, 0, 0.1), ...move(scatter(0.25, 0.25, 0.4, 13, 0.74, 4), 0, 0, 0.62)], 3));
}

/** Cuffia: una fila di batuffoli grossi sulla fronte e altri dietro. */
export function feltCap(): THREE.BufferGeometry {
  const balls: Puff[] = [];
  const row = (n: number, rx: number, rz: number, y: number, z: number, r: number, from: number, to: number, seed: number) => {
    for (let i = 0; i < n; i++) {
      const a = from + ((to - from) * i) / Math.max(1, n - 1);
      balls.push({ c: new THREE.Vector3(Math.sin(a) * rx, y + Math.sin(i * 4.1 + seed) * 0.012, z + Math.cos(a) * rz), r: r * (1 + Math.sin(i * 5.3 + seed) * 0.12) });
    }
  };
  row(7, 0.205, 0.175, 0.237, 0.012, 0.084, -1.8, 1.8, 1);
  row(6, 0.155, 0.135, 0.312, -0.01, 0.092, -2.0, 2.0, 2.4);
  row(5, 0.19, 0.16, 0.2, -0.04, 0.09, 2.0, 4.28, 0.7);
  row(3, 0.06, 0.06, 0.345, -0.01, 0.085, 0.3, 4.6, 1.9);
  return share(puffs(balls, 4).scale(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE));
}

/** Muso prima dell'inclinazione: fronte larga, punta piena e tonda. [z, centro y, semiassi] */
const FACE: [number, number, number, number][] = [
  [-0.15, 0.03, 0.05, 0.05], [-0.12, 0.03, 0.13, 0.12], [-0.05, 0.035, 0.205, 0.18], [0.05, 0.04, 0.24, 0.215], [0.15, 0.03, 0.235, 0.205], [0.25, 0.01, 0.208, 0.172],
  [0.34, 0, 0.183, 0.155], [0.42, -0.002, 0.172, 0.146], [0.49, -0.004, 0.153, 0.13], [0.54, -0.006, 0.115, 0.098], [0.567, -0.008, 0.065, 0.055], [0.575, -0.008, 0.02, 0.018],
];
export const FACE_TILT = 0.5;
/** Testa più grande di quella di prima, come nelle figure. */
const HEAD_SIZE = 1.13;
export const FELT_EYE = { x: 0.124, y: 0.04, z: 0.262, r: 0.112 };

/** Le sezioni con le intermedie, così il profilo è una curva. */
function smoothFace(): [number, number, number, number][] {
  const curve = (k: number) => new THREE.CatmullRomCurve3(FACE.map((s, i) => new THREE.Vector3(i, s[k], 0)));
  const [z, y, rx, ry] = [0, 1, 2, 3].map(curve);
  const n = 34;
  return Array.from({ length: n + 1 }, (_, i) => [z, y, rx, ry].map((c) => c.getPoint(i / n).y) as [number, number, number, number]);
}

function faceSurface(): THREE.BufferGeometry {
  const c = new THREE.Color();
  return at(loft(smoothFace(), 30, (_x, y, z) => c.copy(SKIN_DEEP).lerp(SKIN, clamp(0.5 + smoothstep(y, -0.2, 0.08) * 0.5 + smoothstep(z, 0.3, 0.5) * 0.12, 0, 1))), 0, 0, 0, FACE_TILT);
}

/** Tratto scuro steso sulla pelle, dai punti (x, y) visti di fronte lungo `dir`. */
function stroke(face: THREE.Mesh, points: [number, number][], thick: (t: number) => number, dir: THREE.Vector3, sink = 0.35): THREE.BufferGeometry {
  const ray = new THREE.Raycaster();
  const right = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3().crossVectors(dir, right).negate();
  const flat = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const path: THREE.Vector3[] = [];
  for (let i = 0; i <= 28; i++) {
    const q = flat.getPoint(i / 28);
    const from = new THREE.Vector3().addScaledVector(right, q.x).addScaledVector(up, q.y).addScaledVector(dir, -2);
    ray.set(from, dir);
    const hit = ray.intersectObject(face)[0];
    if (hit) path.push(hit.point.addScaledVector(hit.face!.normal, thick(i / 28) * (1 - 2 * sink)));
  }
  const curve = new THREE.CatmullRomCurve3(path);
  const g = new THREE.TubeGeometry(curve, 40, 1, 7);
  const pos = g.getAttribute('position');
  const mid = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= 40; i++) {
    curve.getPointAt(i / 40, mid);
    for (let k = 0; k <= 7; k++) {
      const j = i * 8 + k;
      v.fromBufferAttribute(pos, j).sub(mid).multiplyScalar(thick(i / 40)).add(mid);
      pos.setXYZ(j, v.x, v.y, v.z);
    }
  }
  g.deleteAttribute('uv');
  return tone(g, (_p, c) => c.set(DARK)).toNonIndexed();
}

/** Orecchio a foglia, concavo, con il bordo spesso e l'interno rosa. Disteso lungo +Z, l'interno guarda +Y. */
function ear(sx: number): THREE.BufferGeometry {
  const LONG = 0.34;
  const wide = (t: number) => 0.022 + 0.088 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(t, 0.8) * 0.94 + 0.04)), 0.75);
  const leaf = (k: number, lift: number, thick: number, colour: THREE.Color) => {
    const g = new THREE.SphereGeometry(1, 20, 24);
    g.deleteAttribute('uv');
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) + 1) / 2;
      const ring = Math.sqrt(Math.max(1e-6, 1 - pos.getY(i) ** 2));
      const u = pos.getX(i) / ring;
      const w = wide(t) * k * Math.min(1, ring * 1.7);
      const x = u * w;
      // Bordi rialzati e punta che ricade.
      const cup = (x * x) / 0.1 * 0.62;
      pos.setXYZ(i, x, lift + cup + pos.getZ(i) * thick - t * t * 0.05, (t - 0.5) * LONG * (0.35 + 0.65 * k) + LONG / 2);
    }
    g.computeVertexNormals();
    return tone(g, (p, c) => c.copy(colour).multiplyScalar(0.72 + 0.28 * smoothstep(p.z, 0, 0.14))).toNonIndexed();
  };
  const g = merge([leaf(1, 0, 0.021, SKIN), leaf(0.72, 0.016, 0.012, EAR_PINK)]);
  at(g, 0, 0, 0, 0, 0, sx * 1.0);
  at(g, 0, 0, 0, 0, (sx * Math.PI) / 2, 0);
  return at(g, sx * 0.2, 0.14, 0.06, 0, sx * 0.12, sx * -0.3);
}

export function feltHead(): THREE.BufferGeometry {
  const surface = faceSurface();
  const mesh = new THREE.Mesh(surface);
  mesh.material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const parts = [surface.clone(), ear(1), ear(-1)];
  // Il muso si guarda da davanti e un po' da sopra.
  const front = new THREE.Vector3(0, -0.2, -0.98).normalize();
  // Sorriso: sale ai lati e finisce in una fossetta.
  parts.push(stroke(mesh, [[-0.158, -0.262], [-0.153, -0.3], [-0.118, -0.358], [-0.055, -0.392], [0.03, -0.394], [0.105, -0.36], [0.148, -0.295], [0.156, -0.245]], (t) => 0.003 + 0.003 * Math.sin(Math.PI * t), front));
  // Sopracciglia sottili.
  for (const sx of [-1, 1]) parts.push(stroke(mesh, [[sx * 0.075, 0.122], [sx * 0.12, 0.137], [sx * 0.165, 0.116]], (t) => 0.005 + 0.008 * Math.sin(Math.PI * t), front, 0.1));
  // Narici a virgola.
  for (const sx of [-1, 1]) parts.push(stroke(mesh, [[sx * 0.03, -0.29], [sx * 0.046, -0.268], [sx * 0.068, -0.256]], (t) => 0.006 + 0.0085 * Math.sin(Math.PI * Math.min(1, t * 1.15)), front, 0.42));
  for (const g of parts) g.scale(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE);
  // Orlo scuro attorno agli occhi.
  for (const sx of [-1, 1]) parts.push(ball(0x2c2321, sx * (FELT_EYE.x + 0.001), FELT_EYE.y - 0.002, FELT_EYE.z - 0.02, FELT_EYE.r * 1.045, FELT_EYE.r * 1.06, FELT_EYE.r, 5));
  return share(merge(parts));
}

export function feltEye(): THREE.BufferGeometry {
  return share(ball(0xffffff, 0, 0, 0, FELT_EYE.r, FELT_EYE.r, FELT_EYE.r, 6));
}

/** Pupilla grande, con due riflessi. */
export function feltPupil(): THREE.BufferGeometry {
  const r = FELT_EYE.r;
  return share(merge([
    ball(0x0b0909, 0, 0, r * 0.905, 0.042, 0.049, 0.02, 4),
    ball(0xffffff, 0.017, 0.021, r * 1.065, 0.0135, 0.0145, 0.005, 2),
    ball(0xb9b4c4, -0.015, -0.02, r * 1.06, 0.006, 0.0065, 0.004, 1),
  ]));
}

export function feltLid(): THREE.BufferGeometry {
  const r = FELT_EYE.r * 1.06;
  const skin = solid(0x544946);
  const g = new THREE.SphereGeometry(r, 26, 9, 0, Math.PI * 2, 0, Math.PI / 2);
  g.deleteAttribute('uv');
  const edge = new THREE.TorusGeometry(r * 0.99, 0.0055, 6, 26).rotateX(Math.PI / 2);
  edge.deleteAttribute('uv');
  return share(merge([tone(g, (_p, c) => c.copy(skin(0, 0, 0))), tone(edge, (_p, c) => c.set(0x33271f))].map((x) => x.toNonIndexed())));
}

export function feltLeg(): THREE.BufferGeometry {
  const c = new THREE.Color();
  const leg = loft([
    [0.0, 0, 0.092, 0.096], [0.12, 0, 0.09, 0.094], [0.25, 0, 0.086, 0.09], [0.36, 0, 0.085, 0.089], [0.405, 0, 0.088, 0.092], [0.415, 0, 0.08, 0.084],
  ], 20, (_x, _y, z) => c.copy(SKIN_DEEP).lerp(SKIN, 0.25 + 0.75 * smoothstep(z, 0.05, 0.3))).rotateX(Math.PI / 2);
  const parts = [leg];
  for (const sx of [-1, 1]) {
    parts.push(loft([[0.4, 0, 0.03, 0.07], [0.41, 0.002, 0.042, 0.086], [0.46, 0.012, 0.046, 0.098], [0.505, 0.02, 0.05, 0.108], [0.52, 0.02, 0.045, 0.1]], 16, solid(HOOF)).rotateX(Math.PI / 2).translate(sx * 0.047, 0, 0));
  }
  return share(merge(parts));
}

/**
 * Feltro: luce che avvolge le forme invece di spegnersi di colpo, fibre in rilievo e un orlo chiaro di peluria
 * controluce. `fuzz` è quanto si vedono le fibre, `soft` quanto la luce gira attorno. Tutto nello shader, senza texture.
 */
export function feltMat(opts: THREE.MeshLambertMaterialParameters, fuzz: number, soft: number, rim: number): THREE.MeshLambertMaterial {
  const mat = softMat(opts);
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFelt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFelt = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
varying vec3 vFelt;
float feltHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float feltNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(feltHash(i), feltHash(i + vec3(1,0,0)), f.x), mix(feltHash(i + vec3(0,1,0)), feltHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(feltHash(i + vec3(0,0,1)), feltHash(i + vec3(1,0,1)), f.x), mix(feltHash(i + vec3(0,1,1)), feltHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
/** Fibre: rumore stirato in direzioni che cambiano da un punto all'altro. */
float felt(vec3 p) {
  vec3 w = p * 9.0;
  vec3 q = p + 0.05 * vec3(feltNoise(w), feltNoise(w + 17.0), feltNoise(w + 41.0));
  return feltNoise(q * vec3(210.0, 90.0, 150.0)) * 0.5 + feltNoise(q.zxy * vec3(190.0, 80.0, 130.0)) * 0.5;
}`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
float fibre = felt(vFelt);
float feltNear = 1.0 - smoothstep(0.0025, 0.012, length(fwidth(vFelt)));
{
  vec3 dx = dFdx(-vViewPosition); vec3 dy = dFdy(-vViewPosition);
  float hx = dFdx(fibre); float hy = dFdy(fibre);
  vec3 r1 = cross(dy, normal); vec3 r2 = cross(normal, dx);
  float det = dot(dx, r1);
  normal = normalize(abs(det) * normal - sign(det) * (hx * r1 + hy * r2) * ${(fuzz * 0.0019).toFixed(5)} * feltNear);
}`)
      .replace('#include <opaque_fragment>', /* glsl */ `
outgoingLight *= 1.0 + (fibre - 0.5) * ${(fuzz * 0.16).toFixed(3)} * feltNear;
float feltRim = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 2.5);
outgoingLight += diffuseColor.rgb * feltRim * ${rim.toFixed(3)};
#include <opaque_fragment>`)
      .replace('#include <lights_lambert_pars_fragment>', THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
        'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
        `float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + ${soft.toFixed(2)} ) / ${(1 + soft).toFixed(2)} );`));
  };
  mat.customProgramCacheKey = () => `felt ${fuzz} ${soft} ${rim}`;
  return mat;
}

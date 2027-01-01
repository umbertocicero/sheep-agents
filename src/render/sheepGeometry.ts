/**
 * La pecora, nello stile delle figure del tutorial (scelta di Umberto): batuffoli distinti con le ombre nelle fessure,
 * superficie di feltro, muso largo con occhi grandi. Ogni parte ha una versione leggera (`far`) per chi è lontano.
 */
import * as THREE from 'three';
import { at, ball, loft, merge, paint, shade, share, smoothSphere, solid, type Section } from './geometry';
import { patch } from './patch';
import { inSun } from './sunShadow';

const WOOL = new THREE.Color(0xfff6e6);
/** Fondo delle fessure tra i batuffoli: caldo, come se la luce passasse nella lana. */
const CREASE = new THREE.Color(0xc2a48c);
/** Pelle color pesca, chiara: occhiali neri, occhi e bocca devono staccarsi con ogni luce, temporale compreso. */
const SKIN = new THREE.Color(0xd9a083);
const SKIN_DEEP = new THREE.Color(0xb0745b);
/** Le zampe restano più scure del viso (Umberto: «Sbianca un po' il viso della pecora»). */
const LEG = new THREE.Color(0xa06f5a);
const LEG_DEEP = new THREE.Color(0x77493a);
const EAR_PINK = new THREE.Color(0xe98f85);
/** Pelle sotto la lana. */
const BARE = new THREE.Color(0xf6aca0);
const BARE_DEEP = new THREE.Color(0xb86f66);
const DARK = 0x1a1413;
const HOOF = 0x3d2622;

const { smoothstep, clamp } = THREE.MathUtils;

/** Un batuffolo e il centro del vello di cui fa parte. */
interface Puff { c: THREE.Vector3; r: number; hub: THREE.Vector3 }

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
  return spots.map((c, i) => ({ c, r: puff * (1.03 + Math.sin(i * 5.7 + seed * 3) * 0.15 + Math.sin(i * 2.3 + seed) * 0.1), hub: new THREE.Vector3() }));
}

/** Bitorzoli di un batuffolo: nessuno è una sfera perfetta. Restituisce il raggio (1 = sfera) e piega la normale `n`. */
function lump(n: THREE.Vector3, b: Puff): number {
  const [a, k, m] = [b.c.x * 31 + b.c.z * 17, b.c.y * 23, b.c.z * 41];
  const [x, y, z] = [n.x * 3.1 + a, n.y * 2.7 + k, n.z * 3.4 + m];
  const h = 1 + LUMP * (Math.sin(x + n.y) + Math.sin(y + n.z) + Math.sin(z + n.x));
  const slope = new THREE.Vector3(3.1 * Math.cos(x + n.y) + Math.cos(z + n.x), 2.7 * Math.cos(y + n.z) + Math.cos(x + n.y), 3.4 * Math.cos(z + n.x) + Math.cos(y + n.z));
  n.addScaledVector(slope.addScaledVector(n, -slope.dot(n)), -LUMP).normalize();
  return h;
}
const LUMP = 0.042;

/**
 * Sfere quasi tonde, tagliate dove entrano l'una nell'altra: le fessure restano nette, come tra batuffoli di feltro.
 * Vicino a un altro batuffolo il colore scurisce. La luce segue anche la forma del vello intero (`SOFT`): è lana, non un
 * grappolo di palline.
 */
const SOFT = 0.45;

function puffs(balls: Puff[], detail: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const unit = new THREE.IcosahedronGeometry(1, detail).getAttribute('position');
  const p = [0, 1, 2].map(() => new THREE.Vector3());
  const n = [0, 1, 2].map(() => new THREE.Vector3());
  const c = new THREE.Color();
  const out = new THREE.Vector3();
  for (const b of balls) {
    const near = balls.filter((o) => o !== b && o.c.distanceTo(b.c) < o.r + b.r + 0.12);
    for (let i = 0; i < unit.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        n[k].fromBufferAttribute(unit, i + k);
        p[k].copy(n[k]);
        const h = lump(n[k], b);
        p[k].multiplyScalar(b.r * h).add(b.c);
        n[k].lerp(out.subVectors(p[k], b.hub).normalize(), SOFT).normalize();
      }
      if (near.some((o) => p.every((v) => v.distanceTo(o.c) < o.r * (1 - LUMP * 2)))) continue;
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

const move = (balls: Puff[], x: number, y: number, z: number): Puff[] => balls.map((b) => ({ c: b.c.clone().add(new THREE.Vector3(x, y, z)), r: b.r, hub: b.hub.clone().add(new THREE.Vector3(x, y, z)) }));

/**
 * La stessa lana in una pelle sola, tesa sopra i batuffoli: pochi triangoli, per chi è lontano e per le ombre.
 * Le normali restano quelle dei batuffoli.
 */
function skinOver(balls: Puff[], x: number, y: number, z: number, detail: number): THREE.BufferGeometry {
  const g = smoothSphere(detail);
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const mid = new THREE.Vector3(x, y, z);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const o = new THREE.Vector3();
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    let t = 0;
    let open = 0;
    n.copy(v);
    for (const b of balls) {
      o.subVectors(b.c, mid);
      const along = o.dot(v);
      const disc = b.r * b.r - o.lengthSq() + along * along;
      if (disc < 0 || along + Math.sqrt(disc) <= t) continue;
      t = along + Math.sqrt(disc);
      n.copy(v).multiplyScalar(t).sub(o).divideScalar(b.r);
      open = n.dot(v);
    }
    c.copy(CREASE).lerp(WOOL, smoothstep(open, 0.45, 0.85));
    c.toArray(col, i * 3);
    pos.setXYZ(i, x + v.x * t, y + v.y * t, z + v.z * t);
    nor.setXYZ(i, n.x, n.y, n.z);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.toNonIndexed();
}

/** Sotto la pancia arriva meno luce. */
function shadeBelly(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  for (let i = 0; i < pos.count; i++) {
    const k = 0.62 + 0.38 * smoothstep(pos.getY(i), 0.25, 0.8);
    col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k * 0.97);
  }
  return share(g);
}

/** Corpo e coda. `detail`: 2 da vicino, 1 a media distanza. `far` è invece la pelle unica, tanto più fitta quanto è alto. */
export function sheepBodyGeometry(detail: number, far?: number): THREE.BufferGeometry {
  const body = move(scatter(0.67, 0.61, 0.77, 84, 0.8, 1), 0, 0.84, -0.04);
  const tail = move(scatter(0.17, 0.18, 0.15, 11, 0.8, 2), 0, 1.0, -0.79);
  if (far !== undefined) return shadeBelly(merge([skinOver(body, 0, 0.84, -0.04, far), skinOver(tail, 0, 1.0, -0.79, Math.ceil(far / 3))]));
  // Un nucleo scuro chiude i pochi varchi tra un batuffolo e l'altro.
  const core = tone(ball(0, 0, 0.84, -0.04, 0.54, 0.48, 0.64, 2), (_p, c) => c.copy(CREASE));
  return shadeBelly(merge([puffs([...body, ...tail], detail), core]));
}

/** Un muscolo del corpo nudo: centro e semiassi. */
type Muscle = [x: number, y: number, z: number, rx: number, ry: number, rz: number];
const pair = ([x, ...rest]: Muscle): Muscle[] => [[x, ...rest], [-x, ...rest]];

/** Pelle unica tesa sopra i muscoli, che si fondono l'uno nell'altro senza spigoli (`soft`, in metri). Da `from` si vedono tutti. */
function moulded(muscles: Muscle[], from: THREE.Vector3, soft: number, detail: number): THREE.BufferGeometry {
  const g = smoothSphere(detail);
  const pos = g.getAttribute('position');
  const d = new THREE.Vector3();
  const inside = (r: number): boolean => {
    let sum = 0;
    for (const [x, y, z, rx, ry, rz] of muscles) {
      const k = Math.hypot((from.x + d.x * r - x) / rx, (from.y + d.y * r - y) / ry, (from.z + d.z * r - z) / rz);
      sum += Math.exp(((1 - k) * Math.min(rx, ry, rz)) / soft);
    }
    return sum > 1;
  };
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i);
    let [near, far] = [0, 1.4];
    for (let n = 0; n < 18; n++) {
      const mid = (near + far) / 2;
      if (inside(mid)) near = mid;
      else far = mid;
    }
    pos.setXYZ(i, from.x + d.x * near, from.y + d.y * near, from.z + d.z * near);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Corpo senza lana: la coda resta un batuffolo. Spalle e cosce non scendono sotto la pancia: ciò che sporge fa parte
 * della zampa, o alzandola resterebbe un rigonfiamento appeso al petto (Umberto: «Rimuovi»).
 */
export function bareBodyGeometry(): THREE.BufferGeometry {
  const skin = moulded([
    [0, 0.83, -0.03, 0.31, 0.33, 0.5], [0, 0.9, -0.38, 0.25, 0.25, 0.24], [0, 0.88, 0.36, 0.2, 0.26, 0.25], [0, 0.96, 0.47, 0.16, 0.17, 0.19],
    ...pair([0.165, 0.8, 0.31, 0.135, 0.2, 0.17]), ...pair([0.17, 0.76, -0.355, 0.15, 0.23, 0.2]),
  ], new THREE.Vector3(0, 0.82, -0.03), 0.035, 17);
  const tail = move(scatter(0.13, 0.13, 0.13, 10, 0.8, 2), 0, 0.98, -0.66);
  return share(merge([
    tone(skin.toNonIndexed(), (p, c) => c.copy(BARE_DEEP).lerp(BARE, 0.72 + 0.28 * smoothstep(p.y, 0.45, 0.85))),
    puffs(tail, 1),
  ]));
}

/** Un ciuffo dimenticato dalle forbici: batuffoli bassi, uno accanto all'altro. La pelle è nell'origine, l'alto è +Y. */
export function scrapGeometry(): THREE.BufferGeometry {
  const hub = new THREE.Vector3(0, -0.12, 0);
  const curl: [number, number, number, number][] = [[0, 0.014, 0, 0.062], [0.062, 0.006, 0.02, 0.05], [-0.05, 0.01, 0.04, 0.052], [0.016, 0.004, -0.062, 0.047], [-0.058, 0.002, -0.032, 0.04], [0.02, 0.004, 0.068, 0.038]];
  return share(puffs(curl.map(([x, y, z, r]) => ({ c: new THREE.Vector3(x, y, z), r, hub })), 1));
}

/**
 * Dove restano i ciuffi, come in una tosatura fatta male (richiesta di Umberto): [lungo il corpo, angolo dalla schiena,
 * grandezza, giro]. Mai sotto la pancia o sul petto, dove sembrerebbero altro.
 */
const SCRAPS: [z: number, around: number, size: number, turn: number][][] = [
  [[-0.3, 0.5, 1.15, 0.4], [0.05, -1.1, 0.9, 2], [0.22, 0.25, 0.7, 1], [-0.05, 1.4, 0.75, 3], [-0.42, -0.7, 1, 5], [0.3, -0.75, 0.6, 0]],
  [[0.12, 0.75, 1.2, 1], [-0.25, -0.35, 0.85, 2.5], [-0.4, 1.2, 0.8, 4], [0.28, -1.15, 0.9, 0.5], [-0.02, -1.4, 0.6, 3]],
  [[-0.1, -0.6, 1.2, 2], [0.28, 0.9, 0.9, 1.2], [-0.42, 0.3, 0.75, 0], [-0.2, 1.3, 1, 4], [0.08, 0.1, 0.55, 2.2], [-0.35, -1.25, 0.8, 3.3]],
];
/** Gli stessi ciuffi, posati sulla pelle di `body`. */
export function scrapsOn(body: THREE.BufferGeometry): THREE.Matrix4[][] {
  const skin = new THREE.Mesh(body, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const up = new THREE.Vector3(0, 1, 0);
  return SCRAPS.map((set) => set.map(([z, around, size, turn]) => {
    const out = new THREE.Vector3(Math.sin(around), Math.cos(around), 0);
    const hit = new THREE.Raycaster(new THREE.Vector3(0, 0.84, z), out).intersectObject(skin)[0];
    const n = hit.face!.normal.clone();
    if (n.dot(out) < 0) n.negate();
    const q = new THREE.Quaternion().setFromUnitVectors(up, n).multiply(new THREE.Quaternion().setFromAxisAngle(up, turn));
    return new THREE.Matrix4().compose(hit.point, q, new THREE.Vector3().setScalar(size));
  }));
}

/** Zampa di chi è nuda, con la coscia: gira tutta insieme attorno al perno, così non si stacca mai dal corpo. */
export function bareLegGeometry(): THREE.BufferGeometry {
  const c = new THREE.Color();
  const leg = loft([
    [-0.15, 0, 0.02, 0.02], [-0.135, 0, 0.07, 0.08], [-0.09, 0, 0.1, 0.113], [-0.02, 0, 0.116, 0.132], [0.06, 0, 0.115, 0.128], [0.14, 0, 0.104, 0.112], [0.22, 0, 0.093, 0.098], [0.3, 0, 0.086, 0.09],
    [0.36, 0, 0.085, 0.089], [0.405, 0, 0.088, 0.092], [0.415, 0, 0.08, 0.084],
  ], 22, (_x, _y, z) => c.copy(BARE_DEEP).lerp(BARE, 0.75).lerp(LEG, smoothstep(z, 0.08, 0.34))).rotateX(Math.PI / 2);
  return share(merge([leg, ...hooves(10)]));
}

/** Collo senza lana, lungo 1 su Z come quello di lana: largo sul petto, e sfuma nel colore della testa. */
export function bareNeckGeometry(): THREE.BufferGeometry {
  const c = new THREE.Color();
  return share(loft([
    [-0.55, -0.02, 0.05, 0.06], [-0.45, -0.02, 0.11, 0.12], [-0.2, 0, 0.145, 0.16], [0.15, 0.01, 0.165, 0.178], [0.5, 0, 0.17, 0.18], [0.85, 0, 0.172, 0.175], [1.1, 0, 0.15, 0.15], [1.2, 0, 0.05, 0.05],
  ], 18, (_x, y, z) => c.copy(BARE_DEEP).lerp(BARE, clamp(0.88 + y * 0.6, 0, 1)).lerp(SKIN, smoothstep(z, 0.55, 1))));
}

/**
 * Testa senza cuffia: la nuca continua il muso, con la stessa pelle, e tra le orecchie resta un ciuffo basso.
 * Umberto, quando era una zucca rosa con un ricciolo in punta: «Che schifo ha sulla testa la pecora tosata?».
 */
export function bareCapGeometry(): THREE.BufferGeometry {
  const skull = moulded([[0, 0.02, 0.035, 0.232, 0.206, 0.19], [0, 0.15, 0.03, 0.165, 0.12, 0.15]], new THREE.Vector3(0, 0.08, 0.03), 0.03, 8);
  const top = new THREE.Mesh(skull, new THREE.MeshBasicMaterial());
  const ray = new THREE.Raycaster();
  const hub = new THREE.Vector3(0, 0.1, 0.02);
  // Batuffoli posati sulla nuca: [verso destra, verso la fronte, raggio].
  const lock: Puff[] = ([[0, 0.05, 0.058], [0.062, 0.03, 0.05], [-0.06, 0.036, 0.052], [0.03, -0.022, 0.05], [-0.034, -0.02, 0.048], [0.034, 0.092, 0.042], [-0.03, 0.096, 0.044], [0.002, -0.066, 0.038]] as const)
    .map(([x, z, r]) => {
      ray.set(new THREE.Vector3(x, 1, z + 0.02), new THREE.Vector3(0, -1, 0));
      return { c: ray.intersectObject(top)[0].point.add(new THREE.Vector3(0, r * 0.25, 0)), r, hub };
    });
  return share(merge([tone(skull.toNonIndexed(), (_p, c) => c.copy(SKIN)), puffs(lock, 2)]).scale(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE));
}

/** Collo di lana: lungo 1 su Z, viene teso tra il petto e la testa. */
export function sheepNeckGeometry(far = false): THREE.BufferGeometry {
  const chest = move(scatter(0.3, 0.3, 0.36, 14, 0.74, 3), 0, 0, 0.1);
  const nape = move(scatter(0.25, 0.25, 0.4, 13, 0.74, 4), 0, 0, 0.62);
  if (far) return share(merge([skinOver(chest, 0, 0, 0.1, 3), skinOver(nape, 0, 0, 0.62, 3)]));
  return share(puffs([...chest, ...nape], 2));
}

/** Cuffia: una fila di batuffoli grossi sulla fronte e altri dietro. */
export function sheepCapGeometry(far = false): THREE.BufferGeometry {
  const balls: Puff[] = [];
  const hub = new THREE.Vector3(0, 0.2, -0.02);
  const row = (n: number, rx: number, rz: number, y: number, z: number, r: number, from: number, to: number, seed: number) => {
    for (let i = 0; i < n; i++) {
      const a = from + ((to - from) * i) / Math.max(1, n - 1);
      balls.push({ c: new THREE.Vector3(Math.sin(a) * rx, y + Math.sin(i * 4.1 + seed) * 0.012, z + Math.cos(a) * rz), r: r * (1 + Math.sin(i * 5.3 + seed) * 0.12), hub });
    }
  };
  row(7, 0.205, 0.175, 0.237, 0.012, 0.084, -1.8, 1.8, 1);
  row(6, 0.155, 0.135, 0.312, -0.01, 0.092, -2.0, 2.0, 2.4);
  row(5, 0.19, 0.16, 0.2, -0.04, 0.09, 2.0, 4.28, 0.7);
  row(3, 0.06, 0.06, 0.345, -0.01, 0.085, 0.3, 4.6, 1.9);
  // Dietro, tra la fila bassa e la cima: senza, dalla nuca si vedeva la pelle come un buco.
  row(3, 0.125, 0.125, 0.292, -0.04, 0.088, 2.45, 3.83, 3.1);
  // Come nel corpo, un nucleo chiude ciò che resta tra un batuffolo e l'altro.
  const core = tone(ball(0, 0, 0.225, -0.04, 0.185, 0.14, 0.16, far ? 1 : 2), (_p, c) => c.copy(CREASE));
  return share(merge([puffs(balls, far ? 1 : 2), core]).scale(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE));
}

/** Ciuffo spettinato: un mazzetto di batuffoli, più piccoli in cima. La radice è nell'origine e cresce verso +Y. */
export function tuftGeometry(): THREE.BufferGeometry {
  const hub = new THREE.Vector3(0, 0.03, 0);
  const curl: [number, number, number, number][] = [
    [0, 0.01, 0, 0.09], [0.066, 0.05, 0.012, 0.064], [-0.062, 0.058, 0.02, 0.068], [0.012, 0.09, -0.042, 0.066], [0.004, 0.105, 0.05, 0.064], [-0.018, 0.158, 0.012, 0.05],
  ];
  return share(puffs(curl.map(([x, y, z, r]) => ({ c: new THREE.Vector3(x, y, z), r, hub })), 1));
}

/** Margherita rivolta verso +Z: i petali prendono il colore della copia, il cuore resta giallo o arancio. */
export function flowerGeometry(): THREE.BufferGeometry {
  const petals = Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2;
    return at(ball(0xffffff, 0, 0.062, 0, 0.036, 0.05, 0.015, 1), 0, 0, 0, 0.22, 0, a);
  });
  return share(merge([...petals, ball(0xffb400, 0, 0, 0.014, 0.034, 0.034, 0.024, 1)]));
}

/** Muso prima dell'inclinazione: fronte larga, punta piena e tonda. [z, centro y, semiassi] */
const FACE: [number, number, number, number][] = [
  [-0.15, 0.03, 0.05, 0.05], [-0.12, 0.03, 0.13, 0.12], [-0.05, 0.035, 0.205, 0.18], [0.05, 0.04, 0.24, 0.215], [0.15, 0.03, 0.235, 0.205], [0.25, 0.01, 0.208, 0.172],
  [0.34, 0, 0.183, 0.155], [0.42, -0.002, 0.172, 0.146], [0.49, -0.004, 0.153, 0.13], [0.54, -0.006, 0.115, 0.098], [0.567, -0.008, 0.065, 0.055], [0.575, -0.008, 0.02, 0.018],
];
export const FACE_TILT = 0.5;
/** Testa più grande di quella di prima, come nelle figure. */
const HEAD_SIZE = 1.13;
export const EYE = { x: 0.124, y: 0.04, z: 0.262, r: 0.112 };

/** Le sezioni con le intermedie, così il profilo è una curva. */
function smoothFace(n: number): Section[] {
  const curve = (k: number) => new THREE.CatmullRomCurve3(FACE.map((s, i) => new THREE.Vector3(i, s[k], 0)));
  const [z, y, rx, ry] = [0, 1, 2, 3].map(curve);
  return Array.from({ length: n + 1 }, (_, i) => [z, y, rx, ry].map((c) => c.getPoint(i / n).y) as [number, number, number, number]);
}

/** Sorriso, visto di fronte: (x, altezza) nel piano di `FRONT`. */
const SMILE: [number, number][] = [[-0.158, -0.262], [-0.153, -0.3], [-0.118, -0.358], [-0.055, -0.392], [0.03, -0.394], [0.105, -0.36], [0.148, -0.295], [0.156, -0.245]];
const NOSTRIL: [number, number][] = [[0.03, -0.29], [0.046, -0.268], [0.068, -0.256]];
/** Il muso si guarda da davanti e un po' da sopra. */
const FRONT = new THREE.Vector3(0, -0.2, -0.98).normalize();
const FRONT_UP = new THREE.Vector3().crossVectors(FRONT, new THREE.Vector3(1, 0, 0)).negate();

/** Distanza di (x, y) da una linea spezzata. */
function awayFrom(line: THREE.Vector2[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
    best = Math.min(best, Math.hypot(x - a.x - dx * t, y - a.y - dy * t));
  }
  return best;
}

const bump = (d: number, wide: number) => Math.exp(-((d / wide) ** 2));

/**
 * Rilievo del muso: orbite con il bordo carnoso e l'arcata sopra gli occhi, guance che il sorriso solleva, labbra
 * attorno alla piega della bocca, narici scavate. Sposta la pelle e scurisce le pieghe, dove arriva meno luce.
 */
function sculpt(face: THREE.BufferGeometry): THREE.BufferGeometry {
  // Vertici in comune: servono normali continue.
  const g = share(face);
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const curve = (pts: [number, number][], n: number) => new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0))).getPoints(n).map((v) => new THREE.Vector2(v.x, v.y));
  const smile = curve(SMILE, 24);
  const nostril = curve(NOSTRIL, 4);
  const eye = new THREE.Vector3(EYE.x, EYE.y, EYE.z).divideScalar(HEAD_SIZE);
  const r = EYE.r / HEAD_SIZE;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const side = new THREE.Vector3();
  const shadow = new Float32Array(pos.count).fill(1);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    side.set(Math.abs(p.x), p.y, p.z).sub(eye);
    const d = side.length() - r;
    const above = smoothstep(side.y, -0.03, 0.07);
    let h = 0.015 * bump(d - 0.018, 0.022) + 0.014 * above * bump(d - 0.035, 0.035) - 0.007 * (1 - above) * bump(d - 0.068, 0.036);
    let dark = 0.5 * bump(d, 0.013) + 0.14 * (1 - above) * bump(d - 0.06, 0.03);
    // Bocca e narici stanno solo sul davanti.
    const ahead = smoothstep(-n.dot(FRONT), -0.1, 0.25);
    if (ahead > 0) {
      const y = p.dot(FRONT_UP);
      const m = awayFrom(smile, p.x, y);
      const o = awayFrom(nostril, Math.abs(p.x), y);
      const cheek = Math.hypot((Math.abs(p.x) - 0.172) / 0.045, (y + 0.225) / 0.055);
      h += ahead * (-0.017 * bump(m, 0.016) + 0.011 * bump(m - 0.036, 0.022) + 0.018 * Math.exp(-cheek * cheek)
        - 0.02 * bump(o, 0.0125) + 0.007 * bump(o - 0.028, 0.015));
      dark += ahead * (0.62 * bump(m, 0.015) + 1.1 * bump(o, 0.0115));
    }
    shadow[i] = 1 - Math.min(0.92, dark);
    p.addScaledVector(n, h);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  const col = g.getAttribute('color');
  for (let i = 0; i < pos.count; i++) col.setXYZ(i, col.getX(i) * shadow[i], col.getY(i) * shadow[i], col.getZ(i) * shadow[i]);
  return g.toNonIndexed();
}

/** Muso liscio. Quello da vicino, più fitto, ha anche il rilievo (`sculpt`). */
function faceSurface(rings = 26, seg = 24): THREE.BufferGeometry {
  const c = new THREE.Color();
  return at(loft(smoothFace(rings), seg, (_x, y, z) => c.copy(SKIN_DEEP).lerp(SKIN, clamp(0.5 + smoothstep(y, -0.2, 0.08) * 0.5 + smoothstep(z, 0.3, 0.5) * 0.12, 0, 1))), 0, 0, 0, FACE_TILT);
}

const STEPS = 22;
const SIDES = 5;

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
  const g = new THREE.TubeGeometry(curve, STEPS, 1, SIDES);
  const pos = g.getAttribute('position');
  const mid = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= STEPS; i++) {
    curve.getPointAt(i / STEPS, mid);
    for (let k = 0; k <= SIDES; k++) {
      const j = i * (SIDES + 1) + k;
      v.fromBufferAttribute(pos, j).sub(mid).multiplyScalar(thick(i / STEPS)).add(mid);
      pos.setXYZ(j, v.x, v.y, v.z);
    }
  }
  g.deleteAttribute('uv');
  return tone(g, (_p, c) => c.set(DARK)).toNonIndexed();
}

/** Orecchio a foglia, concavo, con il bordo spesso e l'interno rosa. Disteso lungo +Z, l'interno guarda +Y. */
function ear(sx: number, seg = 14): THREE.BufferGeometry {
  const LONG = 0.34;
  const wide = (t: number) => 0.022 + 0.088 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(t, 0.8) * 0.94 + 0.04)), 0.75);
  const leaf = (k: number, lift: number, thick: number, colour: THREE.Color) => {
    const g = new THREE.SphereGeometry(1, seg, seg);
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

const grow = (g: THREE.BufferGeometry) => g.scale(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE);
/** Muso da vicino. Si scolpisce una volta sola: serve anche ad appoggiarci sorriso e ghigno. */
let carved: THREE.BufferGeometry | undefined;
const carvedFace = () => (carved ??= sculpt(faceSurface(60, 56))).clone();
const target = () => new THREE.Mesh(carvedFace(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));

/** Fessura da cui si apre la bocca: mezza larghezza e quanta pelle prende sopra e sotto il sorriso. */
const MOUTH_W = 0.156;
const SLIT = { above: 0.028, below: 0.015 };
/** Cardine della mandibola visto di lato (altezza, sporgenza) e di quanto ruota a bocca spalancata (rad). */
const HINGE = { u: -0.12, d: 0.08, turn: 0.29 };
const smileLine = new THREE.CatmullRomCurve3(SMILE.map(([x, y]) => new THREE.Vector3(x, y, 0))).getPoints(60);

/** Altezza del sorriso in `x`; oltre gli angoli resta quella dell'angolo. */
function smileAt(x: number): number {
  const i = smileLine.findIndex((p) => p.x >= x);
  if (i <= 0) return smileLine[i === 0 ? 0 : smileLine.length - 1].y;
  const [a, b] = [smileLine[i - 1], smileLine[i]];
  return THREE.MathUtils.mapLinear(x, a.x, b.x, a.y, b.y);
}

/**
 * Bocca spalancata, scavata nel muso: la pelle sotto il sorriso scende con la mandibola, quella sopra si tende e la
 * fessura in mezzo rientra e fa da gola. Mette in `out` lo spostamento di `p`, nello spazio del muso senza `HEAD_SIZE`,
 * e restituisce quanto si è dentro la bocca: 1 in mezzo, 0 sulle labbra, negativo fuori.
 */
function gape(p: THREE.Vector3, out: THREE.Vector3): number {
  const x = p.x / MOUTH_W;
  const u = p.dot(FRONT_UP);
  const d = -p.dot(FRONT);
  // Dagli angoli della bocca il confine della mandibola torna indietro fino al cardine.
  const line = THREE.MathUtils.lerp(HINGE.u, smileAt(p.x), clamp((d - HINGE.d) / 0.32, 0, 1));
  const below = line - u;
  const mid = (SLIT.below - SLIT.above) / 2;
  const half = (SLIT.below + SLIT.above) / 2;
  const inside = 1 - x * x - ((below - mid) / half) ** 2 - 4 * (1 - smoothstep(d, 0.2, 0.32));
  const jaw = smoothstep(below, -SLIT.above, SLIT.below + 0.02 * smoothstep(Math.abs(x), 0.6, 1.1)) * smoothstep(d, HINGE.d, HINGE.d + 0.14);
  const [c, k] = [Math.cos(HINGE.turn * jaw), Math.sin(HINGE.turn * jaw)];
  const [du, dd] = [u - HINGE.u, d - HINGE.d];
  const front = smoothstep(d, 0.3, 0.4);
  // Il labbro di sopra si solleva in mezzo: è uno spavento, non una risata.
  const lift = 0.034 * Math.max(0, 1 - x * x) * front * smoothstep(below, -0.085, -SLIT.above) * (1 - jaw);
  out.set(-p.x * 0.12 * jaw * front, 0, 0)
    .addScaledVector(FRONT_UP, du * c - dd * k - du + lift)
    .addScaledVector(FRONT, dd - (dd * c + du * k));
  const deep = smoothstep(inside, 0, 0.6);
  // In fondo il pavimento della bocca risale, o bucherebbe il mento.
  out.addScaledVector(FRONT, 0.13 * deep).addScaledVector(FRONT_UP, 0.075 * deep * jaw);
  return Math.max(-1, inside);
}

/** Guance piene: la pelle ai lati della bocca si gonfia. */
function puffed(p: THREE.Vector3, out: THREE.Vector3): void {
  const side = Math.sign(p.x);
  const d = Math.hypot((Math.abs(p.x) - 0.17) / 0.12, (p.y + 0.225) / 0.105, (p.z - 0.29) / 0.12);
  // Tonde, non a punta: ognuno si allontana dal centro della guancia, che sta dentro il muso.
  out.set(side * Math.max(0.05, Math.abs(p.x) - 0.05), (p.y + 0.2) * 0.9, (p.z - 0.25) * 0.7).normalize().multiplyScalar(0.088 * Math.exp(-(d ** 2.2)));
  // La bocca piena si stringe.
  out.x -= p.x * 0.2 * smoothstep(-p.dot(FRONT), 0.32, 0.46) * smoothstep(-p.dot(FRONT_UP), 0.2, 0.3);
}

/**
 * Infittisce una forma senza indice dove serve: ogni lato il cui punto di mezzo piace a `where` si divide in due. Chi sta
 * accanto divide lo stesso lato, quindi non si aprono fessure.
 */
function refine(g: THREE.BufferGeometry, where: (p: THREE.Vector3) => boolean): THREE.BufferGeometry {
  const names = Object.keys(g.attributes);
  const from = names.map((n) => g.getAttribute(n));
  const to: number[][] = names.map(() => []);
  const pos = g.getAttribute('position');
  const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
  // Un vertice è una coppia: lo stesso due volte, oppure i capi del lato di cui è il mezzo.
  type Corner = [number, number];
  const add = (...tri: Corner[]) => tri.forEach(([i, k]) => from.forEach((at, n) => {
    for (let c = 0; c < at.itemSize; c++) to[n].push((at.getComponent(i, c) + at.getComponent(k, c)) / 2);
  }));
  for (let i = 0; i < pos.count; i += 3) {
    let v: Corner[] = [[i, i], [i + 1, i + 1], [i + 2, i + 2]];
    const cut = (k: number) => where(a.fromBufferAttribute(pos, i + k).add(b.fromBufferAttribute(pos, i + ((k + 1) % 3))).multiplyScalar(0.5));
    let cuts = [cut(0), cut(1), cut(2)];
    const n = cuts.filter(Boolean).length;
    // Gira il triangolo: con un taglio è il primo lato, con due manca il terzo.
    const turn = n === 1 ? cuts.indexOf(true) : n === 2 ? (cuts.indexOf(false) + 1) % 3 : 0;
    v = [v[turn], v[(turn + 1) % 3], v[(turn + 2) % 3]];
    cuts = [cuts[turn], cuts[(turn + 1) % 3], cuts[(turn + 2) % 3]];
    const [p, q, s] = v;
    const [pq, qs, sp]: Corner[] = [[p[0], q[0]], [q[0], s[0]], [s[0], p[0]]];
    if (n === 0) add(p, q, s);
    else if (n === 1) add(p, pq, s, pq, q, s);
    else if (n === 2) add(pq, q, qs, p, pq, qs, p, qs, s);
    else add(p, pq, sp, pq, q, qs, sp, qs, s, pq, qs, sp);
  }
  const out = new THREE.BufferGeometry();
  names.forEach((n, k) => out.setAttribute(n, new THREE.Float32BufferAttribute(to[k], from[k].itemSize)));
  return out;
}

/** Il muso con più triangoli attorno alle labbra, che altrimenti si aprirebbero a denti di sega. */
function fineLips(face: THREE.BufferGeometry, steps: number): THREE.BufferGeometry {
  const out = new THREE.Vector3();
  let g = face;
  for (let i = 0; i < steps; i++) g = refine(g, (p) => Math.abs(gape(p, out) + 0.1) < 0.85 - i * 0.3);
  return g;
}

/** Aggiunge le due espressioni che lo shader (`lively`) mescola: `lip` bocca aperta e `cheek` guance piene, con le normali. */
function expressive(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const n = pos.count;
  const lip = new Float32Array(n * 4);
  const cheek = new Float32Array(n * 3);
  const p = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i).divideScalar(HEAD_SIZE);
    const t = gape(p, out);
    lip.set([...out.multiplyScalar(HEAD_SIZE).toArray(), t], i * 4);
    puffed(p, out);
    out.multiplyScalar(HEAD_SIZE).toArray(cheek, i * 3);
  }
  const normals = (by: (i: number, k: number) => number): THREE.BufferAttribute => {
    const h = new THREE.BufferGeometry();
    h.setIndex(g.index);
    h.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, j) => pos.array[j] + by(Math.floor(j / 3), j % 3)), 3));
    h.computeVertexNormals();
    return h.getAttribute('normal') as THREE.BufferAttribute;
  };
  const rest = normals(() => 0).array;
  const change = (by: (i: number, k: number) => number) => new THREE.BufferAttribute(normals(by).array.map((v, i) => v - rest[i]), 3);
  g.setAttribute('lip', new THREE.BufferAttribute(lip, 4));
  g.setAttribute('cheek', new THREE.BufferAttribute(cheek, 3));
  g.setAttribute('lipNormal', change((i, k) => lip[i * 4 + k]));
  g.setAttribute('cheekNormal', change((i, k) => cheek[i * 3 + k]));
  return g;
}

/**
 * Forma che compare con un'espressione: a riposo è raccolta in `from`, dentro il muso, e cresce con `lip` o con `cheek`.
 * È già nello spazio della testa.
 */
function appearing(g: THREE.BufferGeometry, by: 'lip' | 'cheek', from: THREE.Vector3): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const n = pos.count;
  const move = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    move.set([pos.getX(i) - from.x, pos.getY(i) - from.y, pos.getZ(i) - from.z], i * 3);
    pos.setXYZ(i, from.x, from.y, from.z);
  }
  const size = by === 'lip' ? 4 : 3;
  const own = new Float32Array(n * size).fill(-1);
  for (let i = 0; i < n; i++) own.set(move.subarray(i * 3, i * 3 + 3), i * size);
  g.setAttribute(by, new THREE.BufferAttribute(own, size));
  // Ciò che manca varrebbe comunque zero, ma `lip.w` deve dire «fuori dalla bocca».
  if (by === 'cheek') g.setAttribute('lip', new THREE.BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 3 ? -1 : 0)), 4));
  g.computeBoundingSphere();
  return g;
}

/** Punto della pelle in (x, altezza) visto di fronte, con la bocca spalancata oppure chiusa. */
function onSkin(face: THREE.Mesh, x: number, u: number, open: boolean): THREE.Vector3 {
  const from = new THREE.Vector3(x, 0, 0).addScaledVector(FRONT_UP, u).addScaledVector(FRONT, -2);
  const p = new THREE.Raycaster(from, FRONT).intersectObject(face)[0].point;
  return open ? p.add(gapeOf(p)) : p;
}
const gapeOf = (p: THREE.Vector3): THREE.Vector3 => {
  const out = new THREE.Vector3();
  gape(p, out);
  return out;
};
/** Appena fuori dalla fessura, sul labbro di sopra (-1) o di sotto (1). */
const lipAt = (face: THREE.Mesh, x: number, side: -1 | 1): THREE.Vector3 => onSkin(face, x, smileAt(x) - side * ((side < 0 ? SLIT.above : SLIT.below) * Math.sqrt(1 - (x / MOUTH_W) ** 2) + 1e-3), true);

/** Testa senza occhi. La bocca è scavata nel muso: a riposo è chiusa (`expressive`). Il perno è alla nuca. */
export function sheepHeadGeometry(far = false): THREE.BufferGeometry {
  if (far) return expressive(share(grow(merge([fineLips(faceSurface(16, 16), 2), ear(1, 7), ear(-1, 7), nostrils()]))));
  return expressive(share(grow(merge([fineLips(carvedFace(), 2), ear(1), ear(-1)]))));
}

/** Narici a virgola per il muso liscio: da vicino sono scavate nella pelle. */
function nostrils(): THREE.BufferGeometry {
  const face = new THREE.Mesh(faceSurface(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  return merge([-1, 1].map((sx) => stroke(face, NOSTRIL.map(([x, y]) => [sx * x, y]), (t) => 0.006 + 0.0085 * Math.sin(Math.PI * Math.min(1, t * 1.15)), FRONT, 0.42)));
}

/** Bocca chiusa: un sorriso che sale ai lati. Lascia il posto a quella aperta, al ghigno e alla lingua. */
export function smileGeometry(): THREE.BufferGeometry {
  return expressive(share(grow(stroke(target(), SMILE, (t) => 0.0035 + 0.003 * Math.sin(Math.PI * t), FRONT, 0.1))));
}

/** Sagoma leggera per le sole ombre: testa con orecchie e ciuffo. */
export function sheepHeadShadowGeometry(): THREE.BufferGeometry {
  return grow(merge([faceSurface(5, 7), ear(1, 5), ear(-1, 5), ball(0, 0, 0.25, 0, 0.27, 0.19, 0.24, 1)]));
}

export function sheepLegShadowGeometry(): THREE.BufferGeometry {
  return loft([[0.0, 0, 0.09, 0.094], [0.4, 0, 0.086, 0.09], [0.52, 0.01, 0.095, 0.105]], 5, solid(0)).rotateX(Math.PI / 2);
}

/** Bulbo dell'occhio, centrato nell'origine: l'orlo lo fa la palpebra carnosa del muso (`sculpt`). */
export function eyeballGeometry(): THREE.BufferGeometry {
  return share(ball(0xffffff, 0, 0, 0, EYE.r, EYE.r, EYE.r, 5));
}

/** Pupilla grande, con due riflessi. */
export function pupilGeometry(): THREE.BufferGeometry {
  const r = EYE.r;
  return share(merge([
    // L'iride castana, appena più larga della pupilla.
    ball(0x6b3a1e, 0, 0, r * 0.9, 0.05, 0.057, 0.0185, 2),
    ball(0x0b0909, 0, 0, r * 0.915, 0.037, 0.043, 0.02, 2),
    ball(0xffffff, 0.017, 0.021, r * 1.065, 0.0135, 0.0145, 0.005, 1),
    ball(0xb9b4c4, -0.015, -0.02, r * 1.06, 0.006, 0.0065, 0.004, 0),
  ]));
}

export function eyelidGeometry(): THREE.BufferGeometry {
  const r = EYE.r * 1.06;
  const skin = solid(0xc08a6e);
  const g = new THREE.SphereGeometry(r, 20, 7, 0, Math.PI * 2, 0, Math.PI / 2);
  g.deleteAttribute('uv');
  const edge = new THREE.TorusGeometry(r * 0.99, 0.0055, 4, 20).rotateX(Math.PI / 2);
  edge.deleteAttribute('uv');
  return share(merge([tone(g, (_p, c) => c.copy(skin(0, 0, 0))), tone(edge, (_p, c) => c.set(0x33271f))].map((x) => x.toNonIndexed())));
}

/** I due unghioni di una zampa. */
function hooves(seg: number): THREE.BufferGeometry[] {
  return [-1, 1].map((sx) => loft([[0.4, 0, 0.03, 0.07], [0.41, 0.002, 0.042, 0.086], [0.46, 0.012, 0.046, 0.098], [0.505, 0.02, 0.05, 0.108], [0.52, 0.02, 0.045, 0.1]], seg, solid(HOOF)).rotateX(Math.PI / 2).translate(sx * 0.047, 0, 0));
}

export function sheepLegGeometry(far = false): THREE.BufferGeometry {
  const [round, split] = far ? [7, 5] : [12, 10];
  const c = new THREE.Color();
  const leg = loft([
    [0.0, 0, 0.092, 0.096], [0.12, 0, 0.09, 0.094], [0.25, 0, 0.086, 0.09], [0.36, 0, 0.085, 0.089], [0.405, 0, 0.088, 0.092], [0.415, 0, 0.08, 0.084],
  ], round, (_x, _y, z) => c.copy(LEG_DEEP).lerp(LEG, 0.25 + 0.75 * smoothstep(z, 0.05, 0.3))).rotateX(Math.PI / 2);
  return share(merge([leg, ...hooves(split)]));
}

/** Denti di sopra e lingua, dentro la bocca spalancata. */
export function mouthGeometry(): THREE.BufferGeometry {
  const face = target();
  const arc = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => lipAt(face, (i / 4 - 1) * 0.105, -1).addScaledVector(FRONT, 0.026).addScaledVector(FRONT_UP, 0.004)));
  const teeth = new THREE.TubeGeometry(arc, 16, 1, 7);
  const pos = teeth.getAttribute('position');
  const mid = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= 16; i++) {
    arc.getPointAt(i / 16, mid);
    const end = Math.sqrt(Math.max(0, 1 - (i / 8 - 1) ** 6));
    for (let k = 0; k <= 7; k++) {
      const j = i * 8 + k;
      v.fromBufferAttribute(pos, j).sub(mid);
      const up = v.dot(FRONT_UP);
      // Alti e sottili, più tondi alle punte.
      v.multiplyScalar(0.013 * end).addScaledVector(FRONT_UP, up * 0.017 * end).add(mid);
      pos.setXYZ(j, v.x, v.y, v.z);
    }
  }
  teeth.computeVertexNormals();
  const low = lipAt(face, 0, 1).addScaledVector(FRONT, 0.066).addScaledVector(FRONT_UP, 0.036);
  const g = grow(share(merge([paint(teeth, 0xfffaf0), ball(0xd96a70, low.x, low.y, low.z, 0.068, 0.027, 0.046, 3)])));
  return appearing(g, 'lip', onSkin(face, 0, smileAt(0), false).addScaledVector(FRONT, 0.1).multiplyScalar(HEAD_SIZE));
}

/** Lingua a penzoloni da un lato della bocca spalancata. Da morto si è a testa in giù: ricade verso +Y. */
export function tongueGeometry(): THREE.BufferGeometry {
  const face = target();
  const lip = lipAt(face, 0.085, -1);
  const root = lipAt(face, 0.03, 1).addScaledVector(FRONT, 0.07).addScaledVector(FRONT_UP, 0.06);
  const path = new THREE.CatmullRomCurve3([
    root,
    lip.clone().addScaledVector(FRONT, -0.012).addScaledVector(FRONT_UP, -0.036),
    lip.clone().add(new THREE.Vector3(0.03, 0, 0)).addScaledVector(FRONT, -0.05),
    lip.clone().add(new THREE.Vector3(0.055, 0, 0)).addScaledVector(FRONT, -0.05).addScaledVector(FRONT_UP, 0.05),
    lip.clone().add(new THREE.Vector3(0.07, 0, 0)).addScaledVector(FRONT, -0.034).addScaledVector(FRONT_UP, 0.12),
  ]);
  const g = smoothSphere(4);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const pink = new THREE.Color(0xe8757d);
  const groove = new THREE.Color(0xb94f5a);
  const c = new THREE.Color();
  const out = new THREE.Vector3();
  // Di piatto contro il muso: larga di traverso alla direzione in cui pende, sottile verso chi guarda.
  const along = path.getPoint(1).sub(root);
  const across = new THREE.Vector3().crossVectors(FRONT, along).normalize();
  for (let i = 0; i < pos.count; i++) {
    const [u, v, w] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const p = path.getPoint((u + 1) / 2);
    const t = path.getTangent((u + 1) / 2);
    out.crossVectors(t, across).normalize();
    p.addScaledVector(across, v * 0.056).addScaledVector(out, -w * 0.017);
    pos.setXYZ(i, p.x, p.y, p.z);
    // Il solco in mezzo.
    c.copy(pink).lerp(groove, (1 - smoothstep(Math.abs(v), 0.04, 0.16)) * (1 - smoothstep(u, 0.4, 0.8))).toArray(col, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return grow(g);
}

/** Fili d'erba stretti tra le labbra, che ricadono ai lati della bocca. Le guance le gonfia il muso (`puffed`). */
export function grassGeometry(): THREE.BufferGeometry {
  const face = target();
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = sx * (0.052 + i * 0.016);
      const root = onSkin(face, x, smileAt(x), false).addScaledVector(FRONT, 0.02);
      const long = 0.105 + ((i * 3) % 5) * 0.012;
      // In fuori dalla bocca, poi giù per il suo peso.
      const [aside, out] = [sx * (0.25 + i * 0.2), 0.62 - i * 0.07];
      const tip = (t: number) => root.clone().add(new THREE.Vector3(aside * long * t * 1.1, 0, 0)).addScaledVector(FRONT, -out * long * t * (1.5 - 0.6 * t)).addScaledVector(FRONT_UP, -long * t * t * 0.95);
      const blade = new THREE.CylinderGeometry(1, 1, 1, 4, 5);
      const pos = blade.getAttribute('position');
      for (let j = 0; j < pos.count; j++) {
        const t = pos.getY(j) + 0.5;
        const thick = 0.0135 * (1 - t ** 1.5 * 0.9);
        const p = tip(t);
        pos.setXYZ(j, p.x + pos.getX(j) * thick, p.y + pos.getZ(j) * thick * 0.5, p.z + pos.getZ(j) * thick);
      }
      blade.computeVertexNormals();
      parts.push(paint(blade, i % 2 ? 0x7cc437 : 0x5da62a));
    }
  }
  const middle = onSkin(face, 0, smileAt(0), false).addScaledVector(FRONT, 0.04).multiplyScalar(HEAD_SIZE);
  return appearing(grow(share(merge(parts))), 'cheek', middle);
}

/** Centro della lente sinistra degli occhiali e sua inclinazione (la destra è speculare). */
export const LENS = { x: 0.135, y: 0.04, z: 0.33, rx: 0.1, ry: 0.3 };

/** Travestimento svelato: occhiali neri spessi e sopracciglia. Il ghigno è a parte. */
export function glassesGeometry(): THREE.BufferGeometry {
  const FRAME = 0x17171b;
  const top = new THREE.Color(0x0c0d11);
  const low = new THREE.Color(0x7c879b);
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
      place(paint(at(new THREE.BoxGeometry(w, 0.085, 0.002), x, 0, 0.0385, 0, 0, -0.45), 0xb4bdce));
    }
    // stanghette
    parts.push(paint(at(new THREE.BoxGeometry(0.02, 0.034, 0.27), sx * 0.258, 0.075, 0.17, 0, sx * 0.05), FRAME));
    // sopracciglia
    parts.push(paint(at(new THREE.BoxGeometry(0.13, 0.024, 0.03), sx * 0.14, 0.15, 0.352, 0, sx * 0.3, sx * 0.22), 0x2c2626));
  }
  parts.push(paint(at(new THREE.BoxGeometry(0.07, 0.026, 0.03), 0, 0.065, 0.375), FRAME));
  return merge(parts);
}

/** Auricolare con il filo a spirale, sull'orecchio sinistro (la pistola sta a destra). Il filo finisce nella lana del collo. */
export function earpieceGeometry(side: 1 | -1 = 1): THREE.BufferGeometry {
  const BLACK = 0x141417;
  const EAR = new THREE.Vector3(side * 0.275, 0.05, 0.075);
  // Linea centrale: scende dall'orecchio e rientra dietro la guancia.
  const line = new THREE.CatmullRomCurve3([
    EAR.clone(), new THREE.Vector3(side * 0.292, -0.03, 0.095), new THREE.Vector3(side * 0.305, -0.15, 0.07), new THREE.Vector3(side * 0.3, -0.28, 0.02), new THREE.Vector3(side * 0.24, -0.38, -0.04),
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
  const snout = new THREE.Mesh(grow(carvedFace()));
  const ray = new THREE.Raycaster();
  const place = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.42, 0, 0.2)).setPosition(0, -0.325, 0.5);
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
  return merge([smile(0.155, 0.06, 0.16, 0.004, 0x2b1c1e), smile(0.128, 0.042, 0.122, 0.009, 0xfffaf0)]);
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

/**
 * Feltro: luce che avvolge le forme invece di spegnersi di colpo, fibre in rilievo e un orlo chiaro di peluria
 * controluce. `fuzz` è quanto si vedono le fibre, `soft` quanto la luce gira attorno, `glow` il bordo
 * acceso dal sole: con `glow` ci sono anche i riccioli della lana. Tutto nello shader, senza texture.
 */
export function feltMat(opts: THREE.MeshLambertMaterialParameters, fuzz: number, soft: number, rim: number, glow = 0): THREE.MeshLambertMaterial {
  return patch(inSun(new THREE.MeshLambertMaterial({ vertexColors: true, ...opts }), 'wool'), `felt ${fuzz} ${soft} ${rim} ${glow}`, (s) => {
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
float feltNear = 1.0 - smoothstep(0.0025, 0.012, length(fwidth(vFelt)));
float fibre = 0.5;
if (feltNear > 0.0) fibre = felt(vFelt)${glow ? ' + (feltNoise(vFelt * 34.0 + 3.0 * feltNoise(vFelt * 15.0)) - 0.5) * 2.2' : ''};
{
  vec3 dx = dFdx(-vViewPosition); vec3 dy = dFdy(-vViewPosition);
  float hx = dFdx(fibre); float hy = dFdy(fibre);
  vec3 r1 = cross(dy, normal); vec3 r2 = cross(normal, dx);
  float det = dot(dx, r1);
  normal = normalize(abs(det) * normal - sign(det) * (hx * r1 + hy * r2) * ${(fuzz * 0.0019).toFixed(5)} * feltNear);
}`)
      .replace('#include <opaque_fragment>', /* glsl */ `
outgoingLight *= 1.0 + clamp(fibre - 0.5, -0.6, 0.6) * ${(fuzz * 0.16).toFixed(3)} * feltNear;
float feltRim = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 2.5);
outgoingLight += diffuseColor.rgb * feltRim * ${rim.toFixed(3)};
${glow ? `// Il sole basso filtra nella peluria sul contorno. Dentro il vello, dove le fessure sono scure, no.
#if NUM_DIR_LIGHTS > 0
outgoingLight += diffuseColor.rgb * diffuseColor.g * directionalLights[0].color * sunShare * pow(feltRim, 1.3) * ${glow.toFixed(3)};
#endif` : ''}
#include <opaque_fragment>`)
      .replace('#include <lights_lambert_pars_fragment>', THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
        'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
        `float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + ${soft.toFixed(2)} ) / ${(1 + soft).toFixed(2)} );`));
  });
}

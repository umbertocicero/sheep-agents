import * as THREE from 'three';
import { CROWNS, type Box, type PropStage, type Tree } from '../sim/world';
import { at } from './geometry';
import { blotch, bough, box, dye, foliage, ground, lump, straws, tint, turned } from './soft';
import { patch } from './patch';
import { SKIN, skin, surfaceMat } from './surface';

type Parts = THREE.BufferGeometry[];
type Rand = () => number;

/** Segna un pezzo del rottame che, quando a romperlo è un colpo, vola via per conto suo (`debris.ts`). */
const loose = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
  geo.userData.loose = true;
  return geo;
};

/** Livree dei trattori, nell'ordine in cui compaiono nella mappa. */
const LIVERIES = [
  { body: 0xd9542b, rim: 0xe9c046 },
  { body: 0x3f7fb0, rim: 0xf3ecd8 },
  { body: 0xe3a92f, rim: 0xb8452f },
];
const DARK = 0x33312f;
const RUBBER = 0x2a2a2a;
const LAMP = 0xfff2b0;
const SEAT = 0x4a3a30;

/** Pezzo di trattore: dal colore si sa se è vernice, ferro o gomma. */
function part(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, jitter: number, seed: number): THREE.BufferGeometry {
  const kind = color === RUBBER ? SKIN.rubber : color === DARK ? SKIN.iron : color === LAMP ? SKIN.lamp : color === SEAT ? SKIN.cloth : SKIN.paint;
  return skin(kind, tint(geo, color, jitter, seed));
}
const wood = (geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, jitter: number, seed: number, kind: 4 | 5 = SKIN.woodFlat) => skin(kind, tint(geo, color, jitter, seed));

/** Ruota con battistrada, asse lungo Z. */
function wheel(parts: Parts, x: number, z: number, r: number, w: number, rim: number): void {
  const h = w / 2;
  // Gomma bombata, cerchio incassato e mozzo.
  const tyre = turned([[r * 0.5, -h * 0.7], [r * 0.62, -h], [r * 0.86, -h], [r * 0.98, -h * 0.6], [r, 0], [r * 0.98, h * 0.6], [r * 0.86, h], [r * 0.62, h], [r * 0.5, h * 0.7]], 20);
  const disc = turned([[0.001, -h * 0.55], [r * 0.3, -h * 0.55], [r * 0.5, -h * 0.98], [r * 0.6, -h * 0.98], [r * 0.6, h * 0.98], [r * 0.5, h * 0.98], [r * 0.3, h * 0.55], [0.001, h * 0.55]], 18);
  parts.push(part(at(tyre, x, r, z, Math.PI / 2), RUBBER, 0.04, 56));
  parts.push(part(at(disc, x, r, z, Math.PI / 2), rim, 0.04, 57));
  parts.push(part(at(new THREE.SphereGeometry(r * 0.17, 9, 6), x, r, z, 0, 0, 0, 1, 1, (h * 0.9) / (r * 0.17)), DARK, 0, 58));
  const lugs = Math.round(r * 16);
  for (let i = 0; i < lugs; i++) {
    const a = (i / lugs) * Math.PI * 2;
    for (const s of [-1, 1]) {
      const g = at(new THREE.BoxGeometry(r * 0.13, 0.08, h * 0.95), 0, 0, s * h * 0.46, 0, s * 0.45);
      parts.push(part(at(g, x + Math.cos(a) * r, r + Math.sin(a) * r, z, 0, 0, a + Math.PI / 2), RUBBER, 0.05, i + 1));
    }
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
  p.push(part(at(box(3.5, 0.35, 0.8), 0.15, 0.72, 0), DARK, 0.03, 50));
  p.push(part(at(box(2.0, 0.75, 1.0, 0.16), 0.95, 1.25, 0), body, 0.05, 51));
  p.push(part(at(box(1.8, 0.14, 0.8), 0.95, bent ? 1.82 : 1.68, 0, 0, 0, bent ? 0.2 : 0), body, 0.05, 52));
  p.push(part(at(box(0.08, 0.6, 0.8), 1.98, 1.2, 0), DARK, 0.03, 53));
  for (const s of [-1, 1]) {
    if (!bent || s > 0) p.push(part(at(new THREE.SphereGeometry(0.12, 10, 7), 1.99, 1.4, s * 0.28, 0, 0, 0, 0.6, 1, 1), LAMP, 0, 54));
    for (let i = 0; i < 3; i++) p.push(part(at(box(0.3, 0.08, 0.04), 0.5 + i * 0.42, 1.25, s * 0.51), DARK, 0, 55));
  }
  p.push(part(at(new THREE.CylinderGeometry(0.06, 0.07, 0.8, 10), 1.35, 2.1, 0.28, bent ? 0.6 : 0, 0, bent ? -0.4 : 0), DARK, 0, 59));
  // cabina: base, montanti, tetto, sedile e volante
  p.push(part(at(box(1.5, 0.5, 1.2), -0.95, 1.1, 0), body, 0.05, 60));
  for (const [x, z] of [[-0.3, -0.62], [-1.65, -0.62], [-0.3, 0.62], [-1.65, 0.62]]) {
    p.push(part(at(box(0.08, 1.2, 0.08), x, 1.92, z), DARK, 0, 61));
  }
  p.push(part(at(box(1.75, 0.14, 1.55, 0.06), -0.97, bent ? 2.48 : 2.56, 0, bent ? 0.2 : 0, 0, bent ? 0.14 : 0), body, 0.05, 62));
  p.push(part(at(box(0.5, 0.14, 0.55), -1.15, 1.42, 0), SEAT, 0, 63));
  p.push(part(at(box(0.12, 0.55, 0.55), -1.42, 1.7, 0), SEAT, 0, 64));
  p.push(part(at(new THREE.TorusGeometry(0.2, 0.03, 6, 16).rotateX(Math.PI / 2), -0.5, 1.72, 0, 0, 0, 0.6), DARK, 0, 65));
  // ruote e parafanghi
  for (const s of [-1, 1]) {
    wheel(p, -1.15, s * 0.94, 0.9, 0.46, rim);
    wheel(p, 1.35, s * 0.8, 0.52, 0.32, rim);
    p.push(part(at(box(1.3, 0.1, 0.5), -1.05, 1.9, s * 0.92), body, 0.05, 66));
    p.push(part(at(box(0.1, 0.45, 0.5), -0.4, 1.68, s * 0.92, 0, 0, 0.35), body, 0.05, 67));
  }
  return p;
}

/** Carcassa a terra, bassa quanto una pecora: ingombra ma non copre. */
function tractorWreck({ body, rim }: { body: number; rim: number }): Parts {
  const p: Parts = [];
  const soot = new THREE.Color(body).lerp(new THREE.Color(DARK), 0.45);
  p.push(part(at(box(3.5, 0.3, 0.8), 0.15, 0.22, 0, 0, 0, 0.03), DARK, 0.03, 50));
  p.push(part(at(box(1.9, 0.55, 1.0), 0.95, 0.6, 0, 0.1, 0, -0.06), soot, 0.1, 51));
  p.push(part(at(box(0.7, 0.3, 0.6), 0.9, 0.86, 0), DARK, 0.08, 53));
  // cofano saltato, appoggiato di lato
  p.push(loose(part(at(box(1.7, 0.1, 0.8), 0.8, 0.45, 0.85, 1.0, 0.1), body, 0.08, 52)));
  p.push(part(at(box(1.4, 0.4, 1.2), -0.95, 0.5, 0, -0.08), soot, 0.1, 60));
  p.push(part(at(box(0.5, 0.14, 0.55), -1.1, 0.77, 0), SEAT, 0, 63));
  p.push(part(at(box(0.12, 0.45, 0.55), -1.4, 0.95, 0, 0, 0, 0.35), SEAT, 0, 64));
  // tetto accartocciato e montanti spezzati
  p.push(loose(part(at(box(1.5, 0.1, 1.2), -1.1, 0.42, -0.85, -0.75, 0.15, 0.1), body, 0.1, 62)));
  for (const [x, z, a] of [[-0.3, 0.55, 0.5], [-1.6, 0.55, -0.4], [-0.35, -0.5, -0.6]]) {
    p.push(part(at(box(0.08, 0.5, 0.08), x, 0.9, z, a, 0, a), DARK, 0, 61));
  }
  // ruote staccate: le grandi sdraiate, le piccole sbilenche
  const flat = (x: number, y: number, z: number, r: number, w: number, tilt: number) => {
    const w0: Parts = [];
    wheel(w0, 0, 0, r, w, rim);
    for (const g of w0) p.push(loose(at(at(g, 0, -r, 0), x, y, z, tilt)));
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
    const heap = at(lump(i, 3, 0.3), Math.sin(a) * d, 0, Math.cos(a) * d, 0, R() * 3, 0, s, height * (1 - (d / r) * 0.5), s);
    const straw = new THREE.Color(i % 2 ? 0xe2c25a : 0xd2ad48);
    // Fili chiari e scuri intrecciati.
    p.push(skin(SKIN.straw, dye(heap, (x, _y, z, c) => c.copy(straw).multiplyScalar(1 + Math.sin(x * 31 + z * 17) * 0.09 + Math.sin(z * 37 - x * 13) * 0.09))));
  }
  p.push(straws(n * 14, 0.24, R, () => {
    const a = R() * Math.PI * 2;
    const d = R() * r;
    return { p: new THREE.Vector3(Math.sin(a) * d, height * (1 - d / r) * 0.8 + 0.02, Math.cos(a) * d), dir: new THREE.Vector3(Math.sin(a), 0.7, Math.cos(a)) };
  }));
}

/** Balletta squadrata legata con due spaghi, centrata nell'origine. */
function brick(w: number, h: number, d: number, color: number, seed: number, R: Rand): Parts {
  const out = [skin(SKIN.straw, tint(box(w, h, d, 0.11), color, 0.09, seed))];
  for (const s of [-1, 1]) out.push(tint(at(box(0.035, h + 0.02, d + 0.02, 0.01), s * w * 0.24, 0, 0), 0xf3ecd8, 0, 1));
  out.push(straws(16, 0.2, R, () => {
    const [x, y, z] = [R() - 0.5, R() - 0.5, R() < 0.5 ? -0.5 : 0.5];
    return { p: new THREE.Vector3(x * w, y * h, z * d * 0.96), dir: new THREE.Vector3(x, y, z * 2) };
  }));
  return out;
}

/** Telo cerato steso sulle balle in cima, con le pieghe e gli orli che pendono: il sole basso lo attraversa. */
function tarp(): THREE.BufferGeometry {
  const [nx, nz] = [26, 34];
  const [half, top, drop] = [0.69, 2.28, 0.78];
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= nx; i++) {
    const x = -1.98 + (i / nx) * 2.1;
    for (let k = 0; k <= nz; k++) {
      // Lungo il telo: prima si scende, poi si attraversa, poi si scende di là.
      const s = (k / nz) * 2 - 1;
      const run = Math.abs(s) * (half + drop);
      const hang = Math.max(0, run - half);
      const fold = Math.sin(x * 7.5 + Math.sign(s) * 1.3) * 0.5 + Math.sin(x * 13 + s * 2) * 0.3;
      const out = Math.min(run, half) + hang * (0.18 + fold * 0.13);
      const sag = hang ? 0 : -0.035 * (0.5 + 0.5 * Math.sin((x + 1.4) * Math.PI * 2 - Math.PI / 2)) + fold * 0.012;
      const hem = hang > drop - 0.05 ? Math.sin(x * 5) * 0.05 : 0;
      pos.push(x, top + sag - hang * 0.97 + hem, Math.sign(s) * out);
      if (!i || !k) continue;
      const [a, b, c, d] = [(i - 1) * (nz + 1) + k - 1, (i - 1) * (nz + 1) + k, i * (nz + 1) + k - 1, i * (nz + 1) + k];
      index.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return skin(SKIN.cloth, dye(g, (x, _y, _z, c) => c.set(Math.sin(x * 9) > 0 ? 0x4f8f86 : 0xe9dcc0)));
}

/** Rimorchio carico di fieno, timone verso +X: occupa 5 × 2,2 m. */
function trailer(R: Rand, stage: PropStage): Parts {
  const p: Parts = [];
  if (stage === 2) {
    // Pianale a terra, sponde divelte e fieno rovesciato.
    p.push(wood(at(box(4.1, 0.16, 2.0), -0.4, 0.3, 0, 0.09, 0, 0.04), 0x8b5a34, 0.08, 1));
    p.push(part(at(box(1.2, 0.12, 0.16), 2.0, 0.2, 0, 0, 0.3), DARK, 0, 2));
    p.push(loose(wood(at(box(3.6, 0.16, 0.07), -0.5, 0.55, -0.95, 0, 0.08, 0.1), 0xa8703f, 0.06, 3)));
    p.push(loose(wood(at(box(2.4, 0.16, 0.07), -0.9, 0.12, 1.0, 1.4, -0.15), 0xa8703f, 0.06, 4)));
    for (const x of [-2.4, -0.4, 1.5]) p.push(wood(at(box(0.1, 0.6, 0.1), x, 0.5, -0.98, 0.2, 0, x * 0.1), 0x8b5a34, 0.05, 4));
    const hay: Parts = [];
    looseHay(hay, 1.0, 0.45, 7, R);
    for (const g of hay) p.push(at(g, -0.6, 0.35, 0.05, 0, 0, 0, 1.6, 1, 0.9));
    return p;
  }
  p.push(wood(at(box(4.1, 0.16, 2.0), -0.4, 0.95, 0), 0x8b5a34, 0.06, 1));
  p.push(part(at(box(1.2, 0.12, 0.16), 2.0, 0.75, 0), DARK, 0, 2));
  for (const s of [-1, 1]) {
    for (const y of [1.18, 1.45]) p.push(wood(at(box(4.1, 0.16, 0.07), -0.4, y, s * 1.0), 0xa8703f, 0.06, 3));
    for (const x of [-2.4, -0.4, 1.6]) p.push(wood(at(box(0.1, 0.7, 0.1), x, 1.25, s * 1.02), 0x8b5a34, 0.05, 4));
    wheel(p, -1.4, s * 0.88, 0.48, 0.28, 0xb8452f);
    wheel(p, 0.7, s * 0.88, 0.48, 0.28, 0xb8452f);
    // Sponda bassa: sotto il pianale non si vede dall'altra parte.
    p.push(wood(at(box(4.0, 0.62, 0.06), -0.4, 0.58, s * 0.62), 0x6b4428, 0.06, 5));
  }
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 2; k++) {
      const yaw = (R() - 0.5) * 0.1;
      for (const g of brick(0.96, 0.62, 0.94, 0xe2c25a, i * 2 + k + 7, R)) p.push(at(g, -1.9 + i, 1.34, -0.47 + k * 0.94, 0, yaw));
    }
  }
  if (stage === 0) p.push(tarp());
  // Rovinato: le balle in cima sono cadute.
  if (stage === 0) {
    for (let i = 0; i < 3; i++) {
      const yaw = (R() - 0.5) * 0.2;
      for (const g of brick(0.94, 0.6, 1.3, 0xd9b64c, i + 20, R)) p.push(at(g, -1.4 + i, 1.95, 0, 0, yaw));
    }
  }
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
  const e = d / 2;
  const roll = (g: THREE.BufferGeometry) => at(g, 0, r, 0, Math.PI / 2, 0, 0, w / h);
  // Il rullo: spigoli tondi, strati di fieno sul fianco e una spirale sulle due facce.
  const ends = [0.001, 0.12, 0.24, 0.36, 0.48, 0.6, 0.72, 0.84].map((k) => [r * k, e] as const);
  const side = [[0.93, 0.99], [0.985, 0.93], [1, 0.82], [1.005, 0.55], [0.985, 0.5], [1.005, 0.45], [1.01, 0.15], [1, 0]].map(([k, y]) => [r * k, e * y] as const);
  const half = [...ends, ...side];
  const flip = half.slice(0, -1).map(([x, y]) => [x, -y] as const);
  const body = turned([...flip, ...half.slice().reverse()], 24);
  const straw = new THREE.Color(0xdcb94f);
  p.push(roll(skin(SKIN.straw, dye(body, (x, y, z, c) => {
    const k = Math.hypot(x, z) / r;
    const a = Math.atan2(x, z);
    c.copy(straw);
    if (Math.abs(y) > e * 0.985) c.multiplyScalar(0.92 + Math.sin(k * 26 - a) * 0.2);
    else c.multiplyScalar(1 + Math.sin(a * 11 + y * 3) * 0.05 + blotch(x * 3, y * 9, z * 3) * 0.13);
  }))));
  p.push(roll(straws(46, 0.13, R, () => {
    const a = R() * Math.PI * 2;
    const s = R() < 0.5 ? -1 : 1;
    const y = R() < 0.6 ? s * e * 0.95 : (R() - 0.5) * d;
    return { p: new THREE.Vector3(Math.sin(a) * r * 0.97, y, Math.cos(a) * r * 0.97), dir: new THREE.Vector3(Math.sin(a), (y / e) * 0.8, Math.cos(a)) };
  })));
  // Rovinata: senza spago si affloscia.
  if (stage === 0) for (const s of [-1, 1]) p.push(tint(roll(at(new THREE.TorusGeometry(r * 0.998, 0.028, 4, 24).rotateX(Math.PI / 2), 0, s * e * 0.5, 0)), 0xf3ecd8, 0, 33));
  if (stage === 1) {
    for (const g of p) at(g, 0, 0, 0, 0, 0, 0, 1.12, 0.82, 1);
    looseHay(p, 1.35, 0.22, 9, R);
  }
  return p;
}

/** Raggio di un tronco della catasta (m). */
const LOG = 0.18;

/** Un tronco lungo `l` con l'asse in piedi, poi messo a posto da `place`. */
function trunkLog(r: number, l: number, seed: number, place: (g: THREE.BufferGeometry) => THREE.BufferGeometry = (g) => g): Parts {
  const k = 1 + Math.sin(seed * 3.3) * 0.05;
  const e = l / 2;
  const p = [wood(place(turned([[r * 0.8 * k, -e], [r * k, -e + 0.03], [r * k, e - 0.03], [r * 0.8 * k, e]], 9)), 0x7a5232, 0.1, seed)];
  // Il taglio: legno chiaro con un anello più scuro.
  for (const s of [-1, 1]) {
    const cut = turned([[r * 0.82 * k, -0.002], [r * 0.5, 0.004], [r * 0.4, 0.004], [r * 0.28, 0.004], [0.001, 0.006]], 9);
    const face = dye(cut, (cx, _y, cz, c) => c.set(0xdcb27c).multiplyScalar((Math.hypot(cx, cz) < r * 0.45 && Math.hypot(cx, cz) > r * 0.35 ? 0.72 : 1) * (1 + Math.sin(seed * 5.1) * 0.08)));
    if (s < 0) face.rotateX(Math.PI);
    p.push(skin(SKIN.plain, place(face.translate(0, s * e, 0))));
  }
  return p;
}

/** Catasta di tronchi, lunga `len` lungo X. */
function woodpile(len: number, d: number, h: number, R: Rand, stage: PropStage): Parts {
  const p: Parts = [];
  const r = LOG;
  const log = (x: number, y: number, z: number, l: number, yaw: number, seed: number) => {
    for (const g of trunkLog(r, l, seed, (g) => at(g.rotateX(Math.PI / 2), x, y, z, 0, yaw))) p.push(stage === 2 ? loose(g) : g);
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
  for (const s of [-1, 1]) p.push(wood(at(box(0.1, h, 0.1), s * (len / 2 - 0.05), h / 2, 0, 0, 0, stage && s > 0 ? -0.25 : 0), 0x5c4128, 0.05, 3));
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
  ground(parts);
  for (const g of parts) at(g, (b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2, 0, yaw);
  return parts;
}

/** Un pezzo che si stacca da un oggetto distrutto: centrato nell'origine, con il posto da cui parte. */
export interface LoosePart {
  geos: Parts;
  shape: 'box' | 'drum';
  half: [number, number, number];
  mass: number;
  p: THREE.Vector3;
  q: THREE.Quaternion;
}

/** I pezzi che volano via quando l'oggetto crolla, dov'erano da intero. Vuoto se non ne ha: una balla si sfalda e basta. */
export function looseParts(b: Box, n: number, R: Rand): LoosePart[] {
  const w = b.maxX - b.minX;
  const d = b.maxZ - b.minZ;
  const out: LoosePart[] = [];
  const upright = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  const slab = (x: number, y: number, z: number, size: [number, number, number], mass: number, geos: Parts) =>
    out.push({ geos, shape: 'box', half: [size[0] / 2, size[1] / 2, size[2] / 2], mass, p: new THREE.Vector3(x, y, z), q: new THREE.Quaternion() });
  // I cilindri di Jolt stanno in piedi: il modello si raddrizza, e la posa di partenza lo rimette giù.
  const roller = (x: number, z: number, r: number, wide: number, rim: number, mass: number) => {
    const geos: Parts = [];
    wheel(geos, 0, 0, r, wide, rim);
    for (const g of geos) g.translate(0, -r, 0).rotateX(-Math.PI / 2);
    out.push({ geos, shape: 'drum', half: [r * 1.04, wide / 2, r * 1.04], mass, p: new THREE.Vector3(x, r * 1.05, z), q: upright.clone() });
  };
  if (b.kind === 'tractor') {
    const { body, rim } = LIVERIES[n % LIVERIES.length];
    for (const s of [-1, 1]) {
      roller(-1.15, s * 0.94, 0.8, 0.4, rim, 60);
      roller(1.35, s * 0.8, 0.5, 0.3, rim, 30);
    }
    slab(-0.97, 2.5, 0, [1.7, 0.1, 1.4], 25, [part(box(1.7, 0.1, 1.4), body, 0.08, 62)]);
    slab(0.95, 1.75, 0, [1.7, 0.1, 0.8], 20, [part(box(1.7, 0.1, 0.8), body, 0.08, 52)]);
  } else if (b.kind === 'trailer') {
    for (const s of [-1, 1]) {
      for (const x of [-1.4, 0.7]) roller(x, s * 0.88, 0.48, 0.28, 0xb8452f, 25);
      slab(-0.4, 1.45, s, [3.6, 0.16, 0.07], 14, [wood(box(3.6, 0.16, 0.07), 0xa8703f, 0.06, 3 + s)]);
    }
    for (let i = 0; i < 6; i++) slab(-1.9 + (i % 3) * 1.3, 1.36, i < 3 ? -0.5 : 0.5, [0.96, 0.62, 0.94], 18, brick(0.96, 0.62, 0.94, 0xe2c25a, i + 7, R));
  } else if (b.kind === 'wood') {
    const len = Math.max(w, d);
    const l = Math.min(w, d) - 0.1;
    for (let i = 0; i < 14; i++) {
      const row = Math.floor(i / 5);
      out.push({
        geos: trunkLog(LOG, l, i * 2 + 1), shape: 'drum', half: [LOG, l / 2, LOG], mass: 16, q: upright.clone(),
        p: new THREE.Vector3(((i % 5) - 2) * (len / 5.4) * (row % 2 ? 0.85 : 1), LOG + row * 0.38, 0),
      });
    }
  }
  // Come `coverGeometries`: i modelli si sviluppano lungo X.
  const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d > w ? -Math.PI / 2 : 0);
  for (const o of out) {
    o.p.applyQuaternion(yaw).add(new THREE.Vector3((b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2));
    o.q.premultiply(yaw);
  }
  return out;
}

export const liveryColor = (n: number): number => LIVERIES[n % LIVERIES.length].body;

/** Ciò che si aggiunge a un albero rotto: la punta scheggiata senza cima e il ceppo quando è caduto. */
export function brokenTreeGeometries({ x, z, r, kind, scale: s }: Tree, R: Rand): { jag: Parts; stump: Parts } {
  const bark = kind === 'pine' ? 0x5f3d26 : 0x74502f;
  const inside = 0xdcb27c;
  const splinters = (p: Parts, y: number, rad: number, h: number) => {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + R();
      p.push(tint(at(new THREE.ConeGeometry(rad * 0.45, h * (0.6 + R() * 0.7), 4), x + Math.sin(a) * rad * 0.5, y + h * 0.25, z + Math.cos(a) * rad * 0.5, Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2), inside, 0.1, i + 1));
    }
  };
  const jag: Parts = [];
  const top = kind === 'pine' ? 4.5 : 4.4;
  jag.push(tint(at(new THREE.CylinderGeometry(r * 0.4, r * 0.68, (top - 2.6) * s, 14), x, ((top + 2.6) / 2) * s, z), bark, 0.06, 3));
  splinters(jag, top * s, r * 0.4, 0.5 * s);
  const stump: Parts = [];
  stump.push(tint(at(new THREE.CylinderGeometry(r * 0.98, r * 1.15, 0.6, 18), x, 0.3, z), bark, 0.06, 4));
  splinters(stump, 0.6, r * 0.8, 0.35);
  for (const g of [...jag, ...stump]) skin(SKIN.woodUp, g);
  return { jag, stump };
}

/** Un albero grande: chioma alta, così la telecamera passa sotto. `r` è il raggio del tronco; `detail`: 2 nel pascolo, 1 appena fuori, 0 lontano; in `trunk` il fusto viene prima delle radici. */
export function treeGeometries(t: Pick<Tree, 'x' | 'z' | 'r' | 'kind' | 'scale'>, R: Rand, detail: 0 | 1 | 2 = 2): { trunk: Parts; crown: Parts } {
  const { x, z, r, kind, scale: s } = t;
  const trunk: Parts = [];
  const crown: Parts = [];
  const bark = new THREE.Color(kind === 'pine' ? 0x6b452b : 0x7d5735);
  const H = 2.6 * s;
  const phase = R() * 6;
  // Fusto svasato alla base, con le venature della corteccia.
  const sides = [7, 14, 20][detail];
  const rows = [[1.24, 0], [1.06, 0.07], [0.97, 0.2], [0.86, 0.45], [0.74, 0.75], [0.68, 1]] as const;
  const stem = turned(rows.map(([k, y]) => [r * k, y * H] as const), sides, (a, i) => ({ r: 1 + Math.sin(a * 5 + phase) * [0.09, 0.05, 0.03, 0.02, 0.02, 0.02][i], y: 0 }));
  trunk.push(at(dye(stem, (tx, y, tz, c) => {
    const a = Math.atan2(tx, tz);
    const vein = Math.sin(a * 10 + Math.sin(y * 1.7 + phase) * 0.9);
    // Scuro a terra e sotto la chioma.
    const k = THREE.MathUtils.smoothstep(y, -0.2, 0.9) * (1 - 0.45 * THREE.MathUtils.smoothstep(y, H * 0.6, H));
    c.copy(bark).multiplyScalar((0.94 + vein * 0.13) * (0.5 + k * 0.55));
  }), x, 0, z));
  skin(SKIN.woodUp, trunk[0]);
  if (detail === 2) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + R() * 0.6;
      const root = at(new THREE.SphereGeometry(1, 7, 5), 0, 0, 0, 0, 0, 0, r * 0.22, r * 0.24, r * 0.6);
      trunk.push(ground([tint(at(root, x + Math.sin(a) * r * 1.05, 0, z + Math.cos(a) * r * 1.05, 0.25, a), bark, 0.06, i + 1)], 0.35, 0.55)[0]);
    }
  }
  if (kind === 'pine') {
    const h = CROWNS.coneHeight;
    CROWNS.pine.forEach(([base, rad], i) => {
      crown.push(at(bough(rad * s, h * s, i % 2 ? 0x5a9c4c : 0x4d9047, i % 2 ? 0x1f4f35 : 0x1b4731, [11, 21, 28][detail], R() * 3), x, base * s, z, 0, R() * 3));
    });
  } else {
    CROWNS.round.forEach(([dx, y, dz, pr], i) => {
      // Le palle basse stanno all'ombra di quelle sopra.
      const high = i === 4 || i === 0;
      crown.push(at(foliage(pr * s, i, [1, 3, 5][detail], high ? 0xa2d45c : 0x8bc24e, 0x2b6330, R() * 6), x + dx * s, y * s, z + dz * s));
    });
  }
  for (const g of crown) skin(SKIN.leaf, g);
  return { trunk, crown };
}

/**
 * Materiale dei tronchi: si apre tra la telecamera e la propria pecora, così un
 * albero alle spalle non la copre mai a chi la guida.
 */
export class SeeThrough {
  /** xy = telecamera, zw = propria pecora (coordinate x, z del mondo). */
  private readonly view = { value: new THREE.Vector4() };
  readonly material = surfaceMat({ side: THREE.DoubleSide });

  constructor() {
    this.update(null, 0, 0);
    patch(this.material, 'see-through', (sh) => {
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
    });
  }

  update(camera: THREE.Vector3 | null, x: number, z: number): void {
    if (camera) this.view.value.set(camera.x, camera.z, x, z);
    else this.view.value.set(1e4, 1e4, 1e4, 1e4);
  }
}

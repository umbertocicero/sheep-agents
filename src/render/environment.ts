import * as THREE from 'three';
import type { World } from '../sim/world';
import { at, flatMat, merge, paint } from './geometry';
import { Breakables, crownBox } from './breakables';
import { inBreeze, breezeTime } from './breeze';
import { Flyers } from './flyers';
import { Water, troughGeometries, type Sip } from './water';
import { SeeThrough, treeGeometries } from './props';
import { SUNSET, sunShadow } from './sunShadow';
import { tallGrass } from './tallGrass';

export interface Environment {
  root: THREE.Group;
  /** Box usati dalla telecamera per non attraversare gli oggetti. */
  readonly cameraColliders: THREE.Box3[];
  readonly breakables: Breakables;
  /** `camera` nulla: nessuna propria pecora da tenere in vista. */
  /** `sips`: dove le pecore stanno bevendo. */
  update(t: number, camera: THREE.Vector3 | null, x: number, z: number, sips?: readonly Sip[]): void;
}

function rand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

export function buildEnvironment(world: World): Environment {
  const root = new THREE.Group();
  const statics: THREE.BufferGeometry[] = [];
  /** Ciò che getta un'ombra lunga sul prato, oltre agli oggetti che si rompono. */
  const casters: THREE.BufferGeometry[] = [];
  const colliders: THREE.Box3[] = [];
  const R = rand(12345);
  const W = world.halfW;
  const D = world.halfD;

  // ---------------- terreno
  const groundSize = 420;
  const seg = 84;
  const ground = new THREE.PlaneGeometry(groundSize, groundSize, seg, seg);
  ground.rotateX(-Math.PI / 2);
  const pos = ground.getAttribute('position') as THREE.BufferAttribute;
  // La riga della griglia più vicina al recinto ci si allinea, così il prato finisce sotto la staccionata.
  const cell = groundSize / seg;
  const snap = (v: number, half: number) => (Math.round(Math.abs(v) / cell) === Math.round(half / cell) ? Math.sign(v) * half : v);
  for (let i = 0; i < pos.count; i++) {
    const x = snap(pos.getX(i), W);
    const z = snap(pos.getZ(i), D);
    pos.setX(i, x);
    pos.setZ(i, z);
    const ox = Math.max(0, Math.abs(x) - (W + 6));
    const oz = Math.max(0, Math.abs(z) - (D + 6));
    const out = Math.hypot(ox, oz);
    const h = out > 0 ? Math.min(30, out * 0.12 + Math.sin(x * 0.07) * Math.cos(z * 0.05) * out * 0.06) : 0;
    pos.setY(i, h - 0.02);
  }
  const groundGeo = ground.toNonIndexed();
  groundGeo.deleteAttribute('uv');
  groundGeo.computeVertexNormals();
  const gpos = groundGeo.getAttribute('position') as THREE.BufferAttribute;
  const gcol = new Float32Array(gpos.count * 3);
  // Stesso verde dentro e fuori dal recinto: fuori cambia solo l'erba, più alta.
  const grass = new THREE.Color(0x9cc455);
  const grassDark = new THREE.Color(0x7aa549);
  const rock = new THREE.Color(0x9a8f7f);
  const tmp = new THREE.Color();
  const drink = world.troughSpots[Math.floor(world.troughSpots.length / 2)];
  for (let i = 0; i < gpos.count; i += 3) {
    const cx = (gpos.getX(i) + gpos.getX(i + 1) + gpos.getX(i + 2)) / 3;
    const cz = (gpos.getZ(i) + gpos.getZ(i + 1) + gpos.getZ(i + 2)) / 3;
    const cy = (gpos.getY(i) + gpos.getY(i + 1) + gpos.getY(i + 2)) / 3;
    tmp.copy(grass).lerp(grassDark, R() * 0.35);
    // Solo le colline lontane sfumano verso la roccia.
    tmp.lerp(rock, Math.min(1, Math.max(0, cy - 5) / 20) * 0.8);
    // Zona calpestata davanti al fienile e all'abbeveratoio
    const mud = Math.max(0, 1 - Math.hypot(cx - world.barnFront.x, cz - world.barnFront.z) / 5) + Math.max(0, 1 - Math.hypot(cx - drink.x, cz - drink.z) / 5);
    if (mud > 0) tmp.lerp(new THREE.Color(0xa58a5c), Math.min(0.7, mud));
    for (let k = 0; k < 3; k++) gcol.set([tmp.r, tmp.g, tmp.b], (i + k) * 3);
  }
  groundGeo.setAttribute('color', new THREE.BufferAttribute(gcol, 3));
  const groundMesh = new THREE.Mesh(groundGeo, flatMat());
  root.add(groundMesh);
  root.add(tallGrass(groundGeo, W, D, rand(4242)));

  // ---------------- recinzioni
  const wood = 0x8b5a34;
  const post = (x: number, z: number, seed: number) => paint(at(new THREE.BoxGeometry(0.18, 1.25, 0.18), x, 0.62, z, 0, R() * 0.3), wood, 0.06, seed);
  for (const side of world.fences) {
    const { ax, az } = side[0];
    const { bx, bz } = side[side.length - 1];
    side.forEach((f, i) => {
      if (i === 0) statics.push(post(f.ax, f.az, i));
      statics.push(post(f.bx, f.bz, i + 1));
    });
    const minX = Math.min(ax, bx) - 0.1;
    const maxX = Math.max(ax, bx) + 0.1;
    const minZ = Math.min(az, bz) - 0.1;
    const maxZ = Math.max(az, bz) + 0.1;
    colliders.push(new THREE.Box3(new THREE.Vector3(minX, 0, minZ), new THREE.Vector3(maxX, 1.3, maxZ)));
  }

  casters.push(...statics);

  // ---------------- tutto ciò che si rompe: traverse, trattori, balle, cataste, alberi
  const breakables = new Breakables(world, R, rand(777));

  // ---------------- fienile
  const beforeBarn = statics.length;
  const barn = world.boxes.find((b) => b.kind === 'barn')!;
  const bw = barn.maxX - barn.minX;
  const bd = barn.maxZ - barn.minZ;
  const bcx = (barn.minX + barn.maxX) / 2;
  const bcz = (barn.minZ + barn.maxZ) / 2;
  const wallH = 3.1;
  statics.push(paint(at(new THREE.BoxGeometry(bw, wallH, bd), bcx, wallH / 2, bcz), 0xb8452f, 0.05, 21));
  // tetto a capanna, colmo lungo X
  const roof = new THREE.BufferGeometry();
  const rh = 1.9;
  const ov = 0.5;
  const x0 = barn.minX - ov;
  const x1 = barn.maxX + ov;
  const z0 = barn.minZ - ov;
  const z1 = barn.maxZ + ov;
  const v = (x: number, y: number, z: number) => [x, y, z];
  // Ogni falda ha due facce: la gronda si vede anche da sotto.
  const tri = (a: number[], b: number[], c: number[]) => [...a, ...c, ...b, ...a, ...b, ...c];
  const ridge = wallH + rh;
  const roofVerts = [
    ...tri(v(x0, wallH, z0), v(x1, wallH, z0), v(x1, ridge, bcz)), ...tri(v(x0, wallH, z0), v(x1, ridge, bcz), v(x0, ridge, bcz)),
    ...tri(v(x1, wallH, z1), v(x0, wallH, z1), v(x0, ridge, bcz)), ...tri(v(x1, wallH, z1), v(x0, ridge, bcz), v(x1, ridge, bcz)),
  ];
  roof.setAttribute('position', new THREE.Float32BufferAttribute(roofVerts, 3));
  roof.computeVertexNormals();
  statics.push(paint(roof, 0x5b3a2e, 0.05, 22));
  // timpani
  for (const gx of [barn.minX, barn.maxX]) {
    const gable = new THREE.BufferGeometry();
    const vs = gx === barn.minX
      ? [gx, wallH, barn.minZ, gx, wallH, barn.maxZ, gx, ridge - 0.2, bcz]
      : [gx, wallH, barn.maxZ, gx, wallH, barn.minZ, gx, ridge - 0.2, bcz];
    gable.setAttribute('position', new THREE.Float32BufferAttribute(vs, 3));
    gable.computeVertexNormals();
    statics.push(paint(gable, 0xa93d29, 0, 23));
  }
  // portone sul lato ovest con croce bianca
  const doorW = 2.8;
  const doorH = 2.3;
  const frame = (w: number, h: number, d: number, y: number, z: number, tilt = 0) =>
    statics.push(paint(at(new THREE.BoxGeometry(w, h, d), barn.minX - 0.1, y, z, tilt), 0xf3ecd8, 0, 25));
  statics.push(paint(at(new THREE.BoxGeometry(0.12, doorH, doorW), barn.minX - 0.05, doorH / 2, bcz), 0x7c2c1f, 0.04, 24));
  frame(0.16, 0.16, doorW + 0.16, doorH, bcz);
  for (const s of [-1, 1]) {
    frame(0.16, doorH, 0.16, doorH / 2, bcz + (s * doorW) / 2);
    frame(0.14, 0.14, Math.hypot(doorW, doorH) - 0.15, doorH / 2, bcz, s * Math.atan2(doorH, doorW));
  }
  // finestrella del fieno
  statics.push(paint(at(new THREE.BoxGeometry(0.12, 0.8, 0.9), barn.minX - 0.05, 3.5, bcz), 0x2a1a12, 0, 26));
  colliders.push(new THREE.Box3(new THREE.Vector3(barn.minX - ov, 0, barn.minZ - ov), new THREE.Vector3(barn.maxX + ov, ridge, barn.maxZ + ov)));

  // ---------------- abbeveratoio
  const tr = world.boxes.find((b) => b.kind === 'trough')!;
  statics.push(...troughGeometries(tr));
  const water = new Water(tr);
  root.add(water.mesh);
  colliders.push(boxOf(tr));

  casters.push(...statics.slice(beforeBarn));

  // ---------------- alberi fuori dal recinto
  const see = new SeeThrough();
  const trunks: THREE.BufferGeometry[] = [];
  /** Chiome della cornice: si muovono al vento, quelle lontane no. */
  const crowns: THREE.BufferGeometry[] = [];
  const addTree = (x: number, z: number, kind: 'pine' | 'round', s: number, near: boolean) => {
    const { trunk, crown } = treeGeometries({ x, z, r: 0.45 * s, kind, scale: s }, R, near ? 1 : 0);
    (near ? crowns : statics).push(...crown);
    // I tronchi vicini non fermano la telecamera: si aprono per lasciar vedere la propria pecora.
    (near ? trunks : statics).push(...trunk);
    if (near) casters.push(...crown);
    if (near) colliders.push(crownBox({ x, z, scale: s }, 0));
  };
  for (let i = 0; i < 70; i++) {
    const a = R() * Math.PI * 2;
    const rr = D + 20 + R() * 65;
    const x = Math.cos(a) * rr * 1.2;
    const z = Math.sin(a) * rr;
    const ox = Math.max(0, Math.abs(x) - (W + 6));
    const oz = Math.max(0, Math.abs(z) - (D + 6));
    const out = Math.hypot(ox, oz);
    const y = out > 0 ? Math.min(30, out * 0.12 + Math.sin(x * 0.07) * Math.cos(z * 0.05) * out * 0.06) : 0;
    const before = statics.length;
    addTree(x, z, R() < 0.7 ? 'pine' : 'round', 1.3 + R(), false);
    for (let k = before; k < statics.length; k++) statics[k].translate(0, y - 0.2, 0);
  }
  // alberi appena fuori dal recinto (cornice)
  for (let i = 0; i < 26; i++) {
    const side = i % 4;
    const t = R() * 2 - 1;
    const off = 5 + R() * 7;
    const x = side < 2 ? t * W : (side === 2 ? -1 : 1) * (W + off);
    const z = side < 2 ? (side === 0 ? -1 : 1) * (D + off) : t * D;
    addTree(x, z, R() < 0.6 ? 'pine' : 'round', 1.4 + R() * 0.7, true);
  }

  breakables.build(see.material, trunks);
  root.add(breakables.root);

  // ---------------- montagne
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + R() * 0.2;
    const rr = 170 + R() * 40;
    // Davanti al sole che tramonta le montagne si abbassano.
    const west = Math.max(0, (Math.cos(a) * SUNSET.x + Math.sin(a) * SUNSET.z) / Math.hypot(SUNSET.x, SUNSET.z));
    const h = (45 + R() * 55) * (1 - 0.72 * THREE.MathUtils.smoothstep(west, 0.72, 0.96));
    const r = 35 + R() * 30;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    statics.push(paint(at(new THREE.ConeGeometry(r, h, 6 + Math.floor(R() * 3)), x, h / 2 - 2, z, 0, R() * 3), 0x8a8fa0, 0.06, 80 + i));
    statics.push(paint(at(new THREE.ConeGeometry(r * 0.32, h * 0.32, 6), x, h - h * 0.16 - 1.6, z, 0, R() * 3), 0xf4f1ea, 0.03, 90 + i));
  }

  // ---------------- fiori, ciuffi e sassi
  const flowers: THREE.BufferGeometry[] = [];
  const flowerColors = [0xffffff, 0xf7d046, 0xe86fa8, 0x9b7be0, 0xf08a3c];
  const covered = (x: number, z: number) => world.boxes.some((b) => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
  for (let i = 0; i < 240; i++) {
    const x = (R() * 2 - 1) * (W - 1);
    const z = (R() * 2 - 1) * (D - 1);
    if (covered(x, z)) continue;
    if (R() < 0.55) {
      flowers.push(paint(at(new THREE.ConeGeometry(0.12, 0.35, 3), x, 0.15, z, 0, R() * 3), 0x6f9f3c, 0.1, i));
    } else {
      flowers.push(paint(at(new THREE.OctahedronGeometry(0.07, 0), x, 0.12, z), flowerColors[i % flowerColors.length], 0, i));
    }
  }
  for (let i = 0; i < 10; i++) {
    const x = (R() * 2 - 1) * (W - 3);
    const z = (R() * 2 - 1) * (D - 3);
    if (covered(x, z)) continue;
    statics.push(paint(at(new THREE.DodecahedronGeometry(0.25 + R() * 0.25, 0), x, 0.08, z, R(), R()), 0x9d978b, 0.08, i));
  }

  const staticMesh = new THREE.Mesh(merge(statics), flatMat());
  const flyers = new Flyers(W, D, rand(909));
  root.add(staticMesh, sunShadow(merge(casters)), flyers.mesh);
  root.add(new THREE.Mesh(merge(flowers), inBreeze(flatMat(), 'flowers')), new THREE.Mesh(merge(crowns), inBreeze(flatMat(), 'crowns')));

  // ---------------- nuvole
  const cloudParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const a = R() * Math.PI * 2;
    const rr = 60 + R() * 70;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const y = 38 + R() * 15;
    for (let k = 0; k < 4; k++) {
      cloudParts.push(paint(at(new THREE.IcosahedronGeometry(4 + R() * 3, 0), x + k * 4.5, y + R() * 2, z + R() * 3), 0xfffaf0, 0.03, k));
    }
  }
  const clouds = new THREE.Mesh(merge(cloudParts), flatMat({ fog: false, emissive: 0x7a4438 }));
  root.add(clouds);

  let seenColliders: THREE.Box3[] | null = null;
  let allColliders = colliders;
  return {
    root,
    get cameraColliders() {
      if (seenColliders !== breakables.colliders) {
        seenColliders = breakables.colliders;
        allColliders = [...colliders, ...seenColliders];
      }
      return allColliders;
    },
    breakables,
    update(t, camera, x, z, sips = []) {
      breezeTime.value = t;
      water.ripple(sips);
      flyers.update(t);
      see.update(camera, x, z);
      clouds.rotation.y = t * 0.004;
    },
  };
}

function boxOf(b: { minX: number; maxX: number; minZ: number; maxZ: number; height: number }): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(b.minX, 0, b.minZ), new THREE.Vector3(b.maxX, b.height, b.maxZ));
}

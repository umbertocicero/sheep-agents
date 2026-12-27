import * as THREE from 'three';
import type { World } from '../sim/world';
import { BARN_EAVES, BARN_RIDGE, barnGeometries } from './barn';
import { at, ball, merge, softMat } from './geometry';
import { bladeMaterial, flowerbeds, meadowMaterial } from './meadow';
import { blotch, dye, ground as grounded, lump, tint, turned } from './soft';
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
  ground.deleteAttribute('uv');
  ground.computeVertexNormals();
  const groundGeo = ground.toNonIndexed();
  const gpos = groundGeo.getAttribute('position') as THREE.BufferAttribute;
  const gcol = new Float32Array(gpos.count * 3);
  // Stesso verde dentro e fuori dal recinto: fuori cambia solo l'erba, più alta.
  const grass = new THREE.Color(0x9cc455);
  const grassDark = new THREE.Color(0x7aa549);
  const rock = new THREE.Color(0x9a8f7f);
  const tmp = new THREE.Color();
  for (let i = 0; i < gpos.count; i++) {
    const [x, y, z] = [gpos.getX(i), gpos.getY(i), gpos.getZ(i)];
    // Il colore dipende solo dal punto, così sfuma da un triangolo all'altro.
    tmp.copy(grass).lerp(grassDark, 0.2 + blotch(x * 0.11, 0, z * 0.11) * 0.2);
    // Solo le colline lontane sfumano verso la roccia.
    tmp.lerp(rock, Math.min(1, Math.max(0, y - 5) / 20) * 0.8);
    tmp.toArray(gcol, i * 3);
  }
  groundGeo.setAttribute('color', new THREE.BufferAttribute(gcol, 3));
  const groundMesh = new THREE.Mesh(groundGeo, meadowMaterial(world, rand(31)));
  root.add(groundMesh);
  root.add(tallGrass(groundGeo, W, D, rand(4242)));

  // ---------------- recinzioni
  const wood = 0x8b5a34;
  // Pali tondi con la testa bombata, ognuno piantato un po' a modo suo.
  const post = (x: number, z: number, seed: number) => grounded([tint(
    at(turned([[0.125, 0], [0.11, 0.3], [0.105, 1.16], [0.07, 1.23], [0.001, 1.25]], 9), x, 0, z, (R() - 0.5) * 0.07, R() * 3, (R() - 0.5) * 0.07), wood, 0.08, seed * 7 + x + z)], 0.5)[0];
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
  const barn = world.boxes.find((b) => b.kind === 'barn')!;
  const { parts: barnParts, casters: barnCasters } = barnGeometries(barn, rand(2024));
  statics.push(...barnParts);
  casters.push(...barnCasters);
  const ov = BARN_EAVES;
  colliders.push(new THREE.Box3(new THREE.Vector3(barn.minX - ov, 0, barn.minZ - ov), new THREE.Vector3(barn.maxX + ov, BARN_RIDGE, barn.maxZ + ov)));

  // ---------------- abbeveratoio
  const tr = world.boxes.find((b) => b.kind === 'trough')!;
  const troughParts = troughGeometries(tr);
  statics.push(...troughParts);
  casters.push(...troughParts);
  const water = new Water(tr);
  root.add(water.mesh);
  colliders.push(boxOf(tr));

  // ---------------- alberi fuori dal recinto
  const see = new SeeThrough();
  const trunks: THREE.BufferGeometry[] = [];
  /** Chiome della cornice: si muovono al vento, quelle lontane no. */
  const crowns: THREE.BufferGeometry[] = [];
  const Q = rand(606);
  const addTree = (x: number, z: number, kind: 'pine' | 'round', s: number, near: boolean) => {
    const { trunk, crown } = treeGeometries({ x, z, r: 0.45 * s, kind, scale: s }, R, near ? 1 : 0);
    (near ? crowns : statics).push(...crown);
    // I tronchi vicini non fermano la telecamera: si aprono per lasciar vedere la propria pecora.
    (near ? trunks : statics).push(...trunk);
    // Per l'ombra basta la sagoma.
    if (near) casters.push(...treeGeometries({ x, z, r: 0.45 * s, kind, scale: s }, Q, 0).crown);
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
    statics.push(at(mountain(r, h, i * 1.7), x, -2, z, 0, R() * 3));
  }

  // ---------------- fiori, ciuffi e sassi
  const flowers = flowerbeds(world, grass, rand(5150));
  const covered = (x: number, z: number) => world.boxes.some((b) => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
  for (let i = 0; i < 10; i++) {
    const x = (R() * 2 - 1) * (W - 3);
    const z = (R() * 2 - 1) * (D - 3);
    if (covered(x, z)) continue;
    const size = 0.25 + R() * 0.25;
    const stone = at(lump(i * 3.1, 3, 0.2), x, size * 0.25, z, 0, R() * 6, 0, size * 1.2, size * 0.75, size);
    const [gray, moss] = [new THREE.Color(0xa8a196), new THREE.Color(0x7f9a4c)];
    // Muschio in cima, scuro dove tocca terra.
    statics.push(...grounded([dye(stone, (sx, y, sz, c) => c.copy(gray).lerp(moss, THREE.MathUtils.smoothstep(y / size + blotch(sx * 9, 0, sz * 9) * 0.25, 0.72, 0.95) * 0.75).multiplyScalar(1 + blotch(sx * 6, y * 6, sz * 6) * 0.08))], size * 0.7, 0.55));
  }

  const staticMesh = new THREE.Mesh(merge(statics), softMat());
  const flyers = new Flyers(W, D, rand(909));
  root.add(staticMesh, sunShadow(merge(casters)), flyers.mesh);
  root.add(new THREE.Mesh(flowers, inBreeze(bladeMaterial(), 'flowers')), new THREE.Mesh(merge(crowns), inBreeze(softMat(), 'crowns')));

  // ---------------- nuvole
  const cloudParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const a = R() * Math.PI * 2;
    const rr = 60 + R() * 70;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const y = 38 + R() * 15;
    for (let k = 0; k < 4; k++) {
      // Più grandi in mezzo, piatte sotto.
      const size = (4 + R() * 2.5) * (k === 1 || k === 2 ? 1.25 : 0.8);
      cloudParts.push(ball(0xfffaf0, x + k * 4.5, y + size * 0.35, z + R() * 3, size, size * 0.72, size, 2));
    }
  }
  const clouds = new THREE.Mesh(merge(cloudParts), softMat({ fog: false, emissive: 0x7a4438 }));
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

/** Montagna dai fianchi ondulati, con la neve che scende a lingue dalla cima. */
function mountain(r: number, h: number, seed: number): THREE.BufferGeometry {
  const profile = [[1, 0], [0.8, 0.14], [0.62, 0.3], [0.46, 0.46], [0.33, 0.6], [0.22, 0.73], [0.13, 0.85], [0.06, 0.95], [0.001, 1]] as const;
  const g = turned(profile.map(([x, y]) => [x * r, y * h] as const), 28, (a, i) => ({
    r: 1 + (Math.sin(a * 3 + seed) * 0.12 + Math.sin(a * 7 + seed * 2 + i * 0.5) * 0.1) * Math.min(1, (8 - i) / 3),
    y: Math.sin(a * 2 + seed * 3 + i) * h * 0.012 * Math.min(1, 8 - i),
  }));
  const [foot, stone, snow] = [new THREE.Color(0x7f9a78), new THREE.Color(0x8d8fa6), new THREE.Color(0xfaf6f0)];
  return dye(g, (x, y, z, c) => {
    const a = Math.atan2(x, z);
    const t = y / h;
    c.copy(foot).lerp(stone, THREE.MathUtils.smoothstep(t, 0.05, 0.4));
    c.lerp(snow, THREE.MathUtils.smoothstep(t + Math.sin(a * 7 + seed * 2) * 0.09, 0.62, 0.7));
  });
}

function boxOf(b: { minX: number; maxX: number; minZ: number; maxZ: number; height: number }): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(b.minX, 0, b.minZ), new THREE.Vector3(b.maxX, b.height, b.maxZ));
}

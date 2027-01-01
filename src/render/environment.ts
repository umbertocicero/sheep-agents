import * as THREE from 'three';
import type { World } from '../sim/world';
import { BARN_EAVES, BARN_RIDGE, barnGeometries } from './barn';
import { at, merge } from './geometry';
import { siloGeometries } from './silo';
import { farHills, hillHeight } from './terrain';
import { SKIN, skin, surfaceMat } from './surface';
import { bladeMaterial, flowerbeds, meadowMaterial } from './meadow';
import { blotch, dye, ground as grounded, lump, tint, turned } from './soft';
import { Breakables, crownBox } from './breakables';
import { inBreeze, breezeTime } from './breeze';
import { Flyers } from './flyers';
import { floored, floorGeometries } from './footing';
import { Water, troughGeometries, type Sip } from './water';
import { SeeThrough, treeGeometries } from './props';
import { stillShadow } from './sunShadow';
import { tallGrass } from './tallGrass';

export interface Environment {
  root: THREE.Group;
  /** Box usati dalla telecamera per non attraversare gli oggetti. */
  readonly cameraColliders: THREE.Box3[];
  readonly breakables: Breakables;
  readonly flyers: Flyers;
  /** Tronchi appena fuori dal recinto. */
  readonly outerTrees: readonly { x: number; z: number; r: number }[];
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

/** Il prato dipinto da solo costa quanto metà del pascolo: chi vuole lo prepara prima. */
export const paintMeadow = (world: World): THREE.Material => meadowMaterial(world, rand(31));

export function buildEnvironment(world: World, meadow = paintMeadow(world)): Environment {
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
    pos.setY(i, hillHeight(x, z, W, D) - 0.02);
  }
  ground.deleteAttribute('uv');
  ground.computeVertexNormals();
  const groundGeo = ground.toNonIndexed();
  const gpos = groundGeo.getAttribute('position') as THREE.BufferAttribute;
  const gcol = new Float32Array(gpos.count * 3);
  // Stesso verde dentro e fuori dal recinto: fuori cambia solo l'erba, più alta.
  const grass = new THREE.Color(0x89b83a);
  const grassDark = new THREE.Color(0x659a30);
  const tmp = new THREE.Color();
  for (let i = 0; i < gpos.count; i++) {
    const [x, z] = [gpos.getX(i), gpos.getZ(i)];
    // Il colore dipende solo dal punto, così sfuma da un triangolo all'altro.
    tmp.copy(grass).lerp(grassDark, 0.2 + blotch(x * 0.11, 0, z * 0.11) * 0.2);
    tmp.toArray(gcol, i * 3);
  }
  groundGeo.setAttribute('color', new THREE.BufferAttribute(gcol, 3));
  const groundMesh = new THREE.Mesh(groundGeo, meadow);
  root.add(groundMesh);
  root.add(tallGrass(groundGeo, W, D, rand(4242)));

  // ---------------- recinzioni
  const wood = 0x8b5a34;
  // Pali tondi con la testa bombata, ognuno piantato un po' a modo suo.
  const post = (x: number, z: number, seed: number) => grounded([skin(SKIN.woodUp, tint(
    at(turned([[0.125, 0], [0.11, 0.3], [0.105, 1.16], [0.07, 1.23], [0.001, 1.25]], 9), x, 0, z, (R() - 0.5) * 0.07, R() * 3, (R() - 0.5) * 0.07), wood, 0.08, seed * 7 + x + z))], 0.5)[0];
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

  // ---------------- lastre a terra
  statics.push(...floorGeometries(world, rand(88)));

  // ---------------- alberi fuori dal recinto
  const see = new SeeThrough();
  const trunks: THREE.BufferGeometry[] = [];
  /** Chiome della cornice: si muovono al vento, quelle lontane no. */
  const crowns: THREE.BufferGeometry[] = [];
  const Q = rand(606);
  const outerTrees: { x: number; z: number; r: number }[] = [];
  const addTree = (x: number, z: number, kind: 'pine' | 'round', s: number, near: boolean) => {
    outerTrees.push({ x, z, r: 0.45 * s });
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
    const y = hillHeight(x, z, W, D);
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

  // ---------------- silo sulla collina dietro il fienile: un punto di riferimento, fuori dal gioco
  const silo = { x: Math.sign(barn.minX + barn.maxX) * (W + 16), z: Math.sign(barn.minZ + barn.maxZ) * (D + 34) };
  for (const g of siloGeometries()) statics.push(g.translate(silo.x, hillHeight(silo.x, silo.z, W, D) - 0.3, silo.z));

  breakables.build(see.material, trunks);
  root.add(breakables.root);

  // ---------------- colline lontane
  statics.push(farHills());

  // ---------------- fiori, ciuffi e sassi
  const flowers = flowerbeds(world, grass, rand(5150));
  // Un sasso davanti a dove si beve sembrerebbe un ostacolo.
  const paved = floored(world, 1.2);
  const covered = (x: number, z: number) => paved(x, z) || world.boxes.some((b) => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
  for (let i = 0; i < 10; i++) {
    const x = (R() * 2 - 1) * (W - 3);
    const z = (R() * 2 - 1) * (D - 3);
    if (covered(x, z)) continue;
    const size = 0.25 + R() * 0.25;
    const stone = at(lump(i * 3.1, 3, 0.2), x, size * 0.25, z, 0, R() * 6, 0, size * 1.2, size * 0.75, size);
    const [gray, moss] = [new THREE.Color(0xa8a196), new THREE.Color(0x7f9a4c)];
    // Muschio in cima, scuro dove tocca terra.
    statics.push(...grounded([skin(SKIN.stone, dye(stone, (sx, y, sz, c) => c.copy(gray).lerp(moss, THREE.MathUtils.smoothstep(y / size + blotch(sx * 9, 0, sz * 9) * 0.25, 0.72, 0.95) * 0.75).multiplyScalar(1 + blotch(sx * 6, y * 6, sz * 6) * 0.08)))], size * 0.7, 0.55));
  }

  const staticMesh = new THREE.Mesh(merge(statics), surfaceMat());
  const flyers = new Flyers(W, D, rand(909));
  root.add(staticMesh, stillShadow(merge(casters)), flyers.mesh);
  root.add(new THREE.Mesh(flowers, inBreeze(bladeMaterial(), 'flowers')), new THREE.Mesh(merge(crowns), inBreeze(surfaceMat(), 'crowns')));

  let seenColliders: THREE.Box3[] | null = null;
  let allColliders = colliders;
  return {
    root,
    outerTrees,
    get cameraColliders() {
      if (seenColliders !== breakables.colliders) {
        seenColliders = breakables.colliders;
        allColliders = [...colliders, ...seenColliders];
      }
      return allColliders;
    },
    breakables,
    flyers,
    update(t, camera, x, z, sips = []) {
      breezeTime.value = t;
      water.ripple(sips);
      flyers.update(t);
      see.update(camera, x, z);
    },
  };
}

function boxOf(b: { minX: number; maxX: number; minZ: number; maxZ: number; height: number }): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(b.minX, 0, b.minZ), new THREE.Vector3(b.maxX, b.height, b.maxZ));
}

import * as THREE from 'three';
import type { World } from '../sim/world';
import { at, flatMat, merge, paint } from './geometry';

export interface Environment {
  root: THREE.Group;
  /** Box usati dalla telecamera per non attraversare gli oggetti. */
  cameraColliders: THREE.Box3[];
  outerGates: THREE.Group[];
  innerGate: THREE.Group;
  update(t: number): void;
  slamGate(x: number): void;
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
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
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
  const grassA = new THREE.Color(0x8fbf4f);
  const grassB = new THREE.Color(0xa9c95a);
  const grassOut = new THREE.Color(0x7aa549);
  const rock = new THREE.Color(0x9a8f7f);
  const tmp = new THREE.Color();
  for (let i = 0; i < gpos.count; i += 3) {
    const cx = (gpos.getX(i) + gpos.getX(i + 1) + gpos.getX(i + 2)) / 3;
    const cz = (gpos.getZ(i) + gpos.getZ(i + 1) + gpos.getZ(i + 2)) / 3;
    const cy = (gpos.getY(i) + gpos.getY(i + 1) + gpos.getY(i + 2)) / 3;
    const inside = Math.abs(cx) < W && Math.abs(cz) < D;
    if (inside) tmp.copy(cx < 0 ? grassA : grassB).lerp(grassOut, R() * 0.35);
    else tmp.copy(grassOut).lerp(rock, Math.min(1, cy / 25) * 0.8 + R() * 0.1);
    // Zona calpestata vicino al cancello e all'abbeveratoio
    const mud = Math.max(0, 1 - Math.hypot(cx, cz) / 5) + Math.max(0, 1 - Math.hypot(cx + 22.7, cz - 14) / 5);
    if (mud > 0) tmp.lerp(new THREE.Color(0xa58a5c), Math.min(0.7, mud));
    for (let k = 0; k < 3; k++) gcol.set([tmp.r, tmp.g, tmp.b], (i + k) * 3);
  }
  groundGeo.setAttribute('color', new THREE.BufferAttribute(gcol, 3));
  const groundMesh = new THREE.Mesh(groundGeo, flatMat());
  root.add(groundMesh);

  // ---------------- recinzioni
  const wood = 0x8b5a34;
  const woodLight = 0xa8703f;
  const fenceSegs: [number, number, number, number][] = [
    [-W, -D, W, -D], [-W, D, W, D],
    [-W, -D, -W, -2.2], [-W, 2.2, -W, D], [W, -D, W, -2.2], [W, 2.2, W, D],
    [0, -D, 0, -world.gateHalf], [0, world.gateHalf, 0, D],
  ];
  for (const [ax, az, bx, bz] of fenceSegs) {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 2.5));
    const yaw = Math.atan2(bx - ax, bz - az);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      statics.push(paint(at(new THREE.BoxGeometry(0.18, 1.25, 0.18), x, 0.62, z, 0, R() * 0.3), wood, 0.06, i));
    }
    for (const y of [0.45, 0.95]) {
      statics.push(paint(at(new THREE.BoxGeometry(0.08, 0.13, len), (ax + bx) / 2, y, (az + bz) / 2, 0, yaw), woodLight, 0.05, 7));
    }
    const minX = Math.min(ax, bx) - 0.1;
    const maxX = Math.max(ax, bx) + 0.1;
    const minZ = Math.min(az, bz) - 0.1;
    const maxZ = Math.max(az, bz) + 0.1;
    colliders.push(new THREE.Box3(new THREE.Vector3(minX, 0, minZ), new THREE.Vector3(maxX, 1.3, maxZ)));
  }

  // Cancello stretto tra i prati: ante aperte e appoggiate alla recinzione.
  const innerGate = new THREE.Group();
  for (const s of [-1, 1]) {
    const leaf = gateLeaf(world.gateHalf, 0xc98d4f);
    leaf.position.set(0.18, 0, s * world.gateHalf);
    leaf.rotation.y = s > 0 ? 0 : Math.PI;
    innerGate.add(leaf);
  }
  // Arco sopra il cancello
  statics.push(paint(at(new THREE.BoxGeometry(0.22, 2.1, 0.22), 0, 1.05, -world.gateHalf - 0.05), wood, 0.05, 1));
  statics.push(paint(at(new THREE.BoxGeometry(0.22, 2.1, 0.22), 0, 1.05, world.gateHalf + 0.05), wood, 0.05, 2));
  statics.push(paint(at(new THREE.BoxGeometry(0.2, 0.2, world.gateHalf * 2 + 0.6), 0, 2.15, 0), woodLight, 0.05, 3));
  root.add(innerGate);

  // Cancelli perimetrali (chiusi) che possono sbattere.
  const outerGates: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const g = new THREE.Group();
    const l1 = gateLeaf(4.4, 0xd0a060);
    l1.position.set(0, 0, -2.2);
    g.add(l1);
    g.position.set(sx * W, 0, 0);
    root.add(g);
    outerGates.push(g);
  }

  // ---------------- fienile
  const barn = world.boxes.find((b) => b.name === 'barn')!;
  const bw = barn.maxX - barn.minX;
  const bd = barn.maxZ - barn.minZ;
  const bcx = (barn.minX + barn.maxX) / 2;
  const bcz = (barn.minZ + barn.maxZ) / 2;
  const wallH = 4.6;
  statics.push(paint(at(new THREE.BoxGeometry(bw, wallH, bd), bcx, wallH / 2, bcz), 0xb8452f, 0.05, 21));
  // tetto a capanna, colmo lungo X
  const roof = new THREE.BufferGeometry();
  const rh = 3.0;
  const ov = 0.5;
  const x0 = barn.minX - ov;
  const x1 = barn.maxX + ov;
  const z0 = barn.minZ - ov;
  const z1 = barn.maxZ + ov;
  const v = (x: number, y: number, z: number) => [x, y, z];
  const tri = (...p: number[][]) => p.flat();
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
      ? [gx, wallH, barn.maxZ, gx, wallH, barn.minZ, gx, ridge - 0.2, bcz]
      : [gx, wallH, barn.minZ, gx, wallH, barn.maxZ, gx, ridge - 0.2, bcz];
    gable.setAttribute('position', new THREE.Float32BufferAttribute(vs, 3));
    gable.computeVertexNormals();
    statics.push(paint(gable, 0xa93d29, 0, 23));
  }
  // portone sul lato ovest con croce bianca
  const dz = world.barnFront.z;
  statics.push(paint(at(new THREE.BoxGeometry(0.12, 3.4, 4.2), barn.minX - 0.05, 1.7, dz), 0x7c2c1f, 0.04, 24));
  statics.push(paint(at(new THREE.BoxGeometry(0.16, 0.2, 4.4), barn.minX - 0.1, 3.45, dz), 0xf3ecd8, 0, 25));
  statics.push(paint(at(new THREE.BoxGeometry(0.16, 3.5, 0.2), barn.minX - 0.1, 1.7, dz - 2.15), 0xf3ecd8, 0, 25));
  statics.push(paint(at(new THREE.BoxGeometry(0.16, 3.5, 0.2), barn.minX - 0.1, 1.7, dz + 2.15), 0xf3ecd8, 0, 25));
  statics.push(paint(at(new THREE.BoxGeometry(0.14, 0.18, 5.2), barn.minX - 0.1, 1.7, dz, 0.68), 0xf3ecd8, 0, 25));
  statics.push(paint(at(new THREE.BoxGeometry(0.14, 0.18, 5.2), barn.minX - 0.1, 1.7, dz, -0.68), 0xf3ecd8, 0, 25));
  // finestrella del fieno
  statics.push(paint(at(new THREE.BoxGeometry(0.12, 1.1, 1.3), barn.minX - 0.05, 5.4, bcz), 0x2a1a12, 0, 26));
  colliders.push(new THREE.Box3(new THREE.Vector3(barn.minX - ov, 0, barn.minZ - ov), new THREE.Vector3(barn.maxX + ov, ridge, barn.maxZ + ov)));

  // balle di fieno
  const hay = world.boxes.find((b) => b.name === 'hay')!;
  for (let i = 0; i < 3; i++) {
    const hx = hay.minX + 0.45 + (i % 2) * 0.9;
    const hz = hay.minZ + 0.9;
    const hy = i < 2 ? 0.45 : 1.2;
    statics.push(paint(at(new THREE.CylinderGeometry(0.45, 0.45, 1.6, 8), i < 2 ? hx : hay.minX + 0.9, hy, hz, Math.PI / 2), 0xe2c25a, 0.08, 30 + i));
  }
  colliders.push(boxOf(hay));

  // ---------------- abbeveratoio
  const tr = world.boxes.find((b) => b.name === 'trough')!;
  const tw = tr.maxX - tr.minX;
  const td = tr.maxZ - tr.minZ;
  const tcx = (tr.minX + tr.maxX) / 2;
  const tcz = (tr.minZ + tr.maxZ) / 2;
  statics.push(paint(at(new THREE.BoxGeometry(tw, 0.55, td), tcx, 0.35, tcz), 0x7a5a3a, 0.05, 40));
  for (const sx of [-1, 1]) statics.push(paint(at(new THREE.BoxGeometry(0.15, 0.3, td + 0.1), tcx + sx * (tw / 2 - 0.2), 0.12, tcz), 0x5c4128, 0, 41));
  const water = new THREE.Mesh(new THREE.PlaneGeometry(tw - 0.2, td - 0.2), new THREE.MeshLambertMaterial({ color: 0x5fa8d8, emissive: 0x16384d }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(tcx, 0.64, tcz);
  root.add(water);
  colliders.push(boxOf(tr));

  // ---------------- trattore
  const tc = world.boxes.find((b) => b.name === 'tractor')!;
  const cx = (tc.minX + tc.maxX) / 2;
  const cz = (tc.minZ + tc.maxZ) / 2;
  const red = 0xd9542b;
  statics.push(paint(at(new THREE.BoxGeometry(2.2, 0.9, 1.1), cx + 0.6, 1.05, cz), red, 0.05, 50));
  statics.push(paint(at(new THREE.BoxGeometry(1.4, 0.7, 1.5), cx - 0.9, 1.0, cz), red, 0.05, 51));
  statics.push(paint(at(new THREE.BoxGeometry(1.2, 0.08, 1.5), cx - 0.9, 2.45, cz), red, 0.05, 52));
  for (const [ox, oz] of [[-0.35, -0.65], [-1.45, -0.65], [-0.35, 0.65], [-1.45, 0.65]]) {
    statics.push(paint(at(new THREE.BoxGeometry(0.07, 1.1, 0.07), cx + ox, 1.9, cz + oz), 0x333333, 0, 53));
  }
  statics.push(paint(at(new THREE.BoxGeometry(0.7, 0.5, 0.6), cx - 0.9, 1.55, cz), 0x3a2e2a, 0, 54));
  statics.push(paint(at(new THREE.CylinderGeometry(0.07, 0.07, 0.8, 6), cx + 1.0, 1.85, cz + 0.35), 0x333333, 0, 55));
  for (const sz of [-1, 1]) {
    statics.push(paint(at(new THREE.CylinderGeometry(0.85, 0.85, 0.45, 10), cx - 1.0, 0.85, cz + sz * 0.98, Math.PI / 2), 0x2a2a2a, 0.04, 56));
    statics.push(paint(at(new THREE.CylinderGeometry(0.42, 0.42, 0.47, 8), cx - 1.0, 0.85, cz + sz * 0.98, Math.PI / 2), 0xe9c046, 0, 57));
    statics.push(paint(at(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 10), cx + 1.35, 0.45, cz + sz * 0.72, Math.PI / 2), 0x2a2a2a, 0.04, 58));
  }
  statics.push(paint(at(new THREE.BoxGeometry(0.1, 0.25, 0.3), cx + 1.72, 1.2, cz), 0xfff2b0, 0, 59));
  colliders.push(new THREE.Box3(new THREE.Vector3(tc.minX, 0, tc.minZ), new THREE.Vector3(tc.maxX, 2.6, tc.maxZ)));

  // ---------------- alberi
  const addTree = (x: number, z: number, kind: 'pine' | 'round', s: number, collide: boolean) => {
    statics.push(paint(at(new THREE.CylinderGeometry(0.22 * s, 0.32 * s, 1.6 * s, 6), x, 0.8 * s, z), 0x6b4428, 0.05, Math.floor(x * 10)));
    if (kind === 'pine') {
      for (let i = 0; i < 3; i++) {
        const r = (1.7 - i * 0.45) * s;
        statics.push(paint(at(new THREE.ConeGeometry(r, 1.9 * s, 7), x, (1.9 + i * 1.15) * s, z, 0, R() * 3), 0x2f6b3a, 0.08, i + 60));
      }
    } else {
      statics.push(paint(at(new THREE.IcosahedronGeometry(1.6 * s, 0), x, 2.9 * s, z, R(), R()), 0x5c9a3a, 0.1, 70));
      statics.push(paint(at(new THREE.IcosahedronGeometry(1.0 * s, 0), x + 0.8 * s, 2.4 * s, z + 0.3 * s, R(), R()), 0x6aa843, 0.1, 71));
    }
    if (collide) {
      colliders.push(new THREE.Box3(new THREE.Vector3(x - 0.35 * s, 0, z - 0.35 * s), new THREE.Vector3(x + 0.35 * s, 1.6 * s, z + 0.35 * s)));
      colliders.push(new THREE.Box3(new THREE.Vector3(x - 1.3 * s, 1.5 * s, z - 1.3 * s), new THREE.Vector3(x + 1.3 * s, 4.5 * s, z + 1.3 * s)));
    }
  };
  for (const t of world.trees) addTree(t.x, t.z, t.kind, t.scale, true);
  for (let i = 0; i < 70; i++) {
    const a = R() * Math.PI * 2;
    const rr = 55 + R() * 60;
    const x = Math.cos(a) * rr * 1.2;
    const z = Math.sin(a) * rr;
    const ox = Math.max(0, Math.abs(x) - (W + 6));
    const oz = Math.max(0, Math.abs(z) - (D + 6));
    const out = Math.hypot(ox, oz);
    const y = out > 0 ? Math.min(30, out * 0.12 + Math.sin(x * 0.07) * Math.cos(z * 0.05) * out * 0.06) : 0;
    const before = statics.length;
    addTree(x, z, R() < 0.7 ? 'pine' : 'round', 1 + R() * 0.8, false);
    for (let k = before; k < statics.length; k++) statics[k].translate(0, y - 0.2, 0);
  }
  // alberi appena fuori dal recinto (cornice)
  for (let i = 0; i < 26; i++) {
    const side = i % 4;
    const t = R() * 2 - 1;
    const off = 4 + R() * 6;
    const x = side < 2 ? t * W : (side === 2 ? -1 : 1) * (W + off);
    const z = side < 2 ? (side === 0 ? -1 : 1) * (D + off) : t * D;
    addTree(x, z, R() < 0.6 ? 'pine' : 'round', 0.9 + R() * 0.6, true);
  }

  // ---------------- montagne
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + R() * 0.2;
    const rr = 170 + R() * 40;
    const h = 45 + R() * 55;
    const r = 35 + R() * 30;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    statics.push(paint(at(new THREE.ConeGeometry(r, h, 6 + Math.floor(R() * 3)), x, h / 2 - 2, z, 0, R() * 3), 0x8a8fa0, 0.06, 80 + i));
    statics.push(paint(at(new THREE.ConeGeometry(r * 0.32, h * 0.32, 6), x, h - h * 0.16 - 1.6, z, 0, R() * 3), 0xf4f1ea, 0.03, 90 + i));
  }

  // ---------------- fiori, ciuffi e sassi
  const flowerColors = [0xffffff, 0xf7d046, 0xe86fa8, 0x9b7be0, 0xf08a3c];
  for (let i = 0; i < 420; i++) {
    const x = (R() * 2 - 1) * (W - 1);
    const z = (R() * 2 - 1) * (D - 1);
    if (R() < 0.55) {
      statics.push(paint(at(new THREE.ConeGeometry(0.12, 0.35, 3), x, 0.15, z, 0, R() * 3), 0x6f9f3c, 0.1, i));
    } else {
      statics.push(paint(at(new THREE.OctahedronGeometry(0.07, 0), x, 0.12, z), flowerColors[i % flowerColors.length], 0, i));
    }
  }
  for (let i = 0; i < 14; i++) {
    const x = (R() * 2 - 1) * (W - 3);
    const z = (R() * 2 - 1) * (D - 3);
    if (Math.abs(x) < 3) continue;
    statics.push(paint(at(new THREE.DodecahedronGeometry(0.25 + R() * 0.25, 0), x, 0.08, z, R(), R()), 0x9d978b, 0.08, i));
  }

  const staticMesh = new THREE.Mesh(merge(statics), flatMat());
  root.add(staticMesh);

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
  const clouds = new THREE.Mesh(merge(cloudParts), flatMat({ fog: false }));
  root.add(clouds);

  const slams: { g: THREE.Group; t0: number }[] = [];
  let lastT = 0;
  return {
    root,
    cameraColliders: colliders,
    outerGates,
    innerGate,
    update(t: number) {
      lastT = t;
      clouds.rotation.y = t * 0.004;
      water.position.y = 0.64 + Math.sin(t * 2) * 0.01;
      for (const s of slams) {
        const k = t - s.t0;
        const leaf = s.g.children[0];
        leaf.rotation.y = k < 1.2 ? Math.sin(k * 22) * 0.35 * Math.exp(-k * 3) : 0;
      }
    },
    slamGate(x: number) {
      const g = outerGates[x < 0 ? 0 : 1];
      const existing = slams.find((s) => s.g === g);
      if (existing) existing.t0 = lastT;
      else slams.push({ g, t0: lastT });
    },
  };
}

function boxOf(b: { minX: number; maxX: number; minZ: number; maxZ: number; height: number }): THREE.Box3 {
  return new THREE.Box3(new THREE.Vector3(b.minX, 0, b.minZ), new THREE.Vector3(b.maxX, b.height, b.maxZ));
}

/** Anta di cancello lunga `len` lungo +Z, incernierata all'origine. */
function gateLeaf(len: number, color: number): THREE.Group {
  const g = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [];
  for (const y of [0.35, 0.75, 1.1]) parts.push(paint(at(new THREE.BoxGeometry(0.07, 0.12, len), 0, y, len / 2), color, 0.05, 1));
  parts.push(paint(at(new THREE.BoxGeometry(0.08, 1.15, 0.1), 0, 0.65, 0.05), color, 0.05, 2));
  parts.push(paint(at(new THREE.BoxGeometry(0.08, 1.15, 0.1), 0, 0.65, len - 0.05), color, 0.05, 3));
  parts.push(paint(at(new THREE.BoxGeometry(0.06, 0.1, Math.hypot(len, 0.8)), 0, 0.72, len / 2, Math.atan2(0.8, len)), color, 0.05, 4));
  const m = new THREE.Mesh(merge(parts), flatMat());
  g.add(m);
  return g;
}

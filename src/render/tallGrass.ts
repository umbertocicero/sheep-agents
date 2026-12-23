import * as THREE from 'three';
import { inBreeze } from './breeze';

/** Fascia d'erba alta fuori dal recinto (m): fitta fino a `FULL`, poi si dirada fino a `END`. */
const CLEAR = 0.3;
const FULL = 9;
const END = 34;
/** Ciuffi al metro quadro dove l'erba è fitta. */
const DENSITY = 1;
/** Fili di un ciuffo: posizione, inclinazione e altezza (m). */
const BLADES = [
  { x: 0, z: 0, lean: 0.08, h: 0.78, a: 0.3 },
  { x: 0.13, z: 0.06, lean: 0.24, h: 0.6, a: 2.2 },
  { x: -0.12, z: 0.08, lean: 0.22, h: 0.64, a: 4.1 },
];
const WIDTH = 0.17;
const SECTORS = 12;

/**
 * Erba alta tutto attorno al pascolo, appoggiata ai triangoli del terreno e tinta come loro:
 * dentro e fuori il prato ha lo stesso colore, cambia solo l'altezza. È divisa in
 * spicchi attorno al centro: quelli fuori dall'inquadratura non si disegnano.
 */
export function tallGrass(ground: THREE.BufferGeometry, halfW: number, halfD: number, R: () => number): THREE.Group {
  const pos = ground.getAttribute('position');
  const col = ground.getAttribute('color');
  const [a, b, c, p, scale] = Array.from({ length: 5 }, () => new THREE.Vector3());
  const up = new THREE.Vector3(0, 1, 0);
  const turn = new THREE.Quaternion();
  const sectors = Array.from({ length: SECTORS }, () => ({ matrices: [] as THREE.Matrix4[], colors: [] as THREE.Color[] }));
  const beyond = (v: THREE.Vector3) => Math.hypot(Math.max(0, Math.abs(v.x) - halfW), Math.max(0, Math.abs(v.z) - halfD));
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    if (Math.min(beyond(a), beyond(b), beyond(c)) > END) continue;
    const area = Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
    for (let n = Math.floor(area * DENSITY + R()); n > 0; n--) {
      const u = Math.sqrt(R());
      const v = R();
      p.set(0, 0, 0).addScaledVector(a, 1 - u).addScaledVector(b, u * (1 - v)).addScaledVector(c, u * v);
      const d = beyond(p);
      if (d < CLEAR || R() > (END - d) / (END - FULL)) continue;
      const s = 0.7 + R() * 0.6;
      turn.setFromAxisAngle(up, R() * Math.PI * 2);
      const { matrices, colors } = sectors[Math.floor((Math.atan2(p.z, p.x) / (Math.PI * 2) + 1) * SECTORS) % SECTORS];
      matrices.push(new THREE.Matrix4().compose(p, turn, scale.set(s, s * (0.8 + R() * 0.4), s)));
      colors.push(new THREE.Color().fromBufferAttribute(col, i).multiplyScalar(0.94 + R() * 0.12));
    }
  }
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  // Il retro di un filo prende la stessa luce del davanti, invece di quella dal basso.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  };
  inBreeze(material, 'grass');
  const geometry = tuft();
  const group = new THREE.Group();
  for (const { matrices, colors } of sectors) {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    colors.forEach((k, i) => mesh.setColorAt(i, k));
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

/** Un triangolo per filo, visibile dai due lati. Le normali guardano in su: la luce è quella del prato. */
function tuft(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const normal: number[] = [];
  for (const { x, z, lean, h, a } of BLADES) {
    const dx = (Math.cos(a) * WIDTH) / 2;
    const dz = (Math.sin(a) * WIDTH) / 2;
    const left = [x - dx, -0.05, z - dz];
    const right = [x + dx, -0.05, z + dz];
    const tip = [x - Math.sin(a) * lean, h, z + Math.cos(a) * lean];
    pos.push(...left, ...right, ...tip);
    for (let i = 0; i < 3; i++) {
      // Più scuro alla radice, appena più chiaro in punta: i fili si staccano dal prato senza cambiarne il tono.
      const k = i === 2 ? 1.14 : 0.7;
      col.push(k, k, k);
      normal.push(0, 1, 0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return g;
}

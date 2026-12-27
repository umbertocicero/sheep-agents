import * as THREE from 'three';
import type { World } from '../sim/world';
import { merge } from './geometry';
import { blotch, tint } from './soft';

/** Quanti metri copre una ripetizione dei fili d'erba dipinti, e quanto prato copre la mappa delle ombre. */
const TILE = 4.5;
const MARGIN = 5;

/** Fili d'erba dipinti, ripetuti su tutto il prato: in media non ne cambiano il colore. */
function blades(R: () => number): THREE.DataTexture {
  const n = 256;
  const v = new Float32Array(n * n).fill(128);
  for (let i = 0; i < 2600; i++) {
    const x = R() * n;
    const y = R() * n;
    const a = -Math.PI / 2 + (R() - 0.5) * 1.5;
    const len = 7 + R() * 13;
    const tone = (R() - 0.5) * 46;
    for (let t = 0; t < len; t++) {
      // Più marcato alla radice, svanisce in punta.
      const k = 1 - t / len;
      const px = (Math.floor(x + Math.cos(a) * t) + n) % n;
      const py = (Math.floor(y + Math.sin(a) * t) + n) % n;
      for (let w = 0; w < (k > 0.45 ? 2 : 1); w++) {
        const at = py * n + ((px + w) % n);
        v[at] += (128 + tone - v[at]) * (0.35 + k * 0.5);
      }
    }
  }
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  return texture(n, n, (i) => {
    const k = v[i] + 128 - mean;
    return [k, k, k];
  }, true);
}

function texture(w: number, h: number, fn: (i: number) => [number, number, number], repeat: boolean): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const c = fn(i);
    for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.max(0, Math.min(255, Math.round(c[k])));
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, w, h);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Terra battuta divisa per il verde del prato, in luce lineare: moltiplicata ridà la terra. */
const EARTH = [1.12, 0.5, 1.15];

/**
 * Ciò che cambia da un punto all'altro del pascolo: terra calpestata davanti a fienile e abbeveratoio,
 * erba più scura attorno agli oggetti, macchie appena accennate. 128 vale «prato com'è».
 */
function wear(world: World): THREE.DataTexture {
  const W = world.halfW + MARGIN;
  const D = world.halfD + MARGIN;
  const nx = 512;
  const nz = Math.round((nx * D) / W);
  const drink = world.trough;
  const barn = world.boxes.find((b) => b.kind === 'barn')!;
  const mud = [
    { x: barn.minX - 0.6, z: (barn.minZ + barn.maxZ) / 2, rx: 4.6, rz: 3.2 },
    { x: (drink.minX + drink.maxX) / 2, z: drink.minZ - 0.5, rx: 4, rz: 2.4 },
  ];
  return texture(nx, nz, (i) => {
    const x = (((i % nx) + 0.5) / nx) * 2 * W - W;
    const z = ((Math.floor(i / nx) + 0.5) / nz) * 2 * D - D;
    const spots = blotch(x * 0.33, 0, z * 0.33) * 0.05 + blotch(x * 1.4, 2, z * 1.4) * 0.025;
    let shade = 1;
    for (const b of world.boxes) {
      const out = Math.hypot(Math.max(0, b.minX - x, x - b.maxX), Math.max(0, b.minZ - z, z - b.maxZ));
      if (out < 0.9) shade = Math.min(shade, 0.62 + 0.38 * THREE.MathUtils.smoothstep(out, 0, 0.9));
    }
    for (const t of world.trees) {
      const out = Math.hypot(x - t.x, z - t.z) - t.r * 1.2;
      if (out < 1.1) shade = Math.min(shade, 0.6 + 0.4 * THREE.MathUtils.smoothstep(out, 0, 1.1));
    }
    let earth = 0;
    for (const m of mud) {
      const k = Math.hypot((x - m.x) / m.rx, (z - m.z) / m.rz) + blotch(x * 1.9, 1, z * 1.9) * 0.16 + blotch(x * 5, 3, z * 5) * 0.06;
      earth = Math.max(earth, 1 - THREE.MathUtils.smoothstep(k, 0.55, 1.05));
    }
    // Fuori dal pascolo tutto sfuma nel prato com'è: il bordo della mappa si ripete all'infinito.
    const edge = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(x) - world.halfW, Math.abs(z) - world.halfD), 0.5, MARGIN - 1);
    return EARTH.map((e) => 128 * (1 + ((1 + spots) * shade * (1 + (e - 1) * earth * 0.85) - 1) * edge)) as [number, number, number];
  }, false);
}

/** Materiale del prato: colore dei vertici per i fili dipinti e per le zone calpestate. */
export function meadowMaterial(world: World, R: () => number): THREE.MeshLambertMaterial {
  const uniforms = {
    uBlades: { value: blades(R) },
    uWear: { value: wear(world) },
    uField: { value: new THREE.Vector2(world.halfW + MARGIN, world.halfD + MARGIN) },
  };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vField;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvField = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vField;\nuniform sampler2D uBlades;\nuniform sampler2D uWear;\nuniform vec2 uField;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= texture2D(uBlades, vField / ${TILE.toFixed(1)}).rgb * 2.0;
        diffuseColor.rgb *= texture2D(uWear, vField / uField * 0.5 + 0.5).rgb * 2.0;`);
  };
  return material;
}

const PETALS = [0xffffff, 0xf7d046, 0xf08fbd, 0xb39af0, 0xf5a05a];

/** Triangoli visti dai due lati, con la luce del prato: normali in su. */
class Leaves {
  readonly pos: number[] = [];
  readonly col: number[] = [];

  tri(a: number[], b: number[], c: number[], base: THREE.Color, tip: THREE.Color): void {
    this.pos.push(...a, ...b, ...c);
    for (const k of [base, base, tip]) this.col.push(k.r, k.g, k.b);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(Array.from({ length: this.pos.length / 3 }, (_, i) => i));
    return g;
  }
}

/** Ciuffi bassi e margherite a gruppetti dentro il recinto. Troppo bassi per nascondere qualcosa. */
export function flowerbeds(world: World, grass: THREE.Color, R: () => number): THREE.BufferGeometry {
  const leaves = new Leaves();
  const hearts: THREE.BufferGeometry[] = [];
  const free = (x: number, z: number) => Math.abs(x) < world.halfW - 0.3 && Math.abs(z) < world.halfD - 0.3
    && !world.boxes.some((b) => x > b.minX - 0.15 && x < b.maxX + 0.15 && z > b.minZ - 0.15 && z < b.maxZ + 0.15)
    && !world.trees.some((t) => Math.hypot(x - t.x, z - t.z) < t.r * 1.2);
  const root = grass.clone().multiplyScalar(0.62);
  const tuft = (x: number, z: number, size: number) => {
    if (!free(x, z)) return;
    const n = 5 + Math.floor(R() * 3);
    const tip = grass.clone().multiplyScalar(1.02 + R() * 0.2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + R();
      const lean = (0.25 + R() * 0.35) * size;
      const [sx, sz] = [Math.cos(a), Math.sin(a)];
      const [ox, oz] = [x + sx * 0.04, z + sz * 0.04];
      const w = 0.028 + size * 0.05;
      leaves.tri([ox - sz * w, -0.02, oz + sx * w], [ox + sz * w, -0.02, oz - sx * w], [ox + sx * lean, size * (0.7 + R() * 0.5), oz + sz * lean], root, tip);
    }
  };
  const flower = (x: number, z: number, color: THREE.Color) => {
    if (!free(x, z)) return;
    const h = 0.12 + R() * 0.12;
    const r = 0.09 + R() * 0.035;
    const turn = R() * 6;
    leaves.tri([x - 0.012, 0, z], [x + 0.012, 0, z], [x, h, z], root, grass);
    const inner = color.clone().multiplyScalar(0.82);
    for (let i = 0; i < 6; i++) {
      const a = turn + (i / 6) * Math.PI * 2;
      const [ca, sa] = [Math.cos(a), Math.sin(a)];
      const at = (d: number, side: number, up: number) => [x + ca * d - sa * side, h + up, z + sa * d + ca * side];
      const [c, l, rr, t] = [at(0.01, 0, 0), at(r * 0.7, r * 0.34, 0.022), at(r * 0.7, -r * 0.34, 0.022), at(r * 1.1, 0, 0.026)];
      leaves.tri(l, c, rr, color, color);
      leaves.tri(l, rr, t, color, inner);
    }
    hearts.push(tint(new THREE.IcosahedronGeometry(r * 0.32, 0).translate(x, h + 0.018, z), color.r > 0.9 && color.b < 0.3 ? 0xc9772c : 0xf2b632, 0, 1));
  };
  const spot = () => [(R() * 2 - 1) * (world.halfW - 1), (R() * 2 - 1) * (world.halfD - 1)];
  for (let i = 0; i < 420; i++) {
    const [x, z] = spot();
    tuft(x, z, 0.14 + R() * 0.16);
  }
  for (let i = 0; i < 60; i++) {
    const [x, z] = spot();
    const color = new THREE.Color(PETALS[i % PETALS.length]);
    for (let k = 2 + Math.floor(R() * 5); k > 0; k--) flower(x + (R() - 0.5) * 1.8, z + (R() - 0.5) * 1.8, color);
    tuft(x, z, 0.24);
  }
  // Erba rimasta ai piedi di oggetti, tronchi e pali, dove le pecore non arrivano a brucare.
  for (const t of world.trees) for (let i = 0; i < 12; i++) tuftAround(t.x, t.z, t.r * 1.32);
  function tuftAround(x: number, z: number, r: number): void {
    const a = R() * Math.PI * 2;
    tuft(x + Math.cos(a) * r, z + Math.sin(a) * r, 0.18 + R() * 0.18);
  }
  for (const b of world.boxes) {
    for (let i = 0; i < 14; i++) {
      const along = R();
      const out = 0.2;
      const side = Math.floor(R() * 4);
      const x = side < 2 ? b.minX + along * (b.maxX - b.minX) : side === 2 ? b.minX - out : b.maxX + out;
      const z = side >= 2 ? b.minZ + along * (b.maxZ - b.minZ) : side === 0 ? b.minZ - out : b.maxZ + out;
      // Davanti al portone e dove si beve c'è solo terra.
      if ((b.kind === 'barn' && side === 2) || (b.kind === 'trough' && side === 0)) continue;
      tuft(x, z, 0.16 + R() * 0.18);
    }
  }
  for (const p of world.fences.flat()) if (R() < 0.7) tuft(p.ax * 0.985, p.az * 0.985, 0.2 + R() * 0.14);
  return merge([leaves.build(), ...hearts]);
}

/** I fili si vedono dai due lati e il retro prende la stessa luce del davanti. */
export function bladeMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  };
  return material;
}

import * as THREE from 'three';
import { fbm, noise, ridges } from './noise';
import { dye } from './soft';
import { SKIN, skin } from './surface';
import { SUNSET } from './sunShadow';
import { clearing } from './volcano';

/** Quanto prato resta piano oltre il recinto (m): lì dentro si gioca, e la simulazione non conosce dislivelli. */
const FLAT = 6;

/** Altezza delle colline attorno al pascolo, generata dal rumore: zero dentro il recinto e subito fuori. */
export function hillHeight(x: number, z: number, halfW: number, halfD: number): number {
  const out = Math.hypot(Math.max(0, Math.abs(x) - (halfW + FLAT)), Math.max(0, Math.abs(z) - (halfD + FLAT)));
  if (out <= 0) return 0;
  const rise = THREE.MathUtils.smoothstep(out, 0, 70);
  const roll = fbm(x * 0.021 + 40, z * 0.021 + 17, 4, 3);
  const bump = fbm(x * 0.075, z * 0.075, 3, 9) - 0.5;
  return Math.min(30, out * 0.05 * (0.5 + rise) + rise * roll * 17 + bump * Math.min(3.4, out * 0.16));
}

const AROUND = 168;
const ROWS = 30;
const NEAR = 120;
const FAR = 300;

/**
 * Catena di montagne tutt'attorno: un solo terreno generato con creste di rumore, neve dove è alto e poco ripido.
 * Verso il sole si abbassa, per lasciarlo vedere.
 */
export function mountains(): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  const height = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    const west = Math.max(0, (x * SUNSET.x + z * SUNSET.z) / (r * Math.hypot(SUNSET.x, SUNSET.z)));
    const open = 1 - 0.74 * THREE.MathUtils.smoothstep(west, 0.68, 0.96);
    const k = THREE.MathUtils.smoothstep(r, NEAR, 205) * (1 - 0.35 * THREE.MathUtils.smoothstep(r, 230, FAR));
    const big = noise(x * 0.011 + 7, z * 0.011 + 3, 21);
    // Dove sta la montagna del vulcano le altre le fanno posto.
    return -4 + k * open * (1 - 0.85 * clearing(x, z)) * (14 + big * 38 + ridges(x * 0.0125 + 5, z * 0.0125 + 9, 5, 60) * 74);
  };
  for (let row = 0; row <= ROWS; row++) {
    const r = NEAR + (FAR - NEAR) * (row / ROWS);
    for (let i = 0; i < AROUND; i++) {
      const a = (i / AROUND) * Math.PI * 2;
      const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
      pos.push(x, height(x, z), z);
      if (!row) continue;
      const j = (i + 1) % AROUND;
      const [p, q, s, t] = [(row - 1) * AROUND + i, (row - 1) * AROUND + j, row * AROUND + i, row * AROUND + j];
      index.push(p, q, s, q, t, s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const up = g.getAttribute('normal');
  const [foot, stone, dark, snow] = [0x7f9a62, 0x9a94a4, 0x6c6880, 0xfdf8f4].map((c) => new THREE.Color(c));
  let i = 0;
  return skin(SKIN.plain, dye(g, (x, y, z, c) => {
    const steep = 1 - up.getY(i++);
    const wild = fbm(x * 0.06, z * 0.06, 3, 80);
    c.copy(foot).lerp(stone, THREE.MathUtils.smoothstep(y + wild * 22, 16, 42)).lerp(dark, THREE.MathUtils.smoothstep(steep, 0.3, 0.6) * 0.6);
    c.lerp(snow, THREE.MathUtils.smoothstep(y + (wild - 0.5) * 34, 50, 62) * (1 - THREE.MathUtils.smoothstep(steep, 0.45, 0.7) * 0.7));
  }));
}

import * as THREE from 'three';
import { fbm, noise } from './noise';
import { dye } from './soft';
import { SKIN, skin } from './surface';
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
 * Colline lontane tutt'attorno, verdi e tonde come quelle vicine, generate dal rumore: un solo terreno, più azzurro man
 * mano che si allontana.
 */
export function farHills(): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  const height = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    const k = THREE.MathUtils.smoothstep(r, NEAR, 225);
    // Dove sta la collina del vulcano le altre le fanno posto.
    return -4 + k * (1 - 0.7 * clearing(x, z)) * (12 + noise(x * 0.014 + 7, z * 0.014 + 3, 21) * 34 + noise(x * 0.034 + 2, z * 0.034 + 6, 22) * 7);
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
  return skin(SKIN.plain, dye(g, hillColor));
}

const [LAWN, MOSS] = [0x80b044, 0x58923c].map((c) => new THREE.Color(c));
/** Verde delle colline lontane, a chiazze larghe. Lo usa anche quella del vulcano, che non deve distinguersi. */
export const hillColor = (x: number, _y: number, z: number, c: THREE.Color): void => {
  c.copy(LAWN).lerp(MOSS, THREE.MathUtils.smoothstep(fbm(x * 0.03, z * 0.03, 3, 80), 0.35, 0.65));
};

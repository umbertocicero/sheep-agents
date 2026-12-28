import * as THREE from 'three';

/** Rumore procedurale: la stessa funzione disegna colline, terra, ruggine, nuvole e nebbia. Niente immagini da scaricare. */

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Rumore morbido da 0 a 1. `wrap`: ogni quante caselle si ripete (0 = mai). */
export function noise(x: number, y: number, seed = 0, wrap = 0): number {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const at = (a: number, b: number) => (wrap ? hash(((a % wrap) + wrap) % wrap, ((b % wrap) + wrap) % wrap, seed) : hash(a, b, seed));
  const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * u;
  const low = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * u;
  return top + (low - top) * v;
}

/** Più strati di rumore, ognuno fitto il doppio e forte la metà. */
export function fbm(x: number, y: number, octaves: number, seed = 0, wrap = 0): number {
  let [sum, amp, total] = [0, 1, 0];
  for (let o = 0; o < octaves; o++) {
    const k = 2 ** o;
    sum += noise(x * k, y * k, seed + o, wrap * k) * amp;
    total += amp;
    amp *= 0.5;
  }
  return sum / total;
}

/** Creste affilate, come i crinali delle montagne: da 0 a 1. */
export function ridges(x: number, y: number, octaves: number, seed = 0): number {
  let [sum, amp, total] = [0, 1, 0];
  for (let o = 0; o < octaves; o++) {
    const k = 2 ** o;
    sum += (1 - Math.abs(noise(x * k, y * k, seed + o) * 2 - 1)) ** 2 * amp;
    total += amp;
    amp *= 0.45;
  }
  return sum / total;
}

const SIZE = 256;

/**
 * Una sola texture per tutte le superfici, che si ripete senza giunte.
 * R: macchie larghe. G e B: pendenza di un rilievo fine (la normal map). A: altezza dello stesso rilievo.
 */
function build(): THREE.DataTexture {
  const height = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < height.length; i++) height[i] = fbm(((i % SIZE) / SIZE) * 16, (Math.floor(i / SIZE) / SIZE) * 16, 4, 40, 16);
  const data = new Uint8Array(SIZE * SIZE * 4);
  const h = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      data[i] = byte((fbm((x / SIZE) * 4, (y / SIZE) * 4, 6, 7, 4) - 0.5) * 1.6 + 0.5);
      data[i + 1] = byte(0.5 + (h(x + 1, y) - h(x - 1, y)) * 2.6);
      data[i + 2] = byte(0.5 + (h(x, y + 1) - h(x, y - 1)) * 2.6);
      data[i + 3] = byte((h(x, y) - 0.5) * 1.5 + 0.5);
    }
  }
  const t = new THREE.DataTexture(data, SIZE, SIZE);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

let made: THREE.DataTexture | null = null;
export const noiseTexture = (): THREE.DataTexture => (made ??= build());

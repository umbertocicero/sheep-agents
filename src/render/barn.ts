import * as THREE from 'three';
import type { Box } from '../sim/world';
import { at } from './geometry';
import { box, ground, lump, straws, tint, turned } from './soft';
import { SKIN, skin } from './surface';

type Parts = THREE.BufferGeometry[];

export const BARN_WALL = 3.1;
/** Altezza del tetto sopra i muri e sporgenza della gronda (m). */
const RISE = 1.9;
export const BARN_EAVES = 0.5;
export const BARN_RIDGE = BARN_WALL + RISE;

const RED = 0xc93a2c;
const CREAM = 0xf3ecd8;
const SHINGLE = 0x94473b;

/**
 * Fienile di assi rosse con profili panna, zoccolo di pietra e tetto di scandole.
 * Colmo lungo X, portone a ovest. `casters`: le sole forme grandi, per l'ombra.
 */
export function barnGeometries(b: Box, R: () => number): { parts: Parts; casters: Parts } {
  const w = b.maxX - b.minX;
  const d = b.maxZ - b.minZ;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const slope = Math.atan2(RISE, d / 2 + BARN_EAVES);
  /** Quota del tetto a distanza `z` dal colmo. */
  const roofAt = (z: number) => BARN_RIDGE - (Math.abs(z) / (d / 2 + BARN_EAVES)) * RISE;
  const p: Parts = [];
  const casters: Parts = [];

  // Dietro alle assi, scuro: si vede solo nelle fessure.
  const core = new THREE.Shape([[-d / 2, 0], [d / 2, 0], [d / 2, roofAt(d / 2) - 0.06], [0, BARN_RIDGE - 0.06], [-d / 2, roofAt(d / 2) - 0.06]].map(([x, y]) => new THREE.Vector2(x, y)));
  const hull = () => at(new THREE.ExtrudeGeometry(core, { depth: w - 0.08, bevelEnabled: false }), b.minX + 0.04, 0, cz, 0, Math.PI / 2);
  p.push(tint(hull(), 0x6e2318, 0, 1));
  casters.push(tint(hull(), 0, 0, 1));

  // Assi verticali, ognuna di un rosso un po' diverso.
  const plank = (x: number, z: number, wide: number, h: number, yaw: number) => p.push(skin(SKIN.woodUp, tint(at(box(wide - 0.025, h, 0.09, 0.03), x, h / 2, z, 0, yaw), RED, 0.09, R() * 99)));
  const nz = Math.round(d / 0.46);
  for (let i = 0; i < nz; i++) {
    const z = -d / 2 + ((i + 0.5) * d) / nz;
    const h = roofAt(Math.abs(z) + d / nz / 2) - 0.04;
    for (const x of [b.minX, b.maxX]) plank(x, cz + z, d / nz, h, Math.PI / 2);
  }
  const nx = Math.round(w / 0.46);
  for (let i = 0; i < nx; i++) for (const z of [b.minZ, b.maxZ]) plank(b.minX + ((i + 0.5) * w) / nx, z, w / nx, roofAt(d / 2) - 0.04, 0);

  // Zoccolo di pietre tonde, interrotto davanti al portone.
  const stone = (x: number, z: number, along: 'x' | 'z', len: number) => {
    const h = 0.3 + R() * 0.1;
    p.push(tint(at(box(along === 'x' ? len : 0.22, h, along === 'x' ? 0.22 : len, 0.1), x, h / 2 - 0.03, z), 0xa59c8e, 0.12, R() * 99));
    skin(SKIN.stone, p[p.length - 1]);
    skin(SKIN.stone, p[p.length - 1]);
  };
  const row = (from: number, to: number, put: (at: number, len: number) => void) => {
    for (let s = from; s < to - 0.05;) {
      const len = to - s < 0.75 ? to - s : 0.38 + R() * 0.3;
      put(s + len / 2, len - 0.03);
      s += len;
    }
  };
  const door = { w: 2.8, h: 2.3 };
  for (const z of [b.minZ - 0.03, b.maxZ + 0.03]) row(b.minX - 0.1, b.maxX + 0.1, (x, len) => stone(x, z, 'x', len));
  row(b.minZ, cz - door.w / 2 - 0.12, (z, len) => stone(b.minX - 0.03, z, 'z', len));
  row(cz + door.w / 2 + 0.12, b.maxZ, (z, len) => stone(b.minX - 0.03, z, 'z', len));
  row(b.minZ, b.maxZ, (z, len) => stone(b.maxX + 0.03, z, 'z', len));

  // Cantonali panna.
  const trim = (g: THREE.BufferGeometry, seed = 1) => p.push(tint(g, CREAM, 0.03, seed));
  for (const x of [b.minX, b.maxX]) for (const z of [b.minZ, b.maxZ]) trim(at(box(0.24, roofAt(d / 2) - 0.1, 0.24, 0.05), x, (roofAt(d / 2) - 0.1) / 2, z));

  // Tetto: due falde spesse, file di scandole tonde e colmo.
  const fall = (d / 2 + BARN_EAVES) / Math.cos(slope);
  const long = w + BARN_EAVES * 2;
  for (const s of [-1, 1]) {
    const tilt = s * slope;
    const put = (g: THREE.BufferGeometry, x: number, down: number, up: number) =>
      at(g, cx + x, BARN_RIDGE - Math.sin(slope) * down + Math.cos(slope) * up, cz + s * (Math.cos(slope) * down + Math.sin(slope) * up), tilt);
    p.push(tint(put(box(long, 0.12, fall, 0.04), 0, fall / 2, 0), 0x4a2f26, 0.04, 3));
    casters.push(tint(put(new THREE.BoxGeometry(long, 0.12, fall), 0, fall / 2, 0), 0, 0, 3));
    const rows = 7;
    const step = fall / rows;
    for (let i = 0; i < rows; i++) {
      const n = 13;
      const wide = long / n;
      for (let k = 0; k <= n; k++) {
        // Le file dispari sono sfalsate: ai bordi mezze scandole.
        const x0 = Math.max(-long / 2, -long / 2 + (k - (i % 2 ? 0.5 : 0)) * wide);
        const x1 = Math.min(long / 2, -long / 2 + (k + (i % 2 ? 0.5 : 1)) * wide);
        if (x1 - x0 < 0.1) continue;
        const g = at(box(x1 - x0 - 0.02, 0.08, step * 1.22, 0.035), 0, 0, 0, 0.07 * s);
        p.push(tint(put(g, (x0 + x1) / 2, (i + 0.56) * step, 0.1), SHINGLE, 0.13, R() * 99));
        skin(SKIN.woodFlat, p[p.length - 1]);
      }
    }
    // Profili lungo i due timpani.
    for (const x of [-1, 1]) trim(put(box(0.12, 0.26, fall + 0.04, 0.04), (x * (long - 0.06)) / 2, fall / 2, 0));
  }
  p.push(tint(at(turned([[0.001, -0.02], [0.13, 0], [0.13, long + 0.1], [0.001, long + 0.12]], 10), cx - long / 2 - 0.05, BARN_RIDGE + 0.13, cz, 0, 0, -Math.PI / 2), 0x5b3a2e, 0.08, 8));

  // Portone: due battenti di assi con cornice e croce.
  const x = b.minX - 0.1;
  const leaf = 7;
  for (let i = 0; i < leaf; i++) {
    const wide = door.w / leaf;
    p.push(tint(at(box(0.09, door.h, wide - 0.02, 0.03), x + 0.02, door.h / 2, cz - door.w / 2 + (i + 0.5) * wide), 0xa82d22, 0.09, i + 40));
    skin(SKIN.woodUp, p[p.length - 1]);
  }
  const bar = (h: number, len: number, y: number, z: number, turn = 0, out = 0) => trim(at(box(0.1, h, len, 0.035), x - 0.05 - out, y, z, turn), y * 7 + z);
  bar(0.18, door.w + 0.36, door.h + 0.04, cz, 0, 0.02);
  for (const s of [-1, 1]) {
    bar(door.h, 0.18, door.h / 2, cz + (s * door.w) / 2);
    const [lw, lh] = [door.w / 2 - 0.14, door.h - 0.3];
    const mid = cz + (s * door.w) / 4;
    bar(0.12, lw, 0.18, mid);
    bar(0.12, lw, door.h - 0.14, mid);
    bar(0.12, Math.hypot(lw, lh) - 0.04, door.h / 2, mid, s * Math.atan2(lh, lw), 0.01);
    bar(door.h - 0.05, 0.09, door.h / 2, cz + s * 0.055);
    p.push(tint(at(new THREE.SphereGeometry(0.06, 8, 6), x - 0.14, door.h * 0.47, cz + s * 0.17), 0x3a3532, 0, 5));
  }

  // Finestra del fieno, con la paglia che esce, e la trave con il gancio.
  const loft = 3.42;
  p.push(tint(at(box(0.06, 0.8, 0.95, 0.02), x + 0.03, loft, cz), 0x2a1a12, 0, 26));
  for (const s of [-1, 1]) {
    bar(0.12, 1.15, loft + s * 0.44, cz);
    bar(0.96, 0.12, loft, cz + s * 0.52);
  }
  for (let i = 0; i < 4; i++) p.push(tint(at(lump(i, 2, 0.25), x + 0.02, loft - 0.3 + (i % 2) * 0.06, cz - 0.33 + i * 0.22, 0, 0, 0, 0.17, 0.17, 0.2), 0xe2c25a, 0.1, i));
  p.push(straws(30, 0.24, R, () => ({ p: new THREE.Vector3(x - 0.08, loft - 0.3 + R() * 0.15, cz + (R() - 0.5) * 0.8), dir: new THREE.Vector3(-1, -0.4, 0) })));
  p.push(tint(at(box(0.7, 0.13, 0.13, 0.03), b.minX - 0.3, 4.32, cz), 0x5c4128, 0.04, 6));

  // Finestre sui fianchi, con le persiane.
  for (const s of [-1, 1]) {
    const z = s < 0 ? b.minZ - 0.05 : b.maxZ + 0.05;
    for (const wx of [cx - w * 0.24, cx + w * 0.24]) {
      p.push(tint(at(box(0.8, 0.8, 0.06, 0.02), wx, 1.75, z), 0x4b5a63, 0, 9));
      for (const k of [-1, 1]) {
        trim(at(box(1.02, 0.12, 0.1, 0.035), wx, 1.75 + k * 0.42, z + s * 0.02));
        trim(at(box(0.12, 0.92, 0.1, 0.035), wx + k * 0.45, 1.75, z + s * 0.02));
      }
      trim(at(box(0.07, 0.8, 0.07, 0.02), wx, 1.75, z + s * 0.02));
      trim(at(box(0.8, 0.07, 0.07, 0.02), wx, 1.75, z + s * 0.02));
    }
  }
  return { parts: ground(p, 0.6, 0.66), casters };
}

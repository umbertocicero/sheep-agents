import * as THREE from 'three';
import type { World } from '../sim/world';
import type { Surface } from './gait';
import { at } from './geometry';
import { blotch, box, tint } from './soft';
import { SKIN, skin } from './surface';

/**
 * Su che cosa si cammina: erba, terra calpestata, le lastre di pietra dell'abbeveratoio e il tavolato del fienile.
 * Solo aspetto e suono dei passi: per la simulazione il pascolo è tutto uguale.
 */

interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }

/** Quanto spuntano dal prato lastre e assi: sotto ombre e cerchi disegnati a terra (m). */
const TOP = 0.012;

export function paving(world: World): Rect {
  const t = world.trough;
  return { minX: t.minX - 0.7, maxX: t.maxX + 0.7, minZ: t.minZ - 2.5, maxZ: t.minZ + 0.1 };
}

export function decking(world: World): Rect {
  const b = world.boxes.find((o) => o.kind === 'barn')!;
  const z = (b.minZ + b.maxZ) / 2;
  return { minX: b.minX - 3.6, maxX: b.minX, minZ: z - 1.7, maxZ: z + 1.7 };
}

const inside = (r: Rect, x: number, z: number): boolean => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ;

/** Le lastre o le assi coprono questo punto. */
export function floored(world: World): (x: number, z: number) => boolean {
  const rects = [paving(world), decking(world)];
  return (x, z) => rects.some((r) => inside(r, x, z));
}

/** Quanta terra nuda c'è davanti a fienile e abbeveratoio, da 0 a 1. */
export function earth(world: World): (x: number, z: number) => number {
  const drink = world.trough;
  const barn = world.boxes.find((b) => b.kind === 'barn')!;
  const mud = [
    { x: barn.minX - 0.6, z: (barn.minZ + barn.maxZ) / 2, rx: 6, rz: 3.8 },
    { x: (drink.minX + drink.maxX) / 2, z: drink.minZ - 0.9, rx: 5.2, rz: 4 },
  ];
  return (x, z) => {
    let most = 0;
    for (const m of mud) {
      const k = Math.hypot((x - m.x) / m.rx, (z - m.z) / m.rz) + blotch(x * 1.9, 1, z * 1.9) * 0.16 + blotch(x * 5, 3, z * 5) * 0.06;
      most = Math.max(most, 1 - THREE.MathUtils.smoothstep(k, 0.55, 1.05));
    }
    return most;
  };
}

/** Che cosa c'è sotto gli zoccoli in un punto. */
export function footing(world: World): (x: number, z: number) => Surface {
  const [stones, boards, bare] = [paving(world), decking(world), earth(world)];
  const logs = world.props.filter((p) => p.kind === 'wood');
  return (x, z) => {
    if (inside(stones, x, z)) return 'stone';
    if (inside(boards, x, z)) return 'wood';
    // Una catasta distrutta si sparge a terra, e ci si passa sopra.
    if (logs.some((p) => world.stage(p) === 2 && inside(p.box!, x, z))) return 'wood';
    return bare(x, z) > 0.5 ? 'mud' : 'grass';
  };
}

/** Lastre irregolari a file sfalsate, e assi larghe da stalla. */
export function floorGeometries(world: World, R: () => number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const stones = paving(world);
  const rows = 4;
  const deep = (stones.maxZ - stones.minZ) / rows;
  for (let r = 0; r < rows; r++) {
    const z = stones.minZ + (r + 0.5) * deep;
    for (let x = stones.minX + R() * 0.12; x < stones.maxX - 0.25;) {
      let len = 0.6 + R() * 0.55;
      if (stones.maxX - x - len < 0.4) len = stones.maxX - x - R() * 0.12;
      const top = TOP - R() * 0.008;
      out.push(skin(SKIN.stone, tint(at(box(len - 0.06, 0.1, deep - 0.06 - R() * 0.03, 0.035), x + len / 2, top - 0.05, z, 0, (R() - 0.5) * 0.05), 0xa39b8e, 0.09, R() * 99)));
      x += len;
    }
  }
  const boards = decking(world);
  const n = 11;
  const wide = (boards.maxX - boards.minX) / n;
  for (let i = 0; i < n; i++) {
    const len = boards.maxZ - boards.minZ - R() * 0.16;
    // Di traverso alla venatura del materiale, che corre lungo X: si gira tutta l'asse.
    out.push(skin(SKIN.woodFlat, tint(at(box(wide - 0.03, 0.1, len, 0.02), boards.minX + (i + 0.5) * wide, TOP - R() * 0.008 - 0.05, (boards.minZ + boards.maxZ) / 2 + (R() - 0.5) * 0.08), 0x8a6a48, 0.1, R() * 99)));
  }
  return out;
}

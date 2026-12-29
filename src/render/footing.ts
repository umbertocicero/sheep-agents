import * as THREE from 'three';
import { Rng } from '../sim/rng';
import type { World } from '../sim/world';
import type { Surface } from './gait';
import { at } from './geometry';
import { blotch, box, tint } from './soft';
import { SKIN, skin } from './surface';

/**
 * Su che cosa si cammina: erba, terra calpestata e le lastre di pietra dell'abbeveratoio, messe dove il gregge farebbe solo fango.
 * Solo aspetto e suono dei passi: per la simulazione il pascolo è tutto uguale.
 */

interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }

/** Quanto spuntano dal prato le lastre: sotto ombre e cerchi disegnati a terra (m). */
const TOP = 0.012;

const inside = (r: Rect, x: number, z: number, pad = 0): boolean => x > r.minX - pad && x < r.maxX + pad && z > r.minZ - pad && z < r.maxZ + pad;

/** Lastre a file sfalsate davanti all'abbeveratoio: intere dove si beve, sempre più rade verso il prato. */
export function slabs(world: World): Rect[] {
  const t = world.trough;
  const R = new Rng(88);
  const out: Rect[] = [];
  const deep = 0.62;
  for (let row = 0; row < 4; row++) {
    const maxZ = t.minZ + 0.1 - row * deep;
    const out0 = 0.5 - row * 0.25;
    const end = t.maxX + out0 + R.range(-0.2, 0.2);
    for (let x = t.minX - out0 + R.range(-0.2, 0.2); x < end - 0.25;) {
      let len = R.range(0.6, 1.15);
      if (end - x - len < 0.4) len = end - x;
      const lost = R.next() < [0, 0, 0.12, 0.45][row];
      if (!lost) out.push({ minX: x, maxX: x + len, minZ: maxZ - deep, maxZ });
      x += len;
    }
  }
  return out;
}

/** Una lastra copre questo punto, o ci arriva a meno di `pad` metri. */
export function floored(world: World, pad = 0): (x: number, z: number) => boolean {
  const rects = slabs(world);
  return (x, z) => rects.some((r) => inside(r, x, z, pad));
}

/** Quanta terra nuda c'è davanti a fienile e abbeveratoio, da 0 a 1. */
export function earth(world: World): (x: number, z: number) => number {
  const drink = world.trough;
  const barn = world.boxes.find((b) => b.kind === 'barn')!;
  const mud = [
    { x: barn.minX - 0.6, z: (barn.minZ + barn.maxZ) / 2, rx: 4.6, rz: 3.2 },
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
  const [stones, bare] = [slabs(world), earth(world)];
  const logs = world.props.filter((p) => p.kind === 'wood');
  return (x, z) => {
    // Una pecora è più larga di una lastra: ai bordi ne calpesta comunque una.
    if (stones.some((r) => inside(r, x, z, 0.1))) return 'stone';
    // Una catasta distrutta si sparge a terra, e ci si passa sopra.
    if (logs.some((p) => world.stage(p) === 2 && inside(p.box!, x, z))) return 'wood';
    return bare(x, z) > 0.5 ? 'mud' : 'grass';
  };
}

/** Lastre un po' storte e non tutte alla stessa altezza. */
export function floorGeometries(world: World, R: () => number): THREE.BufferGeometry[] {
  return slabs(world).map((r) => {
    const [w, d] = [r.maxX - r.minX - 0.06, r.maxZ - r.minZ - 0.06 - R() * 0.05];
    const stone = at(box(w, 0.1, d, 0.035), (r.minX + r.maxX) / 2, TOP - R() * 0.01 - 0.05, (r.minZ + r.maxZ) / 2, 0, (R() - 0.5) * 0.09);
    return skin(SKIN.stone, tint(stone, 0xa39b8e, 0.09, R() * 99));
  });
}

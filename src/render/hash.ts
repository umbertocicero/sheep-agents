/** Numero da 0 a 1 che dipende solo da `seed` e `n`. Solo per la grafica: la simulazione ha il suo caso in `src/sim/rng.ts`. */
export function hash01(seed: number, n: number): number {
  let h = Math.imul((seed ^ Math.imul(n + 1, 0x9e3779b1)) >>> 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

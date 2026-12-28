import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { blurAt } from '../src/render/depthOfField';

const lens = CONFIG.render.lens;
const FOLLOW = CONFIG.camera.distance;

describe('profondità di campo', () => {
  it('la propria pecora e il gregge attorno restano nitidi', () => {
    for (let z = FOLLOW / 2; z <= FOLLOW * 2.2; z += 0.25) expect(blurAt(z, FOLLOW, lens)).toBe(0);
  });

  it('il gregge si distingue da un capo all\'altro del pascolo', () => {
    const { halfWidth, halfDepth } = CONFIG.world;
    for (const z of [15, 25, 35, 2 * halfDepth, FOLLOW + 2 * halfWidth - 1]) expect(blurAt(z, FOLLOW, lens)).toBe(0);
    // Pochissimi pixel su un iPhone anche tra due angoli opposti del recinto.
    expect(blurAt(FOLLOW + 2 * Math.hypot(halfWidth, halfDepth), FOLLOW, lens) * lens.size * 1170).toBeLessThan(1.5);
  });

  it('lo sfondo sfoca sempre di più con la distanza', () => {
    let last = 0;
    for (const z of [70, 100, 180, 300]) {
      const b = blurAt(z, FOLLOW, lens);
      expect(b).toBeGreaterThan(last);
      last = b;
    }
    expect(last).toBeLessThanOrEqual(1);
  });

  it('mirando lontano il bersaglio è nitido e sfoca chi sta davanti', () => {
    for (const target of [8, 15, 30]) expect(blurAt(target, target, lens)).toBe(0);
    expect(blurAt(3.4, 25, lens)).toBeLessThan(0);
    expect(blurAt(0.3, 25, lens)).toBe(-lens.near);
  });
});

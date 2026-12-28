import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { grinGeometry, sheepHeadGeometry } from '../src/render/sheepGeometry';

describe("ghigno dell'agente", () => {
  it('sta appoggiato al muso', () => {
    const head = sheepHeadGeometry().toNonIndexed().getAttribute('position');
    const grin = grinGeometry().getAttribute('position');
    const tri = new THREE.Triangle();
    const near = new THREE.Vector3();
    const p = new THREE.Vector3();
    let farthest = 0;
    for (let i = 0; i < grin.count; i++) {
      p.fromBufferAttribute(grin, i);
      let gap = Infinity;
      for (let k = 0; k < head.count; k += 3) {
        tri.setFromAttributeAndIndices(head, k, k + 1, k + 2);
        gap = Math.min(gap, tri.closestPointToPoint(p, near).distanceTo(p));
      }
      farthest = Math.max(farthest, gap);
    }
    expect(farthest).toBeLessThan(0.012);
  });
});

import { describe, expect, it } from 'vitest';
import { Bucket } from '../src/render/bucket';

describe('secchio', () => {
  it('rimbalza dove è caduto, si ferma a terra e poi sparisce', () => {
    const b = new Bucket();
    expect(b.mesh.visible).toBe(false);
    b.drop(12, -7);
    let top = 0;
    for (let t = 0; t < 1; t += 1 / 60) {
      b.update(1 / 60);
      top = Math.max(top, b.mesh.position.y);
    }
    expect(top).toBeGreaterThan(1);
    const { x, y, z } = b.mesh.position;
    expect(Math.hypot(x - 12, z + 7)).toBeLessThan(1);
    expect(y).toBeLessThan(0.4);
    b.update(4);
    expect(b.mesh.visible).toBe(true);
    expect(b.mesh.position.x).toBe(x);
    b.update(6);
    expect(b.mesh.visible).toBe(false);
  });
});

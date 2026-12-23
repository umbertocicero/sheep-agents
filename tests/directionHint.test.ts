import { describe, expect, it } from 'vitest';
import { bearing } from '../src/game/directionHint';

describe('direzione di un rumore', () => {
  it('davanti è in alto, alle spalle in basso, ovunque si guardi', () => {
    for (const yaw of [0, 1, 2.5, -2]) {
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const at = (ahead: number, right: number) => bearing(3 + fx * ahead - fz * right, -4 + fz * ahead + fx * right, 3, -4, yaw);
      expect(at(10, 0)).toBeCloseTo(0);
      expect(at(0, 10)).toBeCloseTo(Math.PI / 2);
      expect(at(0, -10)).toBeCloseTo(-Math.PI / 2);
      expect(Math.abs(at(-10, 0))).toBeCloseTo(Math.PI);
    }
  });
});

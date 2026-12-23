import { describe, expect, it } from 'vitest';
import * as exact from '../src/sim/exactMath';
import { Rng } from '../src/sim/rng';

describe('matematica uguale su ogni telefono', () => {
  it('dà gli stessi valori di Math, a meno dell\'ultima cifra', () => {
    const rng = new Rng(4);
    let worst = 0;
    const near = (a: number, b: number): void => {
      worst = Math.max(worst, Math.abs(a - b));
    };
    for (let i = 0; i < 50_000; i++) {
      const x = rng.range(-1000, 1000);
      const y = rng.range(-30, 30);
      near(exact.sin(x), Math.sin(x));
      near(exact.cos(x), Math.cos(x));
      near(exact.atan2(y, x / 30), Math.atan2(y, x / 30));
      near(exact.hypot(y, x / 30), Math.hypot(y, x / 30));
      const u = rng.next() + 1e-9;
      near(exact.log(u), Math.log(u));
    }
    expect(worst).toBeLessThan(1e-12);
    for (const [y, x] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, -1], [0, 0]]) expect(exact.atan2(y, x)).toBeCloseTo(Math.atan2(y, x), 14);
    expect(exact.sin(0)).toBe(0);
    expect(exact.cos(0)).toBe(1);
  });

  it('simulazione e bot non usano mai Math del browser', () => {
    const files = import.meta.glob<string>(['../src/sim/**/*.ts', '../src/bots/*.ts', '!../src/sim/exactMath.ts'], { query: '?raw', import: 'default', eager: true });
    expect(Object.keys(files).length).toBeGreaterThan(15);
    for (const [name, text] of Object.entries(files)) {
      if (/\bMath\./.test(text)) expect(text, name).toMatch(/import \* as Math from '[./a-z]*exactMath';/);
    }
  });
});

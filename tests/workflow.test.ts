import { expect, it } from 'vitest';
import verifica from '../.github/workflows/verifica.yml?raw';

it('ogni prova nel browser gira anche su GitHub', () => {
  const names = Object.keys(import.meta.glob('../scripts/prova-*.mjs')).map((f) => /prova-(.+)\.mjs$/.exec(f)![1]);
  const run = [...verifica.matchAll(/prove: ([^}]+) }/g)].flatMap((m) => m[1].split(' '));
  expect(names.length).toBeGreaterThan(0);
  expect(run.sort()).toEqual(names.sort());
});

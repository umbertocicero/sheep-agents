import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { buildEnvironment } from '../src/render/environment';
import { World } from '../src/sim/world';

describe('cancello che sbatte', () => {
  const eye = new THREE.Vector3();
  const setup = () => {
    const env = buildEnvironment(new World(cloneConfig()));
    const leaf = env.outerGates[1].children[0];
    return { env, angle: (t: number) => (env.update(t, eye, 0, 0), Math.abs(leaf.rotation.y)) };
  };

  it('trema poco e poi torna chiuso', () => {
    const { env, angle } = setup();
    angle(10);
    env.slamGate(28);
    let max = 0;
    for (let t = 10; t < 11.1; t += 1 / 60) max = Math.max(max, angle(t));
    expect(max).toBeGreaterThan(0.03);
    expect(max).toBeLessThan(0.13);
    expect(angle(11.5)).toBe(0);
  });

  it("resta chiuso se una nuova partita fa ripartire l'orologio da zero", () => {
    const { env, angle } = setup();
    angle(100);
    env.slamGate(28);
    angle(100);
    expect(angle(100.05)).toBeGreaterThan(0);
    for (let t = 0; t < 102; t += 0.25) expect(angle(t)).toBe(0);
  });
});

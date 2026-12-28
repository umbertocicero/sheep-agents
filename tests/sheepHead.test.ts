import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { sheepCapGeometry, sheepHeadGeometry } from '../src/render/sheepGeometry';

describe('testa della pecora', () => {
  it.each([false, true])('da dietro e dall\'alto il ciuffo non lascia vedere la pelle (lontana: %s)', (far) => {
    const cap = new THREE.Mesh(sheepCapGeometry(far));
    const head = new THREE.Mesh(sheepHeadGeometry(far));
    const ray = new THREE.Raycaster();
    const holes: string[] = [];
    for (let up = 25; up <= 85; up += 6) {
      for (let side = -60; side <= 60; side += 10) {
        const [a, b] = [THREE.MathUtils.degToRad(up), THREE.MathUtils.degToRad(side)];
        const from = new THREE.Vector3(Math.sin(b) * Math.cos(a), Math.sin(a), -Math.cos(b) * Math.cos(a));
        for (const x of [-0.12, -0.06, 0, 0.06, 0.12]) {
          for (const y of [0.18, 0.24, 0.3]) {
            const to = new THREE.Vector3(x, y, -0.08);
            ray.set(to.clone().addScaledVector(from, 3), from.clone().negate());
            if (ray.intersectObjects([cap, head])[0]?.object !== cap) holes.push(`${up}° ${side}° (${x}, ${y})`);
          }
        }
      }
    }
    expect(holes).toEqual([]);
  });
});

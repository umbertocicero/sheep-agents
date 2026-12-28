import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MIRRORED, Rain, wetGround } from '../src/render/rain';

const camera = new THREE.PerspectiveCamera();
camera.updateMatrixWorld();
/** Guarda verso -z: le pecore stanno lì davanti. */
const flock = Array.from({ length: 30 }, (_, i) => ({ x: (i % 5) - 2, z: -3 - i * 0.5, alive: i % 7 !== 0 }));

function run(rain: Rain, secs: number, falling: boolean, flash = 0): void {
  for (let t = 0; t < secs; t += 0.1) rain.update(0.1, falling ? 1 : 0, flash, camera, flock);
}

describe('pioggia', () => {
  it('comincia a poco a poco con il temporale, e il prato si bagna più tardi', () => {
    const rain = new Rain();
    run(rain, 5, false);
    expect(rain.group.visible).toBe(false);
    run(rain, 2, true);
    expect(rain.group.visible).toBe(true);
    expect(wetGround.uRain.value).toBeGreaterThan(0.3);
    expect(wetGround.uRain.value).toBeLessThan(0.8);
    expect(wetGround.uWet.value).toBeLessThan(wetGround.uRain.value);
    run(rain, 20, true, 0.7);
    expect(wetGround.uRain.value).toBe(1);
    expect(wetGround.uWet.value).toBe(1);
    expect(wetGround.uFlash.value).toBe(0.7);
  });

  it('una partita nuova comincia asciutta', () => {
    const rain = new Rain();
    run(rain, 20, true);
    rain.clear();
    expect(rain.group.visible).toBe(false);
    expect(wetGround.uWet.value).toBe(0);
  });

  it('nelle pozze si specchiano le pecore più vicine davanti a chi guarda', () => {
    const rain = new Rain();
    run(rain, 5, true);
    const seen = wetGround.uMirrored.value;
    expect(seen).toHaveLength(MIRRORED);
    for (const v of seen) expect(v.z).toBeGreaterThan(-3 - MIRRORED * 0.5 - 1);
    expect(seen[0].w).toBe(1);
    rain.update(0.1, 1, 0, camera, flock.map((s) => ({ ...s, z: 5 })));
    for (const v of seen) expect(v.w).toBe(0);
  });
});

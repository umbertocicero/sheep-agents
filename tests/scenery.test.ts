import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Flyers } from '../src/render/flyers';
import { merge } from '../src/render/geometry';
import { tint } from '../src/render/soft';
import { SHADE, STILL, inSun, stillShadow, sunShadow } from '../src/render/sunShadow';
import { patch } from '../src/render/patch';
import { SKIN, skin } from '../src/render/surface';
import { hillHeight, farHills } from '../src/render/terrain';

const chance = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe('terreno procedurale', () => {
  it('dentro il recinto e subito fuori resta piano: la simulazione non conosce dislivelli', () => {
    for (let x = -33; x <= 33; x += 1.5) for (let z = -25; z <= 25; z += 1.5) expect(hillHeight(x, z, 28, 20)).toBe(0);
  });

  it('attorno sale senza gradini, e le colline lontane chiudono la valle', () => {
    for (let a = 0; a < 6.28; a += 0.2) {
      let last = 0;
      for (let r = 20; r < 200; r += 0.5) {
        const h = hillHeight(Math.cos(a) * r, Math.sin(a) * r, 28, 20);
        expect(Math.abs(h - last)).toBeLessThan(0.9);
        last = h;
      }
    }
    const g = farHills();
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeGreaterThan(25);
  });
});

describe('volo', () => {
  it('stormo e farfalle restano in aria e al loro posto, anche dopo tanti spari', () => {
    const f = new Flyers(28, 20, chance(909));
    let banked = 0;
    for (let i = 0, t = 0; i < 60 * 180; i++, t += 1 / 60) {
      if (i % 700 === 0) f.startle();
      f.update(t);
      for (const b of f.birds) {
        expect(b.p.y).toBeGreaterThan(14);
        expect(b.p.y).toBeLessThan(45);
        expect(Math.hypot(b.p.x, b.p.z)).toBeLessThan(140);
        banked = Math.max(banked, Math.abs(b.bank));
      }
      for (const b of f.butterflies) {
        expect(b.p.y).toBeGreaterThanOrEqual(0.2);
        expect(b.p.distanceTo(b.home)).toBeLessThan(9);
      }
    }
    // Per girare ci si inclina, senza mai capovolgersi.
    expect(banked).toBeGreaterThan(0.2);
    expect(banked).toBeLessThan(1.2);
  });

  it('a partita ferma nessuno si muove', () => {
    const f = new Flyers(28, 20, chance(3));
    f.update(1);
    const p = f.birds[0].p.clone();
    f.update(1);
    expect(f.birds[0].p).toEqual(p);
  });
});

describe('materiali', () => {
  it('unendo i pezzi ognuno ricorda di che cosa è fatto', () => {
    const g = merge([skin(SKIN.paint, tint(new THREE.BoxGeometry(), 0xff0000)), tint(new THREE.BoxGeometry(), 0x00ff00)]);
    const s = g.getAttribute('skin');
    expect(s.getX(0)).toBe(SKIN.paint);
    expect(s.getX(s.count - 1)).toBe(SKIN.plain);
    expect(merge([tint(new THREE.BoxGeometry(), 0)]).getAttribute('skin')).toBeUndefined();
  });

  it('due varianti dello stesso materiale non si scambiano lo shader', () => {
    const [a, b] = [inSun(new THREE.MeshLambertMaterial()), patch(inSun(new THREE.MeshLambertMaterial()), 'prova', () => undefined)];
    expect(a.customProgramCacheKey()).not.toBe(b.customProgramCacheKey());
  });

  it('le sagome delle ombre non si vedono nella scena', () => {
    const camera = new THREE.PerspectiveCamera();
    const mesh = sunShadow(new THREE.BoxGeometry());
    expect(mesh.layers.test(camera.layers)).toBe(false);
    camera.layers.set(SHADE);
    expect(mesh.layers.test(camera.layers)).toBe(true);
  });

  it('ciò che sta fermo non si ridisegna a ogni fotogramma con chi si muove', () => {
    const camera = new THREE.PerspectiveCamera();
    const mesh = stillShadow(new THREE.BoxGeometry());
    expect(mesh.layers.test(camera.layers)).toBe(false);
    camera.layers.set(SHADE);
    expect(mesh.layers.test(camera.layers)).toBe(false);
    camera.layers.set(STILL);
    expect(mesh.layers.test(camera.layers)).toBe(true);
  });
});

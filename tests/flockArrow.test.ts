import { Matrix4, PerspectiveCamera, Vector3, type InstancedMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { edgePoint, flockCenter } from '../src/game/flockArrow';
import { SheepRenderer, type SimView } from '../src/render/sheepRenderer';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

const flock = (n: number, x = 10, z = -5) => Array.from({ length: n }, (_, i) => ({ id: i + 1, alive: true, x: x + (i % 3) - 1, z }));

describe('centro del gregge', () => {
  it('non conta sé stessi né i morti, e poche pecore lontane non lo spostano', () => {
    const sheep = [{ id: 0, alive: true, x: -25, z: 15 }, ...flock(30), { id: 90, alive: false, x: 500, z: 0 }, { id: 91, alive: true, x: -28, z: 20 }];
    const c = flockCenter(sheep, 0)!;
    expect(Math.hypot(c.x - 10, c.z + 5)).toBeLessThan(1);
  });

  it('nel finale non indica gli altri agenti', () => {
    expect(flockCenter([{ id: 0, alive: true, x: 0, z: 0 }, ...flock(7)], 0)).toBeNull();
  });
});

describe('posizione sul bordo', () => {
  const area = { left: 100, top: 80, right: 800, bottom: 360 };
  const corner = { left: 550, top: 160, right: 800, bottom: 360 };

  it('sta sul bordo dalla parte giusta', () => {
    expect(edgePoint(1, 0, area, null)).toEqual({ x: 800, y: 220 });
    expect(edgePoint(-1, 0, area, null)).toEqual({ x: 100, y: 220 });
    expect(edgePoint(0, 1, area, null)).toEqual({ x: 450, y: 360 });
  });

  it('non finisce mai sui pulsanti', () => {
    for (let a = 0; a < 6.3; a += 0.02) {
      const p = edgePoint(Math.cos(a), Math.sin(a), area, corner);
      expect(p.x > corner.left && p.y > corner.top).toBe(false);
    }
  });
});

describe('segno sulla propria pecora', () => {
  const drawn = (self: number | null, behind: boolean) => {
    const sim = new Simulation({ seed: 3, mode: new ClassicMode(240, 5) });
    const me = sim.sheep[4];
    for (const s of sim.sheep) s.x = s.px = s.id === 4 ? 0 : 20;
    me.z = me.pz = 0;
    if (behind) Object.assign(sim.sheep[5], { x: 0, px: 0, z: -2, pz: -2 });
    const camera = new PerspectiveCamera(60, 2, 0.1, 600);
    camera.position.set(0, 3, -5.5);
    camera.lookAt(0, 1, 0);
    camera.updateMatrixWorld();
    const r = new SheepRenderer(sim.sheep.length);
    r.self = self;
    r.update(sim as SimView, 1, 0.1, -1, camera);
    r.update(sim as SimView, 1, 0.1, -1, camera);
    const ring = r.group.getObjectByName('self') as InstancedMesh;
    const arrows = r.group.getObjectByName('markers') as InstancedMesh;
    return [ring.count, arrows.count];
  };

  it('un cerchio solo per chi gioca, e la freccetta solo se un’altra pecora la copre', () => {
    expect(drawn(null, true)).toEqual([0, 0]);
    expect(drawn(4, false)).toEqual([1, 0]);
    expect(drawn(4, true)).toEqual([1, 1]);
  });

  it('a uno sparo il cerchio diventa una semiluna con la gobba verso chi spara, poi torna', () => {
    const sim = new Simulation({ seed: 3, mode: new ClassicMode(240, 5) });
    const me = sim.sheep[4];
    Object.assign(me, { x: 2, px: 2, z: 1, pz: 1 });
    const r = new SheepRenderer(sim.sheep.length);
    r.self = 4;
    const ring = r.group.getObjectByName('self') as InstancedMesh;
    const red = r.group.getObjectByName('shots') as InstancedMesh;
    const p = red.geometry.getAttribute('position');
    for (const [dx, dz] of [[0, 9], [9, 0], [0, -9], [-9, 0], [6, 6]]) {
      r.shots = [{ x: 2 + dx, z: 1 + dz, age: 0.5, left: 0.8 }];
      r.update(sim as SimView, 1, 0.1, -1);
      expect([ring.count, red.count]).toEqual([0, 1]);
      const m = new Matrix4();
      red.getMatrixAt(0, m);
      const mid = new Vector3();
      for (let i = 0; i < p.count; i++) mid.add(new Vector3().fromBufferAttribute(p, i).applyMatrix4(m).sub(new Vector3(2, 0, 1)));
      expect(Math.cos(Math.atan2(mid.x, mid.z) - Math.atan2(dx, dz))).toBeGreaterThan(0.99);
    }
    r.shots = [];
    r.update(sim as SimView, 1, 0.1, -1);
    expect([ring.count, red.count]).toEqual([1, 0]);
  });
});

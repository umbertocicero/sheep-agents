import initJolt from 'jolt-physics/wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { World, type Prop } from '../src/sim/world';
import { Breakables } from '../src/render/breakables';
import { Debris, MOST, obstacles } from '../src/render/debris';
import { DebrisWorld, POSE } from '../src/render/debrisWorld';
import type { ToDebris } from '../src/render/debrisWorker';
import { surfaceMat } from '../src/render/surface';

const cfg = cloneConfig();
const chance = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
let J: Awaited<ReturnType<typeof initJolt>>;
beforeAll(async () => {
  J = await initJolt({ locateFile: () => new URL('../node_modules/jolt-physics/dist/jolt-physics.wasm.wasm', import.meta.url).pathname });
});

/** Come `debrisWorker.ts`, ma senza worker: risponde subito. */
function fake(): Worker {
  const w = new DebrisWorld(J);
  const port = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    terminate() {},
    postMessage(m: ToDebris) {
      if (m.t === 'reset') w.reset(m.obstacles);
      else if (m.t === 'burst') w.burst(m.prop, m.left, m.pieces);
      else if (m.t === 'remove') w.remove(m.id);
      else port.onmessage!({ data: w.step(m.dt, m.flock) });
    },
  };
  return port as unknown as Worker;
}

function pasture(ready = true) {
  const world = new World(cfg);
  const breakables = new Breakables(world, chance(1), chance(2));
  breakables.build(surfaceMat(), []);
  let port!: Worker;
  const debris = new Debris(() => (port = fake()));
  breakables.scatter = (p, n, dx, dz) => debris.burst(p, n, dx, dz);
  debris.reset(world);
  if (ready) {
    debris.warm(60);
    port.onmessage!({ data: 'ready' } as MessageEvent);
  }
  const smash = (p: Prop) => {
    world.setHits(p.id, 99);
    breakables.hit(p, 1, 0);
  };
  const flock: { x: number; z: number }[] = [];
  const run = (seconds: number, each?: (t: number) => void) => {
    for (let i = 0; i < seconds * 60; i++) {
      each?.(i / 60);
      debris.update(1 / 60, flock.length, (id) => flock[id], () => 0);
    }
  };
  const meshes = () => debris.group.children.filter((_, i) => i % 2 === 0);
  return { world, debris, smash, run, flock, meshes };
}
const first = (w: World, kind: Prop['kind']) => w.props.find((p) => p.kind === kind)!;

describe('rottami', () => {
  it.each(['tractor', 'trailer', 'wood', 'fence'] as const)('%s: i pezzi volano, cadono e si fermano a terra, vicino', (kind) => {
    const t = pasture();
    const p = first(t.world, kind);
    t.smash(p);
    const from = t.meshes().map((m) => m.position.clone());
    expect(from.length).toBeGreaterThan(1);
    let top = 0;
    t.run(10, () => { for (const m of t.meshes()) top = Math.max(top, m.position.y); });
    expect(top).toBeGreaterThan(0.9);
    t.meshes().forEach((m, i) => {
      expect(m.position.y).toBeGreaterThan(0);
      expect(m.position.y).toBeLessThan(2);
      expect(m.position.distanceTo(from[i])).toBeLessThan(14);
    });
    const before = t.meshes().map((m) => m.position.clone());
    t.run(1);
    t.meshes().forEach((m, i) => expect(m.position.distanceTo(before[i])).toBeLessThan(0.4));
  });

  it('chi è lontano affonda, e non ce ne sono mai troppi', () => {
    const t = pasture();
    for (const p of t.world.props) if (!p.tree) t.smash(p);
    expect(t.meshes().length).toBe(MOST);
    t.run(20);
    expect(t.meshes().length).toBeLessThan(MOST);
    t.debris.reset(t.world);
    expect(t.debris.group.children.length).toBe(0);
  });

  it('una pecora che passa li sposta', () => {
    const t = pasture();
    const p = first(t.world, 'wood');
    const z = (p.box!.minZ + p.box!.maxZ) / 2;
    t.flock.push({ x: p.box!.minX - 4, z });
    t.smash(p);
    t.run(5);
    const before = t.meshes().map((m) => m.position.clone());
    t.run(2.5, () => (t.flock[0].x += 4 / 60));
    expect(Math.max(...t.meshes().map((m, i) => m.position.distanceTo(before[i])))).toBeGreaterThan(0.4);
  });

  it('senza la fisica non parte niente: restano i rottami fermi di sempre', () => {
    const t = pasture(false);
    for (const p of t.world.props) t.smash(p);
    expect(t.debris.group.children.length).toBe(0);
  });

  it('se la fisica si ferma i pezzi spariscono, non restano a mezz\'aria', () => {
    let port!: Worker;
    const debris = new Debris(() => (port = fake()));
    const world = new World(cfg);
    debris.reset(world);
    debris.warm(60);
    port.onmessage!({ data: 'ready' } as MessageEvent);
    const p = first(world, 'tractor');
    expect(debris.burst(p, 0, 1, 0)).toBe(true);
    port.onerror!({} as ErrorEvent);
    expect(debris.group.children.length).toBe(0);
    expect(debris.burst(p, 0, 1, 0)).toBe(false);
  });

  it('regge una partita intera di rotture senza numeri impossibili', () => {
    const w = new DebrisWorld(J);
    const world = new World(cfg);
    for (let round = 0; round < 30; round++) {
      w.reset(obstacles(world));
      w.burst(-9, null, [{ id: round, shape: 'box', half: [0.4, 0.1, 0.4], mass: 10, p: [0, 1, 0], q: [0, 0, 0, 1], v: [1, 3, 0], w: [2, 1, 0] }]);
      let out = new Float32Array();
      for (let i = 0; i < 30; i++) out = w.step(1 / 60, new Float32Array(150)) as Float32Array<ArrayBuffer>;
      expect(out.length).toBe(POSE);
      expect(out.every(Number.isFinite)).toBe(true);
    }
  });
});

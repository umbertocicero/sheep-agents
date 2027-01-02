import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig, CONFIG } from '../src/config';
import { DOG, dogRig } from '../src/render/dogGeometry';
import { pace, poseGait, STANDING } from '../src/render/gaitPose';
import type { BoneName } from '../src/render/pelt';
import { WOLF, wolfRig } from '../src/render/wolfGeometry';
import { Wolves } from '../src/render/wolves';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

const DT = 1 / 30;
interface Seen { x: number; z: number; yaw: number; speed: number; rest: number; act: string; hunt: unknown }
const setup = () => {
  const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
  const wolves = new Wolves(sim.world);
  // Alberi a caso, ma sempre gli stessi, nella fascia dove ci sono davvero.
  const { halfW: W, halfD: D } = sim.world;
  wolves.trees = Array.from({ length: 26 }, (_, i) => {
    const t = Math.sin(i * 7.3) * 0.95;
    const off = 5 + ((i * 2.7) % 7);
    return i % 4 < 2 ? { x: t * W, z: (i % 4 ? 1 : -1) * (D + off), r: 0.8 } : { x: (i % 4 === 2 ? 1 : -1) * (W + off), z: t * D, r: 0.8 };
  });
  return { sim, wolves, pack: (wolves as unknown as { pack: Seen[] }).pack, where: (id: number) => sim.sheep[id] };
};

describe('lupi', () => {
  it('restano fuori dal recinto, lontani dai tronchi, sparsi e mai tutti fermi', () => {
    const { sim, wolves, pack, where } = setup();
    const sides = new Set<number>();
    let moving = 0;
    let frames = 0;
    let spread = 0;
    const acts = new Set<string>();
    for (let i = 0; i < 30 * 240; i++) {
      wolves.update(sim, DT, where);
      frames++;
      if (pack.some((w) => w.speed > 0.3)) moving++;
      const here = new Set<number>();
      for (const w of pack) {
        const [ox, oz] = [Math.abs(w.x) - sim.world.halfW, Math.abs(w.z) - sim.world.halfD];
        expect(Math.max(ox, oz)).toBeGreaterThan(1.4);
        expect(Math.max(ox, oz)).toBeLessThan(14);
        for (const t of wolves.trees) expect(Math.hypot(w.x - t.x, w.z - t.z)).toBeGreaterThan(t.r + 0.3);
        here.add(ox > oz ? (w.x > 0 ? 0 : 1) : w.z > 0 ? 2 : 3);
        if (w.rest >= 0) acts.add(w.act);
      }
      spread += here.size;
      here.forEach((s) => sides.add(s));
    }
    expect(sides.size).toBe(4);
    expect(spread / frames).toBeGreaterThan(2);
    expect(moving / frames).toBeGreaterThan(0.85);
    expect(acts).toEqual(new Set(['watch', 'sniff', 'sit']));
  });

  it('accorrono in tre da chi ha una pecora in braccio vicino al recinto', () => {
    const { sim, wolves, pack, where } = setup();
    const s = sim.sheep[3];
    Object.assign(s, { x: 10, z: sim.world.halfD - 3, toss: 0.9 });
    for (let i = 0; i < 30 * 16; i++) wolves.update(sim, DT, where);
    const near = pack.filter((w) => Math.hypot(w.x - s.x, w.z - s.z) < 9);
    expect(near.length).toBe(3);
    for (const w of near) expect(Math.abs(w.speed)).toBeLessThan(0.5);
  });

  it('arrivano in tempo sulla preda, la portano via e poi tornano a girare', () => {
    const { sim, wolves, pack } = setup();
    const [x, z] = [0, sim.world.halfD + 2.5];
    wolves.hunt(7, x, z, sim.time, CONFIG.wolves.bite);
    const start = sim.time;
    const at = (): { x: number; z: number } => wolves.taken(7, x, z, sim.time) ?? { x, z };
    while (sim.time < start + CONFIG.wolves.bite) {
      wolves.update(sim, DT, at);
      (sim as { time: number }).time += DT;
    }
    const hunters = pack.filter((w) => w.hunt);
    expect(hunters.length).toBe(2);
    for (const w of hunters) expect(Math.hypot(w.x - x, w.z - z)).toBeLessThan(2.6);
    for (let i = 0; i < 30 * 14; i++) {
      wolves.update(sim, DT, at);
      (sim as { time: number }).time += DT;
    }
    expect(wolves.taken(7, x, z, sim.time)?.gone).toBe(true);
    expect(pack.some((w) => w.hunt)).toBe(false);
  });

  it('a partita ferma non si spostano', () => {
    const { sim, wolves, pack, where } = setup();
    for (let i = 0; i < 90; i++) wolves.update(sim, DT, where);
    const before = pack.map((w) => [w.x, w.z, w.yaw]);
    for (let i = 0; i < 90; i++) wolves.update(sim, DT, where, undefined, true);
    expect(pack.map((w) => [w.x, w.z, w.yaw])).toEqual(before);
  });

  it.each([
    [WOLF, 0.6], [WOLF, 1.15], [WOLF, 2.7], [WOLF, 6.2], [WOLF, -3.6],
    [DOG, 0.6], [DOG, 1.2], [DOG, 3], [DOG, 4.4], [DOG, 5.4],
  ])('le zampe a terra non scivolano, né ai lupi né al cane (prova %#)', (build, speed) => {
    const { rig } = build === WOLF ? wolfRig() : dogRig();
    const SIZE = build.size;
    rig.root.scale.setScalar(SIZE);
    const feet: BoneName[] = ['pawL', 'pawR', 'toesL', 'toesR'];
    const last = new Map<BoneName, THREE.Vector3>();
    let [phase, slid, planted] = [0, 0, 0];
    const dt = 1 / 120;
    for (let i = 0; i < 240; i++) {
      phase += pace(speed, 0, SIZE) * dt;
      rig.root.position.z += speed * dt;
      poseGait(rig, build, { speed, spin: 0, phase, clock: i * dt, slope: 0 }, STANDING);
      rig.root.updateMatrixWorld(true);
      for (const f of feet) {
        const p = rig[f].getWorldPosition(new THREE.Vector3());
        const was = last.get(f);
        const rest = build.pivots[f.startsWith('paw') ? 'paw' : 'toes'][1];
        // A terra con tutta la pianta: la caviglia è all'altezza del riposo.
        if (was && p.y < (rest + 0.006) * SIZE && was.y < (rest + 0.006) * SIZE) {
          slid += Math.abs(p.z - was.z);
          planted += Math.abs(speed) * dt;
        }
        expect(p.y).toBeGreaterThan((rest - 0.03) * SIZE);
        last.set(f, p);
      }
    }
    expect(planted).toBeGreaterThan(0);
    expect(slid / planted).toBeLessThan(0.15);
  });
});

import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import type { GameMode } from '../src/sim/modes/gameMode';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { newSteer, World } from '../src/sim/world';

const cfg = cloneConfig();
const world = new World(cfg);
const flockOnly: GameMode = { id: 'flock', name: 'Solo gregge', duration: 999, assignRoles: () => {}, evaluate: () => null };

describe('nascondigli', () => {
  it('ogni oggetto alto copre dalla vista e ferma i colpi', () => {
    for (const b of world.boxes.filter((x) => x.kind !== 'trough')) {
      const z = (b.minZ + b.maxZ) / 2;
      expect(world.rayBlock(b.minX - 0.6, z, b.maxX + 0.6, z)).toBeLessThan(1);
    }
    for (const t of world.trees) expect(world.rayBlock(t.x - 2, t.z, t.x + 2, t.z)).toBeLessThan(1);
  });

  it('gli oggetti non si toccano: tra uno e l\'altro una pecora passa o non entra', () => {
    const solids = [...world.boxes, ...world.trees.map((t) => ({ minX: t.x - t.r, maxX: t.x + t.r, minZ: t.z - t.r, maxZ: t.z + t.r }))];
    for (let i = 0; i < solids.length; i++) {
      for (let j = i + 1; j < solids.length; j++) {
        const a = solids[i];
        const b = solids[j];
        const gap = Math.hypot(Math.max(0, a.minX - b.maxX, b.minX - a.maxX), Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ));
        expect(gap === 0 || gap > cfg.flock.radius * 2 + 0.1, `${i} e ${j}: ${gap}`).toBe(true);
      }
    }
  });
});

describe('aggirare gli ostacoli', () => {
  it('da ogni lato di ogni oggetto si arriva dalla parte opposta', () => {
    const r = cfg.flock.radius;
    for (const b of world.boxes) {
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const hx = (b.maxX - b.minX) / 2 + 1.5;
      const hz = (b.maxZ - b.minZ) / 2 + 1.5;
      for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const p = { x: cx + sx * hx, z: cz + sz * hz };
        const goal = { x: cx - sx * hx, z: cz - sz * hz };
        // Salta i lati chiusi da un recinto o da un altro oggetto.
        if ([p, goal].some((q) => world.resolveCircle({ ...q }, r))) continue;
        let steps = 0;
        while (Math.hypot(goal.x - p.x, goal.z - p.z) > 0.4 && steps++ < 900) {
          const d = Math.hypot(goal.x - p.x, goal.z - p.z);
          const v = cfg.flock.walkSpeed;
          const [vx, vz] = world.avoid(p.x, p.z, ((goal.x - p.x) / d) * v, ((goal.z - p.z) / d) * v, goal.x, goal.z);
          p.x += vx / 30;
          p.z += vz / 30;
          world.resolveCircle(p, r);
        }
        expect(steps, `${b.kind} (${cx}, ${cz}) da ${sx},${sz}`).toBeLessThan(900);
      }
    }
  });

  it('si arriva ovunque ci sia posto, anche accanto a un tronco o dietro al rimorchio', () => {
    const r = cfg.flock.radius;
    const rng = new Rng(7);
    const spot = () => {
      for (;;) {
        const p = { x: rng.range(-world.halfW, world.halfW), z: rng.range(-world.halfD, world.halfD) };
        if (!world.resolveCircle({ ...p }, r + 0.2)) return p;
      }
    };
    const trips = [
      // Tragitti che si bloccavano davvero.
      { v: 1.2, from: { x: 1.3, z: 16.7 }, to: { x: -7, z: 16.4 } },
      { v: 1.2, from: { x: -27, z: 8 }, to: { x: 14.8, z: 7 } },
      { v: 4.8, from: { x: -1.2, z: -9.3 }, to: { x: 7.4, z: 17.4 } },
      { v: 4.8, from: { x: 1.9, z: 19.2 }, to: { x: 17.2, z: -9.4 } },
      ...Array.from({ length: 3000 }, (_, i) => ({ v: i % 2 ? 1.2 : 4.8, from: spot(), to: spot() })),
    ];
    const lost: string[] = [];
    for (const { v, from, to } of trips) {
      const p = { ...from };
      const memory = newSteer();
      let left = Math.ceil(((Math.hypot(to.x - p.x, to.z - p.z) * 3 + 10) / v) * 30);
      for (; left > 0; left--) {
        const d = Math.hypot(to.x - p.x, to.z - p.z);
        if (d < 0.4) break;
        const [vx, vz] = world.steer(memory, p.x, p.z, ((to.x - p.x) / d) * v, ((to.z - p.z) / d) * v, to.x, to.z);
        p.x += vx / 30;
        p.z += vz / 30;
        world.resolveCircle(p, r);
      }
      if (left === 0) lost.push(`${v}: ${from.x},${from.z} > ${to.x},${to.z}, ferma a ${p.x},${p.z}`);
    }
    expect(lost).toEqual([]);
  });

  it('nel panico il gregge non resta incastrato contro gli oggetti', () => {
    let stuck = 0;
    let running = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const sim = new Simulation({ seed, config: cloneConfig(), mode: flockOnly, scheduledEvents: false });
      for (const s of sim.sheep) s.dumb = false;
      for (const kind of ['bark', 'thunder', 'shot'] as const) {
        sim.triggerPanic(kind);
        for (let i = 0; i < 30 * 9; i++) {
          sim.step([]);
          if (i < 60 || i > 150) continue;
          for (const s of sim.sheep) {
            // Lontano dal portone del fienile, dove la calca è voluta.
            const { barnFront } = sim.world;
            if (Math.hypot(s.dvx, s.dvz) < 3 || Math.hypot(s.x - barnFront.x, s.z - barnFront.z) < 10) continue;
            running++;
            if (Math.hypot(s.vx, s.vz) < 0.6) stuck++;
          }
        }
      }
    }
    expect(running).toBeGreaterThan(5000);
    expect(stuck / running).toBeLessThan(0.05);
  });
});

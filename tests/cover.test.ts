import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import type { GameMode } from '../src/sim/modes/gameMode';
import { Simulation } from '../src/sim/simulation';
import { World } from '../src/sim/world';

const cfg = cloneConfig();
const world = new World(cfg);
const flockOnly: GameMode = { id: 'flock', name: 'Solo gregge', duration: 999, assignRoles: () => {}, evaluate: () => null };

describe('nascondigli', () => {
  it('ogni oggetto alto copre dalla vista e ferma i colpi', () => {
    for (const b of world.boxes.filter((x) => x.kind !== 'trough')) {
      const z = (b.minZ + b.maxZ) / 2;
      expect(world.canSee(b.minX - 0.6, z, b.maxX + 0.6, z)).toBe(false);
      expect(world.rayBlock(b.minX - 0.6, z, b.maxX + 0.6, z)).toBeLessThan(1);
    }
    for (const t of world.trees) expect(world.canSee(t.x - 2, t.z, t.x + 2, t.z)).toBe(false);
  });

  it('il granturco nasconde chi è dentro, nei due sensi, ma non ferma i colpi', () => {
    for (const c of world.corn) {
      const x = (c.minX + c.maxX) / 2;
      const z = (c.minZ + c.maxZ) / 2;
      const out = c.maxZ + 0.5;
      expect(world.canSee(x, out, x, z)).toBe(false);
      expect(world.canSee(x, z, x, out)).toBe(false);
      expect(world.rayBlock(x, out, x, z)).toBe(1);
      // Sul bordo ci si vede ancora.
      expect(world.canSee(x, out, x, c.maxZ - 1)).toBe(true);
    }
  });

  it('un bot non vede chi è nel folto del granturco, ma lo sente se è a un passo', () => {
    const sim = new Simulation({ seed: 5, config: cfg, mode: flockOnly, scheduledEvents: false });
    const c = world.corn[0];
    const [a, b] = sim.sheep;
    for (const s of sim.sheep) s.alive = s === a || s === b;
    b.x = (c.minX + c.maxX) / 2;
    b.z = (c.minZ + c.maxZ) / 2;
    a.x = b.x;
    a.z = c.maxZ + 2;
    a.yaw = Math.PI;
    a.headYaw = 0;
    expect(sim.botView(a.id).visible.some((v) => v.id === b.id)).toBe(false);
    a.z = b.z + 2.5;
    expect(sim.botView(a.id).visible.some((v) => v.id === b.id)).toBe(true);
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

  it('nel panico il gregge non resta incastrato contro gli oggetti', () => {
    let stuck = 0;
    let running = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const sim = new Simulation({ seed, config: cloneConfig(), mode: flockOnly, scheduledEvents: false });
      for (const s of sim.sheep) s.dumb = false;
      for (const kind of ['gate', 'thunder', 'gate', 'shot'] as const) {
        sim.triggerPanic(kind, kind === 'gate' ? 40 * (seed % 2 ? 1 : -1) : undefined, kind === 'gate' ? 0 : undefined);
        for (let i = 0; i < 30 * 9; i++) {
          sim.step([]);
          if (i < 60 || i > 150) continue;
          for (const s of sim.sheep) {
            // Lontano dal cancello, dove la calca è voluta.
            if (Math.hypot(s.dvx, s.dvz) < 3 || Math.hypot(s.x, s.z) < 10) continue;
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

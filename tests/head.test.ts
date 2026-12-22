import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { HeadLook } from '../src/game/headLook';
import { wrapAngle } from '../src/sim/math';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

function setup(seed: number) {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed, config: cfg, mode: new ClassicMode(240, 0), scheduledEvents: false });
  // Con un solo agente la partita finirebbe subito.
  sim.mode.evaluate = () => null;
  const rng = new Rng(seed);
  return { cfg, sim, head: new HeadLook(cfg, () => rng.next()) };
}

const speed = (s: Sheep): number => Math.hypot(s.vx, s.vz);
const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

describe('sguardo del giocatore', () => {
  it('a telecamera ferma, camminando in tondo, la testa si muove come quella delle pecore vere', () => {
    const mine: number[] = [];
    const real: number[] = [];
    for (let seed = 1; seed <= 6; seed++) {
      const { sim, head } = setup(seed);
      const p = sim.player!;
      for (let i = 0; i < 30 * 60; i++) {
        const g = head.tick({ bodyYaw: p.yaw, cameraYaw: 1, cameraPitch: 0.3, moving: true, running: false, grazing: false }, sim.dt);
        sim.step([{ ...emptyCommand(p.id), moveX: Math.sin(i / 60), moveZ: Math.cos(i / 60), lookYaw: g.yaw, lookPitch: g.pitch }]);
        if (i % 10) continue;
        for (const s of sim.sheep) if (speed(s) > 0.6) (s === p ? mine : real).push(Math.abs(s.headYaw));
      }
    }
    // Il 99%: un urto contro un oggetto può girare di scatto il corpo, e la testa resta indietro un attimo.
    mine.sort((a, b) => a - b);
    expect(mine[Math.floor(mine.length * 0.99)]).toBeLessThan(0.55);
    expect(Math.abs(mean(mine) - mean(real))).toBeLessThan(0.12);
  });

  it('da fermo si guarda intorno invece di restare immobile', () => {
    const { sim, head } = setup(3);
    const p = sim.player!;
    const seen: number[] = [];
    for (let i = 0; i < 30 * 30; i++) {
      const g = head.tick({ bodyYaw: p.yaw, cameraYaw: 0, cameraPitch: 0.3, moving: false, running: false, grazing: false }, sim.dt);
      sim.step([{ ...emptyCommand(p.id), lookYaw: g.yaw, lookPitch: g.pitch }]);
      seen.push(wrapAngle(p.yaw + p.headYaw));
    }
    expect(Math.max(...seen) - Math.min(...seen)).toBeGreaterThan(0.8);
  });

  it('segue la telecamera mentre la si muove e torna naturale dopo 2 secondi', () => {
    const { cfg, head } = setup(4);
    const c = { bodyYaw: 0, cameraYaw: 1.4, cameraPitch: 0.3, moving: true, running: false, grazing: false };
    head.cameraMoved(0.05, 0);
    expect(head.tick(c, 1 / 30).yaw).toBe(1.4);
    for (let i = 0; i < 30 * (cfg.camera.headHold - 0.2); i++) head.tick(c, 1 / 30);
    expect(head.tick(c, 1 / 30).yaw).toBe(1.4);
    for (let i = 0; i < 15; i++) head.tick(c, 1 / 30);
    expect(Math.abs(head.tick(c, 1 / 30).yaw)).toBeLessThan(0.46);
  });

  it('in corsa guarda dritto', () => {
    const { head } = setup(5);
    expect(head.tick({ bodyYaw: 2, cameraYaw: 0, cameraPitch: 0.3, moving: true, running: true, grazing: false }, 1 / 30).yaw).toBe(2);
  });
});

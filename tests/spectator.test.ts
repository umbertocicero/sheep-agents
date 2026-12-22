import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { Spectator } from '../src/game/spectator';
import type { CameraRig } from '../src/render/cameraRig';
import type { SheepView } from '../src/render/sheepRenderer';

const still = { x: 0, y: 0, run: false };
const noLook = { dx: 0, dy: 0, zoom: 0 };
const flock = [{ x: 10, z: 10, alive: true }, { x: 20, z: 10, alive: true }, { x: -40, z: -20, alive: false }] as SheepView[];

function setup() {
  const cfg = cloneConfig();
  const rig = { yaw: 0, pitch: 0.38, distance: 5.5, look: () => undefined } as unknown as CameraRig;
  const s = new Spectator(cfg, rig);
  const run = (secs: number, move = still) => {
    for (let t = 0; t < secs; t += 1 / 30) s.tick(1 / 30, flock, move, noLook);
  };
  return { cfg, rig, s, run };
}

describe('spettatore', () => {
  it('resta sul proprio corpo, poi segue il gregge vivo', () => {
    const { cfg, s, run } = setup();
    s.begin({ x: -5, z: 3 });
    run(cfg.spectator.bodyTime - 0.2, { x: 0, y: 1, run: false });
    expect([s.x, s.z, s.free]).toEqual([-5, 3, false]);
    run(8);
    expect(s.free).toBe(true);
    expect(s.x).toBeCloseTo(15, 1);
    expect(s.z).toBeCloseTo(10, 1);
    expect(s.distance).toBeCloseTo(cfg.spectator.distance, 1);
  });

  it('con il joystick si sposta dove vuole, senza uscire dal pascolo né essere riportato indietro', () => {
    const { cfg, s, run } = setup();
    s.begin(null);
    run(1, { x: 0, y: 1, run: false });
    const z = s.z;
    expect(z).toBeGreaterThan(5);
    run(3);
    expect(s.z).toBe(z);
    run(30, { x: 0, y: 1, run: true });
    expect(s.z).toBeLessThanOrEqual(cfg.world.halfDepth);
  });
});

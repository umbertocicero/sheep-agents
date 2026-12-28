import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { mouthGeometry, sheepHeadGeometry } from '../src/render/sheepGeometry';
import { SheepRenderer } from '../src/render/sheepRenderer';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

describe('bocca', () => {
  it.each([false, true])('aprendosi scende la mandibola, gli occhi restano fermi e dentro si scava la gola (lontana: %s)', (far) => {
    const g = sheepHeadGeometry(far);
    const [pos, lip] = [g.getAttribute('position'), g.getAttribute('lip')];
    let [chin, brow, deep] = [0, 0, 0];
    for (let i = 0; i < pos.count; i++) {
      const moved = Math.hypot(lip.getX(i), lip.getY(i), lip.getZ(i));
      if (pos.getY(i) > 0) brow = Math.max(brow, moved);
      if (lip.getW(i) < 0) chin = Math.min(chin, lip.getY(i));
      else deep = Math.min(deep, lip.getZ(i));
    }
    expect(chin).toBeLessThan(-0.08);
    expect(brow).toBeLessThan(0.005);
    expect(deep).toBeLessThan(-0.12);
  });

  it('i denti stanno dentro il muso, non davanti', () => {
    const [head, teeth] = [sheepHeadGeometry(), mouthGeometry()].map((g) => {
      const [pos, lip] = [g.getAttribute('position'), g.getAttribute('lip')];
      return new THREE.Box3().setFromPoints(Array.from({ length: pos.count }, (_, i) => new THREE.Vector3(pos.getX(i) + lip.getX(i), pos.getY(i) + lip.getY(i), pos.getZ(i) + lip.getZ(i))));
    });
    expect(head.containsBox(teeth)).toBe(true);
  });

  it('chi ghigna tiene la bocca chiusa, anche in corsa', () => {
    const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
    const agent = sim.sheep.find((s) => s.agent)!;
    agent.agent!.revealedUntil = Infinity;
    for (const s of sim.sheep) Object.assign(s, { vx: 5, vz: 0, grazing: false });
    const r = new SheepRenderer(sim.sheep.length);
    for (let i = 0; i < 40; i++) r.update(sim, 1, 1 / 30, -1);
    expect((r as unknown as { mouth: THREE.InstancedMesh }).mouth.count).toBe(49);
    r.dispose();
  });
});

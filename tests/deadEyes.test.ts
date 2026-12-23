import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { DogRenderer } from '../src/render/dogRenderer';
import { SheepRenderer } from '../src/render/sheepRenderer';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

describe('X sugli occhi dei morti', () => {
  it('le hanno tutte le pecore morte, agenti compresi, e nessuna viva', () => {
    const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
    const r = new SheepRenderer(sim.sheep.length);
    const crosses = r.group.getObjectByName('crosses') as THREE.InstancedMesh;
    r.update(sim, 1, 0.03, -1);
    expect(crosses.count).toBe(0);
    const agent = sim.sheep.find((s) => s.agent)!;
    const plain = sim.sheep.find((s) => !s.agent)!;
    for (const s of [agent, plain]) {
      s.alive = false;
      s.deathTime = sim.time;
    }
    r.update(sim, 1, 0.03, -1);
    expect(crosses.count).toBe(4);
    // L'agente morto non ghigna più: ha la lingua fuori.
    const count = (name: string): number => (r.group.getObjectByName(name) as THREE.InstancedMesh).count;
    expect(count('grin')).toBe(0);
    expect(count('tongue')).toBe(1);
    r.dispose();
  });

  it('il cane le ha solo da morto', () => {
    const r = new DogRenderer();
    const visible = (): boolean => (r.group.getObjectByName('deadEyes') as THREE.Mesh).visible;
    const dog = { x: 0, z: 0, px: 0, pz: 0, yaw: 0, pyaw: 0, vx: 0, vz: 0, alive: true, deathTime: -1, barkAt: -99, barks: 3 };
    r.update(dog, 1, 1, 0.03);
    expect(visible()).toBe(false);
    r.update({ ...dog, alive: false, deathTime: 1 }, 1, 1, 0.03);
    expect(visible()).toBe(true);
  });

  it("l'auricolare si vede solo sugli agenti svelati o morti", () => {
    const sim = new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
    const r = new SheepRenderer(sim.sheep.length);
    const earpiece = r.group.getObjectByName('earpiece') as THREE.InstancedMesh;
    r.update(sim, 1, 0.03, -1);
    expect(earpiece.count).toBe(0);
    const [first, second] = sim.sheep.filter((s) => s.agent);
    const plain = sim.sheep.find((s) => !s.agent)!;
    first.agent!.aimT = sim.cfg.agent.drawTime;
    for (const s of [second, plain]) {
      s.alive = false;
      s.deathTime = sim.time;
    }
    r.update(sim, 1, 0.03, -1);
    expect(earpiece.count).toBe(2);
    r.dispose();
  });
});

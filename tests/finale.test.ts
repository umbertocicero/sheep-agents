import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { Replay, ReplayView, slowMotion } from '../src/game/replay';
import { SheepRenderer } from '../src/render/sheepRenderer';
import { FLATTEN, SUN } from '../src/render/sunShadow';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

const newSim = () => new Simulation({ seed: 5, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });

describe('replay del finale', () => {
  it('rivede gli ultimi secondi e tiene in piedi chi muore fino al colpo', () => {
    const sim = newSim();
    const replay = new Replay();
    for (let i = 0; i < 120; i++) {
      sim.step([]);
      replay.record(sim);
    }
    const victim = sim.sheep.find((s) => s.agent)!;
    const { x } = victim;
    sim.step([]);
    victim.alive = false;
    victim.deathTime = sim.time;
    replay.record(sim);
    expect(replay.end - replay.start).toBeLessThan(2.7);
    const view = new ReplayView(sim.cfg);
    replay.sample(sim.time - 0.02, view, sim.world);
    expect(view.sheep[victim.id].alive).toBe(true);
    expect(view.sheep[victim.id].x).toBeCloseTo(x, 1);
    replay.sample(sim.time, view, sim.world);
    expect(view.sheep[victim.id].alive).toBe(false);
  });

  it('oltre la fine chi correva prosegue di slancio, rallenta e resta nel recinto', () => {
    const sim = newSim();
    const [runner, edge] = sim.sheep;
    Object.assign(runner, { x: 0, z: 0, vx: 4, vz: 0 });
    Object.assign(edge, { x: sim.world.halfW - 0.7, z: 0, vx: 4.8, vz: 0 });
    const replay = new Replay();
    replay.record(sim);
    const view = new ReplayView(sim.cfg);
    replay.sample(sim.time + 0.3, view, sim.world);
    const near = view.sheep[runner.id].x;
    replay.sample(sim.time + 3, view, sim.world);
    expect(near).toBeGreaterThan(0.5);
    expect(view.sheep[runner.id].x).toBeGreaterThan(near);
    expect(view.sheep[runner.id].x).toBeLessThan(2.1);
    expect(view.sheep[runner.id].vx).toBeLessThan(0.05);
    expect(view.sheep[edge.id].x).toBeLessThan(sim.world.halfW);
  });

  it('è più lento proprio sul colpo', () => {
    expect(slowMotion(0.1)).toBeLessThan(slowMotion(-0.6));
    expect(slowMotion(0.1)).toBeLessThan(slowMotion(1.2));
    for (let t = -1; t < 2; t += 0.05) expect(slowMotion(t)).toBeGreaterThan(0.1);
  });
});

describe('colpi e ombre', () => {
  it('chi è colpito vola via solo da morto, agente o pecora vera allo stesso modo', () => {
    const sim = newSim();
    const r = new SheepRenderer(sim.sheep.length);
    const pair = [sim.sheep.find((s) => s.agent)!, sim.sheep.find((s) => !s.agent)!];
    for (const s of pair) r.fling(s.id, 1, 0, 2);
    r.update(sim, 1, 0.03, -1);
    for (const s of pair) expect(r.position(s.id).x).toBeCloseTo(s.x);
    for (const s of pair) Object.assign(s, { alive: false, deathTime: sim.time - 2 });
    r.update(sim, 1, 0.03, -1);
    for (const s of pair) expect(r.position(s.id).x).toBeCloseTo(s.x + 2);
    r.dispose();
  });

  it('ogni ombra finisce a terra, dalla parte opposta al sole', () => {
    const top = new THREE.Vector3(3, 2, -1).applyMatrix4(FLATTEN);
    expect(top.y).toBeCloseTo(0.03);
    expect(Math.sign(top.x - 3)).toBe(-Math.sign(SUN.x));
    expect(Math.sign(top.z + 1)).toBe(-Math.sign(SUN.z));
  });
});

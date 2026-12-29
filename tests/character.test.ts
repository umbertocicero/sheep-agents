import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import { LOOKS, earAngles, hasFlower, lookOf, shock, sideEye, squash, sway, type Gait } from '../src/render/character';
import { SheepRenderer, type SimView } from '../src/render/sheepRenderer';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

const flock = () => new Simulation({ seed: 9, config: cloneConfig(), mode: new ClassicMode(240, 5), scheduledEvents: false });
const still: Gait = { id: 3, clock: 0, phase: 0, moving: 0, running: 0, jump: 0, landed: 99, graze: 0, shock: 0 };

/** Tutto ciò che finisce sullo schermo: posizioni, colori e movimento di ogni parte. */
function drawn(r: SheepRenderer): number[][] {
  return r.group.children.map((o) => {
    const m = o as THREE.InstancedMesh;
    const live = m.geometry.getAttribute('live') as THREE.InterleavedBufferAttribute | undefined;
    return [
      m.count, ...m.instanceMatrix.array.slice(0, m.count * 16), ...(m.instanceColor?.array.slice(0, m.count * 3) ?? []),
      ...(live?.array.slice(0, m.count * live.data.stride) ?? []),
    ];
  });
}

describe('carattere delle pecore', () => {
  it('un agente mimetizzato si disegna esattamente come una pecora vera, anche spaventato da uno sparo', () => {
    const sim = flock();
    const blind: SimView = { cfg: sim.cfg, dog: sim.dog, get time() { return sim.time; }, get sheep() { return sim.sheep.map((s) => ({ ...s, role: 'normal' as const, agent: null })); }, isRevealed: () => false };
    const [a, b] = [new SheepRenderer(50), new SheepRenderer(50)];
    for (let i = 0; i < 150; i++) {
      sim.step([]);
      if (i === 90) for (const r of [a, b]) r.startle(0, 0);
      a.update(sim, 1, sim.dt, -1);
      b.update(blind, 1, sim.dt, -1);
      if (i % 15 === 0 || i > 90) expect(drawn(a)).toEqual(drawn(b));
    }
    a.dispose();
    b.dispose();
  });

  it('ogni aspetto lo portano più pecore: nessuna è riconoscibile da sola', () => {
    for (const look of LOOKS) expect(Array.from({ length: 50 }, (_, i) => lookOf(i)).filter((l) => l === look).length).toBeGreaterThanOrEqual(5);
  });

  it('il fiore lo portano solo tre pecore, uguali tra loro', () => {
    const ids = Array.from({ length: 50 }, (_, i) => i).filter(hasFlower);
    expect(ids).toHaveLength(3);
    expect(new Set(ids.map(lookOf)).size).toBe(1);
  });

  it('atterrando si schiaccia, poi torna com\'era', () => {
    expect(squash({ ...still, landed: 0 })).toBeGreaterThan(0.15);
    expect(squash({ ...still, landed: 0.16 })).toBeLessThan(-0.03);
    expect(Math.abs(squash({ ...still, landed: 2 }))).toBeLessThan(1e-6);
  });

  it('da ferma la lana quasi non si muove, in corsa rimbalza e le orecchie sventolano', () => {
    const span = (g: Partial<Gait>, fn: (g: Gait, out: Float32Array) => void) => {
      const v = Array.from({ length: 60 }, (_, i) => { const o = new Float32Array(3); fn({ ...still, phase: i / 8, ...g }, o); return o[1]; });
      return Math.max(...v) - Math.min(...v);
    };
    expect(span({}, sway)).toBeLessThan(0.005);
    expect(span({ moving: 1, running: 1 }, sway)).toBeGreaterThan(0.08);
    expect(span({ moving: 1, running: 1 }, (g, o) => earAngles(g, [0, 0], o))).toBeGreaterThan(0.7);
  });

  it('allo sparo sbarrano gli occhi tutte, prima le vicine, e poi passa', () => {
    const bang = [{ x: 0, z: 0, at: 10 }];
    for (let id = 0; id < 50; id++) {
      expect(shock(id, 30, 20, 10.95, bang)).toBeGreaterThan(0.5);
      expect(shock(id, 30, 20, 13, bang)).toBe(0);
    }
    expect(shock(4, 1, 0, 10.2, bang)).toBeGreaterThan(shock(4, 40, 0, 10.2, bang));
  });

  it('ogni pecora dà occhiate da una parte e dall\'altra, ma per lo più guarda davanti', () => {
    for (let id = 0; id < 50; id++) {
      const v = Array.from({ length: 1200 }, (_, i) => sideEye(id, i / 4));
      expect(Math.min(...v)).toBeLessThan(-0.8);
      expect(Math.max(...v)).toBeGreaterThan(0.8);
      expect(v.filter((x) => x !== 0).length / v.length).toBeLessThan(0.45);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { placement, Spatial } from '../src/audio/spatial';

const ear = { x: 0, z: 0, yaw: 0 };

describe('audio spaziale', () => {
  it('distingue destra, sinistra, davanti e dietro secondo dove si guarda', () => {
    // Con yaw 0 si guarda verso +z e la destra è -x, come nella telecamera.
    expect(placement(ear, -10, 0, 8).side).toBeCloseTo(1);
    expect(placement(ear, 10, 0, 8).side).toBeCloseTo(-1);
    expect(placement(ear, 0, 10, 8).front).toBeCloseTo(1);
    expect(placement(ear, 0, -10, 8).front).toBeCloseTo(-1);
    const turned = placement({ ...ear, yaw: Math.PI / 2 }, 10, 0, 8);
    expect(turned.front).toBeCloseTo(1);
    expect(turned.side).toBeCloseTo(0);
  });

  it('da lontano è più piano e ovattato, alle spalle più ovattato', () => {
    const near = placement(ear, 0, 5, 8);
    const far = placement(ear, 0, 40, 8);
    expect(near.gain).toBe(1);
    expect(far.gain).toBeCloseTo(0.2);
    expect(far.cutoff).toBeLessThan(near.cutoff / 2);
    expect(placement(ear, 0, -5, 8).cutoff).toBeLessThan(near.cutoff / 2);
  });

  it('i suoni della propria pecora stanno al centro, senza salti', () => {
    for (const x of [0, 0.4]) {
      const p = placement(ear, x, 0, 8);
      expect(Math.hypot(p.side, p.front)).toBe(0);
    }
    expect(Math.abs(placement(ear, 1.5, 0, 8).side)).toBeLessThan(0.5);
  });

  it('un suono in corso resta al suo posto se ci si gira, e finito si stacca', () => {
    const param = () => ({ value: 0, setTargetAtTime(v: number) { this.value = v; } });
    const cut: unknown[] = [];
    const node = () => ({
      gain: param(), frequency: param(), Q: param(), pan: param(), positionX: param(), positionY: param(), positionZ: param(),
      connect: (to: unknown) => to, disconnect() { cut.push(this); },
    });
    const panners: ReturnType<typeof node>[] = [];
    const ctx = {
      currentTime: 0, sampleRate: 48000, createGain: node, createBiquadFilter: node, createStereoPanner: node,
      createPanner: () => { const n = node(); panners.push(n); return n; },
    };
    const s = new Spatial(ctx as unknown as AudioContext, node() as unknown as AudioNode);
    s.listen(0, 0, 0);
    s.open(-10, 0, 1, 8, 2);
    const p = panners[panners.length - 1];
    expect(p.positionX.value).toBeCloseTo(1);
    s.listen(0, 0, Math.PI);
    expect(p.positionX.value).toBeCloseTo(-1);
    expect(cut).toHaveLength(0);
    ctx.currentTime = 2.1;
    s.listen(0, 0, 0);
    expect(cut.length).toBeGreaterThan(0);
    expect(p.positionX.value).toBeCloseTo(-1);
  });
});

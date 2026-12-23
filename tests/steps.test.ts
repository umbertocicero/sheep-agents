import { describe, expect, it } from 'vitest';
import { Footsteps, STEPS_NEAREST, type Step, type Walker } from '../src/audio/steps';

const sheep = (id: number, x: number, speed: number, more: Partial<Walker> = {}): Walker =>
  ({ id, x, z: 0, vx: 0, vz: speed, alive: true, jump: 0, ...more });
const ear = { x: 0, z: 0 };

/** Passi sentiti in `seconds` secondi a 60 fotogrammi al secondo. */
function hear(flock: Walker[], seconds = 4, dt = 1 / 60): Step[] {
  const f = new Footsteps();
  const all: Step[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) all.push(...f.tick(flock, ear, dt));
  return all;
}

describe('passi delle pecore', () => {
  it('chi è fermo, morto, in aria o lontano non fa passi, e nemmeno a partita ferma', () => {
    expect(hear([sheep(1, 3, 0), sheep(2, 3, 4, { alive: false }), sheep(3, 3, 4, { jump: 0.5 }), sheep(4, 30, 4)])).toHaveLength(0);
    expect(hear([sheep(1, 3, 4)], 4, 0)).toHaveLength(0);
  });

  it('chi corre fa più passi di chi cammina, dal punto in cui si trova', () => {
    const walk = hear([sheep(1, 3, 1)]);
    const run = hear([sheep(1, 3, 4.8)]);
    expect(walk.length).toBeGreaterThan(8);
    expect(run.length).toBeGreaterThan(walk.length * 1.8);
    expect(run[0]).toEqual({ x: 3, z: 0, run: true, own: false });
  });

  it('il passo di un agente non si distingue da quello di una pecora vera', () => {
    // Un agente cammina a 1,2 m/s, una pecora vera tra 0,75 e 1.
    expect(hear([sheep(1, 3, 1.2)])).toEqual(hear([sheep(1, 3, 0.8)]));
  });

  it('nel gregge in fuga si sentono solo le più vicine, oltre ai propri passi', () => {
    const flock = Array.from({ length: 30 }, (_, i) => sheep(i, i * 0.4, 4.8));
    const heard = hear(flock);
    expect(heard.some((s) => s.own)).toBe(true);
    expect(new Set(heard.filter((s) => !s.own).map((s) => s.x)).size).toBe(STEPS_NEAREST);
  });
});

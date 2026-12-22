import { describe, expect, it } from 'vitest';
import { cloneConfig } from '../src/config';
import type { GameMode } from '../src/sim/modes/gameMode';
import { Simulation } from '../src/sim/simulation';

describe('calca al cancello', () => {
  it('col tuono il gregge passa dal cancello senza compenetrarsi né restare bloccato', () => {
    const cfg = cloneConfig();
    const flockOnly: GameMode = { id: 'flock', name: 'Solo gregge', duration: 999, assignRoles: () => {}, evaluate: () => null };
    const sim = new Simulation({ seed: 4242, config: cfg, mode: flockOnly, scheduledEvents: false });
    for (const s of sim.sheep) s.dumb = false;

    const r = cfg.flock.radius;
    const gate = sim.world.gateHalf;
    let maxOverlap = 0;
    let crossed = new Set<number>();
    let illegalCrossings = 0;
    let crowdSamples = 0;

    for (let wave = 0; wave < 3; wave++) {
      sim.triggerPanic('thunder');
      sim.panic!.end = sim.time + 7;
      for (let i = 0; i < 30 * 10; i++) {
        const before = sim.sheep.map((s) => s.x);
        sim.step([]);
        let nearGate = 0;
        for (const s of sim.sheep) {
          if (Math.sign(before[s.id]) !== Math.sign(s.x) && before[s.id] !== 0) {
            if (Math.abs(s.z) > gate) illegalCrossings++;
            crossed.add(s.id);
          }
          if (Math.hypot(s.x, s.z) < 4) nearGate++;
        }
        if (nearGate >= 6) crowdSamples++;
        for (let a = 0; a < sim.sheep.length; a++) {
          for (let b = a + 1; b < sim.sheep.length; b++) {
            const d = Math.hypot(sim.sheep[a].x - sim.sheep[b].x, sim.sheep[a].z - sim.sheep[b].z);
            maxOverlap = Math.max(maxOverlap, 2 * r - d);
          }
        }
      }
      // Riporta tutte le pecore a ovest per la prossima ondata.
      if (wave < 2) {
        for (const s of sim.sheep) if (s.x > 0) { s.x = -s.x; s.px = s.x; }
        crossed = new Set();
      }
    }

    // Non si attraversano: compenetrazione residua minima.
    expect(maxOverlap).toBeLessThan(r * 0.5);
    // Nessuno passa attraverso la recinzione.
    expect(illegalCrossings).toBe(0);
    // C'è davvero calca vicino al cancello.
    expect(crowdSamples).toBeGreaterThan(30);
    // E il flusso continua: nell'ultima ondata la maggior parte passa.
    expect(crossed.size).toBeGreaterThan(sim.sheep.length * 0.6);
  });
});


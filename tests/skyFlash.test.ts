import { describe, expect, it, vi } from 'vitest';
import { cloneConfig } from '../src/config';
import { SkyFlash } from '../src/render/skyFlash';
import { ClassicMode } from '../src/sim/modes/classic';
import { Simulation } from '../src/sim/simulation';

vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }));
const { playPanic } = await import('../src/game/hud');

/** Istanti in cui il cielo si accende, a 60 fotogrammi al secondo. */
function onsets(flash: SkyFlash, seconds: number): number[] {
  const found: number[] = [];
  let lit = false;
  for (let i = 0; i < seconds * 60; i++) {
    const now = flash.update(1 / 60) > 0;
    if (now && !lit) found.push(i / 60);
    lit = now;
  }
  return found;
}

describe('lampi', () => {
  it('il tuono lampeggia due volte, il fulmine di un’ondata una', () => {
    const flash = new SkyFlash();
    flash.start(true);
    expect(onsets(flash, 1)).toHaveLength(2);
    flash.start(false);
    expect(onsets(flash, 1)).toHaveLength(1);
  });

  it('durante le ondate non ci sono mai più di 3 lampi al secondo', () => {
    const config = cloneConfig();
    config.storm.volcanoChance = 0;
    const mode = new ClassicMode(config.sim.matchDuration, config.flock.botAgents);
    const sim = new Simulation({ seed: 31, config, mode, scheduledEvents: false });
    sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
    const flash = new SkyFlash();
    const none = { thunder: () => {}, noise: () => {} };
    const renderer = { flash: (twice?: boolean) => flash.start(twice ?? true) };
    const lit: number[] = [];
    let sky = false;
    for (let i = 0; i < 14 / sim.dt; i++) {
      let now = false;
      for (const e of sim.step([])) {
        if (e.type === 'panic') playPanic(none as never, renderer as never, none as never, e);
        if (e.type === 'lightning') now = true;
      }
      const glow = flash.update(sim.dt) > 0;
      if (now || (glow && !sky)) lit.push(sim.time);
      sky = glow;
    }
    expect(lit.length).toBeGreaterThanOrEqual(2 * sim.cfg.storm.perWave);
    for (const t of lit) expect(lit.filter((o) => o >= t && o < t + 1).length).toBeLessThanOrEqual(3);
  });
});

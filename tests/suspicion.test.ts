import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { Suspicion, type TellName } from '../src/game/suspicion';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

const DT = 1 / 30;

/** Un bot in (0, 0) guarda chi gioca, con un gregge di quattro pecore attorno al bot. Ogni tick `pose` rimette tutti al loro posto. */
function scene(pose: (me: Sheep, flock: Sheep[], t: number) => void, seconds: number, panicAt?: number) {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const me = sim.player!;
  const w = sim.sheep.find((s) => s.role === 'bot')!;
  const flock = sim.sheep.filter((s) => s.role === 'normal').slice(0, 4);
  for (const s of sim.sheep) if (s !== me && s !== w && !flock.includes(s)) s.alive = false;
  const bot = new BotBrain(w.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world);
  const hint = new Suspicion(cfg, sim.world);
  const said = new Set<TellName>();
  const place = (): void => {
    Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2, headYaw: 0, vx: 0, vz: 0 });
    flock.forEach((s, i) => Object.assign(s, { x: 1 + i, z: 2, vx: 0, vz: 0 }));
    Object.assign(me, { x: 3, z: 3.6, yaw: 0, headYaw: 0, vx: 0, vz: 0 });
    pose(me, flock, sim.time);
  };
  for (let i = 0; i < seconds * 30; i++) {
    if (panicAt !== undefined && i === Math.round(panicAt * 30)) {
      sim.triggerPanic('shot', -20, 0);
      hint.onPanic('shot', -20, 0, sim.time, false);
    }
    place();
    bot.think(sim.botView(w.id), sim.dt);
    const tell = hint.tick(DT, sim.time, sim.toPublic(me), sim.sheep, false);
    if (tell) said.add(tell);
    sim.step([emptyCommand(w.id, Math.PI / 2), emptyCommand(me.id)]);
  }
  const cues = bot.sus.get(me.id)?.cues;
  const suspected = Object.entries(cues ?? {}).filter(([, v]) => v > 0).map(([k]) => k);
  return { said: [...said].sort(), suspected: suspected.sort() };
}

describe('cosa rende sospetto chi gioca', () => {
  it('dice le stesse cose che notano i bot', () => {
    const flee = (flock: Sheep[]): void => flock.forEach((s) => Object.assign(s, { vx: 4 }));
    const cases: [string, Parameters<typeof scene>][] = [
      ['isolated', [(me) => Object.assign(me, { x: 14, z: 0 }), 12]],
      ['calmRun', [(me) => Object.assign(me, { vx: 4 }), 3]],
      ['nonstop', [(me) => Object.assign(me, { vx: 1 }), 12]],
      ['late', [(_, flock) => flee(flock), 5, 0]],
      ['wrongPanic', [(me, flock, t) => { flee(flock); if (t > 0.5) me.vx = -4; }, 5, 0]],
      ['dance', [(me, _, t) => { me.dance = Math.min(1, t + 0.01); }, 1]],
      ['carry', [(me, flock) => { me.carrying = flock[0].id; }, 1]],
      ['shear', [(me, flock) => { me.shearing = flock[0].id; }, 1]],
      ['jump', [(me, _, t) => { me.jump = Math.min(1, t + 0.01); }, 1]],
      ['stare', [(me) => Object.assign(me, { yaw: Math.atan2(-3, -3.6), x: 3, z: 3.6 }), 6]],
    ];
    for (const [name, args] of cases) {
      const { said, suspected } = scene(...args);
      expect(suspected, `bot: ${name}`).toEqual([name]);
      expect(said, `etichetta: ${name}`).toEqual([name]);
    }
  });

  it('tace per chi sta fermo nel gregge calmo e con la pistola in pugno', () => {
    expect(scene((me) => Object.assign(me, { grazing: true }), 12).said).toEqual([]);
    const cfg = cloneConfig();
    const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1) });
    const hint = new Suspicion(cfg, sim.world);
    const dancing = { ...sim.toPublic(sim.player!), dance: 0.5 };
    expect(hint.tick(DT, 1, dancing, sim.sheep, false)).toBe('dance');
    expect(hint.tick(DT, 1, dancing, sim.sheep, true)).toBeNull();
  });

  it('le pecore vere non accendono quasi mai l’etichetta', () => {
    const cfg = cloneConfig();
    const sim = new Simulation({ seed: 51, config: cfg, mode: new ClassicMode(240, 1) });
    sim.mode.evaluate = () => null;
    for (const s of sim.sheep) if (s.role !== 'normal') s.alive = false;
    const watched = sim.sheep.filter((s) => s.role === 'normal' && s.id % 4 === 0).map((s) => ({ s, hint: new Suspicion(cfg, sim.world) }));
    let on = 0;
    let total = 0;
    for (let i = 0; i < 30 * 90; i++) {
      for (const e of sim.step([])) if (e.type === 'panic') for (const w of watched) w.hint.onPanic(e.kind, e.x, e.z, sim.time, e.faint);
      for (const { s, hint } of watched) {
        total++;
        if (hint.tick(DT, sim.time, sim.toPublic(s), sim.sheep, false)) on++;
      }
    }
    expect(on / total).toBeLessThan(0.03);
  });
});

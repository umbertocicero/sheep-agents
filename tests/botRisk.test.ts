import { describe, expect, it } from 'vitest';
import { BotBrain, PLAIN } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';

/** Un bot in (0, 0) già convinto che la pecora in (10, 0) sia un agente, con `others` messe da `pose`. Quando spara? */
function firstShot(caution: number, pose: (others: Sheep[]) => void, panic = false): { at: number; moved: number } {
  const cfg = cloneConfig();
  Object.assign(cfg.bots.tracking, { forgetChance: 0, mixPerSecond: 0 });
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const w = sim.sheep.find((s) => s.role === 'bot')!;
  const [target, ...others] = sim.sheep.filter((s) => s.role === 'normal').slice(0, 7);
  for (const s of sim.sheep) if (s !== w && s !== target && !others.includes(s)) s.alive = false;
  Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2 });
  const level = { ...cfg.bots.difficulty.medium, warmupMin: 0, warmupMax: 0, ignoreChance: 1 };
  const bot = new BotBrain(w.id, level, new Rng(3), cfg, sim.world, { ...PLAIN, caution });
  let moved = 0;
  for (let i = 0; i < 30 * 40; i++) {
    if (panic && i === 1) sim.triggerPanic('thunder', 0, 0);
    Object.assign(target, { x: 10, z: 0, vx: 0, vz: 0, grazing: true });
    for (const o of others) Object.assign(o, { vx: 0, vz: 0, headYaw: 0, grazing: false });
    pose(others);
    const rec = bot.sus.get(target.id);
    if (rec) rec.value = 70;
    const events = sim.step([bot.think(sim.botView(w.id), sim.dt)]);
    moved = Math.max(moved, Math.hypot(w.x, w.z));
    if (events.some((e) => e.type === 'shot')) return { at: sim.time, moved };
  }
  return { at: Infinity, moved };
}

/** Sei pecore accanto al bot: lo guardano, o guardano altrove. */
const around = (watching: boolean) => (others: Sheep[]): void => others.forEach((o, k) => {
  const x = -3 - (k % 2);
  const z = -3 + k * 1.2;
  Object.assign(o, { x, z, yaw: Math.atan2(-x, -z) + (watching ? 0 : Math.PI) });
});

describe('i bot pesano il rischio prima di sparare', () => {
  it('il prudente non spara subito se lo guardano, ma prima o poi spara', () => {
    const bold = firstShot(0, around(true)).at;
    const calm = firstShot(1.3, around(true)).at;
    expect(calm).toBeGreaterThan(bold + 3);
    expect(calm).toBeLessThan(35);
  });

  it('se nessuno guarda, o nella confusione, non aspetta', () => {
    const watched = firstShot(1.3, around(true)).at;
    expect(firstShot(1.3, around(false)).at).toBeLessThan(watched - 2);
    expect(firstShot(1.3, around(true), true).at).toBeLessThan(watched - 2);
  });

  it('con pecore dietro al bersaglio cambia posto prima di sparare', () => {
    const behind = (others: Sheep[]): void => others.forEach((o, k) => Object.assign(o, k < 4 ? { x: 12 + k * 1.2, z: 0.3, yaw: 0 } : { x: -1.5, z: k === 4 ? 1.5 : -1.5, yaw: -Math.PI / 2 }));
    expect(firstShot(1.3, behind).moved).toBeGreaterThan(firstShot(0, behind).moved + 1);
  });
});

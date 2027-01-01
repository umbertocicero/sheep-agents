import { describe, expect, it } from 'vitest';
import { BotBrain, PLAIN, createBots } from '../src/bots/botBrain';
import { cloneConfig, type Config } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, type Sheep } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

interface Scene {
  sim: Simulation;
  bot: BotBrain;
  cfg: Config;
  /** La pecora osservata. */
  v: Sheep;
}

/** Un bot fermo in (0, 0) che guarda verso est, con quattro pecore vicino. `pose` rimette tutti a posto a ogni passo. */
function watch(seconds: number, pose: (v: Sheep, flock: Sheep[], t: number, s: Scene) => void, setup?: (cfg: Config) => void): Scene {
  const cfg = cloneConfig();
  cfg.bots.tracking.mixPerSecond = 0;
  setup?.(cfg);
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const w = sim.sheep.find((s) => s.role === 'bot')!;
  const [v, ...flock] = sim.sheep.filter((s) => s.role === 'normal').slice(0, 5);
  for (const s of sim.sheep) if (s !== w && s !== v && !flock.includes(s)) s.alive = false;
  const bot = new BotBrain(w.id, { ...cfg.bots.difficulty.medium, threshold: 1e6, warmupMin: 0, warmupMax: 0 }, new Rng(1), cfg, sim.world, PLAIN);
  const scene = { sim, bot, cfg, v };
  for (let i = 0; i < seconds * 30; i++) {
    Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2, headYaw: 0, vx: 0, vz: 0 });
    flock.forEach((s, k) => Object.assign(s, { x: 1 + k, z: 2, vx: 0, vz: 0 }));
    Object.assign(v, { x: 3, z: 3.6, yaw: 0, headYaw: 0, vx: 0, vz: 0 });
    pose(v, flock, sim.time, scene);
    bot.think(sim.botView(w.id), sim.dt);
    sim.step([emptyCommand(w.id, Math.PI / 2)]);
  }
  return scene;
}

const cue = (s: Scene, name: 'isolated' | 'calmRun' | 'nonstop' | 'nearShot'): number => s.bot.sus.get(s.v.id)?.cues[name] ?? 0;

describe('il contesto giustifica o no un comportamento', () => {
  const away = (flock: Sheep[]): void => flock.forEach((s, k) => Object.assign(s, { x: 1 + k, z: -8 }));

  it('sola perché il gregge si è spostato: normale all’inizio, sospetta se non lo segue', () => {
    const left = (seconds: number) => watch(seconds, (v, flock, t) => {
      Object.assign(v, { x: 14, z: 3 });
      if (t < 3) flock.forEach((s, k) => Object.assign(s, { x: 12 + k, z: 5 }));
      else away(flock);
    });
    expect(cue(left(12), 'isolated')).toBe(0);
    expect(cue(left(25), 'isolated')).toBeGreaterThan(5);
  });

  it('sola perché se n’è andata lei: sospetta', () => {
    const s = watch(12, (v, _, t) => Object.assign(v, t < 3 ? { x: 5, z: 3 } : { x: 14, z: 3 }));
    expect(cue(s, 'isolated')).toBeGreaterThan(5);
  });

  it('correre conta solo se nessuna corre lì intorno', () => {
    const run = (all: boolean) => watch(4, (v, flock) => {
      v.vx = 4;
      if (all) flock.forEach((s) => { s.vx = 4; });
    });
    expect(cue(run(false), 'calmRun')).toBeGreaterThan(5);
    expect(cue(run(true), 'calmRun')).toBe(0);
  });

  it('ferma dove si è appena sparato, da sola: sospetta anche senza far niente di strano', () => {
    const at = (x: number) => watch(5, (v, _, t, { sim }) => {
      Object.assign(v, { x, z: 0 });
      if (Math.abs(t - 1) < sim.dt / 2) sim.triggerPanic('shot', 18, 0, sim.playerId);
    });
    expect(cue(at(18), 'nearShot')).toBeGreaterThan(15);
    expect(cue(at(6), 'nearShot')).toBe(0);
  });
});

it('chi spara sempre da lontanissimo viene trovato quasi sempre', () => {
  let survived = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const cfg = cloneConfig();
    const sim = new Simulation({ seed, config: cfg, mode: new ClassicMode(240, 5) });
    const p = sim.player!;
    const bots = createBots(sim.agentIds.filter((id) => id !== p.id), cfg.bots.difficulty.medium, seed, cfg, sim.world);
    const rng = new Rng(seed);
    let next = 10;
    while (!sim.result && p.alive && sim.time < 180) {
      const cmds = bots.filter((b) => sim.sheep[b.id].alive).map((b) => b.think(sim.botView(b.id), sim.dt));
      // Resta in un angolo e ogni tanto spara verso il gregge.
      Object.assign(p, { x: -26, z: -18, vx: 0, vz: 0 });
      const me = emptyCommand(p.id, rng.range(0.4, 1.1));
      me.graze = sim.time < next;
      me.aim = !me.graze;
      me.fire = me.aim && sim.time > next + 1;
      if (me.fire) next = sim.time + 10;
      sim.step([...cmds, me]);
    }
    if (p.alive) survived++;
  }
  expect(survived).toBeLessThanOrEqual(3);
}, 60000);

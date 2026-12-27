import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { Suspicion } from '../src/game/suspicion';
import { SheepRenderer } from '../src/render/sheepRenderer';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

function game(seed: number, scheduledEvents = false): Simulation {
  const sim = new Simulation({ seed, config: cloneConfig(), mode: new ClassicMode(240, 1), scheduledEvents });
  sim.mode.evaluate = () => null;
  return sim;
}

describe('abbeveratoio', () => {
  it('ogni tanto qualche pecora beve, col muso verso l’acqua e mai troppe insieme', () => {
    const facing: number[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const sim = game(seed);
      const drank = new Set<number>();
      for (let i = 0; i < 30 * 120; i++) {
        sim.step([]);
        const now = sim.sheep.filter((s) => s.role === 'normal' && s.grazing && sim.world.troughSpots.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 0.25));
        for (const s of now) {
          if (!drank.has(s.id)) facing.push(Math.abs(s.yaw));
          drank.add(s.id);
        }
        expect(now.length).toBeLessThanOrEqual(sim.world.troughSpots.length);
      }
      expect(drank.size).toBeGreaterThanOrEqual(2);
      expect(drank.size).toBeLessThan(25);
    }
    facing.sort((a, b) => a - b);
    expect(facing[facing.length >> 1]).toBeLessThan(0.5);
  });

  it('un agente che bruca lì davanti si disegna come una pecora vera che beve', () => {
    const sim = game(3);
    const real = sim.sheep.find((s) => s.role === 'normal')!;
    const r = new SheepRenderer(sim.sheep.length);
    r.trough = sim.world.trough;
    [real, sim.player!].forEach((s, i) => {
      const p = sim.world.troughSpots[i];
      Object.assign(s, { x: p.x, z: p.z, px: p.x, pz: p.z, yaw: 0, pyaw: 0, headYaw: 0, headPitch: -1, grazing: true, vx: 0, vz: 0 });
    });
    r.update(sim, 1, 1 / 30, -1);
    expect(r.sips).toHaveLength(2);
    expect(r.sips[0].k).toBe(r.sips[1].k);
    expect(r.sips[0].z).toBe(r.sips[1].z);
    expect(r.sips[0].z).toBeGreaterThan(sim.world.trough.minZ);
  });

  it('bere da soli non insospettisce per un po’, restarci sì: per i bot e per l’etichetta', () => {
    const sim = game(4);
    const cfg = sim.cfg;
    const me = sim.player!;
    const bot = sim.sheep.find((s) => s.role === 'bot')!;
    for (const s of sim.sheep) if (s !== me && s !== bot) s.alive = false;
    // Una pecora vera lontana: senza, sarebbe il finale tra soli agenti.
    const other = sim.sheep.find((s) => s.role === 'normal')!;
    other.alive = true;
    const brain = new BotBrain(bot.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world);
    const hint = new Suspicion(cfg, sim.world);
    const spot = sim.world.troughSpots[1];
    const alone = (seconds: number): { cue: number; tell: boolean } => {
      let tell = false;
      for (let i = 0; i < seconds * 30; i++) {
        Object.assign(bot, { x: spot.x, z: spot.z - 9, yaw: 0, headYaw: 0, vx: 0, vz: 0 });
        Object.assign(other, { x: spot.x + 2, z: spot.z - 10, vx: 0, vz: 0 });
        Object.assign(me, { x: spot.x, z: spot.z, yaw: 0, vx: 0, vz: 0, grazing: true });
        brain.think(sim.botView(bot.id), sim.dt);
        if (hint.tick(sim.dt, sim.time, sim.toPublic(me), sim.sheep, false) === 'isolated') tell = true;
        sim.step([emptyCommand(bot.id, 0), { ...emptyCommand(me.id), graze: true }]);
      }
      return { cue: brain.sus.get(me.id)?.cues.isolated ?? 0, tell };
    };
    expect(alone(cfg.bots.cues.drinkGrace - 1)).toEqual({ cue: 0, tell: false });
    const later = alone(4);
    expect(later.cue).toBeGreaterThan(0);
    expect(later.tell).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

interface Scene {
  /** Direzione in cui guarda il bot: di norma verso il giocatore. */
  yaw?: number;
  grazing?: boolean;
  /** Una pecora tra il bot e il giocatore. */
  cover?: boolean;
  /** Distanza dal giocatore (m). */
  dist?: number;
  /** Per quanto il giocatore tiene la pistola (s). */
  hold?: number;
}

/** Secondi prima che il bot sia certo di avere davanti un agente, o null se non se ne accorge. */
function noticedAfter({ yaw = -Math.PI / 2, grazing = false, cover = false, dist = 8, hold = 3 }: Scene): number | null {
  const cfg = cloneConfig();
  Object.assign(cfg.bots.difficulty.medium, { warmupMin: 0, warmupMax: 0 });
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 0), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const p = sim.player!;
  const [w, c] = sim.sheep.filter((s) => s !== p);
  for (const s of sim.sheep) if (s !== p) s.alive = false;
  const bot = new BotBrain(w.id, cfg.bots.difficulty.medium, new Rng(1), cfg, sim.world);
  for (let i = 0; i < 90; i++) {
    Object.assign(p, { x: -25, z: 0 });
    Object.assign(w, { alive: true, x: -25 + dist, z: 0, yaw, headYaw: 0, grazing });
    if (cover) Object.assign(c, { alive: true, x: -25 + dist / 2, z: 0 });
    bot.think(sim.botView(w.id), sim.dt);
    if (bot.suspicionOf(p.id) > 100) return i * sim.dt;
    sim.step([{ ...emptyCommand(p.id, Math.PI / 2), aim: i * sim.dt < hold }]);
  }
  return null;
}

describe('un bot nota la pistola', () => {
  it('se è davanti a lui, dopo un attimo che cresce con la distanza', () => {
    const near = noticedAfter({ dist: 4 });
    const far = noticedAfter({ dist: 20 });
    expect(near).toBeGreaterThan(0.2);
    expect(near).toBeLessThan(0.9);
    expect(far).toBeGreaterThan(near! + 0.3);
  });

  it('non se è girato, se bruca o se ha una pecora in mezzo', () => {
    expect(noticedAfter({ yaw: 0 })).toBeNull();
    expect(noticedAfter({ yaw: Math.PI / 2 })).toBeNull();
    expect(noticedAfter({ grazing: true })).toBeNull();
    expect(noticedAfter({ cover: true })).toBeNull();
  });

  it('non se viene rimessa via subito', () => {
    expect(noticedAfter({ dist: 15, hold: 0.2 })).toBeNull();
  });
});

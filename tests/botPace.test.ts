import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig, type Difficulty } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand } from '../src/sim/types';

/** Un bot fermo e il giocatore solo a 14 m. Secondi prima che il bot spari. */
function shotAfter(level: Difficulty, player: { aim: boolean; fireAt?: number }, limit: number, seed = 1): number | null {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed: 4, config: cfg, mode: new ClassicMode(240, 1), scheduledEvents: false });
  sim.mode.evaluate = () => null;
  const p = sim.player!;
  const w = sim.sheep.find((s) => s.role === 'bot')!;
  for (const s of sim.sheep) if (s !== p && s !== w) s.alive = false;
  const bot = new BotBrain(w.id, cfg.bots.difficulty[level], new Rng(seed), cfg, sim.world);
  while (sim.time < limit) {
    Object.assign(w, { x: 0, z: 0, yaw: Math.PI / 2, headYaw: 0 });
    Object.assign(p, { x: 14, z: 0 });
    const cmd = bot.think(sim.botView(w.id), sim.dt);
    // Il giocatore spara verso il recinto, non al bot.
    const fire = player.fireAt !== undefined && Math.abs(sim.time - player.fireAt) < sim.dt / 2;
    const ev = sim.step([cmd, { ...emptyCommand(p.id, -Math.PI / 2), aim: player.aim, aimYaw: Math.PI / 2, fire }]);
    if (ev.some((e) => e.type === 'shot' && e.id === w.id)) return sim.time;
  }
  return null;
}

describe('ritmo della partita', () => {
  it('a Facile e Normale nessuno spara all\'inizio, nemmeno a chi mostra la pistola', () => {
    for (const level of ['easy', 'medium'] as const) {
      const { warmupMin } = cloneConfig().bots.difficulty[level];
      for (let seed = 1; seed <= 5; seed++) expect(shotAfter(level, { aim: true }, warmupMin, seed)).toBeNull();
    }
  });

  it('chi spara durante la tregua la rompe: i bot rispondono', () => {
    for (const level of ['easy', 'medium'] as const) {
      const { warmupMin } = cloneConfig().bots.difficulty[level];
      for (let seed = 1; seed <= 5; seed++) expect(shotAfter(level, { aim: true, fireAt: 10 }, warmupMin, seed)).not.toBeNull();
    }
  });

  it('a Facile chi resta solo e fermo viene colpito', () => {
    const { warmupMax } = cloneConfig().bots.difficulty.easy;
    for (let seed = 1; seed <= 5; seed++) expect(shotAfter('easy', { aim: false }, warmupMax + 40, seed)).not.toBeNull();
  });
});

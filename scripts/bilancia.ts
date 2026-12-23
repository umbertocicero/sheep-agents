// Misura il bilanciamento su partite simulate: npm run bilancia -- [partite]
import { BotBrain, createBots } from '../src/bots/botBrain';
import { cloneConfig, type Difficulty } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng, deriveSeed } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';

const games = Number((globalThis as unknown as { process: { argv: string[] } }).process.argv[2] ?? 100);

/** "imita": il giocatore si comporta come un bot esperto ma non spara. "fermo": bruca e basta. */
for (const style of ['imita', 'fermo'] as const) {
  for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
    let innocents = 0;
    let agents = 0;
    let survived = 0;
    let seconds = 0;
    for (let g = 0; g < games; g++) {
      const cfg = cloneConfig();
      const sim = new Simulation({ seed: 1000 + g, config: cfg, mode: new ClassicMode(cfg.sim.matchDuration, cfg.flock.botAgents) });
      const brains = [
        ...createBots(sim.agentIds.filter((id) => id !== sim.playerId), cfg.bots.difficulty[difficulty], 1000 + g, cfg, sim.world),
        new BotBrain(sim.playerId, cfg.bots.difficulty.hard, new Rng(deriveSeed(1000 + g, 1099)), cfg, sim.world),
      ];
      // Si misura finché il giocatore è vivo: dopo guarda soltanto.
      while (!sim.result && sim.player!.alive) {
        const cmds = brains.filter((b) => sim.sheep[b.id].alive).map((b) => {
          const c = b.think(sim.botView(b.id), sim.dt);
          if (b.id !== sim.playerId) return c;
          const calm = { ...c, aim: false, fire: false };
          return style === 'imita' ? calm : { ...calm, moveX: 0, moveZ: 0, run: false, graze: true };
        });
        for (const e of sim.step(cmds)) {
          if (e.type !== 'eliminated') continue;
          if (e.wasAgent) agents++;
          else innocents++;
        }
      }
      if (sim.player!.alive) survived++;
      seconds += sim.time;
    }
    console.log(
      `${style.padEnd(6)} ${difficulty.padEnd(7)} pecore vere/partita ${(innocents / games).toFixed(1)}  agenti/partita ${(agents / games).toFixed(1)}` +
      `  sopravvive ${Math.round((survived / games) * 100)}%  durata ${(seconds / games).toFixed(0)} s`,
    );
  }
}

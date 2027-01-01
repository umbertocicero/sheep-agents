import { BotBrain, PLAIN, createBots, dealProfiles } from '../bots/botBrain';
import { cloneConfig, type Config, type Difficulty, type ProfileName } from '../config';
import { IdentityProbe } from './identityProbe';
import { wrapAngle, yawOf } from '../sim/math';
import { ClassicMode } from '../sim/modes/classic';
import { Rng, deriveSeed } from '../sim/rng';
import { Simulation, type Sheep } from '../sim/simulation';
import { tidy } from '../sim/tape';
import type { Command, SimEvent } from '../sim/types';

/**
 * Chi guida la pecora del giocatore nelle partite simulate.
 * `bot`: un bot come gli altri. `imita`: si confonde nel gregge e non spara mai. `fermo`: bruca e basta.
 */
export const PLAYER_STYLES = ['bot', 'imita', 'fermo'] as const;
export type PlayerStyle = (typeof PLAYER_STYLES)[number];

/** Tutto ciò che serve per rigiocare identica una partita simulata, a parità di versione del gioco. */
export interface LabSetup {
  /** Posizioni, ruoli ed eventi. */
  seed: number;
  /** Carattere e decisioni dei bot. Senza, è `seed`, come nel gioco. */
  botSeed?: number;
  difficulty: Difficulty;
  player: PlayerStyle;
}

/** Oltre questo tempo una partita simulata si interrompe: vuol dire che i bot non si trovano (s). */
export const LAB_LIMIT = 1200;

/** Le pecore contro cui un bot ha estratto la pistola: quelle vere sono i suoi falsi positivi. */
export interface Suspects {
  real: Set<number>;
  agents: Set<number>;
}

/** Una partita da soli giocata senza schermo, con i bot veri del gioco. */
export class LabMatch {
  readonly cfg: Config;
  readonly sim: Simulation;
  readonly brains: BotBrain[];
  /** Carattere di ogni agente guidato da un bot. */
  readonly profiles = new Map<number, ProfileName>();
  readonly suspects = new Map<number, Suspects>();
  /** Se ogni bot ritrova i sospettati che perde di vista. */
  readonly probes = new Map<number, IdentityProbe>();

  constructor(readonly setup: LabSetup, cfg: Config = cloneConfig()) {
    const { seed, botSeed = seed, difficulty, player } = setup;
    this.cfg = cfg;
    this.sim = new Simulation({ seed, config: cfg, mode: new ClassicMode(cfg.sim.matchDuration, cfg.flock.botAgents) });
    const { sim } = this;
    const level = cfg.bots.difficulty[difficulty];
    const ids = sim.agentIds.filter((id) => id !== sim.playerId);
    // In coda, così gli altri bot sono gli stessi che si incontrano nel gioco con questo seed.
    if (player === 'bot') ids.push(sim.playerId);
    this.brains = createBots(ids, level, botSeed, cfg, sim.world);
    const deal = dealProfiles(botSeed, cfg);
    ids.forEach((id, i) => {
      this.profiles.set(id, deal[i % deal.length]);
      this.probes.set(id, new IdentityProbe());
      this.suspects.set(id, { real: new Set(), agents: new Set() });
    });
    if (player !== 'bot') {
      // Senza portata non sceglie bersagli: se li scegliesse resterebbe fermo a fissarli, senza mai sparare.
      const quiet = { ...cfg.bots.difficulty.hard, fireRange: 0, threshold: Infinity };
      this.brains.push(new BotBrain(sim.playerId, quiet, new Rng(deriveSeed(botSeed, 1099)), cfg, sim.world, { ...PLAIN, blend: 9 }));
    }
  }

  get done(): boolean {
    return this.sim.result !== null || this.sim.time >= LAB_LIMIT;
  }

  /** I comandi del prossimo tick. */
  think(): Command[] {
    const { sim, setup } = this;
    return this.brains.filter((b) => sim.sheep[b.id].alive).map((b) => {
      const view = sim.botView(b.id);
      const c = b.think(view, sim.dt);
      this.probes.get(b.id)?.watch(b.sus, view.visible, sim.sheep, sim.time);
      if (b.id !== sim.playerId) return c;
      // Arrotondato come nel gioco, così la partita si può registrare e rivedere.
      if (setup.player !== 'fermo') return tidy(c);
      return tidy({ ...c, moveX: 0, moveZ: 0, run: false, jump: false, aim: false, fire: false, graze: true });
    });
  }

  /** `sent`: i comandi appena decisi, prima che la simulazione li esegua. */
  step(sent?: (cmds: Command[]) => void): SimEvent[] {
    const cmds = this.think();
    sent?.(cmds);
    for (const c of cmds) if (c.aim) this.noteTarget(c);
    return this.sim.step(cmds);
  }

  /** Un bot che mira guarda dritto il suo bersaglio: è la pecora più vicina a quella linea. */
  private noteTarget({ id, lookYaw }: Command): void {
    const found = this.suspects.get(id);
    if (!found) return;
    const self = this.sim.sheep[id];
    let target: Sheep | null = null;
    let off = 1e-3;
    for (const s of this.sim.sheep) {
      if (!s.alive || s === self) continue;
      const d = Math.abs(wrapAngle(yawOf(s.x - self.x, s.z - self.z) - lookYaw));
      if (d < off) {
        off = d;
        target = s;
      }
    }
    if (target) (target.agent ? found.agents : found.real).add(target.id);
  }
}

import * as Math from '../sim/exactMath';
import type { BotProfile, Config } from '../config';
import type { Vec2 } from '../sim/math';
import type { Rng } from '../sim/rng';
import type { Trace } from './sheepIdentityMemory';

/** Cosa fa un bot quando sente uno sparo altrui. */
export type ShotChoice = 'blend' | 'investigate' | 'chase';

/** Ciò che il bot sa di sé e dello sparo: niente ruoli. */
export interface ShotSituation {
  /** Distanza dal punto da cui è arrivato lo sparo (m). */
  dist: number;
  /** Carattere, da 0 (prudente) a 1 (temerario). */
  boldness: number;
  /** Quanto il carattere lo spinge verso ogni scelta. */
  bias?: Pick<BotProfile, 'blend' | 'investigate' | 'chase'>;
  /** Può sparare subito o quasi. */
  ready: boolean;
  /** Ha la pistola in vista: tutti sanno che è un agente. */
  exposed: boolean;
  /** Ha appena visto chi ha la pistola. */
  sawGun: boolean;
  /** Parte di partita già trascorsa, da 0 a 1. */
  progress: number;
  /** Quanto quel punto merita una visita: spari ripetuti da lì, o lontani dal gregge. */
  pull?: number;
}

export interface ShotPlan {
  /** `reposition`: cerca un punto migliore da cui sparare. `stalk`: nessuno sparo, va a guardare da vicino un sospettato. `cover`: ci si avvicina restando accanto ad altre. */
  choice: 'investigate' | 'chase' | 'stalk' | 'cover' | 'reposition';
  /** Chi sta tenendo d'occhio (`stalk`, `cover` e `reposition`). */
  target?: number;
  /** Il sospettato che cerca, se l'ha perso di vista: va dove dovrebbe essere. */
  lost?: Trace;
  /** `cover`: la pecora accanto a cui si mette. */
  beside?: number;
  /** `stalk`: quanto si allontana al massimo dal gregge (m). */
  nerve?: number;
  /** `stalk`: quando finisce il tratto o la sosta in corso, e se sta brucando. */
  leg?: { until: number; graze: boolean };
  /** Dove crede che sia chi ha sparato: si aggiorna se lo vede con la pistola in mano. */
  x: number;
  z: number;
  startAt: number;
  until: number;
  /** Da quando si guarda intorno sul posto, o null se non è ancora arrivato. */
  arrivedAt: number | null;
  /** Ci va dritto, senza scappare agli altri spari: chi spara è sempre lì. */
  direct?: boolean;
}

/**
 * Sceglie valutando ogni possibilità con un punteggio e un po' di caso, così
 * nella stessa situazione due bot possono comportarsi in modo diverso.
 */
export function chooseShotResponse(s: ShotSituation, rng: Rng, cfg: Config): ShotChoice {
  const c = cfg.bots.shotPlan;
  // Scoperto: conta solo sparire nel gregge.
  if (s.exposed) return 'blend';
  const near = Math.max(0, 1 - s.dist / c.nearDist);
  const noise = (): number => rng.range(0, c.noise);
  const blend = c.blend + (s.bias?.blend ?? 0) + noise();
  const investigate = c.investigate + c.investigateBold * s.boldness + (s.bias?.investigate ?? 0) + (s.pull ?? 0) + noise();
  // Correre incontro a una pistola senza poter rispondere non conviene.
  const chase = s.ready
    ? c.chaseBold * s.boldness + c.chaseNear * near + (s.sawGun ? c.chaseSaw : 0) + c.chaseLate * s.progress + (s.bias?.chase ?? 0) + (s.pull ?? 0) + noise()
    : -Infinity;
  if (chase > blend && chase > investigate) return 'chase';
  return investigate > blend ? 'investigate' : 'blend';
}

/** A orecchio la posizione è approssimata, tanto più da lontano. */
export function guessOrigin(sound: Vec2, dist: number, rng: Rng, cfg: Config): Vec2 {
  const err = dist * cfg.bots.shotPlan.hearingError;
  return { x: sound.x + rng.gauss() * err, z: sound.z + rng.gauss() * err };
}

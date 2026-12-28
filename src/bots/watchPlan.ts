import * as Math from '../sim/exactMath';
import type { BotProfile, Config } from '../config';
import type { Rng } from '../sim/rng';

/**
 * Come tenere d'occhio un sospettato: `stay` resta dov'è e gli lancia occhiate, `cover` si avvicina fermandosi
 * accanto ad altre pecore, `open` esce allo scoperto per guardarlo da vicino.
 */
export type WatchChoice = 'stay' | 'cover' | 'open';

/** Ciò che il bot valuta: solo cose che vede o ricorda, niente ruoli. */
export interface WatchSituation {
  profile: Pick<BotProfile, 'boldness' | 'blend' | 'caution'>;
  /** Sospetto rispetto alla soglia per sparare. */
  evidence: number;
  /** Quanto la partita è ferma, da 0 a 1. */
  restless: number;
  /** Quanto si allontanerebbe dal gregge per guardarlo, al massimo fin dove se la sente (m). */
  gap: number;
  /** Il sospettato guarda verso di lui. */
  watched: boolean;
  /** Qualcun altro, da solo, lo sta già guardando da vicino. */
  taken: boolean;
  /** Uno spavento recente confonde le acque. */
  chaos: boolean;
  /** Metri guadagnati mettendosi accanto a una pecora più vicina al sospettato; null se non ce n'è una. */
  gain: number | null;
  /** Cosa ha fatto la volta prima: ripetersi lo rende prevedibile. */
  last: WatchChoice | null;
}

/** Sceglie a punteggio, con il carattere e un po' di caso: nella stessa situazione non fa sempre la stessa cosa. */
export function chooseWatch(s: WatchSituation, rng: Rng, cfg: Config): WatchChoice {
  const c = cfg.bots.watch;
  const p = s.profile;
  const score = (choice: WatchChoice, base: number): number => base + rng.range(0, c.noise) - (s.last === choice ? c.again : 0);
  const exposed = Math.max(0, s.gap - c.safeGap) * c.perMeter + (s.watched ? c.watched : 0) + (s.taken ? c.taken : 0);
  const risk = exposed * (c.riskBase + p.caution) * (s.chaos ? c.chaos : 1);
  const stay = score('stay', c.stay + p.blend * c.blend);
  const cover = s.gain === null ? -Infinity : score('cover', c.cover + c.gain * Math.min(1, s.gain / c.gainFull));
  const open = score('open', c.open + c.bold * p.boldness + c.evidence * Math.min(1.5, s.evidence) + c.restless * s.restless - risk);
  if (open > stay && open > cover) return 'open';
  return cover > stay ? 'cover' : 'stay';
}

/** Fin dove se la sente di allontanarsi dal gregge stavolta (m): dipende dal carattere, ma cambia ogni volta. */
export function rollNerve(boldness: number, rng: Rng, cfg: Config): number {
  const c = cfg.bots.watch;
  return (c.nerve + c.nerveBold * boldness) * rng.range(0.7, 1.3);
}

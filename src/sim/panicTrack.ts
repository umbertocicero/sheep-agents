import * as Math from './exactMath';
import type { Config } from '../config';

/**
 * Tiene il conto degli spaventi sentiti, per giudicare chi si comporta in modo strano.
 * Lo usano i bot, l'etichetta del sospetto e il resoconto, così valgono le stesse regole per tutti.
 */
export class PanicTrack {
  private calmFrom = -99;
  private realAt = -99;
  private mixedUntil = -99;

  constructor(private readonly cfg: Config) {}

  hear(faint: boolean, now: number): void {
    const e = this.cfg.panic.events;
    // Dopo un falso allarme il gregge si calma prima: chi continua a correre si nota prima.
    this.calmFrom = Math.max(this.calmFrom, faint ? now - e.faintHeadStart : now);
    if (faint) return;
    if (now - this.realAt < e.mixedWithin) this.mixedUntil = now + e.mixedTime;
    this.realAt = now;
  }

  /** Secondi dall'ultimo spavento; un falso allarme conta come se fosse già passato in parte. */
  since(now: number): number {
    return now - this.calmFrom;
  }

  /** Due spaventi insieme: il gregge corre in direzioni diverse e nessuna è quella sbagliata. */
  mixed(now: number): boolean {
    return now < this.mixedUntil;
  }
}

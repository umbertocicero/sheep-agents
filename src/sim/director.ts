import * as Math from './exactMath';
import type { Config } from '../config';
import type { Rng } from './rng';
import type { PanicKind } from './types';

/** Uno spavento da far partire adesso. */
export interface Fright {
  kind: PanicKind;
  /** Falso allarme: un rumore più debole, che si ferma subito. */
  faint: boolean;
  /** Lato del recinto da cui arriva uno sparo da fuori (0-3). */
  side: number;
}

/** Come si presentano gli spaventi: da soli, a coppie o per finta. */
export type Pattern = 'single' | 'close' | 'overlap' | 'faint' | 'trap';

/**
 * Decide quando e come arrivano gli spaventi casuali, così che non si possano prevedere:
 * uno solo, due ravvicinati, due sovrapposti, un falso allarme, o un falso allarme seguito da uno vero.
 */
export class Director {
  /** Quando parte il prossimo, seguito compreso. */
  nextAt: number;
  /** Il prossimo è il secondo di una coppia, e va fatto partire anche a panico in corso. */
  private second = false;
  private lastKind: PanicKind | null = null;
  private lastSide = -1;
  private lastPattern: Pattern | null = null;

  constructor(private readonly rng: Rng, private readonly cfg: Config) {
    this.nextAt = rng.range(cfg.panic.firstEventMin, cfg.panic.firstEventMax);
  }

  /** Qualcuno ha spaventato il gregge: prima di un evento nuovo passa un po' di tempo, il secondo di una coppia arriva lo stesso. */
  heard(now: number, kind: PanicKind): void {
    this.lastKind = kind;
    if (!this.second) this.nextAt = Math.max(this.nextAt, now + this.cfg.panic.minGapAfterAnyPanic);
  }

  update(now: number, dog: boolean): Fright | null {
    if (now < this.nextAt) return null;
    const e = this.cfg.panic.events;
    let faint = false;
    if (this.second) {
      this.second = false;
      this.nextAt = now + this.rng.range(e.gapMin, e.gapMax);
    } else {
      const pattern = this.pickPattern();
      this.lastPattern = pattern;
      faint = pattern === 'faint' || pattern === 'trap';
      this.second = pattern !== 'single' && pattern !== 'faint';
      const [min, max] = pattern === 'close' ? [e.closeMin, e.closeMax]
        : pattern === 'overlap' ? [e.overlapMin, e.overlapMax]
          : pattern === 'trap' ? [e.trapMin, e.trapMax] : [e.gapMin, e.gapMax];
      this.nextAt = now + this.rng.range(min, max);
    }
    const kind = this.pickKind(dog);
    this.lastKind = kind;
    return { kind, faint, side: this.pickSide() };
  }

  private pickPattern(): Pattern {
    // Il primo spavento è semplice: insegna cosa fa il gregge. Due falsi allarmi di fila stancherebbero.
    if (this.lastPattern === null) return 'single';
    const w = this.cfg.panic.events.weights;
    const tricked = this.lastPattern === 'faint' || this.lastPattern === 'trap';
    const options = (Object.keys(w) as Pattern[]).filter((p) => !tricked || (p !== 'faint' && p !== 'trap'));
    let r = this.rng.next() * options.reduce((sum, p) => sum + w[p], 0);
    for (const p of options) if ((r -= w[p]) < 0) return p;
    return 'single';
  }

  private pickKind(dog: boolean): PanicKind {
    // Il primo spavento è un abbaio: presenta il cane. Morto lui, non abbaia più nessuno.
    if (this.lastKind === null && dog) return 'bark';
    const options: PanicKind[] = [];
    // Due spari di fila sì, ma da lati diversi.
    const add = (kind: PanicKind, times: number): void => {
      if (kind === 'shot' || kind !== this.lastKind) for (let i = 0; i < times; i++) options.push(kind);
    };
    if (dog) add('bark', this.cfg.dog.barkWeight);
    add('thunder', 1);
    add('shot', 1);
    return this.rng.pick(options);
  }

  /** Mai due volte di fila dallo stesso lato. */
  private pickSide(): number {
    this.lastSide = this.lastSide < 0 ? this.rng.int(4) : (this.lastSide + 1 + this.rng.int(3)) % 4;
    return this.lastSide;
  }
}

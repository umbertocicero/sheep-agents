import type { SuspicionRecord } from '../bots/botBrain';
import type { Sheep } from '../sim/simulation';
import type { PublicSheep } from '../sim/types';

/** Com'è finita per un sospettato perso di vista: numeri di casi, tempi in secondi. */
export interface IdentityTally {
  /** Secondi passati a sospettare di una pecora in vista: quella giusta, o un'altra scambiata per lei. */
  onRight: number;
  onWrong: number;
  /** Persi di vista isolati, con qualcuna nei dintorni o in mezzo al gregge. */
  alone: LossTally;
  near: LossTally;
  crowd: LossTally;
  /** Solo gli agenti persi nel gregge: quanto riescono a far perdere le tracce. */
  agents: LossTally;
}

export interface LossTally {
  /** Ritrovati riconoscendo la pecora giusta. */
  right: number;
  /** «Ritrovati» in un'altra pecora. */
  wrong: number;
  /** Tornati in vista e non riconosciuti. */
  missed: number;
  /** Somma dei tempi per ritrovare quella giusta. */
  time: number;
}

/** Da quanto sospetto in su si segue la storia di una pecora. */
const WORTH = 20;
/** Persa di vista per meno di così non conta; tornata in vista per `RECOGNISE` secondi senza che il bot la riconosca è mancata. */
const LOST_AFTER = 2.5;
const RECOGNISE = 10;
/** Oltre questo tempo nessuno la sta più cercando. */
const GIVE_UP = 60;
const EVERY = 0.5;

interface Story {
  /** La pecora che si è comportata in modo sospetto: lo sa solo la prova, mai il bot. */
  owner: number;
  lastHeld: number;
  where: 'alone' | 'near' | 'crowd';
  back: number;
}

const loss = (): LossTally => ({ right: 0, wrong: 0, missed: 0, time: 0 });
export const newTally = (): IdentityTally => ({ onRight: 0, onWrong: 0, alone: loss(), near: loss(), crowd: loss(), agents: loss() });

/** Somma due conteggi. */
export function addTally(a: IdentityTally, b: IdentityTally): IdentityTally {
  const sum = (x: LossTally, y: LossTally): LossTally => ({ right: x.right + y.right, wrong: x.wrong + y.wrong, missed: x.missed + y.missed, time: x.time + y.time });
  return { onRight: a.onRight + b.onRight, onWrong: a.onWrong + b.onWrong, alone: sum(a.alone, b.alone), near: sum(a.near, b.near), crowd: sum(a.crowd, b.crowd), agents: sum(a.agents, b.agents) };
}

/**
 * Segue dall'esterno i sospetti di un bot e controlla, con i dati veri della simulazione, se restano sulla pecora che
 * li ha destati. Guarda e basta: il bot non riceve niente da qui.
 */
export class IdentityProbe {
  readonly tally = newTally();
  private readonly stories = new Map<SuspicionRecord, Story>();
  private next = 0;

  watch(sus: ReadonlyMap<number, SuspicionRecord>, visible: readonly PublicSheep[], sheep: readonly Sheep[], now: number): void {
    if (now < this.next) return;
    this.next = now + EVERY;
    const seen = new Set(visible.filter((v) => v.alive).map((v) => v.id));
    const held = new Map<SuspicionRecord, number>();
    for (const [id, rec] of sus) if (seen.has(id)) held.set(rec, id);

    for (const [rec, id] of held) {
      const s = this.stories.get(rec);
      if (!s) {
        if (rec.value >= WORTH) this.stories.set(rec, { owner: id, lastHeld: now, where: 'near', back: 0 });
        continue;
      }
      if (now - s.lastHeld > LOST_AFTER) this.close(s, id === s.owner ? 'right' : 'wrong', sheep, now);
      // Dopo averla ritrovata la storia ricomincia: chi è lo dice comunque la pecora di partenza.
      s.lastHeld = now;
      s.back = 0;
      if (rec.value >= WORTH) this.tally[id === s.owner ? 'onRight' : 'onWrong'] += EVERY;
      const o = sheep[s.owner];
      const gaps = sheep.filter((x) => x.alive && x !== o).map((x) => Math.hypot(x.x - o.x, x.z - o.z));
      s.where = gaps.filter((d) => d < 3).length >= 2 ? 'crowd' : Math.min(...gaps) > 6 ? 'alone' : 'near';
    }
    for (const [rec, s] of this.stories) {
      if (held.has(rec)) continue;
      if (seen.has(s.owner)) s.back += EVERY;
      const lost = now - s.lastHeld > LOST_AFTER;
      if (lost && s.back >= RECOGNISE) this.close(s, 'missed', sheep, now);
      else if (rec.value >= 1 && sheep[s.owner].alive && now - s.lastHeld < GIVE_UP) continue;
      this.stories.delete(rec);
    }
  }

  private close(s: Story, end: 'right' | 'wrong' | 'missed', sheep: readonly Sheep[], now: number): void {
    const groups = [this.tally[s.where]];
    if (s.where === 'crowd' && sheep[s.owner].agent) groups.push(this.tally.agents);
    for (const g of groups) {
      g[end]++;
      if (end === 'right') g.time += now - s.lastHeld;
    }
  }
}

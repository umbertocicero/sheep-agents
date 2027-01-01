import type { BotBrain, CueName } from '../bots/botBrain';
import { tr } from '../i18n';
import type { SimEvent } from '../sim/types';
import type { TellName } from './suspicion';

/** Una riga del riepilogo. */
export interface ReviewLine {
  /** Quando è successo (s di gioco). */
  at: number;
  times: number;
  text: string;
  /** Solo per gli errori: come non rifarlo. */
  tip?: string;
  /** Perché questo errore ha contato più degli altri. */
  mark?: string;
}

export interface ReviewSummary {
  best: ReviewLine[];
  mistakes: ReviewLine[];
  /** Falso se la partita non si è vista dall'inizio: senza errori non si può dire che non ce ne siano stati. */
  complete: boolean;
}

/** Ciò che si sa a partita finita. */
export interface Outcome {
  won: boolean;
  /** Nomi degli agenti, per numero di pecora. */
  names: ReadonlyMap<number, string>;
  /** L'indizio che ha convinto di più i bot, se si sa. */
  clue?: CueName | null;
}

interface Watched {
  id: number;
  alive: boolean;
  agent?: { aimT: number } | null;
}

/** Quante azioni e quanti errori si mostrano al massimo. */
const MOST = 3;
/** Sotto questo peso un errore è una sciocchezza: non si dice. */
const WORTH = 3;
/** Ciò che si è fatto da così poco, quando si viene eliminati, può esserne la causa (s). */
const FATAL = 6;
/** Due volte lo stesso errore a così poca distanza sono una sola (s). */
const SAME = 3;
/** Da questa distanza un colpo a segno è notevole (m). */
const FAR = 18;
/** Due agenti eliminati in così poco tempo sono una doppietta (s). */
const DOUBLE = 12;
/** Uno sparo altrui copre il proprio per questo tempo (s). */
const COVER = 5;
/** Da quanto tempo senza errori vale la pena dirlo (s). */
const STREAK = 60;
/** Più di così tra due istanti visti: nel frattempo ci si era scollegati (s). */
const GAP = 1;

/** Quanto pesa ogni secondo di un comportamento sospetto. Zero: conta solo se è costato la partita. */
const PER_SECOND: Record<TellName, number> = {
  late: 4, wrongPanic: 3, calmRun: 2.5, nearShot: 1.5, stare: 1.2, nonstop: 0.8, isolated: 0.7, jump: 1, dance: 1, carry: 0, shear: 0, shorn: 0,
};

type Slip = TellName | 'innocent' | 'missed' | 'drawn' | 'gunOut' | 'afterShot' | 'wolves';

const secs = (s: number): string => `${Math.max(1, Math.round(s))} s`;

/** Cosa è andato storto e cosa fare invece. `s`: secondi in tutto. */
const SLIPS: Record<Slip, { text: (s: number) => string; tip: string }> = {
  late: {
    text: () => tr('You stayed still while the flock fled', 'Sei rimasto fermo mentre il gregge scappava'),
    tip: tr('Run as soon as your neighbours do.', 'Corri appena partono le tue vicine.'),
  },
  wrongPanic: {
    text: () => tr('You fled the wrong way', 'Sei scappato dalla parte sbagliata'),
    tip: tr('Follow the sheep around you.', 'Segui le pecore che hai intorno.'),
  },
  calmRun: {
    text: (s) => tr(`You ran while the flock was calm (${secs(s)})`, `Hai corso a gregge calmo (${secs(s)})`),
    tip: tr('Run only when the flock runs.', 'Corri solo quando corre il gregge.'),
  },
  nearShot: {
    text: () => tr('You stayed where a shot came from', 'Sei rimasto dove avevano sparato'),
    tip: tr('Get away with the flock, right after the shot.', 'Allontanati con il gregge, subito dopo lo sparo.'),
  },
  stare: {
    text: (s) => tr(`You stared at the same sheep (${secs(s)})`, `Hai fissato la stessa pecora (${secs(s)})`),
    tip: tr('Take short looks, and graze in between.', 'Dai occhiate brevi, e intanto bruca.'),
  },
  nonstop: {
    text: () => tr('You walked too long without stopping', 'Hai camminato troppo senza fermarti'),
    tip: tr('Every few steps, stop and graze.', 'Ogni pochi passi fermati a brucare.'),
  },
  isolated: {
    text: (s) => tr(`You were alone, far from the flock (${secs(s)})`, `Sei rimasto solo, lontano dal gregge (${secs(s)})`),
    tip: tr('Keep a couple of sheep close to you.', 'Tieni sempre un paio di pecore vicine.'),
  },
  jump: {
    text: () => tr('You jumped in front of the others', 'Hai saltato davanti agli altri'),
    tip: tr('Only agents jump: do it when nobody is looking.', 'Saltano solo gli agenti: fallo quando nessuno guarda.'),
  },
  dance: {
    text: () => tr('You danced in front of the others', 'Hai ballato davanti agli altri'),
    tip: tr('Only agents dance: do it when nobody is looking.', 'Ballano solo gli agenti: fallo quando nessuno guarda.'),
  },
  carry: {
    text: () => tr('You carried a sheep in plain sight', 'Hai portato in braccio una pecora sotto gli occhi di tutti'),
    tip: tr('Grab sheep at the edge of the flock, and be quick.', 'Prendile ai margini del gregge, e fai in fretta.'),
  },
  shear: {
    text: () => tr('You sheared a sheep in plain sight', 'Hai tosato una pecora sotto gli occhi di tutti'),
    tip: tr('Shear when nobody is around.', 'Tosa quando non c’è nessuno intorno.'),
  },
  shorn: {
    text: () => tr('You were shorn and your glasses showed', 'Ti hanno tosato e si vedevano gli occhiali'),
    tip: tr('When someone shears you, run at once.', 'Se qualcuno ti tosa, scappa subito.'),
  },
  innocent: {
    text: () => tr('You hit a real sheep', 'Hai colpito una pecora vera'),
    tip: tr('Before shooting, wait for a second clue.', 'Prima di sparare aspetta un secondo indizio.'),
  },
  missed: {
    text: () => tr('You missed', 'Hai sparato a vuoto'),
    tip: tr('Every shot tells them where you are: get closer first.', 'Ogni sparo dice a tutti dove sei: prima avvicinati.'),
  },
  drawn: {
    text: () => tr('You drew your gun without shooting', 'Hai estratto la pistola senza sparare'),
    tip: tr('Draw only when you have decided: they can see it.', 'Estraila solo quando hai deciso: si vede.'),
  },
  gunOut: {
    text: () => tr('You were caught with your gun out', 'Ti hanno sorpreso con la pistola in pugno'),
    tip: tr('Draw when nobody is facing you, and put it away at once.', 'Estraila quando nessuno ti guarda, e rimettila via subito.'),
  },
  afterShot: {
    text: (s) => tr(`They got you ${secs(s)} after your shot`, `Ti hanno preso ${secs(s)} dopo il tuo sparo`),
    tip: tr('After a shot, mix with the fleeing flock.', 'Dopo lo sparo confonditi nel gregge in fuga.'),
  },
  wolves: {
    text: () => tr('You ended up with the wolves', 'Sei finito dai lupi'),
    tip: tr('When you are grabbed, tap as fast as you can.', 'Quando ti prendono, tocca più in fretta che puoi.'),
  },
};

interface Tally {
  times: number;
  /** Secondi in tutto. */
  total: number;
  /** L'ultima volta: quando è cominciata e quando è finita. */
  from: number;
  last: number;
}

type Feat =
  | { kind: 'shot'; at: number; id: number; dist: number; armed: boolean; double: boolean; covered: boolean }
  | { kind: 'wolves' | 'unmask' | 'free'; at: number; id: number }
  | { kind: 'streak'; at: number; length: number };

/**
 * Le azioni migliori e gli errori di chi gioca, da soli e online. Vede solo ciò che il gioco mostra già: eventi,
 * pecore ed etichetta del sospetto. Così non servono dati dal server, e prima della fine non svela niente.
 */
export class Review {
  private readonly slips = new Map<Slip, Tally>();
  private readonly feats: Feat[] = [];
  /** Chi aveva la pistola in vista nell'ultimo istante. */
  private armed = new Set<number>();
  private first: number | null = null;
  private seen = 0;
  /** Da quando non si fanno errori. */
  private cleanFrom = 0;
  private bestStreak: { at: number; length: number } | null = null;
  private drawnAt: number | null = null;
  private shots = 0;
  private shotAt = -99;
  private shotDist = 0;
  private coverAt = -99;
  private killAt = -99;
  private diedAt: number | null = null;
  private fatal: Slip | null = null;
  private showdown = false;

  constructor(private readonly me: number) {}

  /** Prima di `tick`: un evento si giudica da com'erano le pecore un attimo prima. */
  note(e: SimEvent, now: number): void {
    const { me } = this;
    if (this.diedAt !== null) return;
    switch (e.type) {
      case 'final':
        // Restano solo agenti: pistole e colpi a vuoto fanno parte dello scontro.
        this.showdown = true;
        this.drawnAt = null;
        break;
      case 'draw':
        if (e.id === me && !this.showdown) this.drawnAt = now;
        break;
      case 'shot':
        if (e.id !== me) {
          this.coverAt = now;
          break;
        }
        this.shots++;
        this.drawnAt = null;
        this.shotAt = now;
        this.shotDist = Math.hypot(e.tx - e.x, e.tz - e.z);
        if (e.hitId === null && !this.showdown) this.slip('missed', now);
        break;
      case 'shorn':
        if (e.by === me && e.agent) this.feats.push({ kind: 'unmask', at: now, id: e.id });
        break;
      case 'throw':
        if (e.id === me && e.escaped) this.feats.push({ kind: 'free', at: now, id: e.by });
        break;
      case 'eliminated':
        if (e.id === me) this.died(now, !!e.wolves);
        else if (e.by === me) this.killed(e, now);
        break;
    }
  }

  private killed(e: Extract<SimEvent, { type: 'eliminated' }>, now: number): void {
    if (!e.wasAgent) {
      // Dare ai lupi una pecora vera non smaschera nessuno.
      if (!e.wolves) this.slip('innocent', now);
      return;
    }
    this.feats.push(e.wolves ? { kind: 'wolves', at: now, id: e.id } : {
      kind: 'shot', at: now, id: e.id, dist: this.shotDist, armed: this.armed.has(e.id), double: now - this.killAt < DOUBLE, covered: now - this.coverAt < COVER,
    });
    this.killAt = now;
  }

  private died(now: number, wolves: boolean): void {
    this.closeStreak(now);
    this.diedAt = now;
    if (wolves) this.fatal = 'wolves';
    else if (this.showdown) return;
    else if (this.armed.has(this.me)) this.fatal = 'gunOut';
    else if (now - this.shotAt < FATAL) this.fatal = 'afterShot';
    else {
      let worst = 0;
      for (const [name, t] of this.slips) {
        if (!(name in PER_SECOND) || now - t.last > FATAL) continue;
        // Una certezza pesa più di un indizio.
        const w = PER_SECOND[name as TellName] || 10;
        if (w > worst) {
          worst = w;
          this.fatal = name;
        }
      }
      return;
    }
    this.slip(this.fatal, now, this.fatal === 'afterShot' ? now - this.shotAt : 0);
  }

  /** `tell`: l'etichetta accesa in questo istante. Solo finché si è vivi. */
  tick(dt: number, now: number, tell: TellName | null, flock: readonly Watched[]): void {
    if (this.diedAt !== null) return;
    if (this.first === null) this.first = this.cleanFrom = now;
    else if (now - this.seen > GAP) this.cleanFrom = now;
    this.seen = now;
    this.armed = new Set(flock.filter((s) => s.alive && (s.agent?.aimT ?? 0) > 0).map((s) => s.id));
    const out = this.armed.has(this.me);
    if (tell) this.slip(tell, now, dt);
    if (this.drawnAt !== null && !out && now - this.drawnAt > 0.2) {
      this.slip('drawn', this.drawnAt);
      this.drawnAt = null;
    }
    if (tell || out || this.showdown) this.closeStreak(now);
  }

  private closeStreak(now: number): void {
    const length = now - this.cleanFrom;
    if (length >= STREAK && length > (this.bestStreak?.length ?? 0)) this.bestStreak = { at: this.cleanFrom, length };
    this.cleanFrom = now;
  }

  /** `dt`: quanto è durato. Senza durata, ogni volta conta per sé. */
  private slip(name: Slip, now: number, dt = 0): void {
    const t = this.slips.get(name);
    if (!t) this.slips.set(name, { times: 1, total: dt, from: now, last: now });
    else {
      if (dt === 0 || now - t.last > SAME) {
        t.times++;
        t.from = now;
      }
      t.total += dt;
      t.last = now;
    }
  }

  private weight(name: Slip, t: Tally): number {
    switch (name) {
      case 'innocent': return 6 + 4 * t.times;
      case 'missed':
      case 'drawn': return t.times > 1 ? 2 * t.times : 0;
      case 'gunOut':
      case 'afterShot':
      case 'wolves': return 0;
      default: return PER_SECOND[name] * t.total;
    }
  }

  finish({ won, names, clue = null }: Outcome): ReviewSummary {
    if (this.diedAt === null && this.first !== null) this.closeStreak(this.seen);
    const suspect = (clue === 'revealed' ? null : clue) as Slip | null;
    const mistakes = [...this.slips].map(([name, t]) => {
      const fatal = name === this.fatal;
      const noticed = name === suspect;
      const text = SLIPS[name].text(t.total);
      const line: ReviewLine = { at: fatal ? this.diedAt! : t.from, times: fatal ? 1 : t.times, text, tip: SLIPS[name].tip };
      // «Ti hanno preso…» dice già che è finita lì.
      if (fatal && name in PER_SECOND) line.mark = tr('Just before you were eliminated', 'Subito prima di essere eliminato');
      else if (noticed) line.mark = tr('The bots noticed', 'I bot se ne sono accorti');
      return { line, weight: this.weight(name, t) + (fatal ? 100 : 0) + (noticed ? 10 : 0) };
    }).filter((m) => m.weight >= WORTH).sort((a, b) => b.weight - a.weight).slice(0, MOST).map((m) => m.line);

    const all: Feat[] = this.bestStreak ? [...this.feats, { kind: 'streak', ...this.bestStreak }] : this.feats;
    const best = all.map((f) => praise(f, names));
    if (won && this.shots === 0) best.push({ weight: 20, line: { at: this.seen, times: 1, text: tr('You won without firing a shot', 'Hai vinto senza sparare un colpo') } });
    return {
      best: best.sort((a, b) => b.weight - a.weight).slice(0, MOST).map((b) => b.line).sort((a, b) => a.at - b.at),
      mistakes,
      complete: this.first !== null && this.first < 5,
    };
  }
}

/** Ogni azione si racconta con la sua dote più rara. */
function praise(f: Feat, names: ReadonlyMap<number, string>): { weight: number; line: ReviewLine } {
  const say = (weight: number, text: string) => ({ weight, line: { at: f.at, times: 1, text } });
  if (f.kind === 'streak') {
    return say(Math.min(9, f.length / 20), tr(`You blended in for ${secs(f.length)} without a slip`, `Ti sei mimetizzato per ${secs(f.length)} senza un errore`));
  }
  const who = names.get(f.id) ?? tr('an agent', 'un agente');
  switch (f.kind) {
    case 'wolves': return say(18, tr(`You threw ${who} to the wolves`, `Hai lanciato ${who} ai lupi`));
    case 'free': return say(8, tr(`You broke free from ${who}`, `Ti sei liberato dalla presa di ${who}`));
    case 'unmask': return say(7, tr(`You unmasked ${who} with the shears`, `Hai smascherato ${who} con le forbici`));
    case 'shot': {
      if (f.armed) return say(16, tr(`You beat ${who} to it: their gun was out`, `Hai battuto sul tempo ${who}, che aveva la pistola in pugno`));
      if (f.dist >= FAR) return say(15, tr(`You hit ${who} from ${Math.round(f.dist)} metres`, `Hai colpito ${who} da ${Math.round(f.dist)} metri`));
      if (f.double) return say(14, tr(`Two in a row: you got ${who} too`, `Due di fila: hai preso anche ${who}`));
      if (f.covered) return say(13, tr(`You got ${who} in the confusion of another shot`, `Hai preso ${who} nella confusione di un altro sparo`));
      return say(10, tr(`You found and eliminated ${who}`, `Hai scovato ed eliminato ${who}`));
    }
  }
}

/** L'indizio che pesa di più nei sospetti dei bot verso una pecora. */
export function topClue(bots: readonly BotBrain[], id: number): CueName | null {
  const totals = new Map<CueName, number>();
  for (const b of bots) {
    for (const [k, v] of Object.entries(b.opinionOf(id)?.cues ?? {}) as [CueName, number][]) totals.set(k, (totals.get(k) ?? 0) + v);
  }
  let best: CueName | null = null;
  let most = 5;
  for (const [k, v] of totals) {
    if (v > most) {
      most = v;
      best = k;
    }
  }
  return best;
}

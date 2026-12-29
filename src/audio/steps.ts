import type { Beat, Footfall, Surface } from '../render/gait';

export const SURFACES: readonly Surface[] = ['grass', 'mud', 'stone', 'wood'];
export const BEATS: readonly Beat[] = ['touch', 'load'];
/** Versioni pronte di ogni suono: mai la stessa due volte di fila. */
export const TAKES = 6;

/** Oltre questa distanza i passi non si sentono (m). */
export const STEPS_RANGE = 13;
/** Pecore che si sentono insieme, oltre alla propria: poche nel gregge calmo, di più in una fuga. */
export const STEPS_CALM = 4;
export const STEPS_RUSH = 6;
/** Suoni di zoccoli in corso insieme, per non saturare e non pesare sui telefoni. I propri passano sempre. */
export const STEPS_VOICES = 14;
/** Pecore in corsa qui attorno con cui la fuga comincia e con cui è piena. */
const STAMPEDE = { from: 2, full: 12 };
/** In quanto tempo la fuga sale e si spegne (s). */
const SWELL = 0.9;
const CALM = 1.6;
/** Chi non fa passi da tanto non sta più correndo, e lascia il suo posto a un'altra (s). */
const RECENT = 0.4;
/** Per prendere il posto di un'altra bisogna essere più vicine di così, o i posti cambierebbero di continuo. */
const CLOSER = 0.75;

/**
 * Volumi. I propri si distinguono sempre; gli altri restano sotto belati e spari. In corsa i passi sono tre volte
 * più fitti: ognuno deve essere più piano, o la fuga diventa un frastuono (Umberto: «Troppo rumorosa la fuga»).
 */
const OWN = { walk: 0.17, run: 0.1 };
const OTHERS = { walk: 0.085, run: 0.024, rush: 0.012 };
/** Già al trotto i passi sono fitti: il volume scende subito, non solo in piena corsa. */
const quick = (effort: number): number => Math.min(1, effort * 6);

/** Uno zoccolo da far suonare. */
export interface Step {
  /** Posto della pecora tra quelle che si sentono; -1 per la propria. */
  seat: number;
  /** Il posto è appena passato a questa pecora: il suono non deve scivolare da dove stava l'altra. */
  fresh: boolean;
  x: number;
  z: number;
  surface: Surface;
  beat: Beat;
  take: number;
  /** Volume e velocità di riproduzione, un po' diversi ogni volta. */
  level: number;
  pitch: number;
  wait: number;
}

interface Seat { id: number; d: number; at: number }

/** Durata massima di un appoggio (s): basta per contare quanti ne suonano. */
const LASTS: Record<Beat, number> = { touch: 0.08, load: 0.2 };

/**
 * Sceglie quali appoggi si sentono e come, da soli e online. Riceve solo ciò che si vede e il caso è lo stesso
 * per tutte: nessuna pecora ha un suono suo.
 */
export class Footsteps {
  private now = 0;
  private readonly seats: (Seat | null)[] = Array.from({ length: STEPS_RUSH }, () => null);
  private readonly runners = new Map<number, number>();
  private readonly takes = new Map<string, number>();
  private ends: number[] = [];
  /** Quanto è piena la fuga, da 0 a 1. */
  rush = 0;

  constructor(private readonly random: () => number = Math.random) {}

  /** Gli appoggi di questo fotogramma. `dt` in secondi, 0 se la partita è ferma. */
  tick(falls: readonly Footfall[], ear: { x: number; z: number }, dt: number): Step[] {
    if (dt <= 0) return [];
    this.now += dt;
    const { now } = this;
    this.ends = this.ends.filter((t) => t > now);
    const near = falls.map((f) => ({ f, d: Math.hypot(f.x - ear.x, f.z - ear.z) })).filter(({ f, d }) => f.own || d < STEPS_RANGE);
    for (const { f } of near) if (!f.own && f.effort > 0.5) this.runners.set(f.id, now);
    for (const [id, at] of this.runners) if (now - at > RECENT) this.runners.delete(id);
    const want = Math.min(1, Math.max(0, (this.runners.size - STAMPEDE.from) / (STAMPEDE.full - STAMPEDE.from)));
    // Sale e scende piano: una fuga cresce, non scatta.
    this.rush += (want - this.rush) * (1 - Math.exp(-dt / (want > this.rush ? SWELL : CALM)));

    const out: Step[] = [];
    // Prima la propria, poi le più vicine: se i posti finiscono, resta fuori chi è lontano.
    near.sort((a, b) => Number(b.f.own) - Number(a.f.own) || a.d - b.d);
    for (const { f, d } of near) {
      if (f.own) {
        out.push(this.step(f, -1, false, OWN.walk + (OWN.run - OWN.walk) * quick(f.effort)));
        continue;
      }
      const { seat, fresh } = this.sit(f, d);
      if (seat < 0 || this.ends.length >= STEPS_VOICES) continue;
      out.push(this.step(f, seat, fresh, OTHERS.walk + (OTHERS.run - OTHERS.walk) * quick(f.effort) + OTHERS.rush * this.rush * f.effort));
    }
    return out;
  }

  /** Il posto di questa pecora, o -1 se è meglio che non si senta. */
  private sit(f: Footfall, d: number): { seat: number; fresh: boolean } {
    const { now, seats } = this;
    const busy = (s: Seat | null): s is Seat => s !== null && now - s.at < RECENT;
    const taken = seats.filter(busy);
    const room = Math.round(STEPS_CALM + (STEPS_RUSH - STEPS_CALM) * this.rush);
    const farthest = taken.reduce((m, s) => Math.max(m, s.d), 0);
    const mine = seats.findIndex((s) => busy(s) && s.id === f.id);
    if (mine >= 0) {
      const seat = seats[mine]!;
      seat.d = d;
      // Finita la fuga i posti calano: esce chi è più lontano.
      if (taken.length > room && d >= farthest) {
        seats[mine] = null;
        return { seat: -1, fresh: false };
      }
      seat.at = now;
      return { seat: mine, fresh: false };
    }
    // Si entra solo a inizio passo: il peso senza il suo tallone suonerebbe monco.
    if (f.beat !== 'touch') return { seat: -1, fresh: false };
    let seat = -1;
    if (taken.length < room) seat = seats.findIndex((s) => !busy(s));
    else if (d < farthest * CLOSER) seat = seats.findIndex((s) => busy(s) && s.d === farthest);
    if (seat >= 0) seats[seat] = { id: f.id, d, at: now };
    return { seat, fresh: seat >= 0 };
  }

  private step(f: Footfall, seat: number, fresh: boolean, level: number): Step {
    const { random: R } = this;
    const key = `${seat < 0}${f.surface}${f.beat}`;
    const last = this.takes.get(key);
    // Tra tutte tranne l'ultima sentita.
    const pick = Math.floor(R() * (last === undefined ? TAKES : TAKES - 1));
    const take = last !== undefined && pick >= last ? pick + 1 : pick;
    this.takes.set(key, take);
    this.ends.push(this.now + f.wait + LASTS[f.beat]);
    return { seat, fresh, x: f.x, z: f.z, surface: f.surface, beat: f.beat, take, level: level * (0.8 + R() * 0.4), pitch: 0.92 + R() * 0.18, wait: f.wait };
  }
}

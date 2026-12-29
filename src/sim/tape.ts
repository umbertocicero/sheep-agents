import * as Math from './exactMath';
import type { Simulation } from './simulation';
import type { Command } from './types';

/**
 * Registrazione di una partita da soli: seed e comandi di chi giocava. Il resto (gregge, eventi, bot) si
 * ricalcola uguale, quindi la partita si può rigiocare per capire cosa è successo. Vale per la stessa versione
 * del gioco: le impronte in `checks` dicono se a un certo punto prende un'altra strada.
 */
export interface Tape {
  v: 1;
  /** Versione del gioco in cui è stata giocata. */
  version: string | null;
  seed: number;
  /** Carattere e decisioni dei bot; nel gioco è uguale a `seed`. */
  botSeed: number;
  difficulty: string;
  /** Un numero: per tanti tick il comando non cambia. Una lista: campo e valore nuovo, a coppie. */
  moves: (number | number[])[];
  /** Impronta del pascolo ogni `CHECK_EVERY` tick. */
  checks: number[];
}

/** Cinque secondi di gioco. */
export const CHECK_EVERY = 150;

const FLAGS = ['run', 'graze', 'bleat', 'jump', 'dance', 'aim', 'fire', 'grab', 'struggle', 'shear'] as const;
/** Campi: movimento, sguardo, mira, pulsanti, origine del colpo (assente se il primo è 0). */
const FIELDS = 11;

const round = (n: number, unit: number): number => Math.round(n * unit) / unit + 0;

/** Arrotonda il comando a ciò che si registra. Va fatto anche mentre si gioca, o la replica non sarebbe identica. */
export function tidy(c: Command): Command {
  return {
    ...c,
    moveX: round(c.moveX, 1e4), moveZ: round(c.moveZ, 1e4), lookYaw: round(c.lookYaw, 1e4), lookPitch: round(c.lookPitch, 1e4),
    aimYaw: round(c.aimYaw, 1e6), aimSlope: round(c.aimSlope ?? 0, 1e6),
    aimFrom: c.aimFrom ? { x: round(c.aimFrom.x, 1e4), y: round(c.aimFrom.y, 1e4), z: round(c.aimFrom.z, 1e4) } : null,
  };
}

function pack(c: Command): number[] {
  const flags = FLAGS.reduce((n, f, i) => n | (c[f] ? 1 << i : 0), 0);
  const from = c.aimFrom;
  return [c.moveX, c.moveZ, c.lookYaw, c.lookPitch, c.aimYaw, c.aimSlope ?? 0, flags, from ? 1 : 0, from?.x ?? 0, from?.y ?? 0, from?.z ?? 0];
}

function unpack(id: number, v: readonly number[]): Command {
  const on = (f: (typeof FLAGS)[number]): boolean => !!(v[6] & (1 << FLAGS.indexOf(f)));
  return {
    id, moveX: v[0], moveZ: v[1], lookYaw: v[2], lookPitch: v[3], aimYaw: v[4], aimSlope: v[5],
    run: on('run'), graze: on('graze'), bleat: on('bleat'), jump: on('jump'), dance: on('dance'), aim: on('aim'), fire: on('fire'), grab: on('grab'), struggle: on('struggle'), shear: on('shear'),
    aimFrom: v[7] ? { x: v[8], y: v[9], z: v[10] } : null,
  };
}

/** Impronta dello stato: basta una pecora spostata di un niente perché cambi. */
export function digest(sim: Simulation): number {
  const data = new Uint32Array(Float64Array.from(sim.sheep.flatMap((s) => [s.x, s.z, s.alive ? 1 : 0])).buffer);
  let h = 0x811c9dc5;
  for (const w of data) h = Math.imul(h ^ w, 0x01000193) >>> 0;
  return h;
}

/** Registra mentre si gioca: `command` prima di `sim.step`, `tick` subito dopo. */
export class TapeRecorder {
  private last: number[] = new Array<number>(FIELDS).fill(0);
  private readonly moves: (number | number[])[] = [];
  private readonly checks: number[] = [];

  constructor(private readonly sim: Simulation, private readonly meta: Pick<Tape, 'version' | 'seed' | 'botSeed' | 'difficulty'>) {}

  command(c: Command): void {
    const now = pack(c);
    const diff = now.flatMap((v, i) => (Object.is(v, this.last[i]) ? [] : [i, v]));
    this.last = now;
    if (diff.length) {
      this.moves.push(diff);
      return;
    }
    const end = this.moves.length - 1;
    const run = this.moves[end];
    if (typeof run === 'number') this.moves[end] = run + 1;
    else this.moves.push(1);
  }

  tick(): void {
    if (this.sim.tick % CHECK_EVERY === 0) this.checks.push(digest(this.sim));
  }

  get tape(): Tape {
    return { v: 1, ...this.meta, moves: [...this.moves], checks: [...this.checks] };
  }
}

/** Rilegge una registrazione: un `command` per tick finché chi giocava è vivo, poi `tick` dopo `sim.step`. */
export class TapePlayer {
  private state: number[] = new Array<number>(FIELDS).fill(0);
  private at = 0;
  private repeat = 0;
  /** Secondo di gioco in cui la partita ha preso un'altra strada, o null. */
  divergedAt: number | null = null;

  constructor(readonly tape: Tape) {}

  command(id: number): Command {
    if (this.repeat > 0) this.repeat--;
    else {
      const m = this.tape.moves[this.at++];
      if (typeof m === 'number') this.repeat = m - 1;
      else if (m) for (let i = 0; i < m.length; i += 2) this.state[m[i]] = m[i + 1];
    }
    return unpack(id, this.state);
  }

  tick(sim: Simulation): void {
    if (this.divergedAt !== null || sim.tick % CHECK_EVERY !== 0) return;
    const want = this.tape.checks[sim.tick / CHECK_EVERY - 1];
    if (want !== undefined && want !== digest(sim)) this.divergedAt = sim.time;
  }
}

/** Un'ora di gioco: oltre non è una registrazione vera. */
const MAX_MOVES = 3600 * 30;

/** Controlla un file aperto da chi gioca; null se non è una registrazione. */
export function parseTape(text: string): Tape | null {
  let t: Partial<Tape> | null;
  try {
    t = JSON.parse(text) as Partial<Tape> | null;
  } catch {
    return null;
  }
  const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 2 ** 32;
  // I numeri non finiti nel JSON diventano null.
  const pairs = (m: unknown): boolean => Array.isArray(m) && m.length % 2 === 0 && m.length <= FIELDS * 2
    && m.every((v, i) => (i % 2 ? v === null || typeof v === 'number' : whole(v) && v < FIELDS));
  if (typeof t !== 'object' || t === null || t.v !== 1 || !whole(t.seed) || !whole(t.botSeed)) return null;
  if (!['easy', 'medium', 'hard'].includes(t.difficulty as string)) return null;
  if (!Array.isArray(t.moves) || t.moves.length > MAX_MOVES || !t.moves.every((m) => (whole(m) && m > 0) || pairs(m))) return null;
  if (!Array.isArray(t.checks) || !t.checks.every(whole)) return null;
  return {
    v: 1, version: typeof t.version === 'string' ? t.version : null, seed: t.seed, botSeed: t.botSeed, difficulty: t.difficulty!, moves: t.moves, checks: t.checks,
  };
}

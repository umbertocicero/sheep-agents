import { NET, cleanName, type SnapDog, type SnapSheep, type Snapshot } from '../net/protocol';
import { BARK_BEATS, BARK_TIME, DOG_ID } from '../sim/dog';
import { wrapAngle } from '../sim/math';
import type { Simulation } from '../sim/simulation';
import type { Deadline, SimEvent } from '../sim/types';

/**
 * Il film di una partita: ciò che si è visto, fotogramma per fotogramma, e non i comandi da cui ricalcolarlo.
 * È diverso da `Tape` apposta: un link si apre giorni dopo, su un altro telefono e con una versione nuova del
 * gioco, dove gli stessi comandi darebbero un'altra partita. Lo scrivono sia il gioco da soli sia il server.
 *
 * I film già condivisi devono restare leggibili: se il formato cambia, aumentare `VERSION` e continuare a leggere
 * i vecchi. Un test riapre un film di una versione passata.
 */
export interface FilmAgent {
  sheep: number;
  /** Vuoto per i bot e per chi giocava da solo: nessun nome scritto da qualcuno, tranne quelli delle stanze. */
  name: string;
  /** Quale nome di `BOT_NAMES`. */
  bot?: number;
  color: number;
  /** Ha lasciato la partita prima della fine, da vivo. */
  left: boolean;
  alive: boolean;
  winner: boolean;
  /** Colori degli agenti che ha eliminato, in ordine. */
  loot: number[];
}

export interface FilmInfo {
  source: 'solo' | 'online';
  /** Pecore in campo. */
  count: number;
  /** Quando scadeva il tempo (s). */
  duration: number;
  deadline: Deadline;
  /** Numeri da cui nascono belati e meteo. */
  voices: number;
  weather: number;
  agents: FilmAgent[];
}

export interface FilmEvent {
  time: number;
  e: SimEvent;
}

export interface Film extends FilmInfo {
  events: FilmEvent[];
  /** Istante di ogni fotogramma (s). */
  times: number[];
  /** Un fotogramma dopo l'altro: cane, agenti vivi e poi le pecore, `PER_SHEEP` numeri ciascuna. */
  data: Int16Array;
}

export const VERSION = 1;
const MAGIC = 0x46;
/** Un fotogramma ogni 3 tick: 10 al secondo, il resto è interpolato. */
export const EVERY = 3;
const HEAD = 5;
const PER_SHEEP = 12;
/** Oltre, la partita non si può rivedere (fotogrammi): venti minuti. */
const MAX_FRAMES = 12_000;
const MAX_SHEEP = 80;
const MAX_EVENTS = 20_000;
/** Peso massimo di un film compresso e disteso (byte). */
export const MAX_PACKED = 3_000_000;
export const MAX_BYTES = 24_000_000;
/** Peso massimo dell'intestazione: `MAX_EVENTS` eventi interi ci stanno. Oltre, pochi KB compressi diventerebbero centinaia di MB in memoria. */
const MAX_HEADER = 4_000_000;

const stride = (count: number): number => HEAD + count * PER_SHEEP;
const DEADLINES: readonly Deadline[] = ['lightning', 'volcano'];

/** Cosa contiene ogni evento. Ciò che non è in elenco non si registra e non si legge. */
const EVENTS: Record<string, { ids?: string[]; nums?: string[]; flags?: string[]; words?: Record<string, readonly string[]> }> = {
  panic: { ids: ['fromAgent?'], nums: ['x', 'z'], flags: ['faint'], words: { kind: ['bark', 'thunder', 'shot', 'bolt', 'rock'] } },
  bleat: { ids: ['id'], nums: ['x', 'z'] },
  jump: { ids: ['id'], nums: ['x', 'z'] },
  land: { ids: ['id'], nums: ['x', 'z'], flags: ['roll'] },
  grab: { ids: ['id', 'by'], nums: ['x', 'z'] },
  throw: { ids: ['id', 'by'], nums: ['x', 'z'], flags: ['dropped', 'escaped'] },
  wolves: { ids: ['id'], nums: ['x', 'z', 'bite'] },
  shear: { ids: ['id', 'by'], nums: ['x', 'z'] },
  shorn: { ids: ['id', 'by'], nums: ['x', 'z'], flags: ['agent'] },
  thud: { ids: ['id'], nums: ['x', 'z'] },
  draw: { ids: ['id'] },
  shot: { ids: ['id', 'hitId?'], nums: ['x', 'z', 'tx', 'ty', 'tz'] },
  damage: { nums: ['prop', 'hits', 'x', 'y', 'z', 'dx', 'dz'] },
  dogDown: { ids: ['by'], nums: ['x', 'z'] },
  storm: { words: { kind: DEADLINES } },
  lightning: { nums: ['x', 'z'] },
  rock: { ids: ['id'], nums: ['flight'] },
  impact: { ids: ['id'], nums: ['x', 'z'] },
  final: {},
  eliminated: { ids: ['id', 'by'], nums: ['x', 'z'], flags: ['wasAgent', 'wolves'] },
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6;
const whole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const cents = (n: number): number => Math.round(n * 100) / 100;

/** L'evento con i soli campi previsti, o null se non si può mostrare. */
function cleanEvent(raw: unknown, count: number): SimEvent | null {
  const e = raw as Record<string, unknown> | null;
  const type = typeof e?.type === 'string' ? e.type : '';
  if (!e || !Object.hasOwn(EVENTS, type)) return null;
  const { ids = [], nums = [], flags = [], words = {} } = EVENTS[type];
  const out: Record<string, unknown> = { type };
  for (const key of ids) {
    const name = key.replace('?', '');
    const v = e[name];
    // Solo `by` può non essere una pecora (un fulmine, -1); `hitId` può essere il cane.
    const ok = whole(v, name === 'by' ? -1 : 0, count - 1) || (key.endsWith('?') && (v === null || (name === 'hitId' && v === DOG_ID)));
    if (!ok) return null;
    out[name] = v;
  }
  for (const key of nums) {
    if (!finite(e[key])) return null;
    out[key] = cents(e[key]);
  }
  for (const key of flags) if (e[key]) out[key] = true;
  for (const [key, allowed] of Object.entries(words)) {
    if (!allowed.includes(e[key] as string)) return null;
    out[key] = e[key];
  }
  return out as SimEvent;
}

// ------------------------------------------------------------ registrare

/** Registra mentre si gioca: `tick` subito dopo `sim.step`. Osserva e non cambia nulla. */
export class FilmRecorder {
  private readonly frames: Int16Array[] = [];
  private readonly times: number[] = [];
  private readonly events: FilmEvent[] = [];
  private full = false;

  constructor(private readonly sim: Simulation) {
    this.shoot();
  }

  tick(events: readonly SimEvent[]): void {
    if (this.full) return;
    const { sim } = this;
    for (const raw of events) {
      const e = cleanEvent(raw, sim.sheep.length);
      if (e) this.events.push({ time: sim.time, e });
    }
    if (sim.tick % EVERY === 0 || sim.result) this.shoot();
    if (this.frames.length > MAX_FRAMES || this.events.length > MAX_EVENTS) {
      // Troppo lunga: non si condivide, e si libera la memoria.
      this.full = true;
      this.frames.length = this.times.length = this.events.length = 0;
    }
  }

  private shoot(): void {
    const { sim } = this;
    const f = new Int16Array(stride(sim.sheep.length));
    const { dog } = sim;
    f.set([
      sim.aliveAgents().length, Math.round(dog.x * 100), Math.round(dog.z * 100), Math.round(wrapAngle(dog.yaw) * 200),
      (dog.alive ? 1 : 0) | (dog.alive && sim.time - dog.barkAt < BARK_TIME ? 2 : 0) | (dog.barks === 1 ? 4 : 0),
    ]);
    let o = HEAD;
    for (const sheep of sim.sheep) {
      const s = sim.toPublic(sheep);
      f[o] = Math.round(s.x * 100);
      f[o + 1] = Math.round(s.z * 100);
      f[o + 2] = Math.round(wrapAngle(s.yaw) * 200);
      f[o + 3] = Math.round(s.headYaw * 50);
      f[o + 4] = Math.round(s.headPitch * 50);
      f[o + 5] = (s.grazing ? 1 : 0) | (s.bleating ? 2 : 0) | (s.alive ? 4 : 0) | (s.revealed ? 8 : 0) | (!s.alive && sheep.agent ? 16 : 0)
        | (s.scorched ? 32 : 0) | (s.unmasked ? 64 : 0);
      f[o + 6] = Math.round(s.aimProgress * 100);
      f[o + 7] = Math.round(s.jump * 100);
      f[o + 8] = Math.round(s.dance * 250);
      // Come nelle istantanee: appena preso è già in braccio, nuda lo è solo quando lo è davvero.
      f[o + 9] = s.toss > 0 ? Math.max(1, Math.ceil(s.toss * 100 - 1e-3)) : 0;
      f[o + 10] = s.shear > 0 ? Math.max(1, Math.floor(s.shear * 100 + 1e-3)) : 0;
      // Una pecora non porta in braccio e tosa insieme.
      f[o + 11] = s.carrying >= 0 ? s.carrying + 1 : s.shearing >= 0 ? -1 - s.shearing : 0;
      o += PER_SHEEP;
    }
    this.frames.push(f);
    this.times.push(sim.time);
  }

  /** Null se la partita è durata troppo. */
  finish(info: Omit<FilmInfo, 'count' | 'duration' | 'deadline'>): Film | null {
    if (this.full) return null;
    const { sim } = this;
    const n = stride(sim.sheep.length);
    const data = new Int16Array(n * this.frames.length);
    this.frames.forEach((f, i) => data.set(f, i * n));
    return { ...info, count: sim.sheep.length, duration: sim.mode.duration, deadline: sim.deadline, events: [...this.events], times: [...this.times], data };
  }
}

// ------------------------------------------------------------ rileggere

/** Un fotogramma nello stesso formato delle istantanee online. */
export function frameAt(film: Film, i: number): Snapshot {
  const d = film.data;
  let o = i * stride(film.count);
  const time = film.times[i];
  const [agentsAlive, x, z, yaw, f] = d.subarray(o, o + HEAD);
  const dog: SnapDog = { x: x / 100, z: z / 100, yaw: yaw / 200, alive: !!(f & 1), barking: !!(f & 2), barks: f & 4 ? 1 : BARK_BEATS.length };
  o += HEAD;
  const sheep: SnapSheep[] = [];
  for (let id = 0; id < film.count; id++, o += PER_SHEEP) {
    const f = d[o + 5];
    const other = d[o + 11];
    sheep.push({
      x: d[o] / 100, z: d[o + 1] / 100, yaw: d[o + 2] / 200, headYaw: d[o + 3] / 50, headPitch: d[o + 4] / 50,
      grazing: !!(f & 1), bleating: !!(f & 2), alive: !!(f & 4), revealed: !!(f & 8), deadAgent: !!(f & 16), scorched: !!(f & 32), unmasked: !!(f & 64),
      aim: d[o + 6] / 100, jump: d[o + 7] / 100, dance: d[o + 8] / 250, toss: d[o + 9] / 100, shear: d[o + 10] / 100,
      carrying: other > 0 ? other - 1 : -1, shearing: other < 0 ? -1 - other : -1,
    });
  }
  return { time, ack: -1, freed: 0, agentsAlive, deadline: time >= film.duration - 1e-9 ? film.deadline : null, sheep, dog };
}

// ------------------------------------------------------------ byte

/**
 * Intestazione in JSON, poi i fotogrammi: un campo alla volta, e di ognuno quanto cambia rispetto al fotogramma prima.
 * Quasi tutti zeri, che la compressione riduce a niente.
 */
export function encodeFilm(film: Film): Uint8Array {
  const { times, data, events, ...info } = film;
  const text = new TextEncoder().encode(JSON.stringify({
    ...info, frames: times.length, events: events.map(({ time, e }) => [Math.round(time * 1000), e]),
  }));
  const n = stride(film.count);
  const body = new Uint8Array((data.length + times.length) * 3);
  let at = 0;
  const put = (v: number): void => {
    let u = v < 0 ? -v * 2 - 1 : v * 2;
    for (; u > 127; u = Math.floor(u / 128)) body[at++] = (u % 128) | 128;
    body[at++] = u;
  };
  let before = 0;
  for (const t of times) {
    const ms = Math.round(t * 1000);
    put(ms - before);
    before = ms;
  }
  for (let c = 0; c < n; c++) {
    let was = 0;
    for (let i = c; i < data.length; i += n) {
      put(data[i] - was);
      was = data[i];
    }
  }
  const out = new Uint8Array(6 + text.length + at);
  out[0] = MAGIC;
  out[1] = VERSION;
  new DataView(out.buffer).setUint32(2, text.length, true);
  out.set(text, 6);
  out.set(body.subarray(0, at), 6 + text.length);
  return out;
}

function parseAgent(raw: unknown, source: FilmInfo['source'], count: number): FilmAgent | null {
  const a = raw as Record<string, unknown> | null;
  if (!a || !whole(a.sheep, 0, count - 1) || !whole(a.color, 0, NET.maxPlayers * 2) || !Array.isArray(a.loot)) return null;
  if (a.loot.length > count || !a.loot.every((c) => whole(c, 0, NET.maxPlayers * 2))) return null;
  if (a.bot !== undefined && !whole(a.bot, 0, 99)) return null;
  // I film da soli arrivano dai telefoni: niente testi scritti da chissà chi.
  const name = source === 'online' && a.bot === undefined ? cleanName(a.name) : '';
  return {
    sheep: a.sheep, name, color: a.color, left: !!a.left, alive: !!a.alive, winner: !!a.winner, loot: a.loot as number[],
    ...(a.bot !== undefined && { bot: a.bot as number }),
  };
}

/** Rilegge un film, anche non fidato: null se non è intero e sensato. */
export function decodeFilm(bytes: Uint8Array): Film | null {
  if (bytes.length < 6 || bytes.length > MAX_BYTES || bytes[0] !== MAGIC || bytes[1] !== VERSION) return null;
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(2, true);
  if (size > MAX_HEADER || 6 + size > bytes.length) return null;
  let h: Record<string, unknown> | null;
  try {
    h = JSON.parse(new TextDecoder().decode(bytes.subarray(6, 6 + size))) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!h || (h.source !== 'solo' && h.source !== 'online')) return null;
  const { source, count, frames, duration, deadline, voices, weather } = h;
  if (!whole(count, 2, MAX_SHEEP) || !whole(frames, 2, MAX_FRAMES + 1) || !finite(duration) || !DEADLINES.includes(deadline as Deadline)) return null;
  if (!whole(voices, 0, 2 ** 32) || !whole(weather, 0, 2 ** 32)) return null;
  if (!Array.isArray(h.agents) || !h.agents.length || h.agents.length > 16 || !Array.isArray(h.events) || h.events.length > MAX_EVENTS) return null;
  const agents: FilmAgent[] = [];
  for (const raw of h.agents) {
    const a = parseAgent(raw, source, count);
    if (!a) return null;
    agents.push(a);
  }

  let at = 6 + size;
  const take = (): number => {
    let u = 0;
    let scale = 1;
    for (;;) {
      if (at >= bytes.length || scale > 2 ** 28) return NaN;
      const b = bytes[at++];
      u += (b & 127) * scale;
      if (b < 128) return u % 2 ? -(u + 1) / 2 : u / 2;
      scale *= 128;
    }
  };
  const times: number[] = [];
  for (let i = 0, ms = 0; i < frames; i++) {
    const step = take();
    if (!(step > 0 || (i === 0 && step === 0)) || step > 10_000) return null;
    ms += step;
    times.push(ms / 1000);
  }
  const n = stride(count);
  const data = new Int16Array(n * frames);
  for (let c = 0; c < n; c++) {
    let was = 0;
    // Solo l'ultima colonna indica un'altra pecora.
    const limit = c >= HEAD && (c - HEAD) % PER_SHEEP === PER_SHEEP - 1 ? count : 32_767;
    for (let i = c; i < data.length; i += n) {
      was += take();
      if (!(Math.abs(was) <= limit)) return null;
      data[i] = was;
    }
  }
  if (at !== bytes.length) return null;

  const events: FilmEvent[] = [];
  for (const raw of h.events) {
    if (!Array.isArray(raw) || !finite(raw[0])) return null;
    const e = cleanEvent(raw[1], count);
    // Un evento che non si conosce più si salta: il resto si guarda lo stesso.
    if (e) events.push({ time: raw[0] / 1000, e });
  }
  events.sort((a, b) => a.time - b.time);
  return { source, count, duration, deadline: deadline as Deadline, voices, weather, agents, events, times, data };
}

async function pipe(bytes: Uint8Array, through: CompressionStream | DecompressionStream, max: number): Promise<Uint8Array | null> {
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(through).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // Pochi byte possono gonfiarsi senza fine: ci si ferma prima.
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Il film pronto da spedire, o null se pesa troppo. */
export async function packFilm(film: Film): Promise<Uint8Array | null> {
  return pipe(encodeFilm(film), new CompressionStream('gzip'), MAX_PACKED);
}

export async function unpackFilm(packed: Uint8Array): Promise<Film | null> {
  try {
    const bytes = await pipe(packed, new DecompressionStream('gzip'), MAX_BYTES);
    return bytes && decodeFilm(bytes);
  } catch {
    return null;
  }
}

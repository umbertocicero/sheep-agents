import type { RankedPlayer } from './ranks';
import { parseMatchStats, type MatchStats } from '../src/sim/matchStats';

/** Il database di un Durable Object, o uno finto nei test. */
export interface Sql {
  exec(query: string, ...args: (string | number | null | Uint8Array)[]): { toArray(): Record<string, unknown>[] };
}

export const LIVE = {
  /** Chi tace per questo tempo non c'è più (ms). */
  silent: 150_000,
  /** Oltre questo numero di telefoni fuori dalle stanze qualcuno sta barando: si smette di contarli. Le stanze, che racconta il server, contano sempre. */
  max: 2000,
} as const;

/** Partite conservate: le più vecchie lasciano il posto. */
export const KEEP = 20_000;
/** Partite da soli accettate in un'ora: arrivano da fuori e chiunque potrebbe inventarle. */
export const HOURLY = 1000;
/** Partite inviate al pannello in una volta. */
export const PAGE = 2000;
const HOUR = 3_600_000;

export type LivePlace = 'menu' | 'solo' | 'lobby' | 'playing';

export interface LiveNow {
  menu: number;
  solo: number;
  lobby: number;
  playing: number;
  /** Stanze con almeno una persona. */
  rooms: number;
}

export interface StoredMatch {
  at: number;
  stats: MatchStats;
}

export interface PanelData {
  now: number;
  live: LiveNow;
  /** Massimo di persone insieme, per ora: [inizio dell'ora, persone]. */
  peaks: [number, number][];
  matches: StoredMatch[];
  /** Ce ne sono altre, più vecchie, nello stesso periodo. */
  more: boolean;
  /** Chi è nelle classifiche: lo aggiunge il server. */
  ranked?: RankedPlayer[];
}

const ID_RE = /^[\w-]{5,40}$/;

/** Archivio delle statistiche. Non dipende da Cloudflare. */
export class StatsStore {
  constructor(private readonly sql: Sql) {
    sql.exec('CREATE TABLE IF NOT EXISTS live (id TEXT PRIMARY KEY, place TEXT NOT NULL, people INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID');
    sql.exec('CREATE TABLE IF NOT EXISTS peaks (hour INTEGER PRIMARY KEY, people INTEGER NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS matches (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, data TEXT NOT NULL)');
  }

  /** `people` a zero: se n'è andato. */
  seen(id: string, place: LivePlace, people: number, now: number): void {
    if (people <= 0) {
      this.sql.exec('DELETE FROM live WHERE id = ?', id);
      return;
    }
    this.sql.exec('DELETE FROM live WHERE at < ?', now - LIVE.silent);
    if (id.startsWith('p-')) {
      const [{ n }] = this.sql.exec("SELECT COUNT(*) AS n FROM live WHERE id <> ? AND id LIKE 'p-%'", id).toArray();
      if (Number(n) >= LIVE.max) return;
    }
    this.sql.exec('INSERT INTO live (id, place, people, at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET place = excluded.place, people = excluded.people, at = excluded.at', id, place, people, now);
    const l = this.live(now);
    const total = l.menu + l.solo + l.lobby + l.playing;
    const hour = Math.floor(now / HOUR) * HOUR;
    const [old] = this.sql.exec('SELECT people FROM peaks WHERE hour = ?', hour).toArray();
    if (!old || Number(old.people) < total) this.sql.exec('INSERT OR REPLACE INTO peaks (hour, people) VALUES (?, ?)', hour, total);
  }

  /** Messaggio di un telefono che non è in una stanza. */
  ping(raw: unknown, now: number): boolean {
    const m = raw as { id?: unknown; place?: unknown } | null;
    if (typeof m?.id !== 'string' || !ID_RE.test(m.id)) return false;
    if (m.place !== null && m.place !== 'menu' && m.place !== 'solo') return false;
    this.seen(`p-${m.id}`, m.place ?? 'menu', m.place ? 1 : 0, now);
    return true;
  }

  /** Partita da soli, raccontata dal telefono: può arrivare più volte, vale l'ultima. */
  solo(raw: unknown, now: number): boolean {
    const m = raw as { id?: unknown; stats?: unknown } | null;
    if (typeof m?.id !== 'string' || !ID_RE.test(m.id)) return false;
    const stats = parseMatchStats(m.stats);
    if (!stats || stats.source !== 'solo') return false;
    const [{ n }] = this.sql.exec("SELECT COUNT(*) AS n FROM (SELECT 1 FROM matches WHERE n > (SELECT COALESCE(MAX(n), 0) FROM matches) - ? AND at > ? AND id LIKE 'p-%')", HOURLY, now - HOUR).toArray();
    if (Number(n) >= HOURLY) return false;
    this.add(`p-${m.id}`, stats, now);
    return true;
  }

  add(id: string, stats: MatchStats, now: number): void {
    this.sql.exec('INSERT INTO matches (id, at, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data', id, now, JSON.stringify(stats));
    this.sql.exec('DELETE FROM matches WHERE n <= (SELECT MAX(n) FROM matches) - ?', KEEP);
  }

  live(now: number): LiveNow {
    const out: LiveNow = { menu: 0, solo: 0, lobby: 0, playing: 0, rooms: 0 };
    for (const r of this.sql.exec('SELECT place, SUM(people) AS people, COUNT(*) AS n FROM live WHERE at >= ? GROUP BY place', now - LIVE.silent).toArray()) {
      const place = r.place as LivePlace;
      out[place] = Number(r.people);
      if (place === 'lobby' || place === 'playing') out.rooms += Number(r.n);
    }
    return out;
  }

  panel(since: number, now: number): PanelData {
    const rows = this.sql.exec('SELECT at, data FROM matches WHERE at >= ? ORDER BY n DESC LIMIT ?', since, PAGE + 1).toArray();
    return {
      now, live: this.live(now), more: rows.length > PAGE,
      peaks: this.sql.exec('SELECT hour, people FROM peaks WHERE hour >= ? ORDER BY hour', since - HOUR).toArray().map((r) => [Number(r.hour), Number(r.people)]),
      matches: rows.slice(0, PAGE).map((r) => ({ at: Number(r.at), stats: JSON.parse(String(r.data)) as MatchStats })),
    };
  }
}

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

/** La chiave del pannello è giusta? Il confronto dura sempre uguale, così il tempo di risposta non la rivela. */
export async function allowed(header: string | null, key: string | undefined): Promise<boolean> {
  if (!key) return false;
  const [a, b] = await Promise.all([digest(header ?? ''), digest(`Bearer ${key}`)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

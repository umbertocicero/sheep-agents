import { RANK, type RankBoard, type RankMeasure, type RankRow, type Rankings } from '../src/net/protocol';
import { rudeName } from '../src/net/rudeNames';
import type { Sql } from './stats';

/** Com'è andata una partita online a chi partecipa alle classifiche. `key` è il segreto del suo telefono. */
export interface RankResult {
  key: string;
  name: string;
  won: boolean;
  kills: number;
}

/** Chi è in classifica, visto dal pannello. Il numero serve solo a nasconderlo. */
export interface RankedPlayer {
  n: number;
  name: string;
  played: number;
  wins: number;
  kills: number;
  hidden: boolean;
}

const DAY = 86_400_000;
/** Chi non gioca da così tanto viene dimenticato (ms). */
const FORGET = 365 * DAY;
/** Di chi è uscito la chiave serve solo finché può finire una partita già cominciata (ms). */
const GONE = 2 * DAY;
/** Riga di `ranks` che conta tutte le partite, non una settimana. */
const ALWAYS = 0;

/** `hidden`: nome tolto dal pannello. `gone`: ha scelto di uscire, resta solo la chiave per non farlo rientrare da una partita ancora in corso. */
type Status = 'ok' | 'hidden' | 'gone';

interface Entry extends Omit<RankRow, 'place' | 'you'> {
  id: string;
}

/** Inizio della settimana: lunedì, ora di Greenwich. Il primo gennaio 1970 era giovedì. */
export const weekOf = (now: number): number => Math.floor((now / DAY + 3) / 7) * 7 * DAY - 3 * DAY;

const rate = (e: Entry): number => e.wins / e.played;
/** Prima la misura scelta, poi le altre: a parità di tutto si sta allo stesso posto. */
const ORDER: Record<RankMeasure, (a: Entry, b: Entry) => number> = {
  wins: (a, b) => b.wins - a.wins || b.kills - a.kills || a.played - b.played,
  kills: (a, b) => b.kills - a.kills || b.wins - a.wins || a.played - b.played,
  rate: (a, b) => rate(b) - rate(a) || b.played - a.played || b.kills - a.kills,
};
const COUNTS: Record<RankMeasure, (e: Entry) => boolean> = {
  wins: (e) => e.wins > 0,
  kills: (e) => e.kills > 0,
  rate: (e) => e.wins > 0 && e.played >= RANK.minPlayed,
};

/** La chiave non si conserva: chi leggesse l'archivio non potrebbe spacciarsi per un giocatore. */
async function idOf(key: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`rank ${key}`)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Classifiche dei giocatori online, solo di chi ha scelto di esserci. Non dipende da Cloudflare. */
export class RankStore {
  /**
   * Chi si può mostrare, letto una volta e poi aggiornato a ogni partita: rileggere tutto l'archivio ogni volta che ne
   * finisce una, con migliaia di giocatori, consumerebbe in poche ore le letture gratuite di Cloudflare, che fermano anche le stanze.
   */
  private loaded: { week: number; rows: Record<keyof Rankings, Map<string, Entry>> } | null = null;
  /** Elenchi già ordinati: si rifanno solo quando cambia qualcosa. */
  private sorted: Record<keyof Rankings, Record<RankMeasure, Entry[]>> | null = null;

  constructor(private readonly sql: Sql, now: number) {
    sql.exec('CREATE TABLE IF NOT EXISTS ranked (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL, at INTEGER NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS ranks (week INTEGER NOT NULL, id TEXT NOT NULL, played INTEGER NOT NULL, wins INTEGER NOT NULL, kills INTEGER NOT NULL, PRIMARY KEY (week, id)) WITHOUT ROWID');
    sql.exec('DELETE FROM ranks WHERE id IN (SELECT id FROM ranked WHERE at < ?)', now - FORGET);
    sql.exec('DELETE FROM ranked WHERE at < ?', now - FORGET);
    this.forgetGone(now);
  }

  private forgetGone(now: number): void {
    this.sql.exec("DELETE FROM ranked WHERE status = 'gone' AND at < ?", now - GONE);
  }

  async add(results: readonly RankResult[], now: number): Promise<void> {
    const ids = await Promise.all(results.map((r) => idOf(r.key)));
    const week = weekOf(now);
    results.forEach((r, i) => {
      const id = ids[i];
      const [old] = this.sql.exec('SELECT status FROM ranked WHERE id = ?', id).toArray();
      if (old?.status === 'gone') return;
      this.sql.exec("INSERT INTO ranked (id, name, status, at) VALUES (?, ?, 'ok', ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, at = excluded.at", id, r.name, now);
      for (const w of [ALWAYS, week]) {
        this.sql.exec('INSERT INTO ranks (week, id, played, wins, kills) VALUES (?, ?, 1, ?, ?) ON CONFLICT(week, id) DO UPDATE SET played = played + 1, wins = wins + excluded.wins, kills = kills + excluded.kills',
          w, id, Number(r.won), r.kills);
      }
    });
    this.sql.exec('DELETE FROM ranks WHERE week > ? AND week < ?', ALWAYS, week);
    this.sorted = null;
    if (this.loaded?.week !== week) {
      this.loaded = null;
      return;
    }
    const { rows } = this.loaded;
    for (const id of new Set(ids)) {
      for (const [list, w] of [[rows.week, week], [rows.always, ALWAYS]] as const) {
        const [e] = this.entries(w, id);
        if (e) list.set(id, e);
        else list.delete(id);
      }
    }
  }

  /** Esce dalle classifiche: nome e risultati si cancellano. */
  async leave(key: string, now: number): Promise<void> {
    const id = await idOf(key);
    this.forgetGone(now);
    this.sql.exec('DELETE FROM ranks WHERE id = ?', id);
    this.sql.exec("INSERT INTO ranked (id, name, status, at) VALUES (?, '', 'gone', ?) ON CONFLICT(id) DO UPDATE SET name = '', status = 'gone', at = excluded.at", id, now);
    for (const list of Object.values(this.loaded?.rows ?? {})) list.delete(id);
    this.sorted = null;
  }

  async read(key: string | null, now: number): Promise<Rankings> {
    const id = key && (await idOf(key));
    const lists = this.lists(weekOf(now));
    const boards = (l: Record<RankMeasure, Entry[]>): Record<RankMeasure, RankBoard> => ({
      wins: board(l.wins, ORDER.wins, id), kills: board(l.kills, ORDER.kills, id), rate: board(l.rate, ORDER.rate, id),
    });
    return { week: boards(lists.week), always: boards(lists.always) };
  }

  /** Le righe da mostrare di una settimana, o di una persona sola. */
  private entries(week: number, id?: string): Entry[] {
    const q = `SELECT r.id, p.name, r.played, r.wins, r.kills FROM ranks r JOIN ranked p ON p.id = r.id WHERE r.week = ? ${id ? 'AND r.id = ? ' : ''}AND p.status = 'ok' ORDER BY p.n`;
    return this.sql.exec(q, week, ...(id ? [id] : []))
      .toArray().map((r): Entry => ({ id: String(r.id), name: String(r.name), played: Number(r.played), wins: Number(r.wins), kills: Number(r.kills) }))
      // Il gioco chiede un altro nome prima di entrare in partita: qui si ferma chi lo aggira.
      .filter((e) => !rudeName(e.name));
  }

  private lists(week: number): NonNullable<RankStore['sorted']> {
    if (this.loaded?.week !== week) {
      const read = (w: number): Map<string, Entry> => new Map(this.entries(w).map((e) => [e.id, e]));
      this.loaded = { week, rows: { week: read(week), always: read(ALWAYS) } };
      this.sorted = null;
    }
    const { rows } = this.loaded;
    const of = (list: Map<string, Entry>): Record<RankMeasure, Entry[]> => {
      const all = [...list.values()];
      const by = (m: RankMeasure): Entry[] => all.filter(COUNTS[m]).sort(ORDER[m]);
      return { wins: by('wins'), kills: by('kills'), rate: by('rate') };
    };
    return (this.sorted ??= { week: of(rows.week), always: of(rows.always) });
  }

  // ------------------------------------------------------------ pannello

  players(): RankedPlayer[] {
    return this.sql.exec("SELECT p.n, p.name, p.status, r.played, r.wins, r.kills FROM ranked p JOIN ranks r ON r.id = p.id AND r.week = ? WHERE p.status <> 'gone' ORDER BY p.at DESC LIMIT 200", ALWAYS)
      .toArray().map((r) => ({
        n: Number(r.n), name: String(r.name), played: Number(r.played), wins: Number(r.wins), kills: Number(r.kills), hidden: (r.status as Status) === 'hidden',
      }));
  }

  /** Toglie o rimette un nome nelle classifiche: sono pubbliche, e il nome lo scrive chi vuole. */
  hide(n: number, hidden: boolean): void {
    this.sql.exec("UPDATE ranked SET status = ? WHERE n = ? AND status <> 'gone'", hidden ? 'hidden' : 'ok', n);
    this.loaded = null;
  }
}

/** I primi, più chi guarda se è più in basso. Gli identificativi restano qui. */
function board(list: readonly Entry[], order: (a: Entry, b: Entry) => number, me: string | null): RankBoard {
  const row = (i: number): RankRow => {
    let first = i;
    while (first > 0 && order(list[first - 1], list[i]) === 0) first--;
    const { id, ...e } = list[i];
    return { ...e, place: first + 1, you: id === me };
  };
  const mine = me ? list.findIndex((e) => e.id === me) : -1;
  return { top: list.slice(0, RANK.top).map((_, i) => row(i)), me: mine < 0 ? null : row(mine) };
}

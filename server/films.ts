import { CODE_ALPHABET } from '../src/net/protocol';
import type { Sql } from './stats';

/** Codice di un film: abbastanza lungo perché nessuno lo indovini. */
export const FILM_CODE_LENGTH = 10;
export const FILM_RE = new RegExp(`^[${CODE_ALPHABET}]{${FILM_CODE_LENGTH}}$`);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Un film che nessuno guarda per questo tempo si cancella (ms). */
export const FILM_KEEP = 90 * DAY;
/** Spazio per tutti i film (byte): il limite gratuito di un Durable Object è 1 GB. Oltre, se ne va chi non è guardato da più tempo. */
export const FILM_SPACE = 600_000_000;
/** Film accettati in un'ora: arrivano anche da fuori. */
export const FILM_HOURLY = 300;

/** Archivio dei film condivisi. Non dipende da Cloudflare. */
export class FilmStore {
  constructor(private readonly sql: Sql, private readonly space = FILM_SPACE) {
    sql.exec('CREATE TABLE IF NOT EXISTS films (id TEXT PRIMARY KEY, at INTEGER NOT NULL, seen INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS films_at ON films (at)');
    sql.exec('CREATE INDEX IF NOT EXISTS films_seen ON films (seen, size)');
  }

  /** Falso se ne sono arrivati troppi. */
  put(id: string, data: Uint8Array, now: number): boolean {
    const [{ n }] = this.sql.exec('SELECT COUNT(*) AS n FROM films WHERE at > ?', now - HOUR).toArray();
    if (Number(n) >= FILM_HOURLY) return false;
    this.sql.exec('DELETE FROM films WHERE seen < ?', now - FILM_KEEP);
    let [{ used }] = this.sql.exec('SELECT COALESCE(SUM(size), 0) AS used FROM films').toArray().map((r) => ({ used: Number(r.used) }));
    while (used + data.length > this.space) {
      const [old] = this.sql.exec('SELECT id, size FROM films ORDER BY seen LIMIT 1').toArray();
      if (!old) return false;
      this.sql.exec('DELETE FROM films WHERE id = ?', String(old.id));
      used -= Number(old.size);
    }
    this.sql.exec('INSERT INTO films (id, at, seen, size, data) VALUES (?, ?, ?, ?, ?)', id, now, now, data.length, data);
    return true;
  }

  get(id: string, now: number): Uint8Array | null {
    const [row] = this.sql.exec('SELECT seen, data FROM films WHERE id = ?', id).toArray();
    if (!row) return null;
    // Una scrittura al giorno basta, anche se lo guardano in mille.
    if (now - Number(row.seen) > DAY) this.sql.exec('UPDATE films SET seen = ? WHERE id = ?', now, id);
    return new Uint8Array(row.data as ArrayBuffer);
  }
}

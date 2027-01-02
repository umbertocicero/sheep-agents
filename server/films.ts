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
/**
 * I film da soli arrivano da fuori e chiunque può inventarne: hanno uno spazio loro, così non cacciano mai quelli delle
 * stanze, e non cacciano nemmeno un film da soli guardato da poco.
 */
export const SOLO_SPACE = 250_000_000;
export const SOLO_SAFE = 7 * DAY;
/** Peso massimo di un film da soli (byte): venti minuti di partita pesano meno. */
export const SOLO_MAX = 1_500_000;
/** Film accettati in un'ora, per le stanze e per chi gioca da solo. */
export const FILM_HOURLY = 300;

/** Archivio dei film condivisi. Non dipende da Cloudflare. */
export class FilmStore {
  constructor(private readonly sql: Sql, private readonly space = FILM_SPACE - SOLO_SPACE, private readonly soloSpace = SOLO_SPACE) {
    sql.exec('CREATE TABLE IF NOT EXISTS films (id TEXT PRIMARY KEY, at INTEGER NOT NULL, seen INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL)');
    // La colonna manca negli archivi nati prima: lì i film restano tutti tra quelli delle stanze.
    if (!sql.exec('PRAGMA table_info(films)').toArray().some((c) => c.name === 'solo')) sql.exec('ALTER TABLE films ADD COLUMN solo INTEGER NOT NULL DEFAULT 0');
    sql.exec('CREATE INDEX IF NOT EXISTS films_at ON films (at)');
    sql.exec('CREATE INDEX IF NOT EXISTS films_seen ON films (seen, size)');
  }

  /** Falso se ne sono arrivati troppi, o se non c'è posto. */
  put(id: string, data: Uint8Array, now: number, solo = false): boolean {
    const kind = Number(solo);
    const space = solo ? this.soloSpace : this.space;
    const [{ n }] = this.sql.exec('SELECT COUNT(*) AS n FROM films WHERE at > ? AND solo = ?', now - HOUR, kind).toArray();
    if (Number(n) >= FILM_HOURLY) return false;
    this.sql.exec('DELETE FROM films WHERE seen < ?', now - FILM_KEEP);
    let [{ used }] = this.sql.exec('SELECT COALESCE(SUM(size), 0) AS used FROM films WHERE solo = ?', kind).toArray().map((r) => ({ used: Number(r.used) }));
    while (used + data.length > space) {
      const [old] = this.sql.exec('SELECT id, size, seen FROM films WHERE solo = ? ORDER BY seen LIMIT 1', kind).toArray();
      if (!old || (solo && now - Number(old.seen) < SOLO_SAFE)) return false;
      this.sql.exec('DELETE FROM films WHERE id = ?', String(old.id));
      used -= Number(old.size);
    }
    this.sql.exec('INSERT INTO films (id, at, seen, size, data, solo) VALUES (?, ?, ?, ?, ?, ?)', id, now, now, data.length, data, kind);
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

import { NET } from '../src/net/protocol';

/** Una stanza pubblica che aspetta altri giocatori, come la racconta lei stessa. */
export interface OpenRoom {
  code: string;
  people: number;
  /** Posti liberi, tolti anche quelli di chi si sta collegando. */
  free: number;
  /** Fino a quando si può entrare (ms): poi si parte, o la stanza non si è più fatta sentire. */
  until: number;
}

interface Entry extends OpenRoom {
  /** Posti promessi a chi sta arrivando: quando sono stati promessi (ms). */
  promised: number[];
}

/**
 * Per quanto un posto resta promesso a chi non ha ancora aperto il collegamento: quanto lo aspetta il telefono, `OPEN_WAIT` in `client.ts`.
 * Da lì in poi lo tiene la stanza, e si libera appena il collegamento cade. È anche quanto una stanza appena nata aspetta il suo primo giocatore (ms).
 */
const PROMISE = 8000;
/** Chi entra deve fare in tempo ad aprire il collegamento (ms). */
const MARGIN = 1500;

/**
 * Le stanze pubbliche aperte. Solo in memoria: Cloudflare può dimenticarla, e le stanze si ripresentano da sole
 * ogni pochi secondi. Quelle con il codice non arrivano mai qui.
 */
export class Matchmaker {
  private readonly rooms = new Map<string, Entry>();

  /** Il codice della stanza più piena con un posto, che così resta promesso; null se serve una stanza nuova. */
  find(now: number): string | null {
    let best: Entry | null = null;
    for (const r of this.rooms.values()) {
      if (r.until <= now) {
        this.rooms.delete(r.code);
        continue;
      }
      r.promised = r.promised.filter((t) => now - t < PROMISE);
      if (r.until - now < MARGIN || r.free <= r.promised.length) continue;
      if (!best || r.people + r.promised.length > best.people + best.promised.length) best = r;
    }
    best?.promised.push(now);
    return best?.code ?? null;
  }

  /** Una stanza appena creata per chi l'ha cercata. */
  opened(code: string, now: number): void {
    this.rooms.set(code, { code, people: 0, free: NET.maxPlayers, until: now + PROMISE, promised: [now] });
  }

  /** Una stanza racconta com'è messa; senza nessuno dentro non si propone più. */
  tell(r: OpenRoom): void {
    if (r.people <= 0) {
      this.rooms.delete(r.code);
      return;
    }
    const old = this.rooms.get(r.code);
    // Chi si è collegato non occupa più un posto promesso.
    const arrived = Math.max(0, (old?.free ?? NET.maxPlayers) - r.free);
    this.rooms.set(r.code, { ...r, promised: old?.promised.slice(arrived) ?? [] });
  }
}

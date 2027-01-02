/** Limiti per indirizzo di rete, contro chi prova codici a caso o crea stanze a raffica. Non dipende da Cloudflare. */

/** Quante volte, e in quanto tempo (ms). Una famiglia o una classe sullo stesso Wi-Fi non deve accorgersene. */
export const LIMITS = {
  /** Codici sbagliati: con 28 milioni di codici, a questo passo indovinarne uno richiede anni. */
  miss: { max: 30, every: 600_000 },
  /** Ingressi e rientri in tutto: chi ha poca rete ne fa una quindicina al minuto. */
  join: { max: 240, every: 60_000 },
  create: { max: 20, every: 600_000 },
  /** Partite da soli mandate per condividerle. */
  film: { max: 20, every: 600_000 },
  /** Ricerche di una partita pubblica: una a partita, ma da una scuola possono arrivarne molte insieme. */
  find: { max: 60, every: 600_000 },
  /** Classifiche aperte, e uscite: ogni uscita lascia una riga in archivio. */
  ranks: { max: 60, every: 600_000 },
  /** Partite da soli raccontate alle statistiche. */
  match: { max: 60, every: 600_000 },
} as const;
type Kind = keyof typeof LIMITS;
type Limits = Record<Kind, { max: number; every: number }>;

/**
 * Quando i conti veri non rispondono. Entrare e rientrare resta come sempre, perché chi gioca non deve accorgersene;
 * ciò che crea qualcosa o costa al server si concede molto meno.
 */
export const EMERGENCY: Limits = {
  ...LIMITS,
  create: { ...LIMITS.create, max: 5 },
  film: { ...LIMITS.film, max: 3 },
  find: { ...LIMITS.find, max: 20 },
  ranks: { ...LIMITS.ranks, max: 10 },
  match: { ...LIMITS.match, max: 10 },
};

/** Cosa si può chiedere ai conti di un indirizzo. */
export const ASKS = ['create', 'join', 'film', 'find', 'ranks', 'match'] as const;
export type Ask = (typeof ASKS)[number];
/** Gli istanti (ms) di ciò che conta ancora. */
export type GuardLog = Record<Kind, number[]>;

/** I conti di un solo indirizzo. */
export class Guard {
  private readonly log: GuardLog;

  constructor(saved?: GuardLog, private readonly limits: Limits = LIMITS) {
    this.log = { miss: [], join: [], create: [], film: [], find: [], ranks: [], match: [], ...saved };
  }

  save(): GuardLog {
    return this.log;
  }

  /** Non c'è più niente da ricordare. */
  empty(now: number): boolean {
    return (Object.keys(LIMITS) as Kind[]).every((k) => this.recent(k, now).length === 0);
  }

  private recent(kind: Kind, now: number): number[] {
    return (this.log[kind] = this.log[kind].filter((t) => now - t < this.limits[kind].every));
  }

  private room(kind: Kind, now: number): boolean {
    return this.recent(kind, now).length < this.limits[kind].max;
  }

  create(now: number): boolean {
    return this.count('create', now);
  }

  film(now: number): boolean {
    return this.count('film', now);
  }

  private count(kind: Kind, now: number): boolean {
    if (!this.room(kind, now)) return false;
    this.log[kind].push(now);
    return true;
  }

  find(now: number): boolean {
    return this.count('find', now);
  }

  ranks(now: number): boolean {
    return this.count('ranks', now);
  }

  match(now: number): boolean {
    return this.count('match', now);
  }

  /**
   * Ogni ingresso conta subito come codice sbagliato, così mille tentativi insieme non passano; `found` lo toglie.
   * Restituisce lo scontrino di questo tentativo, o null se non si può. È il suo istante, reso unico: non c'è altro da conservare.
   */
  join(now: number): number | null {
    if (!this.room('join', now) || !this.room('miss', now)) return null;
    let ticket = now;
    while (this.log.miss.includes(ticket)) ticket -= 0.001;
    this.log.join.push(now);
    this.log.miss.push(ticket);
    return ticket;
  }

  /** Per quel tentativo la stanza c'era. Gli altri, magari ancora in corso, restano contati. */
  found(ticket: number): void {
    const i = this.log.miss.indexOf(ticket);
    if (i >= 0) this.log.miss.splice(i, 1);
  }
}

/** La risposta a una richiesta. `found` si chiama quando la stanza c'era. */
export interface Pass {
  ok: boolean;
  found(): Promise<void>;
}

/** I conti veri, che stanno altrove e possono non rispondere. */
export interface FarGuard {
  ask(what: Ask): Promise<Response>;
  found(ticket: number): Promise<unknown>;
}

/** Oltre questa attesa i conti veri non rispondono (ms). */
const PATIENCE = 3000;
/** Indirizzi ricordati in emergenza: la memoria non deve crescere per un attacco. */
const MAX_SPARES = 2000;
const NOTHING = async (): Promise<void> => undefined;

/**
 * Chiede ai conti veri se si può; se non rispondono decide con conti di emergenza, tenuti nella memoria di questo processo.
 * Sono approssimati (Cloudflare ne avvia più d'uno), ma nessuna protezione sparisce proprio durante un guasto.
 */
export class Limiter {
  private readonly spares = new Map<string, Guard>();

  constructor(private readonly patience = PATIENCE) {}

  async ask(far: FarGuard, key: string, what: Ask, now: () => number = Date.now): Promise<Pass> {
    const asked = this.far(far, what);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), this.patience)));
    try {
      const pass = await Promise.race([asked, late]);
      if (pass) return pass;
      console.error('limiti: nessuna risposta');
    } catch (e) {
      console.error('limiti', e);
    } finally {
      clearTimeout(timer);
    }
    const spare = this.spare(key, what, now());
    return {
      ok: spare.ok,
      found: async () => {
        await spare.found();
        // Una risposta tardiva ha contato lo stesso questo ingresso: va tolto anche lì, se mai arriva.
        await asked.then((p) => p.found(), NOTHING);
      },
    };
  }

  private async far(far: FarGuard, what: Ask): Promise<Pass> {
    const r = await far.ask(what);
    if (r.status === 429) return { ok: false, found: NOTHING };
    if (!r.ok) throw new Error(`risposta ${r.status}`);
    const { ticket } = (await r.json()) as { ticket?: number };
    return { ok: true, found: async () => void (ticket !== undefined && (await far.found(ticket))) };
  }

  private spare(key: string, what: Ask, now: number): Pass {
    let g = this.spares.get(key);
    if (!g) {
      if (this.spares.size >= MAX_SPARES) for (const [k, old] of this.spares) if (old.empty(now)) this.spares.delete(k);
      // Troppi indirizzi insieme: si continua solo a entrare nelle stanze.
      if (this.spares.size >= MAX_SPARES) return { ok: what === 'join', found: NOTHING };
      this.spares.set(key, (g = new Guard(undefined, EMERGENCY)));
    }
    const guard = g;
    if (what !== 'join') return { ok: guard[what](now), found: NOTHING };
    const ticket = guard.join(now);
    return { ok: ticket !== null, found: async () => void (ticket !== null && guard.found(ticket)) };
  }
}

/** Chi è, per i limiti: l'indirizzo, o con IPv6 la rete di casa (i primi 64 bit), perché dentro quella ognuno cambia indirizzo quando vuole. */
export function guardKey(ip: string | null): string {
  if (!ip) return 'nessuno';
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const gap = tail === undefined ? [] : Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0');
  return [...a, ...gap, ...b].slice(0, 4).map((h) => h.replace(/^0+(?=.)/, '')).join(':');
}

/** La richiesta viene da una pagina di questo sito? I browser dicono sempre da dove arrivano, sia aprendo un collegamento sia con POST. */
export function sameSite(origin: string | null, host: string): boolean {
  return !!origin && URL.canParse(origin) && new URL(origin).host === host;
}

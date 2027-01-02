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
/** Gli istanti (ms) di ciò che conta ancora. */
export type GuardLog = Record<Kind, number[]>;

/** I conti di un solo indirizzo. */
export class Guard {
  private readonly log: GuardLog;

  constructor(saved?: GuardLog) {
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
    return (this.log[kind] = this.log[kind].filter((t) => now - t < LIMITS[kind].every));
  }

  private room(kind: Kind, now: number): boolean {
    return this.recent(kind, now).length < LIMITS[kind].max;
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

  /** Ogni ingresso conta subito come codice sbagliato, così mille tentativi insieme non passano; `found` lo toglie. */
  join(now: number): boolean {
    if (!this.room('join', now) || !this.room('miss', now)) return false;
    this.log.join.push(now);
    this.log.miss.push(now);
    return true;
  }

  /** La stanza c'era. */
  found(): void {
    this.log.miss.pop();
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

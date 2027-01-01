import { CODE_ALPHABET, CODE_LENGTH, CODE_RE, NET, RANK_KEY_RE, type ErrorCode } from '../src/net/protocol';
import type { MatchStats } from '../src/sim/matchStats';
import { versionIn } from '../src/game/version';
import { MAX_PACKED, packFilm, unpackFilm } from '../src/film/film';
import { FILM_CODE_LENGTH, FILM_RE, FilmStore } from './films';
import { Guard, LIMITS, guardKey, sameSite, type GuardLog } from './guard';
import { RankStore, type RankResult } from './ranks';
import { Room, type Conn, type SavedRoom } from './room';
import { LIVE, StatsStore, allowed, type LivePlace, type Sql } from './stats';

// Tipi minimi di Cloudflare Workers: evitano una dipendenza in più.
interface Stub {
  fetch(req: Request | string, init?: RequestInit): Promise<Response>;
}
interface Objects {
  idFromName(name: string): unknown;
  get(id: unknown): Stub;
}
interface Env {
  ROOMS: Objects;
  STATS: Objects;
  GUARDS: Objects;
  /** Chiave del pannello di controllo: un segreto di Cloudflare. Senza, il pannello resta chiuso. */
  PANEL_KEY?: string;
  ASSETS: { fetch(req: Request): Promise<Response> };
}
interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
  sql: Sql;
}
interface State {
  storage: Storage;
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}
type ServerSocket = WebSocket & { accept(): void };
declare const WebSocketPair: new () => { 0: WebSocket; 1: ServerSocket };

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const stats = (env: Env): Stub => env.STATS.get(env.STATS.idFromName('all'));

/** Le statistiche arrivano dal gioco: questo sito o la copia su GitHub Pages. */
const PAGES_HOST = 'umbertocicero.github.io';
const MAX_STATS = 16_384;
const DAY = 86_400_000;

async function statsApi(req: Request, url: URL, env: Env, what: string | undefined): Promise<Response> {
  if (what === 'panel' || what === 'now') {
    if (!env.PANEL_KEY) return json({ error: 'off' }, 503);
    if (!(await allowed(req.headers.get('authorization'), env.PANEL_KEY))) return json({ error: 'key' }, 401);
    if (what === 'now') return stats(env).fetch('https://stats/now');
    const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 7));
    return stats(env).fetch(`https://stats/panel?since=${Date.now() - days * DAY}`);
  }
  if (what === 'hide') {
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    if (!(await allowed(req.headers.get('authorization'), env.PANEL_KEY))) return json({ error: 'key' }, 401);
    return stats(env).fetch('https://stats/hide', { method: 'POST', body: (await req.text()).slice(0, 200) });
  }
  if ((what !== 'live' && what !== 'match') || req.method !== 'POST') return json({ error: 'not-found' }, 404);
  const origin = req.headers.get('origin');
  const host = origin && URL.canParse(origin) ? new URL(origin).host : '';
  if (host !== url.host && host !== PAGES_HOST) return json({ error: 'origin' }, 403);
  if (Number(req.headers.get('content-length') ?? Infinity) > MAX_STATS) return json({ error: 'size' }, 413);
  const body = await req.text();
  if (body.length > MAX_STATS) return json({ error: 'size' }, 413);
  return stats(env).fetch(`https://stats/${what}`, { method: 'POST', body });
}

/** Un altro oggetto della stessa classe delle statistiche, con il suo database: l'account ha un numero massimo di classi, e sono finite. */
const films = (env: Env): Stub => env.STATS.get(env.STATS.idFromName('films'));

/** Film condivisi: si legge con il codice, si manda da soli dal gioco. Quelli online li conserva la stanza. */
async function filmsApi(req: Request, url: URL, env: Env, id: string | undefined): Promise<Response> {
  if (id) {
    const code = id.toUpperCase();
    if (!FILM_RE.test(code)) return json({ error: 'missing' }, 404);
    return films(env).fetch(`https://films/film/${code}`);
  }
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const origin = req.headers.get('origin');
  if (!sameSite(origin, url.host) && !sameSite(origin, PAGES_HOST)) return json({ error: 'origin' }, 403);
  if (!(await ask(req, env, 'film'))) return json({ error: 'slow' }, 429);
  if (Number(req.headers.get('content-length') ?? Infinity) > MAX_PACKED) return json({ error: 'size' }, 413);
  const reply = await films(env).fetch('https://films/film/solo', { method: 'POST', body: await req.arrayBuffer() });
  // La copia su GitHub Pages sta su un altro indirizzo e deve poter leggere il codice.
  const out = new Response(reply.body, reply);
  out.headers.set('access-control-allow-origin', origin!);
  return out;
}

/** Classifiche: si leggono, o se ne esce. I risultati li mandano solo le stanze. */
async function ranksApi(req: Request, env: Env, what: string | undefined): Promise<Response> {
  if (req.method !== 'POST' || (what !== undefined && what !== 'leave')) return json({ error: 'not-found' }, 404);
  const body = await req.text();
  const key = RANK_KEY_RE.test(body) ? body : null;
  if (what === 'leave' && !key) return json({ error: 'bad' }, 400);
  return stats(env).fetch(`https://stats/${what ? 'rank-leave' : 'ranks'}`, { method: 'POST', body: JSON.stringify({ key }) });
}

const random32 = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

function newCode(length: number = CODE_LENGTH): string {
  let s = '';
  for (let i = 0; i < length; i++) s += CODE_ALPHABET[random32() % CODE_ALPHABET.length];
  return s;
}

/** Chiede ai conti di chi si collega se può. Se non rispondono si gioca lo stesso. */
async function ask(req: Request, env: Env, what: 'create' | 'join' | 'found' | 'film'): Promise<boolean> {
  try {
    const id = env.GUARDS.idFromName(guardKey(req.headers.get('cf-connecting-ip')));
    return (await env.GUARDS.get(id).fetch(`https://guard/${what}`)).ok;
  } catch (e) {
    console.error('limiti', e);
    return true;
  }
}

/** Il browser non dice al gioco perché un collegamento non si apre: lo si apre e si spiega lì. */
function refuseSocket(code: ErrorCode): Response {
  const pair = new WebSocketPair();
  pair[1].accept();
  pair[1].send(JSON.stringify({ t: 'error', code }));
  pair[1].close(4004, code);
  return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
}

export default {
  async fetch(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'r') {
      const code = (parts[1] ?? '').toUpperCase();
      return Response.redirect(`${url.origin}/${CODE_RE.test(code) ? `?r=${code}` : ''}`, 302);
    }
    if (parts[0] === 'v') {
      const code = (parts[1] ?? '').toUpperCase();
      return Response.redirect(`${url.origin}/${FILM_RE.test(code) ? `?v=${code}` : ''}`, 302);
    }
    if (parts[0] !== 'api') return env.ASSETS.fetch(req);
    if (parts[1] === 'health') return json({ ok: true, rooms: true });
    if (parts[1] === 'stats') return statsApi(req, url, env, parts[2]);
    if (parts[1] === 'films') return filmsApi(req, url, env, parts[2]);
    if (parts[1] === 'ranks') return ranksApi(req, env, parts[2]);
    if (parts[1] !== 'rooms') return json({ error: 'not-found' }, 404);

    if (parts.length === 2) {
      if (req.method !== 'POST') return json({ error: 'method' }, 405);
      if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
      if (!(await ask(req, env, 'create'))) return json({ error: 'slow' }, 429);
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`https://room/create/${code}`);
        if (r.ok) return json({ code });
      }
      return json({ error: 'busy' }, 503);
    }
    const code = parts[2].toUpperCase();
    if (!CODE_RE.test(code)) return json({ error: 'missing' }, 404);
    const film = parts[3] === 'film' && req.method === 'POST';
    const socket = parts[3] === 'ws' && req.headers.get('upgrade')?.toLowerCase() === 'websocket';
    if (!film && !socket) return json({ error: 'not-found' }, 404);
    // Solo dal proprio sito.
    if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
    // Anche chi chiede il film prova un codice: conta come un ingresso.
    if (!(await ask(req, env, 'join'))) return film ? json({ error: 'slow' }, 429) : refuseSocket('slow');
    const room = env.ROOMS.get(env.ROOMS.idFromName(code));
    const r = await (film ? room.fetch('https://room/film', { method: 'POST' }) : room.fetch(req));
    if (r.status === 404) return film ? r : refuseSocket('missing');
    ctx.waitUntil(ask(req, env, 'found'));
    return r;
  },
};

/** Una stanza = un Durable Object. */
export class RoomObject {
  private room: Room | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private period = 0;
  private readonly sockets = new Set<Conn>();
  /** Ultima presenza comunicata alle statistiche, e quando (ms). */
  private told = '';
  private toldAt = 0;

  constructor(private readonly state: State, private readonly env: Env) {
    void state.blockConcurrencyWhile(async () => {
      const saved = await state.storage.get<SavedRoom>('room');
      if (saved) this.room = this.make(saved.code, saved);
    });
  }

  private make(code: string, saved?: SavedRoom): Room {
    return new Room(code, {
      random32,
      token: () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''),
      changed: () => this.persist(),
      ended: (s, ranks) => {
        if (ranks.length) this.tell('ranked', JSON.stringify(ranks));
        if (s) void this.tellMatch(s);
      },
    }, Date.now(), saved);
  }

  /** Quante persone ci sono: quando cambia, e ogni tanto per dire che ci sono ancora. */
  private tellPeople(): void {
    const room = this.room;
    if (!room) return;
    const now = Date.now();
    const msg = JSON.stringify({ id: room.code, place: room.phase === 'playing' ? 'playing' : 'lobby', people: room.people });
    if (msg === this.told && (room.people === 0 || now - this.toldAt < LIVE.silent / 2)) return;
    this.told = msg;
    this.toldAt = now;
    this.tell('room', msg);
  }

  private async tellMatch(s: MatchStats): Promise<void> {
    let version: string | null = null;
    try {
      version = versionIn(await (await this.env.ASSETS.fetch(new Request('https://assets/'))).text());
    } catch {
      /* la partita conta anche senza versione */
    }
    this.tell('ended', JSON.stringify({ id: crypto.randomUUID(), stats: { ...s, version } }));
  }

  /** Se le statistiche non rispondono la stanza va avanti. */
  private tell(what: string, body: string): void {
    stats(this.env).fetch(`https://stats/${what}`, { method: 'POST', body }).catch((e) => console.error('statistiche', e));
  }

  private persist(): void {
    if (this.room) void this.state.storage.put('room', this.room.save());
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.hostname === 'room' && url.pathname.startsWith('/create/')) {
      if (this.room) return json({ error: 'exists' }, 409);
      this.room = this.make(url.pathname.slice('/create/'.length));
      await this.state.storage.put('room', this.room.save());
      await this.state.storage.setAlarm(Date.now() + NET.roomIdle * 1000);
      return json({ ok: true });
    }

    if (url.hostname === 'room' && url.pathname === '/film') return this.keepFilm();
    if (!this.room) return json({ error: 'missing' }, 404);
    const pair = new WebSocketPair();
    const ws = pair[1];
    ws.accept();
    const reply = new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    const conn: Conn = {
      send: (d) => ws.send(d),
      close: (c, r) => {
        try {
          ws.close(c, r);
        } catch {
          /* già chiuso */
        }
        // Un telefono sparito può non confermare mai la chiusura, e la stanza resterebbe aperta per sempre.
        gone();
      },
    };
    this.sockets.add(conn);
    const gone = (): void => {
      if (!this.sockets.delete(conn)) return;
      this.room?.detach(conn, Date.now());
      this.schedule();
    };
    this.room.attach(conn, Date.now());
    ws.addEventListener('message', (e) => {
      this.room?.receive(conn, e.data, Date.now());
      this.schedule();
    });
    ws.addEventListener('close', () => {
      conn.close(1000, '');
      gone();
    });
    ws.addEventListener('error', gone);
    this.schedule();
    return reply;
  }

  /** Codice dell'ultimo film conservato: chi lo chiede dopo riceve lo stesso. */
  private kept: { film: object; id: Promise<string | null> } | null = null;

  /** Conserva l'ultima partita della stanza, perché qualcuno vuole rivederla o condividerla. */
  private async keepFilm(): Promise<Response> {
    const film = this.room?.film;
    if (!film) return json({ error: 'missing' }, 404);
    if (this.kept?.film !== film) {
      const id = packFilm(film).then(async (packed) => {
        if (!packed) return null;
        const r = await films(this.env).fetch('https://films/film/room', { method: 'POST', body: packed as Uint8Array<ArrayBuffer> });
        return r.ok ? ((await r.json()) as { id: string }).id : null;
      }).catch((e) => {
        console.error('film', e);
        return null;
      });
      this.kept = { film, id };
    }
    const id = await this.kept.id;
    if (id) return json({ id });
    this.kept = null;
    return json({ error: 'busy' }, 503);
  }

  /** Ciclo veloce in partita, lento in lobby, spento a stanza vuota. */
  private schedule(): void {
    this.tellPeople();
    const room = this.room;
    const want = !room ? 0 : room.busy ? 33 : this.sockets.size > 0 ? 1000 : 0;
    if (want === this.period) return;
    if (this.timer) clearInterval(this.timer);
    this.period = want;
    this.timer = want ? setInterval(() => {
      room!.update(Date.now());
      this.schedule();
    }, want) : null;
  }

  /** Controllo periodico: elimina le stanze abbandonate. */
  async alarm(): Promise<void> {
    if (this.room && (this.sockets.size > 0 || !this.room.expired(Date.now()))) {
      await this.state.storage.setAlarm(Date.now() + NET.roomIdle * 1000);
      return;
    }
    this.room = null;
    this.schedule();
    await this.state.storage.deleteAll();
  }
}

/**
 * I tentativi di un indirizzo di rete. Si conservano, perché dopo 10 secondi senza richieste Cloudflare svuota la memoria
 * e basterebbe una pausa per ricominciare. Solo gli istanti, mai l'indirizzo, e si cancellano quando non contano più.
 */
export class GuardObject {
  private guard = new Guard();
  /** C'è già un controllo in programma per cancellare tutto. */
  private waking = false;

  constructor(private readonly state: State) {
    void state.blockConcurrencyWhile(async () => {
      const saved = await state.storage.get<GuardLog>('log');
      this.guard = new Guard(saved);
      this.waking = !!saved;
    });
  }

  async fetch(req: Request): Promise<Response> {
    const res = this.answer(new URL(req.url).pathname);
    if (!res.ok) return res;
    await this.state.storage.put('log', this.guard.save());
    if (!this.waking) {
      this.waking = true;
      await this.state.storage.setAlarm(Date.now() + LIMITS.miss.every);
    }
    return res;
  }

  async alarm(): Promise<void> {
    if (this.guard.empty(Date.now())) {
      this.waking = false;
      await this.state.storage.deleteAll();
    } else await this.state.storage.setAlarm(Date.now() + LIMITS.miss.every);
  }

  private answer(what: string): Response {
    const now = Date.now();
    if (what === '/found') this.guard.found();
    else if (!(what === '/create' ? this.guard.create(now) : what === '/film' ? this.guard.film(now) : this.guard.join(now))) return json({ error: 'slow' }, 429);
    return json({ ok: true });
  }
}

/** Archivi del gioco, raggiungibili solo da questo server: un oggetto per le statistiche e uno, `films`, per i film condivisi. */
export class StatsObject {
  private stats: StatsStore | null = null;
  private ranked: RankStore | null = null;
  private films: FilmStore | null = null;

  constructor(private readonly state: State) {}

  private get store(): StatsStore {
    return (this.stats ??= new StatsStore(this.state.storage.sql));
  }

  private get ranks(): RankStore {
    return (this.ranked ??= new RankStore(this.state.storage.sql, Date.now()));
  }

  private async film(req: Request, what: string, now: number): Promise<Response> {
    const store = (this.films ??= new FilmStore(this.state.storage.sql));
    if (req.method === 'POST') {
      const packed = new Uint8Array(await req.arrayBuffer());
      if (packed.length > MAX_PACKED) return json({ error: 'size' }, 413);
      // Quelli della stanza li ha scritti questo server; gli altri arrivano da fuori e vanno riletti per intero.
      if (what === 'solo' && (await unpackFilm(packed))?.source !== 'solo') return json({ error: 'bad' }, 400);
      const id = newCode(FILM_CODE_LENGTH);
      return store.put(id, packed, now) ? json({ id }) : json({ error: 'busy' }, 503);
    }
    const data = store.get(what, now);
    if (!data) return json({ error: 'missing' }, 404);
    return new Response(data as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=86400' } });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    if (url.pathname.startsWith('/film/')) return this.film(req, url.pathname.slice('/film/'.length), now);
    if (url.pathname === '/panel') return json({ ...this.store.panel(Number(url.searchParams.get('since')), now), ranked: this.ranks.players() });
    if (url.pathname === '/now') return json(this.store.live(now));
    let m: unknown;
    try {
      m = await req.json();
    } catch {
      return json({ error: 'bad' }, 400);
    }
    switch (url.pathname) {
      case '/live':
        return this.store.ping(m, now) ? json({ ok: true }) : json({ error: 'bad' }, 400);
      case '/match':
        return this.store.solo(m, now) ? json({ ok: true }) : json({ error: 'bad' }, 400);
      case '/ranks':
        return json(await this.ranks.read((m as { key: string | null }).key, now));
      case '/rank-leave':
        await this.ranks.leave((m as { key: string }).key, now);
        return json({ ok: true });
      case '/ranked':
        await this.ranks.add(m as RankResult[], now);
        return json({ ok: true });
      case '/hide': {
        const h = m as { n?: unknown; hidden?: unknown } | null;
        if (!Number.isSafeInteger(h?.n) || typeof h?.hidden !== 'boolean') return json({ error: 'bad' }, 400);
        this.ranks.hide(h.n as number, h.hidden);
        return json({ ok: true });
      }
      case '/room': {
        const r = m as { id: string; place: LivePlace; people: number };
        this.store.seen(`r-${r.id}`, r.place, r.people, now);
        return json({ ok: true });
      }
      case '/ended': {
        const r = m as { id: string; stats: MatchStats };
        this.store.add(`r-${r.id}`, r.stats, now);
        return json({ ok: true });
      }
    }
    return json({ error: 'not-found' }, 404);
  }
}

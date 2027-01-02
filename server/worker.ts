import { CODE_ALPHABET, CODE_LENGTH, CODE_RE, NET, RANK_KEY_RE, type ErrorCode } from '../src/net/protocol';
import type { MatchStats } from '../src/sim/matchStats';
import { versionIn } from '../src/game/version';
import { MAX_PACKED, packFilm, unpackFilm, type Film } from '../src/film/film';
import { FILM_CODE_LENGTH, FILM_RE, FilmStore, SOLO_MAX } from './films';
import { ASKS, Guard, LIMITS, Limiter, guardKey, sameSite, type Ask, type GuardLog, type Pass } from './guard';
import { Matchmaker, type OpenRoom } from './matchmaker';
import { RankStore, type RankResult } from './ranks';
import { Room, type Conn, type SavedRoom } from './room';
import { LIVE, StatsStore, allowed, type LivePlace, type Sql } from './stats';

// Tipi minimi di Cloudflare Workers: evitano una dipendenza in più.
export interface Stub {
  fetch(req: Request | string, init?: RequestInit): Promise<Response>;
}
interface Objects {
  idFromName(name: string): unknown;
  get(id: unknown): Stub;
}
export interface Env {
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

/**
 * Manda una notizia a un altro oggetto senza aspettare. La risposta va letta anche se non serve: finché resta in sospeso,
 * per Cloudflare l'altro oggetto è ancora al lavoro e non va mai a riposo.
 */
function notify(to: Stub, url: string, body: string, what: string): void {
  to.fetch(url, { method: 'POST', body }).then((r) => r.text()).catch((e) => console.error(what, e));
}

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
  if (what === 'match' && !(await ask(req, env, 'match'))) return json({ error: 'slow' }, 429);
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
  if (Number(req.headers.get('content-length') ?? Infinity) > SOLO_MAX) return json({ error: 'size' }, 413);
  if (!(await ask(req, env, 'film'))) return json({ error: 'slow' }, 429);
  const reply = await films(env).fetch('https://films/film/solo', { method: 'POST', body: await req.arrayBuffer() });
  // La copia su GitHub Pages sta su un altro indirizzo e deve poter leggere il codice.
  const out = new Response(reply.body, reply);
  out.headers.set('access-control-allow-origin', origin!);
  return out;
}

/** Classifiche: si leggono, o se ne esce. I risultati li mandano solo le stanze. */
async function ranksApi(req: Request, url: URL, env: Env, what: string | undefined): Promise<Response> {
  if (req.method !== 'POST' || (what !== undefined && what !== 'leave')) return json({ error: 'not-found' }, 404);
  if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
  // Nel corpo c'è al massimo la chiave: uno enorme riempirebbe la memoria, uno senza misura non si legge.
  const size = Number(req.headers.get('content-length') ?? 0);
  if (size > 100) return json({ error: 'size' }, 413);
  const body = size ? await req.text() : '';
  const key = RANK_KEY_RE.test(body) ? body : null;
  if (what === 'leave' && !key) return json({ error: 'bad' }, 400);
  if (!(await ask(req, env, 'ranks'))) return json({ error: 'slow' }, 429);
  return stats(env).fetch(`https://stats/${what ? 'rank-leave' : 'ranks'}`, { method: 'POST', body: JSON.stringify({ key }) });
}

const random32 = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

function newCode(length: number = CODE_LENGTH): string {
  let s = '';
  for (let i = 0; i < length; i++) s += CODE_ALPHABET[random32() % CODE_ALPHABET.length];
  return s;
}

/** Crea una stanza con un codice nuovo; null se non ci riesce. */
async function newRoom(env: Env, open = false): Promise<string | null> {
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`https://room/create/${code}${open ? '?open' : ''}`);
    await r.text();
    if (r.ok) return code;
  }
  return null;
}

/**
 * Chi tiene l'elenco delle stanze pubbliche: uno solo, o due sconosciuti non si troverebbero. È un GuardObject con un
 * nome che nessun indirizzo può avere: una classe in più conterebbe in ogni anteprima, e Cloudflare ne concede 100 in tutto.
 */
const matches = (env: Env): Stub => env.GUARDS.get(env.GUARDS.idFromName('partite pubbliche'));

/** Vale per tutte le richieste servite da questo processo: in emergenza i conti stanno qui. */
const limiter = new Limiter();

/** Una partita pubblica. Ogni pubblicazione riavvia l'elenco, e chi cerca proprio allora riceve un errore: si chiede una seconda volta. */
async function findPublic(env: Env): Promise<Response> {
  for (let i = 0; i < 2; i++) {
    try {
      return await matches(env).fetch('https://matches/find');
    } catch (e) {
      console.error('partite pubbliche', e);
    }
  }
  return json({ error: 'busy' }, 503);
}

/** Chiede ai conti di chi si collega se può. */
function enter(req: Request, env: Env, what: Ask): Promise<Pass> {
  const key = guardKey(req.headers.get('cf-connecting-ip'));
  const call = async (path: string): Promise<Response> => env.GUARDS.get(env.GUARDS.idFromName(key)).fetch(`https://guard/${path}`);
  return limiter.ask({ ask: call, found: (ticket) => call(`found?ticket=${ticket}`) }, key, what);
}

const ask = async (req: Request, env: Env, what: Ask): Promise<boolean> => (await enter(req, env, what)).ok;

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
    if (parts[1] === 'public') {
      if (req.method !== 'POST') return json({ error: 'method' }, 405);
      if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
      if (!(await ask(req, env, 'find'))) return json({ error: 'slow' }, 429);
      return findPublic(env);
    }
    if (parts[1] === 'ranks') return ranksApi(req, url, env, parts[2]);
    if (parts[1] !== 'rooms') return json({ error: 'not-found' }, 404);

    if (parts.length === 2) {
      if (req.method !== 'POST') return json({ error: 'method' }, 405);
      if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
      if (!(await ask(req, env, 'create'))) return json({ error: 'slow' }, 429);
      const code = await newRoom(env);
      return code ? json({ code }) : json({ error: 'busy' }, 503);
    }
    const code = parts[2].toUpperCase();
    if (!CODE_RE.test(code)) return json({ error: 'missing' }, 404);
    const film = parts[3] === 'film' && req.method === 'POST';
    const socket = parts[3] === 'ws' && req.headers.get('upgrade')?.toLowerCase() === 'websocket';
    if (!film && !socket) return json({ error: 'not-found' }, 404);
    // Solo dal proprio sito.
    if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
    // Anche chi chiede il film prova un codice: conta come un ingresso.
    const pass = await enter(req, env, 'join');
    if (!pass.ok) return film ? json({ error: 'slow' }, 429) : refuseSocket('slow');
    const room = env.ROOMS.get(env.ROOMS.idFromName(code));
    const r = await (film ? room.fetch('https://room/film', { method: 'POST' }) : room.fetch(req));
    if (r.status === 404) return film ? r : refuseSocket('missing');
    ctx.waitUntil(pass.found().catch((e) => console.error('limiti', e)));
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
  /** Lo stesso per la ricerca delle partite pubbliche. */
  private offered = '';
  private offeredAt = 0;
  /** Ultimo salvataggio (ms). */
  private savedAt = 0;

  constructor(private readonly state: State, private readonly env: Env) {
    void state.blockConcurrencyWhile(async () => {
      const saved = await state.storage.get<SavedRoom>('room');
      if (saved) this.room = this.make(saved.code, saved);
    });
  }

  private make(code: string, saved?: SavedRoom, open = false): Room {
    return new Room(code, {
      random32,
      token: () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''),
      changed: () => this.persist(),
      ended: (s, ranks) => {
        if (ranks.length) this.tell('ranked', JSON.stringify(ranks));
        if (s) void this.tellMatch(s);
        void this.holdFilm();
      },
    }, Date.now(), saved, open);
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

  /** Una stanza pubblica che aspetta si fa trovare. Lo ripete: chi tiene l'elenco lo perde dopo 10 secondi di silenzio. */
  private offer(): void {
    const room = this.room;
    if (!room?.open) return;
    const now = Date.now();
    const w = room.waitingFor;
    // Il primo sta ancora entrando: dire «vuota» la toglierebbe dall'elenco, e chi cerca adesso finirebbe altrove.
    if (!w && !this.offered) return;
    const msg = JSON.stringify({ code: room.code, ...(w ?? { people: 0, free: 0, until: 0 }) } satisfies OpenRoom);
    if (msg === this.offered && (!w || now - this.offeredAt < 4000)) return;
    this.offered = msg;
    this.offeredAt = now;
    notify(matches(this.env), 'https://matches/tell', msg, 'partite pubbliche');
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
    notify(stats(this.env), `https://stats/${what}`, body, 'statistiche');
  }

  private persist(): void {
    if (!this.room) return;
    this.savedAt = Date.now();
    void this.state.storage.put('room', this.room.save());
  }

  /**
   * Ogni tanto salva che la stanza è ancora in uso. In una partita lunga non cambia nient'altro: dopo un riavvio
   * l'allarme, se suona prima che qualcuno si ricolleghi, la crederebbe abbandonata e la cancellerebbe.
   */
  private stillUsed(): void {
    if (this.sockets.size && Date.now() - this.savedAt > NET.roomIdle * 250) this.persist();
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.hostname === 'room' && url.pathname.startsWith('/create/')) {
      if (this.room) return json({ error: 'exists' }, 409);
      this.room = this.make(url.pathname.slice('/create/'.length), undefined, url.searchParams.has('open'));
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
    const ip = req.headers.get('cf-connecting-ip');
    this.room.attach(conn, Date.now(), ip ? guardKey(ip) : '');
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

  /**
   * A partita pubblica finita escono tutti, e dopo pochi secondi Cloudflare svuota la memoria: il film resta nella stanza,
   * per chi guarda ancora i risultati, finché la stanza non viene cancellata.
   */
  private async holdFilm(): Promise<void> {
    if (!this.room?.open || !this.room.film) return;
    try {
      const packed = await packFilm(this.room.film);
      if (packed) await this.state.storage.put('film', packed);
    } catch (e) {
      console.error('film', e);
    }
  }

  /** Codice dell'ultimo film conservato: chi lo chiede dopo riceve lo stesso. `null`: nella memoria non c'è più, è quello messo da parte. */
  private kept: { film: object | null; id: Promise<string | null> } | null = null;

  /** Conserva l'ultima partita della stanza, perché qualcuno vuole rivederla o condividerla. */
  private async keepFilm(): Promise<Response> {
    const film = this.room?.film ?? null;
    if (this.kept?.film !== film) {
      const held = film ? null : await this.state.storage.get<Uint8Array>('film');
      if (!film && !held) return json({ error: 'missing' }, 404);
      // Mentre si leggeva può averlo chiesto un altro.
      if (this.kept?.film !== film) this.kept = { film, id: this.store(film, held ?? null) };
    }
    const id = await this.kept!.id;
    if (id) return json({ id });
    this.kept = null;
    return json({ error: 'busy' }, 503);
  }

  private async store(film: Film | null, held: Uint8Array | null): Promise<string | null> {
    try {
      const known = this.room?.open ? await this.state.storage.get<string>('filmId') : undefined;
      if (known) return known;
      const packed = held ?? (film && await packFilm(film));
      if (!packed) return null;
      const r = await films(this.env).fetch('https://films/film/room', { method: 'POST', body: packed as Uint8Array<ArrayBuffer> });
      if (!r.ok) return null;
      const { id } = (await r.json()) as { id: string };
      // Una stanza pubblica gioca una partita sola: anche a memoria svuotata il codice resta lo stesso.
      if (this.room?.open) await this.state.storage.put('filmId', id);
      return id;
    } catch (e) {
      console.error('film', e);
      return null;
    }
  }

  /** Ciclo veloce in partita, lento in lobby, spento a stanza vuota. */
  private schedule(): void {
    this.tellPeople();
    this.offer();
    this.stillUsed();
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

  /** Serve a uno solo di questi oggetti (vedi `matches`). */
  private readonly matches: PublicMatches;

  constructor(private readonly state: State, env: Env) {
    this.matches = new PublicMatches(env);
    void state.blockConcurrencyWhile(async () => {
      const saved = await state.storage.get<GuardLog>('log');
      this.guard = new Guard(saved);
      this.waking = !!saved;
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.hostname === 'matches') return this.matches.fetch(req);
    const res = this.answer(url);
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

  private answer({ pathname, searchParams }: URL): Response {
    if (pathname === '/found') {
      this.guard.found(Number(searchParams.get('ticket')));
      return json({ ok: true });
    }
    const done = this.guard[ASKS.find((a) => pathname === `/${a}`) ?? 'join'](Date.now());
    if (done === false || done === null) return json({ error: 'slow' }, 429);
    return json({ ok: true, ...(done !== true && { ticket: done }) });
  }
}

/** L'elenco delle stanze pubbliche, e chi ne apre una quando serve. */
class PublicMatches {
  private readonly list = new Matchmaker();
  /** Una ricerca alla volta: due persone insieme non devono creare due stanze. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly env: Env) {}

  private async find(): Promise<Response> {
    const found = this.list.find(Date.now());
    if (found) return json({ code: found });
    const code = await newRoom(this.env, true);
    if (!code) return json({ error: 'busy' }, 503);
    this.list.opened(code, Date.now());
    return json({ code });
  }

  async fetch(req: Request): Promise<Response> {
    if (new URL(req.url).pathname === '/tell') {
      this.list.tell((await req.json()) as OpenRoom);
      return json({ ok: true });
    }
    const r = this.queue.then(() => this.find());
    this.queue = r.catch(() => undefined);
    return r;
  }
}

/** Archivi del gioco, raggiungibili solo da questo server: un oggetto per le statistiche e uno, `films`, per i film condivisi. */
export class StatsObject {
  private stats: StatsStore | null = null;
  private ranked: RankStore | null = null;
  private films: FilmStore | null = null;
  /** I film da soli si rileggono uno alla volta: aperti tutti insieme, in un momento di punta riempirebbero i 128 MB dell'oggetto. */
  private checking: Promise<unknown> = Promise.resolve();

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
      if (what !== 'solo') return this.keep(store, req, false);
      const r = this.checking.then(() => this.keep(store, req, true));
      this.checking = r.catch(() => undefined);
      return r;
    }
    const data = store.get(what, now);
    if (!data) return json({ error: 'missing' }, 404);
    return new Response(data as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=86400' } });
  }

  private async keep(store: FilmStore, req: Request, solo: boolean): Promise<Response> {
    const packed = new Uint8Array(await req.arrayBuffer());
    if (packed.length > (solo ? SOLO_MAX : MAX_PACKED)) return json({ error: 'size' }, 413);
    // Quelli della stanza li ha scritti questo server; gli altri arrivano da fuori e vanno riletti per intero.
    if (solo && (await unpackFilm(packed))?.source !== 'solo') return json({ error: 'bad' }, 400);
    const id = newCode(FILM_CODE_LENGTH);
    return store.put(id, packed, Date.now(), solo) ? json({ id }) : json({ error: 'busy' }, 503);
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

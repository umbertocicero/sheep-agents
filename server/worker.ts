import { CODE_ALPHABET, CODE_LENGTH, CODE_RE, NET, RANK_KEY_RE, type ErrorCode } from '../src/net/protocol';
import type { MatchStats } from '../src/sim/matchStats';
import { versionIn } from '../src/game/version';
import { Guard, LIMITS, guardKey, sameSite, type GuardLog } from './guard';
import { Matchmaker, type OpenRoom } from './matchmaker';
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

/** Classifiche: si leggono, o se ne esce. I risultati li mandano solo le stanze. */
async function ranksApi(req: Request, env: Env, what: string | undefined): Promise<Response> {
  if (req.method !== 'POST' || (what !== undefined && what !== 'leave')) return json({ error: 'not-found' }, 404);
  const body = await req.text();
  const key = RANK_KEY_RE.test(body) ? body : null;
  if (what === 'leave' && !key) return json({ error: 'bad' }, 400);
  return stats(env).fetch(`https://stats/${what ? 'rank-leave' : 'ranks'}`, { method: 'POST', body: JSON.stringify({ key }) });
}

const random32 = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

function newCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[random32() % CODE_ALPHABET.length];
  return s;
}

/** Crea una stanza con un codice nuovo; null se non ci riesce. */
async function newRoom(env: Env, open = false): Promise<string | null> {
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`https://room/create/${code}${open ? '?open' : ''}`);
    if (r.ok) return code;
  }
  return null;
}

/**
 * Chi tiene l'elenco delle stanze pubbliche: uno solo, o due sconosciuti non si troverebbero. È un GuardObject con un
 * nome che nessun indirizzo può avere: una classe in più conterebbe in ogni anteprima, e Cloudflare ne concede 100 in tutto.
 */
const matches = (env: Env): Stub => env.GUARDS.get(env.GUARDS.idFromName('partite pubbliche'));

/** Chiede ai conti di chi si collega se può. Se non rispondono si gioca lo stesso. */
async function ask(req: Request, env: Env, what: 'create' | 'join' | 'found' | 'find'): Promise<boolean> {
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
    if (parts[0] !== 'api') return env.ASSETS.fetch(req);
    if (parts[1] === 'health') return json({ ok: true, rooms: true });
    if (parts[1] === 'stats') return statsApi(req, url, env, parts[2]);
    if (parts[1] === 'public') {
      if (req.method !== 'POST') return json({ error: 'method' }, 405);
      if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
      if (!(await ask(req, env, 'find'))) return json({ error: 'slow' }, 429);
      return matches(env).fetch('https://matches/find');
    }
    if (parts[1] === 'ranks') return ranksApi(req, env, parts[2]);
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
    if (parts[3] !== 'ws' || req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'not-found' }, 404);
    // Solo dal proprio sito.
    if (!sameSite(req.headers.get('origin'), url.host)) return json({ error: 'origin' }, 403);
    if (!(await ask(req, env, 'join'))) return refuseSocket('slow');
    const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
    if (r.status === 404) return refuseSocket('missing');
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
  /** Lo stesso per la ricerca delle partite pubbliche. */
  private offered = '';
  private offeredAt = 0;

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
    matches(this.env).fetch('https://matches/tell', { method: 'POST', body: msg }).catch((e) => console.error('partite pubbliche', e));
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
      this.room = this.make(url.pathname.slice('/create/'.length), undefined, url.searchParams.has('open'));
      await this.state.storage.put('room', this.room.save());
      await this.state.storage.setAlarm(Date.now() + NET.roomIdle * 1000);
      return json({ ok: true });
    }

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

  /** Ciclo veloce in partita, lento in lobby, spento a stanza vuota. */
  private schedule(): void {
    this.tellPeople();
    this.offer();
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
    const { hostname, pathname } = new URL(req.url);
    if (hostname === 'matches') return this.matches.fetch(req);
    const res = this.answer(pathname);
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
    if (what === '/found') this.guard.found();
    else if (!this.guard[what === '/create' ? 'create' : what === '/find' ? 'find' : 'join'](Date.now())) return json({ error: 'slow' }, 429);
    return json({ ok: true });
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

/** Statistiche di tutto il gioco: un solo oggetto, raggiungibile solo da questo server. */
export class StatsObject {
  private readonly store: StatsStore;
  private readonly ranks: RankStore;

  constructor(state: State) {
    this.store = new StatsStore(state.storage.sql);
    this.ranks = new RankStore(state.storage.sql, Date.now());
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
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

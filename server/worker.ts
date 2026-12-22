import { CODE_ALPHABET, CODE_LENGTH, CODE_RE, NET } from '../src/net/protocol';
import { Room, type Conn, type SavedRoom } from './room';

// Tipi minimi di Cloudflare Workers: evitano una dipendenza in più.
interface Stub {
  fetch(req: Request | string, init?: RequestInit): Promise<Response>;
}
interface Env {
  ROOMS: { idFromName(name: string): unknown; get(id: unknown): Stub };
  ASSETS: { fetch(req: Request): Promise<Response> };
}
interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  deleteAll(): Promise<void>;
  setAlarm(at: number): Promise<void>;
}
interface State {
  storage: Storage;
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}
type ServerSocket = WebSocket & { accept(): void };
declare const WebSocketPair: new () => { 0: WebSocket; 1: ServerSocket };

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const random32 = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

function newCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[random32() % CODE_ALPHABET.length];
  return s;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'r') {
      const code = (parts[1] ?? '').toUpperCase();
      return Response.redirect(`${url.origin}/${CODE_RE.test(code) ? `?r=${code}` : ''}`, 302);
    }
    if (parts[0] !== 'api') return env.ASSETS.fetch(req);
    if (parts[1] === 'health') return json({ ok: true, rooms: true });
    if (parts[1] !== 'rooms') return json({ error: 'not-found' }, 404);

    if (parts.length === 2) {
      if (req.method !== 'POST') return json({ error: 'method' }, 405);
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`https://room/create/${code}`);
        if (r.ok) return json({ code });
      }
      return json({ error: 'busy' }, 503);
    }
    const code = parts[2].toUpperCase();
    if (!CODE_RE.test(code)) return json({ error: 'missing' }, 404);
    if (parts[3] !== 'ws' || req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'not-found' }, 404);
    // Solo dal proprio sito.
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) return json({ error: 'origin' }, 403);
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
  },
};

/** Una stanza = un Durable Object. */
export class RoomObject {
  private room: Room | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private period = 0;
  private readonly sockets = new Set<Conn>();

  constructor(private readonly state: State) {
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
    }, Date.now(), saved);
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

    const pair = new WebSocketPair();
    const ws = pair[1];
    ws.accept();
    const reply = new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    if (!this.room) {
      ws.send(JSON.stringify({ t: 'error', code: 'missing' }));
      ws.close(4004, 'missing');
      return reply;
    }
    const conn: Conn = {
      send: (d) => ws.send(d),
      close: (c, r) => {
        try {
          ws.close(c, r);
        } catch {
          /* già chiuso */
        }
      },
    };
    this.sockets.add(conn);
    const gone = (): void => {
      if (!this.sockets.delete(conn)) return;
      this.room?.detach(conn, Date.now());
      this.schedule();
    };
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

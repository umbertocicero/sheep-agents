import { env, exports } from 'cloudflare:workers';
import worker, { type Env, type Stub } from '../../server/worker';
import type { RoomInfo, ServerMessage } from '../../src/net/protocol';

const SITE = 'https://pecore.test';
type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;
type Socket = WebSocket & { accept(): void };

export const room = (code: string): Stub => env.ROOMS.get(env.ROOMS.idFromName(code));
export const guard = (ip: string): Stub => env.GUARDS.get(env.GUARDS.idFromName(ip));
export const matchmaker = (): Stub => guard('partite pubbliche');
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function until<T>(what: string, get: () => T | undefined | null | false, ms = 10_000): Promise<T> {
  for (const end = performance.now() + ms; ;) {
    const v = get();
    if (v) return v;
    if (performance.now() > end) throw new Error(`Mai successo: ${what}`);
    await sleep(20);
  }
}

/** Una richiesta al server vero, come arriva dal gioco. `over` cambia l'ambiente, per fingere un guasto: allora la si fa passare da qui. */
export async function ask(path: string, { ip = '10.0.0.1', method = 'POST', over = undefined as Partial<Env> | undefined, headers = {} as Record<string, string> } = {}): Promise<Response> {
  const req = new Request(SITE + path, { method, headers: { origin: SITE, 'cf-connecting-ip': ip, ...headers } });
  if (!over) return exports.default.fetch(req);
  return worker.fetch(req, { ...env, ...over }, { waitUntil: (p) => void p.catch((e) => console.error(e)) });
}

export async function codeFrom(r: Response | Promise<Response>): Promise<string> {
  const res = await r;
  if (!res.ok) throw new Error(`Risposta ${res.status}`);
  return ((await res.json()) as { code: string }).code;
}

/** Un telefono collegato a una stanza. */
export class Phone {
  readonly messages: ServerMessage[] = [];
  snapshots = 0;
  closed = false;
  private constructor(private readonly ws: Socket) {
    ws.addEventListener('message', (e: MessageEvent<unknown>) => {
      if (typeof e.data === 'string') this.messages.push(JSON.parse(e.data) as ServerMessage);
      else this.snapshots++;
    });
    for (const t of ['close', 'error']) ws.addEventListener(t, () => { this.closed = true; });
    ws.accept();
  }

  static async open(code: string, opts: Parameters<typeof ask>[1] = {}): Promise<Phone> {
    const r = await ask(`/api/rooms/${code}/ws`, { ...opts, method: 'GET', headers: { upgrade: 'websocket' } });
    const ws = (r as Response & { webSocket?: Socket }).webSocket;
    if (!ws) throw new Error(`Nessun collegamento: ${r.status}`);
    return new Phone(ws);
  }

  /** Entra, o rientra con il segreto di prima. */
  static async join(code: string, name: string, token?: string, opts: Parameters<typeof ask>[1] = {}): Promise<Phone> {
    const p = await Phone.open(code, opts);
    p.send({ t: 'hello', name, token });
    await until(`${name} entra`, () => p.last('joined') && p.last('room'));
    return p;
  }

  send(m: object): void {
    this.ws.send(JSON.stringify(m));
  }
  close(): void {
    this.ws.close(1000, '');
  }
  last<T extends ServerMessage['t']>(t: T): Of<T> | undefined {
    return this.messages.filter((m): m is Of<T> => m.t === t).at(-1);
  }
  get room(): RoomInfo {
    return this.last('room')!;
  }
  get token(): string {
    return this.last('joined')!.token;
  }
  get names(): string[] {
    return this.room.players.filter((p) => p.bot === undefined).map((p) => p.name);
  }
}

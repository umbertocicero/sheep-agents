import { decodeSnapshot, type ClientMessage, type ServerMessage, type Snapshot } from './protocol';

export interface RoomHandlers {
  message(m: ServerMessage): void;
  snapshot(s: Snapshot): void;
  /** Vero quando è collegato, falso mentre riprova. */
  link(up: boolean): void;
}

const tokenKey = (code: string): string => `sheep-room-${code}`;

function readToken(code: string): string | undefined {
  try {
    return localStorage.getItem(tokenKey(code)) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeToken(code: string, token: string | null): void {
  try {
    if (token) localStorage.setItem(tokenKey(code), token);
    else localStorage.removeItem(tokenKey(code));
  } catch {
    /* navigazione privata: si gioca comunque, senza riconnessione */
  }
}

/** Il server delle stanze è disponibile su questo sito? */
export async function roomsAvailable(): Promise<boolean> {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    return r.ok && ((await r.json()) as { rooms?: boolean }).rooms === true;
  } catch {
    return false;
  }
}

export async function createRoom(): Promise<string> {
  const r = await fetch('/api/rooms', { method: 'POST' });
  if (!r.ok) throw new Error('Il server non ha creato la stanza');
  return ((await r.json()) as { code: string }).code;
}

/** Collegamento a una stanza, con riconnessione automatica. */
export class RoomClient {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private probeTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly keepAlive: ReturnType<typeof setInterval>;

  constructor(readonly code: string, private readonly name: string, private readonly h: RoomHandlers) {
    this.keepAlive = setInterval(() => this.send({ t: 'ping' }), 15000);
    this.open();
  }

  private open(): void {
    clearTimeout(this.retryTimer);
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/${this.code}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'hello', name: this.name, token: readToken(this.code) } satisfies ClientMessage));
    };
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (this.ws !== ws) return;
      clearTimeout(this.probeTimer);
      this.probeTimer = undefined;
      if (typeof e.data !== 'string') {
        const s = decodeSnapshot(e.data);
        if (s) this.h.snapshot(s);
        return;
      }
      const m = JSON.parse(e.data) as ServerMessage;
      if (m.t === 'joined') {
        writeToken(this.code, m.token);
        this.retry = 0;
        this.h.link(true);
      } else if (m.t === 'error') this.stop();
      this.h.message(m);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.lost();
    };
  }

  private lost(): void {
    this.ws = null;
    clearTimeout(this.probeTimer);
    this.probeTimer = undefined;
    if (this.closed) return;
    this.h.link(false);
    this.retryTimer = setTimeout(() => this.open(), Math.min(5000, 300 * 2 ** this.retry++));
  }

  /** Al ritorno dallo sfondo iOS può lasciare un collegamento morto: lo verifica. */
  check(): void {
    if (this.closed) return;
    const ws = this.ws;
    if (!ws) {
      this.retry = 0;
      this.open();
      return;
    }
    if (ws.readyState !== WebSocket.OPEN || this.probeTimer) return;
    this.send({ t: 'ping' });
    this.probeTimer = setTimeout(() => {
      if (this.ws !== ws) return;
      this.lost();
      ws.close();
    }, 2500);
  }

  send(m: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** Esce per scelta: il posto si libera subito. */
  leave(): void {
    this.send({ t: 'leave' });
    writeToken(this.code, null);
    this.stop();
  }

  private stop(): void {
    this.closed = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.probeTimer);
    clearInterval(this.keepAlive);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}

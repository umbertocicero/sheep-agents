import { rankKey } from './rankings';
import { consent } from './telemetry';
import { NET, decodeSnapshot, type ClientMessage, type ServerMessage, type Snapshot } from './protocol';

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

/** Quanto aspettare una risposta: al ritorno dallo sfondo, durante il gioco, aprendo il collegamento (ms). */
const WAKE_WAIT = 2500;
const PING_WAIT = 5000;
const OPEN_WAIT = 8000;

/** Il server delle stanze è disponibile su questo sito? */
export async function roomsAvailable(): Promise<boolean> {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    return r.ok && ((await r.json()) as { rooms?: boolean }).rooms === true;
  } catch {
    return false;
  }
}

export const createRoom = (): Promise<string> => askCode('/api/rooms');

/** Una partita pubblica con un posto libero, o una nuova. */
export const findPublic = (): Promise<string> => askCode('/api/public');

async function askCode(url: string): Promise<string> {
  const r = await fetch(url, { method: 'POST' });
  if (r.status === 429) throw new Error('slow');
  if (!r.ok) throw new Error('Il server non ha dato una stanza');
  return ((await r.json()) as { code: string }).code;
}

/** Collegamento a una stanza, con riconnessione automatica. */
export class RoomClient {
  private ws: WebSocket | null = null;
  private closed = false;
  /** È già entrato: chi rientra ha un posto che lo aspetta. */
  private joined = false;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private probeTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly keepAlive: ReturnType<typeof setInterval>;

  constructor(readonly code: string, private readonly name: string, private readonly h: RoomHandlers) {
    this.keepAlive = setInterval(() => this.probe(PING_WAIT), NET.ping * 1000);
    this.open();
  }

  private open(): void {
    clearTimeout(this.retryTimer);
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/${this.code}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.expect(ws, OPEN_WAIT);
    ws.onopen = () => {
      ws.send(JSON.stringify({ t: 'hello', name: this.name, token: readToken(this.code), stats: consent() === true, rank: rankKey() ?? undefined } satisfies ClientMessage));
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
        this.joined = true;
        this.h.link(true);
      } else if (m.t === 'error') {
        // Se la rete cade a tutta una scuola, i rientri arrivano insieme e per un attimo sembrano codici provati a caso:
        // il server chiude e si riprova, o si perderebbe la partita.
        if (m.code === 'slow' && this.joined) return;
        this.stop();
      }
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
    clearTimeout(this.probeTimer);
    this.probeTimer = undefined;
    this.probe(WAKE_WAIT);
  }

  /** Chiede un segno di vita al server. */
  private probe(wait: number): void {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN) return;
    this.send({ t: 'ping' });
    if (!this.probeTimer) this.expect(ws, wait);
  }

  /** Se non arriva niente in tempo il collegamento è morto, anche se risulta aperto: se ne apre un altro. */
  private expect(ws: WebSocket, wait: number): void {
    clearTimeout(this.probeTimer);
    this.probeTimer = setTimeout(() => {
      if (this.ws !== ws) return;
      this.lost();
      ws.close();
    }, wait);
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

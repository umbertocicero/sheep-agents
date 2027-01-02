import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomClient } from '../src/net/client';

/** Il collegamento del browser, guidato dal test. */
class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  binaryType = '';
  sent: { t: string; token?: string }[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  send(d: string): void {
    this.sent.push(JSON.parse(d));
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  say(m: object): void {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

const last = (): FakeSocket => FakeSocket.all.at(-1)!;
const count = (): number => FakeSocket.all.length;

describe('collegamento alla stanza dal telefono', () => {
  let links: boolean[];
  let got: string[];
  let client: RoomClient;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    const store = new Map<string, string>();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('location', { protocol: 'https:', host: 'gioco.test' });
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    links = [];
    got = [];
    client = new RoomClient('ABCDE', 'Anna', { message: (m) => got.push(m.t), snapshot: () => undefined, link: (up) => links.push(up) });
  });
  afterEach(() => {
    client.leave();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const join = (): void => {
    last().open();
    last().say({ t: 'joined', token: 'segreto' });
  };

  it('si presenta, e al rientro mostra il gettone che gli ridà la sua pecora', () => {
    expect(last().url).toBe('wss://gioco.test/api/rooms/ABCDE/ws');
    join();
    expect(last().sent[0]).toMatchObject({ t: 'hello', name: 'Anna' });
    expect(last().sent[0].token).toBeUndefined();
    last().close();
    expect(links).toEqual([true, false]);
    vi.advanceTimersByTime(300);
    expect(count()).toBe(2);
    join();
    expect(last().sent[0]).toMatchObject({ t: 'hello', token: 'segreto' });
    expect(links).toEqual([true, false, true]);
  });

  it('senza rete riprova sempre più di rado, ma mai oltre 5 s', () => {
    join();
    const waits: number[] = [];
    last().close();
    for (let i = 0; i < 8; i++) {
      const before = count();
      let ms = 0;
      while (count() === before && ms < 20_000) {
        vi.advanceTimersByTime(100);
        ms += 100;
      }
      waits.push(ms);
      last().close();
    }
    expect(waits).toEqual([300, 600, 1200, 2400, 4800, 5000, 5000, 5000]);
  });

  it('tornata la rete, l\'attesa riparte da capo', () => {
    join();
    for (const ms of [300, 600, 1200]) {
      last().close();
      vi.advanceTimersByTime(ms);
    }
    expect(count()).toBe(4);
    join();
    last().close();
    vi.advanceTimersByTime(300);
    expect(count()).toBe(5);
  });

  it('un collegamento aperto ma muto viene sostituito entro pochi secondi', () => {
    join();
    const dead = last();
    vi.advanceTimersByTime(8000);
    expect(links).toEqual([true, false]);
    expect(dead.readyState).toBe(3);
    expect(count()).toBe(2);
    // Ciò che arriva ancora dal vecchio non conta.
    dead.say({ t: 'joined', token: 'altro' });
    expect(links).toEqual([true, false]);
  });

  it('una rete lenta ma viva non fa cadere nessuno', () => {
    join();
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(4000);
      last().say({ t: 'pong' });
    }
    expect(count()).toBe(1);
    expect(links).toEqual([true]);
  });

  it('se il server non risponde all\'apertura si riprova', () => {
    vi.advanceTimersByTime(8000 + 300);
    expect(count()).toBe(2);
  });

  it('di ritorno dallo sfondo controlla subito, e senza collegamento non aspetta', () => {
    join();
    client.check();
    expect(last().sent.at(-1)).toEqual({ t: 'ping' });
    vi.advanceTimersByTime(2500 + 300);
    expect(count()).toBe(2);
    last().close();
    client.check();
    expect(count()).toBe(3);
  });

  it('chi rientra con troppi altri dalla stessa rete riprova, chi entra la prima volta no', () => {
    join();
    last().close();
    vi.advanceTimersByTime(300);
    last().open();
    last().say({ t: 'error', code: 'slow' });
    last().close();
    expect(got).not.toContain('error');
    vi.advanceTimersByTime(600);
    expect(count()).toBe(3);
    join();
    expect(links).toEqual([true, false, false, true]);

    const first = new RoomClient('FGHJK', 'Bruno', { message: (m) => got.push(m.t), snapshot: () => undefined, link: () => undefined });
    last().open();
    last().say({ t: 'error', code: 'slow' });
    expect(got).toContain('error');
    vi.advanceTimersByTime(1000);
    expect(count()).toBe(4);
    first.leave();
  });

  it('chi esce, o viene rifiutato dal server, non si ricollega', () => {
    join();
    last().say({ t: 'error', code: 'full' });
    vi.advanceTimersByTime(60_000);
    expect(count()).toBe(1);
    expect(got).toContain('error');
  });
});

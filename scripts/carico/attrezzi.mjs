// Attrezzi delle prove di carico: telefoni finti senza grafica, una rete che si può staccare, misure.
import { createServer, connect } from 'node:net';
import { NET } from './gioco.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const times = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/** Ogni persona arriva da un indirizzo suo, come su Cloudflare: il server locale si fida di ciò che gli diciamo. */
let people = 0;
export const address = () => {
  const n = ++people;
  return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
};

/** Il valore sotto cui sta la quota `q` delle misure. */
export const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))] ?? NaN;
export const spread = (ms) => `metà entro ${Math.round(quantile(ms, 0.5))} ms, 95% entro ${Math.round(quantile(ms, 0.95))} ms, peggiore ${Math.round(Math.max(...ms))} ms`;

/** Aspetta che una cosa diventi vera; falso se non succede in tempo. */
export async function until(ok, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(50)) if (await ok()) return true;
  return !!(await ok());
}

/** Una richiesta al server, con quanto ci ha messo. `status` 0: nessuna risposta. */
export async function ask(base, path, { ip = address(), method = 'POST', body, headers } = {}) {
  const from = performance.now();
  try {
    const r = await fetch(base + path, { method, body, headers: { origin: base, 'cf-connecting-ip': ip, ...headers }, signal: AbortSignal.timeout(30_000) });
    const data = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, ms: performance.now() - from, data, json: () => JSON.parse(new TextDecoder().decode(data)) };
  } catch (e) {
    return { status: 0, ms: performance.now() - from, data: new Uint8Array(), json: () => ({ error: String(e) }) };
  }
}

/** La rete tra telefoni e server. `cut` tronca tutto senza salutare, come quando cade il segnale; `restore` la rimette. */
export async function network(server) {
  const { hostname, port } = new URL(server);
  const open = new Set();
  let up = true;
  const proxy = createServer((phone) => {
    if (!up) return phone.destroy();
    const far = connect(Number(port), hostname);
    const pair = [phone, far];
    open.add(pair);
    const end = () => {
      open.delete(pair);
      phone.destroy();
      far.destroy();
    };
    for (const s of pair) s.setNoDelay(true).on('error', end).on('close', end);
    phone.pipe(far).pipe(phone);
  });
  await new Promise((r) => proxy.listen(0, 'localhost', r));
  return {
    base: `http://localhost:${proxy.address().port}`,
    cut() {
      up = false;
      for (const pair of [...open]) for (const s of pair) s.destroy();
    },
    restore() {
      up = true;
    },
    close() {
      this.cut();
      proxy.close();
    },
  };
}

const phones = new Set();
let beat = 0;
/** Tutti si fanno sentire come il gioco vero: una decina di comandi al secondo in partita, un `ping` ogni 2 secondi. */
const pulse = setInterval(() => {
  beat++;
  for (const p of phones) p.tick(beat);
}, 100);
pulse.unref();

/** Un telefono collegato a una stanza: parla come `src/net/client.ts`, ma non disegna e non sceglie niente. */
export class Phone {
  ws = null;
  token = undefined;
  room = null;
  /** La pecora ricevuta nell'ultimo messaggio `match`. */
  sheep = undefined;
  end = null;
  error = null;
  /** Istantanee arrivate, e istante di gioco della prima e dell'ultima. */
  snaps = [];
  pongs = [];
  #asked = 0;

  constructor(base, code, name, { ip = address(), rank, stats = true } = {}) {
    Object.assign(this, { base, code, name, ip, rank, stats });
    phones.add(this);
  }

  /** Vero se è entrato. `ms`: dal collegamento a quando la stanza lo riconosce. */
  join({ hello = true } = {}) {
    const from = performance.now();
    this.error = null;
    const ws = new WebSocket(`${this.base.replace('http', 'ws')}/api/rooms/${this.code}/ws`, { headers: { origin: this.base, 'cf-connecting-ip': this.ip } });
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    return new Promise((done) => {
      const finish = (ok) => done({ ok, ms: performance.now() - from });
      const late = setTimeout(() => finish(false), 15_000);
      ws.onopen = () => {
        if (!hello) return finish(true);
        this.send({ t: 'hello', name: this.name, token: this.token, stats: this.stats, rank: this.rank });
      };
      ws.onerror = () => {};
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        clearTimeout(late);
        finish(false);
      };
      ws.onmessage = ({ data }) => {
        if (typeof data !== 'string') {
          this.snaps.push({ at: performance.now(), time: new DataView(data).getFloat32(4, true) });
          return;
        }
        const m = JSON.parse(data);
        if (m.t === 'joined') {
          this.token = m.token;
          clearTimeout(late);
          finish(true);
        } else if (m.t === 'room') this.room = m;
        else if (m.t === 'match') this.sheep = m.sheep;
        else if (m.t === 'end') this.end = m;
        else if (m.t === 'error') this.error = m.code;
        else if (m.t === 'pong') this.pongs.push(performance.now() - this.#asked);
      };
    });
  }

  /** Rientra dopo una caduta con le stesse attese di `RoomClient`: se non ci riesce riprova, finché non passano `seconds`. */
  async rejoin(seconds) {
    const from = performance.now();
    for (let tries = 1; ; tries++) {
      const { ok } = await this.join();
      const ms = performance.now() - from;
      if (ok || ms > seconds * 1000 || (this.error && this.error !== 'slow')) return { ok, ms, tries };
      await sleep(Math.min(5000, 300 * 2 ** (tries - 1)));
    }
  }

  send(m) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  tick(n) {
    if (!this.token) return;
    if (n % (NET.ping * 10) === 0) {
      this.#asked = performance.now();
      this.send({ t: 'ping' });
    }
    // Brucano e basta: conta il traffico, e nessuno deve finire la partita per caso.
    if (this.room?.phase === 'playing' && this.sheep != null) this.send({ t: 'cmd', s: n * 3, x: 0, z: 0, f: 2, y: 0, p: 0, a: 0, h: 0, r: this.snaps.at(-1)?.time ?? 0 });
  }

  leave() {
    this.send({ t: 'leave' });
    this.forget();
  }

  /** Non si usa più: se è ancora collegato, sparisce. */
  forget() {
    phones.delete(this);
    this.ws?.close();
    this.ws = null;
  }
}

/** Di quanto va avanti il gioco per ogni secondo vero: 1 se il server tiene il passo. E le istantanee al secondo. */
export function pace(list) {
  const span = list.filter((p) => p.snaps.length > 1).map(({ snaps }) => {
    const [a, b] = [snaps[0], snaps.at(-1)];
    return { speed: (b.time - a.time) / ((b.at - a.at) / 1000), rate: (snaps.length - 1) / ((b.at - a.at) / 1000) };
  });
  return { heard: span.length, speed: Math.min(...span.map((s) => s.speed)), rate: Math.min(...span.map((s) => s.rate)) };
}

/** Cerca una partita pubblica ed entra, riprovando come fa il gioco se intanto il posto è sparito (`onlineUi.ts`). */
export async function play(base, name, options = {}) {
  const ip = options.ip ?? address();
  const from = performance.now();
  let tries = 0;
  let p = null;
  for (; tries < 3; tries++) {
    const r = await ask(base, '/api/public', { ip });
    if (r.status !== 200) return { p: null, status: r.status, ms: performance.now() - from, tries };
    p = new Phone(base, r.json().code, name, { ...options, ip });
    if ((await p.join()).ok) return { p, status: 200, ms: performance.now() - from, tries };
    p.forget();
    if (!['full', 'over', 'missing'].includes(p.error)) break;
  }
  return { p: null, status: p?.error ?? 'perso', ms: performance.now() - from, tries };
}

/** Stanze pubbliche piene, con la partita già cominciata. */
export async function fullRooms(base, count, options = () => ({})) {
  const found = await Promise.all(times(count * NET.maxPlayers, (i) => play(base, `Agente ${i}`, options(i))));
  const list = found.flatMap((f) => f.p ?? []);
  const started = await until(() => list.every((p) => p.snaps.length > 0), 40);
  return { list, ok: started && list.length === found.length };
}

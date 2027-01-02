// Le stanze online viste da fuori, come le vede un telefono, su un server acceso davvero.
// Uso: npm run build && npm run cloudflare                  (accende `wrangler dev`, e a metà lo uccide e lo riaccende)
//      npm run cloudflare -- https://….workers.dev          (su Cloudflare: l'anteprima di un ramo; mai il gioco vero)
// Le prove nei dettagli stanno in tests/cloudflare/: qui c'è ciò che solo un server vero può dire.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';

const given = process.argv[2];
if (given === 'https://sheep-agents.ucicero.workers.dev') {
  console.error('Questo è il gioco vero: la prova va fatta su un’anteprima.');
  process.exit(2);
}
if (!given && !existsSync('dist/index.html')) {
  console.error('Manca dist/: prima serve `npm run build`.');
  process.exit(2);
}
const errors = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  if (!ok) errors.push(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, get, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const v = await get();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Mai successo: ${what}`);
    await sleep(50);
  }
}

const freePort = () => new Promise((done) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});
let server;
let log;
let base = given?.replace(/\/$/, '');
let args;
/** Anche `wrangler` ha i suoi processi figli: si spegne tutto il gruppo, senza dargli il tempo di salutare. */
const kill = () => {
  try {
    if (server) process.kill(-server.pid, 'SIGKILL');
  } catch { /* già spento */ }
  server = undefined;
};
process.on('exit', kill);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
async function start() {
  if (!args) {
    mkdirSync('.wrangler', { recursive: true });
    mkdirSync('prova', { recursive: true });
    const port = await freePort();
    base = `http://localhost:${port}`;
    log = `prova/cloudflare-${port}.log`;
    args = ['--yes', 'wrangler@4', 'dev', '--port', port, '--inspector-port', await freePort(), '--persist-to', mkdtempSync('.wrangler/cloudflare-')];
  }
  const out = createWriteStream(log, { flags: 'a' });
  server = spawn('npx', args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.pipe(out);
  server.stderr.pipe(out);
  await until('il server risponde', () => fetch(`${base}/api/health`).then((r) => r.ok, () => false), 90_000);
}

const post = (path) => fetch(base + path, { method: 'POST', headers: { origin: base } });
async function code(path) {
  const r = await post(path);
  if (!r.ok) throw new Error(`${path}: risposta ${r.status}`);
  return (await r.json()).code;
}
async function join(room, name, token) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/rooms/${room}/ws`, { headers: { origin: base } });
  ws.binaryType = 'arraybuffer';
  const p = { ws, snapshots: 0, closed: false, last: {}, send: (m) => ws.send(JSON.stringify(m)) };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') p.snapshots++;
    else {
      const m = JSON.parse(e.data);
      p.last[m.t] = m;
    }
  };
  ws.onclose = ws.onerror = () => { p.closed = true; };
  ws.onopen = () => p.send({ t: 'hello', name, token });
  // Come il gioco: in silenzio dopo un po' si risulta scollegati.
  const beat = setInterval(() => (p.closed ? clearInterval(beat) : ws.readyState === 1 && p.send({ t: 'ping' })), 2000);
  await until(`${name} entra`, () => {
    if (p.last.error || p.closed) throw new Error(`${name} non entra: ${p.last.error?.code ?? 'collegamento chiuso'}`);
    return p.last.joined && p.last.room;
  });
  return p;
}
/** Come il gioco, che riprova finché la rete non torna. */
const rejoin = (room, name, token) => until(`${name} rientra`, () => join(room, name, token).catch(() => null), 30_000);
const names = (p) => p.last.room.players.map((x) => x.name).join();

try {
  if (!given) await start();
  console.log(base);
  const [x, y] = await Promise.all([code('/api/public'), code('/api/public')]);
  check(x === y, 'due ricerche simultanee trovano la stessa stanza');

  const room = await code('/api/rooms');
  let anna = await join(room, 'Anna');
  let bruno = await join(room, 'Bruno');
  const secret = { anna: anna.last.joined.token, bruno: bruno.last.joined.token };
  const places = () => `${anna.last.room.you},${bruno.last.room.you}`;
  const before = places();
  await until('Anna vede Bruno', () => names(anna) === 'Anna,Bruno');
  anna.send({ t: 'start' });
  await until('la partita comincia', () => anna.snapshots && bruno.snapshots);
  const sheep = bruno.last.match.sheep;
  bruno.ws.close();
  await until('Bruno cade', () => bruno.closed);
  bruno = await rejoin(room, 'Bruno', secret.bruno);
  await until('la partita riprende', () => bruno.snapshots);
  check(bruno.last.match.sheep === sheep, 'chi cade a metà partita riprende la sua pecora');

  if (!given) {
    kill();
    await until('i collegamenti cadono', () => anna.closed && bruno.closed);
    // I telefoni riprovano già mentre il server si riaccende.
    const back = Promise.all([rejoin(room, 'Anna', secret.anna), rejoin(room, 'Bruno', secret.bruno)]);
    await Promise.all([start(), back]);
    [anna, bruno] = await back;
    check(places() === before && names(anna) === 'Anna,Bruno', 'ucciso e riacceso il server, ognuno ritrova il suo posto');
    await until('Anna vede Bruno', () => anna.last.room.players.every((p) => p.online));
    anna.send({ t: 'start' });
    await until('la partita comincia', () => anna.snapshots && bruno.snapshots);
    check(true, 'e si può giocare di nuovo');
  }

  // Il film di una stanza con il codice resta solo in memoria: quando non c'è più, l'oggetto è stato davvero svuotato.
  bruno.send({ t: 'leave' });
  await until('la partita finisce', () => anna.last.end);
  await until('si torna nella stanza', () => anna.last.room.phase === 'lobby');
  anna.ws.close();
  await until('Anna esce', () => anna.closed);
  let asleep = false;
  for (const wait of [15, 30, 150]) {
    await sleep(wait * 1000);
    const r = await post(`/api/rooms/${room}/film`);
    asleep = r.status === 404;
    if (asleep || given) console.log(`   dopo ${wait} s di pausa il film ${asleep ? 'non c’è più' : 'c’è ancora'}`);
    if (asleep) break;
  }
  check(asleep, 'dopo una pausa Cloudflare svuota la memoria della stanza');
  anna = await rejoin(room, 'Anna', secret.anna);
  check(places() === before && names(anna) === 'Anna', 'al risveglio Anna ritrova il suo posto');
  anna.ws.close();
} catch (e) {
  errors.push(String(e?.stack ?? e));
}
kill();
if (errors.length) {
  if (log) console.error(readFileSync(log, 'utf8').split('\n').slice(-40).join('\n'));
  console.error('\nProblemi:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('\nTutto a posto.');
process.exit(0);

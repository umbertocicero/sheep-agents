// Prove nel browser, una dopo l'altra, sul gioco già compilato: accende il server delle stanze, le esegue e lo spegne.
// Uso: npm run build && npm run prove            (tutte)
//      npm run prove -- mouse rete               (solo queste)
//      npm run prove -- "mouse=rifiutato,concesso" (con un argomento per la prova)
//      npm run prove -- --server http://… tocchi (su un server già acceso)
// Richiede `playwright` (tranne `carico`). Una prova nuova è un file `scripts/prova-<nome>.mjs`: qui si trova da sola, in CI va aggiunta all'elenco di `verifica.yml`.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';

const all = readdirSync('scripts').flatMap((f) => /^prova-(.+)\.mjs$/.exec(f)?.[1] ?? []);
const args = process.argv.slice(2);
const at = args.indexOf('--server');
const given = at >= 0 ? args.splice(at, 2)[1] : undefined;
const wanted = args.length ? args : all;
const unknown = wanted.map((w) => w.split('=')[0]).filter((n) => !all.includes(n));
if (unknown.length || (at >= 0 && !given)) {
  console.error(unknown.length ? `Prova sconosciuta: ${unknown.join(', ')}. Ci sono: ${all.join(', ')}` : '--server: manca l\'indirizzo');
  process.exit(2);
}
if (!given && !existsSync('dist/index.html')) {
  console.error('Manca dist/: prima serve `npm run build`.');
  process.exit(2);
}

/** Prove che parlano solo con il server. */
const NO_BROWSER = new Set(['carico']);
if (wanted.some((w) => !NO_BROWSER.has(w.split('=')[0])) && !await import('playwright').then(() => true, () => false)) {
  console.error('Manca playwright: `npm i --no-save playwright@1.63.0 && npx playwright install chromium`.');
  process.exit(2);
}

/** Prove che guardano dentro la partita: vogliono i sorgenti (`npm run dev`), non il gioco compilato. */
const FROM_SOURCE = new Set(['comandi']);
const logs = [];
const servers = [];
/** Anche `wrangler` ha i suoi processi figli: si spegne tutto il gruppo. */
const stop = () => {
  try {
    for (const s of servers) process.kill(-s.pid, 'SIGTERM');
  } catch { /* già spento */ }
};
process.on('exit', stop);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));

const freePort = () => new Promise((done) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => done(port));
  });
});

async function start(source) {
  mkdirSync('prova', { recursive: true });
  const [port, inspector] = [await freePort(), await freePort()];
  const log = `prova/server-${port}.log`;
  logs.push(log);
  const out = createWriteStream(log);
  // Dati in una cartella a parte: due prove insieme non si disturbano.
  const command = source ? ['vite', '--port', port, '--strictPort'] : ['--yes', 'wrangler@4', 'dev', '--port', port, '--inspector-port', inspector, '--persist-to', `.wrangler/prove-${port}`, '--var', 'PANEL_KEY:prova'];
  const server = spawn('npx', command, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(server);
  server.stdout.pipe(out);
  server.stderr.pipe(out);
  const url = `http://localhost:${port}`;
  for (const end = Date.now() + 90_000; Date.now() < end && server.exitCode === null;) {
    if (await fetch(`${url}/${source ? '' : 'api/health'}`).then((r) => r.ok, () => false)) return url;
    await new Promise((r) => setTimeout(r, 300));
  }
  console.error(`Il server non parte:\n${readFileSync(log, 'utf8')}`);
  process.exit(1);
}

const urls = new Map();
const failed = [];
for (const one of wanted) {
  const [name, ...extra] = one.split('=');
  console.log(`\n── ${one}`);
  const source = FROM_SOURCE.has(name);
  if (!given && !urls.has(source)) urls.set(source, await start(source));
  const url = given ?? urls.get(source);
  const from = Date.now();
  const code = await new Promise((done) => spawn(process.execPath, [`scripts/prova-${name}.mjs`, url, ...extra], { stdio: 'inherit' }).on('exit', (c) => done(c ?? 1)));
  console.log(`   ${Math.round((Date.now() - from) / 1000)} s`);
  if (code) failed.push(one);
}
if (failed.length) {
  for (const log of logs) console.error(`\n${log}:\n${readFileSync(log, 'utf8').split('\n').slice(-40).join('\n')}`);
  console.error(`\nNon riuscite: ${failed.join(', ')}`);
}
process.exit(failed.length ? 1 : 0);

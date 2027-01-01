// Partite condivise: un link si apre, si guarda, si va avanti e indietro; da una stanza si rivede e si condivide.
// Uso: node scripts/prova-film.mjs [http://localhost:8787] [film compresso] (richiede playwright)
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
mkdirSync('prova', { recursive: true });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  if (!ok) failed = true;
};
const film = process.argv[3] ? readFileSync(process.argv[3]) : Buffer.from(readFileSync('tests/fixtures/film-v1.txt', 'utf8'), 'base64');
const send = (body, origin = base) => fetch(`${base}/api/films`, { method: 'POST', body, headers: { origin } });
const { id } = await (await send(film)).json();
check(/^[A-Z0-9]{10}$/.test(id), 'il server conserva un film');
check((await send(Buffer.from('ciao'))).status === 400, 'e rifiuta ciò che non lo è');
check((await send(film, 'https://altrove.example')).status === 403, 'o che arriva da un altro sito');
check((await fetch(`${base}/api/films/ABCDEFGHJK`)).status === 404, 'un codice inventato non apre niente');

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const phone = async (height) => {
  const ctx = await browser.newContext({ viewport: { width: 844, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1, locale: 'it-IT' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => check(false, e.message));
  await page.addInitScript(() => {
    localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ tutorialSeen: true, light: true }));
    localStorage.setItem('sheep-agents-name', 'Anna');
    window.shared = [];
    navigator.share = async (d) => { window.shared.push(d.url); };
  });
  return page;
};
const seen = (page, what) => page.locator(`#${what}`).isVisible();
/** Tutto intero dentro lo schermo, senza sovrapposizioni con i vicini. */
const fits = (page, ids) => page.evaluate((list) => {
  const boxes = list.map((i) => document.getElementById(i).getBoundingClientRect());
  return boxes.every((r, i) => r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
    && boxes.every((q, j) => i === j || r.right <= q.left + 1 || q.right <= r.left + 1 || r.bottom <= q.top + 1 || q.bottom <= r.top + 1));
}, ids);

async function fromLink(height) {
  const page = await phone(height);
  const say = (ok, what) => check(ok, `${height}: ${what}`);
  await page.goto(`${base}/v/${id}`);
  await page.locator('#film-start:enabled').waitFor();
  await page.screenshot({ path: `prova/film-link-${height}.png` });
  await page.tap('#film-start');
  await page.locator('#film-seek').waitFor();
  await page.waitForFunction(() => Number(document.getElementById('film-seek').value) > 1);
  say(await fits(page, ['film-speed', 'film-time', 'film-seek', 'spec-end']), 'comandi interi');
  const last = await page.evaluate(() => Number(document.getElementById('film-seek').max));
  // Il dito trascina il cursore, che non deve restare bloccato.
  const bar = await page.locator('#film-seek').boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const y = bar.y + bar.height / 2;
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === null ? [] : [{ x, y }] });
  const at = () => page.evaluate(() => Number(document.getElementById('film-seek').value));
  await touch('touchStart', bar.x + 15 + (bar.width - 26) * (await at()) / last);
  for (let k = 1; k <= 8; k++) await touch('touchMove', bar.x + bar.width * (0.1 + k * 0.08));
  await touch('touchEnd', null);
  await page.waitForTimeout(1200);
  const moved = await at();
  say(moved > last * 0.6, `trascinato avanti a ${moved.toFixed(1)} s su ${last.toFixed(1)}`);
  say(await page.locator('#players .out').count() > 0, "nell'elenco chi era già stato eliminato");
  await page.screenshot({ path: `prova/film-${height}.png` });
  await page.evaluate(() => document.getElementById('pause').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  const paused = await at();
  await page.waitForTimeout(700);
  say(await seen(page, 'pausemenu') && Math.abs(await at() - paused) < 0.2, 'in pausa il tempo si ferma');
  await page.tap('#resume');
  await page.tap('#film-speed');
  say(await page.locator('#film-speed').innerText() === '2×', 'velocità doppia');
  // Il film di prova è corto: da capo, o finirebbe da solo prima del tocco.
  await page.evaluate(() => {
    const s = document.getElementById('film-seek');
    s.value = '0';
    s.dispatchEvent(new Event('change'));
  });
  await page.tap('#spec-end');
  await page.locator('#film-end').waitFor();
  say(await page.locator('#film-agents .winner').count() === 1, 'alla fine la classifica');
  say(await fits(page, ['film-back', 'film-again', 'film-share', 'film-play']), 'pulsanti interi');
  await page.screenshot({ path: `prova/film-fine-${height}.png` });
  await page.tap('#film-share');
  say((await page.evaluate(() => window.shared[0])) === `${base}/v/${id}`, 'si condivide lo stesso link');
  await page.tap('#film-play');
  await page.locator('#buttons').waitFor();
  say(!page.url().includes('?v='), '«Gioca anche tu» comincia una partita');
  await page.context().close();
}

async function gone() {
  const page = await phone(390);
  await page.goto(`${base}/v/ABCDEFGHJK`);
  await page.waitForFunction(() => document.getElementById('film-text').textContent.includes('non è più'));
  check(await page.locator('#film-start').isDisabled(), 'un link scaduto lo dice');
  await page.tap('#film-leave');
  check(await seen(page, 'menu'), 'e lascia tornare al menu');
  await page.context().close();
}

/** Bruno esce subito: Anna vince e la stanza ha una partita da rivedere. */
async function fromRoom() {
  const { code } = await (await fetch(`${base}/api/rooms`, { method: 'POST', headers: { origin: base } })).json();
  const page = await phone(390);
  await page.goto(`${base}/?r=${code}`);
  await page.tap('#mp-enter');
  await page.locator('#lobby').waitFor();
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/rooms/${code}/ws`, { headers: { origin: base } });
  await new Promise((done) => (ws.onopen = done));
  ws.send(JSON.stringify({ t: 'hello', name: 'Bruno' }));
  const alive = setInterval(() => ws.send(JSON.stringify({ t: 'ping' })), 2000);
  await page.locator('#lobby-start:enabled').tap();
  await page.locator('#hud').waitFor();
  await page.waitForTimeout(3000);
  clearInterval(alive);
  ws.send(JSON.stringify({ t: 'leave' }));
  await page.locator('#results').waitFor();
  check(await fits(page, ['results-room', 'results-watch', 'results-share', 'results-again']), 'stanza: pulsanti interi');
  await page.screenshot({ path: 'prova/film-stanza.png' });
  await page.tap('#results-share');
  await page.waitForFunction(() => window.shared.length === 1);
  const url = await page.evaluate(() => window.shared[0]);
  check((await fetch(url.replace('/v/', '/api/films/'))).ok, 'stanza: il link condiviso si apre');
  await page.tap('#results-watch');
  await page.locator('#film-seek').waitFor();
  check((await page.locator('#players').innerText()).includes('Bruno'), 'stanza: si rivede con i nomi');
  await page.tap('#spec-end');
  await page.locator('#film-end').waitFor();
  await page.tap('#film-back');
  check(await seen(page, 'results') && !(await seen(page, 'menu')), 'stanza: alla fine si torna ai risultati');
  await page.context().close();
}

/** In una partita pubblica alla fine escono tutti e Cloudflare svuota la memoria della stanza: il film deve restare lo stesso. */
async function fromPublic() {
  const { code } = await (await fetch(`${base}/api/public`, { method: 'POST', headers: { origin: base } })).json();
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/rooms/${code}/ws`, { headers: { origin: base } });
  await new Promise((ok, no) => {
    const late = setTimeout(() => no(new Error('pubblica: la partita non parte')), 60000);
    ws.onerror = () => no(new Error('pubblica: collegamento rifiutato'));
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name: 'Anna', stats: false }));
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || JSON.parse(e.data).t !== 'match') return;
      clearTimeout(late);
      ok();
    };
  });
  ws.send(JSON.stringify({ t: 'leave' }));
  ws.close();
  // La partita finisce da sola in fretta; poi più di 10 secondi di silenzio, quanto basta a svuotare la memoria.
  await new Promise((r) => setTimeout(r, 25000));
  const keep = async () => (await fetch(`${base}/api/rooms/${code}/film`, { method: 'POST', headers: { origin: base } })).json();
  const first = await keep();
  check(!!first.id && (await fetch(`${base}/api/films/${first.id}`)).ok, 'pubblica: a stanza vuota il film c’è ancora');
  check((await keep()).id === first.id, 'pubblica: chi lo chiede dopo riceve lo stesso');
}

const unseen = fromPublic().catch((e) => check(false, e.message));
// In fila: senza scheda video due partite in 3D insieme si rallentano a vicenda.
for (const part of [() => fromLink(390), () => fromLink(280), gone, fromRoom]) await part().catch((e) => check(false, e.message));
await unseen;
await browser.close();
process.exit(failed ? 1 : 0);

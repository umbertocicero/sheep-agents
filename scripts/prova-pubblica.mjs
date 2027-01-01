// Due sconosciuti cercano una partita pubblica e si trovano, senza codici.
// Uso: node scripts/prova-pubblica.mjs [http://localhost:8787] (richiede playwright)
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
const out = 'prova';
mkdirSync(out, { recursive: true });
const errors = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  if (!ok) errors.push(what);
};
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
async function phone(name, locale, height) {
  const ctx = await browser.newContext({ viewport: { width: 844, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1, locale });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  // La fine della partita si finge: giocarla davvero richiederebbe minuti.
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((d) => server.send(d));
    server.onMessage((d) => ws.send(d));
    page.finish = (m) => ws.send(JSON.stringify(m));
  });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.addInitScript(() => {
    localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ light: true }));
    // Senza scheda video: pochi disegni, o il processore non basta per due partite.
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => setTimeout(() => raf(f), 1000);
    // Bendato: il gioco gira, ma la scena 3D non viene dipinta (come in prova-online.mjs).
    const gl = WebGL2RenderingContext.prototype;
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const draw = gl[k];
      gl[k] = function (...a) { if (!window.blind) draw.apply(this, a); };
    }
  });
  await page.goto(base);
  await page.click('#open-multi');
  await page.locator('#mp-public').waitFor();
  await page.fill('#mp-name', name);
  return page;
}
const has = (p, id, t) => p.waitForFunction(([i, x]) => document.getElementById(i).innerText.includes(x), [id, t], { polling: 200 }).then(() => true, () => false);

try {
  const [anna, bob] = await Promise.all([phone('Anna', 'it-IT', 390), phone('Bob', 'en-US', 280)]);
  await anna.screenshot({ path: `${out}/pubblica-1-ingresso.png` });
  await bob.screenshot({ path: `${out}/pubblica-1-ingresso-basso.png` });
  for (const p of [anna, bob]) {
    const box = await p.locator('#close-multi').boundingBox();
    check(box && box.y >= 0 && box.y + box.height <= p.viewportSize().height
      && await p.evaluate(() => { const c = document.querySelector('#multi .card'); return c.scrollHeight <= c.clientHeight + 1; }), `l'ingresso ci sta tutto a ${p.viewportSize().height} px`);
  }
  await anna.fill('#mp-name', 'Str0nza');
  await anna.click('#mp-public');
  check((await anna.locator('#mp-error').innerText()).includes('parolacce') && await anna.locator('#multi').isVisible(), 'con un nome volgare non si cerca');
  await anna.screenshot({ path: `${out}/pubblica-1-nome.png` });
  await anna.fill('#mp-name', 'Anna');
  await Promise.all([anna.click('#mp-public'), bob.click('#mp-public')]);
  check(await has(anna, 'lobby-players', 'Bob') && await has(bob, 'lobby-players', 'Anna'), 'cercando insieme ci si trova');
  check(await has(anna, 'lobby-status', 'Si parte tra'), 'si vede quanto manca');
  check(!(await anna.locator('#lobby-start').isVisible()) && !(await anna.locator('#lobby-qr').isVisible()), 'niente host né codice');
  await anna.screenshot({ path: `${out}/pubblica-2-attesa.png` });
  await bob.screenshot({ path: `${out}/pubblica-2-attesa-basso.png` });
  // Da qui contano i collegamenti, non le immagini.
  await Promise.all([anna, bob].map((p) => p.evaluate(() => { window.blind = true; })));
  await Promise.all([anna.locator('#hud').waitFor(), bob.locator('#hud').waitFor()]);
  check((await anna.locator('#players li').count()) === 8, 'parte da sola, con i bot nei posti liberi');

  // Chi cerca ora non finisce a guardare una partita cominciata.
  // Durante il conto alla rovescia il tasto non fa niente: si riprova finché il menu non si apre.
  for (let i = 0; i < 60 && !(await anna.locator('#online-leave').isVisible()); i++) {
    await anna.keyboard.press('KeyP');
    await anna.waitForTimeout(1000);
  }
  await anna.click('#online-leave');
  await anna.click('#open-multi');
  await anna.click('#mp-public');
  check(await has(anna, 'lobby-status', 'Cerco altri giocatori'), 'uscendo si può cercare subito un’altra partita');
  check(!(await anna.locator('#lobby-players').innerText()).includes('Bob'), 'ed è un’altra');

  const agent = (name, you) => ({ sheep: you ? 1 : 2, name, color: you ? 0 : 1, left: false, you, alive: you, loot: [], winner: you });
  bob.finish({ t: 'end', reason: 'last-standing', draw: false, agents: [agent('Bob', true), agent('Anna', false)], rushed: true });
  await bob.locator('#results').waitFor();
  check((await bob.locator('#results-again').innerText()) === 'Another match' && (await bob.locator('#results-room').innerText()) === 'Menu', 'dai risultati si cerca un’altra partita');
  await bob.screenshot({ path: `${out}/pubblica-3-risultati-basso.png` });
  // Insieme: su un computer lento la stanza di prima può essere già partita.
  await anna.evaluate(() => document.getElementById('lobby-leave').click());
  await anna.locator('#menu').waitFor();
  await anna.click('#open-multi');
  await Promise.all([anna.click('#mp-public'), bob.click('#results-again')]);
  check(await has(bob, 'lobby-players', 'Anna'), 'e si ritrova chi sta cercando');
  await bob.click('#lobby-leave');
  check(await bob.locator('#menu').isVisible() && !(await bob.locator('#lobby').isVisible()), 'e si può uscire');

  // Il primo ha aperto il collegamento ma non si è ancora presentato: chi cerca in quell'istante deve trovarlo lo stesso.
  await anna.click('#lobby-leave');
  await anna.waitForTimeout(500);
  check(await anna.evaluate(async () => {
    const find = async () => (await (await fetch('/api/public', { method: 'POST' })).json()).code;
    const first = await find();
    const ws = new WebSocket(`${location.origin.replace('http', 'ws')}/api/rooms/${first}/ws`);
    await new Promise((r) => { ws.onopen = r; });
    await new Promise((r) => setTimeout(r, 300));
    const second = await find();
    ws.close();
    return first === second;
  }), 'chi cerca mentre un altro sta entrando finisce con lui');
} catch (e) {
  errors.push(String(e));
}
await browser.close();
if (errors.length) {
  console.error('\nProblemi:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('\nTutto a posto.');

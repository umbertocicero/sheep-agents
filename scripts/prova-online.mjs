// Prova completa con tre browser nella stessa stanza.
// Uso: node scripts/prova-online.mjs [http://localhost:8787] (richiede playwright)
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
/** Ogni quanti millisecondi disegna di solito un telefono. */
const DRAW = 1500;
/** Le attese guardano la pagina a tempo e non a ogni disegno, o con pochi disegni se ne accorgerebbero tardi. */
const POLL = 200;
async function phone(name, url = base, locale = 'it-IT', { full = false, blindfold = false } = {}) {
  // Senza scheda video tre partite in 3D saturano il processore: un quarto dei pixel basta.
  const ctx = await browser.newContext({ viewport: { width: 667, height: 331 }, hasTouch: true, isMobile: true, deviceScaleFactor: 0.5, locale });
  const page = await ctx.newPage();
  // Con tre partite in corso su GitHub il processore è pieno: anche un clic può aspettare oltre 30 s.
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  // Uno shader sbagliato non ferma la pagina: lo dice solo la console.
  page.on('console', (m) => m.type() === 'error' && m.text().includes('THREE') && errors.push(`${name}: ${m.text().slice(0, 600)}`));
  // Qui si provano le stanze: tre partite insieme usano la grafica leggera, come un telefono lento. Quella completa,
  // senza scheda video, teneva occupato il processore più dei 30 s in cui il posto di chi rientra resta suo.
  // La prova l'ultimo telefono, che gioca da solo.
  if (!full) await page.addInitScript(() => {
    const key = 'sheep-agents-settings-v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ light: true }));
  });
  // La pecora assegnata dal server a ogni ingresso in partita.
  const sheep = [];
  // Muto: i messaggi si perdono senza che il collegamento si chiuda, come in Safari in secondo piano.
  let muted = false;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((d) => muted || server.send(d));
    server.onMessage((d) => {
      if (muted) return;
      ws.send(d);
      if (typeof d !== 'string') return;
      const m = JSON.parse(d);
      if (m.t === 'match') sheep.push(m.sheep);
    });
  });
  // Pochi disegni al secondo: senza scheda video tre partite in 3D saturano il processore,
  // e gli altri telefoni superano i tempi d'attesa anche se il gioco funziona.
  await page.addInitScript((every) => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => setTimeout(() => raf(f), every);
  }, DRAW);
  // Bendato: il gioco gira per intero, ma la scena 3D non viene dipinta (vedi `blind`).
  await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype;
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const draw = gl[k];
      gl[k] = function (...a) { if (!window.blind) draw.apply(this, a); };
    }
  });
  if (blindfold) await page.addInitScript(() => { window.blind = true; });
  // Con le partite degli altri già in corso il processore è pieno anche mentre la pagina si apre.
  await page.goto(url, { timeout: 60000 });
  return { page, name, ctx, sheep, mute: (on) => (muted = on) };
}
/**
 * Smette di dipingere la scena 3D di un telefono. Su GitHub, senza scheda video, anche pochi disegni al minuto
 * di tre partite insieme toglievano il processore a chi entra o rientra, e le attese scadevano a caso.
 */
const blind = (p) => p.page.evaluate(() => { window.blind = true; });
const text = (p, id) => p.page.locator(`#${id}`).innerText();
const visible = (p, id) => p.page.locator(`#${id}`).isVisible();
const wait = (p, id, state = 'visible', timeout = 60000) => p.page.locator(`#${id}`).waitFor({ state, timeout });
const lobbyHas = (p, t) => p.page.waitForFunction((x) => document.getElementById('lobby-players').innerText.includes(x), t, { timeout: 15000, polling: POLL });

try {
  const anna = await phone('Anna');
  await anna.page.click('#open-multi');
  await wait(anna, 'mp-create');
  await anna.page.screenshot({ path: `${out}/1-ingresso.png` });
  await anna.page.click('#mp-create');
  check((await text(anna, 'mp-error')).includes('nome') && !(await visible(anna, 'lobby')), 'senza nome non si crea la stanza');
  await anna.page.fill('#mp-name', 'Anna');
  await anna.page.click('#mp-create');
  await wait(anna, 'lobby');
  const code = await text(anna, 'lobby-code');
  check(/^[A-Z2-9]{5}$/.test(code), `stanza creata: ${code}`);
  check(await anna.page.locator('#lobby-start').isDisabled(), 'da soli Start è spento');
  check(!(await anna.page.locator('#lobby-fill').isChecked()), 'i bot all’inizio sono spenti');

  // Bruno arriva dal QR.
  const bruno = await phone('Bruno', `${base}/r/${code}`);
  await wait(bruno, 'mp-enter');
  await bruno.page.fill('#mp-name', '<b>Bruno</b>');
  await bruno.page.click('#mp-rank');
  await bruno.page.click('#mp-enter');
  await lobbyHas(anna, '<b>Bruno</b>');
  check(!(await visible(bruno, 'lobby-start')), 'chi non è host non vede Start');
  check((await visible(anna, 'lobby-bots')) && !(await visible(bruno, 'lobby-bots')), 'solo l’host sceglie se riempire con i bot');
  await anna.page.screenshot({ path: `${out}/2-stanza.png` });

  // Un intruso: Anna lo tocca due volte e non rientra più.
  // Con tre pagine che dipingono lo sfondo del menu, su GitHub, «Si parte» arrivava dopo i 5 s concessi.
  await Promise.all([blind(anna), blind(bruno)]);
  const intruder = await phone('Intruso', `${base}/r/${code}`, 'it-IT', { blindfold: true });
  await intruder.page.fill('#mp-name', 'Intruso');
  await intruder.page.click('#mp-enter');
  await lobbyHas(anna, 'Intruso');
  check(await bruno.page.locator('#lobby-players .remove').count() === 0, 'solo l’host può togliere qualcuno');
  const out1 = anna.page.locator('#lobby-players .remove', { hasText: 'Intruso' });
  await out1.click();
  check((await out1.innerText()).includes('togliere?'), 'prima di togliere qualcuno si chiede conferma');
  await anna.page.waitForTimeout(500);
  await out1.click();
  const told = () => intruder.page.waitForFunction(() => document.getElementById('mp-error').innerText.includes('ti ha tolto'), null, { timeout: 15000, polling: POLL }).then(() => true, () => false);
  check(await told() && !(await text(anna, 'lobby-players')).includes('Intruso'), 'l’intruso è fuori e sa perché');
  await intruder.page.goto(`${base}/r/${code}`);
  await intruder.page.click('#mp-enter');
  check(await told(), 'e non può rientrare');
  await intruder.ctx.close();

  await anna.page.click('#lobby-start');
  await bruno.page.waitForFunction(() => document.getElementById('lobby-status').innerText.includes('Si parte'), null, { timeout: 30000, polling: POLL });
  await Promise.all([wait(anna, 'countdown'), wait(bruno, 'countdown')]);
  check(/^[1-5]$/.test(await text(bruno, 'countdown-number')), 'conto alla rovescia grande visibile a tutti');
  check((await visible(anna, 'countdown-cancel')) && !(await visible(bruno, 'countdown-cancel')), 'solo l’host può annullare la partenza');
  await anna.page.click('#countdown-cancel');
  await Promise.all([wait(anna, 'countdown', 'hidden'), wait(bruno, 'countdown', 'hidden')]);
  check(await visible(bruno, 'lobby'), 'annullando si torna alla stanza');
  await anna.page.click('#lobby-start');
  await Promise.all([wait(anna, 'hud'), wait(bruno, 'hud')]);
  // Il primo disegno della partita su GitHub può tardare oltre 15 s; «3:» resta sul timer per un minuto.
  await anna.page.waitForFunction(() => document.getElementById('timer').innerText.startsWith('3:'), null, { timeout: 45000, polling: POLL });
  await wait(bruno, 'countdown', 'hidden');
  check(true, 'partita iniziata');
  const strip = await anna.page.locator('#players li').evaluateAll((l) => l.map((x) => [x.innerText, getComputedStyle(x).backgroundColor]));
  check(strip.length === 2 && strip[1][0].includes('<b>Bruno</b>') && strip[0][1] !== strip[1][1], 'in partita si vedono i nomi, ognuno con il suo colore');
  await bruno.page.keyboard.down('KeyW');
  await bruno.page.waitForTimeout(1500);
  await bruno.page.keyboard.up('KeyW');
  await anna.page.keyboard.press('KeyB');
  check(await anna.page.waitForFunction(() => document.querySelector('#tell.on')?.textContent === 'Stai ballando', null, { timeout: 10000, polling: POLL })
    .then(() => true, () => false), 'chi balla legge che si sta tradendo');
  // Un'immagine della partita: solo Anna, e solo per il tempo di dipingerla.
  await anna.page.evaluate(() => { window.blind = false; });
  await anna.page.waitForTimeout(3000);
  await anna.page.screenshot({ path: `${out}/3-partita.png` });

  // Carla arriva tardi, con il telefono in tedesco: per lei il gioco è in inglese.
  // Da qui contano i collegamenti, non le immagini: nessuno dei tre dipinge più la scena.
  await blind(anna);
  const carla = await phone('Carla', `${base}/r/${code}`, 'de-DE', { blindfold: true });
  await wait(carla, 'mp-enter');
  check((await text(carla, 'mp-enter')) === 'Join the room' && (await text(bruno, 'b-jump')).includes('SALTA'), 'ognuno vede il gioco nella sua lingua');
  await carla.page.fill('#mp-name', 'Carla');
  await carla.page.click('#mp-enter');
  await wait(carla, 'hud');
  check(!(await visible(carla, 'buttons')), 'chi arriva tardi guarda soltanto');
  await wait(carla, 'spectator');
  check(!(await visible(carla, 'spec-end')), 'online chi guarda non può chiudere la partita');

  /** Aspetta che sia arrivato l'n-esimo «match». */
  const got = async (p, n) => {
    for (const end = Date.now() + 5000; p.sheep.length < n && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
  };
  // Bruno resta senza rete: per Anna lampeggia, poi torna e riprende la sua pecora.
  const away = (on) => anna.page.waitForFunction(
    (x) => !!document.querySelector('#players li.away') === x, on, { timeout: 25000, polling: POLL }).then(() => true, () => false);
  bruno.mute(true);
  check(await away(true), 'chi resta senza rete lampeggia per gli altri');
  await anna.page.screenshot({ path: `${out}/3b-scollegato.png` });
  await wait(bruno, 'link-lost');
  bruno.mute(false);
  check(await away(false), 'quando torna smette di lampeggiare');
  await wait(bruno, 'link-lost', 'hidden');
  // «match» arriva subito dopo «joined», che spegne l'avviso: la prova può accorgersene un attimo più tardi.
  await got(bruno, 2);
  check(bruno.sheep.length === 2 && bruno.sheep[0] === bruno.sheep[1], 'e riprende la stessa pecora da solo');

  // Bruno ricarica la pagina e riprende la sua pecora. Ha 30 s.
  await bruno.page.addInitScript(() => { window.blind = true; });
  await bruno.page.reload({ timeout: 60000 });
  await wait(bruno, 'mp-enter');
  await bruno.page.click('#mp-enter');
  await wait(bruno, 'hud');
  await got(bruno, 3);
  check(bruno.sheep.length === 3 && bruno.sheep[0] !== null && bruno.sheep[0] === bruno.sheep[2], 'dopo la ricarica si riprende la stessa pecora');

  // Anna esce: senza bot resta solo Bruno, che vince. Poi esce anche lui e Carla diventa host.
  await anna.page.keyboard.press('KeyP');
  await wait(anna, 'online-menu');
  await anna.page.click('#online-leave');
  await wait(anna, 'menu');
  await wait(bruno, 'results');
  check((await text(bruno, 'results-title')) === 'Hai vinto!', 'chi resta da solo vince');
  check(await visible(bruno, 'results-review'), 'chi ha giocato trova azioni migliori ed errori');
  await bruno.page.click('#results-review summary');
  await bruno.page.screenshot({ path: `${out}/4-riepilogo.png` });
  await wait(carla, 'results');
  check(!(await visible(carla, 'results-review')), 'chi ha solo guardato no');
  await carla.page.screenshot({ path: `${out}/4-risultati.png` });
  check((await carla.page.locator('#results-agents li').count()) === 2, 'risultati con le sole 2 persone, niente bot');
  check((await text(carla, 'results-agents')).includes('left'), 'chi ha abbandonato risulta uscito');
  await bruno.page.click('#results-ranks');
  await bruno.page.locator('#ranks-list li.me').waitFor();
  check((await bruno.page.locator('#ranks-list li.me').innerText()).includes('<b>Bruno</b> (tu)'), 'chi ha scelto di esserci si trova in classifica');
  await bruno.page.screenshot({ path: `${out}/4b-classifiche.png` });
  check(!(await visible(bruno, 'ranks-join')), 'dai risultati, chi partecipa non trova un pulsante che non serve');
  await bruno.page.click('#ranks-close');
  await bruno.page.click('#results-room');
  await wait(bruno, 'lobby');
  await bruno.page.click('#lobby-leave');
  await wait(bruno, 'menu');
  await carla.page.click('#results-room');
  await wait(carla, 'lobby');
  // L'uscita di Bruno arriva a Carla passando dal server: può servire un attimo.
  check(await wait(carla, 'lobby-start', 'visible', 10000).then(() => true, () => false), 'il ruolo di host è passato');

  // Da soli si gioca ancora.
  // Con il dito: un clic farebbe passare il telefono per un PC, che aggancia il mouse.
  await anna.page.tap('#play');
  await wait(anna, 'lesson');
  await anna.page.tap('#lesson-skip');
  await wait(anna, 'timer');
  check(await visible(anna, 'buttons'), 'giocatore singolo funziona dopo una partita online');

  // Gli altri non servono più: se restano aperti disegnano in 3D e rallentano l'ultimo.
  for (const p of [anna, bruno, carla]) await p.ctx.close();
  const ghost = await phone('Fantasma', `${base}/r/ZZZZZ`, 'it-IT', { full: true });
  await wait(ghost, 'mp-enter');
  await ghost.page.fill('#mp-name', 'Fantasma');
  await ghost.page.click('#mp-enter');
  await ghost.page.waitForFunction(() => document.getElementById('mp-error').innerText.length > 0, null, { timeout: 10000, polling: POLL });
  check((await text(ghost, 'mp-error')).includes('non esiste'), 'stanza inesistente spiegata');

  // Riempiendo la stanza con i bot si parte anche da soli.
  await ghost.page.click('#mp-create');
  await wait(ghost, 'lobby');
  await ghost.page.click('#lobby-fill');
  await lobbyHas(ghost, '7 ai bot');
  await ghost.page.screenshot({ path: `${out}/5-stanza-con-bot.png` });
  await ghost.page.click('#lobby-start');
  await wait(ghost, 'hud');
  check((await ghost.page.locator('#players li').count()) === 8, 'con i bot si parte da soli e la stanza è piena');
  // Qualche disegno della partita con tutti gli effetti, per scoprire gli errori degli shader.
  await ghost.page.waitForTimeout(5000);
  await ghost.page.screenshot({ path: `${out}/6-grafica-completa.png` });
} catch (e) {
  errors.push(String(e));
}
await browser.close();
if (errors.length) {
  console.error('\nProblemi:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('\nTutto a posto.');

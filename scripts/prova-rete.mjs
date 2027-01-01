// Il gioco vero, in due browser, con una rete cattiva in mezzo: ritardo, pacchetti persi e cadute ripetute.
// Uso: node scripts/prova-rete.mjs [http://localhost:8787] (richiede playwright)
// Le stesse condizioni, senza browser e in molte più combinazioni, sono in tests/netConditions.test.ts.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
mkdirSync('prova', { recursive: true });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  if (!ok) failed = true;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return true;
  return false;
}

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function phone(name, url) {
  const ctx = await browser.newContext({ viewport: { width: 667, height: 331 }, hasTouch: true, isMobile: true, deviceScaleFactor: 0.5, locale: 'it-IT' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => check(false, `${name}: ${e.message}`));
  /** `delay` e `jitter` in un verso (ms); `stall`: probabilità che un messaggio si perda e fermi tutto per `stallTime`. `down`: non ci si collega. */
  const net = { delay: 0, jitter: 0, stall: 0, stallTime: 400, down: false };
  const seen = { sheep: [], snapshots: 0, opened: 0, cut: () => undefined };
  /** Come su un WebSocket vero i messaggi arrivano tardi, ma sempre tutti e in ordine. */
  const pipe = (send) => {
    let last = 0;
    return (d) => {
      const lost = Math.random() < net.stall ? net.stallTime : 0;
      last = Math.max(last, Date.now() + net.delay + Math.random() * net.jitter + lost);
      setTimeout(() => { try { send(d); } catch { /* intanto è caduto */ } }, last - Date.now());
    };
  };
  await page.routeWebSocket(/\/ws$/, (ws) => {
    if (net.down) return void ws.close();
    seen.opened++;
    const server = ws.connectToServer();
    const up = pipe((d) => server.send(d));
    const down = pipe((d) => ws.send(d));
    ws.onMessage(up);
    server.onMessage((d) => {
      down(d);
      if (typeof d !== 'string') return void seen.snapshots++;
      const m = JSON.parse(d);
      if (m.t === 'match') seen.sheep.push(m.sheep);
    });
    seen.cut = () => { server.close(); ws.close(); };
  });
  // Contano i collegamenti, non le immagini: si disegna di rado e la scena 3D non viene dipinta.
  await page.addInitScript(() => {
    localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ light: true }));
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => setTimeout(() => raf(f), 250);
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) WebGL2RenderingContext.prototype[k] = () => undefined;
    // Quante volte è comparso l'avviso «Collegamento perso».
    addEventListener('DOMContentLoaded', () => {
      window.losses = 0;
      const box = document.getElementById('link-lost');
      let on = false;
      new MutationObserver(() => {
        const now = !box.classList.contains('hidden');
        if (now && !on) window.losses++;
        on = now;
      }).observe(box, { attributes: true });
    });
  });
  await page.goto(url, { timeout: 60000 });
  return {
    page, net, seen,
    losses: () => page.evaluate(() => window.losses),
    timer: () => page.locator('#timer').innerText(),
    linked: () => page.locator('#link-lost').isHidden(),
    playing: () => page.locator('#hud').isVisible(),
  };
}

const anna = await phone('Anna', base);
await anna.page.click('#open-multi');
await anna.page.fill('#mp-name', 'Anna');
await anna.page.click('#mp-create');
await anna.page.locator('#lobby').waitFor();
const code = await anna.page.locator('#lobby-code').innerText();
const bruno = await phone('Bruno', `${base}/r/${code}`);
// Bruno ha una rete lenta già quando entra.
Object.assign(bruno.net, { delay: 150, jitter: 100 });
await bruno.page.fill('#mp-name', 'Bruno');
await bruno.page.click('#mp-enter');
await anna.page.waitForFunction(() => document.getElementById('lobby-players').innerText.includes('Bruno'), null, { polling: 200 });
await anna.page.click('#lobby-start');
check(await until(async () => await anna.playing() && await bruno.playing(), 40000), 'con una rete lenta si entra e si parte');

/** Gioca qualche secondo con quella rete: niente avvisi, il tempo scorre, le istantanee arrivano. */
async function plays(what, net) {
  Object.assign(bruno.net, { delay: 0, jitter: 0, stall: 0 }, net);
  const from = { losses: await bruno.losses(), timer: await bruno.timer(), snapshots: bruno.seen.snapshots, opened: bruno.seen.opened };
  await bruno.page.keyboard.down('KeyW');
  await sleep(8000);
  await bruno.page.keyboard.up('KeyW');
  check(await bruno.timer() !== from.timer && bruno.seen.snapshots - from.snapshots > 50, `${what}: la partita va avanti`);
  check(await bruno.losses() === from.losses && bruno.seen.opened === from.opened, `${what}: il collegamento non cade`);
}
await plays('ritardo di 300 ms', { delay: 150, jitter: 50 });
await plays('ritardo di 800 ms', { delay: 400, jitter: 100 });
await plays('pacchetti persi', { delay: 60, jitter: 60, stall: 0.03 });

// Cade e ricade: ogni volta riprende la stessa pecora.
Object.assign(bruno.net, { delay: 60, jitter: 40, stall: 0 });
const mine = bruno.seen.sheep[0];
for (let i = 1; i <= 4; i++) {
  const before = bruno.seen.sheep.length;
  bruno.seen.cut();
  const back = await until(() => bruno.seen.sheep.length > before);
  check(back && mine !== null && bruno.seen.sheep.at(-1) === mine, `caduta ${i}: riprende la stessa pecora`);
  check(await until(bruno.linked), `caduta ${i}: l'avviso sparisce`);
}
// Galleria: per 8 secondi ogni tentativo fallisce.
bruno.net.down = true;
bruno.seen.cut();
check(await until(async () => !(await bruno.linked())), 'senza rete lo si legge a schermo');
await sleep(8000);
const before = bruno.seen.sheep.length;
bruno.net.down = false;
check(await until(() => bruno.seen.sheep.length > before) && bruno.seen.sheep.at(-1) === mine, 'dopo 8 s senza rete riprende la stessa pecora');
check(await until(bruno.linked) && await bruno.playing(), 'e torna a giocare');
await plays('rete di nuovo buona', {});
check(await anna.playing() && await anna.losses() === 0, 'ad Anna non è successo niente');
await bruno.page.screenshot({ path: 'prova/rete.png' });

await browser.close();
process.exit(failed ? 1 : 0);

// Telefono girato in orizzontale mentre il gioco si carica: la schermata deve cambiare subito, non a gioco pronto.
// Uso: node scripts/prova-rotazione.mjs [http://localhost:8787] (richiede playwright)
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
/** Attesa massima (ms) tra il giro e la schermata nuova. Senza scheda video è tutto più lento che sul telefono. */
const PROMPT = 1500;
const TALL = { width: 390, height: 780 };
const WIDE = { width: 844, height: 390 };
let failed = false;
const say = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  failed ||= !ok;
};
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function open() {
  const ctx = await browser.newContext({ viewport: TALL, hasTouch: true, isMobile: true, deviceScaleFactor: 0.5 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => say(false, e.message));
  await page.addInitScript(() => {
    // Anche l'apertura manda dei `resize`: conta il primo già in orizzontale.
    addEventListener('resize', () => { if (innerWidth > innerHeight) window.turnedAt ??= Date.now(); });
  });
  await page.goto(base);
  return page;
}

async function menuIsLive(page, what) {
  await page.locator('#boot.done').waitFor({ state: 'attached', timeout: 30_000 });
  const seen = await page.evaluate(() => {
    const c = document.getElementById('c');
    const at = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return { rotate: getComputedStyle(document.getElementById('rotate')).display, wide: c.clientWidth > c.clientHeight, menu: !!at?.closest('#menu') || at === c };
  });
  say(seen.rotate === 'none' && seen.wide && seen.menu, `${what}: si vede il menu`);
}

for (const wait of [300, 900, 1800, 5000]) {
  const page = await open();
  await page.waitForTimeout(wait);
  const from = Date.now();
  await page.setViewportSize(WIDE);
  await page.waitForFunction(() => window.turnedAt);
  const took = (await page.evaluate(() => window.turnedAt)) - from;
  say(took < PROMPT, `girato dopo ${wait} ms: la schermata cambia in ${took} ms`);
  await menuIsLive(page, `girato dopo ${wait} ms`);
  await page.context().close();
}

// La scheda grafica se ne va mentre si gira: il gioco riparte da solo.
for (const back of [true, false]) {
  const page = await open();
  await page.locator('#boot.done').waitFor({ state: 'attached' });
  await page.evaluate((back) => {
    window.old = true;
    const x = document.getElementById('c').getContext('webgl2').getExtension('WEBGL_lose_context');
    x.loseContext();
    if (back) setTimeout(() => x.restoreContext(), 500);
  }, back);
  await page.setViewportSize(WIDE);
  await page.waitForTimeout(6000);
  await menuIsLive(page, back ? 'scheda grafica persa e tornata' : 'scheda grafica persa');
  say((await page.evaluate(() => !!window.old)) === back, back ? 'la pagina non si è ricaricata' : 'la pagina si è ricaricata');
  const lost = await page.evaluate(() => document.getElementById('c').getContext('webgl2').isContextLost());
  say(!lost, 'il gioco disegna di nuovo');
  await page.context().close();
}
await browser.close();
process.exit(failed ? 1 : 0);

// Pulsanti del menu toccati con un dito che si sposta un po', come succede davvero sul telefono.
// Uso: node scripts/prova-tocchi.mjs [http://localhost:8787] (richiede playwright)
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
let failed = false;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 844, height: 280 }, hasTouch: true, isMobile: true, deviceScaleFactor: 0.5 });
const page = await ctx.newPage();
page.on('pageerror', (e) => { console.log('NO ', e.message); failed = true; });
await page.addInitScript(() => {
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => setTimeout(() => raf(f), 300);
});
await page.goto(base);
// Il menu risponde quando sparisce la schermata di caricamento.
await page.locator('#boot.done').waitFor({ state: 'attached' });
const cdp = await ctx.newCDPSession(page);
const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });

/** Tocca il pulsante a (`ox`, `oy`) dal centro e, prima di staccare il dito, lo sposta di `move` px. */
async function tap(id, move, ox = 0, oy = 0) {
  const b = await page.locator(`#${id}`).boundingBox();
  const [x, y] = [b.x + b.width / 2 + ox, b.y + b.height / 2 + oy];
  await touch('touchStart', [{ x, y }]);
  if (move) for (const k of [0.5, 1]) await touch('touchMove', [{ x: x - move * k, y: y + move * k * 0.5 }]);
  await touch('touchEnd', []);
  await page.waitForTimeout(400);
}

const CASES = [
  ['open-tutorial', 'tutorial', 'tut-close'],
  ['open-settings', 'settings', 'close-settings'],
  ['open-multi', 'multi', 'close-multi'],
];
for (const [button, screen, close] of CASES) {
  for (const [what, move, ox, oy] of [['tocco fermo', 0, 0, 0], ['dito che si sposta di 15 px', 15, 0, 0], ['tocco appena sopra', 0, 0, button === 'open-multi' ? 0 : -32]]) {
    await tap(button, move, ox, oy);
    const open = await page.locator(`#${screen}`).isVisible();
    console.log(`${open ? 'ok ' : 'NO '} ${button}: ${what}`);
    failed ||= !open;
    if (open) await page.evaluate((id) => document.getElementById(id).click(), close);
    await page.waitForTimeout(200);
  }
}
await browser.close();
if (failed) process.exit(1);
console.log('Tutto a posto.');

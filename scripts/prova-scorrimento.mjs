// Risultati scorsi con il dito su un iPhone in orizzontale: si arriva in fondo e i pulsanti restano interi.
// Uso: node scripts/prova-scorrimento.mjs [http://localhost:8787] (richiede playwright)
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
mkdirSync('prova', { recursive: true });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  if (!ok) failed = true;
};
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
// Con le barre di Safari, più i 21 px dell'indicatore in basso, e senza.
for (const [height, sb] of [[280, 21], [390, 21]]) {
  const ctx = await browser.newContext({ viewport: { width: 844, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'it-IT' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(false, e.message));
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    // Qui conta solo la finestra: mostrato il menu, la scena 3D non si disegna più e la prova è rapida.
    window.requestAnimationFrame = (f) => setTimeout(() => document.querySelector('#boot.done') || raf(f), 100);
  });
  await page.goto(base);
  await page.locator('#boot.done').waitFor({ state: 'attached' });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const drag = async (x, y, dy) => {
    await touch('touchStart', [{ x, y }]);
    for (let k = 1; k <= 10; k++) await touch('touchMove', [{ x, y: y + (dy * k) / 10 }]);
    await touch('touchEnd', []);
    await page.waitForTimeout(400);
  };
  await page.evaluate((px) => document.documentElement.style.setProperty('--sb', `${px}px`), sb);

  for (const id of ['end', 'results']) {
    const size = `${id} a ${height}`;
    await page.evaluate((id) => {
      for (const s of document.querySelectorAll('.screen')) s.classList.toggle('hidden', s.id !== id);
      document.getElementById(`${id}-title`).textContent = 'Sconfitta';
      const row = '<li><span class="who"><span class="name">Agente di prova</span></span></li>';
      document.getElementById(`${id}-agents`).innerHTML = row.repeat(8);
      const lines = '<h3>Titolo</h3><ul>' + '<li><i>3:35</i><div><em>Subito prima di essere eliminato</em><b>Hai corso a gregge calmo (5 s)</b><span>Corri solo quando corre il gregge.</span></div></li>'.repeat(3) + '</ul>';
      document.querySelector(`#${id}-review .review`).innerHTML = `<section class="best">${lines}</section><section class="bad">${lines}</section>`;
    }, id);
    await page.waitForTimeout(600);
    const list = page.locator(`#${id} .scroll`);
    const at = () => list.evaluate((e) => ({ top: e.scrollTop, end: e.scrollHeight - e.clientHeight }));
    const buttons = () => page.locator(`#${id}`).evaluate((s) => {
      const card = s.querySelector('.card').getBoundingClientRect();
      return [...s.querySelectorAll('.actions button')].every((b) => {
        const r = b.getBoundingClientRect();
        return r.top >= card.top && r.bottom <= card.bottom && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
    });
    check(await buttons(), `${size}: pulsanti interi all'apertura`);
    await page.screenshot({ path: `prova/scorrimento-${id}-${height}.png` });

    await page.locator(`#${id}-review summary`).evaluate((e) => e.click());
    await page.waitForTimeout(1200);
    const gap = await page.evaluate((id) => document.querySelector(`#${id}-review`).getBoundingClientRect().top - document.querySelector(`#${id} .scroll`).getBoundingClientRect().top, id);
    // Se è più corto dell'elenco sta tutto in vista, in fondo.
    const { top, end } = await at();
    check(Math.abs(gap) < 3 || (gap > 0 && end - top < 2), `${size}: «Azioni migliori ed errori» si apre tutto in vista`);
    check(await buttons(), `${size}: pulsanti interi con il dettaglio aperto`);
    await page.screenshot({ path: `prova/scorrimento-aperto-${id}-${height}.png` });

    const box = await list.boundingBox();
    const [x, low, high] = [box.x + box.width / 2, box.y + box.height - 12, box.y + 12];
    let p = await at();
    for (let k = 0; k < 10 && p.end - p.top >= 2; k++, p = await at()) await drag(x, low, high - low);
    check(p.end - p.top < 2, `${size}: con il dito si arriva in fondo`);
    check(await buttons(), `${size}: pulsanti interi in fondo`);
    for (let k = 0; k < 10 && p.top >= 2; k++, p = await at()) await drag(x, high, low - high);
    check(p.top < 2, `${size}: con il dito si torna in cima`);
    check(await page.evaluate(() => window.scrollY === 0 && document.documentElement.scrollTop === 0 && document.body.scrollTop === 0), `${size}: la pagina dietro resta ferma`);
  }
  await ctx.close();
}
await browser.close();
if (failed) process.exit(1);
console.log('Tutto a posto.');

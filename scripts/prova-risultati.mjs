// «Vai ai risultati» da eliminati: i risultati arrivano in un attimo e nel frattempo sullo schermo non si muove nulla.
// Uso: node scripts/prova-risultati.mjs [http://localhost:8787] (richiede playwright)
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
const page = await browser.newPage({ viewport: { width: 844, height: 390 }, locale: 'it-IT' });
page.on('pageerror', (e) => check(false, e.message));
await page.addInitScript(() => localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ practiced: true, light: true, seed: '42', difficulty: 'hard' })));

// La scena 3D non viene dipinta: senza scheda video ruberebbe il tempo al calcolo del resto della partita, che è ciò che si misura.
await page.addInitScript(() => {
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) WebGL2RenderingContext.prototype[k] = () => undefined;
});

/** Preme «Vai ai risultati» e annota ciò che cambia a schermo fino ai risultati. */
const skip = () => page.evaluate(() => new Promise((done) => {
  const seen = new Set();
  // `show` è solo il nome che rientra da sé sul telefono: mentre si guarda sono già tutti fuori.
  const look = () => `${document.getElementById('timer').textContent}|${document.getElementById('players').innerHTML.replace(/ ?\bshow\b/g, '').replaceAll('class=" ', 'class="').replaceAll(' class=""', '')}`;
  const start = performance.now();
  document.getElementById('spec-end').click();
  const first = look();
  const tick = () => {
    if (!document.getElementById('end').classList.contains('hidden')) return done({ ms: performance.now() - start, changes: seen.size });
    if (look() !== first) seen.add(look());
    if (performance.now() - start > 30000) return done({ ms: Infinity, changes: seen.size });
    requestAnimationFrame(tick);
  };
  tick();
}));
const judge = async (name) => {
  const { ms, changes } = await skip();
  check(ms < 5000, `${name}: risultati dopo ${Math.round(ms)} ms`);
  check(changes === 0, `${name}: tempo ed elenco fermi nell'attesa`);
  check(await page.locator('#end .winner').count() === 1, `${name}: un vincitore in classifica`);
  return (await page.locator('#end .winner').innerText()).trim();
};

await page.goto(base);
await page.click('#play');
// Chi spara di continuo si fa scoprire: prima o poi i bot lo eliminano.
const out = async () => page.locator('#spectator').isVisible();
const giveUp = Date.now() + 240000;
while (!(await out()) && Date.now() < giveUp) {
  // Eliminato per ultimo, o vincitore: la partita finisce lì e non c'è niente da guardare. Se ne gioca un'altra.
  if (await page.locator('#end').isVisible()) {
    await page.click('#again');
    continue;
  }
  await page.mouse.click(420, 180);
  await page.waitForTimeout(300);
}
check(await out(), 'eliminato dai bot');
await page.waitForTimeout(1000);
const winner = await judge('da eliminato');
await page.screenshot({ path: 'prova/risultati.png' });
/** Il riepilogo, aperto come lo aprirebbe chi gioca. */
const review = async () => {
  await page.click('#end-review summary');
  await page.waitForTimeout(700);
  return (await page.locator('#end-review .review').innerText()).trim();
};
const told = await review();
console.log(told);
check(await page.locator('#end-review .bad li').count() > 0, 'chi spara di continuo trova almeno un errore nel riepilogo');
await page.screenshot({ path: 'prova/riepilogo.png' });
await page.setViewportSize({ width: 844, height: 280 });
await page.waitForTimeout(400);
await page.screenshot({ path: 'prova/riepilogo-basso.png' });
await page.setViewportSize({ width: 844, height: 390 });

// Il link si apre più sotto, a partita chiusa: senza scheda video due scene 3D insieme non ce la fanno.
await page.evaluate(() => { navigator.share = async (d) => { window.shared = d.url; }; });
await page.click('#end-share');
await page.waitForFunction(() => window.shared);
const link = await page.evaluate(() => window.shared);

// Rivedendola si può saltare subito: deve vincere lo stesso agente.
await page.click('#watch-again');
await page.waitForTimeout(1500);
check(await judge('rivedendo la partita') === winner, 'rivedendo la partita vince lo stesso agente');
check(await review() === told, 'rivedendo la partita il riepilogo è lo stesso');

// Il link condiviso deve aprirsi, e raccontare la stessa partita.
await page.close();
const guest = await browser.newPage({ viewport: { width: 844, height: 390 }, locale: 'it-IT' });
guest.on('pageerror', (e) => check(false, e.message));
await guest.addInitScript(() => localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ light: true })));
await guest.goto(link);
await guest.locator('#film-start:enabled').click();
await guest.locator('#spec-end').click();
const heard = (await guest.locator('#film-agents .winner').innerText()).trim();
check(heard === winner || winner.startsWith('Tu'), `chi apre il link vede vincere ${heard}`);

await browser.close();
process.exit(failed ? 1 : 0);

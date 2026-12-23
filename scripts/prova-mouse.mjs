// Mira e sparo da PC, comunque risponda il browser alla richiesta di agganciare il mouse.
// Uso: node scripts/prova-mouse.mjs [http://localhost:8787] ["tolto subito"] (richiede playwright)
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
mkdirSync('prova', { recursive: true });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  if (!ok) failed = true;
};

/** Come il browser risponde a requestPointerLock. */
const LOCKS = {
  concesso: null,
  rifiutato: () => (Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('no', 'NotAllowedError'))),
  'senza risposta': () => (Element.prototype.requestPointerLock = () => new Promise(() => undefined)),
  'tolto subito': () => {
    const ask = Element.prototype.requestPointerLock;
    document.addEventListener('pointerlockchange', () => document.exitPointerLock());
    Element.prototype.requestPointerLock = function () { return ask.call(this); };
  },
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function tryLock(name, setup) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 560 } });
  page.on('pageerror', (e) => check(false, `${name}: ${e.message}`));
  await page.addInitScript(() => localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ tutorialSeen: true, low: true, seed: '42', difficulty: 'easy' })));
  if (setup) await page.addInitScript(setup);
  await page.goto(base);
  await page.click('#play');
  const sight = (cls) => page.waitForFunction((c) => document.getElementById('crosshair').classList.contains(c), cls, { timeout: 10000 }).then(() => true, () => false);
  // Dopo un clic la pistola torna nascosta solo se il colpo è partito.
  const shoots = async () => (await sight('ready')) && (await sight('idle'));
  await sight('idle');
  await page.waitForTimeout(800);
  await page.mouse.move(500, 250);
  await page.mouse.click(500, 250);
  check(await shoots(), `aggancio ${name}: il primo clic sul pascolo spara`);
  await page.mouse.click(520, 240);
  check(await shoots(), `aggancio ${name}: e anche il secondo`);
  await page.keyboard.press('KeyF');
  check(await shoots(), `aggancio ${name}: anche F spara`);
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.keyboard.press('Space');
  await page.mouse.click(500, 250);
  check(await shoots(), `aggancio ${name}: si spara anche di corsa e in salto`);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  if (setup) {
    await page.click('#b-fire', { timeout: 3000 }).catch(() => undefined);
    check(await shoots(), `aggancio ${name}: il pulsante SPARA si clicca e spara`);
    await page.mouse.move(500, 250);
    await page.mouse.down({ button: 'right' });
    check(await sight('ready'), `aggancio ${name}: il tasto destro mira`);
    await page.mouse.up({ button: 'right' });
  }
  check(await page.locator('#pausemenu').isHidden(), `aggancio ${name}: la partita non va in pausa da sola`);
  await page.screenshot({ path: `prova/mouse-${name.replace(' ', '-')}.png` });
  await page.close();
}

// Due alla volta: di più saturerebbero il processore senza scheda video.
const cases = Object.entries(LOCKS).filter(([name]) => !process.argv[3] || name === process.argv[3]);
await Promise.all([0, 1].map(async (k) => {
  for (const [name, setup] of cases.filter((_, i) => i % 2 === k)) await tryLock(name, setup);
}));
await browser.close();
process.exit(failed ? 1 : 0);

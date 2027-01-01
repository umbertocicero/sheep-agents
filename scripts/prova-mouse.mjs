// Mira e sparo da PC, comunque risponda il browser alla richiesta di agganciare il mouse.
// Uso: node scripts/prova-mouse.mjs [http://localhost:8787] ["rifiutato,tolto subito"] (richiede playwright)
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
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
  const page = await browser.newPage({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 0.5 });
  page.on('pageerror', (e) => check(false, `${name}: ${e.message}`));
  await page.addInitScript(() => localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ practiced: true, light: true, seed: '42', difficulty: 'easy' })));
  // Il gioco gira per intero ma la scena 3D non viene dipinta: senza scheda video farebbe pochi disegni al secondo,
  // e tra l'uno e l'altro il mirino passerebbe da pronto a nascosto senza che la prova lo veda.
  await page.addInitScript(() => {
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) WebGL2RenderingContext.prototype[k] = () => undefined;
  });
  // Il mirino pronto dura mezzo secondo: lo si annota nella pagina da prima del clic. Cominciando a guardare dopo,
  // con il processore occupato dall'altra partita che si carica, su GitHub il colpo era già partito.
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    const sight = document.getElementById('crosshair').classList;
    let ready = false;
    window.__shots = 0;
    new MutationObserver(() => {
      if (sight.contains('ready')) ready = true;
      else if (ready && sight.contains('idle')) {
        ready = false;
        window.__shots++;
      }
    }).observe(document.getElementById('crosshair'), { attributes: true, attributeFilter: ['class'] });
  }));
  if (setup) await page.addInitScript(setup);
  const sight = (cls) => page.waitForFunction((c) => document.getElementById('crosshair').classList.contains(c), cls, { timeout: 10000 }).then(() => true, () => false);
  // Dopo un clic la pistola torna nascosta solo se il colpo è partito.
  const shoots = async (act) => {
    const before = await page.evaluate(() => window.__shots);
    await act();
    return page.waitForFunction((n) => window.__shots > n, before, { timeout: 15000 }).then(() => true, () => false);
  };
  const start = async () => {
    await page.goto(base);
    await page.click('#play');
    await sight('idle');
    await page.waitForTimeout(800);
    await page.mouse.move(500, 250);
  };
  const step = async (what, act) => {
    let ok = false;
    // Chi spara a vuoto si fa scoprire: se i bot lo eliminano si riprova in una partita nuova.
    for (let i = 0; i < 4 && !ok; i++) {
      ok = await act();
      if (ok || !(await page.locator('#spectator').isVisible())) break;
      await start();
    }
    check(ok, `aggancio ${name}: ${what}`);
  };
  await start();
  await step('il primo clic sul pascolo spara', () => shoots(() => page.mouse.click(500, 250)));
  await step('e anche il secondo', () => shoots(() => page.mouse.click(520, 240)));
  await step('anche F spara', () => shoots(() => page.keyboard.press('KeyF')));
  await step('si spara anche di corsa e in salto', async () => {
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('KeyW');
    await page.keyboard.press('Space');
    const ok = await shoots(() => page.mouse.click(500, 250));
    await page.keyboard.up('KeyW');
    await page.keyboard.up('ShiftLeft');
    return ok;
  });
  if (setup) {
    await step('il pulsante SPARA si clicca e spara', () =>
      // Senza scheda video il gioco disegna di rado, e il clic aspetta due disegni: con 3 s scadeva spesso.
      shoots(() => page.click('#b-fire', { timeout: 15000 }).catch(() => undefined)));
    await step('il tasto destro mira', async () => {
      await page.mouse.move(500, 250);
      await page.mouse.down({ button: 'right' });
      const ok = await sight('ready');
      await page.mouse.up({ button: 'right' });
      return ok;
    });
  }
  check(await page.locator('#pausemenu').isHidden(), `aggancio ${name}: la partita non va in pausa da sola`);
  await page.close();
}

// Due alla volta: di più saturerebbero il processore senza scheda video.
const cases = Object.entries(LOCKS).filter(([name]) => !process.argv[3] || process.argv[3].split(',').includes(name));
if (!cases.length) throw new Error(`Casi: ${Object.keys(LOCKS).join(', ')}`);
await Promise.all([0, 1].map(async (k) => {
  for (const [name, setup] of cases.filter((_, i) => i % 2 === k)) await tryLock(name, setup);
}));
await browser.close();
process.exit(failed ? 1 : 0);

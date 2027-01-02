// Comandi del telefono in una partita vera, con tocchi veri e più dita insieme, su schermi diversi.
// Uso: npm run dev, poi node scripts/prova-comandi.mjs [http://localhost:5173] (richiede playwright). Le immagini finiscono in prova/.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:5173';
mkdirSync('prova', { recursive: true });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  failed ||= !ok;
};
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

/** Le immagini una alla volta: senza scheda video cinque partite che disegnano insieme bloccano tutto oltre i 30 s. */
let busy = Promise.resolve();
const oneAtATime = (job) => (busy = busy.then(job));

/** Anche gli avvii: finché la partita non comincia il gioco disegna, e cinque caricamenti insieme su GitHub superavano i 30 s. */
let starting = Promise.resolve();
const startAlone = (job) => (starting = starting.then(job));

/** `bar`: spazio preso dall'indicatore Home, `side`: isola e bordi arrotondati. */
async function open({ width, height, bar = 0, side = 0 }, scale = 1) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: scale, locale: 'it-IT' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(false, e.message));
  await page.addInitScript(() => localStorage.setItem('sheep-agents-settings-v1', JSON.stringify({ practiced: true, light: true, seed: '42', difficulty: 'easy' })));
  // Solo qui il gioco mostra la partita in corso, per controllare che cosa è successo davvero.
  await page.route(/\/src\/main\.ts/, async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, body: `${await r.text()}\n;window.__game = { get match() { return match; }, input, renderer };` });
  });
  await startAlone(async () => {
    await page.goto(base);
    await page.locator('#boot.done').waitFor({ state: 'attached' });
    await page.addStyleTag({ content: `:root { --sb: ${bar}px !important; --sl: ${side}px !important; --sr: ${side}px !important; }` });
    await page.evaluate(() => {
      document.getElementById('play').click();
      // I bot stanno a guardare: qui si provano i comandi, non la partita.
      const { match, renderer } = window.__game;
      // Senza scheda video disegnare è lentissimo: si disegna solo per le immagini.
      const gl = renderer.renderer;
      const draw = gl.render.bind(gl);
      window.__draw = false;
      gl.render = (...a) => window.__draw && draw(...a);
      // Né spaventi a caso: il gregge in fuga porterebbe via la pecora da prendere.
      match.sim.scheduledEvents = false;
      // Da ferma la propria pecora ogni tanto si volta a guardare altrove, a caso: PRENDI e TOSA sparirebbero sotto il dito.
      match.head.random = () => 0.5;
      // Mentre aspetta il suo turno per l'immagine la partita sta ferma: la lana ricrescerebbe, e l'immagine sarebbe di un altro momento.
      const step = match.sim.step.bind(match.sim);
      match.sim.step = (c) => (window.__hold ? [] : step(c));
      for (const b of match.bots) b.think = () => ({ id: b.id, moveX: 0, moveZ: 0, run: false, graze: true, bleat: false, jump: false, dance: false, grab: false, shear: false, struggle: false, aim: false, fire: false, lookYaw: 0, lookPitch: 0, aimYaw: 0, aimSlope: 0, aimFrom: null });
    });
  });
  await page.waitForTimeout(600);
  const cdp = await ctx.newCDPSession(page);
  const fingers = new Map();
  const send = (type, points, timestamp) => cdp.send('Input.dispatchTouchEvent', { type, timestamp, touchPoints: points.map(([id, [x, y]]) => ({ id, x, y })) });
  const t = {
    page, ctx,
    down: async (id, x, y) => { fingers.set(id, [x, y]); await send('touchStart', [...fingers]); },
    move: async (id, x, y) => { fingers.set(id, [x, y]); await send('touchMove', [...fingers]); },
    // Con altre dita ancora giù, Chromium vuole l'elenco di quelle che si staccano.
    up: async (id) => { const p = fingers.get(id); fingers.delete(id); await send('touchEnd', fingers.size ? [[id, p]] : []); },
    /** Un tocco di 60 ms per il gioco, anche se il processore è occupato e il dito si stacca molto più tardi. */
    peck: async (x, y) => { const now = Date.now() / 1000; await send('touchStart', [[1, [x, y]]], now); await send('touchEnd', [], now + 0.06); },
    /** Aspetta secondi di gioco: senza scheda video scorrono più piano di quelli veri. */
    wait: (secs) => page.evaluate((n) => new Promise((done) => {
      const { match } = window.__game;
      const end = match.sim.time + n;
      const look = () => (match.sim.time >= end ? done() : requestAnimationFrame(look));
      look();
    }), secs),
    at: async (id) => { const b = await page.locator(`#b-${id}`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; },
    tap: async (id, finger = 9) => { await t.down(finger, ...(await t.at(id))); await page.waitForTimeout(60); await t.up(finger); },
    pads: () => page.evaluate(() => [...document.querySelectorAll('#buttons .act:not(.away)')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.id.slice(2)).sort().join(' ')),
    /** Aspetta che i pulsanti siano questi: su un processore lento si aggiornano tardi. `loose`: PRENDI e TOSA non contano, una pecora può passare di lì. */
    shows: async (pads, loose = false) => {
      let now = '';
      for (const end = Date.now() + 60000; Date.now() < end; await page.waitForTimeout(100)) {
        now = await t.pads();
        if (loose) now = now.replace(/grab |shear ?/g, '').trim();
        if (now === pads) return true;
      }
      console.log(`    si vedono invece: ${now}`);
      return false;
    },
    until: (f, arg) => page.waitForFunction(f, arg, { timeout: 60000 }).then(() => true, () => false),
    me: () => page.evaluate(() => { const { match: m, renderer } = window.__game; const p = m.sim.player; return { x: p.x, z: p.z, v: Math.hypot(p.vx, p.vz), yaw: renderer.rig.yaw, shots: p.agent.shotsFired, carrying: p.carrying }; }),
    shot: async (n) => {
      await page.evaluate(() => { window.__hold = true; });
      await oneAtATime(async () => {
        await page.evaluate(() => new Promise((done) => {
          window.__draw = true;
          // Un fotogramma basta, e poi non si disegna più: su GitHub ognuno costa anche 7 secondi.
          let k = 1;
          const next = () => {
            if (k--) requestAnimationFrame(next);
            else { window.__draw = false; done(); }
          };
          next();
        }));
        await page.screenshot({ path: `prova/comandi-${n}.png` });
      });
      await page.evaluate(() => { window.__hold = false; });
    },
    /** Una pecora vera a un passo, davanti al muso, che non si muove. */
    bring: () => page.evaluate(() => {
      const { match: m, renderer } = window.__game;
      const p = m.sim.player;
      const o = m.sim.sheep.find((s) => s.alive && !s.agent && s.shear < 1 && s.toss === 0 && s !== window.__pinned);
      m.sim.panic = null;
      // Una sola alla volta: con due, ognuna allontanerebbe l'altra.
      window.__pinned = o;
      const pin = () => {
        if (o.toss > 0 || window.__free || window.__pinned !== o) return;
        o.x = o.px = p.x + Math.sin(renderer.rig.yaw) * 1.1;
        o.z = o.pz = p.z + Math.cos(renderer.rig.yaw) * 1.1;
        o.vx = o.vz = 0;
        // Di spalle: se vedesse le forbici potrebbe scappare.
        o.yaw = o.pyaw = o.headYaw = renderer.rig.yaw;
        // Le altre stanno alla larga: una di passaggio, più vicina, prenderebbe il suo posto nei pulsanti.
        for (const s of m.sim.sheep) {
          const d = Math.hypot(s.x - p.x, s.z - p.z) || 1;
          if (s === o || s === p || d > 4) continue;
          s.x = s.px = p.x + ((s.x - p.x) / d) * 4;
          s.z = s.pz = p.z + ((s.z - p.z) / d) * 4;
        }
      };
      // A ogni passo della simulazione e non a ogni disegno: su un processore lento tra un disegno e l'altro ne passano molti, e si allontanerebbe.
      const step = m.sim.step.bind(m.sim);
      m.sim.step = (c) => { pin(); const e = step(c); pin(); return e; };
      pin();
      return o.id;
    }),
  };
  return t;
}

/** Nessun pulsante tocca un altro, il bordo, l'elenco, il tempo o il joystick a riposo. */
async function clear(t, name) {
  const bad = await t.page.evaluate(async () => {
    const moving = () => document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity);
    await new Promise((done) => requestAnimationFrame(done));
    await Promise.all(moving().map((a) => a.finished.catch(() => undefined)));
    const box = (e) => e.getBoundingClientRect();
    const acts = [...document.querySelectorAll('#buttons .act:not(.away)')].filter((e) => getComputedStyle(e).display !== 'none');
    const out = [];
    const safe = (k) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(k)) || 0;
    acts.forEach((a, i) => {
      const r = box(a);
      if (r.width < 44) out.push(`${a.id} piccolo ${r.width}`);
      if (r.right > innerWidth - safe('--sr') - 8 || r.bottom > innerHeight - safe('--sb') - 8 || r.top < 8) out.push(`${a.id} sul bordo`);
      for (const b of acts.slice(i + 1)) {
        const q = box(b);
        const gap = Math.hypot(r.x + r.width / 2 - q.x - q.width / 2, r.y + r.height / 2 - q.y - q.height / 2) - (r.width + q.width) / 2;
        if (gap < 6) out.push(`${a.id} e ${b.id} a ${gap.toFixed(1)} px`);
      }
      for (const o of document.querySelectorAll('#players li, #timer, #pause, #joy')) {
        const q = box(o);
        if (r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top) out.push(`${a.id} su ${o.id || 'elenco'}`);
      }
    });
    const j = box(document.getElementById('joy'));
    for (const o of document.querySelectorAll('#players li')) {
      const q = box(o);
      if (j.left < q.right && j.right > q.left && j.top < q.bottom && j.bottom > q.top) out.push('joystick sull’elenco');
    }
    // L'avviso più lungo, senza far passare un fotogramma.
    const tell = document.getElementById('tell');
    const [was, on] = [tell.textContent, tell.classList.contains('on')];
    tell.textContent = 'Sei fermo mentre il gregge scappa';
    tell.classList.add('on');
    const q = box(tell);
    const hits = (r) => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top;
    if (innerWidth > 700 && hits(j)) out.push('avviso sul joystick');
    for (const a of acts) if (hits(box(a))) out.push(`avviso su ${a.id}`);
    tell.textContent = was;
    tell.classList.toggle('on', on);
    return out;
  });
  check(bad.length === 0, `${name}: niente si sovrappone${bad.length ? `: ${bad.join(', ')}` : ''}`);
}

// ---------------------------------------------------------------- schermi
const SCREENS = [
  ['iphone-se', { width: 568, height: 320 }], ['iphone-safari', { width: 844, height: 280, bar: 21, side: 47 }], ['iphone', { width: 844, height: 390, bar: 21, side: 47 }],
  ['android-lungo', { width: 915, height: 412 }], ['tablet', { width: 1180, height: 820, bar: 20 }],
];
const only = process.argv[3];
await Promise.all(SCREENS.filter(([n]) => !only || n === only || only === 'schermi').map(async ([name, size]) => {
  const t = await open(size);
  await clear(t, `${name}, calmo`);
  await t.bring();
  await t.until(() => !document.getElementById('b-shear').classList.contains('away'));
  await t.page.waitForTimeout(400);
  await clear(t, `${name}, pecora vicina`);
  await t.shot(name);
  await t.tap('more');
  await t.page.waitForTimeout(400);
  await clear(t, `${name}, «Altro» aperto`);
  await t.ctx.close();
}));

// ---------------------------------------------------------------- azioni
/** `scale`: 2 per immagini da mostrare. */
const scale = Number(process.argv[4] ?? 0.5);
async function walkAndShoot() {
  const t = await open({ width: 844, height: 390 }, scale);
  const { shot } = t;
  check(await t.shows('aim graze more run', true), 'da fermi: MIRA, CORRI, BRUCA e «Altro»');

  await t.down(1, 200, 300);
  await t.move(1, 200, 245);
  const a = await t.me();
  await t.down(2, 560, 120);
  for (let i = 1; i <= 8; i++) { await t.move(2, 560 + i * 10, 120); await t.page.waitForTimeout(40); }
  await t.wait(1);
  const b = await t.me();
  const gone = Math.hypot(a.x - b.x, a.z - b.z);
  check(gone > 0.1 && Math.abs(a.yaw - b.yaw) > 0.1, `si cammina e si gira la visuale insieme (${gone.toFixed(1)} m, ${Math.abs(a.yaw - b.yaw).toFixed(1)} rad)`);
  await t.up(2);

  await t.move(1, 200, 205);
  await t.until(() => window.__game.input.running);
  await t.wait(0.7);
  const c = await t.me();
  check(c.v > b.v * 1.5, `spingendo il joystick si corre (${b.v.toFixed(1)} → ${c.v.toFixed(1)} m/s)`);
  check(await t.shows('aim graze jump more run', true), 'correndo compare SALTA');
  await shot('corsa');
  await t.tap('graze');
  await t.wait(0.9);
  check((await t.me()).v < 0.1 && (await t.page.evaluate(() => window.__game.input.grazeToggle)), 'BRUCA ferma chi corre, con il dito ancora sul joystick');
  await t.up(1);
  await t.tap('graze');

  await t.down(1, 200, 300);
  await t.move(1, 250, 300);
  await t.tap('aim');
  check(await t.until(() => document.getElementById('b-fire').classList.contains('ready')), 'MIRA diventa SPARA, rosso quando la pistola è pronta');
  await t.wait(0.2);
  await shot('mira');
  await clear(t, 'in mira');
  const [fx, fy] = await t.at('fire');
  const d = await t.me();
  await t.down(3, fx, fy);
  for (let i = 1; i <= 5; i++) { await t.move(3, fx - i * 8, fy); await t.page.waitForTimeout(40); }
  await t.wait(0.3);
  const held = await t.me();
  check(held.shots === d.shots && Math.abs(held.yaw - d.yaw) > 0.03 && held.v > 0.1, 'tenendo SPARA si corregge la mira camminando');
  await t.up(3);
  check(await t.until((n) => window.__game.match.sim.player.agent.shotsFired > n, d.shots), 'al rilascio spara');
  check((await t.me()).v > 0.1, 'e non smette di camminare');
  await t.up(1);
  await t.tap('aim');
  check(await t.until(() => document.getElementById('b-aim').classList.contains('main')), 'RIPONI rimette via la pistola');

  await t.ctx.close();
}

/** L'elenco degli agenti: solo testine, i nomi con un tocco; il dito che ci cammina sopra non li chiama. */
async function names() {
  const t = await open({ width: 844, height: 390 }, scale);
  const width = () => t.page.evaluate(() => Math.round(document.getElementById('players').getBoundingClientRect().width));
  const narrow = () => document.getElementById('players').getBoundingClientRect().width < 50;
  check(await width() > 80, 'a inizio partita si leggono i nomi');
  check(await t.until(narrow), `poi restano le testine (${await width()} px)`);
  await t.shot('testine');
  await t.down(1, 30, 150);
  await t.move(1, 30, 110);
  await t.wait(0.5);
  check((await t.me()).v > 0.1, 'il joystick parte anche da sopra l’elenco');
  await t.up(1);
  await t.page.waitForTimeout(400);
  check(await t.page.evaluate(narrow), 'e camminando i nomi non escono');
  // Si comincia a guardare prima del tocco: su un processore lento i nomi potrebbero uscire e rientrare senza farsi vedere.
  const shown = t.until(() => document.getElementById('players').getBoundingClientRect().width > 80);
  await t.peck(30, 150);
  check(await shown, 'un tocco sull’elenco mostra i nomi');
  check(await t.until(narrow), 'e dopo un po’ rientrano');
  await t.ctx.close();
}

async function grabAndShear() {
  const t = await open({ width: 844, height: 390 }, scale);
  const { shot } = t;
  await t.bring();
  check(await t.until(() => ['b-grab', 'b-shear'].every((i) => !document.getElementById(i).classList.contains('away'))), 'vicino a una pecora compaiono PRENDI e TOSA');
  await t.wait(0.3);
  await shot('vicino');
  await t.tap('shear');
  check(await t.until(() => window.__game.match.sim.player.shearing >= 0), 'TOSA comincia');
  await t.wait(1.2);
  await shot('tosa');
  check(await t.until(() => window.__game.match.sim.sheep.some((s) => s.shear >= 1)), 'e finisce');
  check(await t.until(() => document.getElementById('b-shear').classList.contains('away') && !document.getElementById('b-grab').classList.contains('away')), 'già tosata: resta solo PRENDI');

  await t.tap('grab');
  check(await t.until(() => window.__game.match.sim.player.carrying >= 0), 'PRENDI la prende');
  check(await t.until(() => document.getElementById('b-grab').classList.contains('main')), 'e diventa LANCIA, nel posto principale');
  await t.wait(2.3);
  await shot('lancia');
  check(await t.shows('grab more'), 'con una pecora in braccio restano LANCIA e «Altro»');
  await t.down(1, 200, 300);
  await t.move(1, 200, 250);
  const [gx, gy] = await t.at('grab');
  await t.down(4, gx, gy);
  const e = await t.me();
  for (let i = 1; i <= 5; i++) { await t.move(4, gx - i * 8, gy); await t.page.waitForTimeout(40); }
  await t.wait(0.3);
  const f = await t.me();
  check(f.carrying >= 0 && Math.abs(f.yaw - e.yaw) > 0.03 && f.v > 0.05, 'tenendo LANCIA si sceglie dove, camminando');
  await t.page.evaluate(() => { window.__free = true; });
  await t.up(4);
  check(await t.until(() => window.__game.match.sim.player.carrying < 0), 'al rilascio la lancia');
  await t.up(1);

  // Verso il recinto, appena presa: un tocco secco basta, senza aspettare.
  await t.page.evaluate(() => {
    const { match: m, renderer } = window.__game;
    const p = m.sim.player;
    window.__free = false;
    Object.assign(p, { x: 0, px: 0, z: m.sim.world.halfD - 6, pz: m.sim.world.halfD - 6, yaw: 0, pyaw: 0 });
    renderer.rig.yaw = 0;
  });
  await t.bring();
  await t.until(() => window.__game.match.sim.time > window.__game.match.sim.player.agent.grabReadyAt && !document.getElementById('b-grab').classList.contains('away'));
  await t.tap('grab');
  await t.until(() => document.getElementById('b-grab').classList.contains('main'));
  // Chi gioca ci mette un attimo a vedere che PRENDI è diventato LANCIA.
  await t.wait(0.3);
  await t.page.evaluate(() => {
    const { sim } = window.__game.match;
    const step = sim.step.bind(sim);
    sim.step = (c) => {
      if (c.some((k) => k.id === sim.player.id && k.grab)) window.__tapAt ??= sim.time;
      const e = step(c);
      if (sim.player.carrying < 0) window.__thrownAt ??= sim.time;
      return e;
    };
  });
  await t.tap('grab');
  const thrown = await t.until(() => window.__thrownAt);
  const late = await t.page.evaluate(() => window.__thrownAt - window.__tapAt);
  check(thrown && late < 0.15, `vicino al recinto un tocco solo su LANCIA la lancia subito (${late.toFixed(2)} s)`);
  await t.ctx.close();
}

async function menuAndBreakFree() {
  const t = await open({ width: 844, height: 390 }, scale);
  const { shot } = t;
  await t.tap('more');
  await t.wait(0.4);
  check(await t.shows('aim bleat dance jump more run'), '«Altro» apre BELA, BALLA e SALTA');
  await shot('altro');
  await t.tap('dance');
  check(await t.until(() => window.__game.match.sim.player.dance > 0), 'BALLA balla');
  check(await t.until(() => !document.getElementById('buttons').classList.contains('open')), 'e il menu si chiude');
  await t.wait(0.3);
  await t.down(5, ...(await t.at('more')));
  await t.wait(0.2);
  await t.move(5, ...(await t.at('jump')));
  await t.up(5);
  check(await t.until(() => window.__game.match.sim.player.jump > 0), 'tenendo «Altro» e scivolando su SALTA si salta');
  await t.wait(1.8);

  // Un agente ci prende: la stessa presa che farebbe un bot.
  await t.page.evaluate(() => {
    const { match: m } = window.__game;
    const p = m.sim.player;
    const bot = m.bots[0];
    const s = m.sim.sheep[bot.id];
    const calm = bot.think;
    let n = 0;
    s.x = s.px = p.x + 1; s.z = s.pz = p.z; s.agent.grabReadyAt = 0;
    bot.think = () => ({ ...calm(), graze: false, grab: p.heldBy < 0 && n++ % 5 === 0, lookYaw: Math.atan2(p.x - s.x, p.z - s.z) });
  });
  check(await t.until(() => document.getElementById('b-free').classList.contains('main')), 'presi in braccio compare LIBERATI');
  const [fx, fy] = await t.at('free');
  for (let i = 0; i < 6; i++) await t.tap('free');
  await shot('liberati');
  check(await t.shows('free'), 'e nient’altro');
  for (let i = 0; i < 90 && (await t.page.evaluate(() => window.__game.match.sim.player.heldBy >= 0)); i++) {
    await t.down(9, fx, fy);
    await t.up(9);
  }
  check(await t.page.evaluate(() => window.__game.match.sim.player.heldBy < 0), 'toccando in fretta ci si libera');

  await t.until(() => window.__game.match.sim.player.toss === 0);
  await t.down(1, 200, 300);
  await t.move(1, 200, 250);
  await t.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await t.wait(0.7);
  check((await t.me()).v < 0.1 && !(await t.page.locator('#joy.live').count()), 'perso il fuoco la pecora si ferma');
  await t.ctx.close();
}
if (!only || only === 'azioni') await Promise.all([walkAndShoot(), names(), grabAndShear(), menuAndBreakFree()]);
await browser.close();
if (failed) process.exit(1);
console.log('Tutto a posto.');

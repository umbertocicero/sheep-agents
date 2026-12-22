import './style.css';
import { Sfx } from './audio/sfx';
import { cloneConfig, type Difficulty } from './config';
import { setupFullscreen } from './game/fullscreen';
import { fmtTime, type Hud } from './game/hud';
import { Match, type MatchSummary } from './game/match';
import { CUE_LABEL } from './game/coach';
import { Input, type ButtonAction } from './input/input';
import { OnlineUi } from './net/onlineUi';
import { GameRenderer } from './render/renderer';
import type { GameMode } from './sim/modes/gameMode';
import { randomSeed } from './sim/rng';
import { points, pointsLabel } from './sim/score';
import { Simulation } from './sim/simulation';
import { PANIC_KINDS, type PanicKind } from './sim/types';
import { World } from './sim/world';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);

// Blocca zoom/scroll di Safari iOS.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest('.scroll')) e.preventDefault();
}, { passive: false });

interface Settings {
  difficulty: Difficulty;
  dist: number;
  sens: number;
  vol: number;
  low: boolean;
  seed: string;
  tutorialSeen: boolean;
}

const KEY = 'sheep-agents-settings-v1';
const cfg = cloneConfig();
const settings: Settings = {
  difficulty: 'medium', dist: cfg.camera.distance, sens: 1, vol: 0.8, low: false, seed: '', tutorialSeen: false,
  ...(JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Settings>),
};
const save = () => localStorage.setItem(KEY, JSON.stringify(settings));

const canvas = $<HTMLCanvasElement>('c');
const world = new World(cfg);
const renderer = new GameRenderer(canvas, world, cfg, cfg.flock.total);
if (settings.low) renderer.setLowQuality(true);
const sfx = new Sfx();
sfx.setVolume(settings.vol);
const input = new Input($('touch'), $('joy'), $('knob'), canvas);
input.sensitivity = settings.sens;
renderer.rig.distance = settings.dist;

const hud: Hud = {
  timer: $('timer'), agents: $('agents'), revealed: $('revealed'), toast: $('toast'),
  crosshair: $('crosshair'), fire: $('b-fire'), aim: $('b-aim'), run: $('b-run'), graze: $('b-graze'), jump: $('b-jump'), dance: $('b-dance'), buttons: $('buttons'), spectator: $('spectator'), fps: $('fps'),
};
for (const el of Array.from(document.querySelectorAll<HTMLElement>('#buttons .act'))) {
  if (el === hud.fire) input.bindFire(el);
  else input.bindButton(el, el.dataset.a as ButtonAction);
}
input.onAction = () => sfx.unlock();

let match: Match | null = null;
let state: 'menu' | 'tutorial' | 'playing' | 'paused' | 'end' | 'online' = 'menu';
let showAgents = false;
let showFps = false;

// ------------------------------------------------------------ gregge del menu
const flockOnly: GameMode = { id: 'demo', name: 'Demo', duration: 1e9, assignRoles: () => undefined, evaluate: () => null };
let demo = new Simulation({ seed: randomSeed(), mode: flockOnly });
let demoAcc = 0;
let demoAngle = 0;

function renderDemo(dt: number, wall: number): void {
  demoAcc += Math.min(dt, 0.25);
  while (demoAcc >= demo.dt) {
    for (const e of demo.step([])) if (e.type === 'panic') renderer.env.slamGate(e.x);
    demoAcc -= demo.dt;
  }
  demoAngle += dt * 0.05;
  let cx = 0;
  let cz = 0;
  for (const s of demo.sheep) {
    cx += s.x;
    cz += s.z;
  }
  cx /= demo.sheep.length;
  cz /= demo.sheep.length;
  renderer.renderFree(demo, demoAcc / demo.dt, dt, wall, cx + Math.sin(demoAngle) * 22, 14, cz + Math.cos(demoAngle) * 22, cx, 0.5, cz);
}

// ------------------------------------------------------------ menu
function selectDifficulty(d: Difficulty): void {
  settings.difficulty = d;
  save();
  for (const b of Array.from(document.querySelectorAll<HTMLElement>('#difficulty button'))) {
    b.classList.toggle('sel', b.dataset.d === d);
  }
}
selectDifficulty(settings.difficulty);
for (const b of Array.from(document.querySelectorAll<HTMLElement>('#difficulty button'))) {
  b.addEventListener('click', () => {
    sfx.unlock();
    sfx.ui();
    selectDifficulty(b.dataset.d as Difficulty);
  });
}

function goMenu(): void {
  state = 'menu';
  match = null;
  input.enabled = false;
  input.reset();
  input.releasePointerLock();
  sfx.stopAmbient();
  for (const id of ['hud', 'tutorial', 'pausemenu', 'end', 'settings', 'credits', 'multi', 'lobby', 'results', 'online-menu', 'link-lost']) show(id, false);
  show('menu', true);
  demo = new Simulation({ seed: randomSeed(), mode: flockOnly });
  renderer.resetMatch(demo.sheep.length, demo.world);
}

const online = new OnlineUi({
  renderer, input, sfx, hud, show,
  enter: () => {
    state = 'online';
    match = null;
    show('debug', false);
    show('spec-end', false);
  },
  showFps: () => showFps,
  exit: goMenu,
});

function playSolo(): void {
  sfx.unlock();
  sfx.ui();
  if (!settings.tutorialSeen) startTutorial(true);
  else startMatch();
}
$('play').addEventListener('click', playSolo);
$('open-tutorial').addEventListener('click', () => {
  sfx.unlock();
  startTutorial(false);
});
$('open-settings').addEventListener('click', () => {
  sfx.unlock();
  ($('set-dist') as HTMLInputElement).value = String(settings.dist);
  ($('set-sens') as HTMLInputElement).value = String(settings.sens);
  ($('set-vol') as HTMLInputElement).value = String(settings.vol);
  ($('set-low') as HTMLInputElement).checked = settings.low;
  ($('set-seed') as HTMLInputElement).value = settings.seed;
  show('settings', true);
});
$('close-settings').addEventListener('click', () => {
  settings.dist = Number(($('set-dist') as HTMLInputElement).value);
  settings.sens = Number(($('set-sens') as HTMLInputElement).value);
  settings.vol = Number(($('set-vol') as HTMLInputElement).value);
  const low = ($('set-low') as HTMLInputElement).checked;
  if (low !== settings.low) renderer.setLowQuality(low);
  settings.low = low;
  settings.seed = ($('set-seed') as HTMLInputElement).value.trim();
  renderer.rig.distance = settings.dist;
  input.sensitivity = settings.sens;
  sfx.setVolume(settings.vol);
  save();
  sfx.ui();
  show('settings', false);
});
$('open-credits').addEventListener('click', () => show('credits', true));
$('close-credits').addEventListener('click', () => show('credits', false));
setupFullscreen(Array.from(document.querySelectorAll<HTMLElement>('.fs-btn')), () => show('fs-help', true));
$('close-fs-help').addEventListener('click', () => show('fs-help', false));

// ------------------------------------------------------------ tutorial (max 20 s)
const TUTORIAL = [
  {
    t: 'Sei un agente sotto la lana',
    p: ['Nel gregge di 50 pecore si nascondono 6 agenti. Tu sei uno di loro.', 'Confonditi: bruca, cammina piano, fermati, guardati intorno, bela.', 'Balle, trattori e tronchi ti coprono: usali, ma non restarci da solo.'],
  },
  {
    t: 'Quando il gregge si spaventa, imitalo!',
    p: ['Abbaio → stringetevi · Tuono → al fienile · Secchio → fermo 1 s, poi via', 'Cancello che sbatte → lato opposto · Sparo → fuga caotica.', 'Il gioco non ti muove da solo: chi sbaglia si fa notare.'],
  },
  {
    t: 'Comandi',
    p: ['Joystick a sinistra · trascina a destra per guardare (pizzica = zoom).', 'BRUCA, BELA, CORRI. SALTA: in corsa rotoli, BALLA: un balletto. Ma saltano e ballano solo gli agenti! Quando muovi la visuale la testa la segue: non fissare nessuno.'],
  },
  {
    t: 'Mira e spara',
    p: ['MIRA estrae la pistola (0,6 s) e ti rende visibile. Tieni SPARA, trascina per correggere e lascia per sparare.', "Mirino rosso: colpirai lei. Sbarrato: un'altra pecora è in mezzo.", 'Ogni sparo ti rivela per 3 s, 5 in più se colpisci una pecora vera. A vuoto rompe alberi, trattori e staccionate.', "Vince l'ultimo in piedi. A tempo scaduto: agente +3, pecora vera −1."],
  },
];
let tutStart = 0;
let tutThenPlay = false;
let tutStep = -1;
const TUT_STEP = 5;

function startTutorial(thenPlay: boolean): void {
  state = 'tutorial';
  tutThenPlay = thenPlay;
  tutStart = performance.now() / 1000;
  tutStep = -1;
  show('menu', false);
  show('tutorial', true);
}

function updateTutorial(now: number): void {
  const t = now - tutStart;
  const step = Math.min(TUTORIAL.length - 1, Math.floor(t / TUT_STEP));
  if (step !== tutStep) {
    tutStep = step;
    const s = TUTORIAL[step];
    $('tut-step').innerHTML = `<h2>${s.t}</h2>${s.p.map((x) => `<p>${x}</p>`).join('')}`;
  }
  $('tut-progress').style.width = `${Math.min(100, (t / (TUT_STEP * TUTORIAL.length)) * 100)}%`;
  if (t >= TUT_STEP * TUTORIAL.length) endTutorial();
}

function endTutorial(): void {
  settings.tutorialSeen = true;
  save();
  show('tutorial', false);
  if (tutThenPlay) startMatch();
  else goMenu();
}
$('tut-skip').addEventListener('click', () => endTutorial());

// ------------------------------------------------------------ partita
function startMatch(): void {
  const fixed = settings.seed && /^\d+$/.test(settings.seed) ? Number(settings.seed) >>> 0 : null;
  const seed = fixed ?? randomSeed();
  input.reset();
  match = new Match(seed, settings.difficulty, renderer, input, sfx, hud);
  match.showFps = showFps;
  renderer.sheep.showAgents = showAgents;
  renderer.rig.distance = settings.dist;
  match.onEnd = (s) => showEnd(s);
  match.onLowFps = () => {
    if (!settings.low) {
      settings.low = true;
      save();
      renderer.setLowQuality(true);
    }
  };
  state = 'playing';
  input.enabled = true;
  for (const id of ['menu', 'tutorial', 'pausemenu', 'end', 'settings', 'credits', 'multi']) show(id, false);
  show('hud', true);
  show('spec-end', true);
  sfx.unlock();
  sfx.startAmbient();
}

function pause(): void {
  if (state === 'online') online.openMenu();
  if (state !== 'playing' || !match) return;
  state = 'paused';
  match.paused = true;
  input.enabled = false;
  input.reset();
  input.releasePointerLock();
  show('pausemenu', true);
}

function resume(): void {
  if (state !== 'paused' || !match) return;
  state = 'playing';
  match.paused = false;
  input.enabled = true;
  sfx.resume();
  show('pausemenu', false);
}

input.onPause = () => (state === 'paused' ? resume() : pause());
$('pause').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  pause();
});
$('resume').addEventListener('click', resume);
$('spec-end').addEventListener('click', () => {
  sfx.ui();
  match?.stopWatching();
});
window.addEventListener('keydown', (e) => {
  // Invio serve anche a sparare: appena eliminati non deve saltare tutto.
  if (e.code === 'Enter' && !e.repeat && state === 'playing' && match?.watchingFreely) match.stopWatching();
});
$('quit').addEventListener('click', goMenu);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (state === 'playing') pause();
    sfx.suspend();
  } else {
    sfx.resume();
    online.wake();
  }
});
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && (state === 'playing' || (state === 'online' && input.enabled)) && matchMedia('(pointer: fine)').matches) {
    // Esc in pointer lock: il browser rilascia il puntatore, noi mettiamo in pausa.
    pause();
  }
});

// ------------------------------------------------------------ fine partita
const REASON: Record<string, string> = {
  'last-standing': "Ultimo agente rimasto nel pascolo.",
  'timeout-points': 'Tempo scaduto: vince chi ha più punti o, se pari, più agenti eliminati.',
  'timeout-draw': 'Tempo scaduto: parità in testa.',
  'all-dead': 'Non è rimasto nessun agente.',
};

function showEnd(s: MatchSummary): void {
  state = 'end';
  input.enabled = false;
  input.reset();
  input.releasePointerLock();
  show('hud', false);
  const title = $('end-title');
  title.className = s.playerWon ? 'win' : s.draw ? '' : 'lose';
  title.textContent = s.playerWon ? 'Vittoria!' : s.draw ? 'Pareggio' : 'Sconfitta';
  let reason = REASON[s.result.reason] ?? '';
  if (s.result.reason === 'timeout-points' && !s.playerWon) reason = 'Tempo scaduto: un altro agente è davanti in classifica.';
  if (s.died) {
    const after: Record<string, string> = {
      'last-standing': ' Ha vinto l’ultimo agente rimasto.',
      'timeout-points': ' A tempo scaduto ha vinto chi aveva più punti.',
      'timeout-draw': ' Gli altri hanno pareggiato.',
    };
    reason = `Sei finito a zampe all’aria.${after[s.result.reason] ?? ''}`;
  }
  $('end-reason').textContent = reason;
  $('end-stats').innerHTML = [
    pointsLabel(points(s)),
    `Sopravvissuto ${fmtTime(s.survived)}`,
    `Agenti eliminati ${s.kills}`,
    `Colpi sparati ${s.shotsUsed}`,
    `Pecore innocenti ${s.innocent}`,
  ].map((x) => `<span>${x}</span>`).join('');
  const items: string[] = [];
  if (s.died && s.opinion.topCue) {
    items.push(`<li><b>Indizio principale per i bot: ${CUE_LABEL[s.opinion.topCue]}</b></li>`);
  } else if (s.opinion.topCue && s.opinion.max > 20) {
    items.push(`<li><b>I bot ti tenevano d'occhio soprattutto perché ${CUE_LABEL[s.opinion.topCue]}</b></li>`);
  }
  if (s.opinion.watchers > 0) items.push(`<li>${s.opinion.watchers === 1 ? '1 bot sospettava' : `${s.opinion.watchers} bot sospettavano`} di te ${s.died ? 'quando sei caduto' : 'a fine partita'}</li>`);
  for (const m of s.mistakes.slice(0, 12)) items.push(`<li>${m}</li>`);
  if (s.mistakes.length > 12) items.push(`<li>…e altri ${s.mistakes.length - 12}</li>`);
  if (items.length === 0) items.push('<li class="good">Mimetizzazione perfetta: nessun errore evidente!</li>');
  $('end-mistakes').innerHTML = items.join('');
  $('end-seed').textContent = `Seed ${s.seed} · bot ${cfg.bots.difficulty[s.difficulty].label}`;
  show('end', true);
}
$('again').addEventListener('click', () => {
  sfx.ui();
  startMatch();
});
$('to-menu').addEventListener('click', goMenu);

// ------------------------------------------------------------ debug nascosto
let timerTaps: number[] = [];
function toggleDebug(): void {
  // Online il pannello non esiste: niente aiuti.
  if (state === 'online') return;
  $('debug').classList.toggle('hidden');
}
input.onDebug = toggleDebug;
$('timer').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  const now = performance.now();
  timerTaps = timerTaps.filter((t) => now - t < 900);
  timerTaps.push(now);
  if (timerTaps.length >= 3) {
    timerTaps = [];
    toggleDebug();
  }
});
$('dbg-close').addEventListener('click', toggleDebug);
($('dbg-agents') as HTMLInputElement).addEventListener('change', (e) => {
  showAgents = (e.target as HTMLInputElement).checked;
  renderer.sheep.showAgents = showAgents;
});
($('dbg-fps') as HTMLInputElement).addEventListener('change', (e) => {
  showFps = (e.target as HTMLInputElement).checked;
  if (match) match.showFps = showFps;
});
for (const b of Array.from(document.querySelectorAll<HTMLElement>('#debug [data-ev]'))) {
  b.addEventListener('click', () => {
    const k = b.dataset.ev as PanicKind;
    if (!PANIC_KINDS.includes(k)) return;
    if (match && state === 'playing') match.forcePanic(k);
    else demo.triggerPanic(k);
  });
}
for (const el of Array.from(document.querySelectorAll<HTMLElement>('#debug, #debug *'))) {
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
}
if (new URLSearchParams(location.search).has('debug')) toggleDebug();
online.openFromLink();

// ------------------------------------------------------------ loop
window.addEventListener('resize', () => renderer.resize());
window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 300));

let last = performance.now();
let dbgNext = 0;
function loop(t: number): void {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  const wall = t / 1000;
  if (state === 'tutorial') updateTutorial(wall);
  if (state === 'online' && online.active) online.frame(dt);
  else if (match && (state === 'playing' || state === 'paused' || state === 'end')) match.frame(dt);
  else renderDemo(dt, wall);
  if (!$('debug').classList.contains('hidden') && wall > dbgNext) {
    dbgNext = wall + 0.25;
    $('dbg-info').textContent = match ? match.debugInfo() : 'menu (gregge dimostrativo)';
  }
}
requestAnimationFrame(loop);

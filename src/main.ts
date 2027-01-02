import { Sfx } from './audio/sfx';
import { cloneConfig, type Difficulty } from './config';
import { Freshness } from './game/freshness';
import { setupFullscreen } from './game/fullscreen';
import { type Hud } from './game/hud';
import { LessonCard } from './game/lessonCard';
import { Tutorial } from './game/tutorial';
import { Match, type MatchSummary } from './game/match';
import { MenuScene } from './game/menuScene';
import { peekNames } from './net/playerHeads';
import { paintStandings } from './net/standings';
import { paintReview, revealOnOpen } from './game/reviewView';
import { tr } from './i18n';
import { ActionMenu } from './input/actionMenu';
import { UPRIGHT, watchDevice } from './input/device';
import { Input, type ButtonAction } from './input/input';
import { forgiveTaps } from './input/tap';
import { ShareButton, uploadFilm } from './film/share';
import { Theater } from './film/theater';
import { OnlineUi } from './net/onlineUi';
import { RankScreen } from './net/rankings';
import { Telemetry, consent, randomId } from './net/telemetry';
import { GameRenderer } from './render/renderer';
import { randomSeed } from './sim/rng';
import { PANIC_KINDS, type PanicKind } from './sim/types';
import { parseTape, type Tape } from './sim/tape';
import { World } from './sim/world';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);

// Blocca zoom/scroll di Safari iOS. Bloccare il trascinamento ferma anche i cursori (`input range`): vanno dentro `.scroll`.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest('.scroll')) e.preventDefault();
}, { passive: false });
forgiveTaps(document);

interface Settings {
  difficulty: Difficulty;
  dist: number;
  sens: number;
  vol: number;
  /** Volume della sola colonna sonora: parte basso, per non coprire spari e belati. */
  music: number;
  /** Grafica leggera: la accende solo chi gioca. Prima si chiamava `low` e si accendeva da sola: i valori salvati allora non contano. */
  light: boolean;
  seed: string;
  /** Ha già fatto, o saltato, la prova pratica. Il vecchio `tutorialSeen` diceva solo di aver visto le figure. */
  practiced: boolean;
}

const KEY = 'sheep-agents-settings-v1';
const cfg = cloneConfig();
const settings: Settings = {
  difficulty: 'medium', dist: cfg.camera.distance, sens: 1, vol: 0.8, music: 0.3, light: false, seed: '', practiced: false,
  ...(JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Settings>),
};
const save = () => localStorage.setItem(KEY, JSON.stringify(settings));

const canvas = $<HTMLCanvasElement>('c');
const world = new World(cfg);
const renderer = await GameRenderer.create(canvas, world, cfg, cfg.flock.total);
if (settings.light) renderer.setLowQuality(true);
const sfx = new Sfx();
sfx.setVolume(settings.vol);
sfx.music.setVolume(settings.music);
const input = new Input($('touch'), $('joy'), $('knob'), canvas);
input.sensitivity = settings.sens;
renderer.rig.distance = settings.dist;

const hud: Hud = {
  timer: $('timer'), players: $('players'), toast: $('toast'), tell: $('tell'),
  crosshair: $('crosshair'), hints: $('hints'), flock: $('flock'), fire: $('b-fire'), aim: $('b-aim'), run: $('b-run'), graze: $('b-graze'), jump: $('b-jump'), dance: $('b-dance'), bleat: $('b-bleat'), grab: $('b-grab'), shear: $('b-shear'), more: $('b-more'), free: $('b-free'), struggle: $('struggle'), buttons: $('buttons'), spectator: $('spectator'), fps: $('fps'),
};
renderer.sight = hud.crosshair;
renderer.window = $('eruption');
watchDevice((pc) => {
  document.body.classList.toggle('pc', pc);
  renderer.rig.overShoulder = pc;
});
for (const el of Array.from(document.querySelectorAll<HTMLElement>('#buttons [data-a]'))) input.bindButton(el, el.dataset.a as ButtonAction);
new ActionMenu(hud.buttons, hud.more, (el) => input.press(el.dataset.a as ButtonAction), () => input.enabled);
input.onAction = () => sfx.unlock();

let match: Match | null = null;
let state: 'menu' | 'tutorial' | 'playing' | 'paused' | 'end' | 'online' | 'film' = 'menu';
let showAgents = false;
let showFps = false;

const scene = new MenuScene(renderer);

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

const telemetry = new Telemetry();
let matchId = '';
/** La domanda sta nel menu finché non si risponde; poi la scelta si cambia dalle impostazioni. */
show('consent', consent() === null);
for (const [id, yes] of [['consent-yes', true], ['consent-no', false]] as const) {
  $(id).addEventListener('click', () => {
    sfx.unlock();
    sfx.ui();
    telemetry.choose(yes);
    show('consent', false);
  });
}
/** Racconta la partita in corso; se poi continua, il racconto successivo sostituisce questo. */
function tellMatch(): void {
  // Una partita rivista è già stata contata, e la prova pratica non è una partita.
  if (match && !match.replaying && !match.practicing) telemetry.match(matchId, match.stats(freshness.version));
}

function goMenu(): void {
  if (match && !match.finished) tellMatch();
  // Chi esce dalla prova pratica l'ha vista: non gliela si ripropone.
  if (match?.practicing) practiced();
  // Dopo una partita online si resta nella stanza: lì conta il server.
  telemetry.moved(online.inRoom ? null : 'menu');
  state = 'menu';
  match?.stop();
  match = null;
  theater.stop();
  input.enabled = false;
  input.reset();
  input.releasePointerLock();
  sfx.stopAmbient();
  for (const id of ['hud', 'tutorial', 'pausemenu', 'taught', 'end', 'settings', 'credits', 'multi', 'lobby', 'results', 'ranks', 'online-menu', 'link-lost', 'film-intro', 'film-end', 'figures', 'practice-skip']) show(id, false);
  show('menu', true);
  openDebug(false);
  scene.reset();
  void freshness.check();
}

/** Solo il menu, senza finestre aperte: si può ricaricare senza interrompere nessuno. */
const freshness = new Freshness(() => state === 'menu' && !$('menu').classList.contains('hidden')
  && ['multi', 'ranks', 'settings', 'credits', 'fs-help'].every((id) => $(id).classList.contains('hidden')));
if (freshness.version) $('version').textContent = `${tr('version', 'versione')} ${freshness.version.slice(0, 5)}`;

const ranks = new RankScreen(show, () => sfx.ui(), () => $('open-multi').click());
$('open-ranks').addEventListener('click', () => void ranks.open(true));

const theater = new Theater({
  renderer, input, sfx, hud, show,
  enter: () => {
    match?.stop();
    match = null;
    state = 'film';
    openDebug(false);
    show('replay-speed', false);
    show('spec-end', true);
  },
  menu: () => {
    clearFilmLink();
    goMenu();
  },
  play: () => {
    clearFilmLink();
    goMenu();
    playSolo();
  },
  showFps: () => showFps,
});
/** Ricaricando la pagina non deve ricomparire la partita già vista. */
function clearFilmLink(): void {
  if (new URLSearchParams(location.search).has('v')) history.replaceState(null, '', location.pathname);
}

const online = new OnlineUi({
  renderer, input, sfx, hud, show, ranks,
  joined: () => telemetry.moved(null),
  enter: () => {
    theater.stop();
    state = 'online';
    match = null;
    openDebug(false);
    show('spec-end', false);
  },
  showFps: () => showFps,
  exit: goMenu,
  watch: (film, getId, back) => theater.watch(film, getId, back),
  watching: () => theater.active || !$('film-end').classList.contains('hidden'),
});

function playSolo(): void {
  sfx.unlock();
  sfx.ui();
  if (!settings.practiced) startPractice(true);
  else startMatch();
}
$('play').addEventListener('click', playSolo);
$('open-tutorial').addEventListener('click', () => {
  sfx.unlock();
  sfx.ui();
  startPractice(false);
});
$('open-settings').addEventListener('click', () => {
  sfx.unlock();
  ($('set-dist') as HTMLInputElement).value = String(settings.dist);
  ($('set-sens') as HTMLInputElement).value = String(settings.sens);
  ($('set-vol') as HTMLInputElement).value = String(settings.vol);
  ($('set-music') as HTMLInputElement).value = String(settings.music);
  ($('set-low') as HTMLInputElement).checked = settings.light;
  ($('set-stats') as HTMLInputElement).checked = consent() === true;
  sliders.forEach(fillSlider);
  show('settings', true);
});
/** La parte colorata del cursore arriva fino al pomello. */
const sliders = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="range"]'));
function fillSlider(el: HTMLInputElement): void {
  el.style.setProperty('--fill', String((Number(el.value) - Number(el.min)) / (Number(el.max) - Number(el.min))));
}
for (const el of sliders) el.addEventListener('input', () => fillSlider(el));
// I volumi si sentono mentre si spostano.
$('set-vol').addEventListener('input', (e) => sfx.setVolume(Number((e.target as HTMLInputElement).value)));
$('set-music').addEventListener('input', (e) => sfx.music.setVolume(Number((e.target as HTMLInputElement).value)));
$('close-settings').addEventListener('click', () => {
  settings.dist = Number(($('set-dist') as HTMLInputElement).value);
  settings.sens = Number(($('set-sens') as HTMLInputElement).value);
  settings.vol = Number(($('set-vol') as HTMLInputElement).value);
  settings.music = Number(($('set-music') as HTMLInputElement).value);
  const light = ($('set-low') as HTMLInputElement).checked;
  if (light !== settings.light) renderer.setLowQuality(light);
  settings.light = light;
  const stats = ($('set-stats') as HTMLInputElement).checked;
  // Chi non ha ancora risposto e lascia la casella vuota non ha detto di no.
  if (stats || consent() !== null) {
    telemetry.choose(stats);
    show('consent', false);
  }
  renderer.rig.distance = settings.dist;
  input.sensitivity = settings.sens;
  sfx.setVolume(settings.vol);
  sfx.music.setVolume(settings.music);
  save();
  sfx.ui();
  show('settings', false);
});
$('open-credits').addEventListener('click', () => show('credits', true));
$('close-credits').addEventListener('click', () => show('credits', false));
peekNames($('players'));
setupFullscreen(Array.from(document.querySelectorAll<HTMLElement>('.fs-btn')), () => show('fs-help', true));
$('close-fs-help').addEventListener('click', () => show('fs-help', false));

// ------------------------------------------------------------ tutorial
/** Le figure si aprono dalla pausa della prova pratica, e lì si torna. */
const tutorial = new Tutorial((exit) => {
  sfx.ui();
  show('tutorial', false);
  state = 'paused';
  if (exit) show('pausemenu', true);
  else resume();
}, () => sfx.ui());
$('figures').addEventListener('click', () => {
  sfx.ui();
  show('pausemenu', false);
  show('tutorial', true);
  state = 'tutorial';
  tutorial.start(tr('Back to practice', 'Alla prova'));
});

/** La prova pratica. `thenPlay`: chi la salta voleva giocare, non tornare al menu. */
let practiceThenPlay = false;
const card = new LessonCard(hud);

function startPractice(thenPlay: boolean): void {
  practiceThenPlay = thenPlay;
  begin(new Match(randomSeed(), settings.difficulty, renderer, input, sfx, hud, freshness.version, null, card));
  match!.onTaught = () => {
    practiced();
    state = 'end';
    input.enabled = false;
    input.reset();
    input.releasePointerLock();
    match!.paused = true;
    show('taught', true);
  };
}

function practiced(): void {
  settings.practiced = true;
  save();
}

// Il secondo sta nella pausa: su PC il mouse agganciato non arriva al primo.
for (const id of ['lesson-skip', 'practice-skip']) $(id).addEventListener('click', () => {
  sfx.ui();
  practiced();
  if (practiceThenPlay) startMatch();
  else goMenu();
});
$('taught-play').addEventListener('click', () => {
  sfx.ui();
  startMatch();
});
$('taught-menu').addEventListener('click', goMenu);

// ------------------------------------------------------------ partita
const shareSolo = new ShareButton($<HTMLButtonElement>('end-share'));
/** L'ultima partita giocata o aperta, da rivedere. */
let tape: Tape | null = null;

/** `watch`: rivede una partita invece di giocarne una nuova. */
function startMatch(watch: Tape | null = null): void {
  const fixed = settings.seed && /^\d+$/.test(settings.seed) ? Number(settings.seed) >>> 0 : null;
  const seed = watch?.seed ?? fixed ?? randomSeed();
  // Dalla prova pratica: i suoi pulsanti nascosti tornano.
  match?.stop();
  begin(new Match(seed, (watch?.difficulty as Difficulty | undefined) ?? settings.difficulty, renderer, input, sfx, hud, freshness.version, watch));
  setSpeed(1);
  show('replay-speed', watch !== null);
  matchId = randomId();
  match!.onDecided = tellMatch;
  telemetry.moved('solo');
  match!.onEnd = (s) => showEnd(s);
}

/** Mette in scena una partita, o la prova pratica. */
function begin(next: Match): void {
  input.reset();
  match = next;
  match.showFps = showFps;
  renderer.sheep.showAgents = showAgents;
  renderer.rig.distance = settings.dist;
  state = 'playing';
  input.enabled = true;
  input.watch(match.replaying);
  if (!match.replaying) input.capture();
  for (const id of ['menu', 'tutorial', 'pausemenu', 'taught', 'end', 'settings', 'credits', 'multi']) show(id, false);
  for (const id of ['figures', 'practice-skip']) show(id, match.practicing);
  show('hud', true);
  show('spec-end', true);
  sfx.unlock();
  sfx.startAmbient();
}

function pause(): void {
  if (state === 'online') online.openMenu();
  if (state === 'film') theater.togglePause();
  if (state !== 'playing' || !match) return;
  state = 'paused';
  match.paused = true;
  input.enabled = false;
  input.reset();
  input.releasePointerLock();
  show('pausemenu', true);
}

function resume(): void {
  if (state === 'film') theater.resume();
  if (state !== 'paused' || !match) return;
  state = 'playing';
  match.paused = false;
  input.enabled = true;
  input.capture();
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
  if (state === 'online') online.skip();
  else if (state === 'film') theater.skip();
  else match?.stopWatching();
});
window.addEventListener('keydown', (e) => {
  // Invio serve anche a sparare: appena eliminati non deve saltare tutto.
  if (e.code !== 'Enter' || e.repeat) return;
  if (state === 'playing' && match?.watchingFreely) match.stopWatching();
  if (state === 'online' && online.watchingFreely) online.skip();
  if (state === 'film') theater.skip();
});
$('quit').addEventListener('click', () => (state === 'film' ? theater.leave() : goMenu()));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (state === 'playing') pause();
    if (state === 'film') theater.pause();
    // Su iPhone una scheda in secondo piano può chiudersi senza avvisare.
    if (match && !match.finished) tellMatch();
    sfx.suspend();
  } else {
    sfx.resume();
    online.wake();
  }
});
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && (state === 'playing' || (state === 'online' && input.enabled)) && input.lockEndedByPlayer()) {
    // Esc in pointer lock: il browser rilascia il puntatore, noi mettiamo in pausa.
    pause();
  }
});

// ------------------------------------------------------------ fine partita
function showEnd(s: MatchSummary): void {
  state = 'end';
  input.enabled = false;
  input.reset();
  input.releasePointerLock();
  show('hud', false);
  const title = $('end-title');
  title.className = s.playerWon ? 'win' : s.draw ? '' : 'lose';
  title.textContent = s.playerWon ? tr('You won!', 'Hai vinto!') : s.draw ? tr('Draw', 'Pareggio') : tr('Defeat', 'Sconfitta');
  tape = s.tape;
  const { film } = s;
  shareSolo.offer(film && (() => uploadFilm(film)));
  paintStandings($('end-agents'), s.standings);
  paintReview($<HTMLDetailsElement>('end-review'), s.review);
  show('end', true);
  $('end').querySelector('.scroll')!.scrollTop = 0;
}
revealOnOpen($<HTMLDetailsElement>('end-review'));
$('again').addEventListener('click', () => {
  sfx.ui();
  startMatch();
});
$('to-menu').addEventListener('click', goMenu);

// ------------------------------------------------------------ rivedere una partita
function setSpeed(n: number): void {
  if (match) match.speed = n;
  $('replay-speed').textContent = `${n}×`;
}
$('replay-speed').addEventListener('click', () => {
  sfx.ui();
  setSpeed(match && match.speed < 8 ? match.speed * 2 : 1);
});
$('watch-again').addEventListener('click', () => {
  sfx.ui();
  startMatch(tape);
});
$('save-tape').addEventListener('click', () => {
  sfx.ui();
  if (!tape) return;
  const file = new File([JSON.stringify(tape)], `sheep-agents-${tape.seed}.json`, { type: 'application/json' });
  // Dentro un'app della schermata Home l'iPhone non scarica: lì si passa dalla condivisione.
  if (!document.body.classList.contains('pc') && navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file] }).catch(() => undefined);
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});
$('open-tape').addEventListener('change', async (e) => {
  const box = e.target as HTMLInputElement;
  const file = box.files?.[0];
  const found = file ? parseTape(await file.text()) : null;
  box.value = '';
  $('open-tape-error').textContent = !file || found ? '' : tr('This file is not a saved match', 'Questo file non è una partita salvata');
  if (found) startMatch(tape = found);
});

// ------------------------------------------------------------ debug nascosto
const debugLink = new URLSearchParams(location.search).has('debug');
let timerTaps: number[] = [];
function toggleDebug(): void {
  // Online il pannello non esiste: niente aiuti.
  if (state === 'online') return;
  openDebug($('debug').classList.contains('hidden'));
}
/** Con `?debug` il pannello parte chiuso e resta a portata di dito il pulsante che lo apre: sul telefono coprirebbe il menu. */
function openDebug(open: boolean): void {
  show('debug', open);
  $<HTMLButtonElement>('save-tape').disabled = !tape;
  show('dbg-open', debugLink && !open && state !== 'online');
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
for (const id of ['dbg-open', 'dbg-close']) $(id).addEventListener('click', toggleDebug);
($('dbg-agents') as HTMLInputElement).addEventListener('change', (e) => {
  showAgents = (e.target as HTMLInputElement).checked;
  renderer.sheep.showAgents = showAgents;
});
($('dbg-fps') as HTMLInputElement).addEventListener('change', (e) => {
  showFps = (e.target as HTMLInputElement).checked;
  if (match) match.showFps = showFps;
});
const seedBox = $<HTMLInputElement>('set-seed');
seedBox.value = settings.seed;
seedBox.addEventListener('change', () => {
  settings.seed = seedBox.value.trim();
  save();
});
for (const b of Array.from(document.querySelectorAll<HTMLElement>('#debug [data-ev]'))) {
  b.addEventListener('click', () => {
    const k = b.dataset.ev as PanicKind;
    if (!PANIC_KINDS.includes(k)) return;
    if (match && state === 'playing') match.forcePanic(k, 'faint' in b.dataset);
    else scene.sim.triggerPanic(k);
  });
}
for (const b of Array.from(document.querySelectorAll<HTMLElement>('#debug [data-end]'))) {
  b.addEventListener('click', () => {
    // Dal menu fa partire una partita: senza, il pulsante sembrerebbe rotto.
    if (state === 'menu') startMatch();
    if (!match || state !== 'playing') return;
    match.forceDeadline(b.dataset.end === 'volcano' ? 'volcano' : 'lightning');
    openDebug(false);
  });
}
for (const el of Array.from(document.querySelectorAll<HTMLElement>('#dbg-open, #debug, #debug *'))) {
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
}
openDebug(false);
online.openFromLink();
theater.openFromLink();

// ------------------------------------------------------------ loop
// Anche quando le barre di Safari compaiono o spariscono.
new ResizeObserver(() => renderer.resize()).observe(canvas);

/**
 * L'iPhone può togliere la scheda grafica alla pagina, per esempio se la memoria scarseggia. Di solito la ridà da solo;
 * se non lo fa entro questo tempo (ms) l'immagine resterebbe ferma per sempre: meglio ripartire.
 */
const LOST = 4000;
let lost = 0;
const mourn = (): void => {
  clearTimeout(lost);
  if (!document.hidden && renderer.renderer.getContext().isContextLost()) lost = window.setTimeout(() => location.reload(), LOST);
};
canvas.addEventListener('webglcontextlost', mourn);
canvas.addEventListener('webglcontextrestored', () => clearTimeout(lost));
// In un'altra app il conto si ferma: tornando, l'iPhone ha di nuovo tutto il tempo per ridarla.
document.addEventListener('visibilitychange', mourn);

let last = performance.now();
let dbgNext = 0;
/** Quanti disegni del menu servono dietro «Ruota il telefono»: i primi preparano tutto, poi il telefono riposa. */
const WARM_UP = 3;
let drawn = 0;
/** Gli shader sono pronti. Se non lo dicono si parte lo stesso dopo qualche secondo: si preparano al primo disegno, come una volta. */
let prepared = false;
const PREPARE = 12_000;
void Promise.race([renderer.ready(scene.sim), new Promise((done) => setTimeout(done, PREPARE))])
  .catch((e: unknown) => console.warn(e))
  .then(() => (prepared = true));
/** Ultimo scorrimento di un elenco, con il dito o per inerzia. */
let scrolledAt = -Infinity;
document.addEventListener('scroll', () => (scrolledAt = performance.now()), { capture: true, passive: true });
function loop(t: number): void {
  requestAnimationFrame(loop);
  // Mentre si scorrono i risultati la scena dietro aspetta: disegnarla toglierebbe fluidità al dito.
  if (state === 'end' && t - scrolledAt < 120) return;
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;
  const wall = t / 1000;
  if (state === 'tutorial') tutorial.update(dt);
  if (state === 'online' && online.active) online.frame(dt);
  else if (state === 'film' && theater.active) theater.frame(dt);
  else if (match && (state === 'playing' || state === 'paused' || state === 'end')) match.frame(dt);
  else if (prepared && (!UPRIGHT.matches || drawn < WARM_UP)) {
    scene.frame(dt, wall);
    if (++drawn === 1) $('boot').classList.add('done');
  }
  if (!$('debug').classList.contains('hidden') && wall > dbgNext) {
    dbgNext = wall + 0.25;
    $('dbg-info').textContent = match ? match.debugInfo() : tr('menu (demo flock)', 'menu (gregge dimostrativo)');
  }
}
requestAnimationFrame(loop);

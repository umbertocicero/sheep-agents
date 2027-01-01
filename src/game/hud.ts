import type { Sfx } from '../audio/sfx';
import { tr } from '../i18n';
import { device } from '../input/device';
import { buzz } from '../input/haptics';
import type { Input } from '../input/input';
import type { GameRenderer } from '../render/renderer';
import { MOUTH } from '../render/volcano';
import type { Deadline, PanicEvent, SimEvent } from '../sim/types';
import type { World } from '../sim/world';
import type { DirectionHints } from './directionHint';
import { TELL_LABEL, type TellName } from './suspicion';
import { paintPads } from './touchPad';

/** Da dove si sente il vulcano: dalla sua parte ma più vicino, o l'aria ne toglierebbe quasi tutto. */
const HEARD = { x: MOUTH.x * 0.3, z: MOUTH.z * 0.3 };

export interface Hud {
  timer: HTMLElement;
  /** Elenco degli agenti in partita, con gli occhiali presi. */
  players: HTMLElement;
  toast: HTMLElement;
  /** Etichetta in basso: cosa sta rendendo sospetto chi gioca. */
  tell: HTMLElement;
  crosshair: HTMLElement;
  /** Contiene le lunette che dicono da dove arrivano gli spari. */
  hints: HTMLElement;
  /** Freccia al bordo verso il gregge. */
  flock: HTMLElement;
  fire: HTMLElement;
  aim: HTMLElement;
  run: HTMLElement;
  graze: HTMLElement;
  jump: HTMLElement;
  dance: HTMLElement;
  bleat: HTMLElement;
  /** PRENDI, che con una pecora in braccio diventa LANCIA. */
  grab: HTMLElement;
  /** TOSA. */
  shear: HTMLElement;
  /** Apre le azioni secondarie, solo sul telefono. */
  more: HTMLElement;
  /** LIBERATI, solo sul telefono: vale come un tocco qualsiasi. */
  free: HTMLElement;
  /** Preso in braccio: invito a toccare in fretta, con la barra che si riempie. */
  struggle: HTMLElement;
  /** I pulsanti dell'agente e, al loro posto, i comandi di chi guarda. */
  buttons: HTMLElement;
  spectator: HTMLElement;
  fps: HTMLElement;
}

export interface HudState {
  /** Secondi rimasti. */
  left: number;
  /** Tempo scaduto: da qui in poi non c'è più un tempo da mostrare. */
  /** A tempo scaduto: temporale o vulcano. */
  storm: Deadline | null;
  aiming: boolean;
  ready: boolean;
  alive: boolean;
  dancing: boolean;
  /** PRENDI: c'è una pecora a un passo, la porta già in braccio, o niente. */
  grab: 'near' | 'held' | null;
  /** TOSA: c'è una pecora da tosare, oppure a che punto è quella che sta tosando, 0..1. */
  shear: 'near' | number | null;
  /** È in braccio a un altro, in volo o per terra: non comanda niente. */
  caught: boolean;
  /** In braccio a un altro: quanto manca a divincolarsi, 0..1. */
  freed: number | null;
  /** Cosa lo sta rendendo sospetto, se c'è. */
  tell: TellName | null;
  /** Il colpo prenderà la pecora sotto il mirino. */
  onTarget: boolean;
  /** SPARA toccato durante l'estrazione: il colpo partirà appena pronto. */
  queued: boolean;
  /** Eliminato o arrivato tardi: guarda la partita. */
  watching: boolean;
  /** Chi guarda vede le frecce sugli agenti rimasti. */
  marked: boolean;
}

/** Toglie le scritte rimaste dalla partita di prima: il finale la chiude mentre l'ultimo avviso è ancora acceso. */
export function clearMessages(hud: Pick<Hud, 'toast' | 'tell'>): void {
  hud.toast.classList.remove('on');
  hud.tell.classList.remove('on');
}

/** Aggiorna l'interfaccia di gioco: usata sia contro i bot sia online. */
export function paintHud(hud: Hud, input: Input, s: HudState, force = false): void {
  const t = s.storm ? (s.storm === 'volcano' ? '▲' : '⚡') : fmtTime(s.left);
  if (force || hud.timer.textContent !== t) {
    hud.timer.textContent = t;
    hud.timer.classList.toggle('low', s.storm !== null || s.left < 30);
    hud.timer.classList.toggle('storm', s.storm !== null);
    hud.timer.classList.toggle('volcano', s.storm === 'volcano');
  }
  // Il testo resta mentre svanisce.
  if (s.tell && hud.tell.textContent !== TELL_LABEL[s.tell]) hud.tell.textContent = TELL_LABEL[s.tell];
  hud.tell.classList.toggle('on', s.tell !== null && !s.watching);
  hud.buttons.classList.toggle('hidden', s.watching);
  hud.spectator.classList.toggle('hidden', !s.watching);
  hud.spectator.classList.toggle('marked', s.marked);
  hud.crosshair.classList.toggle('on', s.aiming && s.alive);
  // Su PC il centro è sempre segnato: si clicca anche con la pistola nascosta.
  hud.crosshair.classList.toggle('idle', device.pc && !s.aiming && s.alive);
  hud.crosshair.classList.toggle('ready', s.ready);
  hud.crosshair.classList.toggle('target', s.ready && s.onTarget);
  hud.fire.classList.toggle('ready', s.ready);
  hud.fire.classList.toggle('queued', s.queued);
  hud.struggle.classList.toggle('on', s.freed !== null);
  if (s.freed !== null) {
    hud.struggle.style.setProperty('--freed', String(s.freed));
    hud.free.style.setProperty('--done', String(s.freed));
  }
  const busy = s.caught || s.grab === 'held';
  hud.fire.classList.toggle('disabled', busy || (!input.aiming && !device.pc));
  hud.aim.classList.toggle('disabled', busy);
  hud.aim.classList.toggle('on', input.aiming && !busy);
  hud.bleat.classList.toggle('disabled', s.caught);
  hud.jump.classList.toggle('disabled', input.aiming || busy);
  hud.dance.classList.toggle('disabled', input.aiming || busy);
  hud.run.classList.toggle('disabled', busy);
  hud.graze.classList.toggle('disabled', busy);
  // Sul telefono compare solo quando serve; nella fila dei tasti su PC resta al suo posto.
  hud.grab.classList.toggle('off', s.grab === null || input.aiming);
  hud.grab.classList.toggle('on', s.grab === 'held');
  setWord(hud.grab, s.grab === 'held' ? tr('THROW', 'LANCIA') : tr('GRAB', 'PRENDI'));
  // Sul telefono, con la pistola fuori, lo stesso pulsante la ripone.
  setWord(hud.aim, input.aiming && !device.pc ? tr('HIDE', 'RIPONI') : tr('AIM', 'MIRA'));
  hud.shear.classList.toggle('off', s.shear === null || input.aiming);
  hud.shear.classList.toggle('on', typeof s.shear === 'number');
  if (typeof s.shear === 'number') hud.shear.style.setProperty('--done', String(s.shear));
  hud.dance.classList.toggle('on', s.dancing);
  hud.run.classList.toggle('on', input.running && !busy);
  hud.graze.classList.toggle('on', input.grazeToggle && !busy);
  input.carrying = s.grab === 'held';
  if (s.caught || s.watching) hud.buttons.classList.remove('open');
  paintPads(hud, {
    grab: s.grab, shear: s.shear, caught: s.caught, freed: s.freed, aiming: input.aiming, running: input.running,
    open: hud.buttons.classList.contains('open'),
  });
}

function setWord(button: HTMLElement, word: string): void {
  const label = button.querySelector('span')!;
  if (label.textContent !== word) label.textContent = word;
}

/** Suono ed effetto di un evento di panico, con la lunetta che dice da che parte arriva: il tuono viene da tutto il cielo. */
export function playPanic(
  sfx: Sfx, renderer: GameRenderer, hints: DirectionHints, e: Pick<PanicEvent, 'kind' | 'x' | 'z' | 'fromAgent' | 'faint'>,
): void {
  const { kind, x, z, faint } = e;
  switch (kind) {
    case 'bark':
      sfx.bark(x, z, faint ? 1 : undefined);
      hints.noise('bark', x, z, faint);
      break;
    case 'thunder':
    case 'bolt':
      // Il tuono non ha un punto: solo il fulmine viene da qualche parte.
      sfx.thunder(kind === 'bolt' ? { x, z } : null, faint);
      if (!faint) renderer.flash(kind === 'thunder');
      break;
    case 'rock':
      // Lo schianto lo fa già `impact`.
      break;
    case 'shot':
      // Quello di un agente arriva già come evento `shot`.
      if (e.fromAgent !== null) break;
      sfx.shot(x, z, faint);
      hints.noise('shot', x, z, faint);
      break;
  }
}

/** Sparo di un agente. Quelli altrui lasciano fumo alla volata e una lunetta che ne indica la direzione. */
export function playShot(sfx: Sfx, renderer: GameRenderer, hints: DirectionHints, e: Extract<SimEvent, { type: 'shot' }>, selfId: number | null): void {
  const other = e.id !== selfId;
  renderer.shot(e, !other);
  sfx.shot(e.x, e.z);
  if (other) hints.add(e.id, e.x, e.z);
  else buzz('shot');
}

/** Una pecora è a terra: se è stato uno sparo, vola via con un ciuffo di lana. */
export function playDown(sfx: Sfx, renderer: GameRenderer, e: Extract<SimEvent, { type: 'eliminated' }>): void {
  if (e.wolves) {
    sfx.snarl(e.x, e.z);
    renderer.fx.woolPuff(e.x, e.z, 26, 0.9, 1.2);
    return;
  }
  if (e.by >= 0) renderer.fling(e.id, e.by, e.x, e.z);
  renderer.fx.woolPuff(e.x, e.z, 26, 0.9, 1.2);
  sfx.poof(e.x, e.z);
}

/** Il cane è stato abbattuto. Restituisce l'avviso da mostrare. */
export function playDogDown(sfx: Sfx, renderer: GameRenderer, e: Extract<SimEvent, { type: 'dogDown' }>, selfId: number | null): string {
  sfx.hush();
  sfx.poof(e.x, e.z);
  renderer.fx.woolPuff(e.x, e.z, 20, 0.7, 1.1, 0x4a4650);
  return e.by === selfId
    ? tr('You shot the dog! No more barking', 'Hai colpito il cane! Nessuno abbaia più')
    : tr('The dog was shot: no more barking', 'Il cane è stato colpito: nessuno abbaia più');
}

/** Fulmini o vulcano a tempo scaduto: avviso, colpi e pecore vere finite. `time`: secondi di gioco. */
export function playStorm(
  sfx: Sfx, renderer: GameRenderer, e: Extract<SimEvent, { type: 'storm' | 'lightning' | 'rock' | 'impact' | 'final' }>, time: number, toast: (msg: string) => void,
): void {
  switch (e.type) {
    case 'storm':
      if (e.kind === 'volcano') {
        renderer.erupt();
        sfx.eruption(HEARD.x, HEARD.z);
        toast(tr('The volcano erupts', 'Il vulcano erutta'));
        break;
      }
      toast(tr('Lightning strikes', 'Cadono i fulmini'));
      break;
    case 'lightning':
      renderer.lightning(e.x, e.z);
      sfx.lightning(e.x, e.z);
      break;
    case 'rock':
      renderer.rock(e.id, time, e.flight);
      sfx.launch(HEARD.x, HEARD.z);
      break;
    case 'impact':
      renderer.impact(e.x, e.z);
      sfx.impact(e.x, e.z);
      break;
    case 'final':
      toast(tr('Only agents left! Last one alive wins', "Restano solo agenti! Vince l'ultimo vivo"));
      break;
  }
}

/** Un colpo ha rovinato o distrutto un oggetto. `world` ne conosce già i danni. */
export function playDamage(sfx: Sfx, renderer: GameRenderer, world: World, e: Extract<SimEvent, { type: 'damage' }>): void {
  const p = world.props[e.prop];
  if (!p) return;
  renderer.damage(e);
  sfx.smash(e.x, e.z, p.kind, world.stage(p) === 2);
}

/** Presa, lancio e tonfo. Restituisce l'avviso da mostrare a chi gioca, se riguarda lui. */
export function playCarry(
  sfx: Sfx, renderer: GameRenderer, e: Extract<SimEvent, { type: 'grab' | 'throw' | 'thud' | 'wolves' }>, selfId: number | null, time: number,
): string | null {
  switch (e.type) {
    case 'grab':
      sfx.heave(e.x, e.z);
      renderer.fx.woolPuff(e.x, e.z, 5, 0.6, 0.5);
      if (e.id === selfId) {
        buzz('caught');
        return tr("You've been grabbed!", 'Ti hanno preso!');
      }
      return e.by === selfId ? tr('Over the fence, the wolves will take it', 'Oltre il recinto la prendono i lupi') : null;
    case 'throw':
      if (!e.dropped) sfx.toss(e.x, e.z);
      if (!e.escaped) return null;
      sfx.heave(e.x, e.z);
      renderer.fx.woolPuff(e.x, e.z, 8, 0.9, 0.7);
      if (e.id === selfId) return tr('You broke free!', 'Ti sei liberato!');
      return e.by === selfId ? tr('It wriggled free!', 'Si è divincolata!') : null;
    case 'wolves':
      renderer.wolves.hunt(e.id, e.x, e.z, time, e.bite);
      sfx.howl(e.x, e.z);
      return e.id === selfId ? tr('Wolves!', 'I lupi!') : null;
    case 'thud':
      sfx.land(e.x, e.z, true);
      renderer.crashLanding(e.x, e.z);
      if (e.id === selfId) renderer.rig.addShake(0.12);
      return null;
  }
}

/**
 * Tosatura: comincia, chi è tosato se ne accorge, o resta senza lana. Restituisce l'avviso per chi gioca, se riguarda
 * lui. Chi è preso alle spalle non riceve nessun avviso finché non è troppo tardi.
 */
export function playShear(
  sfx: Sfx, renderer: GameRenderer, e: Extract<SimEvent, { type: 'shear' | 'alarm' | 'shorn' }>, selfId: number | null,
): string | null {
  const { sheep } = renderer;
  switch (e.type) {
    case 'shear':
      if (e.id === selfId) sheep.unaware = true;
      return e.by === selfId ? tr('Stay still for 3 seconds', 'Stai fermo per 3 secondi') : null;
    case 'alarm':
      if (e.id !== selfId) return null;
      sheep.unaware = false;
      renderer.rig.addShake(0.1);
      buzz('caught');
      return tr("They're shearing you: run!", 'Ti stanno tosando: scappa!');
    case 'shorn':
      if (e.id === selfId) sheep.unaware = false;
      sfx.poof(e.x, e.z);
      renderer.fx.woolPuff(e.x, e.z, 30, 0.9, 1.3);
      if (e.id === selfId) return tr("You've been shorn! Everyone can see your glasses", 'Ti hanno tosato! Si vedono gli occhiali');
      if (e.by !== selfId) return null;
      return e.agent ? tr("It's an agent!", 'È un agente!') : tr("Just a sheep", 'È una pecora vera');
  }
}

/** Forbici al lavoro e fiocchi che volano, finché qualcuno tosa. Chi è tosato alle spalle non sente e non vede niente. */
export function playShears(sfx: Sfx, renderer: GameRenderer, flock: readonly { id: number; x: number; z: number; alive: boolean; shearing: number }[], time: number): void {
  const { self, unaware } = renderer.sheep;
  for (const s of flock) {
    if (!s.alive || s.shearing < 0 || (unaware && s.shearing === self)) continue;
    if (!sfx.snips(s.id, s.x, s.z, time)) continue;
    const o = flock[s.shearing];
    renderer.fx.woolPuff(o.x, o.z, 3, 0.9, 0.7);
  }
}

/** Tonfo di un atterraggio, con un po' di lana se la pecora rotola. */
export function playLanding(sfx: Sfx, renderer: GameRenderer, x: number, z: number, roll: boolean): void {
  sfx.land(x, z, roll);
  renderer.thud(x, z, roll ? 0.9 : 0.6);
  if (roll) renderer.fx.woolPuff(x, z, 5, 0.25, 0.4);
}

export function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

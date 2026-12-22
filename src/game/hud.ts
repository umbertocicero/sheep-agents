import type { Sfx } from '../audio/sfx';
import type { Input } from '../input/input';
import type { GameRenderer } from '../render/renderer';
import type { PanicKind } from '../sim/types';

export interface Hud {
  timer: HTMLElement;
  agents: HTMLElement;
  shots: HTMLElement;
  revealed: HTMLElement;
  toast: HTMLElement;
  crosshair: HTMLElement;
  fire: HTMLElement;
  aim: HTMLElement;
  run: HTMLElement;
  graze: HTMLElement;
  jump: HTMLElement;
  fps: HTMLElement;
}

export interface HudState {
  /** Secondi rimasti. */
  left: number;
  agents: number;
  shots: number;
  totalShots: number;
  revealed: boolean;
  aiming: boolean;
  ready: boolean;
  alive: boolean;
  onTarget: boolean;
}

/** Aggiorna l'interfaccia di gioco: usata sia contro i bot sia online. */
export function paintHud(hud: Hud, input: Input, s: HudState, force = false): void {
  const t = fmtTime(s.left);
  if (force || hud.timer.textContent !== t) {
    hud.timer.textContent = t;
    hud.timer.classList.toggle('low', s.left < 30);
  }
  const agents = String(s.agents);
  if (hud.agents.textContent !== agents) hud.agents.textContent = agents;
  const key = `${s.shots}/${s.totalShots}`;
  if (hud.shots.dataset.n !== key) {
    hud.shots.dataset.n = key;
    let html = '';
    for (let i = 0; i < s.totalShots; i++) html += i < s.shots ? '<i></i>' : '<i class="used"></i>';
    hud.shots.innerHTML = html;
  }
  hud.revealed.classList.toggle('on', s.revealed);
  hud.crosshair.classList.toggle('on', s.aiming && s.alive);
  hud.crosshair.classList.toggle('ready', s.ready);
  hud.crosshair.classList.toggle('target', s.ready && s.onTarget);
  hud.fire.classList.toggle('ready', s.ready && s.shots > 0);
  hud.fire.classList.toggle('disabled', !s.aiming || s.shots <= 0);
  hud.aim.classList.toggle('on', input.aiming && s.shots > 0);
  hud.aim.classList.toggle('disabled', s.shots <= 0);
  hud.jump.classList.toggle('disabled', input.aiming && s.shots > 0);
  hud.run.classList.toggle('on', input.runToggle);
  hud.graze.classList.toggle('on', input.grazeToggle);
}

/** Suono ed effetto di un evento di panico. */
export function playPanic(sfx: Sfx, renderer: GameRenderer, kind: PanicKind, x: number, z: number, fromAgent: number | null): void {
  switch (kind) {
    case 'bark':
      sfx.bark(x, z);
      break;
    case 'thunder':
      sfx.thunder();
      renderer.flash();
      break;
    case 'bucket':
      sfx.bucket(x, z);
      break;
    case 'gate':
      sfx.gateSlam(x, z);
      renderer.env.slamGate(x);
      break;
    case 'shot':
      if (fromAgent === null) sfx.shot(x, z);
      break;
  }
}

/** Tonfo di un atterraggio, con un po' di lana se la pecora rotola. */
export function playLanding(sfx: Sfx, renderer: GameRenderer, x: number, z: number, roll: boolean): void {
  sfx.land(x, z, roll);
  if (roll) renderer.fx.woolPuff(x, z, 5, 0.25, 0.4);
}

export function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

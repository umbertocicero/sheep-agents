import type { ShotFrom } from '../render/sheepRenderer';
import { clamp } from '../sim/math';

/** Quanto resta visibile (s). */
const LIFE = 1.3;
/** Dopo questo tempo comincia a svanire (s). */
const HOLD = 0.45;
/** Oltre questa distanza lo spicchio è al minimo (m). */
const FAR = 45;
/** Spicchi insieme: oltre, il più vecchio lascia il posto. */
const MAX = 3;

/** Lunetta appuntita ai lati, sul bordo alto di un cerchio di raggio 100. */
const SHAPE = '<svg viewBox="-110 -110 220 220" aria-hidden="true"><path d="M-36-93Q0-122 36-93Q0-104-36-93Z"/></svg>';

interface Hint {
  source: number;
  faint: boolean;
  x: number;
  z: number;
  t: number;
  el: HTMLElement;
}

/**
 * Da che parte sta (x, z) per chi sta in (px, pz) e guarda verso `yaw`:
 * 0 davanti, positivo a destra, ±π alle spalle. È anche la rotazione in senso orario sullo schermo.
 */
export function bearing(x: number, z: number, px: number, pz: number, yaw: number): number {
  const dx = x - px;
  const dz = z - pz;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return Math.atan2(dz * fx - dx * fz, dx * fx + dz * fz);
}

/**
 * Lunetta attorno al centro dello schermo che indica da dove arriva un rumore: gialla per gli spari
 * altrui, bianca per l'abbaio, pallida per un falso allarme.
 * Dice solo la direzione, come già fa il suono, e resta giusta se intanto si gira lo sguardo.
 */
export class DirectionHints {
  private readonly hints: Hint[] = [];
  private noises = 0;

  constructor(private readonly root: HTMLElement) {
    root.replaceChildren();
  }

  /** Rumore che non viene da un agente. Ognuno ha la sua lunetta: due insieme si vedono entrambi. */
  noise(kind: 'bark' | 'shot', x: number, z: number, faint: boolean): void {
    this.add(-1 - this.noises++, x, z, kind === 'bark' ? 'bark' : '', faint);
  }

  /** `source`: chi ha sparato, negativo se il rumore non viene da un agente. */
  add(source: number, x: number, z: number, look = '', faint = false): void {
    // Chi spara di nuovo aggiorna la sua lunetta.
    const old = this.hints.findIndex((h) => h.source === source);
    if (old >= 0) this.drop(old);
    else if (this.hints.length >= MAX) this.drop(0);
    const el = document.createElement('div');
    el.className = look;
    el.innerHTML = SHAPE;
    el.style.opacity = '0';
    this.root.append(el);
    this.hints.push({ source, faint, x, z, t: 0, el });
  }

  /** Gli spari di altri agenti ancora in vista, per la semiluna rossa sotto la propria pecora. Niente abbai o falsi allarmi. */
  shots(): ShotFrom[] {
    return this.hints.filter((h) => h.source >= 0).map((h) => ({ x: h.x, z: h.z, age: h.t, left: LIFE - h.t }));
  }

  /** (px, pz) è la propria pecora, o il punto guardato da chi osserva. */
  tick(dt: number, px: number, pz: number, yaw: number): void {
    for (let i = this.hints.length - 1; i >= 0; i--) {
      const h = this.hints[i];
      h.t += dt;
      if (h.t >= LIFE) {
        this.drop(i);
        continue;
      }
      const near = 1 - 0.45 * clamp(Math.hypot(h.x - px, h.z - pz) / FAR, 0, 1);
      h.el.style.opacity = ((h.faint ? 0.55 : 1) * near * clamp((LIFE - h.t) / (LIFE - HOLD), 0, 1)).toFixed(3);
      h.el.style.setProperty('--a', `${bearing(h.x, h.z, px, pz, yaw).toFixed(3)}rad`);
    }
  }

  private drop(i: number): void {
    this.hints.splice(i, 1)[0].el.remove();
  }
}

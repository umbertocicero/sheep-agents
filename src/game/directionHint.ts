import { clamp } from '../sim/math';

/** Cosa si è sentito: ogni rumore ha un segnale riconoscibile. */
export type HintKind = 'shot' | 'bucket';

/** Quanto resta visibile, e dopo quanto comincia a svanire (s). Dal secchio il gregge scappa dopo un secondo: il segnale deve esserci ancora. */
const TIMING: Record<HintKind, { life: number; hold: number }> = {
  shot: { life: 1.3, hold: 0.45 },
  bucket: { life: 3, hold: 2.2 },
};
/** Oltre questa distanza la lunetta di uno sparo è al minimo (m). */
const FAR = 45;
/** Segnali insieme: oltre, il più vecchio lascia il posto. */
const MAX = 4;

/** Un rumore del pascolo: figura dritta in un tondo, con una punta verso il rumore. */
const badge = (icon: string) => `<i></i><b><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></b>`;

const SHAPE: Record<HintKind, string> = {
  // Lunetta appuntita ai lati, sul bordo alto di un cerchio di raggio 100.
  shot: '<svg viewBox="-110 -110 220 220" aria-hidden="true"><path d="M-36-93Q0-122 36-93Q0-104-36-93Z"/></svg>',
  bucket: badge('<path d="M5 10C5 1 19 1 19 10"/><path class="fill" d="M4 10h16l-2.5 11h-11z"/>'),
};

interface Hint {
  key: string;
  kind: HintKind;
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
 * Segnali attorno al centro dello schermo che indicano da dove arriva un rumore: una lunetta
 * per gli spari altrui, un tondo con la figura per il secchio. Dicono solo la direzione,
 * come già fa il suono, e restano giusti se intanto si gira lo sguardo.
 */
export class DirectionHints {
  private readonly hints: Hint[] = [];

  constructor(private readonly root: HTMLElement) {
    root.replaceChildren();
  }

  /** `source`: chi spara di nuovo aggiorna la sua lunetta. */
  add(kind: HintKind, x: number, z: number, source = -1): void {
    const key = `${kind}${source}`;
    const old = this.hints.findIndex((h) => h.key === key);
    if (old >= 0) this.drop(old);
    else if (this.hints.length >= MAX) this.drop(0);
    const el = document.createElement('div');
    el.className = kind;
    el.innerHTML = SHAPE[kind];
    el.style.opacity = '0';
    this.root.append(el);
    this.hints.push({ key, kind, x, z, t: 0, el });
  }

  /** (px, pz) è la propria pecora, o il punto guardato da chi osserva. */
  tick(dt: number, px: number, pz: number, yaw: number): void {
    for (let i = this.hints.length - 1; i >= 0; i--) {
      const h = this.hints[i];
      const { life, hold } = TIMING[h.kind];
      h.t += dt;
      if (h.t >= life) {
        this.drop(i);
        continue;
      }
      const near = h.kind === 'shot' ? 1 - 0.45 * clamp(Math.hypot(h.x - px, h.z - pz) / FAR, 0, 1) : 1;
      h.el.style.opacity = (near * clamp((life - h.t) / (life - hold), 0, 1)).toFixed(3);
      const a = bearing(h.x, h.z, px, pz, yaw);
      h.el.style.setProperty('--a', `${a.toFixed(3)}rad`);
      // Se il rumore è davanti il tondo scende verso il centro: più in alto coprirebbe proprio il secchio.
      h.el.style.setProperty('--k', (0.8 - 0.3 * Math.max(0, Math.cos(a)) ** 4).toFixed(3));
    }
  }

  private drop(i: number): void {
    this.hints.splice(i, 1)[0].el.remove();
  }
}

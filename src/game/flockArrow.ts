import * as THREE from 'three';
import { clamp, lerp } from '../sim/math';

/** Con meno pecore di così non c'è più un gregge: nel finale la freccia indicherebbe gli altri agenti (online sono al massimo 7). */
const MIN_FLOCK = 10;
/** Si accende oltre la prima distanza dal centro del gregge e si spegne sotto la seconda (m). */
const FAR = 7;
const NEAR = 5;
/** Con tante pecore così vicine (m) si è già nel gregge: si accende sotto il primo numero e si spegne dal secondo. */
const CLOSE = 7;
const ALONE = 6;
const AMONG = 9;
/** Si accende quando il centro del gregge esce dallo schermo e si spegne quando è rientrato fin qui (1 = bordo). */
const INSIDE = 0.8;
/** Distanza dai bordi e dagli altri elementi dell'interfaccia (px): metà del segnale più un margine. */
const PAD = 32;
/** Fascia in basso al centro lasciata all'etichetta di stato (px). */
const LABEL = 40;
/** In basso si tiene a questa distanza dal centro, dove c'è la propria pecora (px). */
const ASIDE = 72;

/** Pecorella dentro un tondo; la punta attorno gira verso il gregge. */
const SHAPE = `<svg viewBox="-32 -32 64 64" aria-hidden="true">
<path class="tip" d="M-10-19L0-30 10-19Z"/>
<circle r="19"/>
<path class="legs" d="M-5 6v6M4 6v6"/>
<path class="wool" d="M-9 6c-4 0-5-5-2-7-1-4 3-6 6-4 2-3 7-3 8 0 4-1 6 3 4 6 1 3-1 5-4 5z"/>
<ellipse class="face" cx="9" cy="-1" rx="4" ry="5"/>
</svg>`;

interface Point {
  x: number;
  z: number;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Il centro del gregge visto da una pecora: la media della metà più raccolta delle altre, così poche
 * pecore lontane non lo spostano. Conta tutte allo stesso modo, perché chi gioca non sa quali sono agenti.
 */
export function flockCenter(sheep: readonly (Point & { id: number; alive: boolean })[], selfId: number): Point | null {
  const others = sheep.filter((s) => s.alive && s.id !== selfId);
  if (others.length < MIN_FLOCK) return null;
  const mean = (list: readonly Point[]): Point => ({
    x: list.reduce((a, s) => a + s.x, 0) / list.length,
    z: list.reduce((a, s) => a + s.z, 0) / list.length,
  });
  const c = mean(others);
  const dist = (s: Point): number => Math.hypot(s.x - c.x, s.z - c.z);
  return mean(others.sort((a, b) => dist(a) - dist(b)).slice(0, Math.ceil(others.length / 2)));
}

/**
 * Dove il bordo di `area` incontra la direzione (dx, dy) che parte dal suo centro, senza finire sui pulsanti
 * nell'angolo in basso a destra: di lato si ferma sopra, in basso si ferma prima.
 */
export function edgePoint(dx: number, dy: number, area: Box, corner: Box | null): { x: number; y: number } {
  const cx = (area.left + area.right) / 2;
  const cy = (area.top + area.bottom) / 2;
  const kx = dx ? (area.right - area.left) / 2 / Math.abs(dx) : Infinity;
  const ky = dy ? (area.bottom - area.top) / 2 / Math.abs(dy) : Infinity;
  const k = Math.min(kx, ky);
  const p = { x: cx + dx * k, y: cy + dy * k };
  if (corner && p.x > corner.left && p.y > corner.top) {
    if (kx < ky) p.y = corner.top;
    else p.x = Math.max(area.left, corner.left);
  }
  return p;
}

/**
 * Segnale al bordo dello schermo che dice da che parte sta il gregge quando non lo si vede.
 * Usa solo le posizioni, che tutti vedono già.
 */
export class FlockArrow {
  private readonly tip: SVGElement;
  private readonly at = new THREE.Vector3();
  private center: Point | null = null;
  private on = false;
  /** Da che lato del centro sta quando è in basso: cambia solo se la direzione è chiara, o salterebbe. */
  private side = 1;

  /** `players` e `buttons` sono gli elementi da non coprire. */
  constructor(private readonly el: HTMLElement, private readonly players: HTMLElement, private readonly buttons: HTMLElement) {
    el.innerHTML = SHAPE;
    el.classList.remove('on');
    this.tip = el.querySelector('.tip')!;
  }

  /** `self` è la propria pecora, null se non se ne guida una viva. */
  tick(dt: number, sheep: readonly (Point & { id: number; alive: boolean })[], self: (Point & { id: number }) | null, camera: THREE.PerspectiveCamera): void {
    const c = self && flockCenter(sheep, self.id);
    if (!self || !c) {
      this.center = null;
      this.show(false);
      return;
    }
    const k = this.center ? Math.min(1, dt * 4) : 1;
    this.center = { x: lerp(this.center?.x ?? 0, c.x, k), z: lerp(this.center?.z ?? 0, c.z, k) };

    // Nello spazio della telecamera x va a destra e y in alto: vale anche per ciò che sta alle spalle.
    camera.updateMatrixWorld();
    const v = this.at.set(this.center.x, 0.8, this.center.z).applyMatrix4(camera.matrixWorldInverse);
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const off = v.z < 0 ? Math.max(Math.abs(v.x) / (-v.z * half * camera.aspect), Math.abs(v.y) / (-v.z * half)) : Infinity;
    const away = Math.hypot(this.center.x - self.x, this.center.z - self.z);
    const close = sheep.filter((s) => s.alive && s.id !== self.id && Math.hypot(s.x - self.x, s.z - self.z) < CLOSE).length;
    this.show(this.on ? off > INSIDE && away > NEAR && close < AMONG : off > 1 && away > FAR && close < ALONE);
    if (!this.on) return;

    const len = Math.hypot(v.x, v.y) || 1;
    const dx = v.x / len;
    const dy = -v.y / len;
    const { area, corner } = this.room();
    const p = edgePoint(dx, dy, area, corner);
    if (Math.abs(dx) > 0.12) this.side = Math.sign(dx);
    const mid = this.el.parentElement!.clientWidth / 2;
    if (p.y > area.bottom - 1 && Math.abs(p.x - mid) < ASIDE) p.x = mid + this.side * ASIDE;
    this.el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    this.tip.style.transform = `rotate(${Math.atan2(dx, -dy).toFixed(3)}rad)`;
  }

  private show(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle('on', on);
  }

  /** Lo spazio libero: sotto la barra in alto, a destra dell'elenco, lontano dai pulsanti. */
  private room(): { area: Box; corner: Box | null } {
    const hud = this.el.parentElement!.getBoundingClientRect();
    const list = this.players.getBoundingClientRect();
    const b = this.buttons.getBoundingClientRect();
    // Su PC i pulsanti sono una fila lungo tutto il fondo, sul telefono un ventaglio nell'angolo.
    const row = b.width > hud.width / 2;
    const top = list.top - hud.top + PAD - 10;
    const left = list.right - hud.left + PAD - 10;
    // I pulsanti stanno 14 px sopra il margine di sicurezza dell'iPhone, da cui parte anche l'etichetta.
    const area: Box = {
      left: Math.min(left, hud.width / 3), top,
      right: hud.width - (hud.right - b.right) - (row ? PAD : PAD - 10),
      bottom: Math.max(top, (row ? b.top : b.bottom + 14) - hud.top - PAD - LABEL),
    };
    const corner = row ? null : { left: b.left - hud.left - PAD, top: clamp(b.top - hud.top - PAD + 12, PAD, area.bottom), right: area.right, bottom: area.bottom };
    return { area, corner };
  }
}

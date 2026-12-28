import type { Particle, Particles } from './particles';

/** Un punto nello spazio. */
export interface Spot {
  x: number;
  y: number;
  z: number;
}

const FIRE = [0xffd24a, 0xff9a2e, 0xff6a1f];
const SPARK = [0xbfe0ff, 0x7fb4ff, 0xe8f4ff];
const PARTY = [0xffd23f, 0xffffff, 0xff6b5e, 0x5ec8ff, 0x7ed957];
const POWDER = 0xefe9dd;
const SOOT = 0x4a4642;

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const pick = (list: readonly number[]): number => list[Math.floor(Math.random() * list.length)];

/** Direzione a caso attorno a `d` (lunga 1): `spread` a zero la segue esatta. */
function around(d: Spot, spread: number): Spot {
  return { x: d.x + rnd(-spread, spread), y: d.y + rnd(-spread, spread), z: d.z + rnd(-spread, spread) };
}

function toward(from: Spot, to: Spot): { d: Spot; dist: number } {
  const v = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const dist = Math.hypot(v.x, v.y, v.z) || 1;
  return { d: { x: v.x / dist, y: v.y / dist, z: v.z / dist }, dist };
}

/** Vampata alla volata, con le faville. `own`: il proprio colpo ne ha meno, per non coprire il mirino. */
export function muzzle(ps: Particles, from: Spot, to: Spot, own: boolean): void {
  const { d } = toward(from, to);
  const { x, y, z } = from;
  ps.add({ shape: 'star', x, y, z, life: 0.09, size: own ? 0.22 : 0.4, grow: own ? 0.38 : 0.75, color: 0xffc44a });
  ps.add({ shape: 'glow', x, y, z, life: 0.16, size: own ? 0.45 : 0.9, grow: own ? 0.7 : 1.5, color: 0xff9a2e, alpha: own ? 0.55 : 0.8 });
  for (let i = 0; i < (own ? 9 : 16); i++) {
    const a = around(d, 0.4);
    const sp = rnd(4, 13);
    ps.add({ shape: 'streak', x, y, z, vx: a.x * sp, vy: a.y * sp + 0.6, vz: a.z * sp, life: rnd(0.14, 0.42), size: 0.022, color: pick(FIRE), gravity: 7, drag: 4 });
  }
  for (let i = 0; i < (own ? 3 : 9); i++) {
    const a = around(d, 0.35);
    const sp = rnd(0.5, own ? 1 : 2.6);
    ps.add({
      shape: 'cloud', x, y, z, vx: a.x * sp, vy: a.y * sp + 0.35, vz: a.z * sp, delay: rnd(0, 0.06),
      life: own ? rnd(0.35, 0.6) : rnd(0.8, 1.5), size: 0.06, grow: own ? rnd(0.14, 0.22) : rnd(0.3, 0.6), color: POWDER, alpha: own ? 0.25 : 0.5, gravity: -0.4, drag: 2.5,
    });
  }
}

/** Scia: il proiettile che passa e, dietro, un filo di fumo e di luce che si disperde. */
export function trail(ps: Particles, from: Spot, to: Spot, own: boolean): void {
  const { d, dist } = toward(from, to);
  const flight = 0.07;
  ps.add({ shape: 'streak', ...from, vx: (d.x * dist) / flight, vy: (d.y * dist) / flight, vz: (d.z * dist) / flight, life: flight, size: 0.05, color: 0xffe08a });
  // Il proprio sparo si vede d'infilata: vicino alla zampa la scia si ammucchierebbe sul mirino.
  const start = own ? Math.min(3, dist) : 0.5;
  const step = Math.max(0.28, dist / 75);
  for (let s = start; s < dist; s += step) {
    const at = s + rnd(-0.14, 0.14);
    const p = { x: from.x + d.x * at, y: from.y + d.y * at, z: from.z + d.z * at, delay: (s / dist) * flight };
    ps.add({
      ...p, shape: 'cloud', vx: rnd(-0.25, 0.25), vy: rnd(0, 0.3), vz: rnd(-0.25, 0.25),
      life: own ? rnd(0.25, 0.45) : rnd(0.6, 1.2), size: 0.07, grow: own ? 0.12 : rnd(0.2, 0.34), color: POWDER, alpha: own ? 0.22 : 0.45, drag: 1.5,
    });
    if (Math.random() < 0.5) {
      ps.add({
        ...p, shape: 'glow', vx: rnd(-0.6, 0.6), vy: rnd(-0.3, 0.6), vz: rnd(-0.6, 0.6),
        life: rnd(0.2, 0.55), size: 0.11, grow: 0.03, color: pick(FIRE), alpha: own ? 0.5 : 0.9, drag: 2,
      });
    }
  }
}

/** Il lampo dove il colpo arriva; `d` è la direzione del colpo. */
function flash(ps: Particles, at: Spot): void {
  ps.add({ ...at, shape: 'star', life: 0.1, size: 0.25, grow: 0.6, color: 0xffe08a });
  ps.add({ ...at, shape: 'glow', life: 0.2, size: 0.4, grow: 0.9, color: 0xffb04a, alpha: 0.7 });
}

/** Colpita la lana, o il pelo del cane: ciuffi che schizzano e poi scendono piano. */
export function tufts(ps: Particles, at: Spot, dx: number, dz: number, color: number): void {
  flash(ps, at);
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = rnd(0.8, 5);
    // Quasi tutti dalla parte da cui esce il colpo, qualcuno all'indietro.
    const push = rnd(-1.5, 4);
    ps.add({
      ...at, shape: 'cloud', vx: Math.sin(a) * sp + dx * push, vy: rnd(0.5, 4.5), vz: Math.cos(a) * sp + dz * push,
      life: rnd(0.9, 2.1), size: rnd(0.1, 0.16), grow: rnd(0.16, 0.3), color, alpha: 1, gravity: 1.1, drag: 2.6,
    });
  }
}

/** Colpito qualcosa di duro o il terreno: sbuffo del colore della materia, verso chi ha sparato. */
export function chip(ps: Particles, at: Spot, dx: number, dz: number, color: number, count = 9): void {
  flash(ps, at);
  dust(ps, at, dx, dz, color, count);
}

function dust(ps: Particles, at: Spot, dx: number, dz: number, color: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const back = rnd(0.3, 2.4);
    ps.add({
      ...at, shape: 'cloud', vx: -dx * back + rnd(-1.1, 1.1), vy: rnd(0.4, 2.4), vz: -dz * back + rnd(-1.1, 1.1),
      life: rnd(0.6, 1.3), size: 0.1, grow: rnd(0.3, 0.65), color, alpha: 0.6, gravity: 0.6, drag: 2.8,
    });
  }
}

/** Colpito l'abbeveratoio: schizzi d'acqua. */
export function splash(ps: Particles, at: Spot): void {
  ps.add({ ...at, shape: 'ring', life: 0.6, size: 0.1, grow: 0.9, color: 0xbfe6ff, alpha: 0.5 });
  for (let i = 0; i < 26; i++) {
    ps.add({
      ...at, shape: 'cloud', vx: rnd(-1.8, 1.8), vy: rnd(1.5, 5), vz: rnd(-1.8, 1.8),
      life: rnd(0.5, 1), size: rnd(0.08, 0.14), grow: 0.05, color: i % 3 ? 0x9fd4f2 : 0xffffff, alpha: 0.9, gravity: 9.8, drag: 0.4,
    });
  }
}

/** Polvere che si allarga a cerchio da terra: cadute, atterraggi, fulmini. */
export function groundWave(ps: Particles, x: number, z: number, radius: number, color: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const a = ((i + Math.random()) / count) * Math.PI * 2;
    const sp = radius * rnd(2, 3.2);
    ps.add({
      shape: 'cloud', x: x + Math.sin(a) * 0.3, y: 0.15, z: z + Math.cos(a) * 0.3, vx: Math.sin(a) * sp, vy: rnd(0.1, 0.8), vz: Math.cos(a) * sp,
      life: rnd(0.6, 1.2), size: 0.15, grow: radius * rnd(0.2, 0.38), color, alpha: 0.5, drag: 2.8,
    });
  }
}

/** Dove cade il fulmine: bagliore, onda, faville elettriche, terra che salta e scariche che crepitano ancora. */
export function strike(ps: Particles, x: number, z: number, path: readonly Spot[]): void {
  ps.add({ shape: 'glow', x, y: 0.7, z, life: 0.4, size: 2.2, grow: 4, color: 0x7fb4ff, alpha: 0.75 });
  ps.add({ shape: 'star', x, y: 0.6, z, life: 0.16, size: 0.9, grow: 1.9, color: 0xcfe4ff });
  ps.add({ shape: 'ring', x, y: 0.12, z, life: 0.45, size: 0.4, grow: 4.2, color: 0xa9ccff, alpha: 0.8 });
  for (let i = 0; i < 40; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = rnd(2, 9);
    ps.add({
      shape: 'streak', x, y: 0.4, z, vx: Math.sin(a) * sp, vy: rnd(1.5, 9), vz: Math.cos(a) * sp,
      life: rnd(0.35, 1), size: 0.045, color: i % 4 ? pick(SPARK) : pick(FIRE), gravity: 13, drag: 1.2,
    });
  }
  groundWave(ps, x, z, 1.7, 0xb89a72, 14);
  // Lungo il fulmine restano scintille che cadono piano.
  for (const p of path) {
    if (p.y > 16) break;
    for (let i = 0; i < 2; i++) {
      ps.add({
        shape: 'glow', x: p.x + rnd(-0.3, 0.3), y: p.y + rnd(-1, 1), z: p.z + rnd(-0.3, 0.3), vx: rnd(-0.8, 0.8), vy: rnd(-0.6, 0.4), vz: rnd(-0.8, 0.8),
        delay: rnd(0.05, 0.25), life: rnd(0.5, 1.2), size: 0.28, grow: 0.05, color: pick(SPARK), alpha: 0.9, gravity: 0.8, drag: 1,
      });
    }
  }
  // Scariche a terra, sempre più rade.
  for (let i = 0; i < 22; i++) {
    const a = Math.random() * Math.PI * 2;
    const far = rnd(0.3, 1.5);
    const dir = a + rnd(-1.5, 1.5);
    ps.add({
      shape: 'streak', x: x + Math.sin(a) * far, y: rnd(0.1, 0.7), z: z + Math.cos(a) * far, vx: Math.sin(dir) * 6, vy: rnd(-3, 5), vz: Math.cos(dir) * 6,
      delay: 0.25 + 1.6 * Math.random() ** 1.6, life: rnd(0.08, 0.16), size: 0.05, color: pick(SPARK),
    });
  }
}

/** Faville che salgono da ciò che brucia ancora. */
export function embers(ps: Particles, x: number, y: number, z: number, count: number, wide = 0.4): void {
  for (let i = 0; i < count; i++) {
    ps.add({
      shape: 'glow', x: x + rnd(-wide, wide), y, z: z + rnd(-wide, wide), vx: rnd(-0.35, 0.35), vy: rnd(0.8, 1.8), vz: rnd(-0.35, 0.35),
      delay: rnd(0, 0.35), life: rnd(0.7, 1.5), size: 0.055, grow: 0.015, color: pick(FIRE), gravity: -0.2, drag: 0.5,
    });
  }
}

/** Un masso del vulcano si schianta e va in pezzi: fiammata, faville, terra e fumo. */
export function crash(ps: Particles, x: number, z: number): void {
  ps.add({ shape: 'glow', x, y: 0.7, z, life: 0.4, size: 1.6, grow: 3.8, color: 0xff7a1f, alpha: 0.85 });
  ps.add({ shape: 'ring', x, y: 0.12, z, life: 0.5, size: 0.5, grow: 4.6, color: 0xffc98a, alpha: 0.6 });
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = rnd(2, 8);
    ps.add({ shape: 'streak', x, y: 0.4, z, vx: Math.sin(a) * sp, vy: rnd(2, 9), vz: Math.cos(a) * sp, life: rnd(0.4, 1), size: 0.05, color: pick(FIRE), gravity: 13, drag: 1 });
  }
  for (let i = 0; i < 9; i++) {
    ps.add({
      shape: 'cloud', x: x + rnd(-0.6, 0.6), y: rnd(0.3, 0.9), z: z + rnd(-0.6, 0.6), vx: rnd(-1.4, 1.4), vy: rnd(0.8, 2.6), vz: rnd(-1.4, 1.4),
      life: rnd(1.1, 2.2), size: 0.4, grow: rnd(0.9, 1.6), color: SOOT, alpha: 0.5, gravity: -0.4, drag: 2,
    });
  }
  groundWave(ps, x, z, 2.2, 0x9a7a54, 16);
  embers(ps, x, 0.4, z, 8, 0.9);
}

/** La cima salta: sfere di fuoco, roccia e cenere, viste da duecento metri. */
export function eruption(ps: Particles, at: Spot): void {
  ps.add({ ...at, shape: 'glow', life: 1.6, size: 26, grow: 75, color: 0xff8a2a, alpha: 0.9 });
  ps.add({ ...at, shape: 'star', life: 0.35, size: 18, grow: 60, color: 0xffd08a });
  for (let i = 0; i < 60; i++) {
    const a = Math.random() * Math.PI * 2;
    const out = rnd(4, 34);
    const v = { vx: Math.sin(a) * out, vy: rnd(14, 62), vz: Math.cos(a) * out };
    ps.add({ ...at, ...v, shape: 'streak', life: rnd(1.6, 3.4), size: 0.7, color: pick(FIRE), gravity: 18, drag: 0.15 });
    if (i % 2) continue;
    ps.add({ ...at, vx: v.vx * 0.7, vy: v.vy * 0.8, vz: v.vz * 0.7, shape: 'cloud', delay: rnd(0, 0.3), life: rnd(3, 5.5), size: 6, grow: rnd(16, 28), color: SOOT, alpha: 0.75, drag: 1 });
  }
}

/** Un trattore va in pezzi: palla di fuoco, onda e fumo nero. */
export function explosion(ps: Particles, x: number, z: number): void {
  ps.add({ shape: 'glow', x, y: 1.1, z, life: 0.45, size: 2, grow: 4.5, color: 0xff8a2a, alpha: 0.9 });
  ps.add({ shape: 'star', x, y: 1.1, z, life: 0.16, size: 1, grow: 2.4, color: 0xffc44a });
  ps.add({ shape: 'ring', x, y: 0.12, z, life: 0.5, size: 0.6, grow: 5, color: 0xffc98a, alpha: 0.6 });
  for (let i = 0; i < 18; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = rnd(0.8, 4);
    const p: Omit<Particle, 'shape' | 'life' | 'size' | 'color'> = { x: x + rnd(-0.6, 0.6), y: rnd(0.6, 1.4), z: z + rnd(-0.6, 0.6), vx: Math.sin(a) * sp, vy: rnd(1, 4), vz: Math.cos(a) * sp, drag: 2.4 };
    ps.add({ ...p, shape: 'glow', life: rnd(0.25, 0.6), size: 0.5, grow: 0.9, color: pick(FIRE), alpha: 0.55 });
    ps.add({ ...p, shape: 'cloud', delay: rnd(0.1, 0.25), life: rnd(1.2, 2.4), size: 0.35, grow: rnd(0.8, 1.4), color: SOOT, alpha: 0.6, gravity: -0.5 });
  }
  groundWave(ps, x, z, 2, 0xb89a72, 16);
  embers(ps, x, 1, z, 14, 1);
}

/** Coriandoli che piovono sul vincitore. */
export function confetti(ps: Particles, x: number, z: number, count: number): void {
  for (let i = 0; i < count; i++) {
    ps.add({
      shape: 'confetti', x: x + rnd(-2.6, 2.6), y: rnd(3.2, 4.8), z: z + rnd(-2.6, 2.6), vx: rnd(-0.9, 0.9), vy: rnd(-0.6, 0.4), vz: rnd(-0.9, 0.9),
      delay: rnd(0, 0.5), life: rnd(3, 4.2), size: rnd(0.045, 0.08), color: pick(PARTY), gravity: 0.45, drag: 0.5,
    });
  }
}

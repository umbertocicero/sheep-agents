/**
 * Il carattere delle pecore: aspetto, sguardo, orecchie, mandibola e lana che rimbalza. Tutto dipende solo dal numero
 * della pecora, dal tempo di gioco e da ciò che di lei già si vede (passo, salto, brucare): mai dal ruolo. Così un agente
 * si comporta come le altre e online tutti vedono la stessa pecora.
 */
import * as THREE from 'three';
import { patch } from './patch';

const { smoothstep, clamp } = THREE.MathUtils;

/** Numero da 0 a 1 che dipende solo dagli argomenti. */
function hash(a: number, b: number): number {
  const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return h - Math.floor(h);
}

// ------------------------------------------------------------ aspetto

/** Dove spunta un ciuffo sulla testa: posizione, inclinazione e grandezza. */
export interface Tuft { x: number; y: number; z: number; tilt: number; lean: number; size: number }

export interface Look {
  size: number;
  /** Larghezza rispetto alle altre: magra o paffuta. */
  wide: number;
  /** Orecchie storte: quanto sta su la sinistra e quanto la destra (rad). */
  ears: [number, number];
  tufts: readonly Tuft[];
}

const QUIFF: Tuft[] = [{ x: 0, y: 0.43, z: 0.03, tilt: 0.15, lean: 0.1, size: 1.1 }];
const FRINGE: Tuft[] = [{ x: 0.03, y: 0.4, z: 0.15, tilt: 1.05, lean: -0.35, size: 1 }];
const BUNCHES: Tuft[] = [{ x: 0.17, y: 0.38, z: 0, tilt: 0, lean: -0.75, size: 0.95 }, { x: -0.17, y: 0.38, z: 0, tilt: 0, lean: 0.75, size: 0.95 }];

/**
 * Pochi aspetti, ognuno portato da più pecore del gregge: danno varietà, ma chi ha perso di vista una sospettata non
 * la ritrova a colpo sicuro.
 */
export const LOOKS: readonly Look[] = [
  { size: 1, wide: 1, ears: [0.28, -0.12], tufts: QUIFF },
  { size: 1.05, wide: 1.04, ears: [-0.1, -0.1], tufts: [] },
  { size: 0.95, wide: 0.97, ears: [0.1, 0.1], tufts: BUNCHES },
  { size: 1.02, wide: 1, ears: [-0.45, 0.3], tufts: [] },
  { size: 0.98, wide: 1.05, ears: [0, 0], tufts: [] },
  { size: 1.04, wide: 0.98, ears: [-0.3, -0.35], tufts: FRINGE },
  { size: 0.96, wide: 1.02, ears: [0.35, 0.3], tufts: [] },
  { size: 1.01, wide: 0.97, ears: [0.25, -0.5], tufts: QUIFF },
  { size: 0.97, wide: 1, ears: [-0.15, 0.1], tufts: [] },
  { size: 1.03, wide: 1.03, ears: [0.1, -0.2], tufts: FRINGE },
];

export const lookOf = (id: number): Look => LOOKS[id % LOOKS.length];

export const FLOWER = new THREE.Color(0xff8fb8);
/**
 * Fiore dietro l'orecchio sinistro: lo portano solo tre pecore del gregge (Umberto: «Troppe pecore con il fiore in
 * testa»), con lo stesso aspetto e lo stesso colore, così tra loro si confondono. Mai una sola: si ritroverebbe sempre.
 */
export const hasFlower = (id: number): boolean => id < 30 && id % LOOKS.length === 4;

// ------------------------------------------------------------ occhi e bocca

/** Quanto sono chiuse le palpebre, da 0 a 1: un battito ogni pochi secondi, a volte doppio. */
export function blink(id: number, t: number): number {
  const k = t / 3.1 + id * 0.618;
  const n = Math.floor(k);
  const at = (k - n) * 3.1 - hash(id, n) * 1.5;
  const once = (s: number) => clamp(1.7 - Math.abs(s - 0.09) / 0.053, 0, 1);
  return Math.max(once(at), hash(n, id + 0.5) > 0.7 ? once(at - 0.27) : 0);
}

/** Occhiata di sbieco: -1 a destra, 1 a sinistra, 0 quando non ne sta dando. */
export function sideEye(id: number, t: number): number {
  const EVERY = 4.3;
  const k = t / EVERY + id * 0.377;
  const n = Math.floor(k);
  if (hash(id + 0.3, n) > 0.55) return 0;
  const s = (k - n) * EVERY;
  const long = 0.9 + hash(n, id) * 1.3;
  return (hash(id + 0.7, n) > 0.5 ? 1 : -1) * smoothstep(s, 0, 0.12) * (1 - smoothstep(s, long, long + 0.18));
}

/** Ruminare a bocca chiusa, da ferme: quanto, da 0 a 1. */
export function ruminate(id: number, t: number): number {
  const EVERY = 13;
  const k = t / EVERY + id * 0.271;
  const n = Math.floor(k);
  if (hash(id + 0.9, n) > 0.5) return 0;
  const s = (k - n) * EVERY;
  return smoothstep(s, 0, 0.6) * (1 - smoothstep(s, 5.5, 6.3));
}

/** Passo della masticazione, lenta (rad). */
export const chewPhase = (id: number, t: number): number => t * 5.6 + id * 1.9;

/** Rumore forte in un punto, all'istante `at`. */
export interface Bang { x: number; z: number; at: number }
/** Dopo tanto nessuno ne ha più gli occhi sbarrati (s). */
export const SHOCK_TIME = 2.2;

/** Occhi sbarrati per un colpo, da 0 a 1: il suono arriva prima a chi è vicino, e chi è vicino ci resta peggio. */
export function shock(id: number, x: number, z: number, now: number, bangs: readonly Bang[]): number {
  let most = 0;
  for (const b of bangs) {
    const far = Math.hypot(x - b.x, z - b.z);
    const t = now - b.at - Math.min(0.6, far / 60) - hash(id, 3) * 0.12;
    if (t > 0) most = Math.max(most, smoothstep(t, 0, 0.07) * (1 - smoothstep(t, 0.6, 1.3)) * (1 - 0.4 * Math.min(1, far / 45)));
  }
  return most;
}

// ------------------------------------------------------------ corpo

/** Ciò che si vede di una pecora in un fotogramma. */
export interface Gait {
  id: number;
  clock: number;
  /** Passo (rad) e quanto cammina e corre, da 0 a 1. */
  phase: number;
  moving: number;
  running: number;
  /** Fase del salto (0..1 in aria) e secondi dall'atterraggio. */
  jump: number;
  landed: number;
  graze: number;
  shock: number;
}

/** Molla smorzata: parte da 1 e oscilla fino a fermarsi. */
const spring = (t: number, damp: number, fast: number): number => (t >= 0 && t < 1.4 ? Math.exp(-t * damp) * Math.cos(t * fast) : 0);

/** Schiacciamento del corpo: positivo più basso e largo, negativo più alto e stretto. */
export function squash(g: Gait): number {
  // A ogni passo si abbassa quando tocca terra e si allunga in cima.
  let k = Math.cos(g.phase * 2) * (0.012 * g.moving + 0.04 * g.running) - 0.05 * g.shock;
  if (g.jump > 0 && g.jump <= 1) k = -0.12 * Math.abs(Math.cos(g.jump * Math.PI)) * smoothstep(g.jump, 0, 0.12);
  else if (g.jump === 0) k += 0.24 * spring(g.landed, 7, 19);
  return k;
}

/** Di quanto la lana in cima resta indietro rispetto al corpo (m), in `out` da `at`. */
export function sway(g: Gait, out: Float32Array): void {
  const walk = g.moving * 0.016 + g.running * 0.034;
  out[0] = Math.sin(g.phase - 0.6) * walk * 0.9;
  out[1] = Math.sin(g.phase * 2 - 1.1) * walk + Math.sin(g.clock * 1.7 + g.id) * 0.004 * (1 - g.moving);
  out[2] = Math.cos(g.phase * 2 - 0.4) * walk * 0.5;
  if (g.jump > 0 && g.jump <= 1) out[1] = -0.06 * Math.cos(g.jump * Math.PI);
  else if (g.jump === 0) out[1] -= 0.085 * spring(g.landed - 0.03, 5.5, 19);
}

/** Angolo delle orecchie (rad, positivo = su): `out[0]` la sinistra, `out[1]` la destra. */
export function earAngles(g: Gait, base: readonly [number, number], out: Float32Array): void {
  let both = Math.sin(g.phase * 2 - 1.5) * (0.14 * g.moving + 0.36 * g.running) - 0.2 * g.graze + 0.5 * g.shock;
  // In salita restano giù, in discesa volano su; toccando terra ricadono.
  if (g.jump > 0 && g.jump <= 1) both = -0.65 * Math.cos(g.jump * Math.PI);
  else if (g.jump === 0) both -= 0.6 * spring(g.landed - 0.04, 4.5, 15);
  // Da ferma ogni tanto ne scuote una, come per scacciare una mosca.
  const k = g.clock / 5.3 + g.id * 0.729;
  const n = Math.floor(k);
  const s = (k - n) * 5.3;
  const flick = s < 0.4 && hash(g.id + 0.1, n) < 0.6 ? Math.sin(s * 47) * 0.4 * (1 - s / 0.4) * (1 - g.running) : 0;
  const left = hash(g.id + 0.2, n) < 0.5;
  // Con tutto il resto addosso un orecchio storto non deve girare dietro la testa.
  out[0] = clamp(base[0] + both + (left ? flick : 0), -0.95, 0.95);
  out[1] = clamp(base[1] + both + (left ? 0 : flick), -0.95, 0.95);
}

// ------------------------------------------------------------ shader

/**
 * Lana elastica: chi sta in alto segue `live` (m), chi sta alle zampe no, e ogni batuffolo un po' a modo suo.
 * `low` e `high`: da che altezza comincia a muoversi e dove si muove del tutto.
 */
export function bouncy<T extends THREE.Material>(material: T, low: number, high: number): T {
  return patch(material, 'bouncy', (s) => {
    s.uniforms.uHang = { value: new THREE.Vector2(low, high) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 live;\nuniform vec2 uHang;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed += live * smoothstep(uHang.x, uHang.y, position.y) * (0.8 + 0.35 * sin(position.x * 9.0 + position.z * 7.0));`);
  });
}

/**
 * Muso vivo: `live.xy` sono gli angoli delle orecchie, `live.zw` lo spostamento della mandibola (m), `mood.x` quanto la
 * bocca è spalancata e `mood.y` quanto le guance sono piene. Lo usano la testa e ciò che sta in bocca, che così seguono
 * la stessa pelle. Bocca e guance sono forme già pronte nei vertici (`expressive` in `sheepGeometry.ts`); orecchie e
 * mandibola si riconoscono dalla posizione, con le misure di `ear` e `FACE`.
 */
export function lively<T extends THREE.Material>(material: T): T {
  return patch(material, 'lively', (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', /* glsl */ `#include <common>
attribute vec4 live;
attribute vec2 mood;
attribute vec4 lip;
attribute vec3 cheek;
attribute vec3 lipNormal;
attribute vec3 cheekNormal;
varying vec2 vLip;
const vec2 EAR_ROOT = vec2(0.226, 0.158);
mat2 earTurn() {
  float t = clamp((abs(position.x) - 0.24) / 0.34, 0.0, 1.0) * smoothstep(-0.12, -0.03, position.y);
  float a = (position.x > 0.0 ? live.x : live.y) * smoothstep(0.0, 0.18, t) * (0.6 + 0.4 * t);
  return mat2(cos(a), sin(a), -sin(a), cos(a));
}`)
      .replace('#include <beginnormal_vertex>', /* glsl */ `#include <beginnormal_vertex>
vec2 mirrored = vec2(position.x > 0.0 ? 1.0 : -1.0, 1.0);
objectNormal.xy = earTurn() * (objectNormal.xy * mirrored) * mirrored;
objectNormal += lipNormal * mood.x + cheekNormal * mood.y;`)
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
{
  vec2 side = vec2(position.x > 0.0 ? 1.0 : -1.0, 1.0);
  transformed.xy = (earTurn() * (transformed.xy * side - EAR_ROOT) + EAR_ROOT) * side;
  transformed.xy += live.zw * (1.0 - smoothstep(-0.42, -0.24, position.y)) * smoothstep(0.2, 0.36, position.z);
  transformed += lip.xyz * mood.x + cheek * mood.y;
  vLip = vec2(lip.w, mood.x);
}`);
    // La gola: scura in fondo, rossa verso le labbra. Il bordo si decide per punto, così resta netto.
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLip;')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
float throat = smoothstep(0.0, 0.1, vLip.x) * smoothstep(0.08, 0.3, vLip.y);
diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.16, 0.034, 0.038), vec3(0.012, 0.003, 0.004), smoothstep(0.05, 0.6, vLip.x)), throat);`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - throat;');
  });
}

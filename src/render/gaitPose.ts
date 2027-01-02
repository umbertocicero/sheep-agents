import * as THREE from 'three';
import { clamp, lerp } from '../sim/math';
import { pivot, type BoneName, type Build, type Rig } from './pelt';

/**
 * Come si muovono lupi e cane: andatura, zampe e portamento. Le zampe si piegano da sole per arrivare dove devono appoggiare,
 * e finché sono a terra restano ferme sul prato: il passo è lungo quanto la strada che fa il corpo.
 */

const { smoothstep } = THREE.MathUtils;

/** Il portamento, da 0 a 1 ognuno; `look` e `tilt` girano la testa (rad), `jaw` apre la bocca. */
export interface Stance {
  /** Acquattato, con la testa bassa e gli occhi sulla preda. */
  stalk: number;
  /** Annusa per terra. */
  sniff: number;
  sit: number;
  /** Morde e tira. */
  bite: number;
  look: number;
  tilt: number;
  jaw: number;
}
export const STANDING: Stance = { stalk: 0, sniff: 0, sit: 0, bite: 0, look: 0, tilt: 0, jaw: 0 };

export interface Motion {
  /** In avanti, o all'indietro se negativa (m/s). */
  speed: number;
  /** Quanto gira (rad/s). */
  spin: number;
  /** Giri completi del passo. */
  phase: number;
  clock: number;
  /** Pendenza del terreno lungo il corpo: quanto sale in un metro. */
  slope: number;
}

/** Strada di un passo completo (m): chi è più grosso lo fa più lungo. */
const stride = (speed: number, size: number): number => (0.554 + 0.27 * Math.min(8, Math.abs(speed))) * size;
/** Passi completi al secondo. Girando sul posto fa passetti. */
export const pace = (speed: number, spin: number, size: number): number =>
  (Math.abs(speed) + Math.min(0.5, Math.abs(spin) * 0.3) * (1 - smoothstep(Math.abs(speed), 0.2, 0.8))) / stride(speed, size) * (speed < 0 ? -1 : 1);

const trotting = (v: number): number => smoothstep(v, 1.8, 2.5);
const galloping = (v: number): number => smoothstep(v, 4.2, 5.2);

/** Parte del passo in cui la zampa sta a terra. */
const grounded = (v: number): number => lerp(lerp(0.64, 0.45, trotting(v)), 0.3, galloping(v));

type Leg = 'hindL' | 'foreL' | 'hindR' | 'foreR';
const LEGS: Leg[] = ['hindL', 'foreL', 'hindR', 'foreR'];
/** Ordine delle zampe: al passo una alla volta, al trotto in diagonale, al galoppo dietro e poi davanti. */
const ORDER: Record<Leg, [walk: number, trot: number, gallop: number]> = {
  hindL: [0, 0, 0], foreL: [0.25, 0.5, 0.56], hindR: [0.5, 0.5, 0.12], foreR: [0.75, 1, 0.7],
};

type P2 = { y: number; z: number };
const angle = (a: P2, b: P2): number => Math.atan2(b.z - a.z, b.y - a.y);
const dist = (a: P2, b: P2): number => Math.hypot(b.y - a.y, b.z - a.z);
/** Gira `p` attorno all'origine: positivo è muso in giù. */
const turn = (p: P2, a: number): P2 => ({ y: p.y * Math.cos(a) - p.z * Math.sin(a), z: p.y * Math.sin(a) + p.z * Math.cos(a) });
const add = (a: P2, b: P2): P2 => ({ y: a.y + b.y, z: a.z + b.z });
const O: P2 = { y: 0, z: 0 };

/** Le misure dell'animale a riposo. */
function measure({ pivots }: Build) {
  const from = (a: BoneName, b: BoneName): P2 => {
    const [p, q] = [pivot(pivots, a), pivot(pivots, b)];
    return { y: q.y - p.y, z: q.z - p.z };
  };
  return {
    fore: { top: from('chest', 'armL'), a: from('armL', 'foreL'), b: from('foreL', 'pawL'), ankle: pivot(pivots, 'pawL') },
    hind: { top: from('pelvis', 'thighL'), a: from('thighL', 'shankL'), b: from('shankL', 'hockL'), c: from('hockL', 'toesL'), ankle: pivot(pivots, 'toesL') },
    pelvis: pivot(pivots, 'pelvis'), spine: from('pelvis', 'spine'), chest: from('spine', 'chest'), shoulder: pivot(pivots, 'armL').x,
  };
}
const measured = new WeakMap<Build, ReturnType<typeof measure>>();

/** Piega due ossa da `hip` fino a `foot`. `bend`: 1 se il ginocchio va indietro, -1 se va avanti. */
function reach(hip: P2, foot: P2, a: P2, b: P2, bend: 1 | -1): { upper: number; lower: number } {
  const [la, lb] = [dist(O, a), dist(O, b)];
  const d = clamp(dist(hip, foot), Math.abs(la - lb) + 0.01, (la + lb) * 0.998);
  const upper = angle(hip, foot) + bend * Math.acos(clamp((la * la + d * d - lb * lb) / (2 * la * d), -1, 1));
  const knee = add(hip, { y: Math.cos(upper) * la, z: Math.sin(upper) * la });
  return { upper: upper - angle(O, a), lower: angle(knee, foot) - angle(O, b) };
}

/** Dov'è una zampa in questo istante: avanti e indietro rispetto al riposo, altezza, e quanto è sollevato il tallone. */
function step(u: number, duty: number, reachLen: number, high: number): { z: number; y: number; curl: number; back: number } {
  if (u < duty) {
    const s = u / duty;
    return { z: reachLen * (0.5 - s), y: 0, curl: smoothstep(s, 0.72, 1) * 0.55, back: s * 2 - 1 };
  }
  const s = (u - duty) / (1 - duty);
  const k = s * s * (3 - 2 * s);
  return { z: reachLen * (k - 0.5), y: high * Math.sin(Math.PI * s ** 0.8), curl: lerp(0.55, -0.1, smoothstep(s, 0.45, 0.95)) + 0.75 * Math.sin(Math.PI * Math.min(1, s * 1.15)) ** 2 * (1 - s), back: 1 - 2 * k };
}

const TAU = Math.PI * 2;

/** Mette lo scheletro in posa. La posizione e il verso dell'animale li dà chi chiama, muovendo l'osso `root`. */
export function poseGait(rig: Rig, build: Build, m: Motion, s: Stance): void {
  const REST = measured.get(build) ?? measure(build);
  measured.set(build, REST);
  const v = Math.abs(m.speed);
  const gait = v * build.pace;
  const going = smoothstep(v + Math.abs(m.spin) * 0.12, 0.03, 0.3);
  const [trot, gallop] = [trotting(gait), galloping(gait)];
  const cycle = m.phase * TAU;
  const duty = grounded(gait);
  const reachLen = (v > 0.05 ? stride(v, build.size) * duty : 0.1) / build.size * going * Math.min(1, 0.25 + v * 2.2);
  const breath = Math.sin(m.clock * 2.1) * (1 - going);

  // ---------------- tronco
  const bounce = going * (1 - gallop) * lerp(0.012, 0.03, trot) * Math.cos(cycle * 2 + (trot > 0.5 ? 1.2 : 0.4));
  const leap = gallop * 0.055 * Math.sin(cycle - 1.1);
  const rock = gallop * 0.13 * Math.sin(cycle + 0.5);
  const fold = gallop * 0.2 * Math.cos(cycle - 0.9);
  const sit = smoothstep(s.sit, 0, 1);
  const drop = 0.005 + 0.02 * going * (1 - trot) + 0.03 * trot + s.stalk * 0.13 + s.bite * 0.1 + s.sniff * 0.03;
  const pitch = rock - Math.atan(m.slope) + s.bite * -0.1 + s.sniff * 0.07 + s.stalk * 0.03 - sit * 0.68;
  const pelvis: P2 = { y: REST.pelvis.y - drop + bounce + leap - sit * 0.39, z: REST.pelvis.z + sit * 0.1 - s.bite * 0.1 };
  const back = pitch + fold - sit * 0.06;
  const spine = add(pelvis, turn(REST.spine, pitch));
  const front = back + fold * 0.6 + breath * 0.008 + s.sniff * 0.2 + s.stalk * 0.04 + sit * 0.2;
  const chest = add(spine, turn(REST.chest, back));
  // Il corpo si incurva verso la svolta, e ondeggia appena al passo.
  const curve = clamp(m.spin * 0.13, -0.28, 0.28) * (m.speed < 0 ? -1 : 1);
  const sway = Math.sin(cycle) * 0.035 * going * (1 - gallop);
  rig.pelvis.position.set(0, pelvis.y, pelvis.z);
  rig.pelvis.rotation.set(pitch, -curve * 0.6 + sway, -sway * 0.9 - clamp(m.spin * v * 0.012, -0.12, 0.12));
  rig.spine.rotation.set(back - pitch, curve * 0.6 - sway, sway * 0.5);
  rig.chest.rotation.set(front - back, curve * 0.6 - sway, sway * 0.6);

  // ---------------- zampe
  for (const leg of LEGS) {
    const hind = leg.startsWith('hind');
    const side = leg.endsWith('L') ? 'L' : 'R';
    const [walk, diag, bound] = ORDER[leg];
    const offset = lerp(lerp(walk, diag, trot), bound, gallop);
    const u = (((m.phase + offset) % 1) + 1) % 1;
    const at = step(u, duty, reachLen, going * (0.075 + 0.05 * trot + 0.07 * gallop) * (hind ? 0.85 : 1));
    const curl = at.curl * going;
    if (hind) {
      const r = REST.hind;
      // Seduto, il garretto si stende a terra.
      const ankle: P2 = { y: lerp(r.ankle.y + at.y + Math.max(0, curl) * 0.07, 0.065, sit), z: lerp(r.ankle.z + at.z, -0.1, sit) + s.stalk * 0.03 + s.bite * 0.12 };
      ankle.y += ankle.z * m.slope;
      const lean = lerp(0.1 * going + at.back * 0.42 * going + (at.y > 0 ? 0.25 * going : 0), -1.12, sit) - s.stalk * 0.25 - s.bite * 0.3;
      const hock = add(ankle, turn({ y: -r.c.y, z: -r.c.z }, lean));
      const hip = add(pelvis, turn(r.top, pitch));
      const { upper, lower } = reach(hip, hock, r.a, r.b, -1);
      const meta = angle(hock, ankle) - angle(O, r.c);
      rig[`thigh${side}`].rotation.set(upper - pitch, 0, 0);
      rig[`shank${side}`].rotation.x = lower - upper;
      rig[`hock${side}`].rotation.x = meta - lower;
      rig[`toes${side}`].rotation.x = lerp(curl, 0, sit) - Math.atan(m.slope) - meta;
      rig[`thigh${side}`].rotation.z = (side === 'L' ? 1 : -1) * sit * 0.3;
      continue;
    }
    const r = REST.fore;
    // La scapola accompagna la zampa: senza, il passo sarebbe corto e rigido.
    const slide: P2 = { y: at.y * 0.12 + Math.max(0, -Math.abs(at.back) + 0.6) * 0.02 * going, z: at.z * 0.3 };
    const shoulder = add(add(chest, turn(r.top, front)), slide);
    const plant = shoulder.z - slide.z - (REST.pelvis.z + REST.spine.z + REST.chest.z + r.top.z);
    const wrist: P2 = { y: r.ankle.y + at.y + Math.max(0, curl) * 0.09, z: r.ankle.z + at.z + Math.max(0, curl) * 0.05 + plant * sit + s.bite * 0.14 + s.stalk * 0.03 };
    wrist.y += wrist.z * m.slope;
    const { upper, lower } = reach(shoulder, wrist, r.a, r.b, 1);
    const arm = rig[`arm${side}`];
    const local = turn({ y: slide.y, z: slide.z }, -front);
    arm.position.set(side === 'L' ? REST.shoulder : -REST.shoulder, r.top.y + local.y, r.top.z + local.z);
    arm.rotation.x = upper - front;
    rig[`fore${side}`].rotation.x = lower - upper;
    rig[`paw${side}`].rotation.x = curl - Math.atan(m.slope) - lower;
  }

  // ---------------- collo e testa
  const nod = going * (Math.sin(cycle * 2 + 0.6) * 0.035 * (1 - gallop) + Math.sin(cycle + 2.4) * 0.07 * gallop);
  const neck = 0.14 + 0.24 * going * (1 - trot) + 0.3 * trot + 0.18 * gallop + s.stalk * 0.62 + s.sniff * 1.12 + s.bite * 0.75 - sit * 0.3 + breath * 0.012;
  const gaze = 0.02 + s.sniff * 0.72 + s.bite * 0.5 - s.stalk * 0.03 + nod;
  // Il collo parte da com'è messo il torace, la testa resta dritta rispetto al mondo.
  rig.neck.rotation.set(neck - front * 0.75 + nod, s.look * 0.45 + curve * 0.7, 0);
  const tipped = front * 0.25 + neck + nod;
  rig.head.rotation.set(gaze - tipped * (1 - s.sniff * 0.45) - Math.atan(m.slope) * 0.5, s.look * 0.55 + curve * 0.5, s.tilt);
  rig.jaw.rotation.x = s.jaw * 0.62;

  // ---------------- orecchie e coda
  const flick = (k: number): number => Math.max(0, Math.sin(m.clock * 0.9 + k) - 0.97) * 33 * Math.sin(m.clock * 31);
  const pinned = gallop * 0.75 + s.bite * 0.6;
  rig.earL.rotation.set(-pinned + s.stalk * 0.16, pinned * 0.3, -flick(0) * 0.22);
  rig.earR.rotation.set(-pinned + s.stalk * 0.16, -pinned * 0.3, flick(2.6) * 0.22);
  const wag = Math.sin(cycle - 0.8) * 0.16 * going * (1 - gallop) + Math.sin(m.clock * 1.3) * 0.09 * (1 - going) - curve * 0.9;
  const raise = 0.5 * trot + 0.35 * gallop + s.stalk * 0.25 + s.bite * 0.5 + sit * 0.15;
  rig.tail1.rotation.set(raise * 0.9 - pitch * (sit > 0.5 ? 0.2 : 0.8) + Math.sin(cycle * 2) * 0.05 * trot + sit * 0.35, wag * 0.6, 0);
  rig.tail2.rotation.set(raise * 0.35 + Math.sin(cycle * 2 - 0.9) * 0.07 * trot + sit * 0.3, wag * 0.7, 0);
  rig.tail3.rotation.set(0.12 + raise * 0.1 + Math.sin(cycle * 2 - 1.8) * 0.08 * trot + sit * 0.15, wag * 0.8, 0);
}

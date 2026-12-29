import { FLYING, HELD, TUMBLING } from '../sim/carry';
import type { SheepView, SimView } from '../render/sheepRenderer';
import type { DogView } from '../sim/dog';
import { clamp, lerp, wrapAngle } from '../sim/math';

type SheepShot = SheepView & { revealed: boolean };

interface Frame {
  time: number;
  sheep: SheepShot[];
  dog: DogView | null;
}

/** Quanto passato si conserva (s) e ogni quanto se ne prende un fotogramma (s). */
const KEEP = 2.5;
const EVERY = 1 / 31;
/** Dopo l'ultimo fotogramma chi correva rallenta in circa questo tempo (s). */
const GLIDE = 0.5;

/** Quanto è rallentata la scena, `t` secondi prima (negativo) o dopo il colpo. */
export function slowMotion(t: number): number {
  if (t < -0.25) return 0.6;
  if (t < 0) return lerp(0.6, 0.16, (t + 0.25) / 0.25);
  if (t < 0.5) return 0.2;
  return lerp(0.2, 0.75, Math.min(1, (t - 0.5) / 0.4));
}

/**
 * Gli ultimi secondi di partita, da rivedere alla velocità che si vuole. Registra ciò che si vede,
 * quindi vale da soli e online. Oltre la fine della partita, che si ferma sul colpo decisivo, chi
 * correva prosegue di slancio.
 */
export class Replay {
  private frames: Frame[] = [];

  get end(): number {
    return this.frames.length ? this.frames[this.frames.length - 1].time : 0;
  }

  get start(): number {
    return this.frames.length ? this.frames[0].time : 0;
  }

  record(view: SimView): void {
    if (this.frames.length && view.time - this.end < EVERY) return;
    const old = this.frames.length && view.time - this.frames[0].time > KEEP ? this.frames.shift()! : null;
    const frame = old ?? { time: 0, sheep: [], dog: null };
    frame.time = view.time;
    view.sheep.forEach((s, i) => {
      frame.sheep[i] = Object.assign(frame.sheep[i] ?? {}, {
        id: s.id, role: s.role, x: s.x, z: s.z, px: s.x, pz: s.z, yaw: s.yaw, pyaw: s.yaw, vx: s.vx, vz: s.vz,
        headYaw: s.headYaw, headPitch: s.headPitch, grazing: s.grazing, alive: s.alive, deathTime: s.deathTime, bleatUntil: s.bleatUntil,
        jump: s.jump, pjump: s.jump, dance: s.dance, pdance: s.dance, toss: s.toss, ptoss: s.toss, carrying: s.carrying, shear: s.shear, shearing: s.shearing, agent: s.agent && { aimT: s.agent.aimT }, revealed: view.isRevealed(s),
      });
    });
    frame.dog = view.dog ? { ...view.dog } : null;
    this.frames.push(frame);
  }

  /** Scrive in `out` com'era il pascolo all'istante `time`. `inside` tiene nel recinto chi prosegue di slancio. */
  sample(time: number, out: ReplayView, inside: { halfW: number; halfD: number }): void {
    const { frames } = this;
    if (!frames.length) return;
    let i = frames.length - 1;
    while (i > 0 && frames[i].time > time) i--;
    const a = frames[i];
    const b = frames[i + 1] ?? a;
    const k = b === a ? 0 : clamp((time - a.time) / (b.time - a.time), 0, 1);
    const over = Math.max(0, time - this.end);
    const glide = GLIDE * (1 - Math.exp(-over / GLIDE));
    const slow = Math.exp(-over / GLIDE);
    out.time = time;
    a.sheep.forEach((p, id) => {
      const q = b.sheep[id];
      const s = (out.sheep[id] ??= { ...p });
      // Lo stato è quello del fotogramma già passato: chi muore resta in piedi fino al colpo.
      Object.assign(s, p, { agent: p.agent && { ...p.agent } });
      const yaw = p.yaw + wrapAngle(q.yaw - p.yaw) * k;
      const move = p.alive ? glide : 0;
      // Chi è stato lanciato oltre il recinto resta di là.
      const w = Math.max(inside.halfW - 0.6, Math.abs(p.x), Math.abs(q.x));
      const d = Math.max(inside.halfD - 0.6, Math.abs(p.z), Math.abs(q.z));
      s.x = s.px = clamp(lerp(p.x, q.x, k) + p.vx * move, -w, w);
      s.z = s.pz = clamp(lerp(p.z, q.z, k) + p.vz * move, -d, d);
      s.yaw = s.pyaw = yaw;
      s.vx = p.vx * slow;
      s.vz = p.vz * slow;
      s.headYaw = lerp(p.headYaw, q.headYaw, k);
      s.headPitch = lerp(p.headPitch, q.headPitch, k);
      if (q.jump >= p.jump) s.jump = s.pjump = lerp(p.jump, q.jump, k);
      if (q.dance >= p.dance) s.dance = s.pdance = lerp(p.dance, q.dance, k);
      if (q.toss >= p.toss) s.toss = s.ptoss = lerp(p.toss, q.toss, k);
      // La partita si è fermata con qualcuno in aria: finisce di cadere.
      if (over > 0 && p.toss > HELD) {
        const t = p.toss + over / 0.7;
        s.toss = s.ptoss = t < (p.alive ? TUMBLING : FLYING) ? t : 0;
      }
      if (over > 0.6) s.jump = s.pjump = 0;
      if (p.agent && q.agent) s.agent!.aimT = lerp(p.agent.aimT, q.agent.aimT, k);
      out.revealed[id] = p.revealed;
    });
    if (a.dog && b.dog) {
      const x = lerp(a.dog.x, b.dog.x, k) + (a.dog.alive ? a.dog.vx * glide : 0);
      const z = lerp(a.dog.z, b.dog.z, k) + (a.dog.alive ? a.dog.vz * glide : 0);
      const yaw = a.dog.yaw + wrapAngle(b.dog.yaw - a.dog.yaw) * k;
      out.dog = { ...a.dog, x, z, px: x, pz: z, yaw, pyaw: yaw, vx: a.dog.vx * slow, vz: a.dog.vz * slow };
    }
  }
}

/** Il pascolo ricostruito dalla registrazione. */
export class ReplayView implements SimView {
  time = 0;
  readonly sheep: SheepView[] = [];
  readonly revealed: boolean[] = [];
  dog: DogView | undefined;

  constructor(readonly cfg: SimView['cfg']) {}

  isRevealed(s: SheepView): boolean {
    return !!this.revealed[s.id] && s.alive;
  }
}

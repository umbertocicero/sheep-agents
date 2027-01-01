import type { Config } from '../config';
import type { SheepView, SimView } from '../render/sheepRenderer';
import { lerpToss } from '../sim/carry';
import { lerpShear } from '../sim/shear';
import { lerpDance } from '../sim/dance';
import type { DogView } from '../sim/dog';
import { lerpPhase } from '../sim/jump';
import { clamp, lerp, wrapAngle } from '../sim/math';
import type { SnapDog, Snapshot } from './protocol';

const MIN_DELAY = 0.1;
const MAX_DELAY = 0.3;

/** Il pascolo visto dal client: interpola le istantanee del server con un piccolo ritardo. */
export class NetWorld implements SimView {
  readonly sheep: SheepView[] = [];
  readonly dog: DogView = { x: 0, z: 0, px: 0, pz: 0, yaw: 0, pyaw: 0, vx: 0, vz: 0, alive: true, deathTime: -1, barkAt: -99, barks: 3 };
  private barking = false;
  /** Istante di simulazione mostrato a schermo. */
  time = 0;
  latest: Snapshot | null = null;
  private readonly revealed: boolean[] = [];
  private buffer: Snapshot[] = [];
  private delay = 0.14;
  private sinceSnap = 0;

  constructor(readonly cfg: Config, count: number) {
    for (let id = 0; id < count; id++) {
      this.sheep.push({
        id, role: 'normal', x: 0, z: 0, px: 0, pz: 0, yaw: 0, pyaw: 0, vx: 0, vz: 0, headYaw: 0, headPitch: 0,
        grazing: false, alive: true, deathTime: -1, bleatUntil: 0, jump: 0, pjump: 0, dance: 0, pdance: 0, toss: 0, ptoss: 0, carrying: -1, shear: 0, shearing: -1, agent: null,
      });
      this.revealed.push(false);
    }
  }

  get ready(): boolean {
    return this.latest !== null;
  }

  isRevealed(s: SheepView): boolean {
    return this.revealed[s.id] && s.alive;
  }

  /** Mostra subito occhiali e pistola della propria pecora, senza aspettare il server. */
  reveal(id: number): void {
    this.revealed[id] = true;
  }

  push(s: Snapshot): void {
    if (s.sheep.length !== this.sheep.length || (this.latest && s.time <= this.latest.time)) return;
    // Il ritardo segue l'irregolarità della rete: sale subito, scende piano.
    if (this.latest) {
      const late = this.sinceSnap - (s.time - this.latest.time);
      const want = clamp(MIN_DELAY + Math.max(0, late) * 1.5, MIN_DELAY, MAX_DELAY);
      this.delay = want > this.delay ? want : lerp(this.delay, want, 0.02);
    } else this.time = s.time - this.delay;
    this.sinceSnap = 0;
    this.latest = s;
    this.buffer.push(s);
    if (this.buffer.length > 30) this.buffer.shift();
  }

  update(dt: number): void {
    const last = this.latest;
    if (!last) return;
    this.sinceSnap += dt;
    const target = last.time + Math.min(this.sinceSnap, 0.25) - this.delay;
    const err = target - this.time - dt;
    // Riaggancio dopo un'interruzione, altrimenti correzione impercettibile.
    this.time = Math.abs(err) > 0.5 ? target : this.time + dt + err * Math.min(1, dt * 3);

    while (this.buffer.length > 2 && this.buffer[1].time <= this.time) this.buffer.shift();
    const a = this.buffer[0];
    const b = this.buffer[1] ?? a;
    const span = b.time - a.time;
    // Se la rete tace si resta fermi sull'ultima istantanea: senza velocità, o le zampe camminerebbero sul posto.
    this.show(a, b, span > 0 && this.time < b.time + 0.1);
  }

  /** Mostra il gregge com'è a `time`, tra due istantanee. */
  protected show(a: Snapshot, b: Snapshot, moving: boolean): void {
    const span = b.time - a.time;
    const k = span > 0 ? clamp((this.time - a.time) / span, 0, 1) : 1;
    this.updateDog(a.dog, b.dog, k, moving ? span : 0);
    for (const s of this.sheep) {
      const p = a.sheep[s.id];
      const q = b.sheep[s.id];
      s.x = s.px = lerp(p.x, q.x, k);
      s.z = s.pz = lerp(p.z, q.z, k);
      s.yaw = s.pyaw = p.yaw + wrapAngle(q.yaw - p.yaw) * k;
      s.vx = moving ? (q.x - p.x) / span : 0;
      s.vz = moving ? (q.z - p.z) / span : 0;
      s.headYaw = lerp(p.headYaw, q.headYaw, k);
      s.headPitch = lerp(p.headPitch, q.headPitch, k);
      s.jump = s.pjump = lerpPhase(p.jump, q.jump, k);
      s.dance = s.pdance = lerpDance(p.dance, q.dance, k);
      s.toss = s.ptoss = lerpToss(p.toss, q.toss, k);
      const now = k < 0.5 ? p : q;
      s.grazing = now.grazing;
      s.carrying = now.carrying;
      s.shear = lerpShear(p.shear, q.shear, k);
      s.shearing = now.shearing;
      s.bleatUntil = now.bleating ? this.time + 0.1 : 0;
      if (s.alive && !now.alive) s.deathTime = this.time;
      s.alive = now.alive;
      s.scorched = now.scorched;
      this.revealed[s.id] = now.revealed || now.unmasked;
      const aim = lerp(p.aim, q.aim, k) * this.cfg.agent.drawTime;
      if (now.revealed || now.deadAgent || aim > 0) {
        if (s.agent) s.agent.aimT = aim;
        else s.agent = { aimT: aim };
      } else s.agent = null;
    }
  }

  private updateDog(p: SnapDog, q: SnapDog, k: number, span: number): void {
    const d = this.dog;
    d.x = d.px = lerp(p.x, q.x, k);
    d.z = d.pz = lerp(p.z, q.z, k);
    d.yaw = d.pyaw = p.yaw + wrapAngle(q.yaw - p.yaw) * k;
    d.vx = span > 0 ? (q.x - p.x) / span : 0;
    d.vz = span > 0 ? (q.z - p.z) / span : 0;
    const now = k < 0.5 ? p : q;
    if (now.barking && !this.barking) d.barkAt = this.time;
    this.barking = now.barking;
    d.barks = now.barks;
    if (d.alive && !now.alive) d.deathTime = this.time;
    d.alive = now.alive;
  }
}

import * as Math from '../sim/exactMath';
import { grabTarget, heldAt, landingSpot } from '../sim/carry';
import { yawOf, type Vec2 } from '../sim/math';
import type { BotView, Command, PublicSheep } from '../sim/types';
import type { BotMind } from './mind';
import { setVelocity, centroid } from './move';

/** Prendere, portare e lanciare una pecora, e dimenarsi quando tocca a lui. */
export class Carrying {
  /** Quando lancia la pecora che porta in braccio. */
  private throwAt = 0;
  /** Ha deciso di darla ai lupi: verso quale recinto va, e da quando la porta. */
  private feast: { yaw: number; from: number } | null = null;

  constructor(private readonly mind: BotMind) {}

  /** L'hanno preso in braccio: chi lo tiene è di certo un agente. Appena rimesso a terra può sparargli. */
  struggle(view: BotView): void {
    const { now, self } = view;
    this.mind.aimTarget = null;
    this.mind.plan = null;
    this.throwAt = 0;
    const thief = view.visible.find((v) => v.alive && v.carrying === self.id);
    if (thief) {
      const rec = this.mind.record(thief.id);
      rec.certainAt = now;
      rec.value = Math.max(rec.value, 150);
      rec.cues.carry += this.mind.cfg.bots.cues.carrying * this.mind.cfg.bots.senseInterval;
      // Per lui la tregua dell'inizio è finita.
      this.mind.warmupUntil = Math.min(this.mind.warmupUntil, now);
    }
    this.mind.cooldownUntil = Math.max(this.mind.warmupUntil, now + this.mind.d.reactMax * 0.5);
    this.mind.calm.reset(now, 'idle');
  }

  /** Porta un sospettato lontano dal gregge e lo lancia ancora più in là, dove si vede bene cosa fa. */
  carry(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): void {
    const c = this.mind.cfg.carry;
    if (this.throwAt === 0) {
      this.throwAt = now + this.mind.rng.range(c.botHoldMin, c.botHoldMax);
      const sure = this.mind.suspicionOf(self.carrying) >= this.mind.d.threshold * this.mind.cfg.wolves.botSuspect;
      const yaw = sure ? this.nearFence(self) : null;
      this.feast = yaw === null ? null : { yaw, from: now };
    }
    if (this.feast && this.toTheWolves(cmd, self, this.feast, now)) return;
    const mid = centroid(self, vs.filter((v) => v.id !== self.carrying), 15);
    const away = mid ? yawOf(self.x - mid.x, self.z - mid.z) : self.yaw;
    // Contro il recinto non c'è un «lontano»: lancia verso il centro.
    const { halfW, halfD } = this.mind.world;
    const tight = Math.abs(self.x + Math.sin(away) * 5) > halfW || Math.abs(self.z + Math.cos(away) * 5) > halfD;
    const yaw = tight ? yawOf(-self.x, -self.z) : away;
    const w = this.mind.cfg.flock.walkSpeed;
    const [vx, vz] = this.mind.world.avoid(self.x, self.z, Math.sin(yaw) * w, Math.cos(yaw) * w, self.x + Math.sin(yaw) * 5, self.z + Math.cos(yaw) * 5);
    setVelocity(cmd, vx, vz, this.mind.cfg);
    cmd.lookYaw = yaw;
    if (now < this.throwAt) return;
    cmd.grab = true;
    cmd.lookPitch = this.mind.rng.range(-0.5, 0);
    // Ai lupi ci manda solo i sospettati quasi certi (`toTheWolves`).
    if (landingSpot(heldAt(self, this.mind.cfg), yaw, cmd.lookPitch, this.mind.world, this.mind.cfg).out) cmd.lookYaw = yawOf(-self.x, -self.z);
    this.throwAt = 0;
    // L'hanno visto tutti: sparisce tra le altre.
    this.mind.hideUntil = now + this.mind.profile.hide;
  }

  /** Verso quale lato il recinto è abbastanza vicino da portarci una pecora, o null. */
  private nearFence(self: Vec2): number | null {
    const w = this.mind.cfg.wolves;
    let best: number | null = null;
    let least = w.botReach + w.botWalk;
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
      const gap = this.mind.world.edge(self.x, self.z, dx, dz);
      const near = Math.max(0, gap - 2);
      if (gap >= least || !landingSpot({ x: self.x + dx * near, z: self.z + dz * near }, yaw, 0, this.mind.world, this.mind.cfg).out) continue;
      least = gap;
      best = yaw;
    }
    return best;
  }

  /** Porta la pecora al recinto e la lancia di là appena può. Falso se ci mette troppo: allora la lancia e basta. */
  private toTheWolves(cmd: Command, self: PublicSheep, plan: { yaw: number; from: number }, now: number): boolean {
    const held = now - plan.from - this.mind.cfg.carry.liftTime - 0.2;
    if (held > this.mind.cfg.wolves.botHold) {
      this.feast = null;
      return false;
    }
    const w = this.mind.cfg.flock.walkSpeed;
    const [dx, dz] = [Math.sin(plan.yaw), Math.cos(plan.yaw)];
    const gap = Math.max(0.5, this.mind.world.edge(self.x, self.z, dx, dz));
    const [vx, vz] = this.mind.world.avoid(self.x, self.z, dx * w, dz * w, self.x + dx * gap, self.z + dz * gap);
    setVelocity(cmd, vx, vz, this.mind.cfg);
    cmd.lookYaw = plan.yaw;
    cmd.lookPitch = 0;
    const near = held >= this.mind.cfg.wolves.botHoldMin && gap <= this.mind.cfg.wolves.botReach;
    if (!near || !landingSpot(heldAt(self, this.mind.cfg), plan.yaw, 0, this.mind.world, this.mind.cfg).out) return true;
    cmd.grab = true;
    this.throwAt = 0;
    this.feast = null;
    this.mind.hideUntil = now + this.mind.profile.hide;
    return true;
  }

  /** Ha un sospettato a un passo: chi ne ha il carattere ogni tanto lo prende in braccio. */
  considerGrab(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number, dt: number): boolean {
    if (!this.mind.profile.grab || now < this.mind.cooldownUntil || self.aimProgress > 0 || self.grazing) return false;
    const id = grabTarget(self, self.yaw + self.headYaw, vs, this.mind.cfg);
    if (id === null || this.mind.suspicionOf(id) < this.mind.d.threshold * this.mind.cfg.carry.botSuspect) return false;
    // Vicino al recinto è un'occasione: di là ci sono i lupi.
    const eager = this.nearFence(self) === null ? 1 : this.mind.cfg.wolves.botEager;
    if (!this.mind.rng.chance(this.mind.profile.grab * eager * dt)) return false;
    cmd.grab = true;
    this.throwAt = 0;
    return true;
  }
}

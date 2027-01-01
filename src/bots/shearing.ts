import * as Math from '../sim/exactMath';
import { inSight, shearTarget } from '../sim/shear';
import type { BotView, Command, PublicSheep } from '../sim/types';
import type { BotMind } from './mind';
import { setVelocity } from './move';
import type { Tracking } from './tracking';

/** Tosare un sospettato, e accorgersi di chi tosa lui. */
export class Shearing {
  /** Lo stanno tosando e se n'è accorto: da chi scappa, da quando e fino a quando. */
  private bolt: { x: number; z: number; from: number; until: number } | null = null;
  private bare = false;
  /** Ha sentito tosare: dove guarda, da quando e fino a quando. */
  turn = { x: 0, z: 0, from: 0, until: 0 };
  private lastSnip = -99;

  constructor(private readonly mind: BotMind, private readonly tracking: Tracking) {}

  /** Tosature: chi lo sta tosando, se se ne accorge, e quelle che sente lì vicino. */
  minded(view: BotView): void {
    const { now, self } = view;
    const c = this.mind.cfg.shear;
    if (view.snips.length && now - this.lastSnip > 1 && self.shearing < 0 && this.mind.rng.chance(c.lookChance)) {
      const from = now + this.mind.rng.range(0.2, 1);
      this.turn = { ...this.mind.rng.pick(view.snips), from, until: from + this.mind.rng.range(c.lookMin, c.lookMax) };
    }
    if (view.snips.length) this.lastSnip = now;

    const by = view.visible.find((v) => v.alive && v.shearing === self.id);
    if (by) this.mind.shearer = by.id;
    if (self.shearedBy >= 0) {
      this.accuse(self.shearedBy, now);
      if (!this.bolt && by) {
        const from = now + this.mind.rng.range(this.mind.d.reactMin, this.mind.d.reactMax) * c.botReact;
        this.bolt = { x: by.x, z: by.z, from, until: from + c.boltTime };
        // Per lui la tregua dell'inizio è finita: appena al sicuro può rispondere.
        this.mind.warmupUntil = Math.min(this.mind.warmupUntil, now);
        this.mind.cooldownUntil = Math.max(this.mind.warmupUntil, this.bolt.until);
      }
    }
    // Rimasto senza lana, ormai sa chi è stato: può solo difendersi.
    if (self.unmasked && !this.bare && this.mind.shearer >= 0) {
      this.accuse(this.mind.shearer, now);
      this.mind.warmupUntil = Math.min(this.mind.warmupUntil, now);
      this.mind.cooldownUntil = Math.min(this.mind.cooldownUntil, now + this.mind.d.reactMax * 0.5);
    }
    this.bare = self.unmasked;
    if (self.shear === 0) this.mind.shearer = -1;
  }

  /** L'ha visto fare una cosa che fanno solo gli agenti, e l'ha fatta a lui. */
  private accuse(id: number, now: number): void {
    const rec = this.mind.record(id);
    rec.certainAt = now;
    rec.value = Math.max(rec.value, 150);
    rec.cues.shear += this.mind.cfg.bots.cues.shearing * this.mind.cfg.bots.senseInterval;
  }

  /** Si è accorto che lo tosano: scappa prima che gli si vedano gli occhiali. */
  escape(cmd: Command, self: PublicSheep, now: number): boolean {
    const b = this.bolt;
    if (!b || now < b.from) return false;
    if (now >= b.until) {
      this.bolt = null;
      this.mind.calm.reset(now, 'idle');
      return false;
    }
    this.mind.aimTarget = null;
    const d = Math.hypot(self.x - b.x, self.z - b.z) || 1;
    const [ux, uz] = [(self.x - b.x) / d, (self.z - b.z) / d];
    // Alla stessa andatura delle pecore vere che scappano da chi le tosa.
    const v = this.mind.cfg.shear.boltSpeed;
    const [vx, vz] = this.mind.world.avoid(self.x, self.z, ux * v, uz * v, self.x + ux * 5, self.z + uz * 5);
    setVelocity(cmd, vx, vz, this.mind.cfg);
    cmd.lookYaw = self.yaw;
    cmd.lookPitch = this.mind.cfg.panic.headPitch;
    return true;
  }

  /** Ha un sospettato a un passo: per togliersi il dubbio lo tosa, meglio se quello guarda altrove. */
  considerShear(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number, dt: number): boolean {
    const c = this.mind.cfg.shear;
    if (!this.mind.profile.shear || now < this.mind.cooldownUntil || self.aimProgress > 0 || self.grazing) return false;
    const id = shearTarget(self, self.yaw + self.headYaw, vs, this.mind.cfg);
    if (id === null || this.tracking.doubtOf(id, now) < this.mind.d.threshold * c.botSuspect) return false;
    const v = vs.find((o) => o.id === id)!;
    // Se corre non si lascia tosare.
    if (Math.hypot(v.vx, v.vz) > this.mind.cfg.bots.cues.walkingSpeed) return false;
    if (!this.mind.rng.chance(this.mind.profile.shear * (inSight(v, self, this.mind.cfg) ? c.botFront : 1) * dt)) return false;
    cmd.shear = true;
    return true;
  }
}

import * as Math from '../sim/exactMath';
import { isAloft } from '../sim/carry';
import { yawOf, type Vec2 } from '../sim/math';
import { emptyCommand, type BotView, type Command, type PublicSheep } from '../sim/types';
import type { BotMind } from './mind';
import type { Perception } from './perception';
import type { Clues } from './clues';

/** Sparare: a chi, quando conviene e quando rinunciare. */
export class Combat {
  private engageAt = 0;
  /** Da quando ha un bersaglio ma aspetta un momento meno rischioso. */
  private waitingSince: number | null = null;

  constructor(private readonly mind: BotMind, private readonly perception: Perception, private readonly clues: Clues) {}

  /** Sceglie a chi sparare pesando prove e rischio; se conviene, prima cambia posto o aspetta. */
  private chooseTarget(view: BotView, vs: PublicSheep[]): void {
    const now = view.now;
    const self = view.self;
    const r = this.mind.cfg.bots.risk;
    const threshold = this.mind.threshold(now);
    let best: PublicSheep | null = null;
    let bestScore = 0;
    let bestCertain = false;
    for (const v of vs) {
      const rec = this.mind.sus.get(v.id);
      if (!rec || this.outOfReach(v)) continue;
      const dist = Math.hypot(v.x - self.x, v.z - self.z);
      const certain = now - rec.certainAt < 1.5;
      const range = certain ? this.mind.d.fireRange * 1.25 : this.mind.d.fireRange;
      if (dist > range) continue;
      if (this.mind.world.rayBlock(self.x, self.z, v.x, v.z) < 0.999) continue;
      if (this.perception.covered(self, v, vs)) continue;
      if (!certain && (rec.value < threshold || this.clues.confidence(rec, threshold) < this.mind.profile.confidence)) continue;
      if (!certain && this.mind.d.waitForPanic && this.mind.track.since(now) > 6 && rec.value < threshold + 25 * (1 - this.mind.restlessness(now))) continue;
      // Non sempre il più evidente: contano anche la traiettoria e un po' di fiuto.
      const whim = this.mind.profile.caution ? this.mind.rng.range(1 - r.whim, 1) : 1;
      const lane = Math.max(0.2, 1 - this.mind.profile.caution * r.lane * this.inLane(self, self, v, vs));
      const score = certain ? 1000 - dist : rec.value * whim * lane;
      if (score > bestScore) {
        bestScore = score;
        best = v;
        bestCertain = certain;
      }
    }
    if (!best) {
      this.waitingSince = null;
      return;
    }
    if (this.tooRisky(self, best, bestCertain, vs, now)) return;
    this.waitingSince = null;
    this.mind.aimTarget = best.id;
    this.engageAt = now + this.mind.d.decisionDelay * (bestCertain ? 0.5 : 1) * this.mind.rng.range(0.6, 1.3);
  }

  /** Rischio troppo alto per sparare adesso: intanto cerca un punto migliore. Con il tempo se ne preoccupa meno. */
  private tooRisky(self: PublicSheep, v: PublicSheep, certain: boolean, vs: PublicSheep[], now: number): boolean {
    const r = this.mind.cfg.bots.risk;
    if (!this.mind.profile.caution) return false;
    this.waitingSince ??= now;
    const patience = Math.max(0, 1 - (now - this.waitingSince) / r.patience);
    const risk = (p: Vec2): number => (this.exposure(p, v, vs, now) + r.lane * this.inLane(self, p, v, vs)) * this.mind.profile.caution * (certain ? r.certain : 1);
    const here = risk(self);
    if (here * patience <= r.accept) return false;
    if (certain || this.mind.plan) return true;
    let to: Vec2 | null = null;
    let least = here * 0.8;
    for (let i = 0; i < r.spots; i++) {
      const a = this.mind.rng.range(-Math.PI, Math.PI);
      const p = this.mind.world.clampInside(self.x + Math.sin(a) * r.moveDist, self.z + Math.cos(a) * r.moveDist, 1);
      if (this.mind.world.rayBlock(p.x, p.z, v.x, v.z) < 0.999) continue;
      const there = risk(p);
      if (there < least) {
        least = there;
        to = p;
      }
    }
    if (to) this.mind.plan = { choice: 'reposition', target: v.id, x: to.x, z: to.z, startAt: now, until: now + r.moveTime, arrivedAt: null };
    return true;
  }

  /** Quanto è facile che lo scoprano se spara da `p`, da 0 in su. `v` è il bersaglio: non conta. */
  private exposure(p: Vec2, v: PublicSheep, vs: PublicSheep[], now: number): number {
    const r = this.mind.cfg.bots.risk;
    const cos = Math.cos((r.eyesDeg * Math.PI) / 180);
    let risk = 0;
    let alone = true;
    for (const o of vs) {
      if (o.id === v.id) continue;
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d < r.aloneDist) alone = false;
      if (d > r.eyesDist || o.grazing) continue;
      const look = o.yaw + o.headYaw;
      if ((Math.sin(look) * dx + Math.cos(look) * dz) / d < cos) continue;
      risk += r.eye + r.suspectEye * Math.min(1, this.mind.suspicionOf(o.id) / this.mind.d.threshold);
    }
    if (alone) risk += r.alone;
    // Il gregge che corre in due direzioni confonde più a lungo.
    if (this.mind.track.since(now) < r.chaosTime || this.mind.track.mixed(now)) risk -= r.chaos;
    return Math.max(0, risk);
  }

  /** Quante pecore colpirebbe un tiro impreciso da `p`: accanto alla traiettoria o dietro al bersaglio. */
  private inLane(self: PublicSheep, p: Vec2, v: PublicSheep, vs: PublicSheep[]): number {
    const r = this.mind.cfg.bots.risk;
    const dx = v.x - p.x;
    const dz = v.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    let n = 0;
    for (const o of vs) {
      if (o.id === v.id || o.id === self.id) continue;
      const along = ((o.x - p.x) * dx + (o.z - p.z) * dz) / d;
      if (along > 0 && along < d + r.laneBehind && Math.abs((o.x - p.x) * dz - (o.z - p.z) * dx) / d < r.laneWidth) n++;
    }
    return n;
  }

  /** In braccio o in volo il colpo prenderebbe altro; oltre il recinto ci pensano i lupi. */
  private outOfReach(v: PublicSheep): boolean {
    return isAloft(v.toss) || this.mind.world.beyond(v.x, v.z) > 0.3;
  }

  /** Ha un bersaglio, o ne cerca uno: estrae, mira e spara. Restituisce il comando, o null se non c'è nessuno da colpire. */
  engage(cmd: Command, view: BotView, visibleAlive: PublicSheep[]): Command | null {
    const { now, self } = view;
    if (this.mind.aimTarget === null && now >= this.mind.cooldownUntil) this.chooseTarget(view, visibleAlive);
    if (this.mind.aimTarget !== null) {
      const t = visibleAlive.find((v) => v.id === this.mind.aimTarget);
      // In braccio a un'altra non è più un bersaglio: il colpo prenderebbe chi la porta.
      if (!t || this.outOfReach(t)) {
        this.mind.aimTarget = null;
        this.mind.cooldownUntil = now + 1.5;
      } else if (now >= this.engageAt) {
        const yaw = yawOf(t.x - self.x, t.z - self.z);
        cmd.aim = true;
        cmd.lookYaw = yaw;
        cmd.aimYaw = yaw + this.mind.rng.gauss() * ((this.mind.d.aimErrorDeg * Math.PI) / 180);
        // Lo stanno guardando prima ancora di puntare: rimette via la pistola e sparisce tra le altre.
        const armedFoe = now - this.mind.record(t.id).certainAt < 1.5;
        if (this.mind.profile.caution && !armedFoe && self.aimT < this.mind.cfg.agent.drawTime * 0.6 && this.exposure(self, t, visibleAlive, now) * this.mind.profile.caution > this.mind.cfg.bots.risk.abort) {
          this.mind.aimTarget = null;
          this.mind.cooldownUntil = now + this.mind.cfg.bots.risk.abortPause;
          this.mind.hideUntil = now + this.mind.profile.hide;
          return emptyCommand(this.mind.id, self.yaw + self.headYaw);
        }
        const drawn = self.aimT >= this.mind.cfg.agent.drawTime - 1e-6 && now >= this.engageAt + this.mind.cfg.agent.drawTime + 0.15;
        if (drawn && this.perception.covered(self, t, visibleAlive)) {
          // Con una pecora in mezzo colpirebbe quella: aspetta un varco, poi rinuncia.
          if (now > this.engageAt + this.mind.cfg.bots.hunt.holdFire) {
            this.mind.aimTarget = null;
            this.mind.cooldownUntil = now + 2;
            this.mind.hideUntil = now + 4;
          }
        } else if (drawn) {
          cmd.fire = true;
          const rec = this.mind.record(t.id);
          rec.value *= 0.3;
          this.mind.aimTarget = null;
          this.mind.cooldownUntil = now + this.mind.d.cooldown * this.mind.rng.range(0.8, 1.3);
          this.mind.hideUntil = now + this.mind.profile.hide;
        }
        return cmd;
      }
    }
    return null;
  }
}

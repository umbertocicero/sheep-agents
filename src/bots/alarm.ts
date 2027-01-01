import * as Math from '../sim/exactMath';
import { keepsFleeing, newPanicMemory, panicDesire } from '../sim/behavior';
import { alarmHeading, followHeading, witnesses } from '../sim/contagion';
import { yawOf, type Vec2 } from '../sim/math';
import { PANIC_KINDS, type BotView, type Command, type HeardSound, type PanicKind, type PublicSheep } from '../sim/types';
import type { BotMind } from './mind';
import { setVelocity, centroid } from './move';
import type { Pursuit } from './pursuit';

/** Spaventi e spari sentiti: quando e come scappa. */
export class Alarm {
  constructor(private readonly mind: BotMind, private readonly pursuit: Pursuit) {}

  hear(view: BotView): void {
    for (const h of view.heard) {
      this.mind.track.hear(h.faint, view.now);
      if (h.faint) {
        this.hearFaint(h, view.now);
        continue;
      }
      if (h.kind === 'shot') this.mind.plan = h.fromSelf ? null : this.pursuit.planFor(view, h);
      // Passato lo spavento riprende la caccia.
      else if (this.mind.plan?.choice === 'stalk') this.mind.plan.until += this.mind.cfg.panic.durationMax;
      else this.mind.plan = null;
      if (h.kind === 'shot') {
        this.endTruce(h, view.now);
        this.mind.lastShotHeard = view.now;
        this.mind.lastShot = Math.max(this.mind.warmupUntil, view.now);
      }
      // Con due spaventi insieme fa come le pecore: a volte continua a seguire il primo.
      const old = this.mind.fleeing;
      if (old && !old.faint && !old.ignore && !h.fromSelf && view.now - old.heardAt < this.mind.cfg.panic.durationMin
        && keepsFleeing(old, h, view.self, this.mind.rng, this.mind.cfg)) continue;
      const d = this.mind.d;
      let act: PanicKind = h.kind;
      let ignore = false;
      let delay = this.mind.rng.range(d.reactMin, d.reactMax);
      if (h.fromSelf) {
        delay = 0.3;
      } else if (this.mind.plan?.direct || this.mind.rng.chance(d.ignoreChance)) {
        ignore = true;
      } else if (this.mind.rng.chance(d.wrongReactChance)) {
        act = this.mind.rng.pick(PANIC_KINDS.filter((k) => k !== h.kind));
      }
      const p = this.mind.cfg.panic;
      // Lontano dallo spavento aspetta l'onda: partire prima delle vicine lo tradirebbe.
      const direct = h.fromSelf || witnesses(h.kind, h, view.self, this.mind.cfg) || (h.kind === 'thunder' && this.mind.rng.chance(p.thunderDirect));
      this.mind.late.heard(h.kind, h.x, h.z, view.now);
      this.mind.panic = {
        kind: h.kind, act, x: h.x, z: h.z, heardAt: view.now, ignore, delay, until: null, look: false, faint: false,
        reactAt: direct ? view.now + delay : Infinity,
        aloneAt: view.now + Math.max(delay, this.mind.rng.range(p.aloneMin, p.aloneMax)),
        mem: newPanicMemory(this.mind.rng, this.mind.cfg), judged: false,
      };
    }
  }

  /** Falso allarme: scatta, alza la testa o lascia perdere come le pecore. Se ci casca scappa davvero, e si nota. */
  private hearFaint(h: HeardSound, now: number): void {
    if (this.mind.fleeing && !this.mind.fleeing.faint) return;
    const e = this.mind.cfg.panic.events;
    const reactAt = now + this.mind.rng.range(this.mind.d.reactMin, this.mind.d.reactMax);
    const fooled = this.mind.rng.chance(this.mind.d.wrongReactChance);
    const r = fooled ? 0 : this.mind.rng.next();
    this.mind.panic = {
      kind: h.kind, act: h.kind, x: h.x, z: h.z, heardAt: now, reactAt, delay: 0, aloneAt: reactAt, judged: true, faint: true,
      until: fooled ? null : Math.max(reactAt + 0.3, now + this.mind.rng.range(e.faintMin, e.faintMax) + e.faintCalm * 0.75),
      look: r >= e.faintRun, ignore: r >= e.faintRun + e.faintLook, mem: newPanicMemory(this.mind.rng, this.mind.cfg),
    };
  }

  /** Comincia a scappare quando lo spavento lo raggiunge: da sé, o vedendo correre una vicina. */
  private catchPanic(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const p = this.mind.panic;
    if (!p || p.ignore || this.mind.fleeing === p) return;
    if (p.reactAt === Infinity) {
      const heading = alarmHeading(self, vs, this.mind.cfg);
      if (heading) {
        p.reactAt = now + p.delay;
        followHeading(p.mem, p, self, heading, p.reactAt, this.mind.rng, this.mind.cfg);
      } else if (now >= p.aloneAt) p.reactAt = now;
    }
    if (now >= p.reactAt) this.mind.fleeing = p;
  }

  /**
   * L'avvio tranquillo è una tregua: chi spara nel recinto prima che i bot possano farlo la rompe
   * per tutti, altrimenti potrebbe colpirli senza rischiare niente.
   */
  private endTruce(shot: Vec2, now: number): void {
    if (now >= this.mind.d.warmupMin || Math.abs(shot.x) > this.mind.world.halfW || Math.abs(shot.z) > this.mind.world.halfD) return;
    const until = now + this.mind.rng.range(this.mind.d.reactMin, this.mind.d.reactMax);
    if (until >= this.mind.warmupUntil) return;
    this.mind.warmupUntil = until;
    this.mind.cooldownUntil = until;
  }

  /** Imita il panico del gregge. Falso se non sta scappando. */
  flee(cmd: Command, self: PublicSheep, visibleAlive: PublicSheep[], now: number, dt: number): boolean {
    this.catchPanic(self, visibleAlive, now);
    const p = this.mind.fleeing;
    if (p) {
      const avgSpeed = visibleAlive.length
        ? visibleAlive.reduce((acc, v) => acc + Math.hypot(v.vx, v.vz), 0) / visibleAlive.length
        : 0;
      const elapsed = now - p.heardAt;
      if (p.until !== null ? now > p.until : (elapsed > 4 && avgSpeed < 1.0) || elapsed > 9) {
        this.mind.fleeing = null;
        if (this.mind.panic === p) this.mind.panic = null;
        this.mind.calm.reset(now, 'idle');
      } else {
        const mid = centroid(self, visibleAlive, this.mind.cfg.panic.compactRadius);
        const des = p.look
          ? { vx: 0, vz: 0, look: p }
          : panicDesire(p.act, p, self, now, this.mind.world, mid, p.mem, this.mind.rng, this.mind.cfg);
        setVelocity(cmd, des.vx, des.vz, this.mind.cfg);
        cmd.lookYaw = des.look ? yawOf(des.look.x - self.x, des.look.z - self.z) : self.yaw;
        cmd.lookPitch = this.mind.cfg.panic.headPitch;
        // Chi indaga scappa col gregge, ma si volta a cercare la pistola.
        if (this.mind.plan?.choice === 'investigate') cmd.lookYaw = yawOf(this.mind.plan.x - self.x, this.mind.plan.z - self.z);
        // Saltare tradisce: lo fa solo quando è già allo scoperto.
        const jc = this.mind.cfg.jump;
        cmd.jump = self.revealed && Math.hypot(self.vx, self.vz) > jc.rollMinSpeed && this.mind.rng.chance(jc.botPerSecond * dt);
        return true;
      }
    }
    return false;
  }
}

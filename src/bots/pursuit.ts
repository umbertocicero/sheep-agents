import * as Math from '../sim/exactMath';
import { yawOf, type Vec2 } from '../sim/math';
import type { BotView, Command, PublicSheep } from '../sim/types';
import { chooseShotResponse, guessOrigin, type ShotPlan } from './shotPlan';
import type { Trace } from './sheepIdentityMemory';
import { chooseWatch, rollNerve, type WatchChoice } from './watchPlan';
import type { BotMind } from './mind';
import { setVelocity, centroid } from './move';
import type { Perception } from './perception';

/** Dove va e chi tiene d'occhio: indaga, rincorre, segue un sospettato, torna nel gregge o ci sparisce. */
export class Pursuit {
  /** Da quando è solo, o null se ha qualcuno vicino. */
  private aloneSince: number | null = null;
  private rejoining = false;
  /** Come ha tenuto d'occhio un sospettato la volta prima. */
  private lastWatch: WatchChoice | null = null;
  /** Finale: punto del pascolo che sta andando a controllare, e fino a quando. */
  private patrol = { x: 0, z: 0, until: 0 };
  private nextVanish = 0;

  constructor(private readonly mind: BotMind, private readonly perception: Perception) {}

  /** Sente uno sparo altrui e decide: mimetizzarsi (null), indagare o rincorrere. */
  planFor(view: BotView, h: Vec2): ShotPlan | null {
    const now = view.now;
    const self = view.self;
    // Spari fuori dal recinto: non c'è nessuno da scoprire.
    if (Math.abs(h.x) > this.mind.world.halfW || Math.abs(h.z) > this.mind.world.halfD) return null;
    const c = this.mind.cfg.bots.shotPlan;
    const s = this.mind.cfg.bots.source;
    const dist = Math.hypot(h.x - self.x, h.z - self.z);
    const guess = guessOrigin(h, dist, this.mind.rng, this.mind.cfg);
    const p = this.mind.world.clampInside(guess.x, guess.z, 1);
    this.mind.sources = this.mind.sources.filter((o) => now - o.at < s.remember);
    const again = this.mind.sources.filter((o) => Math.hypot(o.x - p.x, o.z - p.z) < s.sameSpot).length;
    this.mind.sources.push({ x: p.x, z: p.z, at: now, judged: false });
    const flock = centroid(self, view.visible.filter((v) => v.alive), this.mind.cfg.bots.viewRange);
    const away = flock !== null && Math.hypot(flock.x - p.x, flock.z - p.z) > s.awayFromFlock;
    const choice = chooseShotResponse({
      dist,
      boldness: this.mind.profile.boldness,
      bias: this.mind.profile,
      ready: now >= this.mind.cooldownUntil - 1,
      exposed: self.revealed,
      sawGun: view.visible.some((v) => v.alive && now - this.mind.record(v.id).certainAt < 1.5),
      progress: Math.min(1, now / this.mind.cfg.sim.matchDuration),
      pull: s.pull * Math.min(again, s.pullMax) + (away ? s.away : 0),
    }, this.mind.rng, this.mind.cfg);
    if (choice === 'blend') return null;
    return {
      choice, direct: again > 0, x: p.x, z: p.z, arrivedAt: null,
      startAt: now + this.mind.rng.range(this.mind.d.reactMin, this.mind.d.reactMax),
      until: now + (choice === 'chase' ? (again > 0 ? s.approachTime : c.chaseTime) : c.investigateTime + c.scanTime * (this.mind.profile.scan - 1)),
    };
  }

  updatePlan(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const plan = this.mind.plan;
    if (!plan) return;
    const c = this.mind.cfg.bots.shotPlan;
    if (plan.lost && plan.lost.foundAs >= 0) {
      plan.target = plan.lost.foundAs;
      plan.lost = undefined;
    }
    // Ha visto la pistola: insegue chi la tiene, non più il rumore.
    const watched = plan.choice === 'stalk' ? vs.find((v) => v.id === plan.target) : undefined;
    if (watched) {
      plan.x = watched.x;
      plan.z = watched.z;
    }
    const mate = plan.choice === 'cover' ? vs.find((v) => v.id === plan.beside) : undefined;
    if (mate) Object.assign(plan, this.besideOf(self, mate));
    const armed = vs.find((v) => now - this.mind.record(v.id).certainAt < 0.5);
    if (armed && plan.choice !== 'cover') {
      plan.x = armed.x;
      plan.z = armed.z;
      plan.arrivedAt = null;
    }
    const arrive = { stalk: this.mind.cfg.bots.hunt.stalkDist, cover: 1, reposition: 1, investigate: c.arriveDist, chase: c.arriveDist }[plan.choice];
    const fleeing = plan.choice === 'investigate' && this.mind.panic !== null;
    if (plan.arrivedAt === null && !fleeing && Math.hypot(plan.x - self.x, plan.z - self.z) < arrive) plan.arrivedAt = now;
    // Più in là non se la sente: si ferma e guarda da qui.
    if (plan.arrivedAt === null && plan.nerve !== undefined && !armed && plan.target !== undefined && this.perception.gap(self, plan.target, vs) > plan.nerve) plan.arrivedAt = now;
    // L'ha guardato da vicino senza trovare niente: ci crede meno.
    if (watched && plan.arrivedAt !== null && Math.hypot(plan.x - self.x, plan.z - self.z) < arrive * 1.5 && now - plan.arrivedAt > c.scanTime * this.mind.profile.scan) this.mind.record(watched.id).value *= this.mind.cfg.bots.amends.closeLook;
    if (plan.lost && plan.arrivedAt !== null) plan.lost.checked = true;
    if (now > plan.until || ((plan.choice === 'reposition' || plan.choice === 'cover') && plan.arrivedAt !== null) || (plan.arrivedAt !== null && now - plan.arrivedAt > c.scanTime * this.mind.profile.scan)) this.mind.plan = null;
  }

  /** Va verso il punto dello sparo; arrivato, si ferma e si guarda intorno. */
  approach(cmd: Command, self: PublicSheep, plan: ShotPlan, speed: number, now: number): void {
    const dx = plan.x - self.x;
    const dz = plan.z - self.z;
    const d = Math.hypot(dx, dz) || 1;
    cmd.lookYaw = yawOf(dx, dz);
    if (plan.arrivedAt !== null) {
      const c = this.mind.cfg.bots.shotPlan;
      if (plan.lost && this.inspect(cmd, self, plan.lost, now - plan.arrivedAt)) return;
      if (plan.choice === 'stalk' || plan.choice === 'reposition') return;
      // Un'occhiata da una parte, una dall'altra, poi al centro.
      // Chi si ferma di più tiene ogni sguardo più a lungo.
      const side = [1, -1, 0][Math.min(2, Math.floor((now - plan.arrivedAt) / (c.scanHold * this.mind.profile.scan)))];
      cmd.lookYaw += side * c.scanAngle;
      return;
    }
    if (plan.leg) {
      const w = this.mind.cfg.bots.watch;
      if (now >= plan.leg.until) {
        const graze = !plan.leg.graze;
        plan.leg = { graze, until: now + (graze ? this.mind.rng.range(w.grazeMin, w.grazeMax) : this.mind.rng.range(w.legMin, w.legMax)) };
      }
      if (plan.leg.graze) {
        cmd.graze = true;
        cmd.lookYaw = self.yaw;
        cmd.lookPitch = -1;
        return;
      }
    }
    const [vx, vz] = this.mind.world.steer(this.mind.steering, self.x, self.z, (dx / d) * speed, (dz / d) * speed, plan.x, plan.z);
    setVelocity(cmd, vx, vz, this.mind.cfg);
  }

  /**
   * Ha un sospettato fuori tiro o la partita è ferma: valuta se tenerlo d'occhio da dov'è, avvicinarsi al riparo
   * delle altre o uscire allo scoperto. Andargli incontro da solo lo tradirebbe quanto lui.
   */
  considerWatching(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const h = this.mind.cfg.bots.hunt;
    const w = this.mind.cfg.bots.watch;
    if (now < this.mind.nextStalk || now < this.mind.cooldownUntil) return;
    this.mind.nextStalk = now + h.stalkEvery * this.mind.rng.range(0.7, 1.5);
    const top = this.knownSuspect(now);
    // Chi è già molto sospetto ma fuori tiro si va a cercare subito, gli altri solo se la partita è ferma.
    const restless = this.mind.restlessness(now);
    if (!top || top.value < this.mind.d.threshold * (restless > 0 ? Math.min(1, h.stalkFrom * this.mind.profile.stalkFrom) : 1)) return;
    const dx = self.x - top.x;
    const dz = self.z - top.z;
    const dist = Math.hypot(dx, dz);
    if (dist < h.stalkDist) return;
    const close = { x: top.x + (dx / dist) * h.stalkDist, z: top.z + (dz / dist) * h.stalkDist };
    const shelter = this.shelter(self, top, dist, vs);
    const suspect = vs.find((v) => v.id === top.id);
    const look = suspect ? suspect.yaw + suspect.headYaw : 0;
    const nerve = rollNerve(this.mind.profile.boldness, this.mind.rng, this.mind.cfg);
    let choice = chooseWatch({
      profile: this.mind.profile,
      evidence: top.value / this.mind.d.threshold,
      restless,
      gap: Math.min(nerve, this.perception.gap(close, top.id, vs)),
      watched: !!suspect && !suspect.grazing && (Math.sin(look) * dx + Math.cos(look) * dz) / dist > Math.cos((this.mind.cfg.bots.risk.eyesDeg * Math.PI) / 180),
      taken: vs.some((v) => v.id !== top.id && !this.perception.grouped.has(v.id) && Math.hypot(v.x - top.x, v.z - top.z) < w.takenDist),
      chaos: this.mind.track.since(now) < this.mind.cfg.bots.risk.chaosTime,
      gain: shelter && shelter.gain,
      last: this.lastWatch,
    }, this.mind.rng, this.mind.cfg);
    // Chi l'ha perso e vuole ritrovarlo non resta a guardare: dal suo posto non c'è più niente da vedere.
    const { onLost } = this.mind.profile;
    if (top.lost && onLost === 'rush') choice = 'open';
    else if (top.lost && onLost === 'verify' && choice === 'stay') choice = shelter ? 'cover' : 'open';
    this.lastWatch = choice;
    this.mind.glance = { id: top.id, until: now + this.mind.rng.range(w.stayMin, w.stayMax), from: now, to: now + this.mind.rng.range(w.glanceMin, w.glanceMax) };
    if (choice === 'stay') {
      this.mind.nextStalk = this.mind.glance.until;
    } else if (choice === 'cover' && shelter) {
      this.mind.plan = { choice: 'cover', target: top.id, lost: top.lost, beside: shelter.id, x: shelter.x, z: shelter.z, startAt: now, until: now + h.stalkTime, arrivedAt: null };
    } else {
      this.mind.plan = {
        choice: 'stalk', target: top.id, lost: top.lost, x: top.x, z: top.z, startAt: now, until: now + h.stalkTime, arrivedAt: null,
        nerve, leg: top.lost && onLost === 'rush' ? undefined : { graze: false, until: now + this.mind.rng.range(w.legMin, w.legMax) },
      };
    }
  }

  /** Una pecora in compagnia, più vicina al sospettato, accanto a cui guardarlo senza dare nell'occhio. */
  private shelter(self: PublicSheep, suspect: { id: number; x: number; z: number }, dist: number, vs: PublicSheep[]): (Vec2 & { id: number; gain: number }) | null {
    const w = this.mind.cfg.bots.watch;
    let best: (Vec2 & { id: number; gain: number }) | null = null;
    let bestScore = 0;
    for (const v of vs) {
      if (v.id === suspect.id || !this.perception.grouped.has(v.id)) continue;
      const gain = dist - Math.hypot(v.x - suspect.x, v.z - suspect.z);
      if (gain < w.gainMin) continue;
      // Per arrivarci non deve attraversare il prato da solo.
      if (this.perception.gap({ x: (self.x + v.x) / 2, z: (self.z + v.z) / 2 }, suspect.id, vs) > w.safeGap) continue;
      // Non sempre la più avanzata, o si saprebbe dove cercarlo.
      const score = gain * this.mind.rng.range(0.5, 1);
      if (score <= bestScore) continue;
      bestScore = score;
      best = { id: v.id, gain, ...this.besideOf(self, v) };
    }
    return best;
  }

  /** Il punto accanto a `v`, dalla parte da cui arriva. */
  private besideOf(self: Vec2, v: Vec2): Vec2 {
    const dx = self.x - v.x;
    const dz = self.z - v.z;
    const k = this.mind.cfg.bots.watch.besideDist / (Math.hypot(dx, dz) || 1);
    return this.mind.world.clampInside(v.x + dx * k, v.z + dz * k, 1);
  }

  /** Il più sospetto tra chi vede e chi ha perso di vista: di questi sa solo dove potrebbero essere. */
  private knownSuspect(now: number): { id: number; x: number; z: number; value: number; lost?: Trace } | null {
    let best: { id: number; x: number; z: number; value: number; lost?: Trace } | null = null;
    for (const [id, r] of this.mind.sus) if (r.value > (best?.value ?? 0)) best = { id, x: r.x, z: r.z, value: r.value };
    const c = this.mind.cfg.bots.identity;
    const { onLost } = this.mind.profile;
    for (const t of this.mind.memory.traces) {
      if (t.checked || t.rec.value <= (best?.value ?? 0) || now - t.lostAt > (onLost === 'verify' ? c.verify : c.search)) continue;
      if (onLost === 'vanish' || (onLost === 'wait' && this.mind.memory.confidence(t, now) < c.sureEnough)) continue;
      best = { id: -1, x: t.x, z: t.z, value: t.rec.value, lost: t };
    }
    return best;
  }

  /** Arrivato dove ha perso il sospettato, guarda a turno chi potrebbe essere. */
  private inspect(cmd: Command, self: PublicSheep, t: Trace, since: number): boolean {
    const ids = [...t.hypotheses.keys()];
    if (!ids.length) return false;
    const r = this.mind.sus.get(ids[Math.floor(since / this.mind.cfg.bots.shotPlan.scanHold) % ids.length]);
    if (!r) return false;
    cmd.lookYaw = yawOf(r.x - self.x, r.z - self.z);
    return true;
  }

  /** Dal gregge, ogni tanto, una breve occhiata a chi sospetta. */
  peek(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): void {
    const w = this.mind.cfg.bots.watch;
    const g = this.mind.glance;
    if (now < g.from) return;
    if (now > g.to) {
      g.from = now + w.glanceEvery * this.mind.rng.range(0.6, 1.4);
      g.to = g.from + this.mind.rng.range(w.glanceMin, w.glanceMax);
      return;
    }
    const t = vs.find((v) => v.id === g.id);
    if (t) cmd.lookYaw = yawOf(t.x - self.x, t.z - self.z);
  }

  /** Finale tra soli agenti: va verso il più vicino che vede, o perlustra il pascolo. */
  hunt(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): void {
    const c = this.mind.cfg.bots.showdown;
    const far = (p: Vec2): number => Math.hypot(p.x - self.x, p.z - self.z);
    let to: Vec2 = this.patrol;
    if (vs.length) {
      to = vs.reduce((a, b) => (far(b) < far(a) ? b : a));
      // Perso di vista, riparte da dove l'ha visto.
      this.patrol = { x: to.x, z: to.z, until: now + c.patrolTime };
      if (far(to) < c.closeIn && this.mind.world.rayBlock(self.x, self.z, to.x, to.z) > 0.999) {
        cmd.lookYaw = yawOf(to.x - self.x, to.z - self.z);
        return;
      }
    } else if (now > this.patrol.until || far(this.patrol) < 2) {
      const { halfW, halfD } = this.mind.world;
      to = this.mind.world.clampInside(this.mind.rng.range(-halfW, halfW), this.mind.rng.range(-halfD, halfD), 2);
      this.patrol = { x: to.x, z: to.z, until: now + c.patrolTime };
    }
    const dx = to.x - self.x;
    const dz = to.z - self.z;
    const d = Math.hypot(dx, dz) || 1;
    const sp = this.mind.cfg.flock.runSpeed;
    const [vx, vz] = this.mind.world.steer(this.mind.steering, self.x, self.z, (dx / d) * sp, (dz / d) * sp, to.x, to.z);
    setVelocity(cmd, vx, vz, this.mind.cfg);
    cmd.lookYaw = yawOf(vx, vz);
  }

  /** Rimasto solo, torna al passo verso il gregge. */
  rejoin(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): boolean {
    const c = this.mind.cfg.bots.rejoin;
    // Accanto a una pecora isolata si è isolati in due: conta solo chi è con altre, finché si sa dov'è il gregge.
    const flock = vs.filter((v) => this.perception.grouped.has(v.id));
    let nearest = Infinity;
    let mate: Vec2 | null = null;
    for (const v of flock.length || this.perception.flockAt ? flock : vs) {
      const d = Math.hypot(v.x - self.x, v.z - self.z);
      if (d < nearest) {
        nearest = d;
        mate = v;
      }
    }
    mate ??= this.perception.flockAt;
    if (mate === this.perception.flockAt && mate) nearest = Math.hypot(mate.x - self.x, mate.z - self.z);
    if (nearest > c.aloneDist) this.aloneSince ??= now;
    else this.aloneSince = null;
    if (this.aloneSince !== null && now - this.aloneSince > c.patience * this.mind.d.reactMax) this.rejoining = true;
    if (nearest < c.nearDist) this.rejoining = false;
    if (!this.rejoining) return false;
    const to = mate ?? this.mind.world.flockStart;
    const dx = to.x - self.x;
    const dz = to.z - self.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return false;
    const w = this.mind.cfg.flock.walkSpeed * this.mind.cfg.behavior.walkSpeedMax;
    const [vx, vz] = this.mind.world.steer(this.mind.steering, self.x, self.z, (dx / d) * w, (dz / d) * w, to.x, to.z);
    setVelocity(cmd, vx, vz, this.mind.cfg);
    cmd.lookYaw = yawOf(vx, vz);
    return true;
  }

  /** Il mimetico, quando qualcuno lo fissa, si infila dove le pecore sono più fitte: lì si perde il conto. */
  private slipAway(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const c = this.mind.cfg.bots.identity;
    if (this.mind.profile.onLost !== 'vanish' || now < this.nextVanish) return;
    if (!vs.some((v) => (this.mind.sus.get(v.id)?.stareT ?? 0) > c.stared)) return;
    if (vs.filter((v) => Math.hypot(v.x - self.x, v.z - self.z) < this.mind.cfg.bots.tracking.mingle).length >= this.mind.cfg.bots.tracking.crowd) return;
    this.mind.hideUntil = Math.max(this.mind.hideUntil, now + c.vanish);
    this.nextVanish = now + c.vanishEvery;
  }

  /** Dopo aver sparato, o se si sente osservato, torna in mezzo al gregge. */
  hide(cmd: Command, self: PublicSheep, visibleAlive: PublicSheep[], now: number): boolean {
    this.slipAway(self, visibleAlive, now);
    if (now < this.mind.hideUntil) {
      const c = centroid(self, visibleAlive, 25);
      if (c) {
        const dx = c.x - self.x;
        const dz = c.z - self.z;
        const d = Math.hypot(dx, dz);
        if (d > 2) {
          const w = this.mind.cfg.flock.walkSpeed;
          const [vx, vz] = this.mind.world.steer(this.mind.steering, self.x, self.z, (dx / d) * w, (dz / d) * w, c.x, c.z);
          setVelocity(cmd, vx, vz, this.mind.cfg);
          cmd.lookYaw = yawOf(vx, vz);
          return true;
        }
      }
    }
    return false;
  }
}

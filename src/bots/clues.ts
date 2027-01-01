import * as Math from '../sim/exactMath';
import { panicSettled } from '../sim/behavior';
import { SHORN } from '../sim/shear';
import { clamp } from '../sim/math';
import type { BotView, PublicSheep } from '../sim/types';
import { fleeContext, isolationContext, runContext, stareContext, walkContext } from '../sim/context';
import type { BotMind, SuspicionRecord, CueName } from './mind';
import type { Perception } from './perception';
import type { Tracking } from './tracking';

/** Gli indizi che vede diventano sospetto, pesati per contesto, affidabilità e ricordi. */
export class Clues {
  constructor(private readonly mind: BotMind, private readonly perception: Perception, private readonly tracking: Tracking) {}

  sense(view: BotView, dtSense: number): void {
    const c = this.mind.cfg.bots.cues;
    const now = view.now;
    const self = view.self;
    const alive = view.visible.filter((v) => v.alive);
    const per = this.mind.d.perception;
    this.perception.noteFlock(self, alive, now);
    let clear = 1;
    // Peso dell'indizio, per quanto è insolito in quel momento (`context`), per quanto lo vede bene e per ciò che ricorda.
    const add = (id: number, rec: SuspicionRecord, cue: CueName, w: number, context = 1) => {
      if (context <= 0) return;
      const { newEpisode, repeat, repeatLate, repeatMax, saturate } = this.mind.cfg.bots.recall;
      const m = (rec.seen[cue] ??= { last: now, times: 0, amount: 0 });
      if (now - m.last > newEpisode) {
        m.times++;
        m.amount = 0;
      }
      m.last = now;
      // Salto, balletto e prese li fanno solo gli agenti: valgono sempre per intero.
      const proof = cue === 'jump' || cue === 'dance' || cue === 'carry' || cue === 'shear';
      const recall = proof ? 1 : (1 + (cue === 'late' ? repeatLate : repeat) * Math.min(m.times, repeatMax)) / (1 + m.amount / saturate);
      const amount = w * context * recall * (proof ? 1 : clear * this.mind.cfg.bots.reliability.gain) * dtSense * per * this.mind.rng.range(0.6, 1.4);
      m.amount += amount;
      rec.value += amount;
      rec.cues[cue] += amount;
      // Una prova fresca riguarda questa pecora, chiunque fosse prima.
      rec.identity += (1 - rec.identity) * Math.min(1, amount / this.mind.cfg.bots.identity.proof);
      this.mind.memory.suspect(id, cue, amount);
      rec.clarity += (proof ? 1 - rec.clarity : clear - rec.clarity) * Math.min(1, amount / 15);
    };

    let mx = 0;
    let mz = 0;
    for (const v of alive) {
      mx += v.vx;
      mz += v.vz;
    }
    if (alive.length) {
      mx /= alive.length;
      mz /= alive.length;
    }
    const meanSpeed = Math.hypot(mx, mz);
    const p = this.mind.panic;
    const mixed = this.mind.track.mixed(now);
    const sinceFright = this.mind.track.since(now);
    const sincePanic = p ? now - p.heardAt : Infinity;
    const stareCos = Math.cos((c.stareAngleDeg * Math.PI) / 180);

    for (const v of alive) {
      const rec = this.mind.record(v.id);
      rec.lastSeen = now;
      rec.x = v.x;
      rec.z = v.z;
      const sp = Math.hypot(v.vx, v.vz);
      rec.shear = v.shear;
      clear = this.perception.reliability(self, v, alive);
      rec.covered = this.perception.covered(self, v, alive);
      const face = v.shear >= SHORN && this.perception.seesFace(self, v);
      const gun = (v.revealed || (v.unmasked && face)) && this.perception.seesGun(self, v, alive);
      if (!v.revealed && !v.unmasked) rec.gunT = 0;
      else if (gun) rec.gunT += dtSense;
      if (gun && rec.gunT >= this.perception.noticeTime(self, v)) {
        if (now - rec.certainAt > 1) rec.cues.revealed += 100;
        rec.certainAt = now;
        rec.value = Math.max(rec.value, 150);
        rec.identity = 1;
      }
      // Finite le pecore vere, chiunque altro è un agente.
      if (view.onlyAgents) {
        rec.certainAt = now;
        rec.value = Math.max(rec.value, 150);
      }
      if (v.toss > 0) {
        // Non è lei a decidere cosa fa: niente di ciò che si vede la tradisce. Dove atterra è sola per forza.
        rec.stareT = rec.aloneT = rec.moveT = 0;
        rec.company = { x: v.x, z: v.z, at: now };
        continue;
      }
      if (face && !v.unmasked && this.perception.seesGun(self, v, alive)) {
        // Sotto la lana non c'era niente: è una pecora vera.
        this.tracking.exonerate(v.id, rec, now);
        rec.stareT = rec.aloneT = rec.moveT = 0;
        continue;
      }
      if (v.carrying >= 0) add(v.id, rec, 'carry', c.carrying);
      // Chi lo tosa alle spalle non lo sente.
      if (v.shearing >= 0 && (v.shearing !== self.id || view.self.shearedBy === v.id)) add(v.id, rec, 'shear', c.shearing);
      const overdue = this.mind.late.overdue(now, v, alive) && !mixed;
      // Con due spaventi insieme, o dopo un falso allarme, non c'è un modo giusto di scappare.
      const inPanicWindow = p !== null && !p.faint && !mixed && sincePanic > c.panicWindowStart && sincePanic < c.panicWindowEnd;
      // Le pecore ferme per motivi "legittimi" (già al fienile, o lontane dal fulmine) non sono indizi.
      const arrived = p !== null && panicSettled(p.kind, p, v, this.mind.world, this.mind.cfg);
      if (inPanicWindow && p.kind !== 'bark' && !arrived) {
        if (sp < c.stillSpeed) {
          if (overdue && !this.perception.hemmedIn(v, alive)) add(v.id, rec, 'late', c.lateReaction);
        }
        else if (p.kind === 'thunder' && meanSpeed > 1.2) {
          const cos = (v.vx * mx + v.vz * mz) / (sp * meanSpeed);
          if (cos < -0.17) add(v.id, rec, 'wrongPanic', c.wrongPanic, fleeContext(v, this.mind.world, this.mind.cfg));
        } else if (p.kind !== 'thunder' && sp > c.towardShotSpeed) {
          // Corre incontro allo sparo o al fulmine mentre tutti scappano.
          const ox = p.x - v.x;
          const oz = p.z - v.z;
          const od = Math.hypot(ox, oz);
          if (od > 4 && (v.vx * ox + v.vz * oz) / (sp * od) > 0.8) add(v.id, rec, 'wrongPanic', c.wrongPanic);
        }
      }
      // Chi ha un po' di lana in meno corre perché la stavano tosando.
      const clipped = v.shear > 0 && v.shear < SHORN;
      if (sinceFright > c.calmAfterPanic && sp > c.runningSpeed && !clipped) add(v.id, rec, 'calmRun', c.calmRunning, runContext(v, alive, this.mind.cfg));

      if (v.jump > 0) add(v.id, rec, 'jump', c.jumping);
      if (v.dance > 0) add(v.id, rec, 'dance', c.dancing);

      // Sguardo fisso verso di me
      const hy = v.yaw + v.headYaw;
      const dx = self.x - v.x;
      const dz = self.z - v.z;
      const dist = Math.hypot(dx, dz);
      const cos = (Math.sin(hy) * dx + Math.cos(hy) * dz) / (dist || 1);
      if (!v.grazing && dist < c.stareRange && cos > stareCos) rec.stareT += dtSense;
      else rec.stareT = Math.max(0, rec.stareT - dtSense * 2);
      if (rec.stareT > c.stareTime) add(v.id, rec, 'stare', c.staring, stareContext(now - this.mind.lastShotHeard, this.mind.cfg));

      // Isolamento
      let nearest = dist;
      let mate: PublicSheep = self;
      for (const o of alive) {
        if (o === v) continue;
        const d = Math.hypot(o.x - v.x, o.z - v.z);
        if (d < nearest) {
          nearest = d;
          mate = o;
        }
      }
      const drinking = v.grazing && this.mind.world.atTrough(v.x, v.z);
      rec.drinkT = drinking ? rec.drinkT + dtSense : Math.max(0, rec.drinkT - dtSense / 4);
      if (nearest <= c.isolationDist) {
        rec.aloneT = 0;
        rec.company = { x: v.x, z: v.z, at: now };
      }
      else if (drinking && rec.drinkT < c.drinkGrace) rec.aloneT = 0;
      else if (sinceFright > c.isolationAfterPanic || this.atSource(v, now)) {
        const context = isolationContext(v, mate, rec.company, now, this.mind.cfg);
        if (context === 1) rec.aloneT += dtSense;
        add(v.id, rec, 'isolated', (rec.aloneT > c.isolationLongTime ? c.isolationLong : c.isolation) * this.mind.d.isolationWeight, context);
      }

      // Movimento continuo innaturale
      if (sp > c.walkingSpeed && !(p && !p.faint && sincePanic < 9)) rec.moveT += dtSense;
      else rec.moveT = 0;
      if (rec.moveT > c.nonstopTime) add(v.id, rec, 'nonstop', c.nonstopMove, walkContext(v, mate, this.mind.cfg));
    }

    // Chi era dove si è appena sparato può essere stato lui: più erano, meno è probabile.
    for (const s of this.mind.sources) {
      const src = this.mind.cfg.bots.source;
      if (s.judged || now - s.at > src.nearTime || Math.hypot(s.x - self.x, s.z - self.z) > src.judgeDist) continue;
      const there = alive.filter((v) => Math.hypot(v.x - s.x, v.z - s.z) < src.nearDist);
      if (!there.length) continue;
      s.judged = true;
      for (const v of there) {
        clear = this.perception.reliability(self, v, alive);
        add(v.id, this.mind.record(v.id), 'nearShot', c.nearShot / there.length / dtSense);
      }
    }
    if (p && !p.judged && p.kind !== 'bark' && sincePanic > c.panicWindowEnd) {
      p.judged = true;
      for (const v of alive) {
        const rec = this.mind.record(v.id);
        const slipped = (rec.seen.late?.last ?? -99) > p.heardAt || (rec.seen.wrongPanic?.last ?? -99) > p.heardAt || (rec.seen.nearShot?.last ?? -99) > p.heardAt;
        if (!slipped && Math.hypot(v.vx, v.vz) > c.stillSpeed) {
          rec.value *= this.mind.cfg.bots.amends.panic;
          this.mind.memory.trust(v.id);
        }
      }
    }
    const decay = this.mind.cfg.bots.suspicionDecay * this.mind.profile.forget * dtSense;
    const cap = now < this.mind.warmupUntil ? this.mind.d.threshold * this.mind.cfg.bots.hunt.warmupCap : Infinity;
    this.tracking.keepTrack(view, alive, now, dtSense, decay, cap);
    this.tracking.obsess(alive, now, dtSense);
    for (const rec of this.mind.sus.values()) rec.value = Math.min(rec.value * (1 - decay), cap);
  }

  /** È dove si è sparato da poco: lo spavento non spiega perché sia lì da sola. */
  private atSource(v: PublicSheep, now: number): boolean {
    const s = this.mind.cfg.bots.source;
    return this.mind.sources.some((o) => now - o.at < s.nearTime && Math.hypot(o.x - v.x, o.z - v.z) < s.nearDist);
  }

  /** Quanto è sicuro che sia un agente, da 0 a 1: non basta molto sospetto, contano prove chiare, di tipo diverso e su chi è. */
  confidence(rec: SuspicionRecord, threshold: number): number {
    const c = this.mind.cfg.bots.confidence;
    const kinds = Object.values(rec.cues).filter((v) => v >= c.cueCounts).length;
    const excess = clamp(rec.value / threshold - 1, 0, 1);
    return rec.identity * Math.min(1, c.base + c.clarity * rec.clarity + c.variety * clamp(kinds - 1, 0, 1) + c.excess * excess);
  }

  topSuspect(vs: PublicSheep[]): { v: PublicSheep; rec: SuspicionRecord } | null {
    let best: { v: PublicSheep; rec: SuspicionRecord } | null = null;
    for (const v of vs) {
      const rec = this.mind.sus.get(v.id);
      if (!rec) continue;
      if (!best || rec.value > best.rec.value) best = { v, rec };
    }
    return best;
  }
}

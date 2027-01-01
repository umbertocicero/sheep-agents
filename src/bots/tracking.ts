import * as Math from '../sim/exactMath';
import { SHORN } from '../sim/shear';
import { wrapAngle, yawOf } from '../sim/math';
import type { BotView, PublicSheep } from '../sim/types';
import type { Trace } from './sheepIdentityMemory';
import type { BotMind, SuspicionRecord, CueName, CueMemory } from './mind';
import type { Perception } from './perception';

/** Chi è chi: segue le pecore con gli occhi, le perde e le riconosce (`sheepIdentityMemory.ts`). */
export class Tracking {
  /** La pecora su cui il paranoico si è fissato, e fino a quando. */
  private obsession = { id: -1, until: 0 };

  constructor(private readonly mind: BotMind, private readonly perception: Perception) {}

  /**
   * Le pecore sono tutte uguali: chi si perde di vista, o si confonde tra le altre, non è più nessuna di quelle che
   * vede. Il sospetto resta in `memory`, e torna su una pecora solo quando il bot crede di averla riconosciuta.
   */
  keepTrack(view: BotView, alive: PublicSheep[], now: number, dtSense: number, decay: number, cap: number): void {
    const t = this.mind.cfg.bots.tracking;
    const { self } = view;
    for (const v of alive) this.mind.memory.see(v, now);
    for (const v of view.visible) {
      if (v.alive) continue;
      this.mind.sus.delete(v.id);
      this.mind.memory.seeDead(v, now);
    }
    for (const [id, rec] of [...this.mind.sus]) {
      if (now - rec.lastSeen <= this.mind.cfg.bots.identity.blink) continue;
      this.mind.sus.delete(id);
      this.letGo(id, this.mind.memory.lose(id, rec, now), now);
    }
    for (const v of alive) {
      const rec = this.mind.sus.get(v.id)!;
      if (rec.value < this.mind.cfg.bots.identity.worth || v.id === this.mind.aimTarget || v.revealed || v.shear >= SHORN) continue;
      // Una pecora nuda si riconosce anche nel gregge.
      const n = alive.filter((o) => o !== v && o.shear < SHORN && Math.hypot(o.x - v.x, o.z - v.z) < t.mingle).length;
      if (n < t.crowd) continue;
      const watching = (this.mind.plan?.choice === 'stalk' || this.mind.plan?.choice === 'cover') && this.mind.plan.target === v.id;
      if (!this.mind.rng.chance(t.mixPerSecond * (1 - this.perception.reliability(self, v, alive)) * (watching ? t.watched : 1) * dtSense)) continue;
      this.mind.sus.delete(v.id);
      this.letGo(v.id, this.mind.memory.confuse(v, rec, alive, now), now);
      Object.assign(this.mind.record(v.id), { lastSeen: now, x: v.x, z: v.z, company: rec.company });
    }
    const half = (this.mind.cfg.bots.fovDeg / 2) * (Math.PI / 180);
    // Dopo un falso allarme nessuna va lontano.
    const spooked = this.mind.panic !== null && !this.mind.panic.faint && now - this.mind.panic.heardAt < this.mind.cfg.panic.durationMax;
    // Il rancore del paranoico non si spegne finché non trova qualcuno a cui darlo.
    this.mind.memory.update(now, dtSense, spooked, this.mind.profile.onLost === 'guess' ? 0 : decay, cap, (x, z) =>
      Math.hypot(x - self.x, z - self.z) < this.mind.cfg.bots.viewRange
      && Math.abs(wrapAngle(yawOf(x - self.x, z - self.z) - self.yaw - self.headYaw)) < half
      && this.mind.world.rayBlock(self.x, self.z, x, z) > 0.999);
    this.recognize(now);
  }

  /** Ha perso il filo: niente di ciò che stava facendo può più contare su quale pecora fosse. */
  private letGo(id: number, t: Trace | null, now: number): void {
    if (this.mind.stareAt === id) this.mind.stareAt = null;
    if (this.mind.glance.id === id) this.mind.glance.id = -1;
    if (this.mind.shearer === id) this.mind.shearer = -1;
    if (this.mind.plan?.target === id) {
      this.mind.plan.target = -1;
      this.mind.plan.lost = t ?? undefined;
    }
    // L'impulsivo parte subito a cercarla, prima che si confonda.
    if (t && this.mind.profile.onLost === 'rush' && !this.mind.plan) this.mind.nextStalk = Math.min(this.mind.nextStalk, now);
  }

  /** Confronta i sospettati persi con chi è ricomparso. Il carattere decide quanto basta per dire «è lei». */
  private recognize(now: number): void {
    const c = this.mind.cfg.bots.identity;
    for (const t of [...this.mind.memory.traces]) {
      const best = this.mind.memory.best(t, now);
      if (!best) continue;
      if (best.chance >= this.mind.profile.recognize) this.identify(t, best.id, best.chance);
      else if (this.mind.profile.onLost === 'guess' && now - t.lostAt > c.guessAfter && t.rec.identity > c.guessAgain) {
        const ids = [...t.hypotheses.keys()].filter((id) => this.mind.memory.chance(t, id, now) >= c.guessMin * best.chance);
        // Dev'essere per forza una di queste: si convince di una, non sempre della più probabile.
        const id = this.mind.rng.pick(ids);
        this.identify(t, id, this.mind.memory.chance(t, id, now));
        this.obsession = { id, until: now + this.mind.rng.range(this.mind.cfg.bots.obsession.min, this.mind.cfg.bots.obsession.max) };
      }
    }
  }

  /** Crede di averla ritrovata: la storia del sospettato si unisce a ciò che ha visto fare a questa pecora. */
  private identify(t: Trace, id: number, chance: number): void {
    const own = this.mind.record(id);
    const rec = t.rec;
    this.mind.memory.settle(t, id);
    for (const k of Object.keys(own.cues) as CueName[]) rec.cues[k] += own.cues[k];
    for (const [k, m] of Object.entries(own.seen) as [CueName, CueMemory][]) {
      const old = rec.seen[k];
      rec.seen[k] = old ? { last: m.last, times: old.times + m.times + 1, amount: m.amount } : m;
    }
    this.mind.sus.set(id, Object.assign(rec, {
      value: rec.value + own.value, clarity: Math.max(rec.clarity, own.clarity), certainAt: Math.max(rec.certainAt, own.certainAt),
      stareT: own.stareT, aloneT: own.aloneT, moveT: own.moveT, drinkT: own.drinkT, gunT: own.gunT, company: own.company,
      lastSeen: own.lastSeen, x: own.x, z: own.z, covered: own.covered, shear: own.shear, identity: rec.identity * chance, from: t,
    }));
    own.value = 0;
  }

  /** Sotto la lana non c'era niente: è una pecora vera. Se l'aveva scambiata per il sospettato, quello è ancora in giro. */
  exonerate(id: number, rec: SuspicionRecord, now: number): void {
    this.mind.memory.clear(id);
    const t = rec.from;
    if (t && rec.value > 0 && rec.identity < 0.95) this.mind.memory.reopen(t, { ...rec, value: Math.min(t.carried, rec.value), seen: {}, cues: { ...rec.cues }, from: null, identity: 1, shear: 0, lastSeen: now }, id);
    rec.from = null;
    rec.identity = 1;
    rec.value = 0;
  }

  /** Sospetto verso una pecora, contando per chi verifica anche la probabilità che sia uno di quelli persi. */
  doubtOf(id: number, now: number): number {
    let doubt = this.mind.suspicionOf(id);
    if (this.mind.profile.onLost === 'verify') for (const t of this.mind.memory.traces) doubt += t.rec.value * this.mind.memory.chance(t, id, now);
    return doubt;
  }

  /** Il paranoico si fissa su una pecora qualunque: il sospetto cresce senza un indizio. */
  obsess(alive: PublicSheep[], now: number, dtSense: number): void {
    if (!this.mind.profile.paranoia || !alive.length) return;
    const o = this.mind.cfg.bots.obsession;
    if (now >= this.obsession.until) this.obsession = { id: this.mind.rng.pick(alive).id, until: now + this.mind.rng.range(o.min, o.max) };
    if (alive.some((v) => v.id === this.obsession.id)) this.mind.record(this.obsession.id).value += this.mind.profile.paranoia * dtSense;
  }
}

import * as Math from '../sim/exactMath';
import type { Config } from '../config';
import { REGROWN, SHORN } from '../sim/shear';
import type { PublicSheep } from '../sim/types';
import type { World } from '../sim/world';
import type { CueName, SuspicionRecord } from './botBrain';

/** L'ultima volta che ha visto una pecora. */
interface Sighting {
  x: number;
  z: number;
  vx: number;
  vz: number;
  at: number;
  /** Da quando la segue con gli occhi senza interruzioni: solo finché dura sa che è sempre lei. */
  since: number;
}

/** Una pecora che potrebbe essere quella persa di vista. */
interface Hypothesis {
  /** Quanto torna il posto in cui è ricomparsa, da 0 a 1. Si decide lì: poi la segue con gli occhi. */
  fit: number;
  /** Quanto il suo comportamento conferma (sopra 1) o smentisce (sotto 1). */
  evidence: number;
}

/**
 * Un sospettato perso di vista. Il sospetto resta intero (`rec.value`), ma non è più di nessuna pecora:
 * chi sia adesso lo dicono solo le ipotesi.
 */
export interface Trace {
  rec: SuspicionRecord;
  /** Chi era. Serve a prove e riepilogo: le decisioni del bot non lo leggono mai. */
  readonly lastId: number;
  /** Dove dovrebbe essere: l'ultima posizione vista, più il passo che aveva. */
  readonly x: number;
  readonly z: number;
  readonly lostAt: number;
  /** Quanto può essersi allontanata da lì (varianza, m²). */
  spread: number;
  /** Le altre che le erano attorno, e quanto distavano al quadrato. */
  readonly rivals: readonly { id: number; d2: number }[];
  /** Senza lana fino a questo momento: intanto si riconosce tra mille. */
  readonly bareUntil: number;
  readonly hypotheses: Map<number, Hypothesis>;
  /** Chi non può essere: tosata, sotto non aveva niente. */
  readonly ruledOut: Set<number>;
  /** Il posto si vede e lei non c'è. */
  inView: boolean;
  /** È già andato a cercarla. */
  checked: boolean;
  /** Dove crede di averla ritrovata, o -1. */
  foundAs: number;
  /** Il sospetto che portava con sé quando l'ha ritrovata. */
  carried: number;
}

/** Una campana come exp(-u), con sole operazioni uguali in ogni browser. */
const bell = (u: number): number => 1 / (1 + u + (u * u) / 2 + (u * u * u) / 6);

/**
 * La memoria visiva di un bot. Le pecore sono tutte uguali: finché ne segue una con gli occhi sa chi è, quando la perde
 * gli restano un posto, un'ora e un sospetto. Chi ricompare viene confrontato con questi, mai con il suo numero.
 */
export class SheepIdentityMemory {
  readonly traces: Trace[] = [];
  private readonly seen = new Map<number, Sighting>();

  constructor(private readonly cfg: Config, private readonly world: World) {}

  /** La vede in questo momento. Se è ricomparsa, può essere una di quelle perse. */
  see(v: PublicSheep, now: number): void {
    const s = this.seen.get(v.id);
    const fresh = !s || now - s.at > this.cfg.bots.identity.blink;
    this.seen.set(v.id, { x: v.x, z: v.z, vx: v.vx, vz: v.vz, at: now, since: fresh ? now : s.since });
    if (fresh) for (const t of this.traces) this.consider(t, v, now);
  }

  /** Una pecora a terra: se è ricomparsa dove cercava il sospettato, la caccia è finita. */
  seeDead(v: PublicSheep, now: number): void {
    if (this.seen.get(v.id)?.at === Infinity) return;
    for (const t of [...this.traces]) {
      if (!t.hypotheses.has(v.id)) this.consider(t, v, now);
      if (this.chance(t, v.id, now) > 0.5) this.drop(t);
      this.ruleOut(t, v.id);
    }
    this.seen.set(v.id, { x: v.x, z: v.z, vx: 0, vz: 0, at: Infinity, since: now });
  }

  /** Persa di vista con un sospetto addosso. */
  lose(id: number, rec: SuspicionRecord, now: number): Trace | null {
    const c = this.cfg.bots.identity;
    const s = this.seen.get(id);
    if (!s || rec.value < c.worth) return null;
    const p = this.world.clampInside(s.x + s.vx * c.lead, s.z + s.vz * c.lead, 0.5);
    const sp = Math.hypot(s.vx, s.vz) * c.lead;
    return this.open(id, rec, p, s.at, c.spread + sp * sp / 2 + (rec.covered ? c.hidden : 0), now);
  }

  /** Ce l'ha davanti, ma in mezzo alle altre ha perso il conto: può essere lei o una delle vicine. */
  confuse(v: PublicSheep, rec: SuspicionRecord, alive: readonly PublicSheep[], now: number): Trace | null {
    const { mingle } = this.cfg.bots.tracking;
    if (rec.value < this.cfg.bots.identity.worth) return null;
    const t = this.open(v.id, rec, v, now, (mingle * mingle) / 2, now);
    for (const o of alive) {
      if (Math.hypot(o.x - v.x, o.z - v.z) > mingle) continue;
      const s = this.seen.get(o.id);
      if (s) s.since = now;
      this.consider(t, o, now);
    }
    return t;
  }

  private open(id: number, rec: SuspicionRecord, p: { x: number; z: number }, at: number, spread: number, now: number): Trace {
    const c = this.cfg.bots.identity;
    const rivals: { id: number; d2: number }[] = [];
    for (const [other, s] of this.seen) {
      if (other === id || s.at === Infinity || at - s.at > c.rivalMemory) continue;
      const d2 = (s.x - p.x) * (s.x - p.x) + (s.z - p.z) * (s.z - p.z);
      if (d2 < c.reach * c.reach) rivals.push({ id: other, d2 });
    }
    const t: Trace = {
      rec, lastId: id, x: p.x, z: p.z, lostAt: at, spread, rivals, hypotheses: new Map(), ruledOut: new Set(),
      bareUntil: rec.shear >= SHORN ? at + (REGROWN - rec.shear) * this.cfg.shear.bareTime - 1 : 0, inView: false, checked: false, foundAs: -1, carried: rec.value,
    };
    // Chi è ricomparso mentre si accorgeva di averla persa.
    for (const [other, s] of this.seen) if (other !== id && s.at === now && s.since > at) this.weigh(t, other, s, rec.shear >= SHORN, now);
    this.traces.push(t);
    if (this.traces.length > c.most) this.drop(this.traces.reduce((a, b) => (b.rec.value < a.rec.value ? b : a)));
    return t;
  }

  private consider(t: Trace, v: PublicSheep, now: number): void {
    this.weigh(t, v.id, v, v.shear >= SHORN, now);
  }

  private weigh(t: Trace, id: number, p: { x: number; z: number }, bare: boolean, now: number): void {
    if (t.ruledOut.has(id) || (now < t.bareUntil && !bare)) return;
    const dx = p.x - t.x;
    const dz = p.z - t.z;
    const fit = bell((dx * dx + dz * dz) / (2 * t.spread)) * this.freshness(t, now);
    if (fit < this.cfg.bots.identity.fitMin) t.hypotheses.delete(id);
    else t.hypotheses.set(id, { fit, evidence: 1 });
  }

  /** Passa il tempo: chi è perso può essere sempre più lontano, e prima o poi smette di pensarci. */
  update(now: number, dt: number, fright: boolean, decay: number, cap: number, looksAt: (x: number, z: number) => boolean): void {
    const c = this.cfg.bots.identity;
    for (const [id, s] of this.seen) if (now - s.at > c.rivalMemory) this.seen.delete(id);
    for (const t of [...this.traces]) {
      for (const id of t.hypotheses.keys()) if (!this.follows(id, now)) t.hypotheses.delete(id);
      // Quelle che tiene d'occhio non si allontanano di nascosto.
      t.spread += (fright ? c.driftFright : c.drift) * dt * Math.min(1, this.unseen(t, now));
      t.rec.value = Math.min(t.rec.value * (1 - decay), cap);
      t.inView = looksAt(t.x, t.z);
      if (t.rec.value < c.worth || now - t.lostAt > c.giveUp) this.drop(t);
    }
  }

  /** Un candidato ha fatto qualcosa di strano: più facile che sia lui, ancora di più se l'aveva già fatto. */
  suspect(id: number, cue: CueName, amount: number): void {
    const c = this.cfg.bots.identity;
    for (const t of this.traces) {
      const h = t.hypotheses.get(id);
      if (h) h.evidence = Math.min(c.evidenceMax, h.evidence * (1 + (amount / c.evidence) * (t.rec.seen[cue] ? c.sameHabit : 1)));
    }
  }

  /** Un candidato si è comportato bene quando contava. */
  trust(id: number): void {
    for (const t of this.traces) {
      const h = t.hypotheses.get(id);
      if (h) h.evidence *= this.cfg.bots.identity.trust;
    }
  }

  /** È una pecora vera di certo: nessuno dei sospettati può essere lei. */
  clear(id: number): void {
    for (const t of this.traces) this.ruleOut(t, id);
  }

  /** Il sospetto torna senza padrone: quella che aveva preso per lui era un'altra. */
  reopen(t: Trace, rec: SuspicionRecord, not: number): void {
    t.rec = rec;
    t.foundAs = -1;
    this.ruleOut(t, not);
    this.traces.push(t);
  }

  /** L'ha ritrovata (o lo crede). */
  settle(t: Trace, id: number): void {
    t.foundAs = id;
    t.carried = t.rec.value;
    this.drop(t);
    // Finché la segue, per gli altri sospettati non è più in lista.
    for (const o of this.traces) o.hypotheses.delete(id);
  }

  /** Quanto è probabile che la pecora `id` sia quella persa: la sua parte tra tutte quelle che potrebbero esserlo. */
  chance(t: Trace, id: number, now: number): number {
    const h = t.hypotheses.get(id);
    if (!h) return 0;
    const c = this.cfg.bots.identity;
    let all = c.stranger + this.unseen(t, now) * (t.inView ? c.emptyPlace : 1);
    for (const o of t.hypotheses.values()) all += o.fit * o.evidence;
    return (h.fit * h.evidence) / all;
  }

  /** La più probabile, se ce n'è una. */
  best(t: Trace, now: number): { id: number; chance: number } | null {
    let best: { id: number; chance: number } | null = null;
    for (const id of t.hypotheses.keys()) {
      const chance = this.chance(t, id, now);
      if (!best || chance > best.chance) best = { id, chance };
    }
    return best;
  }

  /**
   * Quanto è riconoscibile adesso, da 0 a 1: la migliore delle ipotesi, o quanto lo sarebbe una pecora
   * che ricomparisse proprio lì.
   */
  confidence(t: Trace, now: number): number {
    return this.best(t, now)?.chance ?? this.freshness(t, now) / (1 + this.cfg.bots.identity.stranger + this.lookalikes(t, now));
  }

  /** Il ricordo sbiadisce piano all'inizio, poi in fretta. */
  private freshness(t: Trace, now: number): number {
    const k = Math.max(0, now - t.lostAt) / this.cfg.bots.identity.fade;
    return 1 / (1 + k * k);
  }

  /** Quante altre potrebbero ormai trovarsi al posto suo. Chi non ha mai perso d'occhio non conta. */
  private lookalikes(t: Trace, now: number): number {
    if (now < t.bareUntil) return 0;
    let n = 0;
    for (const r of t.rivals) {
      const s = this.seen.get(r.id);
      if (t.ruledOut.has(r.id) || (s && s.since <= t.lostAt && this.follows(r.id, now))) continue;
      n += bell(r.d2 / (2 * t.spread));
    }
    return n;
  }

  /** Quante, tra lei e chi le somiglia, devono ancora ricomparire. */
  private unseen(t: Trace, now: number): number {
    let n = 1 + this.lookalikes(t, now);
    for (const h of t.hypotheses.values()) n -= h.fit;
    return Math.max(0, n);
  }

  private follows(id: number, now: number): boolean {
    const s = this.seen.get(id);
    return s !== undefined && now - s.at <= this.cfg.bots.identity.blink;
  }

  private ruleOut(t: Trace, id: number): void {
    t.hypotheses.delete(id);
    t.ruledOut.add(id);
  }

  private drop(t: Trace): void {
    const i = this.traces.indexOf(t);
    if (i >= 0) this.traces.splice(i, 1);
  }
}

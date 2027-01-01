import * as Math from '../sim/exactMath';
import { isAloft } from '../sim/carry';
import { wrapAngle, yawOf, type Vec2 } from '../sim/math';
import type { PublicSheep } from '../sim/types';
import type { Company } from '../sim/context';
import type { BotMind } from './mind';

/** Cosa vede il bot e quanto può fidarsene: pistole, musi, pecore in mezzo, dov'è il gregge. */
export class Perception {
  /** Le pecore in vista che non sono sole, e dove ha visto il gregge l'ultima volta. */
  grouped = new Set<number>();
  flockAt: Company | null = null;

  constructor(private readonly mind: BotMind) {}

  /** Chi, tra le pecore in vista, ne ha un'altra vicina: solo quelle fanno gregge. */
  noteFlock(self: PublicSheep, alive: PublicSheep[], now: number): void {
    const c = this.mind.cfg.bots.rejoin;
    this.grouped.clear();
    let nearest = Infinity;
    for (const v of alive) {
      if (!alive.some((o) => o !== v && Math.hypot(o.x - v.x, o.z - v.z) < c.groupDist)) continue;
      this.grouped.add(v.id);
      const d = Math.hypot(v.x - self.x, v.z - self.z);
      if (d >= nearest) continue;
      nearest = d;
      this.flockAt = { x: v.x, z: v.z, at: now };
    }
    // Troppo vecchio, o è sul posto e non c'è più nessuno.
    const f = this.flockAt;
    if (f && nearest === Infinity && (now - f.at > c.remember || Math.hypot(f.x - self.x, f.z - self.z) < c.nearDist)) this.flockAt = null;
  }

  /** Quanto dista `p` dal gregge (m), senza contare `except`. Se non lo vede usa il ricordo. */
  gap(p: Vec2, except: number, vs: PublicSheep[]): number {
    let best = this.flockAt ? Math.hypot(this.flockAt.x - p.x, this.flockAt.z - p.z) : Infinity;
    for (const v of vs) if (v.id !== except && this.grouped.has(v.id)) best = Math.min(best, Math.hypot(v.x - p.x, v.z - p.z));
    // Finito il gregge non c'è più niente da cui allontanarsi.
    return best === Infinity ? 0 : best;
  }

  /** Quanto si può fidare di ciò che vede di `v`: meno da lontano, di lato, con altre in mezzo o mentre bruca. */
  reliability(self: PublicSheep, v: PublicSheep, alive: PublicSheep[]): number {
    const r = this.mind.cfg.bots.reliability;
    const dx = v.x - self.x;
    const dz = v.z - self.z;
    const off = Math.abs(wrapAngle(yawOf(dx, dz) - self.yaw - self.headYaw));
    let q = 1 - r.far * Math.min(1, Math.hypot(dx, dz) / this.mind.cfg.bots.viewRange);
    if (off > (r.sideDeg * Math.PI) / 180) q *= r.side;
    if (self.grazing) q *= r.grazing;
    if (this.covered(self, v, alive)) q *= r.covered;
    return q;
  }

  /** C'è una pecora sulla linea tra il bot e `v`. */
  covered(self: PublicSheep, v: PublicSheep, alive: PublicSheep[]): boolean {
    const g = this.mind.cfg.bots.gun;
    const dx = v.x - self.x;
    const dz = v.z - self.z;
    const d = Math.hypot(dx, dz) || 1;
    return alive.some((o) => {
      // Chi è in braccio o in volo passa sopra la linea.
      if (o.id === v.id || isAloft(o.toss)) return false;
      const ox = o.x - self.x;
      const oz = o.z - self.z;
      const along = (ox * dx + oz * dz) / d;
      return along > 0 && along < d && Math.abs(ox * dz - oz * dx) / d < g.coverRadius;
    });
  }

  /** Vede bene la pistola solo a testa alta, davanti a sé e senza pecore in mezzo. */
  seesGun(self: PublicSheep, v: PublicSheep, alive: PublicSheep[]): boolean {
    const g = this.mind.cfg.bots.gun;
    if (self.grazing) return false;
    const dx = v.x - self.x;
    const dz = v.z - self.z;
    const off = Math.abs(wrapAngle(yawOf(dx, dz) - self.yaw - self.headYaw));
    if (off > ((g.fovDeg / 2) * Math.PI) / 180) return false;
    return !this.covered(self, v, alive);
  }

  /** Le vede il muso: di spalle gli occhiali non si vedono, a meno di averla lì accanto. */
  seesFace(self: PublicSheep, v: PublicSheep): boolean {
    const dx = self.x - v.x;
    const dz = self.z - v.z;
    return Math.hypot(dx, dz) < this.mind.cfg.bots.nearSenseRange || Math.abs(wrapAngle(yawOf(dx, dz) - v.yaw - v.headYaw)) < this.mind.cfg.shear.face;
  }

  /** Ferma perché non può muoversi: stretta tra le altre o contro il recinto. Non è un indizio. */
  hemmedIn(v: PublicSheep, alive: PublicSheep[]): boolean {
    const m = this.mind.cfg.bots.cues.hemmedDist;
    if (Math.abs(v.x) > this.mind.world.halfW - m || Math.abs(v.z) > this.mind.world.halfD - m) return true;
    return alive.filter((o) => o !== v && Math.hypot(o.x - v.x, o.z - v.z) < m).length >= 2;
  }

  /** Per quanto deve vedere la pistola prima di accorgersene: di più da lontano e ai livelli facili (s). */
  noticeTime(self: PublicSheep, v: PublicSheep): number {
    const g = this.mind.cfg.bots.gun;
    return (g.noticeBase + g.noticePerMeter * Math.hypot(v.x - self.x, v.z - self.z)) / this.mind.d.perception;
  }
}

import type { CueName } from '../bots/botBrain';
import type { Config } from '../config';
import { tr } from '../i18n';
import { panicSettled } from '../sim/behavior';
import { PanicTrack } from '../sim/panicTrack';
import { LateWatch } from '../sim/contagion';
import { SHORN } from '../sim/shear';
import { fleeContext, isolationContext, runContext, stareContext, walkContext, type Company } from '../sim/context';
import type { PanicKind } from '../sim/types';
import type { World } from '../sim/world';

/** Ciò che si può correggere mentre si gioca: gli indizi dei bot, visti da chi li dà. */
export type TellName = Exclude<CueName, 'revealed'> | 'shorn';

export const TELL_LABEL: Record<TellName, string> = {
  shorn: tr('No wool: your glasses show', 'Senza lana: si vedono gli occhiali'),
  shear: tr("You're shearing a sheep", 'Stai tosando una pecora'),
  carry: tr("You're carrying a sheep", 'Hai una pecora in braccio'),
  dance: tr("You're dancing", 'Stai ballando'),
  jump: tr("You're jumping", 'Stai saltando'),
  late: tr("You're still while the flock flees", 'Sei fermo mentre il gregge scappa'),
  nearShot: tr("You're where a shot came from", 'Sei dove hanno sparato'),
  wrongPanic: tr("You're running the wrong way", 'Corri dalla parte sbagliata'),
  calmRun: tr("You're running in a calm flock", 'Corri a gregge calmo'),
  isolated: tr("You're isolated", 'Sei isolato'),
  stare: tr("You're staring at the same sheep", 'Fissi la stessa pecora'),
  nonstop: tr("You've been walking too long", 'Cammini da troppo tempo'),
};

/** Da quanto dura un comportamento prima di dirlo (s): non deve accendersi per un attimo. */
const DELAY: Partial<Record<TellName, number>> = { isolated: 1, calmRun: 0.3, wrongPanic: 0.3 };
/** Una scritta accesa resta almeno così, per fare in tempo a leggerla (s). */
const MIN_SHOWN = 1.2;
/** Dove hanno sparato, con almeno tante altre pecore lì attorno non ci si fa notare. */
const CROWDED = 3;
/** Velocità media sopra cui il gregge sta scappando (m/s). */
const FLEEING = 1.2;

/** Sotto questo valore il contesto giustifica il comportamento: inutile avvisare. */
const matters = (context: number): boolean => context >= 0.5;

export interface Seen {
  id: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  alive: boolean;
}

export interface Self extends Seen {
  yaw: number;
  headYaw: number;
  grazing: boolean;
  jump: number;
  dance: number;
  toss: number;
  carrying: number;
  shear: number;
  shearing: number;
}

/**
 * Dice a chi gioca, mentre succede, cosa lo rende sospetto. Usa solo ciò che si vede a schermo e le soglie
 * dei bot, mai i ruoli né cosa pensano davvero gli altri: così vale anche online e non rivela niente.
 */
export class Suspicion {
  private panic: { kind: PanicKind; x: number; z: number; at: number } | null = null;
  private readonly track: PanicTrack;
  private readonly held = new Map<TellName, number>();
  private walkT = 0;
  private shotAt = -99;
  private shots: { x: number; z: number; at: number }[] = [];
  private company: Company | null = null;
  private drinkT = 0;
  private stareAt = -1;
  private stareT = 0;
  private shown: TellName | null = null;
  private shownT = 0;

  private readonly late: LateWatch;

  constructor(private readonly cfg: Config, private readonly world: World) {
    this.track = new PanicTrack(cfg);
    this.late = new LateWatch(cfg);
  }

  onPanic(kind: PanicKind, x: number, z: number, now: number, faint: boolean): void {
    this.track.hear(faint, now);
    if (faint) return;
    this.panic = { kind, x, z, at: now };
    this.late.heard(kind, x, z, now);
    if (kind !== 'shot') return;
    this.shotAt = now;
    this.shots = [...this.shots.filter((s) => now - s.at < this.cfg.bots.source.nearTime), { x, z, at: now }];
  }

  /** `quiet`: niente da dire (pistola in pugno, scontro tra soli agenti). */
  tick(dt: number, now: number, me: Self, flock: readonly Seen[], quiet: boolean): TellName | null {
    // In braccio a un altro, o appena lanciato, non è colpa sua.
    if (me.toss > 0) {
      this.company = { x: me.x, z: me.z, at: now };
      this.walkT = this.stareT = 0;
      quiet = true;
    }
    const active = quiet ? [] : this.cues(dt, now, me, flock);
    let next: TellName | null = null;
    for (const name of Object.keys(TELL_LABEL) as TellName[]) {
      const t = active.includes(name) ? (this.held.get(name) ?? 0) + dt : 0;
      this.held.set(name, t);
      if (next === null && t > (DELAY[name] ?? 0)) next = name;
    }
    this.shownT += dt;
    if (quiet) this.shown = null;
    else if (next !== this.shown && (next !== null || this.shownT >= MIN_SHOWN)) {
      this.shown = next;
      this.shownT = 0;
    }
    return this.shown;
  }

  /** Stesse condizioni di `BotBrain.sense`, contesto compreso: un test confronta i due. */
  private cues(dt: number, now: number, me: Self, flock: readonly Seen[]): TellName[] {
    const c = this.cfg.bots.cues;
    const out: TellName[] = [];
    const sp = Math.hypot(me.vx, me.vz);
    const p = this.panic;
    const since = p ? now - p.at : Infinity;
    const sinceFright = this.track.since(now);

    let nearest = Infinity;
    let mate: Seen | null = null;
    const near: Seen[] = [];
    let close = 0;
    let n = 0;
    let speed = 0;
    let mx = 0;
    let mz = 0;
    let ahead = -1;
    let best = Math.cos((c.stareAngleDeg * Math.PI) / 180);
    const hx = Math.sin(me.yaw + me.headYaw);
    const hz = Math.cos(me.yaw + me.headYaw);
    for (const o of flock) {
      if (o.id === me.id || !o.alive) continue;
      const d = Math.hypot(o.x - me.x, o.z - me.z);
      if (d < nearest) {
        nearest = d;
        mate = o;
      }
      if (d < c.hemmedDist) close++;
      const cos = (hx * (o.x - me.x) + hz * (o.z - me.z)) / (d || 1);
      if (d < c.stareRange && cos > best) {
        best = cos;
        ahead = o.id;
      }
      if (d > this.cfg.bots.viewRange) continue;
      n++;
      near.push(o);
      speed += Math.hypot(o.vx, o.vz);
      mx += o.vx;
      mz += o.vz;
    }

    if (me.shear >= SHORN) out.push('shorn');
    if (me.shearing >= 0) out.push('shear');
    if (me.carrying >= 0) out.push('carry');
    if (me.dance > 0) out.push('dance');
    if (me.jump > 0) out.push('jump');

    const overdue = this.late.overdue(now, me, flock) && !this.track.mixed(now);
    if (p && !this.track.mixed(now) && p.kind !== 'bark' && n > 0 && since > c.panicWindowStart && since < c.panicWindowEnd) {
      const { halfW, halfD } = this.world;
      const arrived = panicSettled(p.kind, p, me, this.world, this.cfg);
      const hemmed = close >= 2 || Math.abs(me.x) > halfW - c.hemmedDist || Math.abs(me.z) > halfD - c.hemmedDist;
      if (sp < c.stillSpeed) {
        if (overdue && !arrived && !hemmed && speed / n > FLEEING) out.push('late');
      } else if (!arrived && p.kind === 'thunder') {
        const mean = Math.hypot(mx, mz);
        if (mean / n > FLEEING && (me.vx * mx + me.vz * mz) / (sp * mean) < -0.17 && matters(fleeContext(me, this.world, this.cfg))) out.push('wrongPanic');
      } else if (p.kind !== 'thunder' && sp > c.towardShotSpeed) {
        const ox = p.x - me.x;
        const oz = p.z - me.z;
        const od = Math.hypot(ox, oz);
        if (od > 4 && (me.vx * ox + me.vz * oz) / (sp * od) > 0.8) out.push('wrongPanic');
      }
    }

    const calm = sinceFright > c.calmAfterPanic;
    const clipped = me.shear > 0 && me.shear < SHORN;
    if (calm && sp > c.runningSpeed && !clipped && matters(runContext(me, near, this.cfg))) out.push('calmRun');
    const { nearDist, nearTime } = this.cfg.bots.source;
    const source = this.shots.find((s) => now - s.at < nearTime && Math.hypot(s.x - me.x, s.z - me.z) < nearDist);
    if (source && near.filter((o) => Math.hypot(o.x - source.x, o.z - source.z) < nearDist).length < CROWDED) out.push('nearShot');
    const drinking = me.grazing && this.world.atTrough(me.x, me.z);
    this.drinkT = drinking ? this.drinkT + dt : Math.max(0, this.drinkT - dt / 4);
    const thirsty = drinking && this.drinkT < c.drinkGrace;
    if (nearest <= c.isolationDist) this.company = { x: me.x, z: me.z, at: now };
    else if (!thirsty && mate && (sinceFright > c.isolationAfterPanic || source) && matters(isolationContext(me, mate, this.company, now, this.cfg))) out.push('isolated');
    this.stareT = ahead >= 0 && ahead === this.stareAt && !me.grazing ? this.stareT + dt : 0;
    this.stareAt = ahead;
    if (this.stareT > c.stareTime && matters(stareContext(now - this.shotAt, this.cfg))) out.push('stare');
    this.walkT = calm && sp > c.walkingSpeed ? this.walkT + dt : 0;
    if (this.walkT > c.nonstopTime && matters(walkContext(me, mate, this.cfg))) out.push('nonstop');
    return out;
  }
}

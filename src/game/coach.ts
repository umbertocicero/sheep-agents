import type { BotBrain, CueName } from '../bots/botBrain';
import { tr } from '../i18n';
import { panicSettled } from '../sim/behavior';
import { LateWatch } from '../sim/contagion';
import { yawOf, wrapAngle } from '../sim/math';
import { PanicTrack } from '../sim/panicTrack';
import type { Simulation } from '../sim/simulation';
import type { PanicEvent, PanicKind } from '../sim/types';

export const PANIC_LABEL: Record<PanicKind, string> = {
  bark: tr('to the bark', "all'abbaio"),
  thunder: tr('to the thunder', 'al tuono'),
  shot: tr('to the gunshot', 'allo sparo'),
  bolt: tr('to the lightning', 'al fulmine'),
  rock: tr('to the boulder', 'al masso'),
};

export const CUE_LABEL: Record<CueName, string> = {
  revealed: tr('they saw you with shades and gun', 'ti hanno visto con occhiali e pistola'),
  late: tr('you reacted late to a panic', 'hai reagito in ritardo al panico'),
  wrongPanic: tr('you fled the wrong way', 'sei scappato nella direzione sbagliata'),
  calmRun: tr('you ran while the flock was calm', 'hai corso a gregge calmo'),
  stare: tr('you stared at someone too long', 'hai fissato qualcuno troppo a lungo'),
  isolated: tr('you were far from the flock', 'eri lontano dal gregge'),
  nonstop: tr('you walked too long without stopping', 'hai camminato troppo senza fermarti'),
  nearShot: tr('you were right where a shot came from', 'eri proprio dove avevano sparato'),
  jump: tr('they saw you jump, and only agents do that', 'ti hanno visto saltare, e lo fanno solo gli agenti'),
  dance: tr('they saw you dance, and only agents do that', 'ti hanno visto ballare, e lo fanno solo gli agenti'),
  carry: tr('they saw you pick up a sheep, and only agents do that', 'ti hanno visto prendere in braccio una pecora, e lo fanno solo gli agenti'),
  shear: tr('they saw you shear a sheep, and only agents do that', 'ti hanno visto tosare una pecora, e lo fanno solo gli agenti'),
};

export interface Mistake {
  text: string;
  at: number;
}

/** Descrizione di ogni comportamento durato `d` secondi. */
const EPISODE_TEXT = {
  calmRun: (d: number) => tr(`You ran while the flock was calm (${d.toFixed(1)} s)`, `Hai corso a gregge calmo (${d.toFixed(1)} s)`),
  stare: (d: number) => tr(`You stared at the same sheep for ${d.toFixed(1)} s`, `Hai fissato la stessa pecora per ${d.toFixed(1)} s`),
  isolated: (d: number) => tr(`You stayed away from the flock for ${d.toFixed(0)} s`, `Sei rimasto lontano dal gregge per ${d.toFixed(0)} s`),
  nonstop: (d: number) => tr(`You walked without stopping for ${d.toFixed(0)} s`, `Hai camminato senza fermarti per ${d.toFixed(0)} s`),
};

interface Episode {
  t: number;
  active: boolean;
  count: number;
  total: number;
}

const ep = (): Episode => ({ t: 0, active: false, count: 0, total: 0 });

/** Osserva il giocatore e annota i comportamenti che lo tradiscono. */
export class Coach {
  readonly mistakes: Mistake[] = [];
  private pending: { ev: PanicEvent; late: LateWatch; reacted: boolean }[] = [];
  private readonly track: PanicTrack;
  private calmRun = ep();
  private stare = ep();
  private stareTarget = -1;
  private isolated = ep();
  private nonstop = ep();
  aims = 0;

  constructor(private readonly sim: Simulation) {
    this.track = new PanicTrack(sim.cfg);
  }

  onPanic(ev: PanicEvent): void {
    this.track.hear(ev.faint, ev.start);
    if (ev.faint || ev.fromAgent === this.sim.playerId) return;
    const late = new LateWatch(this.sim.cfg);
    late.heard(ev.kind, ev.x, ev.z, ev.start);
    this.pending.push({ ev, late, reacted: false });
  }

  onDraw(): void {
    this.aims++;
  }

  tick(): void {
    const sim = this.sim;
    const p = sim.player;
    if (!p || !p.alive) return;
    // In braccio a un altro non dipende da lui.
    if (p.toss > 0) {
      this.pending = [];
      return;
    }
    const now = sim.time;
    const dt = sim.dt;
    const sp = Math.hypot(p.vx, p.vz);

    // Reazioni al panico
    for (const pr of this.pending) {
      if (pr.reacted) continue;
      const since = now - pr.ev.start;
      // Il ritardo si conta da quando il panico è arrivato fin lì.
      const delay = now - pr.late.reachedAt(now, p, sim.sheep);
      let ok = false;
      if (pr.ev.kind === 'bark') {
        let cx = 0;
        let cz = 0;
        let n = 0;
        for (const o of sim.sheep) {
          if (!o.alive || o === p) continue;
          if (Math.hypot(o.x - p.x, o.z - p.z) < 14) {
            cx += o.x;
            cz += o.z;
            n++;
          }
        }
        ok = sp > 0.8 || (n > 0 && Math.hypot(cx / n - p.x, cz / n - p.z) < 2.5);
      } else ok = sp > 2 || panicSettled(pr.ev.kind, pr.ev, p, sim.world, sim.cfg);
      if (ok) {
        pr.reacted = true;
        if (delay > 1.3) this.add(`${tr('You reacted late', 'Hai reagito tardi')} ${PANIC_LABEL[pr.ev.kind]} (${delay.toFixed(1)} s)`);
      } else if (since > Math.min(6, pr.ev.end - pr.ev.start)) {
        pr.reacted = true;
        this.add(`${tr("You didn't react", 'Non hai reagito')} ${PANIC_LABEL[pr.ev.kind]}`);
      }
    }
    this.pending = this.pending.filter((x) => !x.reacted);

    const calm = this.track.since(now) > 9;
    this.episode(this.calmRun, calm && sp > 3.2, dt, 0.6, EPISODE_TEXT.calmRun);

    // Sguardo fisso
    const hy = p.yaw + p.headYaw;
    let target = -1;
    let best = Math.cos((12 * Math.PI) / 180);
    for (const o of sim.sheep) {
      if (o === p || !o.alive) continue;
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 16 || d < 0.1) continue;
      const c = Math.cos(wrapAngle(yawOf(dx, dz) - hy));
      if (c > best) {
        best = c;
        target = o.id;
      }
    }
    if (target !== this.stareTarget) {
      this.episode(this.stare, false, dt, 2.5, () => '');
      this.stareTarget = target;
    }
    this.episode(this.stare, target >= 0 && !p.grazing, dt, 2.5, EPISODE_TEXT.stare);

    let nearest = Infinity;
    for (const o of sim.sheep) {
      if (o === p || !o.alive) continue;
      nearest = Math.min(nearest, Math.hypot(o.x - p.x, o.z - p.z));
    }
    this.episode(this.isolated, nearest > 7.5, dt, 4, EPISODE_TEXT.isolated);
    this.episode(this.nonstop, sp > 0.5 && calm, dt, 9, EPISODE_TEXT.nonstop);
  }

  private episode(e: Episode, cond: boolean, dt: number, min: number, msg: (d: number) => string): void {
    if (cond) {
      e.t += dt;
      e.active = true;
    } else if (e.active) {
      if (e.t >= min) {
        e.count++;
        e.total += e.t;
        const m = msg(e.t);
        if (m) this.add(m);
      }
      e.t = 0;
      e.active = false;
    }
  }

  private add(text: string): void {
    this.mistakes.push({ text, at: this.sim.time });
  }

  /** Chiude gli episodi aperti a fine partita. */
  finish(): void {
    for (const [e, min, msg] of [
      [this.calmRun, 0.6, EPISODE_TEXT.calmRun],
      [this.stare, 2.5, EPISODE_TEXT.stare],
      [this.isolated, 4, EPISODE_TEXT.isolated],
      [this.nonstop, 9, EPISODE_TEXT.nonstop],
    ] as [Episode, number, (d: number) => string][]) {
      this.episode(e, false, 0, min, msg);
    }
  }

  /** Cosa pensavano i bot del giocatore. */
  botOpinions(bots: BotBrain[]): { max: number; topCue: CueName | null; watchers: number } {
    const id = this.sim.playerId;
    let max = 0;
    let watchers = 0;
    const totals: Partial<Record<CueName, number>> = {};
    for (const b of bots) {
      const r = b.opinionOf(id);
      if (!r) continue;
      max = Math.max(max, r.value);
      if (r.value > 25) watchers++;
      for (const [k, v] of Object.entries(r.cues) as [CueName, number][]) totals[k] = (totals[k] ?? 0) + v;
    }
    let topCue: CueName | null = null;
    let topV = 5;
    for (const [k, v] of Object.entries(totals) as [CueName, number][]) {
      if (v > topV) {
        topV = v;
        topCue = k;
      }
    }
    return { max, topCue, watchers };
  }
}

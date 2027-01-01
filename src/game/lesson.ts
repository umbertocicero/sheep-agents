import type { Config } from '../config';
import { tr } from '../i18n';
import { grabTarget, landingSpot } from '../sim/carry';
import { wrapAngle, yawOf, type Vec2 } from '../sim/math';
import type { GameMode } from '../sim/modes/gameMode';
import type { Sheep, Simulation } from '../sim/simulation';
import { emptyCommand, type Command, type MatchResult, type PanicEvent, type SimEvent } from '../sim/types';

/** Ciò che la prova insegna un po' alla volta: finché non tocca a loro, questi comandi non ci sono. */
export type Skill = 'graze' | 'run' | 'shear' | 'grab' | 'aim';
export const SKILLS: readonly Skill[] = ['graze', 'run', 'shear', 'grab', 'aim'];

type StepId = 'blend' | 'panic' | 'spot' | 'shear' | 'wolves' | 'struggle' | 'shoot' | 'escape';

interface Step {
  id: StepId;
  allow: readonly Skill[];
  done: string;
}

const STEPS: readonly Step[] = [
  { id: 'blend', allow: ['graze'], done: tr('You look just like them', 'Sembri una di loro') },
  { id: 'panic', allow: ['graze', 'run'], done: tr('Nobody noticed you', 'Nessuno ti ha notato') },
  { id: 'spot', allow: ['graze', 'run'], done: tr('Very suspicious…', 'Molto sospetta…') },
  { id: 'shear', allow: ['graze', 'run', 'shear'], done: tr("Glasses! It's a spy", 'Ha gli occhiali: è una spia') },
  { id: 'wolves', allow: ['graze', 'run', 'grab'], done: tr('One spy less', 'Una spia in meno') },
  // Senza correre: la spia deve riuscire a prenderlo.
  { id: 'struggle', allow: ['graze'], done: tr('Free!', 'Libero!') },
  { id: 'shoot', allow: ['graze', 'run', 'aim'], done: tr('Got it!', 'Presa!') },
  { id: 'escape', allow: ['graze', 'run', 'aim'], done: tr('Perfect crime', 'Delitto perfetto') },
];

/** Quanto resta il «fatto!» prima del prossimo obiettivo (s). */
const PRAISE = 1.5;
/** Quanto grande è il cerchio da raggiungere, e quanto si deve brucare (m, s). */
const RING = 1.7;
const GRAZE = 2;
/** Attesa prima dello sparo e quanto dura la fuga del gregge (s): meno che in partita. */
const QUIET = 1.2;
const FRIGHT = 3.5;
/** Quanto si deve correre con gli altri, entro quanto, e la calma prima di riprovare (s). */
const FLED = 1;
const TOO_LATE = 6;
const CALM_DOWN = 4;
/** Da qui una sospetta è raggiunta (m). Se non la si trova, dopo un po' la freccia la indica (s). */
const FOUND = 3.5;
const HELP = 10;
/** La sospetta si mette più o meno a questa distanza da chi gioca, e a questa dal recinto (m). */
const STAGE = 9;
const FROM_FENCE = 4;
/** Le spie della prova si accorgono di chi gioca al massimo tante volte: poi lasciano fare. */
const WARY = 2;
/** La pistola deve restare in vista tanto così prima che la spia la noti (s). */
const NOTICE = 0.5;
/** La spia a cui sparare bruca e si guarda attorno a turno (s). */
const HEAD_DOWN = 5;
const HEAD_UP = 2;
/** Quanto lontano si mette per farsi sparare (m). */
const RANGE = 7;
/** Dopo quanto si sposta se un oggetto la copre (s). */
const HIDDEN = 1.5;

/** Il pascolo della prova: nessuna fine, nessun temporale, le spie arrivano quando servono. */
export class LessonMode implements GameMode {
  readonly id = 'lesson';
  readonly name = 'Prova pratica';
  duration = Infinity;

  assignRoles(sim: Simulation): void {
    // Chi gioca parte dal bordo del gregge, così ha da entrarci.
    const c = sim.world.flockStart;
    const far = [...sim.sheep].sort((a, b) => Math.hypot(b.x - c.x, b.z - c.z) - Math.hypot(a.x - c.x, a.z - c.z))[0];
    sim.makeAgent(far.id, 'player');
  }

  evaluate(): MatchResult | null {
    return null;
  }
}

/** Una spia della prova: fa ciò che l'obiettivo richiede, non è un bot. */
class Actor {
  private goal: (Vec2 & { run: boolean; until: number }) | null = null;
  graze = false;
  jump = false;
  grab = false;
  look: number;

  constructor(readonly sheep: Sheep, private readonly sim: Simulation) {
    this.look = sheep.yaw;
  }

  get busy(): boolean {
    return this.goal !== null;
  }

  go(to: Vec2, run = true, secs = 6): void {
    this.goal = { x: to.x, z: to.z, run, until: this.sim.time + secs };
  }

  halt(): void {
    this.goal = null;
  }

  command(): Command {
    const { sheep: s, sim } = this;
    const cmd = emptyCommand(s.id, this.look);
    if (!s.alive || s.toss > 0) return cmd;
    const g = this.goal;
    if (g) {
      const d = Math.hypot(g.x - s.x, g.z - s.z);
      if (d < 0.7 || sim.time > g.until) this.goal = null;
      else {
        const [vx, vz] = sim.world.avoid(s.x, s.z, (g.x - s.x) / d, (g.z - s.z) / d, g.x, g.z);
        const v = Math.hypot(vx, vz) || 1;
        cmd.moveX = vx / v;
        cmd.moveZ = vz / v;
        cmd.run = g.run;
        this.look = yawOf(vx, vz);
      }
    }
    cmd.lookYaw = this.look;
    cmd.graze = this.graze && !this.goal;
    cmd.jump = this.jump;
    cmd.grab = this.grab;
    this.jump = this.grab = false;
    return cmd;
  }
}

/** Ciò che si mostra a chi gioca. */
export interface LessonView {
  /** Obiettivo in corso, da 0. */
  step: number;
  total: number;
  text: string;
  /** Appena riuscito: il testo è un complimento. */
  ok: boolean;
  /** Il pulsante da premere adesso, o `walk` per il joystick. */
  teach: Skill | 'fire' | 'walk' | null;
  allow: readonly Skill[];
  /** Cerchio a terra da raggiungere. */
  ring: Vec2 | null;
  /** La pecora con la freccia sopra. */
  mark: number | null;
}

/**
 * La prova pratica: otto piccoli obiettivi in un pascolo senza pericoli, circa un minuto in tutto.
 * Chi sbaglia riprova, nessuno viene eliminato. Solo logica: la pagina la mostra `lessonCard.ts`.
 */
export class Lesson {
  private index = 0;
  /** Secondi nell'obiettivo, e nella sua parte in corso. */
  private t = 0;
  private part = 0;
  private partT = 0;
  private count = 0;
  private praise = 0;
  /** Cos'è andato storto, finché non si riprova. */
  private oops = '';
  private oopsT = 0;
  private wary = WARY;
  private hiddenT = 0;
  private actor: Actor | null = null;
  private stage: Vec2 = { x: 0, z: 0 };
  private along: Vec2 = { x: 1, z: 0 };
  private ring: Vec2 | null = null;
  private shotFrom: Vec2 = { x: 0, z: 0 };
  finished = false;
  /** Uno spavento fatto partire dalla prova: va fatto sentire. */
  onPanic: ((ev: PanicEvent) => void) | null = null;

  private readonly cfg: Config;

  /** `pc`: si gioca con tastiera e mouse, adesso. */
  constructor(private readonly sim: Simulation, private readonly pc: () => boolean = () => false) {
    this.cfg = sim.cfg;
    // Per liberarsi bastano meno tocchi che in partita, anche lenti.
    Object.assign(this.cfg.carry, { escapeTaps: 12, escapeDecay: 0.02 });
    const p = this.me;
    const c = sim.world.flockStart;
    const d = Math.hypot(c.x - p.x, c.z - p.z) || 1;
    const k = Math.min(5, d) / d;
    this.ring = sim.world.clampInside(p.x + (c.x - p.x) * k, p.z + (c.z - p.z) * k, 2);
    for (let i = 0; i < 3 && sim.world.resolveCircle(this.ring, 1); i++);
    // All'inizio il cerchio sta davanti.
    p.yaw = p.pyaw = p.agent!.lookYaw = yawOf(this.ring.x - p.x, this.ring.z - p.z);
  }

  private get me(): Sheep {
    return this.sim.player!;
  }

  private get step(): Step {
    return STEPS[this.index];
  }

  can(skill: Skill): boolean {
    return this.step.allow.includes(skill);
  }

  /** Toglie dal comando ciò che non è ancora stato insegnato. */
  gate(cmd: Command): Command {
    const aim = this.can('aim');
    return {
      ...cmd, jump: false, dance: false, bleat: false,
      run: cmd.run && this.can('run'), shear: cmd.shear && this.can('shear'), grab: cmd.grab && this.can('grab'),
      aim: cmd.aim && aim, fire: cmd.fire && aim,
    };
  }

  /** I comandi delle spie della prova per questo passo. */
  commands(): Command[] {
    return this.actor ? [this.actor.command()] : [];
  }

  view(): LessonView {
    const ok = this.praise > 0 || this.finished;
    const marked = this.actor && this.step.id !== 'escape' && !(this.step.id === 'spot' && this.t < HELP && !ok);
    return {
      step: this.index, total: STEPS.length, ok,
      text: ok ? this.step.done : this.oops || this.text(),
      teach: ok ? null : this.teach(), allow: this.step.allow,
      ring: !ok && this.step.id === 'blend' ? this.ring : null,
      mark: marked && this.actor!.sheep.alive ? this.actor!.sheep.id : null,
    };
  }

  private text(): string {
    const pc = this.pc();
    switch (this.step.id) {
      case 'blend':
        if (this.part === 1) return tr('Now GRAZE like the others', 'Ora BRUCA come le altre');
        return pc ? tr('WASD: walk into the circle', 'WASD: cammina fino al cerchio') : tr('Use the joystick: walk into the circle', 'Muovi il joystick: entra nel cerchio');
      case 'panic':
        if (this.part === 0) return tr('Stay with the flock…', 'Resta con il gregge…');
        return pc ? tr('A gunshot! Run with the flock: hold Shift', 'Uno sparo! Scappa con il gregge: tieni Shift') : tr('A gunshot! Tap RUN and flee with them', 'Uno sparo! Tocca CORRI e scappa con loro');
      case 'spot':
        return tr('One sheep runs and jumps for no reason: get close', 'Una pecora corre e salta senza motivo: avvicinati');
      case 'shear':
        if (this.me.shearing >= 0) return tr('Stay still…', 'Stai fermo…');
        return tr('Get behind it and SHEAR it', 'Arrivale alle spalle e TOSALA');
      case 'wolves':
        if (this.me.carrying >= 0) return tr('Look over the fence: red circle, THROW!', 'Guarda oltre il recinto: cerchio rosso, LANCIA!');
        return tr('GRAB it: wolves wait outside the fence', 'PRENDILA: fuori dal recinto ci sono i lupi');
      case 'struggle':
        if (this.me.heldBy >= 0) return pc ? tr('It got you! Break free', 'Ti ha preso! Divincolati') : tr('It got you! Tap FREE, fast', 'Ti ha preso! Tocca LIBERATI, veloce');
        return tr('Look out: another spy is after you', "Attento: un'altra spia ti ha puntato");
      case 'shoot':
        if (pc) return tr('Wait for its head to go down, then aim and click', 'Aspetta che abbassi la testa, poi mira e clicca');
        return this.me.agent!.aimT > 0 ? tr('Drag to aim, then SHOOT', 'Trascina per mirare, poi SPARA') : tr('When its head is down, AIM at it', 'Quando abbassa la testa, MIRA');
      case 'escape':
        return tr('Everyone heard it: flee with the flock!', 'Hanno sentito tutti: scappa con il gregge!');
    }
  }

  private teach(): LessonView['teach'] {
    const { me } = this;
    switch (this.step.id) {
      case 'blend':
        if (this.part === 0) return 'walk';
        return me.grazing ? null : 'graze';
      case 'panic':
        return this.part === 1 ? 'run' : null;
      case 'shear':
        return me.shearing < 0 ? 'shear' : null;
      case 'wolves':
        return 'grab';
      case 'shoot':
        return this.pc() || me.agent!.aimT > 0 ? 'fire' : 'aim';
      case 'escape':
        return 'run';
      default:
        return null;
    }
  }

  /** Da chiamare dopo ogni passo della simulazione, con ciò che è successo. */
  tick(events: readonly SimEvent[]): void {
    if (this.finished) return;
    const { dt } = this.sim;
    this.oopsT -= dt;
    if (this.oopsT <= 0) this.oops = '';
    if (this.praise > 0) {
      this.praise -= dt;
      if (this.praise <= 0) this.next();
      return;
    }
    this.t += dt;
    this.partT += dt;
    this[this.step.id](events, dt);
  }

  private succeed(): void {
    this.praise = PRAISE;
    this.oops = '';
  }

  private next(): void {
    if (this.index === STEPS.length - 1) {
      this.finished = true;
      return;
    }
    this.index++;
    this.t = 0;
    this.turnTo(0);
    this.wary = WARY;
    if (this.step.id === 'spot') this.setStage();
    if (this.step.id === 'shear') {
      // Si allontana di un passo e si rimette a brucare, di spalle.
      this.actor!.go(this.away(2.5), false, 2.5);
      this.actor!.graze = true;
    }
    if (this.step.id === 'struggle') {
      // Arriva da un po' lontano, così si fa in tempo a vederla.
      this.actor = this.cast((s) => Math.abs(Math.hypot(s.x - this.me.x, s.z - this.me.z) - STAGE));
    }
    if (this.step.id === 'shoot') this.actor!.go(this.range());
  }

  private turnTo(part: number): void {
    this.part = part;
    this.partT = 0;
    this.count = 0;
  }

  private fail(msg: string): void {
    this.oops = msg;
    this.oopsT = 3;
  }

  // ------------------------------------------------------------- obiettivi

  private blend(_: readonly SimEvent[], dt: number): void {
    const { me, ring } = this;
    const d = Math.hypot(me.x - ring!.x, me.z - ring!.z);
    if (this.part === 0) {
      if (d < RING) this.turnTo(1);
      return;
    }
    if (d > RING * 2.5) this.turnTo(0);
    else if (me.grazing && (this.count += dt) >= GRAZE) this.succeed();
  }

  private panic(_: readonly SimEvent[], dt: number): void {
    const { me, sim } = this;
    if (this.part === 0) {
      if (this.partT < (this.t > QUIET + 1 ? CALM_DOWN : QUIET)) return;
      // Da fuori, dalla parte di chi gioca: scappando si passa in mezzo al gregge.
      const c = this.center();
      const d = Math.hypot(me.x - c.x, me.z - c.z) || 1;
      const [ux, uz] = [(me.x - c.x) / d, (me.z - c.z) / d];
      const out = sim.world.edge(me.x, me.z, ux, uz) + 6;
      this.shotFrom = { x: me.x + ux * out, z: me.z + uz * out };
      const ev = sim.triggerPanic('shot', this.shotFrom.x, this.shotFrom.z);
      ev.end = sim.time + FRIGHT;
      this.onPanic?.(ev);
      this.turnTo(1);
      return;
    }
    const sp = Math.hypot(me.vx, me.vz);
    const ox = me.x - this.shotFrom.x;
    const oz = me.z - this.shotFrom.z;
    // Di lato va bene: lungo il recinto il gregge fa lo stesso. Solo incontro allo sparo no.
    if (sp > 2 && (me.vx * ox + me.vz * oz) / (sp * Math.hypot(ox, oz)) > -0.5) this.count += dt;
    if (this.count >= FLED) this.succeed();
    else if (this.partT > TOO_LATE) {
      this.fail(tr('Everyone ran but you: they would spot you. Again!', 'Scappavano tutti tranne te: ti scoprirebbero. Riprova!'));
      this.turnTo(0);
    }
  }

  private spot(): void {
    const a = this.actor!;
    const s = a.sheep;
    // Avanti e indietro lungo il recinto, e a ogni sosta un salto: lo fanno solo le spie.
    if (!a.busy) {
      if (this.partT > 1.1) {
        this.count = this.count === 1 ? -1 : 1;
        this.partT = 0;
        a.go(this.free({ x: this.stage.x + this.along.x * 2.5 * this.count, z: this.stage.z + this.along.z * 2.5 * this.count }), true, 3);
      } else if (this.partT > 0.4 && s.jump === 0 && this.part === 0) {
        this.part = 1;
        a.jump = true;
      }
    } else {
      this.part = 0;
      this.partT = 0;
    }
    if (Math.hypot(s.x - this.me.x, s.z - this.me.z) < FOUND) {
      a.halt();
      this.succeed();
    }
  }

  private shear(events: readonly SimEvent[]): void {
    const a = this.actor!;
    for (const e of events) {
      if (e.type === 'shorn' && e.id === a.sheep.id) return this.succeed();
      if (e.type === 'alarm' && e.id === a.sheep.id && this.wary > 0) {
        this.wary--;
        this.fail(tr('It saw you! Come from behind', 'Ti ha visto! Arrivale da dietro'));
        a.go(this.away(4));
      }
    }
  }

  private wolves(events: readonly SimEvent[]): void {
    const a = this.actor!;
    a.graze = true;
    for (const e of events) {
      if (e.type === 'eliminated' && e.id === a.sheep.id) return this.succeed();
      if (e.type === 'thud' && e.id === a.sheep.id && !a.sheep.prey) this.fail(tr('Too short! Closer to the fence', 'Troppo corto! Più vicino al recinto'));
    }
  }

  private struggle(events: readonly SimEvent[]): void {
    const { me, sim } = this;
    const a = this.actor!;
    const s = a.sheep;
    if (events.some((e) => e.type === 'throw' && e.id === me.id && e.escaped)) return this.succeed();
    if (me.heldBy >= 0 || me.toss > 0 || this.t < 1) return;
    a.go(me, true, 1);
    const yaw = yawOf(me.x - s.x, me.z - s.z);
    if (grabTarget(s, yaw, sim.sheep, this.cfg) !== me.id) return;
    a.halt();
    a.look = yaw;
    a.grab = true;
  }

  private shoot(events: readonly SimEvent[], dt: number): void {
    const { me, sim } = this;
    const a = this.actor!;
    const s = a.sheep;
    for (const e of events) {
      if (e.type === 'eliminated' && e.id === s.id) return this.succeed();
      // Mancata: si sposta e si ricomincia.
      if (e.type === 'shot' && e.id === me.id && e.hitId !== s.id) a.go(this.range());
    }
    if (a.busy) {
      this.partT = this.count = this.hiddenT = 0;
      return;
    }
    // Finita dietro un oggetto non la si può colpire: si mette dove la si vede.
    const clear = sim.world.rayBlock(s.x, s.z, me.x, me.z) >= 0.999;
    this.hiddenT = clear ? 0 : this.hiddenT + dt;
    if (this.hiddenT > HIDDEN) {
      a.go(this.range());
      return;
    }
    // Testa bassa, poi uno sguardo attorno, da una parte e dall'altra.
    const turn = this.partT % (HEAD_DOWN + HEAD_UP);
    a.graze = turn < HEAD_DOWN;
    const gx = me.x - s.x;
    const gz = me.z - s.z;
    const fov = ((this.cfg.bots.gun.fovDeg / 2) * Math.PI) / 180;
    const sees = !s.grazing && Math.abs(wrapAngle(yawOf(gx, gz) - s.yaw - s.headYaw)) < fov && clear;
    this.count = me.agent!.aimT > 0 && sees ? this.count + dt : 0;
    if (this.count < NOTICE || this.wary <= 0) return;
    this.wary--;
    this.fail(tr('It saw your gun! Wait for the right moment', 'Ha visto la pistola! Aspetta il momento giusto'));
    a.go(this.range());
  }

  private escape(_: readonly SimEvent[], dt: number): void {
    if (Math.hypot(this.me.vx, this.me.vz) > 2) this.count += dt;
    if (this.count >= FLED) this.succeed();
  }

  // ---------------------------------------------------------------- scena

  /** Trasforma in spia la pecora vera con il punteggio più basso. */
  private cast(score: (s: Sheep) => number): Actor {
    const { sim } = this;
    const pool = sim.sheep.filter((s) => s.alive && !s.agent && s.toss === 0 && s.shear === 0);
    const s = pool.reduce((a, b) => (score(b) < score(a) ? b : a));
    sim.makeAgent(s.id, 'bot');
    s.inPanic = false;
    s.grazing = false;
    return new Actor(s, sim);
  }

  /** Sceglie un tratto di recinto oltre il quale si può lanciare, non lontano da chi gioca, e ci manda la sospetta. */
  private setStage(): void {
    const { me, sim: { world } } = this;
    let best = Infinity;
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const long = nx ? world.halfD : world.halfW;
      for (let k = -long + 6; k <= long - 6; k += 1.5) {
        const at = nx ? { x: nx * (world.halfW - FROM_FENCE), z: k } : { x: k, z: nz * (world.halfD - FROM_FENCE) };
        const open = [-2.5, 0, 2.5].every((o) => {
          const p = { x: at.x + (nx ? 0 : o), z: at.z + (nx ? o : 0) };
          return !world.resolveCircle({ ...p }, 1) && landingSpot(p, yawOf(nx, nz), 0, world, this.cfg).out;
        });
        const d = Math.abs(Math.hypot(at.x - me.x, at.z - me.z) - STAGE);
        if (!open || d >= best) continue;
        best = d;
        this.stage = at;
        this.along = nx ? { x: 0, z: 1 } : { x: 1, z: 0 };
      }
    }
    this.actor = this.cast((s) => Math.hypot(s.x - this.stage.x, s.z - this.stage.z));
    this.actor.go(this.stage);
  }

  /** Il posto libero più vicino. */
  private free(at: Vec2): Vec2 {
    const { world } = this.sim;
    const p = world.clampInside(at.x, at.z, 1.5);
    for (let i = 0; i < 3 && world.resolveCircle(p, 0.9); i++);
    return p;
  }

  /** Dove va la spia per allontanarsi di `far` metri da chi gioca, senza finire in un angolo. */
  private away(far: number): Vec2 {
    const { me } = this;
    const s = this.actor!.sheep;
    const back = yawOf(s.x - me.x, s.z - me.z);
    let best: Vec2 = { x: s.x, z: s.z };
    let score = -Infinity;
    for (let i = 0; i < 12; i++) {
      const off = ((i - 6) * Math.PI) / 6;
      const p = this.free({ x: s.x + Math.sin(back + off) * far, z: s.z + Math.cos(back + off) * far });
      const v = Math.min(Math.hypot(p.x - me.x, p.z - me.z), Math.hypot(s.x - me.x, s.z - me.z) + far) - Math.abs(off) * 0.3;
      if (v <= score) continue;
      score = v;
      best = p;
    }
    return best;
  }

  /** Dove si mette la spia a cui sparare: a tiro, senza oggetti in mezzo e con meno pecore possibile sulla linea. */
  private range(): Vec2 {
    const { me, sim: { world, sheep } } = this;
    const s = this.actor!.sheep;
    let best: Vec2 = this.away(5);
    let score = Infinity;
    for (let i = 0; i < 24; i++) {
      const yaw = (i * Math.PI) / 12;
      const [ux, uz] = [Math.sin(yaw), Math.cos(yaw)];
      const p = this.free({ x: me.x + ux * RANGE, z: me.z + uz * RANGE });
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (d < RANGE * 0.7 || [-0.9, 0, 0.9].some((o) => world.rayBlock(me.x + uz * o, me.z - ux * o, p.x, p.z) < 0.999)) continue;
      const between = sheep.filter((o) => {
        if (!o.alive || o === s || o === me) return false;
        const k = (o.x - me.x) * ux + (o.z - me.z) * uz;
        return k > 0 && k < d + 1 && Math.abs((o.x - me.x) * uz - (o.z - me.z) * ux) < 1.2;
      }).length;
      const far = Math.hypot(p.x - s.x, p.z - s.z);
      // Mai proprio dov'è già: dopo un errore deve spostarsi.
      const v = between * 4 + far * 0.4 + (far < 3 ? 20 : 0);
      if (v >= score) continue;
      score = v;
      best = p;
    }
    return best;
  }

  private center(): Vec2 {
    const flock = this.sim.sheep.filter((s) => s.alive && s !== this.me);
    return { x: flock.reduce((a, s) => a + s.x, 0) / flock.length, z: flock.reduce((a, s) => a + s.z, 0) / flock.length };
  }
}

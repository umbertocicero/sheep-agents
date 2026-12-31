import * as Math from './exactMath';
import { cloneConfig, type Config } from '../config';
import { FLYING, HELD, TUMBLING, aloftHeight, flightTime, grabTarget, heldAt, isAloft, landingSpot, settle, type Landing } from './carry';
import { CalmBrain, keepsFleeing, newPanicMemory, panicDesire, type NeighborLike, type PanicMemory } from './behavior';
import { alarms, followHeading } from './contagion';
import { Director } from './director';
import { DOG_ID, DOG_SHAPE, Dog } from './dog';
import { dancePhase, stepDance, type Dancer } from './dance';
import { REGROWN, SHORN, inSight, shearTarget } from './shear';
import { isJumping, jumpPhase, newJump, stepJump, type Jumper } from './jump';
import { approach, approachAngle, clamp, turnsWithMotion, wrapAngle, yawOf, type Vec2 } from './math';
import type { GameMode } from './modes/gameMode';
import { Rng, deriveSeed } from './rng';
import { shotOrigin, traceShot, type ShotOrigin } from './shot';
import {
  emptyCommand,
  type BotView, type Command, type Deadline, type HeardSound, type MatchResult, type PanicEvent, type PanicKind,
  type PublicSheep, type Role, type SimEvent,
} from './types';
import { World } from './world';

export interface AgentState {
  aimT: number;
  aiming: boolean;
  revealedUntil: number;
  kills: number;
  /** Gli agenti che ha eliminato, in ordine. */
  victims: number[];
  innocentHits: number;
  /** Pecore vere date ai lupi. */
  fed: number;
  lastFireAt: number;
  shotsFired: number;
  lookYaw: number;
  lookPitch: number;
  /** Prima di quest'ora non può prendere un'altra pecora. */
  grabReadyAt: number;
  /** LANCIA premuto verso i lupi prima del tempo: parte da solo appena si può. */
  throwWaits: boolean;
  /** La pecora appena lanciata, o -1: finché non si rialza chi l'ha lanciata non spara, così ripartono alla pari. */
  thrown: number;
}

export interface Sheep extends Jumper, Dancer {
  id: number;
  role: Role;
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Posizione all'inizio del tick (per interpolazione e velocità). */
  px: number;
  pz: number;
  pyaw: number;
  yaw: number;
  headYaw: number;
  headPitch: number;
  targetHeadYaw: number;
  targetHeadPitch: number;
  dvx: number;
  dvz: number;
  accel: number;
  alive: boolean;
  deathTime: number;
  killedBy: number;
  /** Uccisa da un fulmine o da un masso. */
  scorched: boolean;
  grazing: boolean;
  bleatUntil: number;
  /** Vuole saltare in questo tick (solo agenti). */
  wantsJump: boolean;
  /** Fase del salto da disegnare, a fine e a inizio tick. */
  jump: number;
  pjump: number;
  /** Fase del balletto da disegnare, a fine e a inizio tick. */
  dance: number;
  pdance: number;
  /** In braccio, in volo o a terra che rotola, a fine e a inizio tick (vedi `carry.ts`). */
  toss: number;
  ptoss: number;
  heldBy: number;
  carrying: number;
  /** Volo in corso: da dove a dove e quanto dura (s). `out`: oltre il recinto. */
  flight: { x: number; z: number; toX: number; toZ: number; time: number; out: boolean } | null;
  /** Da quanto è in braccio (s), quanto manca a divincolarsi (0..1) e ultimo tocco. */
  heldFor: number;
  freed: number;
  tapAt: number;
  /** Oltre il recinto: quando i lupi la prendono, e chi ce l'ha buttata. */
  prey: { at: number; by: number } | null;
  thrownBy: number;
  /** Lana (vedi `shear.ts`), chi sta tosando e da quando, chi la sta tosando e se se n'è accorta. */
  shear: number;
  shearing: number;
  shearFrom: number;
  shearedBy: number;
  alarmed: boolean;
  /** Pecora vera che scappa da chi la tosa. */
  bolt: { x: number; z: number; from: number; until: number } | null;
  /** Ha sentito tosare lì vicino: alza la testa a guardare. */
  curious: { x: number; z: number; from: number; until: number } | null;
  // Pecore normali (`brain` anche per l'agente di chi è scollegato: vedi `autopilot`)
  brain: CalmBrain | null;
  dumb: boolean;
  /** Spavento che sta seguendo: può non essere l'ultimo, se quello non l'ha ancora raggiunta. */
  panicEv: PanicEvent | null;
  /** Quando ha cominciato a seguirlo. */
  panicFrom: number;
  /** Spavento che l'ha raggiunta e a cui sta per reagire. `heading`: dove correvano le vicine che imita. */
  panicNext: { ev: PanicEvent; at: number; heading: Vec2 | null } | null;
  /** Ignora l'ultimo spavento (solo pecore tonte). */
  panicIgnore: boolean;
  /** Se nessuna vicina corre, a quest'ora reagisce comunque all'ultimo spavento. */
  panicAloneAt: number;
  /** Prima di quest'ora non reagisce all'ultimo spavento: le tonte sono lente. */
  panicNotBefore: number;
  /** In un falso allarme alza la testa e guarda, senza scappare. */
  panicLook: boolean;
  panicTail: number;
  panicMem: PanicMemory;
  inPanic: boolean;
  stuckT: number;
  wiggleUntil: number;
  wiggleSign: number;
  // Agenti
  agent: AgentState | null;
}

export interface SimOptions {
  seed: number;
  mode: GameMode;
  config?: Config;
  /** Disattiva gli eventi casuali (test). */
  scheduledEvents?: boolean;
  /** Secondi di posizioni passate da conservare per compensare la latenza (online). */
  historySeconds?: number;
}

export interface ReactionRoll {
  ignore: boolean;
  delay: number;
}

/** Una pecora tonta reagisce tardi a uno spavento, o per niente. */
export function rollDumb(rng: Rng, cfg: Config): ReactionRoll {
  const p = cfg.panic;
  if (rng.chance(p.dumbIgnoreChance)) return { ignore: true, delay: Infinity };
  return { ignore: false, delay: rng.range(p.dumbDelayMin, p.dumbDelayMax) };
}

export class Simulation {
  readonly cfg: Config;
  readonly rng: Rng;
  readonly world: World;
  readonly mode: GameMode;
  readonly seed: number;
  readonly dt: number;
  tick = 0;
  time = 0;
  sheep: Sheep[] = [];
  readonly dog: Dog;
  panic: PanicEvent | null = null;
  panicHistory: PanicEvent[] = [];
  private readonly director: Director;
  scheduledEvents: boolean;
  /** Deciso all'inizio della partita. Chi gioca lo scopre solo a tempo scaduto. */
  deadline: Deadline;
  result: MatchResult | null = null;
  playerId = -1;
  agentIds: number[] = [];
  private panicSerial = 0;
  private events: SimEvent[] = [];
  /** Posizioni [x, z, altezza, x, z, altezza…] a fine tick, dalla più vecchia. In coda c'è il cane. */
  private history: Float32Array[] = [];
  private readonly historyTicks: number;
  private sounds: (HeardSound & { source: number | null })[] = [];
  private prevSounds: (HeardSound & { source: number | null })[] = [];

  constructor(opts: SimOptions) {
    this.cfg = opts.config ?? cloneConfig();
    this.seed = opts.seed >>> 0;
    this.rng = new Rng(this.seed);
    this.world = new World(this.cfg);
    this.mode = opts.mode;
    this.dt = 1 / this.cfg.sim.tickRate;
    this.historyTicks = Math.ceil((opts.historySeconds ?? 0) / this.dt);
    this.scheduledEvents = opts.scheduledEvents ?? true;
    this.director = new Director(new Rng(deriveSeed(this.seed, 78)), this.cfg);
    this.deadline = new Rng(deriveSeed(this.seed, 79)).chance(this.cfg.storm.volcanoChance) ? 'volcano' : 'lightning';
    this.spawn();
    this.dog = new Dog(new Rng(deriveSeed(this.seed, 77)), this.world, this.cfg);
    this.mode.assignRoles(this);
  }

  private spawn(): void {
    const n = this.cfg.flock.total;
    const r = this.cfg.flock.radius;
    const start = this.world.flockStart;
    const pts: { x: number; z: number }[] = [];
    let guard = 0;
    while (pts.length < n && guard++ < 20000) {
      const a = this.rng.range(0, Math.PI * 2);
      const d = Math.sqrt(this.rng.next()) * 12;
      const p = { x: start.x + Math.sin(a) * d, z: start.z + Math.cos(a) * d * 0.9 };
      const q = { ...p };
      if (this.world.resolveCircle(q, r + 0.3)) continue;
      if (pts.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < r * 2.4)) continue;
      pts.push(p);
    }
    const nonDumb: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i] ?? { x: start.x + (i % 10), z: start.z + Math.floor(i / 10) * 1.5 };
      const yaw = this.rng.range(-Math.PI, Math.PI);
      const s: Sheep = {
        id: i, role: 'normal', x: p.x, z: p.z, vx: 0, vz: 0, px: p.x, pz: p.z, pyaw: yaw, yaw,
        headYaw: 0, headPitch: 0, targetHeadYaw: 0, targetHeadPitch: 0, dvx: 0, dvz: 0,
        accel: this.cfg.flock.accel, alive: true, deathTime: -1, killedBy: -1, scorched: false, grazing: false, bleatUntil: 0,
        ...newJump(), wantsJump: false, jump: 0, pjump: 0, danceT: -1, dance: 0, pdance: 0,
        toss: 0, ptoss: 0, heldBy: -1, carrying: -1, flight: null, heldFor: 0, freed: 0, tapAt: -1, prey: null, thrownBy: -1,
        shear: 0, shearing: -1, shearFrom: 0, shearedBy: -1, alarmed: false, bolt: null, curious: null,
        brain: new CalmBrain(this.rng, this.cfg), dumb: this.rng.chance(this.cfg.panic.dumbFraction),
        panicEv: null, panicFrom: 0, panicNext: null, panicIgnore: false, panicAloneAt: 0, panicNotBefore: 0, panicTail: 0, panicLook: false,
        panicMem: newPanicMemory(this.rng, this.cfg), inPanic: false, stuckT: 0, wiggleUntil: 0, wiggleSign: 1,
        agent: null,
      };
      s.brain!.reset(this.rng.range(-3, 0), this.rng.chance(0.6) ? 'graze' : 'idle');
      if (!s.dumb) nonDumb.push(i);
      this.sheep.push(s);
    }
  }

  /** Trasforma una pecora in agente (usato dalle modalità). */
  makeAgent(id: number, role: 'player' | 'bot'): void {
    const s = this.sheep[id];
    s.role = role;
    s.brain = null;
    s.dumb = false;
    s.agent = {
      aimT: 0, aiming: false, revealedUntil: -1, kills: 0, victims: [], innocentHits: 0, fed: 0,
      lastFireAt: -99, shotsFired: 0, lookYaw: s.yaw, lookPitch: 0,
      grabReadyAt: 0, throwWaits: false, thrown: -1,
    };
    if (role === 'player') this.playerId = id;
    this.agentIds.push(id);
    this.ensureDumbSheep();
  }

  /** L'agente lascia la partita (online): la sua pecora torna una pecora vera del gregge. */
  releaseAgent(id: number): void {
    const s = this.sheep[id];
    if (!s.agent || !s.alive) return;
    this.drop(s);
    this.stopShearing(s);
    s.role = 'normal';
    s.agent = null;
    s.brain = new CalmBrain(this.rng, this.cfg);
    s.brain.reset(this.time, 'idle');
    this.agentIds = this.agentIds.filter((x) => x !== id);
    if (this.panic && this.time < this.panic.end) this.startle(s, this.panic);
  }

  /**
   * Online: mentre una persona è scollegata la sua pecora si muove come una vera,
   * così chi guarda l'elenco dei giocatori non la riconosce perché sta ferma.
   */
  autopilot(id: number, on: boolean): void {
    const s = this.sheep[id];
    if (!s.agent || !s.alive || on === !!s.brain) return;
    s.inPanic = false;
    s.panicEv = null;
    s.panicNext = null;
    if (!on) {
      s.brain = null;
      return;
    }
    this.drop(s);
    this.stopShearing(s);
    s.brain = new CalmBrain(this.rng, this.cfg);
    s.brain.reset(this.time, 'idle');
    s.danceT = -1;
    s.dance = 0;
    s.agent.aiming = false;
    if (this.panic && this.time < this.panic.end) this.startle(s, this.panic);
  }

  /** Garantisce almeno una pecora "tonta" tra le normali. */
  private ensureDumbSheep(): void {
    const normals = this.sheep.filter((s) => s.role === 'normal');
    if (normals.length > 0 && !normals.some((s) => s.dumb)) {
      normals[Math.floor(normals.length / 2)].dumb = true;
    }
  }

  get player(): Sheep | undefined {
    return this.sheep[this.playerId];
  }

  /** Ha gli occhiali addosso, perché è armato o senza lana. */
  isRevealed(s: Sheep): boolean {
    return this.isArmed(s) || this.isUnmasked(s);
  }

  /** Ha la pistola in mano o ha appena sparato. */
  private isArmed(s: Sheep): boolean {
    const a = s.agent;
    if (!a || !s.alive) return false;
    return a.aimT > 0 || this.time < a.revealedUntil;
  }

  /** Senza lana a un agente si vedono gli occhiali, finché non ricresce. */
  isUnmasked(s: Sheep): boolean {
    return s.alive && !!s.agent && s.shear >= SHORN;
  }

  // ---------------------------------------------------------------- panico

  triggerPanic(kind: PanicKind, x?: number, z?: number, fromAgent: number | null = null, faint = false): PanicEvent {
    const now = this.time;
    const p = this.cfg.panic;
    if (x === undefined || z === undefined) {
      const pos = this.defaultPanicPos(kind);
      x = pos.x;
      z = pos.z;
    }
    const ev: PanicEvent = {
      serial: ++this.panicSerial, kind, x, z, start: now,
      end: now + (faint ? this.rng.range(p.events.faintMin, p.events.faintMax) : this.rng.range(p.durationMin, p.durationMax)), fromAgent, faint,
    };
    this.panic = ev;
    if (kind === 'bark') this.dog.bark(now, faint ? now : ev.end, faint ? 1 : undefined);
    else if (!faint) this.dog.stopHerding();
    this.panicHistory.push(ev);
    this.director.heard(now, kind);

    const flock = this.sheep.filter((s) => s.brain && s.alive);
    for (const s of flock) this.startle(s, ev);
    for (const s of faint ? [] : this.directWitnesses(ev, flock)) {
      if (!s.panicIgnore) s.panicNext = { ev, at: Math.max(now + this.rng.range(p.reactionMin, p.reactionMax), s.panicNotBefore), heading: null };
    }
    this.events.push({ type: 'panic', kind, x, z, fromAgent, faint });
    this.sounds.push({ kind, x, z, time: now, fromSelf: false, source: fromAgent, faint });
    return ev;
  }

  /** Una pecora vera sente lo spavento: da qui aspetta che la raggiunga (`spread`). */
  private startle(s: Sheep, ev: PanicEvent): void {
    const p = this.cfg.panic;
    const slow = s.dumb ? rollDumb(this.rng, this.cfg) : { ignore: false, delay: 0 };
    s.panicIgnore = slow.ignore;
    s.panicNotBefore = ev.start + slow.delay;
    s.panicAloneAt = Math.max(ev.start + this.rng.range(p.aloneMin, p.aloneMax), s.panicNotBefore);
    s.panicTail = this.rng.range(0, ev.faint ? 0.3 : p.tailMax);
    // Con uno spavento già in corso può restare su quello: così il gregge si divide.
    const old = s.panicNext?.ev ?? s.panicEv;
    if (old && !old.faint && ev.start < old.end && (ev.faint || keepsFleeing(old, ev, s, this.rng, this.cfg))) {
      s.panicIgnore = true;
      return;
    }
    if (!ev.faint) return;
    // Falso allarme: non si propaga. Qualcuna scatta, qualcuna guarda, le altre niente.
    const r = this.rng.next();
    s.panicLook = r >= p.events.faintRun;
    s.panicIgnore = r >= p.events.faintRun + p.events.faintLook;
    if (!s.panicIgnore) s.panicNext = { ev, at: ev.start + this.rng.range(p.reactionMin, p.reactionMax), heading: null };
  }

  /** Le pecore che reagiscono allo spavento in persona: da loro il panico si propaga alle altre. */
  private directWitnesses(ev: PanicEvent, flock: Sheep[]): Sheep[] {
    const p = this.cfg.panic;
    const order = ev.kind === 'thunder'
      ? flock.map((s) => ({ s, d: this.rng.next() }))
      : flock.map((s) => ({ s, d: Math.hypot(s.x - ev.x, s.z - ev.z) }));
    order.sort((a, b) => a.d - b.d);
    const limit = ev.kind === 'thunder' ? p.thunderDirect : p.directRadius;
    return order.filter((o, i) => i < p.directMin || o.d < limit).map((o) => o.s);
  }

  /** Il panico passa di vicina in vicina: chi ne vede correre una prende il suo stesso spavento. */
  private spread(s: Sheep, alive: Sheep[], now: number): void {
    const p = this.cfg.panic;
    const last = this.panic;
    if (last && !last.faint && !s.panicIgnore) {
      const known = (s.panicNext?.ev ?? s.panicEv)?.serial ?? 0;
      let ev: PanicEvent | null = null;
      const heading = { x: 0, z: 0 };
      if (known < last.serial) {
        for (const o of alive) {
          if (o === s || !alarms(s, o, this.cfg)) continue;
          // Di un agente si vede solo che corre: si pensa all'ultimo spavento.
          const seen = o.panicEv ?? last;
          if (seen.faint || seen.serial <= known || now >= seen.end || (ev && seen.serial < ev.serial)) continue;
          if (ev !== seen) heading.x = heading.z = 0;
          ev = seen;
          heading.x += o.vx;
          heading.z += o.vz;
        }
      }
      if (ev) s.panicNext = { ev, at: Math.max(now + this.rng.range(p.copyMin, p.copyMax), s.panicNotBefore), heading };
      else if (known < last.serial && now >= s.panicAloneAt && now < last.end) s.panicNext = { ev: last, at: now, heading: null };
    }
    const next = s.panicNext;
    if (!next || now < next.at) return;
    s.panicNext = null;
    s.panicEv = next.ev;
    s.panicFrom = now;
    s.panicMem = newPanicMemory(this.rng, this.cfg);
    if (next.heading) followHeading(s.panicMem, next.ev, s, next.heading, now, this.rng, this.cfg);
  }

  /** Un punto fuori dal recinto, oltre il lato indicato (0-3). */
  private outside(side: number, far: number): { x: number; z: number } {
    const w = this.world;
    if (side < 2) return { x: this.rng.range(-w.halfW, w.halfW), z: (side === 0 ? -1 : 1) * (w.halfD + far) };
    return { x: (side === 2 ? -1 : 1) * (w.halfW + far), z: this.rng.range(-w.halfD, w.halfD) };
  }

  private defaultPanicPos(kind: PanicKind): { x: number; z: number } {
    switch (kind) {
      case 'bark':
        return { x: this.dog.x, z: this.dog.z };
      case 'shot':
        return this.outside(this.rng.int(4), 10);
      case 'thunder':
      case 'bolt':
      case 'rock':
        return { x: 0, z: 0 };
    }
  }

  /** Quando è previsto il prossimo spavento casuale. */
  get nextEventAt(): number {
    return this.director.nextAt;
  }

  // ------------------------------------------------------------------ tick

  step(commands: readonly Command[]): SimEvent[] {
    this.events = [];
    if (this.result) return this.events;
    this.prevSounds = this.sounds;
    this.sounds = [];
    const dt = this.dt;
    this.tick++;
    this.time = this.tick * dt;
    const now = this.time;

    const fright = this.scheduledEvents ? this.director.update(now, this.dog.alive) : null;
    if (fright) {
      // Un falso allarme viene da più lontano.
      const from = fright.kind === 'shot' ? this.outside(fright.side, fright.faint ? 30 : 10) : undefined;
      this.triggerPanic(fright.kind, from?.x, from?.z, null, fright.faint);
    }

    const cmds: (Command | undefined)[] = [];
    for (const c of commands) cmds[c.id] = c;

    const alive = this.sheep.filter((s) => s.alive);
    for (const s of this.sheep) {
      s.px = s.x;
      s.pz = s.z;
      s.pyaw = s.yaw;
      s.pjump = s.jump;
      s.pdance = s.dance;
      s.ptoss = s.toss;
      s.wantsJump = false;
      if (!s.alive && s.toss > 0) this.advanceToss(s, dt);
    }
    for (const s of alive) {
      if (s.toss > 0) this.updateTossed(s, cmds[s.id], now, dt);
      else if (s.brain) {
        // Chi si scollega con la pistola in mano la rimette via.
        if (s.agent) s.agent.aimT = Math.max(0, s.agent.aimT - dt * (this.cfg.agent.drawTime / this.cfg.agent.holsterTime));
        this.updateNormal(s, alive, now, dt);
      }
      else this.updateAgent(s, cmds[s.id] ?? emptyCommand(s.id, s.agent!.lookYaw), now, dt);
      this.updateJump(s, dt);
    }

    this.updateShearing(now, dt);
    this.feedWolves(now);
    const grounded = alive.filter((s) => !isAloft(s.toss) && !s.prey);
    this.integrate(grounded, dt);
    this.placeHeld(alive);
    this.dog.update(now, dt, grounded);
    this.updateOrientation(alive, dt);
    this.recordHistory();

    this.result = this.mode.evaluate(this);
    if (this.result) this.events.push({ type: 'end' });
    return this.events;
  }

  private recordHistory(): void {
    if (this.historyTicks === 0) return;
    const h = this.history.length > this.historyTicks ? this.history.shift()! : new Float32Array(this.sheep.length * 3 + 3);
    for (const s of this.sheep) {
      h[s.id * 3] = s.x;
      h[s.id * 3 + 1] = s.z;
      h[s.id * 3 + 2] = aloftHeight(s.toss, this.cfg);
    }
    h[this.sheep.length * 3] = this.dog.x;
    h[this.sheep.length * 3 + 1] = this.dog.z;
    this.history.push(h);
  }

  /** Posizione `rewind` secondi fa (o attuale, senza storico) di una pecora, o del cane se `slot` è in coda. */
  private positionAgo(s: { x: number; z: number; toss?: number }, slot: number, rewind: number): { x: number; z: number; up: number } {
    const back = Math.min(this.history.length - 1, Math.round(rewind / this.dt));
    if (!(back > 0)) return { x: s.x, z: s.z, up: aloftHeight(s.toss ?? 0, this.cfg) };
    const h = this.history[this.history.length - 1 - back];
    return { x: h[slot * 3], z: h[slot * 3 + 1], up: h[slot * 3 + 2] };
  }

  // ------------------------------------------------------- prendi e lancia

  /**
   * In braccio, in volo o a terra che rotola non comanda più niente. Agenti e pecore vere passano tutti di qui e
   * fanno le stesse cose: chi guarda non deve poter capire chi è stato preso.
   */
  private updateTossed(s: Sheep, cmd: Command | undefined, now: number, dt: number): void {
    const a = s.agent;
    if (a) {
      if (cmd && !s.brain) a.lookYaw = Number.isFinite(cmd.lookYaw) ? cmd.lookYaw : a.lookYaw;
      a.aiming = false;
      a.aimT = Math.max(0, a.aimT - dt * (this.cfg.agent.drawTime / this.cfg.agent.holsterTime));
    }
    // Una pecora vera sente comunque gli spaventi: quando la mettono giù scappa come le altre.
    if (s.brain) this.spread(s, this.sheep.filter((o) => o.alive), now);
    s.grazing = false;
    s.dvx = s.dvz = 0;
    s.accel = this.cfg.flock.panicAccel;
    const before = s.toss;
    this.advanceToss(s, dt);
    if (s.heldBy >= 0) this.wriggle(s, !!cmd?.struggle, now, dt);
    if (s.toss > 0 && s.toss <= HELD && this.rng.chance(this.cfg.carry.bleatPerSecond * dt)) this.bleat(s, now);
    if (s.toss > FLYING && !s.prey) {
      // Rotola ancora un po' nella direzione del lancio.
      const f = s.flight!;
      const d = Math.hypot(f.toX - f.x, f.toZ - f.z);
      const k = d > 0.5 ? (this.cfg.carry.tumbleSpeed * (TUMBLING - s.toss)) / d : 0;
      s.dvx = (f.toX - f.x) * k;
      s.dvz = (f.toZ - f.z) * k;
    } else if (before > FLYING && !s.prey) {
      s.flight = null;
      s.brain?.reset(now, 'idle');
    }
    // Si dimena: dove guarda dipende solo da numero e tempo.
    s.targetHeadYaw = 0.9 * Math.sin(now * 5 + s.id);
    s.targetHeadPitch = 0.25;
  }

  /** In braccio: un agente si divincola a forza di tocchi; una pecora vera si dimena e basta, e si tiene quanto si vuole. */
  private wriggle(s: Sheep, tap: boolean, now: number, dt: number): void {
    const c = this.cfg.carry;
    if (s.toss < HELD) return;
    s.heldFor += dt;
    s.freed = Math.max(0, s.freed - c.escapeDecay * dt);
    if (tap && now - s.tapAt >= c.escapeTapEvery) {
      s.tapAt = now;
      s.freed += 1 / c.escapeTaps;
    }
    if (s.freed < 1) return;
    const thief = this.sheep[s.heldBy];
    this.drop(thief, true);
    // Ripartono alla pari, come dopo un lancio.
    thief.agent!.thrown = s.id;
    thief.agent!.grabReadyAt = now + c.cooldown;
  }

  /** I lupi prendono chi è atterrato oltre il recinto. L'eliminazione è di chi l'ha lanciata. */
  private feedWolves(now: number): void {
    for (const s of this.sheep) {
      if (!s.alive || !s.prey || now < s.prey.at) continue;
      const { by } = s.prey;
      const a = this.sheep[by].agent;
      this.eliminate(s, by, now, true);
      if (!a) continue;
      if (s.agent) {
        a.kills++;
        a.victims.push(s.id);
      } else a.fed++;
    }
  }

  /** Fa andare avanti presa, volo e rotolata. Chi è morto in aria cade e resta lì. */
  private advanceToss(s: Sheep, dt: number): void {
    const c = this.cfg.carry;
    if (s.toss <= HELD) {
      s.toss = Math.min(HELD, s.toss + dt / c.liftTime);
      return;
    }
    const f = s.flight!;
    if (s.toss > FLYING) {
      s.toss += dt / c.tumbleTime;
      if (s.prey) {
        // Oltre il recinto rotola appena e resta lì, a tremare.
        s.toss = Math.min(TUMBLING, s.toss);
        const d = Math.hypot(f.toX - f.x, f.toZ - f.z) || 1;
        const k = (c.tumbleSpeed * 0.5 * (TUMBLING - s.toss) * dt) / d;
        s.x += (f.toX - f.x) * k;
        s.z += (f.toZ - f.z) * k;
        return;
      }
      if (s.toss >= TUMBLING) s.toss = 0;
      return;
    }
    s.toss += dt / f.time;
    const p = Math.min(1, s.toss - HELD);
    s.x = f.x + (f.toX - f.x) * p;
    s.z = f.z + (f.toZ - f.z) * p;
    if (s.toss < FLYING) return;
    this.events.push({ type: 'thud', id: s.id, x: s.x, z: s.z });
    s.toss = s.alive ? FLYING + 1e-6 : 0;
    if (!f.out) return;
    const { bite } = this.cfg.wolves;
    s.prey = { at: this.time + bite, by: s.thrownBy };
    this.events.push({ type: 'wolves', id: s.id, x: s.x, z: s.z, bite });
  }

  // --------------------------------------------------------------- tosatura

  private startShearing(s: Sheep, now: number): void {
    const a = s.agent!;
    if (a.aimT > 0 || s.toss > 0 || isJumping(s, this.cfg)) return;
    const id = shearTarget(s, a.lookYaw, this.sheep, this.cfg);
    if (id === null || this.sheep[id].shearedBy >= 0) return;
    const o = this.sheep[id];
    s.shearing = id;
    s.shearFrom = now;
    s.danceT = -1;
    s.dance = 0;
    o.shearedBy = s.id;
    o.alarmed = false;
    this.events.push({ type: 'shear', id, by: s.id, x: o.x, z: o.z });
    // Il rumore: qualcuna alza la testa a guardare. I bot fanno lo stesso, per conto loro.
    const c = this.cfg.shear;
    for (const v of this.sheep) {
      if (!v.alive || !v.brain || v === o || Math.hypot(v.x - o.x, v.z - o.z) > c.hear || !this.rng.chance(c.lookChance)) continue;
      const from = now + this.rng.range(0.2, 1);
      v.curious = { x: o.x, z: o.z, from, until: from + this.rng.range(c.lookMin, c.lookMax) };
    }
  }

  private stopShearing(s: Sheep): void {
    if (s.shearing < 0) return;
    const o = this.sheep[s.shearing];
    o.shearedBy = -1;
    o.alarmed = false;
    s.shearing = -1;
  }

  /** Fa avanzare le tosature in corso e ricrescere la lana. Agenti e pecore vere passano tutti di qui. */
  private updateShearing(now: number, dt: number): void {
    const c = this.cfg.shear;
    for (const s of this.sheep) {
      if (s.shearing < 0) continue;
      const o = this.sheep[s.shearing];
      if (!s.alive || s.toss > 0 || !o.alive || o.toss > 0 || o.jump > 0 || Math.hypot(o.x - s.x, o.z - s.z) > c.breakAt) {
        this.stopShearing(s);
        continue;
      }
      if (!o.alarmed && inSight(o, s, this.cfg)) {
        o.alarmed = true;
        this.events.push({ type: 'alarm', id: o.id, by: s.id });
        // Una pecora vera a volte scappa e a volte lascia fare: chi scappa non è per forza un agente.
        if (o.brain && this.rng.chance(c.boltChance)) {
          const from = now + this.rng.range(c.boltMin, c.boltMax);
          o.bolt = { x: s.x, z: s.z, from, until: from + c.boltTime };
        }
      }
      o.shear += dt / c.time;
      if (o.shear < SHORN) continue;
      o.shear = SHORN;
      this.stopShearing(s);
      this.events.push({ type: 'shorn', id: o.id, by: s.id, x: o.x, z: o.z, agent: !!o.agent });
    }
    for (const s of this.sheep) {
      if (!s.alive || s.shear <= 0 || s.shearedBy >= 0) continue;
      if (s.shear < SHORN) s.shear = Math.max(0, s.shear - c.decay * dt);
      else s.shear += dt / c.bareTime;
      if (s.shear >= REGROWN) s.shear = 0;
    }
  }

  private grab(s: Sheep, now: number): void {
    const a = s.agent!;
    if (now < a.grabReadyAt || a.aimT > 0 || isJumping(s, this.cfg)) return;
    const id = grabTarget(s, a.lookYaw, this.sheep, this.cfg);
    if (id === null) return;
    const o = this.sheep[id];
    s.carrying = id;
    a.throwWaits = false;
    s.danceT = -1;
    s.dance = 0;
    o.heldBy = s.id;
    o.toss = 1e-6;
    o.danceT = -1;
    o.dance = 0;
    o.grazing = false;
    o.vx = o.vz = 0;
    o.heldFor = o.freed = 0;
    this.events.push({ type: 'grab', id, by: s.id, x: o.x, z: o.z });
    this.bleat(o, now);
  }

  /** Lancia chi porta in braccio verso il punto guardato; oltre il recinto solo dopo avergli dato il tempo di liberarsi. */
  private throwHeld(s: Sheep, now: number): void {
    const a = s.agent!;
    const o = this.sheep[s.carrying];
    const to = landingSpot(o, a.lookYaw, a.lookPitch, this.world, this.cfg);
    a.throwWaits = to.out && o.heldFor < this.cfg.wolves.holdMin;
    if (a.throwWaits) return;
    this.launch(s, o, to, 'thrown');
    a.thrown = o.id;
    a.grabReadyAt = now + this.cfg.carry.cooldown;
  }

  /** Lascia cadere chi porta in braccio, se c'è. */
  private drop(s: Sheep, escaped = false): void {
    if (s.carrying < 0) return;
    const o = this.sheep[s.carrying];
    this.launch(s, o, { ...settle(o, this.world, this.cfg), out: false }, escaped ? 'escaped' : 'dropped');
  }

  private launch(s: Sheep, o: Sheep, to: Landing, how: 'thrown' | 'dropped' | 'escaped'): void {
    s.carrying = -1;
    o.thrownBy = s.id;
    o.heldBy = -1;
    o.vx = o.vz = 0;
    o.toss = HELD + 1e-6;
    o.flight = { x: o.x, z: o.z, toX: to.x, toZ: to.z, time: flightTime(o, to, this.cfg), out: to.out };
    this.events.push({ type: 'throw', id: o.id, by: s.id, x: o.x, z: o.z, dropped: how !== 'thrown', ...(how === 'escaped' && { escaped: true }) });
  }

  /** Chi è in braccio segue chi lo porta, messo di traverso; chi vola si mette di traverso al lancio. */
  private placeHeld(alive: Sheep[]): void {
    for (const o of alive) {
      if (!isAloft(o.toss)) continue;
      let ahead = o.yaw - Math.PI / 2;
      if (o.heldBy >= 0) {
        const s = this.sheep[o.heldBy];
        const at = heldAt(s, this.cfg);
        // Mentre la alza ci arriva piano.
        const k = o.toss >= HELD ? 1 : 0.3;
        o.x += (at.x - o.x) * k;
        o.z += (at.z - o.z) * k;
        o.vx = s.vx;
        o.vz = s.vz;
        ahead = s.yaw;
      } else if (o.flight && Math.hypot(o.flight.toX - o.flight.x, o.flight.toZ - o.flight.z) > 0.5) {
        ahead = yawOf(o.flight.toX - o.flight.x, o.flight.toZ - o.flight.z);
      }
      o.yaw = approachAngle(o.yaw, ahead + Math.PI / 2, 12 * this.dt);
    }
  }

  /** Chi ha appena lanciato una pecora non spara finché quella non si è rialzata. */
  private disarmed(a: AgentState): boolean {
    if (a.thrown >= 0 && !(this.sheep[a.thrown].alive && this.sheep[a.thrown].toss > HELD)) a.thrown = -1;
    return a.thrown >= 0;
  }

  /** Durante il salto comanda lo slancio. */
  private updateJump(s: Sheep, dt: number): void {
    const before = s.jumpT;
    const push = stepJump(s, s.wantsJump, this.cfg, dt);
    const air = this.cfg.jump.airTime;
    if (s.jumpT === 0) this.events.push({ type: 'jump', id: s.id, x: s.x, z: s.z });
    else if (before < air && s.jumpT >= air) this.events.push({ type: 'land', id: s.id, x: s.x, z: s.z, roll: s.jumpRoll });
    s.jump = jumpPhase(s, this.cfg);
    if (!push) return;
    s.dvx = push.vx;
    s.dvz = push.vz;
    s.accel = this.cfg.flock.panicAccel;
    s.grazing = false;
  }

  private neighborsOf(s: Sheep, alive: Sheep[], radius: number): NeighborLike[] {
    const out: NeighborLike[] = [];
    for (const o of alive) {
      if (o === s) continue;
      const dx = o.x - s.x;
      const dz = o.z - s.z;
      if (dx * dx + dz * dz < radius * radius) out.push(o);
    }
    return out;
  }

  private updateNormal(s: Sheep, alive: Sheep[], now: number, dt: number): void {
    const f = this.cfg.flock;
    this.spread(s, alive, now);
    const ev = s.panicEv;
    let level = 0;
    if (ev) {
      const endAt = (ev.faint ? ev.end : Math.max(ev.end, s.panicFrom + this.cfg.panic.minRun)) + s.panicTail;
      level = now < endAt ? 1 : 1 - (now - endAt) / (ev.faint ? this.cfg.panic.events.faintCalm : this.cfg.panic.calmDuration);
    }

    if (level > 0.25) {
      s.inPanic = true;
      s.grazing = false;
      let centroid: { x: number; z: number } | null = null;
      if (ev!.kind === 'bark') {
        let cx = 0;
        let cz = 0;
        let n = 0;
        const r2 = this.cfg.panic.compactRadius ** 2;
        for (const o of alive) {
          const dx = o.x - s.x;
          const dz = o.z - s.z;
          if (dx * dx + dz * dz < r2) {
            cx += o.x;
            cz += o.z;
            n++;
          }
        }
        centroid = n > 0 ? { x: cx / n, z: cz / n } : null;
      }
      const d = s.panicLook && ev!.faint
        ? { vx: 0, vz: 0, look: ev! }
        : panicDesire(ev!.kind, ev!, s, now, this.world, centroid, s.panicMem, this.rng, this.cfg);
      const k = clamp(level, 0, 1);
      s.dvx = d.vx * k;
      s.dvz = d.vz * k;
      s.accel = f.panicAccel;
      if (d.look) {
        s.targetHeadYaw = clamp(wrapAngle(yawOf(d.look.x - s.x, d.look.z - s.z) - s.yaw), -f.headYawLimit, f.headYawLimit);
      } else s.targetHeadYaw = 0;
      s.targetHeadPitch = this.cfg.panic.headPitch;
      this.applyStuckWiggle(s, now, dt);
      return;
    }

    if (s.inPanic) {
      s.inPanic = false;
      s.brain!.reset(now, 'idle');
    }
    const intent = s.brain!.update(now, dt, s, this.neighborsOf(s, alive, f.neighborRadius * 1.6), this.world, {
      straightWalkChance: this.cfg.behavior.normalStraightWalkChance,
      wanderOffChance: this.cfg.behavior.normalWanderOffChance,
    });
    s.dvx = intent.vx;
    s.dvz = intent.vz;
    s.accel = f.accel;
    if (s.bolt && now >= s.bolt.from) {
      const { x, z, until } = s.bolt;
      if (now >= until) {
        s.bolt = null;
        s.brain!.reset(now, 'idle');
      } else {
        // Scappa da chi la tosa.
        const d = Math.hypot(s.x - x, s.z - z) || 1;
        const [ux, uz] = [(s.x - x) / d, (s.z - z) / d];
        const v = this.cfg.shear.boltSpeed;
        [s.dvx, s.dvz] = this.world.avoid(s.x, s.z, ux * v, uz * v, s.x + ux * 5, s.z + uz * 5);
        s.accel = f.panicAccel;
        s.grazing = false;
        s.targetHeadYaw = 0;
        s.targetHeadPitch = this.cfg.panic.headPitch;
        return;
      }
    }
    s.grazing = intent.graze && Math.hypot(s.vx, s.vz) < 0.4;
    s.targetHeadYaw = intent.headYawRel;
    s.targetHeadPitch = intent.headPitch;
    if (s.curious && now >= s.curious.until) s.curious = null;
    if (s.curious && now >= s.curious.from && !s.grazing) {
      s.targetHeadYaw = clamp(wrapAngle(yawOf(s.curious.x - s.x, s.curious.z - s.z) - s.yaw), -f.headYawLimit, f.headYawLimit);
    }
    if (intent.bleat) this.bleat(s, now);
  }

  /** Se una pecora in fuga è bloccata nella calca, aggiunge una spinta laterale per sbloccarla. */
  private applyStuckWiggle(s: Sheep, now: number, dt: number): void {
    const f = this.cfg.flock;
    const want = Math.hypot(s.dvx, s.dvz);
    const have = Math.hypot(s.vx, s.vz);
    if (want > 1.5 && have < f.stuckSpeed) s.stuckT += dt;
    else s.stuckT = Math.max(0, s.stuckT - dt);
    if (s.stuckT > f.stuckTime && now >= s.wiggleUntil) {
      s.wiggleUntil = now + f.wiggleTime;
      s.wiggleSign = this.rng.chance(0.5) ? 1 : -1;
      s.stuckT = 0;
    }
    if (now < s.wiggleUntil && want > 1e-3) {
      const px = (-s.dvz / want) * s.wiggleSign;
      const pz = (s.dvx / want) * s.wiggleSign;
      s.dvx = s.dvx * 0.4 + px * want * f.wiggleStrength;
      s.dvz = s.dvz * 0.4 + pz * want * f.wiggleStrength;
    }
  }

  private bleat(s: Sheep, now: number): void {
    if (now < s.bleatUntil) return;
    s.bleatUntil = now + this.cfg.behavior.bleatDuration;
    this.events.push({ type: 'bleat', id: s.id, x: s.x, z: s.z });
  }

  private updateAgent(s: Sheep, cmd: Command, now: number, dt: number): void {
    const a = s.agent!;
    const ac = this.cfg.agent;
    const f = this.cfg.flock;
    a.lookYaw = Number.isFinite(cmd.lookYaw) ? cmd.lookYaw : a.lookYaw;
    a.lookPitch = Number.isFinite(cmd.lookPitch) ? cmd.lookPitch : 0;

    if (s.carrying >= 0) {
      // Mentre la alza un altro tocco non conta: con due tocchi di fila la butterebbe via appena presa.
      if ((cmd.grab || s.agent!.throwWaits) && this.sheep[s.carrying].toss >= HELD) this.throwHeld(s, now);
    } else if (cmd.grab && !cmd.aim) this.grab(s, now);
    // Chi tosa sta fermo: muovendosi, saltando o estraendo la pistola smette.
    if (s.shearing >= 0) {
      const moves = Math.hypot(cmd.moveX, cmd.moveZ) > 0.3 && now - s.shearFrom > this.cfg.shear.grace;
      if (moves || cmd.aim || cmd.jump || cmd.dance || s.carrying >= 0) this.stopShearing(s);
    } else if (cmd.shear && !cmd.aim && s.carrying < 0) this.startShearing(s, now);
    const shearing = s.shearing >= 0;
    if (shearing) {
      const o = this.sheep[s.shearing];
      a.lookYaw = yawOf(o.x - s.x, o.z - s.z);
    }
    const carrying = s.carrying >= 0;
    const disarmed = this.disarmed(a);
    const wantsAim = cmd.aim && !carrying && !disarmed && !isJumping(s, this.cfg);
    s.wantsJump = cmd.jump && !wantsAim && !carrying;
    stepDance(s, cmd.dance, carrying || wantsAim || cmd.jump || cmd.run || cmd.graze || isJumping(s, this.cfg), this.cfg, dt);
    s.dance = dancePhase(s, this.cfg);
    if (wantsAim) {
      if (a.aimT === 0) this.events.push({ type: 'draw', id: s.id });
      a.aimT = Math.min(ac.drawTime, a.aimT + dt);
      a.aiming = true;
    } else {
      a.aimT = Math.max(0, a.aimT - dt * (ac.drawTime / ac.holsterTime));
      a.aiming = false;
    }

    if (cmd.fire && a.aiming && a.aimT >= ac.drawTime - 1e-6 && now - a.lastFireAt >= ac.fireCooldown) {
      this.fire(s, Number.isFinite(cmd.aimYaw) ? cmd.aimYaw : a.lookYaw, now, cmd.rewind ?? 0, cmd.aimSlope, cmd.aimFrom);
    }

    let mx = Number.isFinite(cmd.moveX) ? cmd.moveX : 0;
    let mz = Number.isFinite(cmd.moveZ) ? cmd.moveZ : 0;
    if (shearing) mx = mz = 0;
    const m = Math.hypot(mx, mz);
    if (m > 1) {
      mx /= m;
      mz /= m;
    }
    const running = cmd.run && !a.aiming && !carrying && !shearing;
    const speed = running ? f.runSpeed : f.walkSpeed * (a.aiming ? ac.aimWalkFactor : carrying ? this.cfg.carry.walkFactor : 1);
    s.dvx = mx * speed;
    s.dvz = mz * speed;
    s.accel = running ? f.panicAccel : f.accel * 1.5;
    s.grazing = cmd.graze && m < 0.1 && !a.aiming && !carrying && !shearing && Math.hypot(s.vx, s.vz) < 0.4;
    if (cmd.bleat) this.bleat(s, now);
    s.targetHeadPitch = s.grazing ? -1.0 : clamp(a.lookPitch, -0.5, 0.4);
  }

  private fire(s: Sheep, aimYaw: number, now: number, rewind = 0, slope = 0, aimFrom?: ShotOrigin | null): void {
    const a = s.agent!;
    const ac = this.cfg.agent;
    a.shotsFired++;
    a.lastFireAt = now;
    const dx = Math.sin(aimYaw);
    const dz = Math.cos(aimYaw);
    const past = [
      ...this.sheep.map((o) => ({ id: o.id, alive: o.alive, ...this.positionAgo(o, o.id, rewind) })),
      { id: DOG_ID, alive: this.dog.alive, shape: DOG_SHAPE, ...this.positionAgo(this.dog, this.sheep.length, rewind) },
    ];
    const from = shotOrigin(s, aimFrom);
    const { hitId, dist, y, prop } = traceShot(s.id, from, aimYaw, past, this.world, this.cfg, slope);
    const best = hitId === null || hitId === DOG_ID ? null : this.sheep[hitId];
    const tx = from.x + dx * dist;
    const tz = from.z + dz * dist;
    this.events.push({ type: 'shot', id: s.id, x: s.x, z: s.z, tx, ty: y, tz, hitId });
    if (prop) {
      this.world.setHits(prop.id, prop.hits + 1);
      this.events.push({ type: 'damage', prop: prop.id, hits: prop.hits, x: tx, y, z: tz, dx, dz });
    }
    a.revealedUntil = Math.max(a.revealedUntil, now + ac.revealAfterShot);
    if (best) {
      this.eliminate(best, s.id, now);
      if (best.role === 'normal') {
        a.revealedUntil = Math.max(a.revealedUntil, now + ac.revealAfterShot + ac.wrongTargetExtraReveal);
        a.innocentHits++;
        this.events.push({ type: 'penalty', id: s.id });
      } else {
        a.kills++;
        a.victims.push(best.id);
      }
    }
    // Il cane non è né agente né pecora: non conta come uccisione e non c'è penalità.
    if (hitId === DOG_ID) {
      this.dog.die(now);
      this.events.push({ type: 'dogDown', by: s.id, x: this.dog.x, z: this.dog.z });
    }
    this.triggerPanic('shot', s.x, s.z, s.id);
  }

  /** Un fulmine o un masso abbatte una pecora: nessun agente ne ha colpa. */
  strike(s: Sheep): void {
    s.scorched = true;
    this.eliminate(s, -1, this.time);
  }

  /** Aggiunge un evento a quelli del tick in corso (usato dalle modalità). */
  emit(e: SimEvent): void {
    this.events.push(e);
  }

  private eliminate(o: Sheep, by: number, now: number, wolves = false): void {
    o.alive = false;
    o.deathTime = now;
    o.killedBy = by;
    o.vx = 0;
    o.vz = 0;
    if (o.agent) {
      o.agent.aimT = 0;
      o.agent.aiming = false;
    }
    this.drop(o);
    this.stopShearing(o);
    if (o.shearedBy >= 0) this.stopShearing(this.sheep[o.shearedBy]);
    if (o.heldBy >= 0) this.drop(this.sheep[o.heldBy]);
    else if (o.toss > FLYING) o.toss = 0;
    this.events.push({ type: 'eliminated', id: o.id, by, wasAgent: !!o.agent, x: o.x, z: o.z, ...(wolves && { wolves }) });
  }

  private integrate(alive: Sheep[], dt: number): void {
    const f = this.cfg.flock;
    for (const s of alive) {
      const ex = s.dvx - s.vx;
      const ez = s.dvz - s.vz;
      const e = Math.hypot(ex, ez);
      const maxDv = s.accel * dt;
      if (e > maxDv) {
        s.vx += (ex / e) * maxDv;
        s.vz += (ez / e) * maxDv;
      } else {
        s.vx = s.dvx;
        s.vz = s.dvz;
      }
      s.x += s.vx * dt;
      s.z += s.vz * dt;
    }

    // Vincoli di posizione: le pecore si spingono e scivolano sugli ostacoli.
    const r = f.radius;
    const minD = r * 2;
    const n = alive.length;
    for (let it = 0; it < f.collisionIterations; it++) {
      for (let i = 0; i < n; i++) {
        const a = alive[i];
        for (let j = i + 1; j < n; j++) {
          const b = alive[j];
          let dx = b.x - a.x;
          let dz = b.z - a.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minD * minD) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-6) {
            dx = Math.sin(a.id * 1.7 + b.id);
            dz = Math.cos(a.id * 1.7 + b.id);
            d = 1;
          } else {
            dx /= d;
            dz /= d;
          }
          const push = (minD - Math.sqrt(d2)) * 0.5;
          a.x -= dx * push;
          a.z -= dz * push;
          b.x += dx * push;
          b.z += dz * push;
        }
      }
      for (const s of alive) this.world.resolveCircle(s, r);
    }

    const blend = f.velocityBlend;
    for (const s of alive) {
      const rvx = (s.x - s.px) / dt;
      const rvz = (s.z - s.pz) / dt;
      s.vx = blend * rvx + (1 - blend) * s.vx;
      s.vz = blend * rvz + (1 - blend) * s.vz;
      const sp = Math.hypot(s.vx, s.vz);
      const max = f.runSpeed * 1.3;
      if (sp > max) {
        s.vx = (s.vx / sp) * max;
        s.vz = (s.vz / sp) * max;
      }
    }
  }

  private updateOrientation(alive: Sheep[], dt: number): void {
    const f = this.cfg.flock;
    for (const s of alive) {
      const sp = Math.hypot(s.vx, s.vz);
      if (s.toss > 0) {
        // Il corpo lo gira chi la porta o il lancio (`placeHeld`): resta solo la testa.
        s.headYaw = approach(s.headYaw, s.targetHeadYaw, f.headTurnRate * dt);
        s.headPitch = approach(s.headPitch, s.targetHeadPitch, 3 * dt);
        continue;
      }
      if (turnsWithMotion(s.vx, s.vz, s.dvx, s.dvz)) {
        s.yaw = approachAngle(s.yaw, yawOf(s.vx, s.vz), f.turnRate * dt * Math.min(1.5, 0.4 + sp / 1.5));
      }
      if (s.agent && !s.brain) {
        const rel = wrapAngle(s.agent.lookYaw - s.yaw);
        // Chi porta una pecora si volta tutto dove guarda: è lì che la lancia. Lo stesso chi la tosa.
        if (Math.abs(rel) > (s.carrying >= 0 || s.shearing >= 0 ? this.cfg.carry.turnFrom : f.headYawLimit * 0.8) && sp < 0.25) {
          s.yaw = approachAngle(s.yaw, s.agent.lookYaw, f.standTurnRate * dt);
        }
        s.targetHeadYaw = clamp(wrapAngle(s.agent.lookYaw - s.yaw), -f.headYawLimit, f.headYawLimit);
      } else if (Math.abs(s.targetHeadYaw) > f.headYawLimit * 0.8 && sp < 0.25) {
        // Le pecore normali che si guardano alle spalle ruotano il corpo con la stessa regola.
        const abs = s.yaw + s.targetHeadYaw;
        const ny = approachAngle(s.yaw, abs, f.standTurnRate * dt);
        s.targetHeadYaw -= wrapAngle(ny - s.yaw);
        s.yaw = ny;
      }
      const th = clamp(s.targetHeadYaw, -f.headYawLimit, f.headYawLimit);
      s.headYaw = approach(s.headYaw, th, f.headTurnRate * dt);
      s.headPitch = approach(s.headPitch, s.targetHeadPitch, 3 * dt);
    }
  }

  // --------------------------------------------------------- osservazione

  toPublic(s: Sheep): PublicSheep {
    const a = s.agent;
    return {
      id: s.id, x: s.x, z: s.z, vx: s.vx, vz: s.vz, yaw: s.yaw, headYaw: s.headYaw, headPitch: s.headPitch,
      grazing: s.grazing, bleating: this.time < s.bleatUntil, alive: s.alive, deathTime: s.deathTime, scorched: s.scorched,
      revealed: this.isArmed(s), aimProgress: a ? a.aimT / this.cfg.agent.drawTime : 0, jump: s.jump, dance: s.dance,
      toss: s.toss, carrying: s.carrying, shear: s.shear, shearing: s.shearing, unmasked: this.isUnmasked(s),
    };
  }

  /** Vista di un bot: solo pecore nel campo visivo e non coperte da ostacoli, più i suoni. */
  botView(id: number): BotView {
    const s = this.sheep[id];
    const bc = this.cfg.bots;
    const headYaw = s.yaw + s.headYaw;
    const halfFov = ((bc.fovDeg / 2) * Math.PI) / 180;
    const visible: PublicSheep[] = [];
    for (const o of this.sheep) {
      if (o === s) continue;
      const dx = o.x - s.x;
      const dz = o.z - s.z;
      const d = Math.hypot(dx, dz);
      if (d > bc.viewRange && !(d < bc.gunViewRange && o.agent && o.agent.aimT > 0)) continue;
      if (d > bc.nearSenseRange) {
        const ang = Math.abs(wrapAngle(yawOf(dx, dz) - headYaw));
        if (ang > halfFov) continue;
        if (this.world.rayBlock(s.x, s.z, o.x, o.z) < 0.999) continue;
      }
      visible.push(this.toPublic(o));
    }
    // Chi viene tosato alle spalle non se ne accorge: per lui quel rumore non c'è.
    const snips = this.sheep.filter((o) => o.shearing >= 0 && o !== s && (o.shearing !== id || s.alarmed) && Math.hypot(o.x - s.x, o.z - s.z) < this.cfg.shear.hear)
      .map((o) => ({ x: o.x, z: o.z }));
    const heard: HeardSound[] = this.prevSounds.map((h) => ({ kind: h.kind, x: h.x, z: h.z, time: h.time, fromSelf: h.source === id, faint: h.faint }));
    return {
      now: this.time,
      self: { ...this.toPublic(s), aimT: s.agent?.aimT ?? 0, shearedBy: s.alarmed ? s.shearedBy : -1 },
      snips,
      visible,
      heard,
      onlyAgents: this.onlyAgents,
    };
  }

  /** Le pecore vere sono finite. */
  get onlyAgents(): boolean {
    return !this.sheep.some((s) => s.alive && !s.agent);
  }

  aliveAgents(): Sheep[] {
    return this.sheep.filter((s) => s.agent && s.alive);
  }
}

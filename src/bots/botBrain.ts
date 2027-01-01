import * as Math from '../sim/exactMath';
import type { BotDifficulty, BotProfile, Config, ProfileName } from '../config';
import { CalmBrain, keepsFleeing, newPanicMemory, panicDesire, panicSettled, type PanicMemory } from '../sim/behavior';
import { LateWatch, alarmHeading, followHeading, witnesses } from '../sim/contagion';
import { SHORN, inSight, shearTarget } from '../sim/shear';
import { grabTarget, heldAt, isAloft, landingSpot } from '../sim/carry';
import { clamp, wrapAngle, yawOf, type Vec2 } from '../sim/math';
import { PanicTrack } from '../sim/panicTrack';
import { Rng, deriveSeed } from '../sim/rng';
import { PANIC_KINDS, emptyCommand, type BotView, type Command, type HeardSound, type PanicKind, type PublicSheep } from '../sim/types';
import { newSteer, type World } from '../sim/world';
import { fleeContext, isolationContext, runContext, stareContext, walkContext, type Company } from '../sim/context';
import { chooseShotResponse, guessOrigin, type ShotPlan } from './shotPlan';
import { SheepIdentityMemory, type Trace } from './sheepIdentityMemory';
import { chooseWatch, rollNerve, type WatchChoice } from './watchPlan';

/** Quando ha visto l'ultima volta un certo comportamento, quante volte si è ripetuto e quanto è pesato in questa. */
interface CueMemory {
  last: number;
  times: number;
  amount: number;
}

export type CueName = 'revealed' | 'late' | 'wrongPanic' | 'calmRun' | 'stare' | 'isolated' | 'nonstop' | 'jump' | 'dance' | 'carry' | 'shear' | 'nearShot';

export interface SuspicionRecord {
  value: number;
  cues: Record<CueName, number>;
  stareT: number;
  aloneT: number;
  moveT: number;
  /** Da quanto beve (s): vedi `drinkGrace`. Cala piano, così andare e venire non lo azzera. */
  drinkT: number;
  lastSeen: number;
  /** Dove l'ha vista l'ultima volta. */
  x: number;
  z: number;
  certainAt: number;
  /** Da quanto vede bene la pistola in mano a questa pecora (s). */
  gunT: number;
  /** Memoria di ogni comportamento già notato. */
  seen: Partial<Record<CueName, CueMemory>>;
  /** Quanto erano chiare le prove raccolte, da 0 a 1. */
  clarity: number;
  /** L'ultima volta che l'ha vista in compagnia. */
  company: Company | null;
  /** Quanto è sicuro che sia la pecora di cui ricorda la storia, da 0 a 1. È un'altra cosa rispetto a quanto la sospetta. */
  identity: number;
  /** Il sospettato perso che ha creduto di riconoscere in lei: se si sbagliava, torna a cercarlo. */
  from: Trace | null;
  /** L'ultima volta la vedeva male, e quanta lana aveva. */
  covered: boolean;
  shear: number;
}

/** Da dove crede che sia partito uno sparo altrui. */
interface ShotSource {
  x: number;
  z: number;
  at: number;
  judged: boolean;
}

interface BotPanic {
  kind: PanicKind;
  act: PanicKind;
  x: number;
  z: number;
  heardAt: number;
  /** Quando comincia a scappare; Infinity finché lo spavento non lo raggiunge. */
  reactAt: number;
  /** Falso allarme: quando smette, o null se scappa davvero. */
  until: number | null;
  /** Falso allarme: alza solo la testa. */
  look: boolean;
  faint: boolean;
  /** Ritardo con cui imita le vicine (s). */
  delay: number;
  /** Se non vede correre nessuno, scappa comunque a quest'ora. */
  aloneAt: number;
  ignore: boolean;
  mem: PanicMemory;
  /** Ha già tolto un po' di sospetto a chi è scappato come le altre. */
  judged: boolean;
}

/** Senza carattere: segue solo il livello di difficoltà. Per le prove. */
export const PLAIN: BotProfile = {
  boldness: 0.5, threshold: 1, confidence: 0, restless: 1, cooldown: 1, forget: 1, blend: 0, investigate: 0, chase: 0,
  stalkFrom: 1, scan: 1, slips: 1, waitForPanic: false, hide: 4, caution: 0, paranoia: 0, grab: 0, shear: 0, recognize: 0.6, onLost: 'wait',
};

/** Il livello di difficoltà visto attraverso il carattere. Mira, vista e riflessi restano quelli del livello. */
function withProfile(d: BotDifficulty, p: BotProfile): BotDifficulty {
  return {
    ...d,
    threshold: d.threshold * p.threshold,
    cooldown: d.cooldown * p.cooldown,
    waitForPanic: d.waitForPanic || p.waitForPanic,
    ignoreChance: d.ignoreChance * p.slips,
    wrongReactChance: d.wrongReactChance * p.slips,
    stareChance: d.stareChance * p.slips,
    wanderOffChance: d.wanderOffChance * p.slips,
    straightWalkChance: d.straightWalkChance * p.slips,
  };
}

/**
 * Bot agente. Riceve solo una BotView (niente ruoli) e produce gli stessi
 * Command del giocatore.
 */
export class BotBrain {
  /** Le pecore che sta seguendo con gli occhi. Chi sparisce passa a `memory`. */
  readonly sus = new Map<number, SuspicionRecord>();
  readonly memory: SheepIdentityMemory;
  private nextVanish = 0;
  private readonly calm: CalmBrain;
  /** Ultimo spavento sentito. */
  private panic: BotPanic | null = null;
  private readonly track: PanicTrack;
  /** Spavento da cui sta scappando: resta il precedente finché il nuovo non lo raggiunge. */
  private fleeing: BotPanic | null = null;
  private readonly late: LateWatch;
  private nextSense = 0;
  private aimTarget: number | null = null;
  private engageAt = 0;
  private cooldownUntil = 0;
  private warmupUntil: number;
  private stareAt: number | null = null;
  private stareUntil = 0;
  private nextStareRoll = 0;
  private hideUntil = 0;
  private yaw = 0;
  /** La pecora su cui il paranoico si è fissato, e fino a quando. */
  private obsession = { id: -1, until: 0 };
  private readonly d: BotDifficulty;
  private plan: ShotPlan | null = null;
  private readonly steering = newSteer();
  private lastShot = 0;
  private lastShotHeard = -99;
  private sources: ShotSource[] = [];
  private nextStalk = 0;
  /** Da quando ha un bersaglio ma aspetta un momento meno rischioso. */
  private waitingSince: number | null = null;
  /** Da quando è solo, o null se ha qualcuno vicino. */
  private aloneSince: number | null = null;
  private rejoining = false;
  /** Le pecore in vista che non sono sole, e dove ha visto il gregge l'ultima volta. */
  private grouped = new Set<number>();
  private flockAt: Company | null = null;
  /** Come ha tenuto d'occhio un sospettato la volta prima. */
  private lastWatch: WatchChoice | null = null;
  /** Restando nel gregge: chi sta tenendo d'occhio, e la prossima occhiata. */
  private glance = { id: -1, until: 0, from: 0, to: 0 };
  /** Quando lancia la pecora che porta in braccio. */
  private throwAt = 0;
  /** Ha deciso di darla ai lupi: verso quale recinto va, e da quando la porta. */
  private feast: { yaw: number; from: number } | null = null;
  /** Lo stanno tosando e se n'è accorto: da chi scappa, da quando e fino a quando. */
  private bolt: { x: number; z: number; from: number; until: number } | null = null;
  /** Chi l'ha tosato, anche se lo scopre solo a cose fatte. */
  private shearer = -1;
  private bare = false;
  /** Ha sentito tosare: dove guarda, da quando e fino a quando. */
  private turn = { x: 0, z: 0, from: 0, until: 0 };
  private lastSnip = -99;
  /** Finale: punto del pascolo che sta andando a controllare, e fino a quando. */
  private patrol = { x: 0, z: 0, until: 0 };

  constructor(
    readonly id: number,
    level: BotDifficulty,
    private readonly rng: Rng,
    private readonly cfg: Config,
    private readonly world: World,
    private readonly profile: BotProfile = PLAIN,
  ) {
    const d = withProfile(level, profile);
    this.d = d;
    this.calm = new CalmBrain(rng, cfg);
    this.memory = new SheepIdentityMemory(cfg, world);
    this.late = new LateWatch(cfg);
    this.calm.reset(0, rng.chance(0.6) ? 'graze' : 'idle');
    this.warmupUntil = rng.range(d.warmupMin, d.warmupMax);
    this.cooldownUntil = this.warmupUntil;
    this.lastShot = this.warmupUntil;
    this.track = new PanicTrack(cfg);
  }

  private record(id: number): SuspicionRecord {
    let r = this.sus.get(id);
    if (!r) {
      r = {
        value: 0, stareT: 0, aloneT: 0, moveT: 0, drinkT: 0, lastSeen: 0, x: 0, z: 0, certainAt: -99, gunT: 0, seen: {}, clarity: 0, company: null,
        identity: 1, from: null, covered: false, shear: 0,
        cues: { revealed: 0, late: 0, wrongPanic: 0, calmRun: 0, stare: 0, isolated: 0, nonstop: 0, jump: 0, dance: 0, carry: 0, shear: 0, nearShot: 0 },
      };
      this.sus.set(id, r);
    }
    return r;
  }

  think(view: BotView, dt: number): Command {
    const now = view.now;
    const self = view.self;
    this.yaw = self.yaw;
    const cmd = emptyCommand(this.id, self.yaw + self.headYaw);
    if (!self.alive) return cmd;

    this.hear(view);
    if (now >= this.nextSense) {
      this.sense(view, this.cfg.bots.senseInterval);
      this.nextSense = now + this.cfg.bots.senseInterval;
    }

    const visibleAlive = view.visible.filter((v) => v.alive);

    if (self.toss > 0) {
      this.struggle(view);
      cmd.struggle = this.rng.chance(this.d.struggle * dt);
      return cmd;
    }
    if (self.carrying >= 0) {
      this.carry(cmd, self, visibleAlive, now);
      return cmd;
    }

    this.minded(view);
    if (this.escape(cmd, self, now)) return cmd;

    // ---- ingaggio
    if (this.aimTarget === null && now >= this.cooldownUntil) this.chooseTarget(view, visibleAlive);
    if (this.aimTarget !== null) {
      const t = visibleAlive.find((v) => v.id === this.aimTarget);
      // In braccio a un'altra non è più un bersaglio: il colpo prenderebbe chi la porta.
      if (!t || this.outOfReach(t)) {
        this.aimTarget = null;
        this.cooldownUntil = now + 1.5;
      } else if (now >= this.engageAt) {
        const yaw = yawOf(t.x - self.x, t.z - self.z);
        cmd.aim = true;
        cmd.lookYaw = yaw;
        cmd.aimYaw = yaw + this.rng.gauss() * ((this.d.aimErrorDeg * Math.PI) / 180);
        // Lo stanno guardando prima ancora di puntare: rimette via la pistola e sparisce tra le altre.
        const armedFoe = now - this.record(t.id).certainAt < 1.5;
        if (this.profile.caution && !armedFoe && self.aimT < this.cfg.agent.drawTime * 0.6 && this.exposure(self, t, visibleAlive, now) * this.profile.caution > this.cfg.bots.risk.abort) {
          this.aimTarget = null;
          this.cooldownUntil = now + this.cfg.bots.risk.abortPause;
          this.hideUntil = now + this.profile.hide;
          return emptyCommand(this.id, self.yaw + self.headYaw);
        }
        const drawn = self.aimT >= this.cfg.agent.drawTime - 1e-6 && now >= this.engageAt + this.cfg.agent.drawTime + 0.15;
        if (drawn && this.covered(self, t, visibleAlive)) {
          // Con una pecora in mezzo colpirebbe quella: aspetta un varco, poi rinuncia.
          if (now > this.engageAt + this.cfg.bots.hunt.holdFire) {
            this.aimTarget = null;
            this.cooldownUntil = now + 2;
            this.hideUntil = now + 4;
          }
        } else if (drawn) {
          cmd.fire = true;
          const rec = this.record(t.id);
          rec.value *= 0.3;
          this.aimTarget = null;
          this.cooldownUntil = now + this.d.cooldown * this.rng.range(0.8, 1.3);
          this.hideUntil = now + this.profile.hide;
        }
        return cmd;
      }
    }

    // ---- finale: solo agenti, inutile fingere
    if (view.onlyAgents) {
      this.hunt(cmd, self, visibleAlive, now);
      return cmd;
    }

    // ---- sparo altrui: rincorre subito chi ha sparato
    this.updatePlan(self, visibleAlive, now);
    if (this.plan?.choice === 'chase' && now >= this.plan.startAt) {
      this.approach(cmd, self, this.plan, this.cfg.flock.runSpeed, now);
      return cmd;
    }

    // ---- movimento: imita il panico o la calma
    this.catchPanic(self, visibleAlive, now);
    const p = this.fleeing;
    if (p) {
      const avgSpeed = visibleAlive.length
        ? visibleAlive.reduce((acc, v) => acc + Math.hypot(v.vx, v.vz), 0) / visibleAlive.length
        : 0;
      const elapsed = now - p.heardAt;
      if (p.until !== null ? now > p.until : (elapsed > 4 && avgSpeed < 1.0) || elapsed > 9) {
        this.fleeing = null;
        if (this.panic === p) this.panic = null;
        this.calm.reset(now, 'idle');
      } else {
        const centroid = this.centroid(self, visibleAlive, this.cfg.panic.compactRadius);
        const des = p.look
          ? { vx: 0, vz: 0, look: p }
          : panicDesire(p.act, p, self, now, this.world, centroid, p.mem, this.rng, this.cfg);
        this.applyVelocity(cmd, des.vx, des.vz);
        cmd.lookYaw = des.look ? yawOf(des.look.x - self.x, des.look.z - self.z) : self.yaw;
        cmd.lookPitch = this.cfg.panic.headPitch;
        // Chi indaga scappa col gregge, ma si volta a cercare la pistola.
        if (this.plan?.choice === 'investigate') cmd.lookYaw = yawOf(this.plan.x - self.x, this.plan.z - self.z);
        // Saltare tradisce: lo fa solo quando è già allo scoperto.
        const jc = this.cfg.jump;
        cmd.jump = self.revealed && Math.hypot(self.vx, self.vz) > jc.rollMinSpeed && this.rng.chance(jc.botPerSecond * dt);
        return cmd;
      }
    }

    if (self.shearing >= 0) {
      // Tosa e basta: se intanto deve sparare o scappare, muovendosi smette da sé.
      const t = visibleAlive.find((v) => v.id === self.shearing);
      if (t) cmd.lookYaw = yawOf(t.x - self.x, t.z - self.z);
      return cmd;
    }

    this.slipAway(self, visibleAlive, now);
    if (now < this.hideUntil) {
      // Dopo aver sparato: torna in mezzo al gregge.
      const c = this.centroid(self, visibleAlive, 25);
      if (c) {
        const dx = c.x - self.x;
        const dz = c.z - self.z;
        const d = Math.hypot(dx, dz);
        if (d > 2) {
          const w = this.cfg.flock.walkSpeed;
          const [vx, vz] = this.world.steer(this.steering, self.x, self.z, (dx / d) * w, (dz / d) * w, c.x, c.z);
          this.applyVelocity(cmd, vx, vz);
          cmd.lookYaw = yawOf(vx, vz);
          return cmd;
        }
      }
    }

    if (this.considerShear(cmd, self, visibleAlive, now, dt)) return cmd;

    if (!this.plan) {
      // Chi sta andando a bere, come le pecore vere, torna nel gregge dopo.
      if (this.calm.state !== 'drink' && this.rejoin(cmd, self, visibleAlive, now)) return cmd;
      this.considerWatching(self, visibleAlive, now);
    }
    if (this.plan) {
      // Passata la paura, chi indaga torna al passo verso il punto dello sparo.
      this.approach(cmd, self, this.plan, this.cfg.flock.walkSpeed * this.cfg.behavior.walkSpeedMax, now);
      return cmd;
    }

    if (this.considerGrab(cmd, self, visibleAlive, now, dt)) return cmd;

    const intent = this.calm.update(now, dt, { x: self.x, z: self.z, yaw: self.yaw }, visibleAlive, this.world, {
      straightWalkChance: this.d.straightWalkChance,
      wanderOffChance: this.d.wanderOffChance,
    });
    this.applyVelocity(cmd, intent.vx, intent.vz);
    cmd.graze = intent.graze;
    cmd.bleat = intent.bleat;
    cmd.lookPitch = intent.graze ? -1 : intent.headPitch;
    cmd.lookYaw = self.yaw + intent.headYawRel;

    // Errore umano: fissare il sospettato principale.
    if (now >= this.nextStareRoll) {
      this.nextStareRoll = now + 3;
      const top = this.topSuspect(visibleAlive);
      if (top && top.rec.value > 20 && this.rng.chance(this.d.stareChance)) {
        this.stareAt = top.v.id;
        this.stareUntil = now + this.rng.range(3, 6);
      }
    }
    if (this.stareAt !== null && now < this.stareUntil && !intent.graze) {
      const t = visibleAlive.find((v) => v.id === this.stareAt);
      if (t) cmd.lookYaw = yawOf(t.x - self.x, t.z - self.z);
    } else if (now < this.glance.until && !intent.graze) this.peek(cmd, self, visibleAlive, now);
    if (now >= this.turn.from && now < this.turn.until && !intent.graze) cmd.lookYaw = yawOf(this.turn.x - self.x, this.turn.z - self.z);
    return cmd;
  }

  /** L'hanno preso in braccio: chi lo tiene è di certo un agente. Appena rimesso a terra può sparargli. */
  private struggle(view: BotView): void {
    const { now, self } = view;
    this.aimTarget = null;
    this.plan = null;
    this.throwAt = 0;
    const thief = view.visible.find((v) => v.alive && v.carrying === self.id);
    if (thief) {
      const rec = this.record(thief.id);
      rec.certainAt = now;
      rec.value = Math.max(rec.value, 150);
      rec.cues.carry += this.cfg.bots.cues.carrying * this.cfg.bots.senseInterval;
      // Per lui la tregua dell'inizio è finita.
      this.warmupUntil = Math.min(this.warmupUntil, now);
    }
    this.cooldownUntil = Math.max(this.warmupUntil, now + this.d.reactMax * 0.5);
    this.calm.reset(now, 'idle');
  }

  /** Tosature: chi lo sta tosando, se se ne accorge, e quelle che sente lì vicino. */
  private minded(view: BotView): void {
    const { now, self } = view;
    const c = this.cfg.shear;
    if (view.snips.length && now - this.lastSnip > 1 && self.shearing < 0 && this.rng.chance(c.lookChance)) {
      const from = now + this.rng.range(0.2, 1);
      this.turn = { ...this.rng.pick(view.snips), from, until: from + this.rng.range(c.lookMin, c.lookMax) };
    }
    if (view.snips.length) this.lastSnip = now;

    const by = view.visible.find((v) => v.alive && v.shearing === self.id);
    if (by) this.shearer = by.id;
    if (self.shearedBy >= 0) {
      this.accuse(self.shearedBy, now);
      if (!this.bolt && by) {
        const from = now + this.rng.range(this.d.reactMin, this.d.reactMax) * c.botReact;
        this.bolt = { x: by.x, z: by.z, from, until: from + c.boltTime };
        // Per lui la tregua dell'inizio è finita: appena al sicuro può rispondere.
        this.warmupUntil = Math.min(this.warmupUntil, now);
        this.cooldownUntil = Math.max(this.warmupUntil, this.bolt.until);
      }
    }
    // Rimasto senza lana, ormai sa chi è stato: può solo difendersi.
    if (self.unmasked && !this.bare && this.shearer >= 0) {
      this.accuse(this.shearer, now);
      this.warmupUntil = Math.min(this.warmupUntil, now);
      this.cooldownUntil = Math.min(this.cooldownUntil, now + this.d.reactMax * 0.5);
    }
    this.bare = self.unmasked;
    if (self.shear === 0) this.shearer = -1;
  }

  /** L'ha visto fare una cosa che fanno solo gli agenti, e l'ha fatta a lui. */
  private accuse(id: number, now: number): void {
    const rec = this.record(id);
    rec.certainAt = now;
    rec.value = Math.max(rec.value, 150);
    rec.cues.shear += this.cfg.bots.cues.shearing * this.cfg.bots.senseInterval;
  }

  /** Si è accorto che lo tosano: scappa prima che gli si vedano gli occhiali. */
  private escape(cmd: Command, self: PublicSheep, now: number): boolean {
    const b = this.bolt;
    if (!b || now < b.from) return false;
    if (now >= b.until) {
      this.bolt = null;
      this.calm.reset(now, 'idle');
      return false;
    }
    this.aimTarget = null;
    const d = Math.hypot(self.x - b.x, self.z - b.z) || 1;
    const [ux, uz] = [(self.x - b.x) / d, (self.z - b.z) / d];
    // Alla stessa andatura delle pecore vere che scappano da chi le tosa.
    const v = this.cfg.shear.boltSpeed;
    const [vx, vz] = this.world.avoid(self.x, self.z, ux * v, uz * v, self.x + ux * 5, self.z + uz * 5);
    this.applyVelocity(cmd, vx, vz);
    cmd.lookYaw = self.yaw;
    cmd.lookPitch = this.cfg.panic.headPitch;
    return true;
  }

  /** Porta un sospettato lontano dal gregge e lo lancia ancora più in là, dove si vede bene cosa fa. */
  private carry(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): void {
    const c = this.cfg.carry;
    if (this.throwAt === 0) {
      this.throwAt = now + this.rng.range(c.botHoldMin, c.botHoldMax);
      const sure = this.suspicionOf(self.carrying) >= this.d.threshold * this.cfg.wolves.botSuspect;
      const yaw = sure ? this.nearFence(self) : null;
      this.feast = yaw === null ? null : { yaw, from: now };
    }
    if (this.feast && this.toTheWolves(cmd, self, this.feast, now)) return;
    const mid = this.centroid(self, vs.filter((v) => v.id !== self.carrying), 15);
    const away = mid ? yawOf(self.x - mid.x, self.z - mid.z) : self.yaw;
    // Contro il recinto non c'è un «lontano»: lancia verso il centro.
    const { halfW, halfD } = this.world;
    const tight = Math.abs(self.x + Math.sin(away) * 5) > halfW || Math.abs(self.z + Math.cos(away) * 5) > halfD;
    const yaw = tight ? yawOf(-self.x, -self.z) : away;
    const w = this.cfg.flock.walkSpeed;
    const [vx, vz] = this.world.avoid(self.x, self.z, Math.sin(yaw) * w, Math.cos(yaw) * w, self.x + Math.sin(yaw) * 5, self.z + Math.cos(yaw) * 5);
    this.applyVelocity(cmd, vx, vz);
    cmd.lookYaw = yaw;
    if (now < this.throwAt) return;
    cmd.grab = true;
    cmd.lookPitch = this.rng.range(-0.5, 0);
    // Ai lupi ci manda solo i sospettati quasi certi (`toTheWolves`).
    if (landingSpot(heldAt(self, this.cfg), yaw, cmd.lookPitch, this.world, this.cfg).out) cmd.lookYaw = yawOf(-self.x, -self.z);
    this.throwAt = 0;
    // L'hanno visto tutti: sparisce tra le altre.
    this.hideUntil = now + this.profile.hide;
  }

  /** Verso quale lato il recinto è abbastanza vicino da portarci una pecora, o null. */
  private nearFence(self: Vec2): number | null {
    const w = this.cfg.wolves;
    let best: number | null = null;
    let least = w.botReach + w.botWalk;
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
      const gap = this.world.edge(self.x, self.z, dx, dz);
      const near = Math.max(0, gap - 2);
      if (gap >= least || !landingSpot({ x: self.x + dx * near, z: self.z + dz * near }, yaw, 0, this.world, this.cfg).out) continue;
      least = gap;
      best = yaw;
    }
    return best;
  }

  /** Porta la pecora al recinto e la lancia di là appena può. Falso se ci mette troppo: allora la lancia e basta. */
  private toTheWolves(cmd: Command, self: PublicSheep, plan: { yaw: number; from: number }, now: number): boolean {
    const held = now - plan.from - this.cfg.carry.liftTime - 0.2;
    if (held > this.cfg.wolves.botHold) {
      this.feast = null;
      return false;
    }
    const w = this.cfg.flock.walkSpeed;
    const [dx, dz] = [Math.sin(plan.yaw), Math.cos(plan.yaw)];
    const gap = Math.max(0.5, this.world.edge(self.x, self.z, dx, dz));
    const [vx, vz] = this.world.avoid(self.x, self.z, dx * w, dz * w, self.x + dx * gap, self.z + dz * gap);
    this.applyVelocity(cmd, vx, vz);
    cmd.lookYaw = plan.yaw;
    cmd.lookPitch = 0;
    const near = held >= this.cfg.wolves.holdMin && gap <= this.cfg.wolves.botReach;
    if (!near || !landingSpot(heldAt(self, this.cfg), plan.yaw, 0, this.world, this.cfg).out) return true;
    cmd.grab = true;
    this.throwAt = 0;
    this.feast = null;
    this.hideUntil = now + this.profile.hide;
    return true;
  }

  /** In braccio o in volo il colpo prenderebbe altro; oltre il recinto ci pensano i lupi. */
  private outOfReach(v: PublicSheep): boolean {
    return isAloft(v.toss) || this.world.beyond(v.x, v.z) > 0.3;
  }

  /** Ha un sospettato a un passo: chi ne ha il carattere ogni tanto lo prende in braccio. */
  private considerGrab(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number, dt: number): boolean {
    if (!this.profile.grab || now < this.cooldownUntil || self.aimProgress > 0 || self.grazing) return false;
    const id = grabTarget(self, self.yaw + self.headYaw, vs, this.cfg);
    if (id === null || this.suspicionOf(id) < this.d.threshold * this.cfg.carry.botSuspect) return false;
    // Vicino al recinto è un'occasione: di là ci sono i lupi.
    const eager = this.nearFence(self) === null ? 1 : this.cfg.wolves.botEager;
    if (!this.rng.chance(this.profile.grab * eager * dt)) return false;
    cmd.grab = true;
    this.throwAt = 0;
    return true;
  }

  /** Ha un sospettato a un passo: per togliersi il dubbio lo tosa, meglio se quello guarda altrove. */
  private considerShear(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number, dt: number): boolean {
    const c = this.cfg.shear;
    if (!this.profile.shear || now < this.cooldownUntil || self.aimProgress > 0 || self.grazing) return false;
    const id = shearTarget(self, self.yaw + self.headYaw, vs, this.cfg);
    if (id === null || this.doubtOf(id, now) < this.d.threshold * c.botSuspect) return false;
    const v = vs.find((o) => o.id === id)!;
    // Se corre non si lascia tosare.
    if (Math.hypot(v.vx, v.vz) > this.cfg.bots.cues.walkingSpeed) return false;
    if (!this.rng.chance(this.profile.shear * (inSight(v, self, this.cfg) ? c.botFront : 1) * dt)) return false;
    cmd.shear = true;
    return true;
  }

  /** Dal gregge, ogni tanto, una breve occhiata a chi sospetta. */
  private peek(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): void {
    const w = this.cfg.bots.watch;
    const g = this.glance;
    if (now < g.from) return;
    if (now > g.to) {
      g.from = now + w.glanceEvery * this.rng.range(0.6, 1.4);
      g.to = g.from + this.rng.range(w.glanceMin, w.glanceMax);
      return;
    }
    const t = vs.find((v) => v.id === g.id);
    if (t) cmd.lookYaw = yawOf(t.x - self.x, t.z - self.z);
  }

  private applyVelocity(cmd: Command, vx: number, vz: number): void {
    const f = this.cfg.flock;
    const sp = Math.hypot(vx, vz);
    if (sp < 1e-3) return;
    if (sp > f.walkSpeed * 1.02) {
      cmd.run = true;
      const m = Math.min(1, sp / f.runSpeed);
      cmd.moveX = (vx / sp) * m;
      cmd.moveZ = (vz / sp) * m;
    } else {
      cmd.moveX = vx / f.walkSpeed;
      cmd.moveZ = vz / f.walkSpeed;
    }
  }

  private centroid(self: Vec2, vs: PublicSheep[], radius: number): Vec2 | null {
    let cx = self.x;
    let cz = self.z;
    let n = 1;
    for (const v of vs) {
      if (Math.hypot(v.x - self.x, v.z - self.z) < radius) {
        cx += v.x;
        cz += v.z;
        n++;
      }
    }
    return n > 1 ? { x: cx / n, z: cz / n } : null;
  }

  /** Va verso il punto dello sparo; arrivato, si ferma e si guarda intorno. */
  private approach(cmd: Command, self: PublicSheep, plan: ShotPlan, speed: number, now: number): void {
    const dx = plan.x - self.x;
    const dz = plan.z - self.z;
    const d = Math.hypot(dx, dz) || 1;
    cmd.lookYaw = yawOf(dx, dz);
    if (plan.arrivedAt !== null) {
      const c = this.cfg.bots.shotPlan;
      if (plan.lost && this.inspect(cmd, self, plan.lost, now - plan.arrivedAt)) return;
      if (plan.choice === 'stalk' || plan.choice === 'reposition') return;
      // Un'occhiata da una parte, una dall'altra, poi al centro.
      // Chi si ferma di più tiene ogni sguardo più a lungo.
      const side = [1, -1, 0][Math.min(2, Math.floor((now - plan.arrivedAt) / (c.scanHold * this.profile.scan)))];
      cmd.lookYaw += side * c.scanAngle;
      return;
    }
    if (plan.leg) {
      const w = this.cfg.bots.watch;
      if (now >= plan.leg.until) {
        const graze = !plan.leg.graze;
        plan.leg = { graze, until: now + (graze ? this.rng.range(w.grazeMin, w.grazeMax) : this.rng.range(w.legMin, w.legMax)) };
      }
      if (plan.leg.graze) {
        cmd.graze = true;
        cmd.lookYaw = self.yaw;
        cmd.lookPitch = -1;
        return;
      }
    }
    const [vx, vz] = this.world.steer(this.steering, self.x, self.z, (dx / d) * speed, (dz / d) * speed, plan.x, plan.z);
    this.applyVelocity(cmd, vx, vz);
  }

  /**
   * L'avvio tranquillo è una tregua: chi spara nel recinto prima che i bot possano farlo la rompe
   * per tutti, altrimenti potrebbe colpirli senza rischiare niente.
   */
  private endTruce(shot: Vec2, now: number): void {
    if (now >= this.d.warmupMin || Math.abs(shot.x) > this.world.halfW || Math.abs(shot.z) > this.world.halfD) return;
    const until = now + this.rng.range(this.d.reactMin, this.d.reactMax);
    if (until >= this.warmupUntil) return;
    this.warmupUntil = until;
    this.cooldownUntil = until;
  }

  /** Quanto la partita è ferma, da 0 a 1. */
  private restlessness(now: number): number {
    const h = this.cfg.bots.hunt;
    return clamp((now - this.lastShot - h.quietStart) / h.quietRamp, 0, 1);
  }

  /** Sospetto necessario per sparare: scende se da tanto non succede niente. */
  private threshold(now: number): number {
    return this.d.threshold * (1 - this.cfg.bots.hunt.thresholdDrop * Math.min(1.5, this.profile.restless * this.restlessness(now)));
  }

  /**
   * Ha un sospettato fuori tiro o la partita è ferma: valuta se tenerlo d'occhio da dov'è, avvicinarsi al riparo
   * delle altre o uscire allo scoperto. Andargli incontro da solo lo tradirebbe quanto lui.
   */
  private considerWatching(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const h = this.cfg.bots.hunt;
    const w = this.cfg.bots.watch;
    if (now < this.nextStalk || now < this.cooldownUntil) return;
    this.nextStalk = now + h.stalkEvery * this.rng.range(0.7, 1.5);
    const top = this.knownSuspect(now);
    // Chi è già molto sospetto ma fuori tiro si va a cercare subito, gli altri solo se la partita è ferma.
    const restless = this.restlessness(now);
    if (!top || top.value < this.d.threshold * (restless > 0 ? Math.min(1, h.stalkFrom * this.profile.stalkFrom) : 1)) return;
    const dx = self.x - top.x;
    const dz = self.z - top.z;
    const dist = Math.hypot(dx, dz);
    if (dist < h.stalkDist) return;
    const close = { x: top.x + (dx / dist) * h.stalkDist, z: top.z + (dz / dist) * h.stalkDist };
    const shelter = this.shelter(self, top, dist, vs);
    const suspect = vs.find((v) => v.id === top.id);
    const look = suspect ? suspect.yaw + suspect.headYaw : 0;
    const nerve = rollNerve(this.profile.boldness, this.rng, this.cfg);
    let choice = chooseWatch({
      profile: this.profile,
      evidence: top.value / this.d.threshold,
      restless,
      gap: Math.min(nerve, this.gap(close, top.id, vs)),
      watched: !!suspect && !suspect.grazing && (Math.sin(look) * dx + Math.cos(look) * dz) / dist > Math.cos((this.cfg.bots.risk.eyesDeg * Math.PI) / 180),
      taken: vs.some((v) => v.id !== top.id && !this.grouped.has(v.id) && Math.hypot(v.x - top.x, v.z - top.z) < w.takenDist),
      chaos: this.track.since(now) < this.cfg.bots.risk.chaosTime,
      gain: shelter && shelter.gain,
      last: this.lastWatch,
    }, this.rng, this.cfg);
    // Chi l'ha perso e vuole ritrovarlo non resta a guardare: dal suo posto non c'è più niente da vedere.
    const { onLost } = this.profile;
    if (top.lost && onLost === 'rush') choice = 'open';
    else if (top.lost && onLost === 'verify' && choice === 'stay') choice = shelter ? 'cover' : 'open';
    this.lastWatch = choice;
    this.glance = { id: top.id, until: now + this.rng.range(w.stayMin, w.stayMax), from: now, to: now + this.rng.range(w.glanceMin, w.glanceMax) };
    if (choice === 'stay') {
      this.nextStalk = this.glance.until;
    } else if (choice === 'cover' && shelter) {
      this.plan = { choice: 'cover', target: top.id, lost: top.lost, beside: shelter.id, x: shelter.x, z: shelter.z, startAt: now, until: now + h.stalkTime, arrivedAt: null };
    } else {
      this.plan = {
        choice: 'stalk', target: top.id, lost: top.lost, x: top.x, z: top.z, startAt: now, until: now + h.stalkTime, arrivedAt: null,
        nerve, leg: top.lost && onLost === 'rush' ? undefined : { graze: false, until: now + this.rng.range(w.legMin, w.legMax) },
      };
    }
  }

  /** Quanto dista `p` dal gregge (m), senza contare `except`. Se non lo vede usa il ricordo. */
  private gap(p: Vec2, except: number, vs: PublicSheep[]): number {
    let best = this.flockAt ? Math.hypot(this.flockAt.x - p.x, this.flockAt.z - p.z) : Infinity;
    for (const v of vs) if (v.id !== except && this.grouped.has(v.id)) best = Math.min(best, Math.hypot(v.x - p.x, v.z - p.z));
    // Finito il gregge non c'è più niente da cui allontanarsi.
    return best === Infinity ? 0 : best;
  }

  /** Una pecora in compagnia, più vicina al sospettato, accanto a cui guardarlo senza dare nell'occhio. */
  private shelter(self: PublicSheep, suspect: { id: number; x: number; z: number }, dist: number, vs: PublicSheep[]): (Vec2 & { id: number; gain: number }) | null {
    const w = this.cfg.bots.watch;
    let best: (Vec2 & { id: number; gain: number }) | null = null;
    let bestScore = 0;
    for (const v of vs) {
      if (v.id === suspect.id || !this.grouped.has(v.id)) continue;
      const gain = dist - Math.hypot(v.x - suspect.x, v.z - suspect.z);
      if (gain < w.gainMin) continue;
      // Per arrivarci non deve attraversare il prato da solo.
      if (this.gap({ x: (self.x + v.x) / 2, z: (self.z + v.z) / 2 }, suspect.id, vs) > w.safeGap) continue;
      // Non sempre la più avanzata, o si saprebbe dove cercarlo.
      const score = gain * this.rng.range(0.5, 1);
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
    const k = this.cfg.bots.watch.besideDist / (Math.hypot(dx, dz) || 1);
    return this.world.clampInside(v.x + dx * k, v.z + dz * k, 1);
  }

  /** Chi, tra le pecore in vista, ne ha un'altra vicina: solo quelle fanno gregge. */
  private noteFlock(self: PublicSheep, alive: PublicSheep[], now: number): void {
    const c = this.cfg.bots.rejoin;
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

  /** Il più sospetto tra chi vede e chi ha perso di vista: di questi sa solo dove potrebbero essere. */
  private knownSuspect(now: number): { id: number; x: number; z: number; value: number; lost?: Trace } | null {
    let best: { id: number; x: number; z: number; value: number; lost?: Trace } | null = null;
    for (const [id, r] of this.sus) if (r.value > (best?.value ?? 0)) best = { id, x: r.x, z: r.z, value: r.value };
    const c = this.cfg.bots.identity;
    const { onLost } = this.profile;
    for (const t of this.memory.traces) {
      if (t.checked || t.rec.value <= (best?.value ?? 0) || now - t.lostAt > (onLost === 'verify' ? c.verify : c.search)) continue;
      if (onLost === 'vanish' || (onLost === 'wait' && this.memory.confidence(t, now) < c.sureEnough)) continue;
      best = { id: -1, x: t.x, z: t.z, value: t.rec.value, lost: t };
    }
    return best;
  }

  /** Arrivato dove ha perso il sospettato, guarda a turno chi potrebbe essere. */
  private inspect(cmd: Command, self: PublicSheep, t: Trace, since: number): boolean {
    const ids = [...t.hypotheses.keys()];
    if (!ids.length) return false;
    const r = this.sus.get(ids[Math.floor(since / this.cfg.bots.shotPlan.scanHold) % ids.length]);
    if (!r) return false;
    cmd.lookYaw = yawOf(r.x - self.x, r.z - self.z);
    return true;
  }

  /** Finale tra soli agenti: va verso il più vicino che vede, o perlustra il pascolo. */
  private hunt(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): void {
    const c = this.cfg.bots.showdown;
    const far = (p: Vec2): number => Math.hypot(p.x - self.x, p.z - self.z);
    let to: Vec2 = this.patrol;
    if (vs.length) {
      to = vs.reduce((a, b) => (far(b) < far(a) ? b : a));
      // Perso di vista, riparte da dove l'ha visto.
      this.patrol = { x: to.x, z: to.z, until: now + c.patrolTime };
      if (far(to) < c.closeIn && this.world.rayBlock(self.x, self.z, to.x, to.z) > 0.999) {
        cmd.lookYaw = yawOf(to.x - self.x, to.z - self.z);
        return;
      }
    } else if (now > this.patrol.until || far(this.patrol) < 2) {
      const { halfW, halfD } = this.world;
      to = this.world.clampInside(this.rng.range(-halfW, halfW), this.rng.range(-halfD, halfD), 2);
      this.patrol = { x: to.x, z: to.z, until: now + c.patrolTime };
    }
    const dx = to.x - self.x;
    const dz = to.z - self.z;
    const d = Math.hypot(dx, dz) || 1;
    const sp = this.cfg.flock.runSpeed;
    const [vx, vz] = this.world.steer(this.steering, self.x, self.z, (dx / d) * sp, (dz / d) * sp, to.x, to.z);
    this.applyVelocity(cmd, vx, vz);
    cmd.lookYaw = yawOf(vx, vz);
  }

  /** Rimasto solo, torna al passo verso il gregge. */
  private rejoin(cmd: Command, self: PublicSheep, vs: PublicSheep[], now: number): boolean {
    const c = this.cfg.bots.rejoin;
    // Accanto a una pecora isolata si è isolati in due: conta solo chi è con altre, finché si sa dov'è il gregge.
    const flock = vs.filter((v) => this.grouped.has(v.id));
    let nearest = Infinity;
    let mate: Vec2 | null = null;
    for (const v of flock.length || this.flockAt ? flock : vs) {
      const d = Math.hypot(v.x - self.x, v.z - self.z);
      if (d < nearest) {
        nearest = d;
        mate = v;
      }
    }
    mate ??= this.flockAt;
    if (mate === this.flockAt && mate) nearest = Math.hypot(mate.x - self.x, mate.z - self.z);
    if (nearest > c.aloneDist) this.aloneSince ??= now;
    else this.aloneSince = null;
    if (this.aloneSince !== null && now - this.aloneSince > c.patience * this.d.reactMax) this.rejoining = true;
    if (nearest < c.nearDist) this.rejoining = false;
    if (!this.rejoining) return false;
    const to = mate ?? this.world.flockStart;
    const dx = to.x - self.x;
    const dz = to.z - self.z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return false;
    const w = this.cfg.flock.walkSpeed * this.cfg.behavior.walkSpeedMax;
    const [vx, vz] = this.world.steer(this.steering, self.x, self.z, (dx / d) * w, (dz / d) * w, to.x, to.z);
    this.applyVelocity(cmd, vx, vz);
    cmd.lookYaw = yawOf(vx, vz);
    return true;
  }

  private hear(view: BotView): void {
    for (const h of view.heard) {
      this.track.hear(h.faint, view.now);
      if (h.faint) {
        this.hearFaint(h, view.now);
        continue;
      }
      if (h.kind === 'shot') this.plan = h.fromSelf ? null : this.planFor(view, h);
      // Passato lo spavento riprende la caccia.
      else if (this.plan?.choice === 'stalk') this.plan.until += this.cfg.panic.durationMax;
      else this.plan = null;
      if (h.kind === 'shot') {
        this.endTruce(h, view.now);
        this.lastShotHeard = view.now;
        this.lastShot = Math.max(this.warmupUntil, view.now);
      }
      // Con due spaventi insieme fa come le pecore: a volte continua a seguire il primo.
      const old = this.fleeing;
      if (old && !old.faint && !old.ignore && !h.fromSelf && view.now - old.heardAt < this.cfg.panic.durationMin
        && keepsFleeing(old, h, view.self, this.rng, this.cfg)) continue;
      const d = this.d;
      let act: PanicKind = h.kind;
      let ignore = false;
      let delay = this.rng.range(d.reactMin, d.reactMax);
      if (h.fromSelf) {
        delay = 0.3;
      } else if (this.plan?.direct || this.rng.chance(d.ignoreChance)) {
        ignore = true;
      } else if (this.rng.chance(d.wrongReactChance)) {
        act = this.rng.pick(PANIC_KINDS.filter((k) => k !== h.kind));
      }
      const p = this.cfg.panic;
      // Lontano dallo spavento aspetta l'onda: partire prima delle vicine lo tradirebbe.
      const direct = h.fromSelf || witnesses(h.kind, h, view.self, this.cfg) || (h.kind === 'thunder' && this.rng.chance(p.thunderDirect));
      this.late.heard(h.kind, h.x, h.z, view.now);
      this.panic = {
        kind: h.kind, act, x: h.x, z: h.z, heardAt: view.now, ignore, delay, until: null, look: false, faint: false,
        reactAt: direct ? view.now + delay : Infinity,
        aloneAt: view.now + Math.max(delay, this.rng.range(p.aloneMin, p.aloneMax)),
        mem: newPanicMemory(this.rng, this.cfg), judged: false,
      };
    }
  }

  /** Falso allarme: scatta, alza la testa o lascia perdere come le pecore. Se ci casca scappa davvero, e si nota. */
  private hearFaint(h: HeardSound, now: number): void {
    if (this.fleeing && !this.fleeing.faint) return;
    const e = this.cfg.panic.events;
    const reactAt = now + this.rng.range(this.d.reactMin, this.d.reactMax);
    const fooled = this.rng.chance(this.d.wrongReactChance);
    const r = fooled ? 0 : this.rng.next();
    this.panic = {
      kind: h.kind, act: h.kind, x: h.x, z: h.z, heardAt: now, reactAt, delay: 0, aloneAt: reactAt, judged: true, faint: true,
      until: fooled ? null : Math.max(reactAt + 0.3, now + this.rng.range(e.faintMin, e.faintMax) + e.faintCalm * 0.75),
      look: r >= e.faintRun, ignore: r >= e.faintRun + e.faintLook, mem: newPanicMemory(this.rng, this.cfg),
    };
  }

  /** Comincia a scappare quando lo spavento lo raggiunge: da sé, o vedendo correre una vicina. */
  private catchPanic(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const p = this.panic;
    if (!p || p.ignore || this.fleeing === p) return;
    if (p.reactAt === Infinity) {
      const heading = alarmHeading(self, vs, this.cfg);
      if (heading) {
        p.reactAt = now + p.delay;
        followHeading(p.mem, p, self, heading, p.reactAt, this.rng, this.cfg);
      } else if (now >= p.aloneAt) p.reactAt = now;
    }
    if (now >= p.reactAt) this.fleeing = p;
  }

  /** Sente uno sparo altrui e decide: mimetizzarsi (null), indagare o rincorrere. */
  private planFor(view: BotView, h: Vec2): ShotPlan | null {
    const now = view.now;
    const self = view.self;
    // Spari fuori dal recinto: non c'è nessuno da scoprire.
    if (Math.abs(h.x) > this.world.halfW || Math.abs(h.z) > this.world.halfD) return null;
    const c = this.cfg.bots.shotPlan;
    const s = this.cfg.bots.source;
    const dist = Math.hypot(h.x - self.x, h.z - self.z);
    const guess = guessOrigin(h, dist, this.rng, this.cfg);
    const p = this.world.clampInside(guess.x, guess.z, 1);
    this.sources = this.sources.filter((o) => now - o.at < s.remember);
    const again = this.sources.filter((o) => Math.hypot(o.x - p.x, o.z - p.z) < s.sameSpot).length;
    this.sources.push({ x: p.x, z: p.z, at: now, judged: false });
    const flock = this.centroid(self, view.visible.filter((v) => v.alive), this.cfg.bots.viewRange);
    const away = flock !== null && Math.hypot(flock.x - p.x, flock.z - p.z) > s.awayFromFlock;
    const choice = chooseShotResponse({
      dist,
      boldness: this.profile.boldness,
      bias: this.profile,
      ready: now >= this.cooldownUntil - 1,
      exposed: self.revealed,
      sawGun: view.visible.some((v) => v.alive && now - this.record(v.id).certainAt < 1.5),
      progress: Math.min(1, now / this.cfg.sim.matchDuration),
      pull: s.pull * Math.min(again, s.pullMax) + (away ? s.away : 0),
    }, this.rng, this.cfg);
    if (choice === 'blend') return null;
    return {
      choice, direct: again > 0, x: p.x, z: p.z, arrivedAt: null,
      startAt: now + this.rng.range(this.d.reactMin, this.d.reactMax),
      until: now + (choice === 'chase' ? (again > 0 ? s.approachTime : c.chaseTime) : c.investigateTime + c.scanTime * (this.profile.scan - 1)),
    };
  }

  private updatePlan(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const plan = this.plan;
    if (!plan) return;
    const c = this.cfg.bots.shotPlan;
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
    const armed = vs.find((v) => now - this.record(v.id).certainAt < 0.5);
    if (armed && plan.choice !== 'cover') {
      plan.x = armed.x;
      plan.z = armed.z;
      plan.arrivedAt = null;
    }
    const arrive = { stalk: this.cfg.bots.hunt.stalkDist, cover: 1, reposition: 1, investigate: c.arriveDist, chase: c.arriveDist }[plan.choice];
    const fleeing = plan.choice === 'investigate' && this.panic !== null;
    if (plan.arrivedAt === null && !fleeing && Math.hypot(plan.x - self.x, plan.z - self.z) < arrive) plan.arrivedAt = now;
    // Più in là non se la sente: si ferma e guarda da qui.
    if (plan.arrivedAt === null && plan.nerve !== undefined && !armed && plan.target !== undefined && this.gap(self, plan.target, vs) > plan.nerve) plan.arrivedAt = now;
    // L'ha guardato da vicino senza trovare niente: ci crede meno.
    if (watched && plan.arrivedAt !== null && Math.hypot(plan.x - self.x, plan.z - self.z) < arrive * 1.5 && now - plan.arrivedAt > c.scanTime * this.profile.scan) this.record(watched.id).value *= this.cfg.bots.amends.closeLook;
    if (plan.lost && plan.arrivedAt !== null) plan.lost.checked = true;
    if (now > plan.until || ((plan.choice === 'reposition' || plan.choice === 'cover') && plan.arrivedAt !== null) || (plan.arrivedAt !== null && now - plan.arrivedAt > c.scanTime * this.profile.scan)) this.plan = null;
  }

  private sense(view: BotView, dtSense: number): void {
    const c = this.cfg.bots.cues;
    const now = view.now;
    const self = view.self;
    const alive = view.visible.filter((v) => v.alive);
    const per = this.d.perception;
    this.noteFlock(self, alive, now);
    let clear = 1;
    // Peso dell'indizio, per quanto è insolito in quel momento (`context`), per quanto lo vede bene e per ciò che ricorda.
    const add = (id: number, rec: SuspicionRecord, cue: CueName, w: number, context = 1) => {
      if (context <= 0) return;
      const { newEpisode, repeat, repeatLate, repeatMax, saturate } = this.cfg.bots.recall;
      const m = (rec.seen[cue] ??= { last: now, times: 0, amount: 0 });
      if (now - m.last > newEpisode) {
        m.times++;
        m.amount = 0;
      }
      m.last = now;
      // Salto, balletto e prese li fanno solo gli agenti: valgono sempre per intero.
      const proof = cue === 'jump' || cue === 'dance' || cue === 'carry' || cue === 'shear';
      const recall = proof ? 1 : (1 + (cue === 'late' ? repeatLate : repeat) * Math.min(m.times, repeatMax)) / (1 + m.amount / saturate);
      const amount = w * context * recall * (proof ? 1 : clear * this.cfg.bots.reliability.gain) * dtSense * per * this.rng.range(0.6, 1.4);
      m.amount += amount;
      rec.value += amount;
      rec.cues[cue] += amount;
      // Una prova fresca riguarda questa pecora, chiunque fosse prima.
      rec.identity += (1 - rec.identity) * Math.min(1, amount / this.cfg.bots.identity.proof);
      this.memory.suspect(id, cue, amount);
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
    const p = this.panic;
    const mixed = this.track.mixed(now);
    const sinceFright = this.track.since(now);
    const sincePanic = p ? now - p.heardAt : Infinity;
    const stareCos = Math.cos((c.stareAngleDeg * Math.PI) / 180);

    for (const v of alive) {
      const rec = this.record(v.id);
      rec.lastSeen = now;
      rec.x = v.x;
      rec.z = v.z;
      const sp = Math.hypot(v.vx, v.vz);
      rec.shear = v.shear;
      clear = this.reliability(self, v, alive);
      rec.covered = this.covered(self, v, alive);
      const face = v.shear >= SHORN && this.seesFace(self, v);
      const gun = (v.revealed || (v.unmasked && face)) && this.seesGun(self, v, alive);
      if (!v.revealed && !v.unmasked) rec.gunT = 0;
      else if (gun) rec.gunT += dtSense;
      if (gun && rec.gunT >= this.noticeTime(self, v)) {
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
      if (face && !v.unmasked && this.seesGun(self, v, alive)) {
        // Sotto la lana non c'era niente: è una pecora vera.
        this.exonerate(v.id, rec, now);
        rec.stareT = rec.aloneT = rec.moveT = 0;
        continue;
      }
      if (v.carrying >= 0) add(v.id, rec, 'carry', c.carrying);
      // Chi lo tosa alle spalle non lo sente.
      if (v.shearing >= 0 && (v.shearing !== self.id || view.self.shearedBy === v.id)) add(v.id, rec, 'shear', c.shearing);
      const overdue = this.late.overdue(now, v, alive) && !mixed;
      // Con due spaventi insieme, o dopo un falso allarme, non c'è un modo giusto di scappare.
      const inPanicWindow = p !== null && !p.faint && !mixed && sincePanic > c.panicWindowStart && sincePanic < c.panicWindowEnd;
      // Le pecore ferme per motivi "legittimi" (già al fienile, o lontane dal fulmine) non sono indizi.
      const arrived = p !== null && panicSettled(p.kind, p, v, this.world, this.cfg);
      if (inPanicWindow && p.kind !== 'bark' && !arrived) {
        if (sp < c.stillSpeed) {
          if (overdue && !this.hemmedIn(v, alive)) add(v.id, rec, 'late', c.lateReaction);
        }
        else if (p.kind === 'thunder' && meanSpeed > 1.2) {
          const cos = (v.vx * mx + v.vz * mz) / (sp * meanSpeed);
          if (cos < -0.17) add(v.id, rec, 'wrongPanic', c.wrongPanic, fleeContext(v, this.world, this.cfg));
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
      if (sinceFright > c.calmAfterPanic && sp > c.runningSpeed && !clipped) add(v.id, rec, 'calmRun', c.calmRunning, runContext(v, alive, this.cfg));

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
      if (rec.stareT > c.stareTime) add(v.id, rec, 'stare', c.staring, stareContext(now - this.lastShotHeard, this.cfg));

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
      const drinking = v.grazing && this.world.atTrough(v.x, v.z);
      rec.drinkT = drinking ? rec.drinkT + dtSense : Math.max(0, rec.drinkT - dtSense / 4);
      if (nearest <= c.isolationDist) {
        rec.aloneT = 0;
        rec.company = { x: v.x, z: v.z, at: now };
      }
      else if (drinking && rec.drinkT < c.drinkGrace) rec.aloneT = 0;
      else if (sinceFright > c.isolationAfterPanic || this.atSource(v, now)) {
        const context = isolationContext(v, mate, rec.company, now, this.cfg);
        if (context === 1) rec.aloneT += dtSense;
        add(v.id, rec, 'isolated', (rec.aloneT > c.isolationLongTime ? c.isolationLong : c.isolation) * this.d.isolationWeight, context);
      }

      // Movimento continuo innaturale
      if (sp > c.walkingSpeed && !(p && !p.faint && sincePanic < 9)) rec.moveT += dtSense;
      else rec.moveT = 0;
      if (rec.moveT > c.nonstopTime) add(v.id, rec, 'nonstop', c.nonstopMove, walkContext(v, mate, this.cfg));
    }

    // Chi era dove si è appena sparato può essere stato lui: più erano, meno è probabile.
    for (const s of this.sources) {
      const src = this.cfg.bots.source;
      if (s.judged || now - s.at > src.nearTime || Math.hypot(s.x - self.x, s.z - self.z) > src.judgeDist) continue;
      const there = alive.filter((v) => Math.hypot(v.x - s.x, v.z - s.z) < src.nearDist);
      if (!there.length) continue;
      s.judged = true;
      for (const v of there) {
        clear = this.reliability(self, v, alive);
        add(v.id, this.record(v.id), 'nearShot', c.nearShot / there.length / dtSense);
      }
    }
    if (p && !p.judged && p.kind !== 'bark' && sincePanic > c.panicWindowEnd) {
      p.judged = true;
      for (const v of alive) {
        const rec = this.record(v.id);
        const slipped = (rec.seen.late?.last ?? -99) > p.heardAt || (rec.seen.wrongPanic?.last ?? -99) > p.heardAt || (rec.seen.nearShot?.last ?? -99) > p.heardAt;
        if (!slipped && Math.hypot(v.vx, v.vz) > c.stillSpeed) {
          rec.value *= this.cfg.bots.amends.panic;
          this.memory.trust(v.id);
        }
      }
    }
    const decay = this.cfg.bots.suspicionDecay * this.profile.forget * dtSense;
    const cap = now < this.warmupUntil ? this.d.threshold * this.cfg.bots.hunt.warmupCap : Infinity;
    this.keepTrack(view, alive, now, dtSense, decay, cap);
    this.obsess(alive, now, dtSense);
    for (const rec of this.sus.values()) rec.value = Math.min(rec.value * (1 - decay), cap);
  }

  /** È dove si è sparato da poco: lo spavento non spiega perché sia lì da sola. */
  private atSource(v: PublicSheep, now: number): boolean {
    const s = this.cfg.bots.source;
    return this.sources.some((o) => now - o.at < s.nearTime && Math.hypot(o.x - v.x, o.z - v.z) < s.nearDist);
  }

  /**
   * Le pecore sono tutte uguali: chi si perde di vista, o si confonde tra le altre, non è più nessuna di quelle che
   * vede. Il sospetto resta in `memory`, e torna su una pecora solo quando il bot crede di averla riconosciuta.
   */
  private keepTrack(view: BotView, alive: PublicSheep[], now: number, dtSense: number, decay: number, cap: number): void {
    const t = this.cfg.bots.tracking;
    const { self } = view;
    for (const v of alive) this.memory.see(v, now);
    for (const v of view.visible) {
      if (v.alive) continue;
      this.sus.delete(v.id);
      this.memory.seeDead(v, now);
    }
    for (const [id, rec] of [...this.sus]) {
      if (now - rec.lastSeen <= this.cfg.bots.identity.blink) continue;
      this.sus.delete(id);
      this.letGo(id, this.memory.lose(id, rec, now), now);
    }
    for (const v of alive) {
      const rec = this.sus.get(v.id)!;
      if (rec.value < this.cfg.bots.identity.worth || v.id === this.aimTarget || v.revealed || v.shear >= SHORN) continue;
      // Una pecora nuda si riconosce anche nel gregge.
      const n = alive.filter((o) => o !== v && o.shear < SHORN && Math.hypot(o.x - v.x, o.z - v.z) < t.mingle).length;
      if (n < t.crowd) continue;
      const watching = (this.plan?.choice === 'stalk' || this.plan?.choice === 'cover') && this.plan.target === v.id;
      if (!this.rng.chance(t.mixPerSecond * (1 - this.reliability(self, v, alive)) * (watching ? t.watched : 1) * dtSense)) continue;
      this.sus.delete(v.id);
      this.letGo(v.id, this.memory.confuse(v, rec, alive, now), now);
      Object.assign(this.record(v.id), { lastSeen: now, x: v.x, z: v.z, company: rec.company });
    }
    const half = (this.cfg.bots.fovDeg / 2) * (Math.PI / 180);
    // Dopo un falso allarme nessuna va lontano.
    const spooked = this.panic !== null && !this.panic.faint && now - this.panic.heardAt < this.cfg.panic.durationMax;
    // Il rancore del paranoico non si spegne finché non trova qualcuno a cui darlo.
    this.memory.update(now, dtSense, spooked, this.profile.onLost === 'guess' ? 0 : decay, cap, (x, z) =>
      Math.hypot(x - self.x, z - self.z) < this.cfg.bots.viewRange
      && Math.abs(wrapAngle(yawOf(x - self.x, z - self.z) - self.yaw - self.headYaw)) < half
      && this.world.rayBlock(self.x, self.z, x, z) > 0.999);
    this.recognize(now);
  }

  /** Ha perso il filo: niente di ciò che stava facendo può più contare su quale pecora fosse. */
  private letGo(id: number, t: Trace | null, now: number): void {
    if (this.stareAt === id) this.stareAt = null;
    if (this.glance.id === id) this.glance.id = -1;
    if (this.shearer === id) this.shearer = -1;
    if (this.plan?.target === id) {
      this.plan.target = -1;
      this.plan.lost = t ?? undefined;
    }
    // L'impulsivo parte subito a cercarla, prima che si confonda.
    if (t && this.profile.onLost === 'rush' && !this.plan) this.nextStalk = Math.min(this.nextStalk, now);
  }

  /** Confronta i sospettati persi con chi è ricomparso. Il carattere decide quanto basta per dire «è lei». */
  private recognize(now: number): void {
    const c = this.cfg.bots.identity;
    for (const t of [...this.memory.traces]) {
      const best = this.memory.best(t, now);
      if (!best) continue;
      if (best.chance >= this.profile.recognize) this.identify(t, best.id, best.chance);
      else if (this.profile.onLost === 'guess' && now - t.lostAt > c.guessAfter && t.rec.identity > c.guessAgain) {
        const ids = [...t.hypotheses.keys()].filter((id) => this.memory.chance(t, id, now) >= c.guessMin * best.chance);
        // Dev'essere per forza una di queste: si convince di una, non sempre della più probabile.
        const id = this.rng.pick(ids);
        this.identify(t, id, this.memory.chance(t, id, now));
        this.obsession = { id, until: now + this.rng.range(this.cfg.bots.obsession.min, this.cfg.bots.obsession.max) };
      }
    }
  }

  /** Crede di averla ritrovata: la storia del sospettato si unisce a ciò che ha visto fare a questa pecora. */
  private identify(t: Trace, id: number, chance: number): void {
    const own = this.record(id);
    const rec = t.rec;
    this.memory.settle(t, id);
    for (const k of Object.keys(own.cues) as CueName[]) rec.cues[k] += own.cues[k];
    for (const [k, m] of Object.entries(own.seen) as [CueName, CueMemory][]) {
      const old = rec.seen[k];
      rec.seen[k] = old ? { last: m.last, times: old.times + m.times + 1, amount: m.amount } : m;
    }
    this.sus.set(id, Object.assign(rec, {
      value: rec.value + own.value, clarity: Math.max(rec.clarity, own.clarity), certainAt: Math.max(rec.certainAt, own.certainAt),
      stareT: own.stareT, aloneT: own.aloneT, moveT: own.moveT, drinkT: own.drinkT, gunT: own.gunT, company: own.company,
      lastSeen: own.lastSeen, x: own.x, z: own.z, covered: own.covered, shear: own.shear, identity: rec.identity * chance, from: t,
    }));
    own.value = 0;
  }

  /** Sotto la lana non c'era niente: è una pecora vera. Se l'aveva scambiata per il sospettato, quello è ancora in giro. */
  private exonerate(id: number, rec: SuspicionRecord, now: number): void {
    this.memory.clear(id);
    const t = rec.from;
    if (t && rec.value > 0 && rec.identity < 0.95) this.memory.reopen(t, { ...rec, value: Math.min(t.carried, rec.value), seen: {}, cues: { ...rec.cues }, from: null, identity: 1, shear: 0, lastSeen: now }, id);
    rec.from = null;
    rec.identity = 1;
    rec.value = 0;
  }

  /** Sospetto verso una pecora, contando per chi verifica anche la probabilità che sia uno di quelli persi. */
  private doubtOf(id: number, now: number): number {
    let doubt = this.suspicionOf(id);
    if (this.profile.onLost === 'verify') for (const t of this.memory.traces) doubt += t.rec.value * this.memory.chance(t, id, now);
    return doubt;
  }

  /** Il mimetico, quando qualcuno lo fissa, si infila dove le pecore sono più fitte: lì si perde il conto. */
  private slipAway(self: PublicSheep, vs: PublicSheep[], now: number): void {
    const c = this.cfg.bots.identity;
    if (this.profile.onLost !== 'vanish' || now < this.nextVanish) return;
    if (!vs.some((v) => (this.sus.get(v.id)?.stareT ?? 0) > c.stared)) return;
    if (vs.filter((v) => Math.hypot(v.x - self.x, v.z - self.z) < this.cfg.bots.tracking.mingle).length >= this.cfg.bots.tracking.crowd) return;
    this.hideUntil = Math.max(this.hideUntil, now + c.vanish);
    this.nextVanish = now + c.vanishEvery;
  }

  /** Il paranoico si fissa su una pecora qualunque: il sospetto cresce senza un indizio. */
  private obsess(alive: PublicSheep[], now: number, dtSense: number): void {
    if (!this.profile.paranoia || !alive.length) return;
    const o = this.cfg.bots.obsession;
    if (now >= this.obsession.until) this.obsession = { id: this.rng.pick(alive).id, until: now + this.rng.range(o.min, o.max) };
    if (alive.some((v) => v.id === this.obsession.id)) this.record(this.obsession.id).value += this.profile.paranoia * dtSense;
  }

  /** Quanto si può fidare di ciò che vede di `v`: meno da lontano, di lato, con altre in mezzo o mentre bruca. */
  private reliability(self: PublicSheep, v: PublicSheep, alive: PublicSheep[]): number {
    const r = this.cfg.bots.reliability;
    const dx = v.x - self.x;
    const dz = v.z - self.z;
    const off = Math.abs(wrapAngle(yawOf(dx, dz) - self.yaw - self.headYaw));
    let q = 1 - r.far * Math.min(1, Math.hypot(dx, dz) / this.cfg.bots.viewRange);
    if (off > (r.sideDeg * Math.PI) / 180) q *= r.side;
    if (self.grazing) q *= r.grazing;
    if (this.covered(self, v, alive)) q *= r.covered;
    return q;
  }

  /** Quanto è sicuro che sia un agente, da 0 a 1: non basta molto sospetto, contano prove chiare, di tipo diverso e su chi è. */
  private confidence(rec: SuspicionRecord, threshold: number): number {
    const c = this.cfg.bots.confidence;
    const kinds = Object.values(rec.cues).filter((v) => v >= c.cueCounts).length;
    const excess = clamp(rec.value / threshold - 1, 0, 1);
    return rec.identity * Math.min(1, c.base + c.clarity * rec.clarity + c.variety * clamp(kinds - 1, 0, 1) + c.excess * excess);
  }

  /** Vede bene la pistola solo a testa alta, davanti a sé e senza pecore in mezzo. */
  private seesGun(self: PublicSheep, v: PublicSheep, alive: PublicSheep[]): boolean {
    const g = this.cfg.bots.gun;
    if (self.grazing) return false;
    const dx = v.x - self.x;
    const dz = v.z - self.z;
    const off = Math.abs(wrapAngle(yawOf(dx, dz) - self.yaw - self.headYaw));
    if (off > ((g.fovDeg / 2) * Math.PI) / 180) return false;
    return !this.covered(self, v, alive);
  }

  /** Le vede il muso: di spalle gli occhiali non si vedono, a meno di averla lì accanto. */
  private seesFace(self: PublicSheep, v: PublicSheep): boolean {
    const dx = self.x - v.x;
    const dz = self.z - v.z;
    return Math.hypot(dx, dz) < this.cfg.bots.nearSenseRange || Math.abs(wrapAngle(yawOf(dx, dz) - v.yaw - v.headYaw)) < this.cfg.shear.face;
  }

  /** C'è una pecora sulla linea tra il bot e `v`. */
  private covered(self: PublicSheep, v: PublicSheep, alive: PublicSheep[]): boolean {
    const g = this.cfg.bots.gun;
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

  /** Ferma perché non può muoversi: stretta tra le altre o contro il recinto. Non è un indizio. */
  private hemmedIn(v: PublicSheep, alive: PublicSheep[]): boolean {
    const m = this.cfg.bots.cues.hemmedDist;
    if (Math.abs(v.x) > this.world.halfW - m || Math.abs(v.z) > this.world.halfD - m) return true;
    return alive.filter((o) => o !== v && Math.hypot(o.x - v.x, o.z - v.z) < m).length >= 2;
  }

  /** Per quanto deve vedere la pistola prima di accorgersene: di più da lontano e ai livelli facili (s). */
  private noticeTime(self: PublicSheep, v: PublicSheep): number {
    const g = this.cfg.bots.gun;
    return (g.noticeBase + g.noticePerMeter * Math.hypot(v.x - self.x, v.z - self.z)) / this.d.perception;
  }

  private topSuspect(vs: PublicSheep[]): { v: PublicSheep; rec: SuspicionRecord } | null {
    let best: { v: PublicSheep; rec: SuspicionRecord } | null = null;
    for (const v of vs) {
      const rec = this.sus.get(v.id);
      if (!rec) continue;
      if (!best || rec.value > best.rec.value) best = { v, rec };
    }
    return best;
  }

  /** Sceglie a chi sparare pesando prove e rischio; se conviene, prima cambia posto o aspetta. */
  private chooseTarget(view: BotView, vs: PublicSheep[]): void {
    const now = view.now;
    const self = view.self;
    const r = this.cfg.bots.risk;
    const threshold = this.threshold(now);
    let best: PublicSheep | null = null;
    let bestScore = 0;
    let bestCertain = false;
    for (const v of vs) {
      const rec = this.sus.get(v.id);
      if (!rec || this.outOfReach(v)) continue;
      const dist = Math.hypot(v.x - self.x, v.z - self.z);
      const certain = now - rec.certainAt < 1.5;
      const range = certain ? this.d.fireRange * 1.25 : this.d.fireRange;
      if (dist > range) continue;
      if (this.world.rayBlock(self.x, self.z, v.x, v.z) < 0.999) continue;
      if (this.covered(self, v, vs)) continue;
      if (!certain && (rec.value < threshold || this.confidence(rec, threshold) < this.profile.confidence)) continue;
      if (!certain && this.d.waitForPanic && this.track.since(now) > 6 && rec.value < threshold + 25 * (1 - this.restlessness(now))) continue;
      // Non sempre il più evidente: contano anche la traiettoria e un po' di fiuto.
      const whim = this.profile.caution ? this.rng.range(1 - r.whim, 1) : 1;
      const lane = Math.max(0.2, 1 - this.profile.caution * r.lane * this.inLane(self, self, v, vs));
      const score = certain ? 1000 - dist : rec.value * whim * lane;
      if (score > bestScore) {
        bestScore = score;
        best = v;
        bestCertain = certain;
      }
    }
    if (!best) {
      this.waitingSince = null;
      return;
    }
    if (this.tooRisky(self, best, bestCertain, vs, now)) return;
    this.waitingSince = null;
    this.aimTarget = best.id;
    this.engageAt = now + this.d.decisionDelay * (bestCertain ? 0.5 : 1) * this.rng.range(0.6, 1.3);
  }

  /** Rischio troppo alto per sparare adesso: intanto cerca un punto migliore. Con il tempo se ne preoccupa meno. */
  private tooRisky(self: PublicSheep, v: PublicSheep, certain: boolean, vs: PublicSheep[], now: number): boolean {
    const r = this.cfg.bots.risk;
    if (!this.profile.caution) return false;
    this.waitingSince ??= now;
    const patience = Math.max(0, 1 - (now - this.waitingSince) / r.patience);
    const risk = (p: Vec2): number => (this.exposure(p, v, vs, now) + r.lane * this.inLane(self, p, v, vs)) * this.profile.caution * (certain ? r.certain : 1);
    const here = risk(self);
    if (here * patience <= r.accept) return false;
    if (certain || this.plan) return true;
    let to: Vec2 | null = null;
    let least = here * 0.8;
    for (let i = 0; i < r.spots; i++) {
      const a = this.rng.range(-Math.PI, Math.PI);
      const p = this.world.clampInside(self.x + Math.sin(a) * r.moveDist, self.z + Math.cos(a) * r.moveDist, 1);
      if (this.world.rayBlock(p.x, p.z, v.x, v.z) < 0.999) continue;
      const there = risk(p);
      if (there < least) {
        least = there;
        to = p;
      }
    }
    if (to) this.plan = { choice: 'reposition', target: v.id, x: to.x, z: to.z, startAt: now, until: now + r.moveTime, arrivedAt: null };
    return true;
  }

  /** Quanto è facile che lo scoprano se spara da `p`, da 0 in su. `v` è il bersaglio: non conta. */
  private exposure(p: Vec2, v: PublicSheep, vs: PublicSheep[], now: number): number {
    const r = this.cfg.bots.risk;
    const cos = Math.cos((r.eyesDeg * Math.PI) / 180);
    let risk = 0;
    let alone = true;
    for (const o of vs) {
      if (o.id === v.id) continue;
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d < r.aloneDist) alone = false;
      if (d > r.eyesDist || o.grazing) continue;
      const look = o.yaw + o.headYaw;
      if ((Math.sin(look) * dx + Math.cos(look) * dz) / d < cos) continue;
      risk += r.eye + r.suspectEye * Math.min(1, this.suspicionOf(o.id) / this.d.threshold);
    }
    if (alone) risk += r.alone;
    // Il gregge che corre in due direzioni confonde più a lungo.
    if (this.track.since(now) < r.chaosTime || this.track.mixed(now)) risk -= r.chaos;
    return Math.max(0, risk);
  }

  /** Quante pecore colpirebbe un tiro impreciso da `p`: accanto alla traiettoria o dietro al bersaglio. */
  private inLane(self: PublicSheep, p: Vec2, v: PublicSheep, vs: PublicSheep[]): number {
    const r = this.cfg.bots.risk;
    const dx = v.x - p.x;
    const dz = v.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    let n = 0;
    for (const o of vs) {
      if (o.id === v.id || o.id === self.id) continue;
      const along = ((o.x - p.x) * dx + (o.z - p.z) * dz) / d;
      if (along > 0 && along < d + r.laneBehind && Math.abs((o.x - p.x) * dz - (o.z - p.z) * dx) / d < r.laneWidth) n++;
    }
    return n;
  }

  /** Cosa sta facendo dopo uno sparo altrui (per misure e prove). */
  get shotChoice(): ShotPlan['choice'] | null {
    return this.plan?.choice ?? null;
  }

  /** Sospetto corrente verso una pecora (per riepilogo e debug). */
  suspicionOf(id: number): number {
    return this.sus.get(id)?.value ?? 0;
  }

  /** Cosa pensava di una pecora, anche se intanto l'ha persa di vista (per riepilogo e prove: il bot non può chiederlo). */
  opinionOf(id: number): SuspicionRecord | undefined {
    return this.memory.traces.find((t) => t.lastId === id)?.rec ?? this.sus.get(id);
  }

  get aiming(): boolean {
    return this.aimTarget !== null;
  }

  headingDebug(): number {
    return clamp(wrapAngle(this.yaw), -Math.PI, Math.PI);
  }
}

/** Crea i bot di una partita: ognuno riceve un carattere diverso, finché ce ne sono. */
export function createBots(ids: number[], level: BotDifficulty, seed: number, cfg: Config, world: World): BotBrain[] {
  const deal = dealProfiles(seed, cfg);
  return ids.map((id, i) => new BotBrain(id, level, new Rng(deriveSeed(seed, 1000 + i)), cfg, world, cfg.bots.profiles[deal[i % deal.length]]));
}

/** L'ordine in cui i caratteri vanno ai bot in questa partita. */
export function dealProfiles(seed: number, cfg: Config): ProfileName[] {
  return new Rng(deriveSeed(seed, 700)).shuffle(Object.keys(cfg.bots.profiles) as ProfileName[]);
}

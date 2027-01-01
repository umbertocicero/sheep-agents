import * as Math from '../sim/exactMath';
import type { BotDifficulty, BotProfile, Config, ProfileName } from '../config';
import { clamp, wrapAngle, yawOf } from '../sim/math';
import { Rng, deriveSeed } from '../sim/rng';
import { emptyCommand, type BotView, type Command } from '../sim/types';
import type { World } from '../sim/world';
import type { ShotPlan } from './shotPlan';
import { SheepIdentityMemory } from './sheepIdentityMemory';
import { BotMind, type SuspicionRecord } from './mind';
import { setVelocity } from './move';
import { Perception } from './perception';
import { Tracking } from './tracking';
import { Clues } from './clues';
import { Combat } from './combat';
import { Pursuit } from './pursuit';
import { Alarm } from './alarm';
import { Carrying } from './carrying';
import { Shearing } from './shearing';

export type { CueName, SuspicionRecord } from './mind';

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
 * Bot agente. Riceve solo una BotView (niente ruoli) e produce gli stessi Command del giocatore.
 * Qui c'è solo l'ordine delle decisioni: ognuna la prende la sua parte, e tutte condividono `BotMind`.
 */
export class BotBrain {
  readonly mind: BotMind;
  private readonly perception: Perception;
  private readonly tracking: Tracking;
  private readonly clues: Clues;
  private readonly combat: Combat;
  private readonly pursuit: Pursuit;
  private readonly alarm: Alarm;
  private readonly carrying: Carrying;
  private readonly shearing: Shearing;
  private nextSense = 0;
  private stareUntil = 0;
  private nextStareRoll = 0;
  private yaw = 0;

  constructor(readonly id: number, level: BotDifficulty, rng: Rng, cfg: Config, world: World, profile: BotProfile = PLAIN) {
    this.mind = new BotMind(id, withProfile(level, profile), rng, cfg, world, profile);
    this.perception = new Perception(this.mind);
    this.tracking = new Tracking(this.mind, this.perception);
    this.clues = new Clues(this.mind, this.perception, this.tracking);
    this.combat = new Combat(this.mind, this.perception, this.clues);
    this.pursuit = new Pursuit(this.mind, this.perception);
    this.alarm = new Alarm(this.mind, this.pursuit);
    this.carrying = new Carrying(this.mind);
    this.shearing = new Shearing(this.mind, this.tracking);
  }

  /** Le pecore che sta seguendo con gli occhi, e quanto le sospetta. */
  get sus(): Map<number, SuspicionRecord> {
    return this.mind.sus;
  }

  /** I sospettati persi di vista. */
  get memory(): SheepIdentityMemory {
    return this.mind.memory;
  }

  think(view: BotView, dt: number): Command {
    const now = view.now;
    const self = view.self;
    this.yaw = self.yaw;
    const cmd = emptyCommand(this.id, self.yaw + self.headYaw);
    if (!self.alive) return cmd;

    this.alarm.hear(view);
    if (now >= this.nextSense) {
      this.clues.sense(view, this.mind.cfg.bots.senseInterval);
      this.nextSense = now + this.mind.cfg.bots.senseInterval;
    }

    const visibleAlive = view.visible.filter((v) => v.alive);

    if (self.toss > 0) {
      this.carrying.struggle(view);
      cmd.struggle = this.mind.rng.chance(this.mind.d.struggle * dt);
      return cmd;
    }
    if (self.carrying >= 0) {
      this.carrying.carry(cmd, self, visibleAlive, now);
      return cmd;
    }

    this.shearing.minded(view);
    if (this.shearing.escape(cmd, self, now)) return cmd;

    // ---- ingaggio
    const shot = this.combat.engage(cmd, view, visibleAlive);
    if (shot) return shot;

    // ---- finale: solo agenti, inutile fingere
    if (view.onlyAgents) {
      this.pursuit.hunt(cmd, self, visibleAlive, now);
      return cmd;
    }

    // ---- sparo altrui: rincorre subito chi ha sparato
    this.pursuit.updatePlan(self, visibleAlive, now);
    if (this.mind.plan?.choice === 'chase' && now >= this.mind.plan.startAt) {
      this.pursuit.approach(cmd, self, this.mind.plan, this.mind.cfg.flock.runSpeed, now);
      return cmd;
    }

    // ---- movimento: imita il panico o la calma
    if (this.alarm.flee(cmd, self, visibleAlive, now, dt)) return cmd;

    if (self.shearing >= 0) {
      // Tosa e basta: se intanto deve sparare o scappare, muovendosi smette da sé.
      const t = visibleAlive.find((v) => v.id === self.shearing);
      if (t) cmd.lookYaw = yawOf(t.x - self.x, t.z - self.z);
      return cmd;
    }

    if (this.pursuit.hide(cmd, self, visibleAlive, now)) return cmd;

    if (this.shearing.considerShear(cmd, self, visibleAlive, now, dt)) return cmd;

    if (!this.mind.plan) {
      // Chi sta andando a bere, come le pecore vere, torna nel gregge dopo.
      if (this.mind.calm.state !== 'drink' && this.pursuit.rejoin(cmd, self, visibleAlive, now)) return cmd;
      this.pursuit.considerWatching(self, visibleAlive, now);
    }
    if (this.mind.plan) {
      // Passata la paura, chi indaga torna al passo verso il punto dello sparo.
      this.pursuit.approach(cmd, self, this.mind.plan, this.mind.cfg.flock.walkSpeed * this.mind.cfg.behavior.walkSpeedMax, now);
      return cmd;
    }

    if (this.carrying.considerGrab(cmd, self, visibleAlive, now, dt)) return cmd;

    const intent = this.mind.calm.update(now, dt, { x: self.x, z: self.z, yaw: self.yaw }, visibleAlive, this.mind.world, {
      straightWalkChance: this.mind.d.straightWalkChance,
      wanderOffChance: this.mind.d.wanderOffChance,
    });
    setVelocity(cmd, intent.vx, intent.vz, this.mind.cfg);
    cmd.graze = intent.graze;
    cmd.bleat = intent.bleat;
    cmd.lookPitch = intent.graze ? -1 : intent.headPitch;
    cmd.lookYaw = self.yaw + intent.headYawRel;

    // Errore umano: fissare il sospettato principale.
    if (now >= this.nextStareRoll) {
      this.nextStareRoll = now + 3;
      const top = this.clues.topSuspect(visibleAlive);
      if (top && top.rec.value > 20 && this.mind.rng.chance(this.mind.d.stareChance)) {
        this.mind.stareAt = top.v.id;
        this.stareUntil = now + this.mind.rng.range(3, 6);
      }
    }
    if (this.mind.stareAt !== null && now < this.stareUntil && !intent.graze) {
      const t = visibleAlive.find((v) => v.id === this.mind.stareAt);
      if (t) cmd.lookYaw = yawOf(t.x - self.x, t.z - self.z);
    } else if (now < this.mind.glance.until && !intent.graze) this.pursuit.peek(cmd, self, visibleAlive, now);
    if (now >= this.shearing.turn.from && now < this.shearing.turn.until && !intent.graze) cmd.lookYaw = yawOf(this.shearing.turn.x - self.x, this.shearing.turn.z - self.z);
    return cmd;
  }

  /** Cosa sta facendo dopo uno sparo altrui (per misure e prove). */
  get shotChoice(): ShotPlan['choice'] | null {
    return this.mind.plan?.choice ?? null;
  }

  /** Sospetto corrente verso una pecora (per riepilogo e debug). */
  suspicionOf(id: number): number {
    return this.mind.suspicionOf(id);
  }

  /** Cosa pensava di una pecora, anche se intanto l'ha persa di vista (per riepilogo e prove: il bot non può chiederlo). */
  opinionOf(id: number): SuspicionRecord | undefined {
    return this.mind.opinionOf(id);
  }

  get aiming(): boolean {
    return this.mind.aimTarget !== null;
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

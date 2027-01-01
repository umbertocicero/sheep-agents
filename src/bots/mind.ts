import * as Math from '../sim/exactMath';
import type { BotDifficulty, BotProfile, Config } from '../config';
import { CalmBrain, type PanicMemory } from '../sim/behavior';
import { LateWatch } from '../sim/contagion';
import { clamp } from '../sim/math';
import { PanicTrack } from '../sim/panicTrack';
import { Rng } from '../sim/rng';
import type { PanicKind } from '../sim/types';
import { newSteer, type World } from '../sim/world';
import type { Company } from '../sim/context';
import type { ShotPlan } from './shotPlan';
import { SheepIdentityMemory, type Trace } from './sheepIdentityMemory';

/** Quando ha visto l'ultima volta un certo comportamento, quante volte si è ripetuto e quanto è pesato in questa. */
export interface CueMemory {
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
export interface ShotSource {
  x: number;
  z: number;
  at: number;
  judged: boolean;
}

export interface BotPanic {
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

/**
 * Lo stato che le parti di un bot condividono: chi è, cosa ricorda e cosa ha deciso di fare. Ogni parte legge e scrive
 * qui le intenzioni comuni (bersaglio, piano, pause), e tiene per sé il resto.
 */
export class BotMind {
  /** Le pecore che sta seguendo con gli occhi. Chi sparisce passa a `memory`. */
  readonly sus = new Map<number, SuspicionRecord>();
  readonly memory: SheepIdentityMemory;
  readonly calm: CalmBrain;
  readonly track: PanicTrack;
  readonly late: LateWatch;
  /** Ultimo spavento sentito. */
  panic: BotPanic | null = null;
  /** Spavento da cui sta scappando: resta il precedente finché il nuovo non lo raggiunge. */
  fleeing: BotPanic | null = null;
  plan: ShotPlan | null = null;
  sources: ShotSource[] = [];
  readonly steering = newSteer();
  aimTarget: number | null = null;
  cooldownUntil = 0;
  warmupUntil: number;
  hideUntil = 0;
  lastShot = 0;
  lastShotHeard = -99;
  nextStalk = 0;
  /** Restando nel gregge: chi sta tenendo d'occhio, e la prossima occhiata. */
  glance = { id: -1, until: 0, from: 0, to: 0 };
  stareAt: number | null = null;
  /** Chi l'ha tosato, anche se lo scopre solo a cose fatte. */
  shearer = -1;

  constructor(
    readonly id: number,
    readonly d: BotDifficulty,
    readonly rng: Rng,
    readonly cfg: Config,
    readonly world: World,
    readonly profile: BotProfile,
  ) {
    this.calm = new CalmBrain(rng, cfg);
    this.memory = new SheepIdentityMemory(cfg, world);
    this.late = new LateWatch(cfg);
    this.calm.reset(0, rng.chance(0.6) ? 'graze' : 'idle');
    this.warmupUntil = rng.range(d.warmupMin, d.warmupMax);
    this.cooldownUntil = this.warmupUntil;
    this.lastShot = this.warmupUntil;
    this.track = new PanicTrack(cfg);
  }

  record(id: number): SuspicionRecord {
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

  /** Sospetto corrente verso una pecora (per riepilogo e debug). */
  suspicionOf(id: number): number {
    return this.sus.get(id)?.value ?? 0;
  }

  /** Cosa pensava di una pecora, anche se intanto l'ha persa di vista (per riepilogo e prove: il bot non può chiederlo). */
  opinionOf(id: number): SuspicionRecord | undefined {
    return this.memory.traces.find((t) => t.lastId === id)?.rec ?? this.sus.get(id);
  }

  /** Quanto la partita è ferma, da 0 a 1. */
  restlessness(now: number): number {
    const h = this.cfg.bots.hunt;
    return clamp((now - this.lastShot - h.quietStart) / h.quietRamp, 0, 1);
  }

  /** Sospetto necessario per sparare: scende se da tanto non succede niente. */
  threshold(now: number): number {
    return this.d.threshold * (1 - this.cfg.bots.hunt.thresholdDrop * Math.min(1.5, this.profile.restless * this.restlessness(now)));
  }
}

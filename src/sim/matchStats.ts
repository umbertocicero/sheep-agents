import * as Math from './exactMath';
import type { AgentState, Sheep, Simulation } from './simulation';
import type { EndReason, PanicKind, SimEvent } from './types';

/**
 * Statistiche di una partita: lo stesso formato per partite da soli, online e simulate.
 * Niente dati personali: nessun nome, nessun codice di stanza, solo ciò che è successo in campo.
 */
export interface MatchStats {
  v: 1;
  source: StatsSource;
  seed: number;
  /** Livello dei bot; null online senza bot. */
  difficulty: string | null;
  /** Versione del gioco, per confrontare prima e dopo una modifica. */
  version: string | null;
  device: 'pc' | 'phone' | null;
  /** Solo nelle simulazioni: come si comporta il giocatore finto, per esempio `imita` o `fermo`. */
  player?: string;
  /** Fotogrammi al secondo medi di chi gioca da solo. */
  fps: number | null;
  /** Quanto è durata (s di gioco). */
  duration: number;
  /** `quit`: chi giocava da solo se n'è andato prima della fine. */
  outcome: EndReason | 'quit';
  /** Istanti in secondi di gioco; null se non è successo. */
  firstShotAt: number | null;
  /** Primo agente eliminato. */
  firstKillAt: number | null;
  dogDownAt: number | null;
  /** Tempo scaduto: cominciano i fulmini. */
  stormAt: number | null;
  /** Restano solo agenti. */
  finalAt: number | null;
  panics: Record<PanicKind, number>;
  /** Pecore vere abbattute dai fulmini. */
  boltKills: number;
  /** A tempo scaduto è toccato al vulcano. Falso con i fulmini e nelle partite di prima. */
  volcano: boolean;
  /** Colpi finiti su un oggetto. */
  propHits: number;
  /** La pausa più lunga senza spari né spaventi (s): quanto ci si può annoiare. Manca nelle partite di prima. */
  quiet?: number;
  agents: AgentStats[];
}

export type StatsSource = 'solo' | 'online' | 'sim';

/** Punto del pascolo (m). */
export interface Spot {
  x: number;
  z: number;
}

export interface AgentStats {
  kind: 'human' | 'bot';
  /** Carattere del bot. */
  profile: string | null;
  won: boolean;
  /** Dove comincia. */
  start: Spot;
  /** null se è arrivato vivo alla fine. */
  diedAt: number | null;
  died: Spot | null;
  /** Chi l'ha eliminato: posizione in `agents`. */
  killedBy: number | null;
  /** Ha lasciato la partita da vivo. */
  left: boolean;
  /** Agenti eliminati. */
  kills: number;
  /** Pecore vere colpite: i falsi positivi. */
  innocent: number;
  shots: number;
  firstShotAt: number | null;
  /** Pecore vere e agenti diversi sospettati oltre la soglia: li sa solo chi simula. */
  suspectedReal?: number;
  suspectedAgents?: number;
  draws: number;
  jumps: number;
  dances: number;
  /** Pecore lanciate. */
  throws: number;
  /** Pecore tosate, agenti o no. */
  shears: number;
  /** Pecore vere date ai lupi: gli agenti contano tra gli eliminati. */
  fed: number;
  bleats: number;
  /** Secondi di corsa e a brucare. */
  runTime: number;
  grazeTime: number;
}

export interface StatsMeta {
  source: StatsSource;
  difficulty?: string | null;
  version?: string | null;
  device?: MatchStats['device'];
  fps?: number | null;
  player?: string;
}

interface Row {
  sheep: Sheep;
  /** Resta leggibile anche quando chi abbandona restituisce la pecora al gregge. */
  agent: AgentState;
  stats: AgentStats;
}

// `+ 0` toglie lo zero negativo, che nel JSON andrebbe perso.
const round = (n: number): number => Math.round(n * 10) / 10 + 0;
const spot = (s: Spot): Spot => ({ x: round(s.x), z: round(s.z) });

/** Osserva una partita senza cambiarla: `tick` dopo ogni `sim.step`, `finish` alla fine o quando si smette. */
export class MatchRecorder {
  private readonly rows: Row[];
  private readonly byId = new Map<number, Row>();
  private readonly panics: Record<PanicKind, number> = { bark: 0, thunder: 0, shot: 0, bolt: 0, rock: 0 };
  private firstShotAt: number | null = null;
  private firstKillAt: number | null = null;
  private dogDownAt: number | null = null;
  private stormAt: number | null = null;
  private finalAt: number | null = null;
  private boltKills = 0;
  private volcano = false;
  private propHits = 0;
  private quiet = 0;
  private noiseAt = 0;
  private readonly runFrom: number;

  /** `profileOf`: il carattere di un bot, dato il numero della sua pecora. */
  constructor(private readonly sim: Simulation, profileOf: (id: number) => string | null = () => null) {
    const f = sim.cfg.flock;
    this.runFrom = (f.walkSpeed + f.runSpeed) / 2;
    this.rows = sim.agentIds.map((id) => {
      const sheep = sim.sheep[id];
      const row: Row = {
        sheep, agent: sheep.agent!,
        stats: {
          kind: sheep.role === 'bot' ? 'bot' : 'human', profile: profileOf(id), won: false, start: spot(sheep), diedAt: null, died: null, killedBy: null, left: false,
          kills: 0, innocent: 0, shots: 0, firstShotAt: null, draws: 0, jumps: 0, dances: 0, throws: 0, shears: 0, fed: 0, bleats: 0, runTime: 0, grazeTime: 0,
        },
      };
      this.byId.set(id, row);
      return row;
    });
  }

  tick(events: readonly SimEvent[]): void {
    const { time, dt } = this.sim;
    for (const { sheep: s, stats } of this.rows) {
      if (!s.agent) stats.left = true;
      // `brain`: chi è scollegato si muove da solo, non è una sua scelta.
      if (!s.alive || !s.agent || s.brain) continue;
      if (Math.hypot(s.vx, s.vz) > this.runFrom) stats.runTime += dt;
      if (s.grazing) stats.grazeTime += dt;
      if (s.dance > 0 && s.pdance === 0) stats.dances++;
    }
    for (const e of events) this.note(e, time);
  }

  /** L'agente di quella pecora, se la sta guidando lui. */
  private acting(id: number): AgentStats | undefined {
    const r = this.byId.get(id);
    return r && r.sheep.agent && !r.sheep.brain ? r.stats : undefined;
  }

  private note(e: SimEvent, time: number): void {
    switch (e.type) {
      case 'panic':
        this.panics[e.kind]++;
        this.noise(time);
        break;
      case 'draw': {
        const a = this.acting(e.id);
        if (a) a.draws++;
        break;
      }
      case 'jump': {
        const a = this.acting(e.id);
        if (a) a.jumps++;
        break;
      }
      case 'throw': {
        const a = e.dropped ? undefined : this.acting(e.by);
        if (a) a.throws++;
        break;
      }
      case 'shorn': {
        const a = this.acting(e.by);
        if (a) a.shears++;
        break;
      }
      case 'bleat': {
        const a = this.acting(e.id);
        if (a) a.bleats++;
        break;
      }
      case 'shot': {
        this.noise(time);
        this.firstShotAt ??= time;
        const r = this.byId.get(e.id);
        if (r) r.stats.firstShotAt ??= time;
        break;
      }
      case 'damage':
        this.propHits++;
        break;
      case 'dogDown':
        this.dogDownAt = time;
        break;
      case 'storm':
        this.stormAt = time;
        this.volcano = e.kind === 'volcano';
        break;
      case 'final':
        this.finalAt = time;
        break;
      case 'eliminated': {
        if (e.by < 0) this.boltKills++;
        if (!e.wasAgent) break;
        this.firstKillAt ??= time;
        const r = this.byId.get(e.id);
        if (!r) break;
        r.stats.diedAt = time;
        r.stats.died = spot(r.sheep);
        const by = this.rows.findIndex((x) => x.sheep.id === e.by);
        r.stats.killedBy = by < 0 ? null : by;
        break;
      }
    }
  }

  private noise(time: number): void {
    this.quiet = Math.max(this.quiet, time - this.noiseAt);
    this.noiseAt = time;
  }

  /** Senza risultato la partita è stata interrotta. */
  finish(meta: StatsMeta): MatchStats {
    const { sim } = this;
    const at = (t: number | null): number | null => (t === null ? null : round(t));
    return {
      v: 1, source: meta.source, seed: sim.seed, difficulty: meta.difficulty ?? null, version: meta.version ?? null,
      device: meta.device ?? null, ...(meta.player && { player: meta.player }), fps: meta.fps ? Math.round(meta.fps) : null,
      duration: round(sim.time), outcome: sim.result?.reason ?? 'quit',
      firstShotAt: at(this.firstShotAt), firstKillAt: at(this.firstKillAt), dogDownAt: at(this.dogDownAt),
      stormAt: at(this.stormAt), finalAt: at(this.finalAt),
      panics: { ...this.panics }, boltKills: this.boltKills, volcano: this.volcano, propHits: this.propHits,
      quiet: round(Math.max(this.quiet, sim.time - this.noiseAt)),
      agents: this.rows.map(({ sheep, agent, stats }) => ({
        ...stats, won: sim.result?.winnerId === sheep.id, left: stats.left || !sheep.agent, diedAt: at(stats.diedAt), firstShotAt: at(stats.firstShotAt),
        kills: agent.kills, innocent: agent.innocentHits, fed: agent.fed, shots: agent.shotsFired,
        runTime: round(stats.runTime), grazeTime: round(stats.grazeTime),
      })),
    };
  }
}

// ------------------------------------------------------------ lettura di dati non fidati

const MAX_AGENTS = 16;
/** Oltre un'ora di gioco o mille azioni non è una partita vera. */
const MAX_TIME = 3600;
const MAX_COUNT = 5000;

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

class Bad extends Error {}
function num(v: unknown, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new Bad();
  return v;
}
const int = (v: unknown, max = MAX_COUNT): number => Math.floor(num(v, max));
const time = (v: unknown): number => round(num(v, MAX_TIME));
const maybe = <T>(v: unknown, read: (v: unknown) => T): T | null => (v === null || v === undefined ? null : read(v));
const coord = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 200) throw new Bad();
  return round(v);
};
function place(v: unknown): Spot {
  if (!isRaw(v)) throw new Bad();
  return { x: coord(v.x), z: coord(v.z) };
}
const flag = (v: unknown): boolean => v === true;
/** Etichette corte e semplici: finiscono a schermo e nei filtri. */
function word(v: unknown): string {
  if (typeof v !== 'string' || !/^[\w.-]{1,24}$/.test(v)) throw new Bad();
  return v;
}
function oneOf<T extends string>(v: unknown, list: readonly T[]): T {
  if (!list.includes(v as T)) throw new Bad();
  return v as T;
}

/** Ricopia solo i campi previsti, se sono plausibili; null altrimenti. */
export function parseMatchStats(raw: unknown): MatchStats | null {
  try {
    if (!isRaw(raw) || raw.v !== 1 || !isRaw(raw.panics) || !Array.isArray(raw.agents)) return null;
    const { panics, agents } = raw;
    if (agents.length < 1 || agents.length > MAX_AGENTS) return null;
    return {
      v: 1,
      source: oneOf(raw.source, ['solo', 'online', 'sim']),
      seed: int(raw.seed, 2 ** 32 - 1),
      difficulty: maybe(raw.difficulty, word),
      version: maybe(raw.version, word),
      device: maybe(raw.device, (v) => oneOf(v, ['pc', 'phone'])),
      ...(raw.player !== undefined && { player: word(raw.player) }),
      fps: maybe(raw.fps, (v) => int(v, 1000)),
      duration: time(raw.duration),
      outcome: oneOf(raw.outcome, ['last-standing', 'all-dead', 'quit']),
      firstShotAt: maybe(raw.firstShotAt, time), firstKillAt: maybe(raw.firstKillAt, time), dogDownAt: maybe(raw.dogDownAt, time),
      stormAt: maybe(raw.stormAt, time), finalAt: maybe(raw.finalAt, time),
      panics: { bark: int(panics.bark), thunder: int(panics.thunder), shot: int(panics.shot), bolt: int(panics.bolt), rock: int(panics.rock) },
      boltKills: int(raw.boltKills), volcano: raw.volcano === true, propHits: int(raw.propHits),
      ...(raw.quiet !== undefined && { quiet: time(raw.quiet) }),
      agents: agents.map((a: unknown) => {
        if (!isRaw(a)) throw new Bad();
        return {
          kind: oneOf(a.kind, ['human', 'bot']), profile: maybe(a.profile, word), won: flag(a.won), start: place(a.start), diedAt: maybe(a.diedAt, time), died: maybe(a.died, place),
          killedBy: maybe(a.killedBy, (v) => int(v, agents.length - 1)), left: flag(a.left),
          kills: int(a.kills), innocent: int(a.innocent), shots: int(a.shots), firstShotAt: maybe(a.firstShotAt, time),
          ...(a.suspectedReal !== undefined && { suspectedReal: int(a.suspectedReal) }),
          ...(a.suspectedAgents !== undefined && { suspectedAgents: int(a.suspectedAgents) }), draws: int(a.draws), jumps: int(a.jumps),
          dances: int(a.dances), throws: int(a.throws ?? 0), shears: int(a.shears ?? 0), fed: int(a.fed ?? 0), bleats: int(a.bleats), runTime: time(a.runTime), grazeTime: time(a.grazeTime),
        };
      }),
    };
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}

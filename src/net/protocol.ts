import { BARK_BEATS, BARK_TIME, type DogView } from '../sim/dog';
import type { Deadline, EndReason, PublicSheep, SimEvent } from '../sim/types';

/** Protocollo tra client e stanza. Il client non riceve mai ruoli, seed o l'abbinamento nome-pecora prima della fine. */

export const NET = {
  maxPlayers: 8,
  minPlayers: 2,
  countdown: 5,
  /** Una partita pubblica parte da sola dopo questo tempo dal primo arrivo, conto alla rovescia compreso (s). */
  publicWait: 25,
  snapshotEvery: 2,
  nameMax: 16,
  /** Ogni quanto il telefono si fa sentire e controlla che il server risponda (s). */
  ping: 2,
  /** Senza messaggi per questo tempo, in partita si risulta scollegati e la pecora si muove da sola (s). */
  silentNeutral: 3,
  /** In partita, dopo questo tempo scollegato si esce dal gioco e la pecora torna una pecora vera (s). */
  matchGrace: 30,
  /** E in tutta la partita si può restare scollegati al massimo per questo tempo, sommando ogni volta (s). */
  matchAway: 120,
  /** Fuori partita un telefono muto per questo tempo risulta scollegato (s). */
  lobbySilent: 45,
  /** L'host scollegato per questo tempo cede il ruolo (s): deve poter uscire a mandare il link. */
  hostGrace: 120,
  /** Dopo questo tempo scollegato si esce dalla stanza (s). */
  roomGrace: 300,
  /** Stanza eliminata dopo questo tempo senza attività (s). */
  roomIdle: 1800,
  /** In una stanza dove nessuno entra, tocca o gioca per questo tempo il collegamento si chiude (s): tenerlo aperto consuma i limiti di tutti. */
  lobbyIdle: 1800,
  maxRewind: 0.4,
} as const;

/** Classifiche dei giocatori online. */
export const RANK = {
  /** Righe mostrate. */
  top: 50,
  /** La percentuale di vittorie conta da tante partite in su: una sola vinta sarebbe il 100%. */
  minPlayed: 5,
  /** Persone che servono perché una partita conti: contro i soli bot ognuno vincerebbe quanto vuole. */
  minPeople: 2,
} as const;

/** Segreto del telefono di chi partecipa alle classifiche. Gli altri giocatori non lo ricevono mai. */
export const RANK_KEY_RE = /^[0-9a-f]{24}$/;

/** Niente punti: solo vittorie, agenti eliminati e percentuale di vittorie. */
export type RankMeasure = 'wins' | 'kills' | 'rate';

export interface RankRow {
  /** A parità di tutto il posto è lo stesso. */
  place: number;
  name: string;
  played: number;
  wins: number;
  kills: number;
  you: boolean;
}

export interface RankBoard {
  top: RankRow[];
  /** La riga di chi guarda, anche se è più in basso. */
  me: RankRow | null;
}

export type Rankings = Record<'week' | 'always', Record<RankMeasure, RankBoard>>;

/** Nome da mostrare, oppure '' se non c'è niente di leggibile: senza nome non si entra. */
export function cleanName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : '';
  // Via anche le lettere vuote e gli accenti impilati, che uscirebbero dalla riga coprendo lo schermo degli altri.
  const name = [...s.normalize('NFC').replace(/[\p{C}\p{Z}\s\u115f\u1160\u3164\uffa0\u2800]+/gu, ' ').replace(/(\p{M}{2})\p{M}+/gu, '$1').trim()].slice(0, NET.nameMax).join('').trim();
  return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(name) ? name : '';
}

/** Due persone con lo stesso nome non si distinguerebbero: la seconda prende un numero. Maiuscole, accenti e spazi non contano. */
export function uniqueName(name: string, taken: readonly string[]): string {
  const key = (s: string): string => s.normalize('NFKD').replace(/[\p{M}\s]/gu, '').toLowerCase();
  const used = new Set(taken.map(key));
  let out = name;
  for (let n = 2; used.has(key(out)); n++) out = `${[...name].slice(0, NET.nameMax - ` ${n}`.length).join('').trim()} ${n}`;
  return out;
}

/** Quanti bot giocano: nessuno, oppure uno per ogni posto libero. Il posto di chi è scollegato resta suo. */
export function botSeats(players: number, fill: boolean): number {
  return fill ? Math.max(0, NET.maxPlayers - players) : 0;
}

/** Ci sono abbastanza agenti per cominciare? Serve sempre almeno una persona collegata. */
export function canStart(online: number, players: number, fill: boolean): boolean {
  return online >= 1 && online + botSeats(players, fill) >= NET.minPlayers;
}

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
export const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export const FLAG = { run: 1, graze: 2, aim: 4, bleat: 8, fire: 16, jump: 32, dance: 64, grab: 128, struggle: 256, shear: 512 } as const;

export interface NetCommand {
  t: 'cmd';
  /** Numero del tick locale da cui vale il comando. */
  s: number;
  x: number;
  z: number;
  f: number;
  /** Yaw e pitch dello sguardo, yaw del colpo. */
  y: number;
  p: number;
  a: number;
  /** Di quanto sale il colpo per ogni metro. */
  h: number;
  /** Punto (x, y, z) in cui la linea del mirino passa accanto alla propria pecora. */
  o?: [number, number, number] | null;
  /** Istante di simulazione che il giocatore sta vedendo (compensazione della latenza). */
  r: number;
}

export type ClientMessage =
  /** `stats`: acconsente alle statistiche anonime. `rank`: solo chi ha scelto di comparire nelle classifiche. */
  | { t: 'hello'; name: string; token?: string; stats?: boolean; rank?: string }
  | { t: 'start' }
  | { t: 'cancel' }
  /** Solo l'host, prima di partire: i posti liberi vanno ai bot? */
  | { t: 'fill'; on: boolean }
  /** Solo l'host, quando non gioca più nessuna persona: finire in fretta la partita dei bot. */
  | { t: 'skip' }
  /** Solo l'host: toglie dalla stanza una persona che non sta giocando. Non può rientrare. */
  | { t: 'kick'; id: number }
  | { t: 'leave' }
  | { t: 'ping' }
  /** È entrato nelle classifiche, o ne è uscito, mentre era nella stanza. Vale dalla prossima partita. */
  | { t: 'rank'; rank: string | null }
  | NetCommand;

export type RoomPhase = 'lobby' | 'countdown' | 'playing';

export interface RoomPlayer {
  id: number;
  name: string;
  /** Da 0 a `maxPlayers` - 1, diverso per ogni giocatore della stanza. */
  color: number;
  /** Falso anche per chi in partita non dà segni di vita, pur col collegamento ancora aperto. */
  online: boolean;
  host: boolean;
  /** Entrato a partita iniziata: gioca la prossima. */
  waiting: boolean;
  /** Eliminato nella partita in corso. Non dice quale fosse la sua pecora. */
  out: boolean;
  /** Colori dei giocatori che ha eliminato nella partita in corso, in ordine. Visibili a tutti; non dicono quali pecore fossero. */
  loot: number[];
  /** Solo per i bot: quale nome mostrare tra quelli di `BOT_NAMES`, nella lingua di chi guarda. */
  bot?: number;
}

export interface RoomInfo {
  t: 'room';
  code: string;
  phase: RoomPhase;
  you: number;
  players: RoomPlayer[];
  /** Stanza pubblica: parte da sola, senza host, e dura una sola partita. */
  open: boolean;
  /** Secondi mancanti alla partenza. In una stanza pubblica anche mentre si aspettano altri. */
  countdown: number;
  /** I posti liberi vanno ai bot: lo sceglie l'host, all'inizio no. */
  fill: boolean;
  /** Restano solo bot e il server sta finendo la partita in fretta. */
  rush: boolean;
}

export interface EndAgent {
  sheep: number;
  name: string;
  color: number;
  /** Ha lasciato la partita prima della fine, da vivo. */
  left: boolean;
  you: boolean;
  alive: boolean;
  /** Come in `RoomPlayer`. */
  loot: number[];
  winner: boolean;
  /** Come in `RoomPlayer`. */
  bot?: number;
}

export type ErrorCode = 'full' | 'missing' | 'replaced' | 'name' | 'bad' | 'slow' | 'over' | 'rude' | 'kicked' | 'idle';

export type ServerMessage =
  | { t: 'joined'; token: string }
  | RoomInfo
  /**
   * `voices`: numero casuale, estraneo al seed, da cui ogni client ricava lo stesso belato per ogni pecora.
   * `damage`: colpi già presi da ogni oggetto, per chi entra o si ricollega a partita iniziata.
   */
  | { t: 'match'; sheep: number | null; count: number; duration: number; voices?: number; damage?: number[] }
  | { t: 'ev'; time: number; e: SimEvent[] }
  /** Solo a chi è stato eliminato: gli agenti ancora in gioco e il colore del giocatore. */
  | { t: 'agents'; agents: { sheep: number; color: number }[] }
  /** `rushed`: la fine è stata giocata in fretta, senza mostrarla. `film`: la partita si può rivedere e condividere. */
  | { t: 'end'; reason: EndReason; draw: boolean; agents: EndAgent[]; rushed?: boolean; film?: boolean }
  | { t: 'error'; code: ErrorCode }
  | { t: 'pong' };

// ------------------------------------------------------------ istantanee binarie

const HEADER = 16;
const STRIDE = 16;
/** In coda, dopo le pecore: il cane. */
const DOG_BYTES = 8;
/** Cambia con il formato: una pagina vecchia rifiuta le istantanee nuove. */
const VERSION = 7;
const DEADLINES: readonly Deadline[] = ['lightning', 'volcano'];

export interface SnapSheep {
  x: number;
  z: number;
  yaw: number;
  headYaw: number;
  headPitch: number;
  grazing: boolean;
  bleating: boolean;
  alive: boolean;
  revealed: boolean;
  /** Vero solo da morto: si scopre che era un agente. */
  deadAgent: boolean;
  /** Uccisa da un fulmine o da un masso. */
  scorched: boolean;
  aim: number;
  /** Fase del salto, 0..2. */
  jump: number;
  /** Fase del balletto, 0..1. */
  dance: number;
  /** In braccio, in volo o a terra che rotola, 0..3 (vedi `carry.ts`). */
  toss: number;
  /** La pecora che porta in braccio, o -1. */
  carrying: number;
  /** Lana, 0..2 (vedi `shear.ts`), e la pecora che sta tosando, o -1. */
  shear: number;
  shearing: number;
  /** Nuda, con gli occhiali in vista: solo allora si sa che è un agente. */
  unmasked: boolean;
}

export interface SnapDog {
  x: number;
  z: number;
  yaw: number;
  alive: boolean;
  barking: boolean;
  /** Quanti «bau»: uno solo è un falso allarme. */
  barks: number;
}

export interface Snapshot {
  time: number;
  /** Tick locale del client a cui corrisponde questo stato. */
  ack: number;
  /** In braccio a un altro: quanto manca a divincolarsi, 0..1. Lo sa solo chi è preso. */
  freed: number;
  agentsAlive: number;
  /** Solo a tempo scaduto: prima nessuno sa cosa toccherà. */
  deadline: Deadline | null;
  sheep: SnapSheep[];
  dog: SnapDog;
}

/** Parte comune a tutti: si codifica una volta sola per tick. */
export function encodeSnapshot(
  time: number, agentsAlive: number, sheep: readonly PublicSheep[], dog: DogView, deadAgent: (id: number) => boolean,
  deadline: Deadline | null = null,
): ArrayBuffer {
  const buf = new ArrayBuffer(HEADER + sheep.length * STRIDE + DOG_BYTES);
  const v = new DataView(buf);
  v.setUint8(0, VERSION);
  v.setUint8(1, agentsAlive);
  v.setUint8(2, deadline ? DEADLINES.indexOf(deadline) + 1 : 0);
  v.setUint8(3, sheep.length);
  v.setFloat32(4, time, true);
  let o = HEADER;
  for (const s of sheep) {
    v.setInt16(o, Math.round(s.x * 100), true);
    v.setInt16(o + 2, Math.round(s.z * 100), true);
    v.setInt16(o + 4, Math.round(s.yaw * 10000), true);
    v.setInt8(o + 6, Math.round(s.headYaw * 50));
    v.setInt8(o + 7, Math.round(s.headPitch * 50));
    v.setUint8(o + 8,
      (s.grazing ? 1 : 0) | (s.bleating ? 2 : 0) | (s.alive ? 4 : 0) | (s.revealed ? 8 : 0) | (!s.alive && deadAgent(s.id) ? 16 : 0) | (s.scorched ? 32 : 0) | (s.unmasked ? 64 : 0));
    v.setUint8(o + 9, Math.round(s.aimProgress * 255));
    v.setUint8(o + 10, Math.round(s.jump * 127));
    v.setUint8(o + 11, Math.round(s.dance * 255));
    // Arrotondato per eccesso: appena preso è già in braccio.
    v.setUint8(o + 12, s.toss > 0 ? Math.min(255, Math.max(1, Math.ceil(s.toss * 85 - 1e-3))) : 0);
    v.setUint8(o + 13, s.carrying + 1);
    // Per difetto: nuda lo è solo quando lo è davvero.
    v.setUint8(o + 14, s.shear > 0 ? Math.max(1, Math.floor(s.shear * 127 + 1e-3)) : 0);
    v.setUint8(o + 15, s.shearing + 1);
    o += STRIDE;
  }
  v.setInt16(o, Math.round(dog.x * 100), true);
  v.setInt16(o + 2, Math.round(dog.z * 100), true);
  v.setInt16(o + 4, Math.round(dog.yaw * 10000), true);
  v.setUint8(o + 6, (dog.alive ? 1 : 0) | (dog.alive && time - dog.barkAt < BARK_TIME ? 2 : 0) | (dog.barks === 1 ? 4 : 0));
  return buf;
}

/** Aggiunge i dati personali su una copia. */
export function personalize(base: ArrayBuffer, ack: number, freed = 0): ArrayBuffer {
  const buf = base.slice(0);
  const v = new DataView(buf);
  v.setInt32(8, ack, true);
  v.setUint8(12, Math.round(freed * 255));
  return buf;
}

export function decodeSnapshot(buf: ArrayBuffer): Snapshot | null {
  if (buf.byteLength < HEADER) return null;
  const v = new DataView(buf);
  const n = v.getUint8(3);
  if (v.getUint8(0) !== VERSION || buf.byteLength !== HEADER + n * STRIDE + DOG_BYTES) return null;
  const sheep: SnapSheep[] = [];
  for (let i = 0, o = HEADER; i < n; i++, o += STRIDE) {
    const f = v.getUint8(o + 8);
    sheep.push({
      x: v.getInt16(o, true) / 100,
      z: v.getInt16(o + 2, true) / 100,
      yaw: v.getInt16(o + 4, true) / 10000,
      headYaw: v.getInt8(o + 6) / 50,
      headPitch: v.getInt8(o + 7) / 50,
      grazing: !!(f & 1), bleating: !!(f & 2), alive: !!(f & 4), revealed: !!(f & 8), deadAgent: !!(f & 16), scorched: !!(f & 32), unmasked: !!(f & 64),
      aim: v.getUint8(o + 9) / 255, jump: v.getUint8(o + 10) / 127, dance: v.getUint8(o + 11) / 255, toss: v.getUint8(o + 12) / 85, carrying: v.getUint8(o + 13) - 1,
      shear: v.getUint8(o + 14) / 127, shearing: v.getUint8(o + 15) - 1,
    });
  }
  const o = HEADER + n * STRIDE;
  const f = v.getUint8(o + 6);
  const dog = {
    x: v.getInt16(o, true) / 100, z: v.getInt16(o + 2, true) / 100, yaw: v.getInt16(o + 4, true) / 10000, alive: !!(f & 1), barking: !!(f & 2),
    barks: f & 4 ? 1 : BARK_BEATS.length,
  };
  return { agentsAlive: v.getUint8(1), deadline: DEADLINES[v.getUint8(2) - 1] ?? null, time: v.getFloat32(4, true), ack: v.getInt32(8, true), freed: v.getUint8(12) / 255, sheep, dog };
}

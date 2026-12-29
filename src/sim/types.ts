import type { ShotOrigin } from './shot';

/** `bolt` e `rock`: un fulmine o un masso caduto in mezzo al gregge, solo a tempo scaduto. */
export type PanicKind = 'bark' | 'thunder' | 'shot' | 'bolt' | 'rock';

/** Cosa succede a tempo scaduto: temporale o eruzione. */
export type Deadline = 'lightning' | 'volcano';

/** Gli spaventi che capitano a caso durante la partita. */
export const PANIC_KINDS: readonly PanicKind[] = ['bark', 'thunder', 'shot'];

/**
 * Comando inviato da giocatore e bot alla simulazione (stesso formato:
 * in futuro potrà viaggiare in rete verso un server autorevole).
 */
export interface Command {
  id: number;
  /** Direzione di movimento nel mondo, modulo 0..1. */
  moveX: number;
  moveZ: number;
  run: boolean;
  graze: boolean;
  /** Fronte: true solo nel tick in cui si preme. */
  bleat: boolean;
  /** Fronte: true solo nel tick in cui si preme. */
  jump: boolean;
  /** Fronte: true solo nel tick in cui si preme. */
  dance: boolean;
  /** Fronte: prende la pecora a un passo o, se ne porta già una, la lancia dove guarda (`lookYaw`, `lookPitch`). */
  grab: boolean;
  /** Fronte: comincia a tosare la pecora a un passo. Va avanti da sé finché chi tosa sta fermo. */
  shear: boolean;
  /** Fronte: un tocco per divincolarsi. Conta solo in braccio a un'altra. */
  struggle: boolean;
  aim: boolean;
  /** Fronte: true solo nel tick in cui si preme. */
  fire: boolean;
  /** Yaw assoluto verso cui guarda la testa (segue la telecamera). */
  lookYaw: number;
  lookPitch: number;
  /** Yaw assoluto del colpo. */
  aimYaw: number;
  /** Di quanto sale il colpo per ogni metro percorso (0 = orizzontale). */
  aimSlope?: number;
  /** Dove la linea del mirino passa accanto alla propria pecora. Senza, il colpo parte dalla zampa. */
  aimFrom?: ShotOrigin | null;
  /** Online: di quanti secondi era nel passato ciò che vedeva chi spara. */
  rewind?: number;
}

export function emptyCommand(id: number, lookYaw = 0): Command {
  return {
    id, moveX: 0, moveZ: 0, run: false, graze: false, bleat: false, jump: false, dance: false, grab: false, shear: false, struggle: false,
    aim: false, fire: false, lookYaw, lookPitch: 0, aimYaw: lookYaw,
  };
}

export type Role = 'normal' | 'player' | 'bot';

/** Stato osservabile di una pecora: non contiene il ruolo. */
export interface PublicSheep {
  id: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  /** Relativo al corpo. */
  headYaw: number;
  /** Positivo = in alto. */
  headPitch: number;
  grazing: boolean;
  bleating: boolean;
  alive: boolean;
  deathTime: number;
  revealed: boolean;
  /** 0..1 avanzamento estrazione occhiali/pistola. */
  aimProgress: number;
  /** Uccisa da un fulmine o da un masso: resta sporca di fumo. */
  scorched: boolean;
  /** 0 = a terra, 0..1 = in aria, 1..2 = rotolata. */
  jump: number;
  /** 0 = non balla, poi fino a 1. */
  dance: number;
  /** Presa da un'altra: 0 = no, fino a 1 = in braccio, fino a 2 = in volo, fino a 3 = rotola a terra. */
  toss: number;
  /** La pecora che porta in braccio, o -1. */
  carrying: number;
  /** Lana: 0 = intera, fino a 1 = la stanno tosando, fino a 2 = nuda (vedi `shear.ts`). */
  shear: number;
  /** La pecora che sta tosando, o -1. */
  shearing: number;
  /** Nuda, e senza la lana le si vedono gli occhiali. */
  unmasked: boolean;
}

export interface PanicEvent {
  serial: number;
  kind: PanicKind;
  x: number;
  z: number;
  start: number;
  end: number;
  /** Id dell'agente che l'ha causato (sparo), altrimenti null. */
  fromAgent: number | null;
  /** Falso allarme: qualche pecora scatta, altre alzano la testa, e finisce subito. */
  faint: boolean;
}

export type SimEvent =
  | { type: 'panic'; kind: PanicKind; x: number; z: number; fromAgent: number | null; faint: boolean }
  | { type: 'bleat'; id: number; x: number; z: number }
  | { type: 'jump'; id: number; x: number; z: number }
  | { type: 'land'; id: number; x: number; z: number; roll: boolean }
  /** `by` prende in braccio `id`. */
  | { type: 'grab'; id: number; by: number; x: number; z: number }
  /** `by` lancia `id`, o la lascia cadere. `escaped`: si è divincolata da sola. */
  | { type: 'throw'; id: number; by: number; x: number; z: number; dropped: boolean; escaped?: boolean }
  /** `id` è atterrata oltre il recinto: tra `bite` secondi i lupi la prendono. */
  | { type: 'wolves'; id: number; x: number; z: number; bite: number }
  /** `by` comincia a tosare `id`. */
  | { type: 'shear'; id: number; by: number; x: number; z: number }
  /** `id` si è accorta che `by` la sta tosando: dipende solo da dove guardava, mai dal ruolo. */
  | { type: 'alarm'; id: number; by: number }
  /** `id` è rimasta senza lana. `agent`: le si vedono gli occhiali. */
  | { type: 'shorn'; id: number; by: number; x: number; z: number; agent: boolean }
  /** Chi è stata lanciata tocca terra. */
  | { type: 'thud'; id: number; x: number; z: number }
  | { type: 'draw'; id: number }
  /** `hitId`: la pecora colpita, o `DOG_ID`. */
  | { type: 'shot'; id: number; x: number; z: number; tx: number; ty: number; tz: number; hitId: number | null }
  /** Un colpo ha raggiunto un oggetto in (x,z), con direzione (dx,dz): `hits` sono i colpi presi in tutto. */
  | { type: 'damage'; prop: number; hits: number; x: number; y: number; z: number; dx: number; dz: number }
  /** L'agente `by` ha abbattuto il cane: da qui in poi nessuno abbaia più. */
  | { type: 'dogDown'; by: number; x: number; z: number }
  /** Tempo scaduto: comincia il temporale, o l'eruzione. */
  | { type: 'storm'; kind: Deadline }
  /** Un fulmine cade su una pecora vera. */
  | { type: 'lightning'; x: number; z: number }
  /** Il vulcano lancia un masso: cadrà tra `flight` secondi su `id`, ovunque sia. */
  | { type: 'rock'; id: number; flight: number }
  /** Il masso è arrivato a terra. */
  | { type: 'impact'; id: number; x: number; z: number }
  /** Restano solo agenti. */
  | { type: 'final' }
  /** `by` è -1 se è stato un fulmine o un masso. `wolves`: l'hanno presa i lupi, lanciata da `by`. */
  | { type: 'eliminated'; id: number; by: number; wasAgent: boolean; x: number; z: number; wolves?: boolean }
  | { type: 'penalty'; id: number }
  | { type: 'end' };

export type EndReason = 'last-standing' | 'all-dead';

export interface MatchResult {
  winnerId: number | null;
  draw: boolean;
  reason: EndReason;
  endedAt: number;
}

export interface HeardSound {
  kind: PanicKind;
  x: number;
  z: number;
  time: number;
  fromSelf: boolean;
  /** Falso allarme: si sente che è più debole. */
  faint: boolean;
}

/** Ciò che un bot può percepire: niente ruoli, solo ciò che vede e sente. */
export interface BotView {
  now: number;
  /** `shearedBy`: chi lo sta tosando, solo se se n'è accorto; altrimenti -1. */
  self: PublicSheep & { aimT: number; shearedBy: number };
  /** Dove sente tosare qualcuno, abbastanza vicino. */
  snips: { x: number; z: number }[];
  visible: PublicSheep[];
  heard: HeardSound[];
  /** Scontro finale: le pecore vere sono finite. Lo sanno tutti, anche le persone lo leggono a schermo. */
  onlyAgents: boolean;
}

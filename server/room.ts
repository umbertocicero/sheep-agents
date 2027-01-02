import type { RankResult } from './ranks';
import { createBots, dealProfiles, type BotBrain } from '../src/bots/botBrain';
import { cloneConfig, type Difficulty } from '../src/config';
import {
  FLAG, NET, RANK, RANK_KEY_RE, botSeats, canStart, cleanName, encodeSnapshot, personalize, uniqueName,
  type EndAgent, type ErrorCode, type NetCommand, type RoomPhase, type RoomPlayer, type ServerMessage,
} from '../src/net/protocol';
import { rudeName } from '../src/net/rudeNames';
import { FilmRecorder, type Film } from '../src/film/film';
import { MatchRecorder, type MatchStats } from '../src/sim/matchStats';
import { clamp, wrapAngle } from '../src/sim/math';
import { OnlineMode } from '../src/sim/modes/online';
import { Rng } from '../src/sim/rng';
import { Simulation } from '../src/sim/simulation';
import { emptyCommand, type Command } from '../src/sim/types';
import { checkOrigin, checkYaw } from './aim';

/** Un collegamento aperto (WebSocket o finto, nei test). */
export interface Conn {
  send(data: string | ArrayBuffer): void;
  close(code: number, reason: string): void;
}

/** I messaggi che un collegamento può ancora mandare. Si ricarica col tempo; sotto zero non viene ascoltato. */
interface Gate {
  since: number;
  left: number;
  at: number;
  /** Da quale rete arriva (`guardKey`), o '' se non si sa. Resta in memoria: mai salvarlo. */
  from: string;
}

/** Chi compare nell'elenco dei giocatori: persone e bot. */
interface Listed {
  id: number;
  name: string;
  /** Colore nell'interfaccia, diverso per ogni giocatore della stanza. */
  color: number;
  // Partita in corso
  sheep: number | null;
  /** Eliminato nella partita in corso. */
  out: boolean;
  /** Colori di chi ha eliminato nella partita in corso, in ordine. */
  loot: number[];
}

/** Occupa un posto libero per una sola partita. */
interface Bot extends Listed {
  brain: BotBrain;
  /** Quale nome mostrare: lo sceglie il client, nella sua lingua. */
  bot: number;
}

interface Player extends Listed {
  token: string;
  /** Ha detto sì alle statistiche anonime. */
  stats?: boolean;
  /** Segreto per le classifiche, se ha scelto di esserci. Resta sul server. */
  rank: string | null;
  conn: Conn | null;
  /** Ultimo messaggio ricevuto (ms). */
  heardAt: number;
  /** Quando si è scollegato (ms). */
  offlineSince: number;
  /** In partita e muto da troppo: nell'elenco lampeggia e la sua pecora si muove da sola. */
  away: boolean;
  /** Da quando si muove da sola (ms), e per quanto lo ha già fatto in questa partita. */
  awaySince: number;
  awayFor: number;
  waiting: boolean;
  // Partita in corso
  cmd: NetCommand | null;
  cmdTick: number;
  /** Il comando con cui ha sparato: il colpo va dove puntava allora, anche se parte un attimo dopo. */
  shot: NetCommand | null;
  bleat: boolean;
  jumpUntil: number;
  dance: boolean;
  /** PRENDI o LANCIA: vale per un attimo, e solo se da allora non è già successo. */
  grabUntil: number;
  grabHad: boolean;
  /** TOSA: vale per un attimo, finché non comincia. */
  shearUntil: number;
  /** Tocchi per divincolarsi ancora da eseguire: la rete può portarne più d'uno insieme. */
  taps: number;
  fireUntil: number;
  firedBefore: number;
  /** Passa da un collegamento all'altro: ricollegandosi non si ricomincia da capo. */
  gate: Gate | null;
}

/** Chi ha iniziato la partita in corso, anche se poi è uscito. */
interface Entrant {
  player: Player | Bot;
  sheep: number;
  /** Segreto per le classifiche com'era all'inizio: toglierlo mentre si perde non cancella la sconfitta. Chi esce dalle classifiche lo ferma l'archivio. */
  rank: string | null;
  /** Punteggio di chi è uscito da vivo: la sua pecora non è più un agente. */
  left: { loot: number[] } | null;
}

export interface RoomDeps {
  /** Numero casuale imprevedibile a 32 bit. */
  random32(): number;
  token(): string;
  /** Chiamata quando cambia qualcosa da conservare. */
  changed?(): void;
  /** Statistiche di una partita finita, e risultati di chi è nelle classifiche: restano sul server. */
  /** `stats` è null se qualcuno non ha acconsentito alle statistiche. */
  ended?(stats: MatchStats | null, ranks: RankResult[]): void;
}

/** Stato minimo da conservare se il server viene spento tra una partita e l'altra. */
export interface SavedRoom {
  code: string;
  hostId: number;
  nextId: number;
  /** `color` manca nelle stanze salvate prima che esistesse. */
  players: { id: number; token: string; name: string; color?: number }[];
  /** I posti liberi vanno ai bot. Manca nelle stanze salvate prima che esistesse. */
  fill?: boolean;
  /** Stanza pubblica, e se la sua partita è già cominciata. Mancano nelle stanze con il codice. */
  open?: boolean;
  used?: boolean;
  /** Token di chi l'host ha tolto. */
  kicked?: string[];
  /** Ultima attività (ms). */
  activeAt: number;
}

const MAX_MESSAGE = 512;
/** Messaggi al secondo: il gioco ne manda una decina, e qualcuno in più toccando i pulsanti. */
const RATE = 45;
/** Quanti insieme: dopo un vuoto di rete arrivano tutti in una volta, e nessuno deve andare perso. */
const BURST = 90;
/** Oltre questi in eccesso non è un telefono che gioca: si scollega. */
const DEBT = 150;
/** Quanto pesa un messaggio che il gioco non manderebbe mai. */
const BAD_COST = 10;
/** Chi apre un collegamento deve presentarsi entro questo tempo (ms), e pochi alla volta possono farsi attendere. */
const HELLO_WAIT = 10_000;
/** Oltre questi lascia il posto chi aspetta da più tempo: il gioco si presenta subito, e riempire i posti non tiene fuori nessuno. */
const MAX_PENDING = 16;
/** Persone tolte che la stanza ricorda. */
const MAX_KICKED = 50;
/** Tocchi per divincolarsi tenuti in coda. */
const MAX_TAPS = 4;
/** Online il livello dei bot non si sceglie. */
const BOT_LEVEL: Difficulty = 'medium';
/** Quanti tick si giocano a ogni giro quando restano solo bot da far finire: i risultati devono arrivare in un attimo. */
const RUSH_TICKS = 240;

/** Pendenza massima di un colpo, su o giù. */
const MAX_SLOPE = 10;
const num = (v: unknown, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : 0);

const rankOf = (m: Record<string, unknown>): string | null => (typeof m.rank === 'string' && RANK_KEY_RE.test(m.rank) ? m.rank : null);

/** Una stanza: lobby, partita autorevole e giocatori. Non dipende da Cloudflare. */
export class Room {
  phase: RoomPhase = 'lobby';
  private players: Player[] = [];
  private bots: Bot[] = [];
  /** I posti liberi vanno ai bot. */
  private fill = false;
  /** Nessuno gioca più: il resto della partita si gioca in fretta, senza mostrarlo. */
  private rush = false;
  private readonly byConn = new Map<Conn, Player>();
  private readonly gates = new Map<Conn, Gate>();
  /** Collegamenti chiusi: ciò che era ancora in viaggio non conta. */
  private readonly gone = new WeakSet<Conn>();
  /** Pubblica: nessuno comanda, parte da sola e dura una sola partita. */
  readonly open: boolean;
  private used = false;
  /** Chi l'host ha tolto non rientra: né con il suo posto né, finché la stanza è in memoria, dalla stessa rete. */
  private kicked: string[] = [];
  private readonly kickedFrom = new Set<string>();
  private hostId = -1;
  private nextId = 1;
  private startAt = 0;
  private lastCountdown = 0;
  private lastActivity: number;
  /** Ultima volta che qualcuno ha fatto qualcosa, oltre a tenere aperta la pagina (ms). */
  private usedAt: number;
  private lastStep = 0;
  private acc = 0;
  private sim: Simulation | null = null;
  private recorder: MatchRecorder | null = null;
  private filming: FilmRecorder | null = null;
  /** L'ultima partita finita, da rivedere. Resta in memoria: si conserva solo se qualcuno lo chiede. */
  film: Film | null = null;
  private entrants: Entrant[] = [];
  private voices = 0;

  constructor(readonly code: string, private readonly deps: RoomDeps, now: number, saved?: SavedRoom, open = false) {
    this.lastActivity = this.usedAt = now;
    this.open = saved?.open ?? open;
    this.fill = this.open;
    if (saved) {
      this.lastActivity = saved.activeAt;
      this.hostId = saved.hostId;
      this.nextId = saved.nextId;
      this.fill = saved.fill ?? false;
      this.used = saved.used ?? false;
      this.kicked = saved.kicked ?? [];
      for (const p of saved.players) this.players.push(this.newPlayer(p.id, p.token, p.name, now, p.color));
    }
  }

  private newPlayer(id: number, token: string, name: string, now: number, color = this.freeColor()): Player {
    return {
      id, token, rank: null, name, color, conn: null, heardAt: now, offlineSince: now, away: false, awaySince: 0, awayFor: 0, waiting: false, sheep: null, out: false, loot: [], cmd: null, shot: null, cmdTick: 0,
      bleat: false, jumpUntil: -1, dance: false, grabUntil: -1, grabHad: false, shearUntil: -1, taps: 0, fireUntil: -1, firedBefore: 0, gate: null,
    };
  }

  private freeColor(): number {
    let c = 0;
    while (this.listed().some((p) => p.color === c)) c++;
    return c;
  }

  save(): SavedRoom {
    return {
      code: this.code, hostId: this.hostId, nextId: this.nextId, fill: this.fill, activeAt: this.lastActivity,
      ...(this.open && { open: true, used: this.used }),
      ...(this.kicked.length && { kicked: this.kicked }),
      players: this.players.map(({ id, token, name, color, stats }) => ({ id, token, name, color, stats })),
    };
  }

  /** Serve un ciclo veloce (partita o conto alla rovescia)? */
  get busy(): boolean {
    return this.phase !== 'lobby';
  }

  /** Persone collegate adesso. */
  get people(): number {
    return this.online().length;
  }

  /** Se è pubblica e aspetta altri: quanti sono, quanti posti restano e fino a quando (ms). */
  get waitingFor(): { people: number; free: number; until: number } | null {
    if (!this.open || this.used || this.phase !== 'lobby' || !this.startAt) return null;
    // Chi ha aperto il collegamento e non si è ancora presentato occupa già il suo posto, finché ha tempo per farlo.
    const arriving = this.gates.size - this.byConn.size;
    return { people: this.people, free: Math.max(0, NET.maxPlayers - this.players.length - arriving), until: this.startAt - NET.countdown * 1000 };
  }

  expired(now: number): boolean {
    return now - this.lastActivity > NET.roomIdle * 1000;
  }

  private listed(): Listed[] {
    return [...this.players, ...this.bots];
  }

  private get ready(): boolean {
    return canStart(this.online().length, this.players.length, this.fill);
  }

  private online(): Player[] {
    return this.players.filter((p) => p.conn);
  }

  // ------------------------------------------------------------ messaggi

  /** Un collegamento appena aperto: ha poco tempo per presentarsi. `from`: la rete da cui arriva. */
  attach(conn: Conn, now: number, from = ''): void {
    if (this.gates.size - this.byConn.size >= MAX_PENDING) {
      for (const c of this.gates.keys()) {
        if (this.byConn.has(c)) continue;
        this.drop(c, 4002, 'troppi collegamenti');
        break;
      }
    }
    this.gates.set(conn, { since: now, left: BURST, at: now, from });
  }

  private drop(conn: Conn, code: number, reason: string): void {
    this.gone.add(conn);
    this.gates.delete(conn);
    conn.close(code, reason);
  }

  private parse(raw: unknown): Record<string, unknown> | null {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return null;
    try {
      const v: unknown = JSON.parse(raw);
      return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  private refill(g: Gate, now: number): void {
    g.left = Math.min(BURST, g.left + (Math.max(0, now - g.at) / 1000) * RATE);
    g.at = now;
  }

  receive(conn: Conn, raw: unknown, now: number): void {
    if (this.gone.has(conn)) return;
    if (!this.gates.has(conn)) this.attach(conn, now);
    const gate = this.gates.get(conn);
    if (!gate) return;
    const m = this.parse(raw);
    this.refill(gate, now);
    gate.left -= m ? 1 : BAD_COST;
    if (gate.left < -DEBT) {
      this.detach(conn, now);
      this.drop(conn, 4002, 'troppi messaggi');
      return;
    }
    if (!m || gate.left < 0) return;
    const p = this.byConn.get(conn);
    if (!p) {
      if (m.t === 'hello') this.hello(conn, m, now);
      return;
    }
    p.heardAt = now;
    this.lastActivity = now;
    if (m.t !== 'ping') this.usedAt = now;
    const isHost = this.isHost(p);
    switch (m.t) {
      case 'cmd':
        this.command(p, m);
        break;
      case 'ping':
        this.send(p, { t: 'pong' });
        break;
      case 'rank':
        p.rank = rankOf(m);
        break;
      case 'start':
        if (isHost && this.phase === 'lobby' && this.ready) {
          this.phase = 'countdown';
          this.startAt = now + NET.countdown * 1000;
          this.lastCountdown = NET.countdown;
          this.broadcastRoom();
        }
        break;
      case 'cancel':
        if (isHost && this.phase === 'countdown') {
          this.phase = 'lobby';
          this.broadcastRoom();
        }
        break;
      case 'fill':
        if (isHost && this.phase === 'lobby' && typeof m.on === 'boolean' && m.on !== this.fill) {
          this.fill = m.on;
          this.broadcastRoom();
          this.deps.changed?.();
        }
        break;
      case 'skip':
        if ((isHost || this.open) && this.phase === 'playing' && !this.players.some((x) => x.sheep !== null && !x.out)) this.startRush();
        break;
      case 'kick':
        if (isHost && !this.open) this.kick(this.players.find((x) => x.id === m.id && x !== p), now);
        break;
      case 'leave':
        this.detach(conn, now);
        this.remove(p);
        this.drop(conn, 1000, 'uscito');
        break;
    }
  }

  private hello(conn: Conn, m: Record<string, unknown>, now: number): void {
    const name = cleanName(m.name);
    if (!name) {
      this.refuse(conn, 'name');
      return;
    }
    // Tra sconosciuti il nome lo leggono anche bambini; con il codice si gioca tra amici.
    if (this.open && rudeName(name)) {
      this.refuse(conn, 'rude');
      return;
    }
    const token = typeof m.token === 'string' ? m.token : '';
    let p = token ? this.players.find((x) => x.token === token) : undefined;
    if (!p && (this.kicked.includes(token) || this.kickedFrom.has(this.gates.get(conn)!.from))) {
      this.refuse(conn, 'kicked');
      return;
    }
    // Una stanza pubblica dura una partita: poi se ne cerca un'altra. Chi la sta giocando può tornare.
    if (this.open && this.used && (!p || this.phase !== 'playing')) {
      this.refuse(conn, 'over');
      return;
    }
    if (p) {
      const old = p.conn;
      if (old) {
        this.byConn.delete(old);
        this.sendTo(old, { t: 'error', code: 'replaced' });
        this.drop(old, 4001, 'aperto altrove');
      }
      // A partita in corso il nome non cambia: qualcuno potrebbe spacciarsi per un altro.
      if (this.phase === 'lobby') p.name = uniqueName(name, this.players.filter((x) => x !== p).map((x) => x.name));
    } else {
      if (this.players.length >= NET.maxPlayers) this.dropOneOffline();
      if (this.players.length >= NET.maxPlayers) {
        this.refuse(conn, 'full');
        return;
      }
      p = this.newPlayer(this.nextId++, this.deps.token(), uniqueName(name, this.players.map((x) => x.name)), now);
      p.waiting = this.phase === 'playing';
      this.players.push(p);
      this.usedAt = now;
      if (this.hostId < 0) this.hostId = p.id;
    }
    p.stats = m.stats === true;
    const gate = this.gates.get(conn)!;
    if (p.gate) {
      this.refill(p.gate, now);
      gate.left = Math.min(gate.left, p.gate.left);
    }
    p.gate = gate;
    p.conn = conn;
    p.rank = rankOf(m);
    p.heardAt = now;
    this.setAway(p, false, now);
    // Il comando di prima dello scollegamento non vale più: il telefono ne manda subito uno nuovo.
    p.cmd = null;
    this.lastActivity = now;
    this.byConn.set(conn, p);
    this.send(p, { t: 'joined', token: p.token });
    this.waitForOthers(now);
    this.broadcastRoom();
    if (this.sim) {
      this.sendMatch(p);
      if (p.out) this.sendAgents(p);
    }
    this.deps.changed?.();
  }

  private refuse(conn: Conn, code: ErrorCode): void {
    this.sendTo(conn, { t: 'error', code });
    this.drop(conn, 4000, code);
  }

  /** Stanza piena: libera il posto di chi è scollegato e non sta giocando. */
  private dropOneOffline(): void {
    const p = this.players.find((x) => !x.conn && x.sheep === null && x.id !== this.hostId);
    if (p) this.players.splice(this.players.indexOf(p), 1);
  }

  private command(p: Player, m: Record<string, unknown>): void {
    if (!this.sim || p.sheep === null) return;
    const f = num(m.f, 0, 1023) | 0;
    p.cmd = {
      t: 'cmd', s: num(m.s, 0, 2 ** 30) | 0, x: num(m.x, -1, 1), z: num(m.z, -1, 1), f,
      y: wrapAngle(num(m.y, -1000, 1000)), p: num(m.p, -2, 2), a: num(m.a, -1000, 1000), r: num(m.r, 0, 1e6),
      h: num(m.h, -MAX_SLOPE, MAX_SLOPE),
      o: Array.isArray(m.o) && m.o.length === 3 ? [num(m.o[0], -100, 100), num(m.o[1], 0, 10), num(m.o[2], -100, 100)] : null,
    };
    p.cmdTick = this.sim.tick;
    if (f & FLAG.bleat) p.bleat = true;
    if (f & FLAG.dance) p.dance = true;
    if (f & FLAG.struggle) p.taps = Math.min(MAX_TAPS, p.taps + 1);
    if (f & FLAG.grab) {
      // Qui la pecora a un passo può arrivarci un attimo dopo che sul telefono.
      p.grabUntil = this.sim.time + 0.3;
      p.grabHad = this.sim.sheep[p.sheep].carrying >= 0;
    }
    if (f & FLAG.shear) p.shearUntil = this.sim.time + 0.3;
    // Come per lo sparo: sul telefono la pausa tra due salti può finire un attimo prima che qui.
    if (f & FLAG.jump) p.jumpUntil = this.sim.time + 0.3;
    if (f & FLAG.fire) {
      // La pistola può essere pronta sul telefono un attimo prima che qui.
      p.fireUntil = this.sim.time + 0.3;
      p.shot = p.cmd;
      p.firedBefore = this.sim.sheep[p.sheep].agent!.shotsFired;
    }
  }

  /** Il collegamento si è chiuso. */
  detach(conn: Conn, now: number): void {
    this.gone.add(conn);
    this.gates.delete(conn);
    const p = this.byConn.get(conn);
    if (!p) return;
    this.byConn.delete(conn);
    p.conn = null;
    p.offlineSince = now;
    if (this.phase === 'countdown' && !this.ready) this.phase = 'lobby';
    // Chi arriverà dopo deve avere tutta l'attesa.
    if (this.open && !this.people && this.phase === 'lobby') this.startAt = 0;
    this.broadcastRoom();
  }

  /** Cambia solo lo stato: chi chiama avvisa la stanza. */
  private setAway(p: Player, away: boolean, now: number): boolean {
    if (p.away === away) return false;
    p.away = away;
    if (away) p.awaySince = now;
    else p.awayFor += now - p.awaySince;
    if (p.sheep !== null) this.sim?.autopilot(p.sheep, away);
    return true;
  }

  private remove(p: Player): void {
    const i = this.players.indexOf(p);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.quitMatch(p);
    if (p.id === this.hostId) this.passHost();
    this.broadcastRoom();
    this.deps.changed?.();
  }

  /** Toglie un intruso. Non mentre gioca: l'host eliminerebbe così gli avversari. */
  private kick(p: Player | undefined, now: number): void {
    if (!p || (this.phase === 'playing' && p.sheep !== null)) return;
    this.kicked = [...this.kicked, p.token].slice(-MAX_KICKED);
    const from = p.gate?.from;
    // Nella stessa casa o nella stessa classe tutti arrivano dalla stessa rete: chiuderla terrebbe fuori gli amici.
    if (from && !this.players.some((x) => x !== p && x.gate?.from === from)) this.kickedFrom.add(from);
    const c = p.conn;
    if (c) {
      this.sendTo(c, { t: 'error', code: 'kicked' });
      this.detach(c, now);
      this.drop(c, 4000, 'kicked');
    }
    this.remove(p);
  }

  /** L'host diventa chi è entrato per primo tra i presenti. */
  private passHost(): void {
    const next = this.online().find((x) => x.id !== this.hostId) ?? this.players.find((x) => x.id !== this.hostId);
    this.hostId = next ? next.id : -1;
  }

  /** Chi abbandona non viene sostituito: se era vivo, la sua pecora torna una pecora vera. */
  private quitMatch(p: Player): void {
    if (p.sheep === null || !this.sim) return;
    const id = p.sheep;
    p.sheep = null;
    // Chi torna dopo aver abbandonato aspetta la prossima partita; chi era già eliminato resta sbarrato.
    p.waiting = !p.out;
    const { alive, agent } = this.sim.sheep[id];
    if (alive) {
      this.entrants.find((e) => e.sheep === id)!.left = { loot: this.lootOf(agent!.victims) };
      this.sim.releaseAgent(id);
      for (const q of this.players) if (q.out) this.sendAgents(q);
    }
    this.broadcastRoom();
  }

  // ------------------------------------------------------------ tempo

  update(now: number): void {
    for (const [c, g] of [...this.gates]) if (!this.byConn.has(c) && now - g.since > HELLO_WAIT) this.drop(c, 4003, 'nessuna presentazione');
    for (const p of [...this.players]) {
      const silent = (now - p.heardAt) / 1000;
      const limit = this.phase === 'playing' && p.sheep !== null ? NET.matchGrace : NET.lobbySilent;
      if (p.conn && silent > limit) {
        const c = p.conn;
        this.detach(c, now);
        // Il telefono è muto da "silent" secondi, non da adesso.
        p.offlineSince = p.heardAt;
        this.drop(c, 4003, 'nessuna risposta');
      }
      if (!p.conn) {
        const off = (now - p.offlineSince) / 1000;
        if (off > NET.matchGrace) this.quitMatch(p);
        if (off > NET.roomGrace) this.remove(p);
        else if (off > NET.hostGrace && p.id === this.hostId && this.online().length > 0) {
          this.passHost();
          this.broadcastRoom();
          this.deps.changed?.();
        }
      }
      // Conta da quando tace, non da quando cade il collegamento: Safari in secondo piano non lo chiude,
      // e chi si ricollega subito non deve far lampeggiare niente.
      const inGame = this.phase === 'playing' && p.sheep !== null && !p.out;
      if (this.setAway(p, inGame && (now - p.heardAt) / 1000 > NET.silentNeutral, now)) this.broadcastRoom();
      // Da scollegati la pecora si muove proprio come una vera: andare e venire apposta sarebbe il travestimento perfetto.
      if (p.away && (p.awayFor + now - p.awaySince) / 1000 > NET.matchAway) {
        const c = p.conn;
        if (c) {
          this.detach(c, now);
          // Ricollegandosi scopre di aver perso la pecora.
          this.drop(c, 4003, 'via troppo a lungo');
        }
        this.quitMatch(p);
      }
    }
    if (this.phase === 'lobby' && this.byConn.size && (now - this.usedAt) / 1000 > NET.lobbyIdle) this.closeIdle(now);
    if (this.waitForOthers(now)) this.broadcastRoom();
    if (this.phase === 'countdown') {
      const left = Math.ceil((this.startAt - now) / 1000);
      if (left <= 0) this.begin(now);
      else if (left !== this.lastCountdown) {
        this.lastCountdown = left;
        this.broadcastRoom();
      }
    } else if (this.phase === 'playing') this.advance(now);
  }

  /** Una pagina dimenticata aperta: si saluta tutti, e il posto resta per chi torna. */
  private closeIdle(now: number): void {
    this.usedAt = now;
    for (const c of [...this.byConn.keys()]) {
      this.sendTo(c, { t: 'error', code: 'idle' });
      this.detach(c, now);
      this.drop(c, 4003, 'idle');
    }
  }

  /** Stanza pubblica: si aspetta un po' che arrivi qualcuno, poi si parte comunque. Vero se c'è qualcosa da dire alla stanza. */
  private waitForOthers(now: number): boolean {
    if (!this.open || this.used || this.phase !== 'lobby' || !this.people) return false;
    if (!this.startAt) this.startAt = now + NET.publicWait * 1000;
    // Tutti i posti presi: non c'è più nessuno da aspettare.
    if (this.people >= NET.maxPlayers) this.startAt = Math.min(this.startAt, now + NET.countdown * 1000);
    const left = Math.max(1, Math.ceil((this.startAt - now) / 1000));
    if (left <= NET.countdown) this.phase = 'countdown';
    else if (left === this.lastCountdown) return false;
    this.lastCountdown = left;
    return true;
  }

  private begin(now: number): void {
    const humans = this.online();
    if (!this.ready) {
      this.phase = 'lobby';
      this.broadcastRoom();
      return;
    }
    if (this.open) {
      // Il posto di chi se n'è andato aspettando va a un bot.
      this.players = humans;
      this.used = true;
    }
    const cfg = cloneConfig();
    const mode = new OnlineMode(cfg.sim.matchDuration, humans.length, botSeats(this.players.length, this.fill));
    const seed = this.deps.random32();
    const sim = new Simulation({ seed, config: cfg, mode, historySeconds: NET.maxRewind });
    this.sim = sim;
    const deal = dealProfiles(seed, cfg);
    this.recorder = new MatchRecorder(sim, (id) => deal[mode.botIds.indexOf(id) % deal.length] ?? null);
    this.filming = new FilmRecorder(sim);
    this.voices = this.deps.random32();
    for (const p of this.players) {
      p.sheep = null;
      p.out = false;
      p.loot = [];
      p.waiting = !p.conn;
    }
    this.addBots(mode.botIds, seed);
    this.rush = false;
    this.entrants = [
      ...humans.map((player, i) => ({ player, sheep: mode.humanIds[i], rank: player.rank, left: null })),
      ...this.bots.map((player) => ({ player, sheep: player.sheep!, rank: null, left: null })),
    ];
    humans.forEach((p, i) => {
      p.sheep = mode.humanIds[i];
      p.cmd = null;
      p.bleat = false;
      p.jumpUntil = -1;
      p.dance = false;
      p.grabUntil = -1;
      p.shearUntil = -1;
      p.taps = 0;
      p.fireUntil = -1;
      p.heardAt = now;
      p.awayFor = 0;
    });
    this.phase = 'playing';
    this.lastStep = now;
    this.acc = 0;
    this.broadcastRoom();
    for (const p of humans) this.sendMatch(p);
    if (this.open) this.deps.changed?.();
  }

  /** Un bot per pecora assegnata, con il numero negativo per non confondersi con le persone. */
  private addBots(sheep: readonly number[], seed: number): void {
    const cfg = this.sim!.cfg;
    // I nomi non nascono dal seed: li vedono tutti.
    const names = new Rng(this.deps.random32()).shuffle(Array.from({ length: NET.maxPlayers }, (_, i) => i));
    const brains = createBots([...sheep], cfg.bots.difficulty[BOT_LEVEL], seed, cfg, this.sim!.world);
    this.bots = [];
    // Uno alla volta: `freeColor` tiene conto di quelli già entrati.
    brains.forEach((brain, i) => this.bots.push({
      id: -1 - i, name: `Bot ${i + 1}`, bot: names[i], color: this.freeColor(), sheep: brain.id, out: false, loot: [], brain,
    }));
  }

  private startRush(): void {
    if (this.rush) return;
    this.rush = true;
    this.broadcastRoom();
  }

  private sendMatch(p: Player): void {
    const sim = this.sim!;
    this.send(p, {
      t: 'match', sheep: p.sheep, count: sim.sheep.length, duration: sim.mode.duration, voices: this.voices, damage: sim.world.damage,
    });
  }

  /** Mai a chi gioca ancora, né a chi è arrivato tardi: solo a chi è stato eliminato in questa partita. */
  private sendAgents(p: Player): void {
    const agents = this.entrants.filter((e) => !e.left && this.sim!.sheep[e.sheep].alive).map((e) => ({ sheep: e.sheep, color: e.player.color }));
    this.send(p, { t: 'agents', agents });
  }

  private toCommand(p: Player, id: number, now: number): Command {
    const sim = this.sim!;
    const c = p.cmd;
    const s = sim.sheep[id];
    if (!c || !p.conn || now - p.heardAt > NET.silentNeutral * 1000) {
      return { ...emptyCommand(id, s.agent!.lookYaw), graze: true };
    }
    if (s.toss <= 0) p.taps = 0;
    const struggle = p.taps > 0 && sim.time - s.tapAt >= sim.cfg.carry.escapeTapEvery;
    if (struggle) p.taps--;
    const fire = sim.time <= p.fireUntil && s.agent!.shotsFired === p.firedBefore;
    const shot = (fire && p.shot) || c;
    const aimYaw = checkYaw(shot.a, shot.y);
    const cmd: Command = {
      id, moveX: c.x, moveZ: c.z, run: !!(c.f & FLAG.run), graze: !!(c.f & FLAG.graze), bleat: p.bleat, jump: sim.time <= p.jumpUntil, dance: p.dance,
      grab: sim.time <= p.grabUntil && (s.carrying >= 0) === p.grabHad, shear: sim.time <= p.shearUntil, struggle,
      aim: !!(c.f & FLAG.aim), fire, lookYaw: c.y, lookPitch: c.p, aimYaw, aimSlope: shot.h,
      aimFrom: checkOrigin(s, shot.o ? { x: shot.o[0], y: shot.o[1], z: shot.o[2] } : null, aimYaw, shot.h),
      rewind: clamp(sim.time - shot.r, 0, NET.maxRewind),
    };
    p.bleat = false;
    p.dance = false;
    return cmd;
  }

  private advance(now: number): void {
    const sim = this.sim!;
    this.acc += Math.min(0.25, Math.max(0, (now - this.lastStep) / 1000));
    this.lastStep = now;
    // Tutte le persone hanno lasciato la partita: nessuno aspetta di vedere i bot.
    if (!this.players.some((p) => p.sheep !== null)) this.startRush();
    if (this.rush) this.acc = RUSH_TICKS * sim.dt;
    while (this.acc >= sim.dt - 1e-6) {
      this.acc -= sim.dt;
      const cmds: Command[] = [];
      for (const p of this.players) if (p.sheep !== null && sim.sheep[p.sheep].alive) cmds.push(this.toCommand(p, p.sheep, now));
      for (const b of this.bots) if (sim.sheep[b.sheep!].alive) cmds.push(b.brain.think(sim.botView(b.sheep!), sim.dt));
      const events = sim.step(cmds);
      this.recorder!.tick(events);
      this.filming!.tick(events);
      for (const p of this.players) if (p.sheep !== null && sim.sheep[p.sheep].jumpT === 0) p.jumpUntil = -1;
      for (const p of this.players) if (p.sheep !== null && sim.sheep[p.sheep].shearing >= 0) p.shearUntil = -1;
      if (events.length && !this.rush) {
        for (const p of this.online()) {
          const mine = events.filter((e) => e.type !== 'end' && (e.type !== 'penalty' || e.id === p.sheep));
          if (mine.length) this.send(p, { t: 'ev', time: sim.time, e: mine });
        }
      }
      this.updateList();
      if (!this.rush && (sim.tick % NET.snapshotEvery === 0 || sim.result)) this.broadcastSnapshot();
      if (sim.result) {
        this.finish();
        return;
      }
    }
  }

  private lootOf(victims: readonly number[]): number[] {
    return victims.map((id) => this.entrants.find((e) => e.sheep === id)!.player.color);
  }

  /** L'elenco dei giocatori mostra subito chi ha eliminato chi e chi è stato eliminato: la sua pecora è già a terra. */
  private updateList(): void {
    let changed = false;
    for (const p of this.listed()) {
      if (p.sheep === null) continue;
      const a = this.sim!.sheep[p.sheep].agent!;
      if (a.victims.length === p.loot.length) continue;
      p.loot = this.lootOf(a.victims);
      changed = true;
    }
    const down = (p: Listed): boolean => !p.out && p.sheep !== null && !this.sim!.sheep[p.sheep].alive;
    const fallen = this.players.filter(down);
    for (const b of this.bots.filter(down)) {
      b.out = true;
      changed = true;
    }
    for (const p of fallen) p.out = true;
    // Finendo in fretta l'elenco non si aggiorna: chi guarda vedrebbe scorrere la partita.
    if ((changed || fallen.length) && !this.rush) this.broadcastRoom();
    for (const p of fallen) this.sendAgents(p);
  }

  private broadcastSnapshot(): void {
    const sim = this.sim!;
    const base = encodeSnapshot(sim.time, sim.aliveAgents().length, sim.sheep.map((s) => sim.toPublic(s)), sim.dog, (id) => !!sim.sheep[id].agent,
      sim.time >= sim.mode.duration ? sim.deadline : null);
    for (const p of this.online()) {
      const ack = p.cmd && p.sheep !== null ? p.cmd.s + sim.tick - p.cmdTick : -1;
      this.sendRaw(p.conn!, personalize(base, ack, p.sheep !== null && sim.sheep[p.sheep].heldBy >= 0 ? sim.sheep[p.sheep].freed : 0));
    }
  }

  private finish(): void {
    const sim = this.sim!;
    const r = sim.result!;
    const rows = this.entrants.map(({ player, sheep, left }) => {
      const s = sim.sheep[sheep];
      const row: EndAgent = {
        sheep, name: player.name, color: player.color, left: !!left, you: false, alive: !left && s.alive,
        loot: left ? left.loot : this.lootOf(s.agent!.victims),
        winner: r.winnerId === sheep, ...('bot' in player && { bot: player.bot }),
      };
      return { row, owner: player };
    });
    this.film = this.filming!.finish({
      source: 'online', voices: this.voices, weather: this.voices,
      agents: rows.map(({ row }) => {
        const { you: _you, ...agent } = row;
        return agent;
      }),
    });
    this.filming = null;
    for (const p of this.online()) {
      this.send(p, { t: 'end', reason: r.reason, draw: r.draw, agents: rows.map((x) => ({ ...x.row, you: x.owner === p })), rushed: this.rush, film: this.film !== null });
    }
    // Le statistiche riguardano tutti: partono solo se ogni persona della partita ha detto sì. Le classifiche hanno la loro scelta.
    const agreed = this.entrants.every(({ player }) => 'bot' in player || player.stats);
    this.deps.ended?.(agreed ? this.recorder!.finish({ source: 'online', difficulty: this.bots.length ? BOT_LEVEL : null }) : null, this.ranked(rows.map((x) => x.row)));
    this.recorder = null;
    this.sim = null;
    this.entrants = [];
    this.bots = [];
    this.rush = false;
    for (const p of this.players) {
      p.sheep = null;
      p.out = false;
      p.loot = [];
      p.away = false;
      p.cmd = null;
      p.waiting = false;
    }
    this.phase = 'lobby';
    this.usedAt = this.lastStep;
    this.broadcastRoom();
    this.deps.changed?.();
  }

  /** Risultati per le classifiche. Chi è uscito prima della fine ha giocato e non ha vinto. */
  private ranked(rows: readonly EndAgent[]): RankResult[] {
    const people = this.entrants.flatMap(({ player, rank }, i) => ('bot' in player ? [] : [{ name: player.name, rank, row: rows[i] }]));
    if (people.length < RANK.minPeople) return [];
    const keys = people.map((p) => p.rank);
    // Due schede dello stesso telefono non sono due persone: la partita non conta per lui.
    return people.flatMap(({ name, rank, row }) =>
      (rank && keys.filter((k) => k === rank).length === 1 ? [{ key: rank, name, won: row.winner, kills: row.loot.length }] : []));
  }

  // ------------------------------------------------------------ invio

  /** In una stanza pubblica nessuno comanda sugli altri. */
  private isHost(p: Player): boolean {
    return !this.open && p.id === this.hostId;
  }

  private present(p: Player): boolean {
    return this.phase === 'playing' && p.sheep !== null && !p.out ? !p.away : !!p.conn;
  }

  private broadcastRoom(): void {
    const players: RoomPlayer[] = this.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, online: this.present(p), host: this.isHost(p), waiting: p.waiting, out: p.out, loot: p.loot,
    }));
    for (const { id, name, color, out, loot, bot } of this.bots) {
      players.push({ id, name, color, online: true, host: false, waiting: false, out, loot, bot });
    }
    for (const p of this.online()) {
      this.send(p, {
        t: 'room', code: this.code, phase: this.phase, you: p.id, players, open: this.open,
        countdown: this.phase === 'countdown' || this.waitingFor ? this.lastCountdown : 0, fill: this.fill, rush: this.rush,
      });
    }
  }

  private send(p: Player, m: ServerMessage): void {
    if (p.conn) this.sendTo(p.conn, m);
  }

  private sendTo(conn: Conn, m: ServerMessage): void {
    this.sendRaw(conn, JSON.stringify(m));
  }

  private sendRaw(conn: Conn, data: string | ArrayBuffer): void {
    try {
      conn.send(data);
    } catch {
      /* collegamento già chiuso: arriverà l'evento di chiusura */
    }
  }
}

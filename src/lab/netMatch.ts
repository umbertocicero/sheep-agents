import { Room, type Conn } from '../../server/room';
import { cloneConfig, type Config } from '../config';
import { NetWorld } from '../net/netWorld';
import { predictStep, type Body, type LocalInput } from '../net/predict';
import { FLAG, NET, decodeSnapshot, type NetCommand, type ServerMessage, type Snapshot } from '../net/protocol';
import * as Math from '../sim/exactMath';
import { newJump } from '../sim/jump';
import { clamp, wrapAngle, yawOf } from '../sim/math';
import { Rng, deriveSeed } from '../sim/rng';
import { World } from '../sim/world';

/** Com'è il collegamento di un telefono. Tempi in secondi. */
export interface Link {
  /** Ritardo in un verso, e quanto può crescere a caso. */
  delay: number;
  jitter: number;
  /** Pacchetti persi: quante volte al secondo tutto si ferma finché non vengono rimandati, e per quanto. */
  stalls: number;
  stallTime: number;
  /** Ogni quanto cade del tutto (0 = mai), e per quanto resta giù. */
  dropEvery: number;
  dropMin: number;
  dropMax: number;
  /** Quota delle cadute (0-1) che durano così tanto da perdere la pecora. */
  gone: number;
}

const STEADY = { stalls: 0, stallTime: 0, dropEvery: 0, dropMin: 0, dropMax: 0, gone: 0.1 };

export const LINKS = {
  /** Wi-Fi di casa. */
  wifi: { ...STEADY, delay: 0.015, jitter: 0.008 },
  /** Rete mobile buona. */
  mobile: { ...STEADY, delay: 0.04, jitter: 0.03, stalls: 0.03, stallTime: 0.25 },
  /** Segnale debole o server lontano. */
  lento: { ...STEADY, delay: 0.12, jitter: 0.08, stalls: 0.1, stallTime: 0.4 },
  /** Cade spesso, per poco. */
  treno: { delay: 0.07, jitter: 0.05, stalls: 0.1, stallTime: 0.4, dropEvery: 20, dropMin: 1, dropMax: 12, gone: 0.1 },
} satisfies Record<string, Link>;
export type LinkName = keyof typeof LINKS;
export const LINK_NAMES = Object.keys(LINKS) as LinkName[];

const DT = 1 / 30;
/** Oltre questo tempo la partita non finirà più (s). */
const LIMIT = 600;
const HISTORY = 90;
const SEND_EVERY = 3;

/** Cosa è successo a un telefono in una partita. */
export interface PhoneStats {
  /** «altro» per un collegamento descritto a mano in un test. */
  link: LinkName | 'altro';
  won: boolean;
  /** Ha perso la pecora perché è stato via troppo. */
  lost: boolean;
  drops: number;
  shots: number;
  /** Colpi andati alla pecora che aveva nel mirino, e colpi partiti quando un altro l'aveva già abbattuta. */
  onTarget: number;
  tooLate: number;
  /** Di quanto il server ha spostato la propria pecora ogni volta (m), fuori dalle cadute. */
  fixes: number[];
  /** Di quanto è vecchio ciò che vede, in media (s). */
  lag: number;
}

export interface NetStats {
  seed: number;
  duration: number;
  phones: PhoneStats[];
  /** Cose che non devono succedere mai. */
  problems: string[];
}

/** Messaggi in viaggio in un verso: arrivano in ritardo ma sempre in ordine, come su un WebSocket. */
class Pipe<T> {
  private readonly queue: { at: number; m: T }[] = [];
  private last = 0;

  constructor(private readonly link: Link, private readonly rng: Rng) {}

  push(m: T, now: number): void {
    this.last = Math.max(this.last, now + this.link.delay + this.rng.next() * this.link.jitter);
    this.queue.push({ at: this.last, m });
  }

  stall(until: number): void {
    this.last = Math.max(this.last, until);
    for (const q of this.queue) q.at = Math.max(q.at, until);
  }

  clear(): void {
    this.queue.length = 0;
  }

  due(now: number): T[] {
    let n = 0;
    while (n < this.queue.length && this.queue[n].at <= now) n++;
    return this.queue.splice(0, n).map((q) => q.m);
  }
}

/** Un telefono finto: stessa rete, interpolazione e previsione del gioco vero, guidato da regole semplici e uguali per tutti. */
class LabPhone {
  readonly stats: PhoneStats;
  sheep: number | null = null;
  over = false;
  winner = false;
  token = '';
  private conn: Conn | null = null;
  private readonly up: Pipe<object>;
  private readonly down: Pipe<string | ArrayBuffer>;
  private view: NetWorld | null = null;
  private me: Body = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, ...newJump() };
  private placed = false;
  private tick = 0;
  private hist: { x: number; z: number }[] = [];
  private sent: NetCommand | null = null;
  private aimT = 0;
  private backAt = 0;
  private nextDrop: number;
  /** Dopo una caduta uno spostamento è normale. */
  private calmFrom = 0;
  private walk = { x: 0, z: 0, until: 0 };
  private target = -1;
  private shotAt = -9;
  private readonly fallen = new Set<number>();
  private lagSum = 0;
  private lagCount = 0;

  constructor(private readonly bed: Bed, readonly name: string, private readonly link: Link, private readonly rng: Rng, private readonly cfg: Config, private readonly world: World) {
    this.up = new Pipe(link, rng);
    this.down = new Pipe(link, rng);
    this.nextDrop = this.dropTime(0);
    this.stats = { link: name in LINKS ? name as LinkName : 'altro', won: false, lost: false, drops: 0, shots: 0, onTarget: 0, tooLate: 0, fixes: [], lag: 0 };
    this.connect();
  }

  private dropTime(now: number): number {
    return this.link.dropEvery ? now + this.link.dropEvery * this.rng.range(0.5, 1.5) : Infinity;
  }

  private connect(): void {
    const conn: Conn = {
      send: (d) => {
        if (this.conn === conn) this.down.push(d, this.bed.now);
      },
      close: () => {
        if (this.conn === conn) this.cut(0);
      },
    };
    this.conn = conn;
    this.sent = null;
    this.tell({ t: 'hello', name: `T${this.bed.phones.length}`, ...(this.token && { token: this.token }) });
  }

  tell(m: object): void {
    if (this.conn) this.up.push(m, this.bed.now);
  }

  private cut(seconds: number): void {
    const conn = this.conn!;
    this.conn = null;
    this.up.clear();
    this.down.clear();
    this.bed.room.detach(conn, this.bed.now * 1000);
    this.backAt = this.bed.now + seconds;
  }

  /** Un tick: rete, messaggi, comandi. */
  step(): void {
    const { now, room } = this.bed;
    if (!this.conn && now >= this.backAt) this.connect();
    if (now >= this.nextDrop && this.conn && this.sheep !== null && !this.over) {
      this.nextDrop = this.dropTime(now);
      // Ogni tanto sta via così a lungo da perdere la pecora.
      const gone = this.rng.chance(this.link.gone) ? NET.matchGrace * this.rng.range(1.1, 1.5) : this.rng.range(this.link.dropMin, this.link.dropMax);
      this.stats.drops++;
      this.calmFrom = now + gone + 2;
      // Metà delle volte il collegamento si chiude, metà resta aperto e muto, come in Safari in secondo piano.
      if (this.rng.chance(0.5) || gone > 5) this.cut(gone);
      else {
        this.up.stall(now + gone);
        this.down.stall(now + gone);
      }
    }
    if (this.rng.chance(this.link.stalls * DT)) {
      const until = now + this.link.stallTime * this.rng.range(0.5, 1.5);
      if (this.rng.chance(0.5)) this.up.stall(until);
      else this.down.stall(until);
    }
    if (this.conn) for (const m of this.up.due(now)) if (this.conn) room.receive(this.conn, JSON.stringify(m), now * 1000);
    for (const d of this.down.due(now)) this.receive(d);
    if (this.bed.ticks % 60 === 0) this.tell({ t: 'ping' });
    if (!this.view?.latest || this.over) return;
    this.view.update(DT);
    this.lagSum += this.bed.simTime - this.view.time;
    this.lagCount++;
    this.stats.lag = this.lagSum / this.lagCount;
    if (this.alive) this.play();
  }

  get alive(): boolean {
    return this.sheep !== null && !!this.view?.latest?.sheep[this.sheep].alive;
  }

  private receive(d: string | ArrayBuffer): void {
    if (typeof d !== 'string') {
      const s = decodeSnapshot(d);
      if (s) this.snapshot(s);
      return;
    }
    const m = JSON.parse(d) as ServerMessage;
    if (m.t === 'joined') this.token = m.token;
    else if (m.t === 'error') this.bed.problem(`${this.name}: il server rifiuta con «${m.code}»`);
    else if (m.t === 'match') {
      if (this.view && m.sheep === this.sheep) return;
      if (this.view) {
        if (m.sheep !== null) this.bed.problem(`${this.name}: al rientro ha un'altra pecora`);
        this.stats.lost = true;
      }
      this.sheep = m.sheep;
      this.view = new NetWorld(this.cfg, m.count);
      this.placed = false;
    } else if (m.t === 'end') {
      this.over = true;
      this.winner = this.stats.won = m.agents.some((a) => a.you && a.winner);
    } else if (m.t === 'ev') {
      for (const e of m.e) {
        if (e.type === 'eliminated') this.fallen.add(e.id);
        if (e.type !== 'shot' || e.id !== this.sheep) continue;
        this.stats.shots++;
        if (e.hitId === this.target) this.stats.onTarget++;
        else if (this.fallen.has(this.target)) this.stats.tooLate++;
      }
    }
  }

  /** Come `OnlineMatch.snapshot`: confronta la previsione con il server e si corregge. */
  private snapshot(s: Snapshot): void {
    if (!this.view) return;
    this.view.push(s);
    if (this.sheep === null) return;
    const srv = s.sheep[this.sheep];
    if (!this.placed) {
      this.placed = true;
      this.me = { ...this.me, x: srv.x, z: srv.z, yaw: srv.yaw };
      return;
    }
    if (s.ack < 0 || !srv.alive) return;
    const past = s.ack >= this.tick ? this.me : this.hist[s.ack % HISTORY];
    if (!past || this.tick - s.ack >= HISTORY) return;
    const ex = srv.x - past.x;
    const ez = srv.z - past.z;
    if (Math.hypot(ex, ez) < 0.03) return;
    if (this.bed.now > this.calmFrom) this.stats.fixes.push(Math.hypot(ex, ez));
    for (const p of [this.me, ...this.hist]) {
      p.x += ex;
      p.z += ez;
    }
  }

  /** Passeggia; quando comincia la caccia va dal rivale più vicino e gli spara appena lo ha davanti. Mira a ciò che vede. */
  private play(): void {
    const { now } = this.bed;
    const view = this.view!;
    const me = this.me;
    const c: LocalInput = { moveX: 0, moveZ: 0, run: false, jump: false, aiming: false, lookYaw: me.yaw };
    let fire = false;
    const rivals = this.bed.phones.filter((p) => p !== this && p.sheep !== null).map((p) => view.sheep[p.sheep!]).filter((s) => s.alive);
    const far = (s: { x: number; z: number }): number => Math.hypot(s.x - me.x, s.z - me.z);
    const prey = view.time > this.bed.huntAt && rivals.length ? rivals.reduce((a, b) => (far(b) < far(a) ? b : a)) : null;
    if (prey) {
      const yaw = yawOf(prey.x - me.x, prey.z - me.z);
      c.lookYaw = yaw;
      if (far(prey) < 14 && this.clear(prey)) {
        c.aiming = true;
        fire = this.aimT >= this.cfg.agent.drawTime + 0.1 && now - this.shotAt > this.cfg.agent.fireCooldown + 0.1;
        if (fire) {
          this.shotAt = now;
          this.target = prey.id;
        }
      } else {
        const [vx, vz] = this.world.avoid(me.x, me.z, Math.sin(yaw), Math.cos(yaw), prey.x, prey.z);
        c.moveX = vx;
        c.moveZ = vz;
      }
    } else {
      if (now > this.walk.until) {
        const stop = this.rng.chance(0.5);
        const a = this.rng.range(-Math.PI, Math.PI);
        this.walk = { x: stop ? 0 : Math.sin(a), z: stop ? 0 : Math.cos(a), until: now + this.rng.range(1, 3) };
      }
      c.moveX = this.walk.x;
      c.moveZ = this.walk.z;
      c.run = this.rng.chance(0.01);
      if (c.moveX || c.moveZ) c.lookYaw = yawOf(c.moveX, c.moveZ);
    }
    this.aimT = c.aiming ? this.aimT + DT : 0;
    this.hist[this.tick % HISTORY] = { x: me.x, z: me.z };
    this.transmit(c, fire);
    predictStep(me, c, view.sheep.filter((s) => s.id !== this.sheep && s.alive), this.world, this.cfg, DT);
    this.tick++;
  }

  /** Niente in mezzo tra sé e il rivale. */
  private clear(s: { id: number; x: number; z: number }): boolean {
    const { x, z } = this.me;
    if (this.world.rayBlock(x, z, s.x, s.z) < 0.999) return false;
    const dx = s.x - x;
    const dz = s.z - z;
    const d = Math.hypot(dx, dz) || 1;
    return !this.view!.sheep.some((o) => {
      if (!o.alive || o.id === s.id || o.id === this.sheep) return false;
      const along = ((o.x - x) * dx + (o.z - z) * dz) / d;
      return along > 0 && along < d && Math.abs((o.x - x) * dz - (o.z - z) * dx) / d < 0.9;
    });
  }

  /** Come `OnlineMatch.transmit`: solo quando cambia qualcosa, al massimo ogni 3 tick, o una volta al secondo. */
  private transmit(c: LocalInput, fire: boolean): void {
    const f = (c.run ? FLAG.run : 0) | (c.aiming ? FLAG.aim : 0) | (fire ? FLAG.fire : 0);
    const last = this.sent;
    const age = last ? this.tick - last.s : Infinity;
    const stopped = !!last && !c.moveX && !c.moveZ && (last.x !== 0 || last.z !== 0);
    const urgent = !last || fire || stopped || (f & 7) !== (last.f & 7);
    const changed = !!last && (Math.hypot(c.moveX - last.x, c.moveZ - last.z) > 0.06 || Math.abs(wrapAngle(c.lookYaw - last.y)) > 0.03);
    if (!urgent && !(changed && age >= SEND_EVERY) && age < 30) return;
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    const yaw = r(wrapAngle(c.lookYaw));
    this.sent = { t: 'cmd', s: this.tick, x: r(clamp(c.moveX, -1, 1)), z: r(clamp(c.moveZ, -1, 1)), f, y: yaw, p: 0, a: yaw, h: 0, r: r(this.view!.time) };
    this.tell(this.sent);
  }
}

class Bed {
  now = 1000;
  ticks = 0;
  readonly phones: LabPhone[] = [];
  readonly room: Room;
  readonly problems: string[] = [];
  /** Da quando tutti si danno la caccia (s di partita). */
  readonly huntAt: number;
  private startedAt = 0;

  constructor(rng: Rng) {
    let n = 0;
    // Anche partite lunghe: chi cade spesso deve avere il tempo di perdere la pecora.
    this.huntAt = rng.range(5, 90);
    this.room = new Room('PROVA', { random32: () => rng.int(2 ** 32), token: () => `t${n++}` }, this.now * 1000);
  }

  get simTime(): number {
    return this.now - this.startedAt;
  }

  problem(text: string): void {
    if (!this.problems.includes(text)) this.problems.push(text);
  }

  /** Il server aggiorna 30 volte al secondo. */
  step(): void {
    this.now += DT;
    this.ticks++;
    for (const p of this.phones) p.step();
    const before = this.room.phase;
    this.room.update(this.now * 1000);
    if (before !== 'playing' && this.room.phase === 'playing') this.startedAt = this.now;
  }
}

/** Una partita online intera con la stanza vera del server e telefoni finti dai collegamenti diversi. */
export function runNetMatch(seed: number, links: readonly (LinkName | Link)[]): NetStats {
  const rng = new Rng(deriveSeed(seed, 900));
  const cfg = cloneConfig();
  const world = new World(cfg);
  const bed = new Bed(rng);
  for (const [i, l] of links.entries()) bed.phones.push(new LabPhone(bed, typeof l === 'string' ? l : 'altro', typeof l === 'string' ? LINKS[l] : l, new Rng(deriveSeed(seed, 901 + i)), cfg, world));
  const run = (seconds: number, done: () => boolean): boolean => {
    for (let t = 0; t < seconds; t += DT) {
      if (done()) return true;
      bed.step();
    }
    return done();
  };
  if (!run(10, () => bed.phones.every((p) => p.token))) bed.problem('qualcuno non è riuscito a entrare');
  // L'host è chi è entrato per primo: il comando degli altri viene ignorato.
  for (const p of bed.phones) p.tell({ t: 'start' });
  if (!run(NET.countdown + 5, () => bed.room.phase === 'playing')) bed.problem('la partita non è partita');
  const from = bed.now;
  if (!run(LIMIT, () => bed.room.phase === 'lobby')) bed.problem(`la partita non è finita in ${LIMIT} s`);
  const duration = bed.now - from;
  // Il tempo di rientrare e di sapere com'è finita.
  run(20, () => bed.phones.every((p) => p.over));
  const winners = bed.phones.filter((p) => p.winner).length;
  if (winners > 1) bed.problem('più di un vincitore');
  for (const p of bed.phones) if (!p.over && !p.stats.drops) bed.problem(`${p.name}: sempre collegato, ma non sa che la partita è finita`);
  return { seed, duration, phones: bed.phones.map((p) => p.stats), problems: bed.problems };
}

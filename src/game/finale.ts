import type { Sfx } from '../audio/sfx';
import type { Config } from '../config';
import { tr } from '../i18n';
import { confetti } from '../render/blasts';
import type { GameRenderer } from '../render/renderer';
import { lerp, wrapAngle, yawOf } from '../sim/math';
import type { SimEvent } from '../sim/types';
import type { World } from '../sim/world';
import { playDown } from './hud';
import { Replay, ReplayView, slowMotion } from './replay';

type Shot = Extract<SimEvent, { type: 'shot' }>;
type Down = Extract<SimEvent, { type: 'eliminated' }>;

/** Un attimo di respiro prima di rivedere il colpo (s). */
const PAUSE = 0.35;
/** Da quanto prima a quanto dopo il colpo si rivede la scena (s di gioco). */
const BEFORE = 0.75;
const AFTER = 1.5;
/** Un'uccisione più vecchia di così non è quella che ha chiuso la partita (s). */
const DECISIVE = 0.3;
/** Prima di questo tempo un tocco non salta: chi sta ancora premendo SPARA si perderebbe tutto (s). */
const NO_SKIP = 0.7;
/** Dura circa 9 s; un telefono che disegna un fotogramma ogni tanto non fa aspettare i risultati oltre questi. */
const LONGEST = 12;
/** Telecamera nelle due scene: distanza (m) e giro lento (rad/s). */
const SHOT_DISTANCE = 4.3;
const SHOT_TURN = 0.09;
const DANCE_DISTANCE = 5.2;
const DANCE_TURN = 0.12;
/** Pecore che accorrono attorno a chi ha vinto, e in quanto tempo arrivano (s). */
const GUESTS = 14;
const GATHER = 2.2;

interface Winner {
  id: number;
  name: string;
  you: boolean;
}

/** Un istante della scena da inquadrare: il punto guardato, quanto ha già girato la telecamera e il gregge. */
interface Take {
  x: number;
  z: number;
  turn: number;
  sheep: readonly { id: number; x: number; z: number }[];
}

interface Guest {
  id: number;
  fromX: number;
  fromZ: number;
  x: number;
  z: number;
}

/**
 * Finale da film: il colpo decisivo al rallentatore, poi chi ha vinto balla in mezzo al gregge.
 * È solo grafica, uguale da soli e online: parte quando la partita è già decisa.
 */
export class Finale {
  private readonly replay = new Replay();
  private readonly view: ReplayView;
  private readonly box = document.getElementById('finale')!;
  private readonly caption = document.getElementById('finale-winner')!;
  private stage: 'off' | 'pause' | 'shot' | 'dance' = 'off';
  /** Secondi veri dall'inizio del finale e della scena in corso. */
  private total = 0;
  private t = 0;
  private last: { shot: Shot; down: Down; at: number } | null = null;
  private pending: Shot | null = null;
  private fired = false;
  private winner: Winner | null = null;
  private guests: Guest[] = [];
  private danceFrom = 0;
  private done: (() => void) | null = null;
  private wall = 0;

  constructor(private readonly cfg: Config, private readonly world: World, private readonly renderer: GameRenderer, private readonly sfx: Sfx) {
    this.view = new ReplayView(cfg);
  }

  get active(): boolean {
    return this.stage !== 'off';
  }

  /** Da chiamare a ogni passo di partita, con ciò che si vede. */
  record(view: Parameters<Replay['record']>[0]): void {
    this.replay.record(view);
  }

  /** Tiene a mente l'ultimo sparo che ha eliminato un agente. */
  note(e: SimEvent, time: number): void {
    if (e.type === 'shot') this.pending = e;
    else if (e.type === 'eliminated' && e.wasAgent && !e.wolves && this.pending?.id === e.by) this.last = { shot: this.pending, down: e, at: time };
  }

  /** Comincia il finale; `done` arriva alla fine o quando si salta. Falso se non c'è niente da mostrare. */
  begin(winner: Winner | null, done: () => void): boolean {
    const last = this.last && this.replay.end - this.last.at < DECISIVE ? this.last : null;
    if (!last && !winner) return false;
    this.last = last;
    this.winner = winner;
    this.done = done;
    this.total = 0;
    this.enter('pause');
    this.replay.sample(this.replay.end, this.view, this.world);
    this.renderer.sheep.marks = new Map();
    this.renderer.sheep.self = null;
    document.body.classList.add('finale');
    this.box.classList.remove('hidden');
    this.caption.textContent = '';
    window.addEventListener('pointerdown', this.onSkip, true);
    window.addEventListener('keydown', this.onSkip, true);
    this.drawnAt = performance.now();
    this.deadline = window.setTimeout(() => this.finish(), LONGEST * 1000);
    return true;
  }

  /** Toglie strisce e ascoltatori. Il balletto prosegue dietro ai risultati finché si chiama `frame`. */
  close(): void {
    window.clearTimeout(this.deadline);
    document.body.classList.remove('finale');
    this.box.classList.add('hidden');
    window.removeEventListener('pointerdown', this.onSkip, true);
    window.removeEventListener('keydown', this.onSkip, true);
    this.done = null;
  }

  private readonly onSkip = (e: Event): void => {
    // Nel menu di pausa si tocca altro.
    if ((e.target as Element | null)?.closest?.('.screen')) return;
    if (this.total < NO_SKIP || (e instanceof KeyboardEvent && (e.repeat || (e.code !== 'Enter' && e.code !== 'Space')))) return;
    this.finish();
  };

  private finish(): void {
    const { done } = this;
    this.close();
    done?.();
  }

  private enter(stage: 'pause' | 'shot' | 'dance'): void {
    this.stage = stage;
    this.t = 0;
    if (stage === 'shot') this.cutToShot();
    if (stage === 'dance') this.cutToDance();
  }

  private drawnAt = 0;
  private deadline = 0;

  /** Va avanti con l'orologio vero: anche se il telefono disegna piano i risultati non tardano. */
  frame(): void {
    const now = performance.now();
    const dt = Math.min(2, (now - this.drawnAt) / 1000);
    this.drawnAt = now;
    this.advance(dt);
  }

  private advance(dt: number): void {
    this.total += dt;
    this.t += dt;
    this.wall += dt;
    if (this.stage === 'pause') {
      // La vista di chi gioca resta dov'era: solo un respiro.
      this.draw(dt, false);
      if (this.t >= PAUSE) this.enter(this.last ? 'shot' : 'dance');
    } else if (this.stage === 'shot') this.shotFrame(dt);
    else if (this.stage === 'dance') this.danceFrame(dt);
  }

  // ------------------------------------------------------------ il colpo

  private clock = 0;

  private cutToShot(): void {
    const last = this.last!;
    const { shot, at } = last;
    this.clock = Math.max(this.replay.start, at - BEFORE);
    this.fired = false;
    // Si prova la scena in anticipo: dopo lo sparo il gregge fugge e chi è colpito vola, la telecamera con lui.
    const takes: Take[] = [];
    const step = 0.2;
    for (let t = this.clock, real = 0; t < at + AFTER; real += step) {
      this.replay.sample(t, this.view, this.world);
      const { x, z } = this.renderer.sheep.landing(last.down.id, last.down.x, last.down.z, t - at);
      takes.push({ x, z, turn: real * SHOT_TURN, sheep: this.view.sheep.map((o) => ({ id: o.id, x: o.x, z: o.z })) });
      for (let k = 0; k < 10; k++) t += (step / 10) * slowMotion(t - at);
    }
    const { rig, fx } = this.renderer;
    fx.clear();
    // Davanti a chi cade, di tre quarti: vola verso la telecamera e sullo sfondo si vede chi ha sparato.
    const back = yawOf(shot.x - shot.tx, shot.z - shot.tz);
    this.frameUp(takes, SHOT_DISTANCE, new Set([last.shot.id, last.down.id]), [back + 0.5, back - 0.5, back + 1, back - 1, back + 1.7, back - 1.7, back + Math.PI + 0.6]);
    rig.pitch = 0.2;
    rig.cut();
    this.sfx.slowdown();
  }

  private shotFrame(real: number): void {
    const { shot, down, at } = this.last!;
    // A pezzetti: con pochi fotogrammi al secondo non si salta oltre il rallentatore.
    let dt = 0;
    for (let left = real; left > 0; left -= 0.02) dt += Math.min(left, 0.02) * slowMotion(this.clock + dt - at);
    this.clock += dt;
    this.replay.sample(this.clock, this.view, this.world);
    if (!this.fired && this.clock >= at) {
      this.fired = true;
      this.renderer.shot(shot, false);
      this.sfx.shot(shot.x, shot.z);
      playDown(this.sfx, this.renderer, down);
      this.renderer.rig.addShake(0.12);
    }
    this.renderer.rig.yaw += real * SHOT_TURN;
    const p = this.renderer.sheep.position(down.id);
    this.draw(dt, true, this.t < 0.05 ? down : p, SHOT_DISTANCE);
    if (this.clock < at + AFTER) return;
    if (this.winner) this.enter('dance');
    else this.finish();
  }

  // ------------------------------------------------------------ il balletto

  private cutToDance(): void {
    const { id, name, you } = this.winner!;
    this.replay.sample(Math.max(this.view.time, this.replay.end), this.view, this.world);
    this.danceFrom = this.view.time;
    const w = this.view.sheep[id];
    this.renderer.fx.clear();
    const { rig } = this.renderer;
    const front = w.yaw + Math.PI;
    this.frameUp([0, 1.6, 3.2].map((t) => ({ x: w.x, z: w.z, turn: t * DANCE_TURN, sheep: this.view.sheep })), DANCE_DISTANCE, new Set([id]), [front, front + 0.6, front - 0.6, front + 1.3, front - 1.3, front + 2.2, front - 2.2, front + Math.PI]);
    // Il ballo è rivolto a chi guarda, anche se la telecamera ha dovuto cambiare lato.
    w.yaw = w.pyaw = rig.yaw + Math.PI;
    this.guests = this.invite(id);
    // Chi accorre torna visibile: il suo posto non copre la scena.
    this.renderer.sheep.unseen = new Set([...this.renderer.sheep.unseen].filter((x) => !this.guests.some((g) => g.id === x)));
    rig.pitch = 0.27;
    rig.cut();
    this.confettiAt = 0;
    this.caption.textContent = you ? tr('You win!', 'Hai vinto!') : tr(`${name} wins!`, `Vince ${name}!`);
  }

  /** Quando cade la prossima manciata di coriandoli. */
  private confettiAt = 0;

  /** Le pecore vive più vicine si dispongono in cerchio, ognuna in un posto libero. */
  private invite(id: number): Guest[] {
    const { sheep } = this.view;
    const w = sheep[id];
    const near = sheep.filter((s) => s.alive && s.id !== id).sort((a, b) => Math.hypot(a.x - w.x, a.z - w.z) - Math.hypot(b.x - w.x, b.z - w.z));
    const { halfW, halfD, boxes, trees } = this.world;
    const free = (x: number, z: number): boolean => Math.abs(x) < halfW - 0.8 && Math.abs(z) < halfD - 0.8
      && !boxes.some((b) => x > b.minX - 0.8 && x < b.maxX + 0.8 && z > b.minZ - 0.8 && z < b.maxZ + 0.8)
      && !trees.some((t) => Math.hypot(x - t.x, z - t.z) < t.r + 0.8)
      && this.world.rayBlock(w.x, w.z, x, z) > 0.999;
    const guests: Guest[] = [];
    for (const [radius, count] of [[2.6, 8], [4.1, 13]]) {
      for (let i = 0; i < count && guests.length < Math.min(GUESTS, near.length); i++) {
        const a = ((i + (radius > 3 ? 0.5 : 0)) / count) * Math.PI * 2 + w.yaw;
        // Davanti alla telecamera resta un varco.
        if (Math.abs(wrapAngle(a - w.yaw)) < 0.85) continue;
        const [dx, dz] = [Math.sin(a), Math.cos(a)];
        const x = w.x + dx * radius;
        const z = w.z + dz * radius;
        if (!free(x, z)) continue;
        // Entrano da poco più lontano: con lo stacco di scena non si nota da dove arrivano.
        const start = [3.5, 2, 1].find((d) => free(x + dx * d, z + dz * d)) ?? 0;
        guests.push({ id: near[guests.length].id, x, z, fromX: x + dx * start, fromZ: z + dz * start });
      }
    }
    return guests;
  }

  private danceFrame(dt: number): void {
    const { view, renderer } = this;
    const w = view.sheep[this.winner!.id];
    const facing = w.yaw;
    const { x, z } = w;
    view.time = this.danceFrom + this.t;
    const { duration } = this.cfg.dance;
    // Chi non è invitato si ferma dov'è: verrebbe altrimenti disegnato in corsa.
    for (const s of view.sheep) {
      s.vx = s.vz = 0;
      s.headPitch = 0;
      s.jump = s.pjump = 0;
      s.toss = s.ptoss = 0;
      s.carrying = -1;
      s.shearing = -1;
      if (s.agent) s.agent.aimT = 0;
    }
    Object.assign(w, { x, z, px: x, pz: z, yaw: facing, pyaw: facing, headYaw: 0, grazing: false, agent: { aimT: 0 } });
    view.revealed[w.id] = true;
    w.dance = w.pdance = Math.max(1e-3, (this.t % duration) / duration);
    for (const g of this.guests) {
      const s = view.sheep[g.id];
      const k = Math.min(1, this.t / GATHER);
      const far = Math.hypot(g.x - g.fromX, g.z - g.fromZ);
      s.x = s.px = lerp(g.fromX, g.x, k);
      s.z = s.pz = lerp(g.fromZ, g.z, k);
      const speed = k < 1 ? far / GATHER : 0;
      s.vx = ((g.x - g.fromX) / (far || 1)) * speed;
      s.vz = ((g.z - g.fromZ) / (far || 1)) * speed;
      s.yaw = s.pyaw = yawOf(x - s.x, z - s.z);
      s.headYaw = 0;
      s.grazing = false;
      // Fanno il tifo belando, ognuna quando le pare.
      s.bleatUntil = (view.time * 0.55 + g.id * 0.37) % 1 < 0.3 ? view.time + 0.1 : 0;
    }
    if (this.t >= this.confettiAt) {
      this.confettiAt = this.t + 0.5;
      confetti(renderer.fx.particles, x, z, 22);
    }
    renderer.rig.yaw += dt * DANCE_TURN;
    this.draw(dt, true, w, DANCE_DISTANCE);
    if (this.done) {
      this.sfx.dances(view.sheep);
      if (this.t >= duration) this.finish();
    }
  }

  // ------------------------------------------------------------ telecamera

  private draw(dt: number, cinema: boolean, at?: { x: number; z: number }, distance = 6): void {
    const { renderer } = this;
    if (!cinema || !at) {
      renderer.redraw(this.view, dt, this.wall);
      return;
    }
    renderer.renderWatch(this.view, 1, dt, this.wall, { x: at.x, z: at.z, distance });
    this.sfx.setListener(at.x, at.z, renderer.rig.yaw);
  }

  /**
   * Sceglie da che parte guardare: meno oggetti e pecore possibile tra la telecamera e la scena, e
   * telecamera dentro il recinto. A parità vale l'ordine di `options`. Le pecore che restano in mezzo non
   * si disegnano; `cast` sono i protagonisti.
   */
  private frameUp(takes: readonly Take[], distance: number, cast: ReadonlySet<number>, options: number[]): void {
    const { halfW, halfD } = this.world;
    const tries = options.map((yaw, i) => {
      const ids = new Set<number>();
      let blocked = 0;
      for (const { x, z, turn, sheep } of takes) {
        const dx = -Math.sin(yaw + turn);
        const dz = -Math.cos(yaw + turn);
        const cx = x + dx * (distance + 0.5);
        const cz = z + dz * (distance + 0.5);
        if (Math.abs(cx) > halfW || Math.abs(cz) > halfD || this.world.rayBlock(x, z, cx, cz) < 0.999) blocked++;
        for (const s of sheep) {
          const along = (s.x - x) * dx + (s.z - z) * dz;
          const aside = Math.abs((s.x - x) * dz - (s.z - z) * dx);
          if (!cast.has(s.id) && along > 0.3 && along < distance + 1 && aside < 1.2 + along * 0.15) ids.add(s.id);
        }
      }
      return { yaw, ids, cost: (blocked / takes.length) * 20 + ids.size + i * 0.8 };
    });
    const best = tries.reduce((a, b) => (b.cost < a.cost ? b : a));
    this.renderer.rig.yaw = wrapAngle(best.yaw);
    this.renderer.sheep.unseen = best.ids;
  }
}

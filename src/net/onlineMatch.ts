import { bleatVoices } from '../audio/bleats';
import type { Sfx } from '../audio/sfx';
import { CONFIG, cloneConfig, type Config } from '../config';
import { HeadLook } from '../game/headLook';
import { agentDownText, innocentText } from '../game/texts';
import { Finale } from '../game/finale';
import { clearMessages, paintHud, playCarry, playShear, playShears, playDamage, playDogDown, playDown, playLanding, playPanic, playShot, playStorm, type Hud, type HudState } from '../game/hud';
import { DirectionHints } from '../game/directionHint';
import { FlockArrow } from '../game/flockArrow';
import { Review } from '../game/review';
import { Suspicion } from '../game/suspicion';
import { Spectator } from '../game/spectator';
import { Trigger } from '../game/trigger';
import { tr } from '../i18n';
import type { Input } from '../input/input';
import { NO_AIM, type AimProbe, type GameRenderer } from '../render/renderer';
import { SHORN } from '../sim/shear';
import { HELD, grabTarget, heldAt, isAloft, landingSpot, throwPitch } from '../sim/carry';
import { dancePhase, lerpDance, stepDance } from '../sim/dance';
import { isJumping, jumpPhase, lerpPhase, newJump } from '../sim/jump';
import { approach, clamp, wrapAngle, yawOf } from '../sim/math';
import type { SimEvent } from '../sim/types';
import { World } from '../sim/world';
import type { Film } from '../film/film';
import { FilmWorld } from '../film/filmWorld';
import { NetWorld } from './netWorld';
import { predictStep, type Body, type LocalInput } from './predict';
import { FLAG, type NetCommand, type Snapshot } from './protocol';

const HISTORY = 90;
/** I movimenti continui del joystick partono al massimo ogni 3 tick (10 al secondo). */
const SEND_EVERY = 3;
const KEEPALIVE = 30;

/**
 * Partita online vista da questo telefono: disegna ciò che dice il server e anticipa solo il proprio movimento.
 * Con `reel` mostra invece il film di una partita finita, da un certo istante, come a chi è arrivato tardi.
 */
export class OnlineMatch {
  readonly cfg: Config = cloneConfig();
  private readonly view: NetWorld;
  private readonly world: World;
  private readonly me: Body = { x: 0, z: 0, vx: 0, vz: 0, yaw: 0, ...newJump() };
  private readonly dancer = { danceT: -1 };
  private prev = { x: 0, z: 0, yaw: 0, jump: 0, dance: 0 };
  private readonly head = new HeadLook(this.cfg);
  private headYaw = 0;
  private headPitch = 0;
  private aimT = 0;
  /** Scarto visivo che si riassorbe dopo una correzione del server. */
  private offX = 0;
  private offZ = 0;
  private placed = false;
  private tick = 0;
  private readonly hist: { x: number; z: number }[] = [];
  private acc = 0;
  private wall = 0;
  private sent: NetCommand | null = null;
  private bleat = false;
  private fire = false;
  /** Quando ho mostrato il mio ultimo colpo, e se il server deve ancora confermarlo. */
  private shotAt = -9;
  private unconfirmed = false;
  private jump = false;
  private dance = false;
  private grab = false;
  private shear = false;
  private shearAt = -9;
  private struggle = false;
  /** Da quando la pecora che porto è in braccio, in secondi di partita. */
  private heldSince = 0;
  /** In braccio a un altro, in volo o a terra: comanda il server, qui si guarda e basta. */
  private caught = false;
  /** Ultima pecora presa: lanciata, non si spara finché non si rialza. */
  private lastHeld = -1;
  private grabReadyAt = 0;
  /** Quando ho chiesto l'ultima presa o l'ultimo lancio. */
  private grabAt = -9;
  private grabState: HudState['grab'] = null;
  private events: { time: number; e: SimEvent }[] = [];
  private toastUntil = 0;
  private aimProbe: AimProbe = NO_AIM;
  private readonly trigger = new Trigger(CONFIG.agent.fireCooldown);
  private readonly hints: DirectionHints;
  private readonly flock: FlockArrow;
  private readonly suspicion: Suspicion;
  /** Chi è arrivato tardi guarda soltanto: niente da riepilogare. */
  readonly review: Review | null;
  private readonly spectator: Spectator;
  private readonly finale: Finale;
  /** Partita finita: chi ha vinto e cosa fare dopo il finale. */
  private ending: { winner: { id: number; name: string; you: boolean } | null; done: () => void; until: number } | null = null;
  private frames = 0;
  private fpsT = 0;
  showFps = false;
  /** Pecora e colore degli agenti rimasti: il server li manda solo a chi è stato eliminato. */
  agents: ReadonlyMap<number, string> | null = null;
  /** Il belato di ogni pecora, uguale per tutti i giocatori. */
  private readonly voices: number[];

  constructor(
    readonly sheepId: number | null,
    count: number,
    voices: number,
    /** Danni già fatti agli oggetti, per chi entra a partita iniziata. */
    damage: readonly number[],
    private readonly duration: number,
    private readonly renderer: GameRenderer,
    private readonly input: Input,
    private readonly sfx: Sfx,
    private readonly hud: Hud,
    private readonly send: (c: NetCommand) => void,
    reel: { film: Film; from: number } | null = null,
  ) {
    this.view = reel ? new FilmWorld(this.cfg, reel.film, reel.from) : new NetWorld(this.cfg, count);
    this.hints = new DirectionHints(hud.hints);
    this.flock = new FlockArrow(hud.flock, hud.players, hud.buttons);
    this.world = new World(this.cfg);
    this.suspicion = new Suspicion(this.cfg, this.world);
    this.review = sheepId === null ? null : new Review(sheepId);
    this.voices = bleatVoices(count, voices);
    damage.forEach((hits, prop) => this.world.setHits(prop, hits));
    renderer.resetMatch(count, this.world);
    renderer.weatherSeed = reel?.film.weather ?? voices;
    renderer.sheep.showAgents = false;
    renderer.sheep.self = sheepId;
    renderer.rig.pitch = this.cfg.camera.pitch;
    this.spectator = new Spectator(this.cfg, renderer.rig);
    this.finale = new Finale(this.cfg, this.world, renderer, sfx);
    clearMessages(hud);
    if (sheepId === null && !reel) this.toast(tr("Match in progress: you're in the next one", 'Partita in corso: giochi la prossima'), 4);
  }

  /** Guida davvero una pecora viva. */
  get playing(): boolean {
    return this.sheepId !== null && this.view.ready && this.view.sheep[this.sheepId].alive;
  }

  /** Istante di gioco mostrato. */
  get time(): number {
    return this.view.time;
  }

  /**
   * Comincia a mostrare il film dalla pecora `id`. Andando avanti e indietro si parte da com'era la vista in `before`:
   * se chi guarda l'ha spostata, resta dov'è.
   */
  open(id: number, distance: number, before: OnlineMatch | null): void {
    this.spectator.begin(null);
    if (before) this.spectator.resume(before.spectator);
    else this.spectator.frame(distance);
    this.spectator.cut(id, this.view.sheep[id]);
  }

  /** Da adesso la vista va dietro alla pecora `id`. */
  follow(id: number): void {
    this.spectator.follow = id;
  }

  get watchingFreely(): boolean {
    return this.spectator.free;
  }

  snapshot(s: Snapshot): void {
    this.view.push(s);
    if (this.sheepId === null) return;
    const srv = s.sheep[this.sheepId];
    if (!this.placed) {
      this.placed = true;
      Object.assign(this.me, { x: srv.x, z: srv.z, yaw: srv.yaw });
      this.prev = { x: srv.x, z: srv.z, yaw: srv.yaw, jump: 0, dance: 0 };
      this.renderer.rig.yaw = srv.yaw;
      return;
    }
    // In braccio o in volo non prevede niente: segue ciò che si vede.
    if (s.ack < 0 || srv.toss > 0 || this.caught) return;
    // Confronta con dove pensavo di essere in quel tick.
    const past = s.ack >= this.tick ? this.me : this.hist[s.ack % HISTORY];
    if (!past || this.tick - s.ack >= HISTORY) return;
    const ex = srv.x - past.x;
    const ez = srv.z - past.z;
    const err = Math.hypot(ex, ez);
    if (err < 0.03) return;
    this.me.x += ex;
    this.me.z += ez;
    this.prev.x += ex;
    this.prev.z += ez;
    for (const h of this.hist) {
      h.x += ex;
      h.z += ez;
    }
    if (err < 2.5) {
      this.offX -= ex;
      this.offZ -= ez;
    } else this.offX = this.offZ = 0;
  }

  queue(time: number, events: SimEvent[]): void {
    for (const e of events) this.events.push({ time, e });
  }

  /** Dopo una riconnessione il server non ricorda l'ultimo comando. */
  resend(): void {
    this.sent = null;
  }

  /** Dopo una riconnessione: gli oggetti rotti nel frattempo. */
  syncDamage(damage: readonly number[]): void {
    damage.forEach((hits, prop) => this.world.setHits(prop, hits));
    this.renderer.env.breakables.reset(this.world);
  }

  /** Il server ha chiuso la partita. Prima si finisce di vedere ciò che è successo, poi parte il finale. */
  end(winner: { id: number; name: string; you: boolean } | null, done: () => void): void {
    this.ending = { winner, done, until: performance.now() + 600 };
  }

  stop(): void {
    this.input.held = false;
    this.finale.close();
  }

  /** Ciò che si vede è in ritardo sul server: l'ultimo colpo va aspettato. */
  private tryFinale(): void {
    const e = this.ending;
    if (!e) return;
    const late = performance.now() >= e.until;
    if (this.view.time < this.view.latest!.time && !late) return;
    if (late) this.playEvents(Infinity);
    this.ending = null;
    this.finale.record(this.view);
    if (!this.finale.begin(e.winner, e.done)) setTimeout(e.done, 1200);
  }

  private step(): void {
    const id = this.sheepId!;
    const rig = this.renderer.rig;
    const mv = this.input.getMove();
    const fx = Math.sin(rig.yaw);
    const fz = Math.cos(rig.yaw);
    const edges = this.input.consumeEdges();
    const srv = this.view.latest!.sheep;
    const carrying = srv[id].carrying >= 0;
    if (!carrying || srv[srv[id].carrying].toss < HELD) this.heldSince = this.view.latest!.time;
    if (carrying) this.lastHeld = srv[id].carrying;
    if (edges.struggle) {
      this.struggle = true;
      rig.addShake(0.05);
    }
    // Con la pecora in braccio anche SPARA la lancia; in braccio a un altro non si estrae niente.
    // Finché il server non risponde un secondo tocco non conta: gli arriverebbe come LANCIA.
    if ((edges.grab || (carrying && edges.fire)) && !this.caught && (carrying ? srv[this.lastHeld].toss >= HELD : this.wall - this.grabAt > 0.5)) {
      this.grab = true;
      this.grabAt = this.wall;
    }
    const shearing = srv[id].shearing;
    if (edges.shear && !carrying && !this.caught && shearing < 0 && this.wall - this.shearAt > 0.5) {
      this.shear = true;
      this.shearAt = this.wall;
    }
    if (carrying || this.caught) {
      this.input.lowerGun();
      edges.fire = edges.jump = edges.dance = false;
    }
    if (carrying) this.grabReadyAt = this.view.latest!.time + this.cfg.carry.cooldown;
    const locked = !carrying && this.lastHeld >= 0 && srv[this.lastHeld].alive && srv[this.lastHeld].toss > HELD;
    const aiming = this.input.aiming && !locked && !isJumping(this.me, this.cfg);
    const lookAt = yawOf(this.aimProbe.x - this.me.x, this.aimProbe.z - this.me.z);
    const gaze = this.head.tick({
      bodyYaw: this.me.yaw, cameraYaw: rig.yaw, cameraPitch: rig.pitch, moving: Math.hypot(mv.x, mv.y) > 0.05, running: mv.run,
      grazing: this.input.grazeToggle,
    }, 1 / 30);
    const c: LocalInput = {
      moveX: -fz * mv.x + fx * mv.y, moveZ: fx * mv.x + fz * mv.y, run: mv.run, jump: edges.jump, aiming, carrying, shearing: shearing >= 0,
      lookYaw: shearing >= 0 ? yawOf(srv[shearing].x - this.me.x, srv[shearing].z - this.me.z) : carrying ? rig.yaw : aiming ? lookAt : gaze.yaw,
    };
    this.gazeYaw = c.lookYaw;
    const lookPitch = carrying ? throwPitch(rig.pitch, this.cfg) : aiming ? clamp((this.cfg.camera.pitch - rig.pitch) * 0.8, -0.5, 0.4) : gaze.pitch;
    const ac = this.cfg.agent;
    this.aimT = aiming ? Math.min(ac.drawTime, this.aimT + 1 / 30) : Math.max(0, this.aimT - (1 / 30) * (ac.drawTime / ac.holsterTime));
    if (edges.bleat) this.bleat = true;
    if (edges.jump && !aiming) this.jump = true;
    if (edges.dance) this.dance = true;
    if (this.trigger.tick(edges.fire, this.input.aiming, aiming && this.aimT >= ac.drawTime - 1e-6)) {
      this.fire = true;
      this.input.shotFired();
      this.showShot();
    }

    this.hist[this.tick % HISTORY] = { x: this.me.x, z: this.me.z };
    this.transmit(c, lookPitch);
    this.prev = { x: this.me.x, z: this.me.z, yaw: this.me.yaw, jump: jumpPhase(this.me, this.cfg), dance: dancePhase(this.dancer, this.cfg) };
    // Stesse condizioni di Simulation.updateAgent.
    stepDance(this.dancer, edges.dance, carrying || this.caught || aiming || edges.jump || mv.run || this.input.grazeToggle || isJumping(this.me, this.cfg), this.cfg, 1 / 30);
    if (this.caught) {
      this.catchUp();
      this.tick++;
      return;
    }
    const landing = this.me.jumpT < this.cfg.jump.airTime;
    const others = this.view.sheep.filter((s) => s.id !== id && s.alive && !isAloft(s.toss));
    predictStep(this.me, c, others, this.world, this.cfg, 1 / 30);
    this.tick++;
    // Il proprio salto si sente subito, senza aspettare il server.
    if (this.me.jumpT === 0) this.sfx.jump(this.me.x, this.me.z);
    else if (landing && this.me.jumpT >= this.cfg.jump.airTime) playLanding(this.sfx, this.renderer, this.me.x, this.me.z, this.me.jumpRoll);

    const f = this.cfg.flock;
    const grazing = this.input.grazeToggle && !aiming && !carrying && !isJumping(this.me, this.cfg) && Math.hypot(this.me.vx, this.me.vz) < 0.4;
    this.headYaw = approach(this.headYaw, clamp(wrapAngle(c.lookYaw - this.me.yaw), -f.headYawLimit, f.headYawLimit), f.headTurnRate / 30);
    this.headPitch = approach(this.headPitch, grazing ? -1 : lookPitch, 0.1);
  }

  /** Presa da un altro: la previsione resta agganciata a dove la mette il server. */
  private catchUp(): void {
    const s = this.view.latest!.sheep[this.sheepId!];
    Object.assign(this.me, { x: s.x, z: s.z, yaw: s.yaw, vx: 0, vz: 0 }, newJump());
    this.prev = { x: s.x, z: s.z, yaw: s.yaw, jump: 0, dance: 0 };
    for (const h of this.hist) {
      h.x = s.x;
      h.z = s.z;
    }
    this.headYaw = s.headYaw;
    this.headPitch = s.headPitch;
  }

  /** Dove guarda davvero la propria pecora: lì attorno prende le altre. */
  private gazeYaw = 0;

  /** TOSA: vedi `Match`. */
  private get shearState(): HudState['shear'] {
    const srv = this.view.latest!.sheep;
    const { reach } = this.renderer.sheep;
    const { shearing } = srv[this.sheepId ?? 0];
    if (this.playing && !this.caught && shearing >= 0) return srv[shearing].shear;
    return this.grabState === 'near' && reach !== null && srv[reach].shear < SHORN ? 'near' : null;
  }

  /** PRENDI o LANCIA, con il cerchio sotto chi si prenderebbe o dove cadrebbe chi si porta in braccio. */
  private carryState(alive: boolean): HudState['grab'] {
    const { sheep, rig } = this.renderer;
    sheep.reach = null;
    sheep.target = null;
    if (!alive || this.caught || this.ending) return null;
    const mine = this.view.sheep[this.sheepId!];
    const held = this.view.latest!.sheep[mine.id].carrying;
    if (held >= 0) {
      const charge = (this.view.latest!.time - this.heldSince) / this.cfg.wolves.holdMin;
      sheep.target = { ...landingSpot(heldAt(mine, this.cfg), rig.yaw, throwPitch(rig.pitch, this.cfg), this.world, this.cfg), charge };
      return 'held';
    }
    if (this.input.aiming || this.aimT > 0 || mine.jump > 0 || this.view.latest!.time < this.grabReadyAt) return null;
    sheep.reach = grabTarget(mine, this.gazeYaw, this.view.sheep, this.cfg);
    return sheep.reach === null ? null : 'near';
  }

  /** Il proprio colpo si vede subito, dov'è il mirino: quando risponde il server si sta già guardando altrove. */
  private showShot(): void {
    if (this.wall - this.shotAt < this.cfg.agent.fireCooldown) return;
    this.shotAt = this.wall;
    this.unconfirmed = true;
    const { x, y, z, hitId } = this.aimProbe;
    playShot(this.sfx, this.renderer, this.hints, { type: 'shot', id: this.sheepId!, x: this.me.x, z: this.me.z, tx: x, ty: y, tz: z, hitId }, this.sheepId);
  }

  /** Manda un comando solo se è cambiato qualcosa (o ogni secondo). */
  private transmit(c: LocalInput, pitch: number): void {
    const flags = (c.run ? FLAG.run : 0) | (this.input.grazeToggle ? FLAG.graze : 0) | (c.aiming ? FLAG.aim : 0);
    const last = this.sent;
    const age = last ? this.tick - last.s : Infinity;
    const stopped = !!last && !c.moveX && !c.moveZ && (last.x !== 0 || last.z !== 0);
    const urgent = !last || this.bleat || this.fire || this.jump || this.dance || this.grab || this.shear || this.struggle || stopped || flags !== (last.f & 7);
    const changed = !!last && (
      Math.hypot(c.moveX - last.x, c.moveZ - last.z) > 0.06 || Math.abs(wrapAngle(c.lookYaw - last.y)) > 0.03 || Math.abs(pitch - last.p) > 0.06);
    if (!urgent && !(changed && age >= SEND_EVERY) && age < KEEPALIVE) return;
    const r = (v: number): number => Math.round(v * 1000) / 1000;
    const { from } = this.aimProbe;
    const cmd: NetCommand = {
      t: 'cmd', s: this.tick, x: r(c.moveX), z: r(c.moveZ), f: flags | (this.bleat ? FLAG.bleat : 0) | (this.fire ? FLAG.fire : 0) | (this.jump ? FLAG.jump : 0) | (this.dance ? FLAG.dance : 0) | (this.grab ? FLAG.grab : 0) | (this.shear ? FLAG.shear : 0) | (this.struggle ? FLAG.struggle : 0),
      y: r(wrapAngle(c.lookYaw)), p: r(pitch), a: r(this.aimProbe.yaw), r: r(this.view.time),
      h: r(this.aimProbe.slope), o: [r(from.x), r(from.y), r(from.z)],
    };
    this.bleat = false;
    this.fire = false;
    this.jump = false;
    this.dance = false;
    this.grab = false;
    this.shear = false;
    this.struggle = false;
    this.sent = cmd;
    this.send(cmd);
  }

  /** `still`: il film è in pausa. `speed`: quanto va in fretta. */
  frame(dt: number, inputOn: boolean, still = false, speed = 1): void {
    this.wall += dt;
    if (this.finale.active) {
      this.input.held = false;
      this.input.consumeLook();
      this.finale.frame();
      this.sfx.tick(this.wall);
      return;
    }
    this.frames++;
    this.fpsT += dt;
    if (this.fpsT >= 0.5) {
      this.hud.fps.textContent = this.showFps ? `${(this.frames / this.fpsT).toFixed(0)} fps` : '';
      this.frames = 0;
      this.fpsT = 0;
    }
    if (!this.view.ready) {
      this.renderer.renderFree(this.view, 1, dt, this.wall, -20, 14, 26, -20, 0, 0, 30);
      return;
    }
    this.view.update(still ? 0 : dt * speed);
    const look = this.input.consumeLook();
    const sens = this.cfg.camera.lookSensitivity * (this.input.aiming && !this.spectator.active ? 0.55 : 1);
    if (inputOn && !this.spectator.active) {
      this.renderer.rig.look(look.dx * sens, look.dy * sens);
      this.head.cameraMoved(look.dx * sens, look.dy * sens);
      if (look.zoom) this.renderer.rig.zoom(look.zoom);
    }

    const id = this.sheepId;
    const latest = this.view.latest!;
    const mine = id === null ? null : this.view.sheep[id];
    // La propria morte si vede subito, senza il ritardo di interpolazione.
    const alive = mine !== null && latest.sheep[id!].alive && mine.alive;
    if (alive) {
      this.aimProbe = this.renderer.aimProbe(this.view, id!, this.aimT > 0);
      // Finché non è di nuovo in piedi anche a schermo, che è in ritardo sul server.
      const caught = latest.sheep[id!].toss > 0 || mine.toss > 0;
      const was = this.shown ?? mine;
      if (caught !== this.caught) {
        this.caught = caught;
        if (!caught) this.catchUp();
        // Il passaggio tra previsione e server si riassorbe piano.
        const to = caught ? mine : this.me;
        this.offX = was.x - to.x;
        this.offZ = was.z - to.z;
      }
      this.acc += Math.min(dt, 0.25);
      while (this.acc >= 1 / 30) {
        this.acc -= 1 / 30;
        this.step();
      }
      const k = Math.exp(-dt * 10);
      this.offX *= k;
      this.offZ *= k;
      const a = this.acc * 30;
      if (caught) {
        mine.px = mine.x += this.offX;
        mine.pz = mine.z += this.offZ;
        mine.jump = mine.pjump = mine.dance = mine.pdance = 0;
      } else {
        mine.px = mine.x = this.prev.x + (this.me.x - this.prev.x) * a + this.offX;
        mine.pz = mine.z = this.prev.z + (this.me.z - this.prev.z) * a + this.offZ;
        mine.pyaw = mine.yaw = this.prev.yaw + wrapAngle(this.me.yaw - this.prev.yaw) * a;
        mine.jump = mine.pjump = lerpPhase(this.prev.jump, jumpPhase(this.me, this.cfg), a);
        mine.dance = mine.pdance = lerpDance(this.prev.dance, dancePhase(this.dancer, this.cfg), a);
        mine.vx = this.me.vx;
        mine.vz = this.me.vz;
        mine.headYaw = this.headYaw;
        mine.headPitch = this.headPitch;
        this.hold(mine);
      }
      this.shown = { x: mine.x, z: mine.z };
      if (this.aimT > 0) {
        this.view.reveal(id!);
        mine.agent ??= { aimT: 0 };
      }
      if (mine.agent) mine.agent.aimT = this.aimT;
    }
    this.grabState = this.carryState(alive);
    const inArms = alive && !this.ending && latest.sheep.some((s) => s.alive && s.carrying === id);
    this.input.held = inArms;
    this.finale.record(this.view);
    this.playEvents();
    const storm = latest.deadline;
    this.renderer.deadline = storm;
    this.sfx.rain(this.renderer.rainAt(latest.time));
    this.sfx.rumble(storm === 'volcano');
    const showdown = latest.sheep.filter((s) => s.alive).length === latest.agentsAlive;

    if (alive) {
      this.renderer.render(this.view, 1, dt, id!, this.aimT > 0, this.wall);
      this.sfx.setListener(mine.x, mine.z, this.renderer.rig.yaw);
    } else {
      if (!this.spectator.active) {
        this.input.reset();
        this.input.watch(true);
        this.spectator.begin(mine, mine ? () => this.renderer.sheep.position(mine.id) : undefined);
      }
      if (this.agents) this.renderer.sheep.marks = this.agents;
      const on = inputOn ? 1 : 0;
      this.spectator.tick(dt, this.view.sheep, inputOn ? this.input.getMove() : { x: 0, y: 0, run: false },
        { dx: look.dx * sens * on, dy: look.dy * sens * on, zoom: look.zoom * on });
      this.renderer.renderWatch(this.view, 1, dt, this.wall, this.spectator, still);
      this.sfx.setListener(this.spectator.x, this.spectator.z, this.renderer.rig.yaw);
    }
    const eye = alive ? mine : this.spectator;
    this.hints.tick(still ? 0 : dt, eye.x, eye.z, this.renderer.rig.yaw);
    this.renderer.sheep.shots = this.hints.shots();
    this.flock.tick(dt, this.view.sheep, alive ? mine : null, this.renderer.camera);
    this.sfx.tick(this.wall);
    this.sfx.dances(this.view.sheep);
    if (!still) playShears(this.sfx, this.renderer, this.view.sheep, this.view.time);
    this.sfx.steps(this.renderer.sheep.footfalls, still ? 0 : dt);

    const tell = alive ? this.suspicion.tick(dt, this.view.time, mine, this.view.sheep, this.aimT > 0 || showdown) : null;
    if (alive) this.review?.tick(dt, this.view.time, tell, this.view.sheep);

    paintHud(this.hud, this.input, {
      left: Math.max(0, this.duration - latest.time),
      storm,
      aiming: alive && this.aimT > 0, ready: this.aimT >= this.cfg.agent.drawTime - 1e-6, alive, dancing: this.dancer.danceT >= 0,
      tell,
      grab: this.grabState, shear: this.shearState, caught: alive && this.caught, freed: inArms ? latest.freed : null,
      onTarget: this.aimProbe.hitId !== null, queued: this.trigger.queued,
      watching: !alive, marked: this.agents !== null,
    });
    if (this.toastUntil && this.wall > this.toastUntil) {
      this.hud.toast.classList.remove('on');
      this.toastUntil = 0;
    }
    this.tryFinale();
  }

  /** Dove si è vista la propria pecora nell'ultimo fotogramma. */
  private shown: { x: number; z: number } | null = null;

  /** Chi si porta in braccio sta sopra la propria pecora, che è più avanti di ciò che dice il server. */
  private hold(mine: NetWorld['sheep'][number]): void {
    const o = mine.carrying >= 0 ? this.view.sheep[mine.carrying] : null;
    if (!o || o.toss <= 0 || o.toss > HELD) return;
    const at = heldAt(mine, this.cfg);
    o.px = o.x += (at.x - o.x) * o.toss;
    o.pz = o.z += (at.z - o.z) * o.toss;
    if (o.toss === HELD) o.pyaw = o.yaw = mine.yaw + Math.PI / 2;
  }

  private playEvents(until = this.view.time): void {
    const fx = this.renderer.fx;
    while (this.events.length && this.events[0].time <= until) {
      const { e } = this.events.shift()!;
      this.finale.note(e, this.view.time);
      this.review?.note(e, this.view.time);
      switch (e.type) {
        case 'panic':
          this.suspicion.onPanic(e.kind, e.x, e.z, this.view.time, e.faint);
          playPanic(this.sfx, this.renderer, this.hints, e);
          break;
        case 'bleat':
          this.sfx.bleat(e.x, e.z, e.id, this.voices[e.id]);
          break;
        case 'jump':
          if (e.id !== this.sheepId) this.sfx.jump(e.x, e.z);
          break;
        case 'land':
          if (e.id !== this.sheepId) playLanding(this.sfx, this.renderer, e.x, e.z, e.roll);
          break;
        case 'grab':
        case 'throw':
        case 'wolves':
        case 'thud': {
          const msg = playCarry(this.sfx, this.renderer, e, this.sheepId, this.view.time);
          if (msg) this.toast(msg, 2.4);
          break;
        }
        case 'shear':
        case 'alarm':
        case 'shorn': {
          const msg = playShear(this.sfx, this.renderer, e, this.sheepId);
          if (msg) this.toast(msg, 2.6);
          break;
        }
        case 'draw': {
          const s = this.view.sheep[e.id];
          this.sfx.draw(s.x, s.z);
          fx.woolPuff(s.x, s.z, 6, 1.1, 0.4);
          break;
        }
        case 'shot':
          if (e.id === this.sheepId && this.unconfirmed && this.wall - this.shotAt < 2) {
            this.unconfirmed = false;
            break;
          }
          playShot(this.sfx, this.renderer, this.hints, e, this.sheepId);
          break;
        case 'damage':
          this.world.setHits(e.prop, e.hits);
          playDamage(this.sfx, this.renderer, this.world, e);
          break;
        case 'dogDown':
          this.toast(playDogDown(this.sfx, this.renderer, e, this.sheepId), 2.6);
          break;
        case 'storm':
        case 'lightning':
        case 'rock':
        case 'impact':
        case 'final':
          playStorm(this.sfx, this.renderer, e, this.view.time, (msg) => this.toast(msg, 4));
          break;
        case 'eliminated':
          playDown(this.sfx, this.renderer, e);
          if (e.id === this.sheepId) this.toast(e.wolves ? tr('The wolves got you!', 'Ti hanno preso i lupi!') : tr("You're out! Now you're watching", 'Sei stato eliminato! Ora guardi la partita'), 4);
          else if (e.wasAgent) this.toast(agentDownText(e.by === this.sheepId), 2.2);
          else if (e.by === this.sheepId && e.wolves) this.toast(innocentText(), 2.2);
          else if (e.by === this.sheepId) this.toast(`${innocentText()} ${tr('Revealed +5 s', 'Rivelato +5 s')}`, 2.6);
          break;
      }
    }
  }

  toast(msg: string, secs: number): void {
    this.hud.toast.textContent = msg;
    this.hud.toast.classList.add('on');
    this.toastUntil = this.wall + secs;
  }
}

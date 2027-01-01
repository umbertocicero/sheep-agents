import { bleatVoices } from '../audio/bleats';
import type { Sfx } from '../audio/sfx';
import { createBots, dealProfiles, type BotBrain } from '../bots/botBrain';
import { CONFIG, cloneConfig, type Config, type Difficulty } from '../config';
import { tr } from '../i18n';
import { device } from '../input/device';
import type { Input } from '../input/input';
import { PLAYER_COLORS, PlayerStrip } from '../net/playerHeads';
import type { Standing } from '../net/standings';
import { NO_AIM, type AimProbe, type GameRenderer } from '../render/renderer';
import { grabTarget, landingSpot, throwPitch } from '../sim/carry';
import { SHORN } from '../sim/shear';
import { isJumping } from '../sim/jump';
import { MatchRecorder, type MatchStats } from '../sim/matchStats';
import { clamp, wrapAngle, yawOf } from '../sim/math';
import { ClassicMode } from '../sim/modes/classic';
import { Rng, deriveSeed } from '../sim/rng';
import { Simulation } from '../sim/simulation';
import { FilmRecorder, type Film } from '../film/film';
import { TapePlayer, TapeRecorder, tidy, type Tape } from '../sim/tape';
import type { Command, Deadline, MatchResult, PanicEvent, PanicKind, SimEvent } from '../sim/types';
import { BOT_NAMES } from './botNames';
import { HeadLook } from './headLook';
import { Lesson, LessonMode } from './lesson';
import type { LessonCard } from './lessonCard';
import { Spectator } from './spectator';
import { Trigger } from './trigger';
import { agentDownText, innocentText } from './texts';
import { Finale } from './finale';
import { clearMessages, paintHud, playCarry, playShear, playShears, playDamage, playDogDown, playDown, playLanding, playPanic, playShot, playStorm, type Hud, type HudState } from './hud';
import { DirectionHints } from './directionHint';
import { FlockArrow } from './flockArrow';
import { Review, topClue, type ReviewSummary } from './review';
import { Suspicion, type TellName } from './suspicion';

export interface MatchSummary {
  result: MatchResult;
  playerId: number;
  playerWon: boolean;
  draw: boolean;
  /** Eliminato prima della fine. */
  died: boolean;
  standings: Standing[];
  review: ReviewSummary;
  seed: number;
  difficulty: Difficulty;
  /** Per rivedere la partita da capo. */
  tape: Tape;
  /** Da condividere con un link; null se è durata troppo. */
  film: Film | null;
}

/** Millisecondi per fotogramma dedicati a finire la partita di nascosto: intanto non si disegna nulla. */
const RUSH_MS = 100;

/** Una partita: collega simulazione, bot, input, rendering, audio e HUD. */
export class Match {
  readonly sim: Simulation;
  private readonly mode: ClassicMode | LessonMode;
  /** La prova pratica, se non è una partita vera: niente bot, niente risultati. */
  private readonly lesson: Lesson | null;
  readonly bots: BotBrain[];
  private readonly review: Review;
  private readonly suspicion: Suspicion;
  private tell: TellName | null = null;
  readonly cfg: Config;
  private readonly head: HeadLook;
  private readonly spectator: Spectator;
  private readonly finale: Finale;
  /** L'indizio che pesava di più per i bot nel momento dell'eliminazione: poi se ne dimenticano. */
  private clue: ReturnType<typeof topClue> = null;
  private acc = 0;
  paused = false;
  finished = false;
  /** Da eliminato ha chiesto i risultati: il resto della partita si calcola di nascosto, a immagine ferma, per sapere chi vince. */
  private skipping = false;
  private toastUntil = 0;
  private wall = 0;
  private aimProbe: AimProbe = NO_AIM;
  private grabState: HudState['grab'] = null;
  private readonly trigger = new Trigger(CONFIG.agent.fireCooldown);
  private readonly hints: DirectionHints;
  private readonly flock: FlockArrow;
  private readonly strip: PlayerStrip;
  private readonly names: readonly string[];
  private readonly recorder: MatchRecorder;
  /** Fotogrammi e secondi di tutta la partita, senza pause. */
  private drawn = 0;
  private drawnTime = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  fps = 0;
  showFps = false;
  /** Il belato di ogni pecora, fisso per la partita. */
  private readonly voices: number[];
  private readonly taping: TapeRecorder;
  private readonly filming: FilmRecorder;
  private readonly replayed: TapePlayer | null;
  /** Quanto si va in fretta rivedendo una partita. */
  speed = 1;
  onEnd: ((s: MatchSummary) => void) | null = null;
  /** La partita è decisa: arriva prima del finale. */
  onDecided: (() => void) | null = null;
  /** La prova pratica è finita. */
  onTaught: (() => void) | null = null;

  constructor(
    readonly seed: number,
    readonly difficulty: Difficulty,
    private readonly renderer: GameRenderer,
    private readonly input: Input,
    private readonly sfx: Sfx,
    private readonly hud: Hud,
    version: string | null = null,
    /** Rivede una partita già giocata: niente comandi, si guarda soltanto. */
    tape: Tape | null = null,
    /** Prova pratica invece di una partita. */
    private readonly card: LessonCard | null = null,
  ) {
    this.cfg = cloneConfig();
    this.head = new HeadLook(this.cfg);
    this.hints = new DirectionHints(hud.hints);
    this.flock = new FlockArrow(hud.flock, hud.players, hud.buttons);
    this.spectator = new Spectator(this.cfg, renderer.rig);
    this.mode = card ? new LessonMode() : new ClassicMode(this.cfg.sim.matchDuration, this.cfg.flock.botAgents);
    this.sim = new Simulation({
      seed,
      config: this.cfg,
      mode: this.mode,
      scheduledEvents: !card,
    });
    this.lesson = card && new Lesson(this.sim, () => device.pc);
    if (this.lesson) this.lesson.onPanic = (ev) => this.heardPanic(ev);
    card?.open();
    const diff = this.cfg.bots.difficulty[difficulty];
    const botSeed = tape?.botSeed ?? seed;
    this.bots = createBots(this.sim.agentIds.filter((id) => id !== this.sim.playerId), diff, botSeed, this.cfg, this.sim.world);
    const deal = dealProfiles(botSeed, this.cfg);
    const profiles = new Map(this.bots.map((b, i) => [b.id, deal[i % deal.length]]));
    this.recorder = new MatchRecorder(this.sim, (id) => profiles.get(id) ?? null);
    this.replayed = tape && new TapePlayer(tape);
    this.taping = new TapeRecorder(this.sim, { version, seed, botSeed, difficulty });
    this.filming = new FilmRecorder(this.sim);
    this.finale = new Finale(this.cfg, this.sim.world, renderer, sfx);
    this.review = new Review(this.sim.playerId);
    this.suspicion = new Suspicion(this.cfg, this.sim.world);
    this.voices = bleatVoices(this.sim.sheep.length, deriveSeed(seed, 500));
    renderer.resetMatch(this.sim.sheep.length, this.sim.world);
    renderer.weatherSeed = deriveSeed(seed, 501);
    const p = this.sim.player!;
    renderer.sheep.self = p.id;
    renderer.rig.yaw = p.yaw;
    renderer.rig.pitch = this.cfg.camera.pitch;
    this.names = new Rng(deriveSeed(seed, 600)).shuffle([...BOT_NAMES]);
    this.strip = new PlayerStrip(hud.players);
    this.strip.clear();
    clearMessages(hud);
    this.syncStrip();
    if (tape) {
      this.spectator.begin(null);
      this.markAgents();
    }
    this.updateHud(true);
  }

  get practicing(): boolean {
    return this.lesson !== null;
  }

  get replaying(): boolean {
    return this.replayed !== null;
  }

  /** Chi gioca ha ancora la sua pecora in mano. */
  private get playing(): boolean {
    return this.sim.player!.alive && !this.replayed;
  }

  private markAgents(): void {
    const marks = new Map(this.bots.map((b, i) => [b.id, PLAYER_COLORS[(i + 1) % PLAYER_COLORS.length]]));
    if (this.replayed) marks.set(this.sim.playerId, PLAYER_COLORS[0]);
    this.renderer.sheep.marks = marks;
  }

  /** Gli agenti nell'ordine dell'elenco: chi gioca per primo, poi i bot. */
  private agentRows() {
    const colors = new Map([this.sim.playerId, ...this.bots.map((b) => b.id)].map((id, i) => [id, i]));
    const row = (id: number, name: string, color: number) => {
      const { alive, agent } = this.sim.sheep[id];
      return { id, name, color, me: id === this.sim.playerId, out: !alive, loot: agent!.victims.map((v) => colors.get(v)!) };
    };
    return [row(this.sim.playerId, tr('You', 'Tu'), 0), ...this.bots.map((b, i) => row(b.id, this.names[i], i + 1))];
  }

  /** Lo stesso elenco dell'online, con gli occhiali presi da ciascuno. */
  private syncStrip(): void {
    this.strip.sync(this.agentRows().map((r) => ({ ...r, away: false })));
  }

  private playerCommand(firstSub: boolean): Command {
    const p = this.sim.player!;
    const rig = this.renderer.rig;
    const mv = this.input.getMove();
    const fx = Math.sin(rig.yaw);
    const fz = Math.cos(rig.yaw);
    const rx = -fz;
    const rz = fx;
    const edges = firstSub ? this.input.consumeEdges() : { bleat: false, fire: false, jump: false, dance: false, grab: false, shear: false, struggle: false };
    const carrying = p.carrying >= 0;
    if (this.lesson && !this.lesson.can('aim')) {
      // Non ancora insegnata: nemmeno il clic estrae la pistola. Con una pecora in braccio però la lancia.
      this.input.lowerGun();
      edges.fire &&= carrying;
    }
    if (edges.struggle) this.wiggle();
    // Con la pecora in braccio anche SPARA la lancia; in braccio a un altro non si estrae niente.
    const grab = edges.grab || (carrying && edges.fire);
    if (carrying || p.toss > 0) {
      this.input.lowerGun();
      edges.fire = false;
    }
    // Chi ha appena lanciato aspetta che l'altra si rialzi.
    const locked = p.agent!.thrown >= 0;
    const aiming = this.input.aiming && !locked && !isJumping(p, this.cfg);
    const fire = this.trigger.tick(edges.fire, this.input.aiming, aiming && p.agent!.aimT >= this.cfg.agent.drawTime - 1e-6);
    if (fire) this.input.shotFired();
    const lookAt = yawOf(this.aimProbe.x - p.x, this.aimProbe.z - p.z);
    const gaze = this.head.tick({
      bodyYaw: p.yaw, cameraYaw: rig.yaw, cameraPitch: rig.pitch, moving: Math.hypot(mv.x, mv.y) > 0.05, running: mv.run,
      grazing: this.input.grazeToggle,
    }, this.sim.dt);
    this.gazeYaw = carrying ? rig.yaw : aiming ? lookAt : gaze.yaw;
    const cmd: Command = {
      id: p.id,
      moveX: rx * mv.x + fx * mv.y,
      moveZ: rz * mv.x + fz * mv.y,
      run: mv.run,
      graze: this.input.grazeToggle,
      bleat: edges.bleat,
      jump: edges.jump,
      dance: edges.dance,
      grab,
      shear: edges.shear,
      struggle: edges.struggle,
      aim: aiming,
      fire,
      lookYaw: this.gazeYaw,
      lookPitch: carrying ? throwPitch(rig.pitch, this.cfg) : aiming ? clamp((this.cfg.camera.pitch - rig.pitch) * 0.8, -0.5, 0.4) : gaze.pitch,
      aimYaw: this.aimProbe.yaw,
      aimSlope: this.aimProbe.slope,
      aimFrom: this.aimProbe.from,
    };
    return this.lesson?.gate(cmd) ?? cmd;
  }

  /** Ogni tocco per divincolarsi scuote un po' la vista: si sente che serve. */
  private wiggle(): void {
    this.renderer.rig.addShake(0.05);
  }

  /** Dove guarda davvero la pecora di chi gioca: lì attorno prende le altre. */
  private gazeYaw = 0;

  /** TOSA: compare per la stessa pecora di PRENDI, se ha ancora la lana; mentre tosa dice a che punto è. */
  private get shearState(): HudState['shear'] {
    const { sheep } = this.sim;
    const p = this.sim.player!;
    if (this.playing && p.shearing >= 0) return sheep[p.shearing].shear;
    const { reach } = this.renderer.sheep;
    return this.grabState === 'near' && reach !== null && sheep[reach].shear < SHORN ? 'near' : null;
  }

  /** PRENDI o LANCIA, con il cerchio sotto chi si prenderebbe o dove cadrebbe chi si porta in braccio. */
  private carryState(): HudState['grab'] {
    const { sheep, rig } = this.renderer;
    const p = this.sim.player!;
    sheep.reach = null;
    sheep.target = null;
    if (!this.playing || this.finished || p.toss > 0) return null;
    if (p.carrying >= 0) {
      const o = this.sim.sheep[p.carrying];
      sheep.target = { ...landingSpot(o, rig.yaw, throwPitch(rig.pitch, this.cfg), this.sim.world, this.cfg), charge: o.heldFor / this.cfg.wolves.holdMin };
      return 'held';
    }
    if (this.input.aiming || p.agent!.aimT > 0 || p.jump > 0 || this.sim.time < p.agent!.grabReadyAt) return null;
    if (this.lesson && !this.lesson.can('grab') && !this.lesson.can('shear')) return null;
    sheep.reach = grabTarget(p, this.gazeYaw, this.sim.sheep, this.cfg);
    return sheep.reach === null ? null : 'near';
  }

  /** Si torna al menu: niente strisce del finale rimaste sullo schermo. */
  stop(): void {
    this.input.held = false;
    this.finale.close();
    this.card?.close();
  }

  frame(dt: number): void {
    this.wall += dt;
    if (this.finale.active) {
      this.input.consumeLook();
      if (!this.paused) {
        this.finale.frame();
        this.sfx.tick(this.wall);
      }
      return;
    }
    if (this.skipping && !this.finished) {
      this.input.consumeLook();
      if (!this.paused) this.rush();
      this.sfx.tick(this.wall);
      return;
    }
    this.fpsFrames++;
    if (!this.paused && !this.finished) {
      this.drawn++;
      this.drawnTime += dt;
    }
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    const look = this.input.consumeLook();
    const sens = this.cfg.camera.lookSensitivity * (this.input.aiming && !this.spectator.active ? 0.55 : 1);
    const live = !this.paused && !this.finished;
    if (live && this.spectator.active) {
      this.spectator.tick(dt, this.sim.sheep, this.input.getMove(), { dx: look.dx * sens, dy: look.dy * sens, zoom: look.zoom });
    } else if (live) {
      this.renderer.rig.look(look.dx * sens, look.dy * sens);
      this.head.cameraMoved(look.dx * sens, look.dy * sens);
      if (look.zoom) this.renderer.rig.zoom(look.zoom);
    }

    const p = this.sim.player!;
    if (!this.paused && !this.finished) {
      if (this.playing) this.aimProbe = this.renderer.aimProbe(this.sim, p.id, p.agent!.aimT > 0);
      this.acc += Math.min(dt, 0.25) * this.speed;
      const most = 5 * this.speed;
      let first = true;
      let steps = 0;
      while (this.acc >= this.sim.dt && steps < most) {
        const events = this.step(!p.alive ? null : this.replayed?.command(p.id) ?? tidy(this.playerCommand(first)));
        first = false;
        this.checkReplay();
        this.finale.record(this.sim);
        for (const e of events) this.finale.note(e, this.sim.time);
        this.handleEvents(events);
        if (!this.lesson && events.some((e) => e.type === 'eliminated')) this.syncStrip();
        this.acc -= this.sim.dt;
        steps++;
        if (this.sim.result) {
          this.finish(this.sim.result);
          break;
        }
      }
      if (steps === most) this.acc = 0;
    }

    this.renderer.deadline = this.storming;
    this.sfx.rain(this.renderer.rainAt(this.sim.time));
    this.sfx.rumble(this.storming === 'volcano');
    const still = this.paused || this.finished;
    const alpha = still ? 1 : clamp(this.acc / this.sim.dt, 0, 1);
    this.grabState = this.carryState();
    this.showLesson();
    this.input.held = this.playing && !this.finished && p.heldBy >= 0;
    const aimingVisual = !!p.agent && p.agent.aimT > 0 && p.alive;
    if (this.spectator.active) this.renderer.renderWatch(this.sim, alpha, dt, this.wall, this.spectator, still);
    else this.renderer.render(this.sim, alpha, dt, p.id, aimingVisual, this.wall, still);
    const ear = this.spectator.active ? this.spectator : p;
    this.sfx.setListener(ear.x, ear.z, this.renderer.rig.yaw);
    this.hints.tick(this.paused ? 0 : dt, ear.x, ear.z, this.renderer.rig.yaw);
    this.renderer.sheep.shots = this.hints.shots();
    this.flock.tick(dt, this.sim.sheep, this.playing ? p : null, this.renderer.camera);
    this.sfx.tick(this.wall);
    this.sfx.dances(this.sim.sheep);
    if (!still) playShears(this.sfx, this.renderer, this.sim.sheep, this.sim.time);
    this.sfx.steps(this.renderer.sheep.footfalls, still ? 0 : dt);
    this.updateHud(false);
  }

  /** Obiettivo, cerchio a terra e freccia della prova pratica. */
  private showLesson(): void {
    if (!this.lesson) return;
    const v = this.lesson.view();
    const p = this.sim.player!;
    const { sheep, rig } = this.renderer;
    sheep.marks = new Map(v.mark === null ? [] : [[v.mark, '#ff3b3b']]);
    if (v.ring) sheep.target = { ...v.ring, out: false, charge: 1 };
    const to = v.ring ?? (v.mark === null || p.carrying === v.mark || p.heldBy >= 0 ? null : this.sim.sheep[v.mark]);
    // Girando a destra lo `yaw` cala.
    this.card!.paint(v, to && Math.hypot(to.x - p.x, to.z - p.z) > 1.5 ? wrapAngle(rig.yaw - yawOf(to.x - p.x, to.z - p.z)) : null);
  }

  /** Un passo della partita, che la si guardi o no. `mine`: il comando di chi gioca, se è vivo. */
  private step(mine: Command | null): SimEvent[] {
    if (mine) this.taping.command(mine);
    const cmds = mine ? [mine] : [];
    for (const b of this.bots) {
      if (this.sim.sheep[b.id].alive) cmds.push(b.think(this.sim.botView(b.id), this.sim.dt));
    }
    if (this.lesson) cmds.push(...this.lesson.commands());
    const events = this.sim.step(cmds);
    this.recorder.tick(events);
    this.taping.tick();
    this.filming.tick(events);
    this.judge(events);
    if (this.lesson && !this.lesson.finished) {
      this.lesson.tick(events);
      if (this.lesson.finished) this.onTaught?.();
    }
    return events;
  }

  /** Etichetta del sospetto e riepilogo. Anche rivedendo una partita, così i risultati sono gli stessi. */
  private judge(events: readonly SimEvent[]): void {
    const { sim } = this;
    const p = sim.player!;
    for (const e of events) {
      if (e.type === 'panic' && p.alive) this.suspicion.onPanic(e.kind, e.x, e.z, sim.time, e.faint);
      this.review.note(e, sim.time);
      if (e.type === 'eliminated' && e.id === p.id) this.clue = topClue(this.bots, p.id);
    }
    if (!p.alive) return;
    this.tell = this.suspicion.tick(sim.dt, sim.time, sim.toPublic(p), sim.sheep, p.agent!.aimT > 0 || sim.onlyAgents);
    this.review.tick(sim.dt, sim.time, this.tell, sim.sheep);
  }

  /** Il resto della partita senza mostrarne nulla: né pecore, né tempo, né elenco. */
  private rush(): void {
    const until = performance.now() + RUSH_MS;
    const p = this.sim.player!;
    // Rivedendo una partita chi giocava può essere ancora vivo: i suoi comandi sono nella registrazione.
    while (!this.sim.result && performance.now() < until) this.step(this.replayed && p.alive ? this.replayed.command(p.id) : null);
    if (this.sim.result) this.finish(this.sim.result);
  }

  /** Se il gioco è cambiato da allora la partita prende un'altra strada: chi guarda deve saperlo. */
  private checkReplay(): void {
    const r = this.replayed;
    if (!r || r.divergedAt !== null) return;
    r.tick(this.sim);
    if (r.divergedAt !== null) this.toast(tr('Not the same match any more: the game has changed since', 'Da qui non è più la stessa partita: il gioco è cambiato'), 6);
  }

  private handleEvents(events: SimEvent[]): void {
    const p = this.sim.player!;
    const fx = this.renderer.fx;
    for (const e of events) {
      switch (e.type) {
        case 'panic':
          playPanic(this.sfx, this.renderer, this.hints, e);
          break;
        case 'bleat':
          this.sfx.bleat(e.x, e.z, e.id, this.voices[e.id]);
          break;
        case 'jump':
          this.sfx.jump(e.x, e.z);
          break;
        case 'land':
          playLanding(this.sfx, this.renderer, e.x, e.z, e.roll);
          break;
        case 'grab':
        case 'throw':
        case 'wolves':
        case 'thud': {
          const msg = playCarry(this.sfx, this.renderer, e, p.id, this.sim.time);
          if (msg) this.toast(msg, 2.4);
          break;
        }
        case 'shear':
        case 'alarm':
        case 'shorn': {
          const msg = playShear(this.sfx, this.renderer, e, p.id);
          if (msg) this.toast(msg, 2.6);
          break;
        }
        case 'draw': {
          const s = this.sim.sheep[e.id];
          this.sfx.draw(s.x, s.z);
          fx.woolPuff(s.x, s.z, 6, 1.1, 0.4);
          break;
        }
        case 'shot': {
          playShot(this.sfx, this.renderer, this.hints, e, p.id);
          const ear = this.spectator.active ? this.spectator : p;
          const d = Math.hypot(e.x - ear.x, e.z - ear.z);
          // Il proprio colpo scuote poco: si deve vedere che arriva dov'era il mirino.
          this.renderer.rig.addShake(e.id === p.id ? 0.06 : Math.max(0, 0.35 - d * 0.015));
          break;
        }
        case 'damage':
          playDamage(this.sfx, this.renderer, this.sim.world, e);
          break;
        case 'storm':
        case 'lightning':
        case 'rock':
        case 'impact':
        case 'final':
          playStorm(this.sfx, this.renderer, e, this.sim.time, (msg) => this.toast(msg, 4));
          break;
        case 'eliminated':
          playDown(this.sfx, this.renderer, e);
          if (e.id === p.id) this.playerDied(!!e.wolves);
          else if (e.wasAgent) this.toast(agentDownText(e.by === p.id), 2.2);
          else if (e.by === p.id) this.toast(innocentText(), 2.2);
          break;
        case 'dogDown':
          this.toast(playDogDown(this.sfx, this.renderer, e, p.id), 2.6);
          break;
        case 'penalty':
          if (e.id === p.id) setTimeout(() => this.toast(tr('Revealed +5 s', 'Rivelato +5 s'), 2.2), 900);
          break;
        case 'end':
          break;
      }
    }
  }

  /** La partita continua: da qui in poi si guarda. */
  private playerDied(wolves: boolean): void {
    const p = this.sim.player!;
    this.input.reset();
    this.input.watch(true);
    this.spectator.begin(p, () => this.renderer.sheep.position(p.id));
    this.markAgents();
    this.toast(wolves ? tr('The wolves got you!', 'Ti hanno preso i lupi!') : tr("You're out!", 'Sei stato eliminato!'), 3);
  }

  get watchingFreely(): boolean {
    return this.spectator.free;
  }

  /** Da eliminato: salta ai risultati senza aspettare la fine. */
  stopWatching(): void {
    if (!this.spectator.active || this.finished || this.skipping) return;
    this.skipping = true;
    this.sfx.rain(0);
    this.sfx.rumble(false);
    this.toast(tr('Here come the results…', 'Ecco i risultati…'), 30);
  }

  private toast(msg: string, secs: number): void {
    this.hud.toast.textContent = msg;
    this.hud.toast.classList.add('on');
    this.toastUntil = this.wall + secs;
  }

  /** Tempo scaduto: fulmini o vulcano, anche quando restano solo agenti. */
  private get storming(): Deadline | null {
    return this.sim.time >= this.mode.duration - 1e-9 ? this.sim.deadline : null;
  }

  private updateHud(force: boolean): void {
    const sim = this.sim;
    const p = sim.player!;
    const a = p.agent!;
    paintHud(this.hud, this.input, {
      left: Math.max(0, this.mode.duration - sim.time),
      storm: this.storming,
      aiming: a.aimT > 0,
      ready: a.aimT >= this.cfg.agent.drawTime - 1e-6, alive: this.playing, dancing: p.dance > 0, grab: this.grabState, shear: this.shearState, caught: this.playing && p.toss > 0, freed: this.playing && !this.finished && p.heldBy >= 0 ? p.freed : null, tell: this.playing ? this.tell : null,
      onTarget: this.aimProbe.hitId !== null, queued: this.trigger.queued,
      watching: !this.playing, marked: !this.playing,
    }, force);
    if (this.toastUntil && this.wall > this.toastUntil) {
      this.hud.toast.classList.remove('on');
      this.toastUntil = 0;
    }
    if (this.showFps) this.hud.fps.textContent = `${this.fps.toFixed(0)} fps`;
    else if (this.hud.fps.textContent) this.hud.fps.textContent = '';
  }

  /** Com'è andata finora: a partita non finita risulta interrotta. */
  stats(version: string | null): MatchStats {
    return this.recorder.finish({
      source: 'solo', difficulty: this.difficulty, version, device: device.pc ? 'pc' : 'phone', fps: this.drawnTime > 0 ? this.drawn / this.drawnTime : null,
    });
  }

  private finish(result: MatchResult): void {
    if (this.finished) return;
    this.finished = true;
    this.onDecided?.();
    const p = this.sim.player!;
    const playerWon = !result.draw && result.winnerId === p.id;
    const summary: MatchSummary = {
      result, playerId: p.id, playerWon, draw: result.draw && p.alive, died: !p.alive,
      standings: this.agentRows().map(({ id, name, color, me, out, loot }) => ({
        name, color, you: me, alive: !out, left: false, loot, winner: id === result.winnerId,
      })),
      review: this.review.finish({
        won: playerWon, names: new Map(this.agentRows().map((r) => [r.id, r.name])), clue: p.alive ? topClue(this.bots, p.id) : this.clue,
      }),
      seed: this.seed, difficulty: this.difficulty, tape: this.taping.tape, film: this.film(result),
    };
    this.input.aimToggle = false;
    this.input.held = false;
    this.input.watch(true);
    if (this.skipping) this.hud.toast.classList.remove('on');
    const end = (): void => this.onEnd?.(summary);
    if (this.skipping) {
      // Ha chiesto i risultati: niente finale, e l'elenco cambia insieme alla classifica.
      this.syncStrip();
      end();
      return;
    }
    const best = summary.standings.find((s) => s.winner);
    if (!this.finale.begin(best ? { id: result.winnerId!, name: best.name, you: best.you } : null, end)) setTimeout(end, 1200);
  }

  /** Niente nomi: chi apre il link legge «Giocatore», e i bot hanno il nome nella sua lingua. */
  private film(result: MatchResult): Film | null {
    return this.filming.finish({
      source: 'solo', voices: deriveSeed(this.seed, 500), weather: deriveSeed(this.seed, 501),
      agents: this.agentRows().map(({ id, name, color, me, out, loot }) => ({
        sheep: id, name: '', ...(!me && { bot: BOT_NAMES.indexOf(name) }), color, left: false, alive: !out, winner: id === result.winnerId, loot,
      })),
    });
  }

  forcePanic(kind: PanicKind, faint = false): void {
    if (kind === 'bark' && !this.sim.dog.alive) return;
    const ev = this.sim.triggerPanic(kind, undefined, undefined, null, faint);
    this.heardPanic(ev);
  }

  /** Uno spavento nato fuori dal passo della simulazione: lì gli eventi non arrivano. */
  private heardPanic(ev: PanicEvent): void {
    this.suspicion.onPanic(ev.kind, ev.x, ev.z, this.sim.time, ev.faint);
    playPanic(this.sfx, this.renderer, this.hints, ev);
  }

  /** Prova: il tempo scade adesso, con i fulmini o con il vulcano. */
  forceDeadline(kind: Deadline): void {
    if (this.storming) return;
    this.sim.deadline = kind;
    this.mode.duration = this.sim.time;
  }

  debugInfo(): string {
    const sim = this.sim;
    const lines = [`seed ${this.seed}`, `t ${sim.time.toFixed(1)}  ${tr('next event', 'prossimo evento')} ${Math.max(0, sim.nextEventAt - sim.time).toFixed(0)} s`];
    if (sim.panic && sim.time < sim.panic.end) lines.push(`${tr('panic', 'panico')}: ${sim.panic.kind}`);
    for (const b of this.bots) {
      const s = sim.sheep[b.id];
      lines.push(`bot ${b.id}${s.alive ? '' : ' ✝'} ${tr('shots', 'colpi')} ${s.agent!.shotsFired} kill ${s.agent!.kills} ${tr('suspects you', 'sosp.te')} ${b.suspicionOf(sim.playerId).toFixed(0)}`);
    }
    return lines.join('\n');
  }
}

import type { Sfx } from '../audio/sfx';
import { BotBrain } from '../bots/botBrain';
import { cloneConfig, type Config, type Difficulty } from '../config';
import type { Input } from '../input/input';
import type { GameRenderer } from '../render/renderer';
import { isJumping } from '../sim/jump';
import { clamp, yawOf } from '../sim/math';
import { ClassicMode } from '../sim/modes/classic';
import { Rng, deriveSeed } from '../sim/rng';
import { Simulation } from '../sim/simulation';
import type { Command, MatchResult, PanicKind, SimEvent } from '../sim/types';
import { Coach } from './coach';
import { HeadLook } from './headLook';
import { fmtTime, paintHud, playLanding, playPanic, type Hud } from './hud';

export interface MatchSummary {
  result: MatchResult;
  playerId: number;
  playerWon: boolean;
  draw: boolean;
  survived: number;
  kills: number;
  innocent: number;
  shotsUsed: number;
  aims: number;
  mistakes: string[];
  opinion: ReturnType<Coach['botOpinions']>;
  killerWasAgent: boolean;
  seed: number;
  difficulty: Difficulty;
}

/** Una partita: collega simulazione, bot, input, rendering, audio e HUD. */
export class Match {
  readonly sim: Simulation;
  readonly bots: BotBrain[];
  readonly coach: Coach;
  readonly cfg: Config;
  private readonly head: HeadLook;
  private acc = 0;
  paused = false;
  finished = false;
  private toastUntil = 0;
  private wall = 0;
  private aimProbe: { x: number; z: number; sheepId: number | null } = { x: 0, z: 0, sheepId: null };
  private fpsFrames = 0;
  private fpsTime = 0;
  fps = 0;
  showFps = false;
  private perfCheckDone = false;
  private perfSamples: number[] = [];
  onEnd: ((s: MatchSummary) => void) | null = null;
  onLowFps: (() => void) | null = null;

  constructor(
    readonly seed: number,
    readonly difficulty: Difficulty,
    private readonly renderer: GameRenderer,
    private readonly input: Input,
    private readonly sfx: Sfx,
    private readonly hud: Hud,
  ) {
    this.cfg = cloneConfig();
    this.head = new HeadLook(this.cfg);
    this.sim = new Simulation({
      seed,
      config: this.cfg,
      mode: new ClassicMode(this.cfg.sim.matchDuration, this.cfg.flock.botAgents),
    });
    const diff = this.cfg.bots.difficulty[difficulty];
    this.bots = this.sim.agentIds
      .filter((id) => id !== this.sim.playerId)
      .map((id, i) => new BotBrain(id, diff, new Rng(deriveSeed(seed, 1000 + i)), this.cfg, this.sim.world));
    this.coach = new Coach(this.sim);
    renderer.resetSheep(this.sim.sheep.length);
    const p = this.sim.player!;
    renderer.rig.yaw = p.yaw;
    renderer.rig.pitch = this.cfg.camera.pitch;
    this.updateHud(true);
  }

  private playerCommand(firstSub: boolean): Command {
    const p = this.sim.player!;
    const rig = this.renderer.rig;
    const mv = this.input.getMove();
    const fx = Math.sin(rig.yaw);
    const fz = Math.cos(rig.yaw);
    const rx = -fz;
    const rz = fx;
    const edges = firstSub ? this.input.consumeEdges() : { bleat: false, fire: false, jump: false };
    const shots = p.agent?.shots ?? 0;
    if (shots <= 0) this.input.aimToggle = false;
    const aiming = this.input.aiming && shots > 0 && !isJumping(p, this.cfg);
    const aimYaw = yawOf(this.aimProbe.x - p.x, this.aimProbe.z - p.z);
    const gaze = this.head.tick({
      bodyYaw: p.yaw, cameraYaw: rig.yaw, cameraPitch: rig.pitch, moving: Math.hypot(mv.x, mv.y) > 0.05, running: mv.run,
      grazing: this.input.grazeToggle,
    }, this.sim.dt);
    return {
      id: p.id,
      moveX: rx * mv.x + fx * mv.y,
      moveZ: rz * mv.x + fz * mv.y,
      run: mv.run,
      graze: this.input.grazeToggle,
      bleat: edges.bleat,
      jump: edges.jump,
      aim: aiming,
      fire: edges.fire && aiming,
      lookYaw: aiming ? aimYaw : gaze.yaw,
      lookPitch: aiming ? clamp((this.cfg.camera.pitch - rig.pitch) * 0.8, -0.5, 0.4) : gaze.pitch,
      aimYaw,
    };
  }

  frame(dt: number): void {
    this.wall += dt;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.fps = this.fpsFrames / this.fpsTime;
      if (!this.perfCheckDone && !this.paused) {
        this.perfSamples.push(this.fps);
        if (this.perfSamples.length >= 8) {
          this.perfCheckDone = true;
          const avg = this.perfSamples.slice(2).reduce((a, b) => a + b, 0) / (this.perfSamples.length - 2);
          if (avg < 40) this.onLowFps?.();
        }
      }
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    const look = this.input.consumeLook();
    const sens = this.cfg.camera.lookSensitivity * (this.input.aiming ? 0.55 : 1);
    if (!this.paused && !this.finished) {
      this.renderer.rig.look(look.dx * sens, look.dy * sens);
      this.head.cameraMoved(look.dx * sens, look.dy * sens);
      if (look.zoom) this.renderer.rig.zoom(look.zoom);
    }

    const p = this.sim.player!;
    if (!this.paused && !this.finished) {
      this.aimProbe = this.renderer.aimProbe(this.sim, p.id);
      this.acc += Math.min(dt, 0.25);
      let first = true;
      let steps = 0;
      while (this.acc >= this.sim.dt && steps < 5) {
        const cmds: Command[] = [this.playerCommand(first)];
        first = false;
        for (const b of this.bots) {
          if (!this.sim.sheep[b.id].alive) continue;
          cmds.push(b.think(this.sim.botView(b.id), this.sim.dt));
        }
        const events = this.sim.step(cmds);
        this.coach.tick();
        this.handleEvents(events);
        this.acc -= this.sim.dt;
        steps++;
        if (this.sim.result) {
          this.finish(this.sim.result);
          break;
        }
      }
      if (steps === 5) this.acc = 0;
    }

    const alpha = this.paused || this.finished ? 1 : clamp(this.acc / this.sim.dt, 0, 1);
    const aimingVisual = !!p.agent && p.agent.aimT > 0 && p.alive;
    this.renderer.render(this.sim, alpha, dt, p.id, aimingVisual, this.wall);
    this.sfx.setListener(p.x, p.z, this.renderer.rig.yaw);
    this.sfx.tick(this.wall);
    this.updateHud(false);
  }

  private handleEvents(events: SimEvent[]): void {
    const p = this.sim.player!;
    const fx = this.renderer.fx;
    for (const e of events) {
      switch (e.type) {
        case 'panic':
          this.coach.onPanic(this.sim.panic!);
          playPanic(this.sfx, this.renderer, e.kind, e.x, e.z, e.fromAgent);
          break;
        case 'bleat':
          this.sfx.bleat(e.x, e.z, e.id * 7 + 3);
          break;
        case 'jump':
          this.sfx.jump(e.x, e.z);
          break;
        case 'land':
          playLanding(this.sfx, this.renderer, e.x, e.z, e.roll);
          break;
        case 'draw': {
          const s = this.sim.sheep[e.id];
          this.sfx.draw(s.x, s.z);
          fx.woolPuff(s.x, s.z, 6, 1.1, 0.4);
          if (e.id === p.id) this.coach.onDraw();
          break;
        }
        case 'shot': {
          fx.shot(e.x, e.z, e.tx, e.tz);
          this.sfx.shot(e.x, e.z);
          const d = Math.hypot(e.x - p.x, e.z - p.z);
          this.renderer.rig.addShake(Math.max(0, 0.35 - d * 0.015));
          break;
        }
        case 'eliminated':
          fx.woolPuff(e.x, e.z, 26, 0.9, 1.2);
          this.sfx.poof(e.x, e.z);
          if (e.id === p.id) this.toast('Sei stato eliminato!', 3);
          else if (e.wasAgent) this.toast(e.by === p.id ? 'Agente eliminato!' : 'Un agente è caduto!', 2.2);
          else if (e.by === p.id) this.toast('Era una pecora vera!', 2.2);
          break;
        case 'penalty':
          if (e.id === p.id) setTimeout(() => this.toast('−1 colpo extra · rivelato +5 s', 2.2), 900);
          break;
        case 'end':
          break;
      }
    }
  }

  private toast(msg: string, secs: number): void {
    this.hud.toast.textContent = msg;
    this.hud.toast.classList.add('on');
    this.toastUntil = this.wall + secs;
  }

  private updateHud(force: boolean): void {
    const sim = this.sim;
    const p = sim.player!;
    const a = p.agent!;
    paintHud(this.hud, this.input, {
      left: Math.max(0, sim.mode.duration - sim.time), agents: sim.aliveAgents().length, shots: a.shots,
      totalShots: this.cfg.agent.shots, revealed: sim.isRevealed(p), aiming: a.aimT > 0,
      ready: a.aimT >= this.cfg.agent.drawTime - 1e-6, alive: p.alive, onTarget: this.aimProbe.sheepId !== null,
    }, force);
    if (this.toastUntil && this.wall > this.toastUntil) {
      this.hud.toast.classList.remove('on');
      this.toastUntil = 0;
    }
    if (this.showFps) this.hud.fps.textContent = `${this.fps.toFixed(0)} fps`;
    else if (this.hud.fps.textContent) this.hud.fps.textContent = '';
  }

  private finish(result: MatchResult): void {
    if (this.finished) return;
    this.finished = true;
    this.coach.finish();
    const p = this.sim.player!;
    const a = p.agent!;
    const playerWon = !result.draw && result.winnerId === p.id;
    const mistakes = this.coach.mistakes.map((m) => `${fmtTime(m.at)} — ${m.text}`);
    if (a.innocentHits > 0) mistakes.unshift(`Hai colpito ${a.innocentHits} pecor${a.innocentHits > 1 ? 'e' : 'a'} innocent${a.innocentHits > 1 ? 'i' : 'e'}`);
    if (this.coach.aims > 0) mistakes.unshift(`Hai estratto la pistola ${this.coach.aims} volt${this.coach.aims > 1 ? 'e' : 'a'} (ogni volta eri visibile)`);
    const killer = p.alive ? null : this.sim.sheep[p.killedBy];
    const summary: MatchSummary = {
      result, playerId: p.id, playerWon, draw: result.draw,
      survived: p.alive ? result.endedAt : p.deathTime,
      kills: a.kills, innocent: a.innocentHits, shotsUsed: a.shotsFired, aims: this.coach.aims,
      mistakes, opinion: this.coach.botOpinions(this.bots), killerWasAgent: !!killer?.agent,
      seed: this.seed, difficulty: this.difficulty,
    };
    this.input.aimToggle = false;
    setTimeout(() => this.onEnd?.(summary), p.alive ? 1200 : 2200);
  }

  forcePanic(kind: PanicKind): void {
    this.sim.triggerPanic(kind);
    this.coach.onPanic(this.sim.panic!);
    playPanic(this.sfx, this.renderer, kind, this.sim.panic!.x, this.sim.panic!.z, null);
  }

  debugInfo(): string {
    const sim = this.sim;
    const lines = [`seed ${this.seed}`, `t ${sim.time.toFixed(1)}  prossimo evento ${Math.max(0, sim.nextEventAt - sim.time).toFixed(0)} s`];
    if (sim.panic && sim.time < sim.panic.end) lines.push(`panico: ${sim.panic.kind}`);
    for (const b of this.bots) {
      const s = sim.sheep[b.id];
      lines.push(`bot ${b.id}${s.alive ? '' : ' ✝'} colpi ${s.agent!.shots} kill ${s.agent!.kills} sosp.te ${b.suspicionOf(sim.playerId).toFixed(0)}`);
    }
    return lines.join('\n');
  }
}

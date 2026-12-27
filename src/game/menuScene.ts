import type { GameRenderer } from '../render/renderer';
import type { GameMode } from '../sim/modes/gameMode';
import { randomSeed } from '../sim/rng';
import { Simulation } from '../sim/simulation';

const FLOCK_ONLY: GameMode = { id: 'demo', name: 'Demo', duration: 1e9, assignRoles: () => undefined, evaluate: () => null };

/** Dove sta l'agente e da che parte guarda: la mappa è fissa, e da qui si vede il gregge senza tronchi in mezzo. */
const HERO = { id: 0, x: -6, z: 10, yaw: 0.35 };
/** Telecamera: distanza dall'agente e altezza (m), ampiezza (m) e durata (s) dell'ondeggiare. */
const CAMERA = { distance: 3.7, height: 1.25, sway: 0.22, period: 14 };
/** Quanto a destra del centro sta l'agente, in parti di mezzo schermo: a sinistra ci sono titolo e pulsanti. */
const ASIDE = 0.5;
/** Mezzo campo visivo verticale (60°) della telecamera libera. */
const HALF_FOV = Math.tan(Math.PI / 6);

/** Sfondo del menu: il gregge al pascolo e, davanti, un agente con gli occhiali che guarda chi arriva. */
export class MenuScene {
  sim = MenuScene.flock();
  private acc = 0;
  private t = 0;

  constructor(private readonly renderer: GameRenderer) {}

  private static flock(): Simulation {
    const sim = new Simulation({ seed: randomSeed(), mode: FLOCK_ONLY });
    sim.makeAgent(HERO.id, 'player');
    sim.sheep[HERO.id].agent!.revealedUntil = Infinity;
    return sim;
  }

  reset(): void {
    this.sim = MenuScene.flock();
    this.acc = 0;
    this.renderer.resetMatch(this.sim.sheep.length, this.sim.world);
  }

  frame(dt: number, wall: number): void {
    const { sim, renderer } = this;
    this.t += dt;
    this.acc += Math.min(dt, 0.25);
    while (this.acc >= sim.dt) {
      sim.step([]);
      this.acc -= sim.dt;
    }
    this.pose();

    const { x, z, yaw } = HERO;
    const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
    const { width, height } = renderer.renderer.domElement;
    const aside = CAMERA.distance * HALF_FOV * (width / Math.max(1, height)) * ASIDE + Math.sin((this.t / CAMERA.period) * Math.PI * 2) * CAMERA.sway;
    // Telecamera di fronte all'agente e spostata di lato, senza ruotare: lui resta a destra.
    const cx = x + fx * CAMERA.distance - fz * aside;
    const cz = z + fz * CAMERA.distance + fx * aside;
    // Chi passa davanti all'obiettivo coprirebbe tutto.
    renderer.sheep.unseen = new Set(sim.sheep.filter((s) => s.id !== HERO.id && (s.x - cx) * -fx + (s.z - cz) * -fz < CAMERA.distance + 0.4).map((s) => s.id));
    renderer.renderFree(sim, this.acc / sim.dt, dt, wall, cx, CAMERA.height, cz, cx - fx, CAMERA.height - 0.04, cz - fz, CAMERA.distance);
    renderer.sheep.unseen = new Set();
  }

  /** L'agente resta al suo posto qualunque cosa faccia il gregge, e ogni tanto si guarda attorno. */
  private pose(): void {
    const s = this.sim.sheep[HERO.id];
    const look = Math.sin(this.t * 0.5) * Math.sin(this.t * 0.23);
    Object.assign(s, {
      x: HERO.x, z: HERO.z, px: HERO.x, pz: HERO.z, vx: 0, vz: 0, yaw: HERO.yaw, pyaw: HERO.yaw,
      headYaw: look * 0.45, headPitch: 0, grazing: false,
    });
  }
}

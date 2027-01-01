import type { Config } from '../config';
import type { CameraRig } from '../render/cameraRig';
import type { SheepView } from '../render/sheepRenderer';
import { clamp, lerp } from '../sim/math';

/** Fin dove la vista segue chi viene trascinato via dai lupi (m oltre il recinto). */
const CHASE = 5;

/**
 * Chi è stato eliminato (o è arrivato tardi) guarda la partita. Prima resta
 * sul proprio corpo, poi la telecamera si alza e segue il gregge; con il
 * joystick la si porta dove si vuole.
 */
export class Spectator {
  x = 0;
  z = 0;
  distance: number;
  active = false;
  private far: number;
  /** Secondi ancora da passare sul proprio corpo. */
  private hold = 0;
  /** Segue il gregge da sola finché non si tocca il joystick. */
  private auto = true;
  private spin = true;
  /** Quanto oltre il recinto può ancora stare (m). */
  private outside = 0;
  /** In un film: la pecora da seguire invece del gregge, finché non si tocca il joystick. */
  follow: number | null = null;
  private where: (() => { x: number; z: number }) | null = null;

  constructor(private readonly cfg: Config, private readonly rig: CameraRig) {
    this.distance = rig.distance;
    this.far = cfg.spectator.distance;
  }

  /** Finito il tempo sul proprio corpo, si guarda dove si vuole. */
  get free(): boolean {
    return this.active && this.hold <= 0;
  }

  /**
   * Inizia dal corpo in (x, z), oppure dal gregge se non si ha una pecora. `where` dice dove si vede
   * il corpo adesso: il colpo lo fa volare via.
   */
  begin(body: { x: number; z: number } | null, where?: () => { x: number; z: number }): void {
    if (this.active) return;
    this.where = where ?? null;
    this.active = true;
    this.x = body?.x ?? 0;
    this.z = body?.z ?? 0;
    this.hold = body ? this.cfg.spectator.bodyTime : 0;
    this.distance = body ? this.rig.distance : this.far;
    if (!body) this.rig.pitch = this.cfg.spectator.pitch;
  }

  /** Continua da dove guardava un altro, senza stacchi. */
  resume(o: Spectator): void {
    Object.assign(this, { x: o.x, z: o.z, distance: o.distance, active: o.active, far: o.far, auto: o.auto, spin: o.spin });
  }

  /** Comincia a guardare da vicino la pecora `id`, che sta in `at`. Se la vista l'ha già spostata qualcuno, resta dov'è. */
  cut(id: number, at: { x: number; z: number }): void {
    this.follow = id;
    if (this.auto) Object.assign(this, { x: at.x, z: at.z });
  }

  /** Quanto stare vicino (m). */
  frame(distance: number): void {
    this.far = this.distance = distance;
  }

  tick(
    dt: number, sheep: readonly SheepView[], move: { x: number; y: number; run: boolean },
    look: { dx: number; dy: number; zoom: number },
  ): void {
    const c = this.cfg.spectator;
    const rig = this.rig;
    if (look.dx || look.dy) {
      rig.look(look.dx, look.dy);
      this.spin = false;
    }
    if (look.zoom) this.far = clamp(this.far + look.zoom * 1.5, c.minDistance, c.maxDistance);
    if (this.hold > 0) {
      this.hold -= dt;
      const at = this.where?.();
      if (at) {
        // Dietro ai lupi non si va fino in fondo: spariscono nell'erba alta.
        const { halfWidth: w, halfDepth: d } = this.cfg.world;
        this.x = clamp(at.x, -w - CHASE, w + CHASE);
        this.z = clamp(at.z, -d - CHASE, d + CHASE);
        this.outside = Math.max(0, Math.abs(this.x) - w, Math.abs(this.z) - d);
      }
      // Un mezzo giro lento, per vedersi a zampe all'aria anche di fianco.
      if (this.spin) rig.yaw += dt * 0.4;
      return;
    }
    const k = 1 - Math.exp(-dt * 1.6);
    this.distance = lerp(this.distance, this.far, look.zoom ? 1 : k);
    if (this.spin) {
      rig.pitch = lerp(rig.pitch, c.pitch, k);
      rig.yaw += dt * 0.04;
    }
    if (move.x || move.y) {
      this.auto = false;
      const v = c.speed * (move.run ? 1.8 : 1) * dt;
      const fx = Math.sin(rig.yaw);
      const fz = Math.cos(rig.yaw);
      this.x += (-fz * move.x + fx * move.y) * v;
      this.z += (fx * move.x + fz * move.y) * v;
    } else if (this.auto && this.follow !== null) {
      const s = sheep[this.follow];
      this.x = lerp(this.x, s.x, k);
      this.z = lerp(this.z, s.z, k);
    } else if (this.auto) {
      let cx = 0;
      let cz = 0;
      let n = 0;
      for (const s of sheep) {
        if (!s.alive) continue;
        cx += s.x;
        cz += s.z;
        n++;
      }
      if (n) {
        this.x = lerp(this.x, cx / n, k);
        this.z = lerp(this.z, cz / n, k);
      }
    }
    // Chi l'hanno preso i lupi comincia da fuori: rientra con calma, senza uno stacco.
    const { halfWidth, halfDepth } = this.cfg.world;
    const back = Math.max(0, this.outside - dt * 9);
    this.outside = back;
    this.x = clamp(this.x, -halfWidth - back, halfWidth + back);
    this.z = clamp(this.z, -halfDepth - back, halfDepth + back);
  }
}

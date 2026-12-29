import * as THREE from 'three';
import type { Config } from '../config';
import { clamp, lerp } from '../sim/math';

/** Sotto questa altezza un oggetto si scavalca con lo sguardo (m). */
const LOW = 2.8;
const MAX_LIFTED = 1.25;
const EYE_HEIGHT = 1.25;

/**
 * Telecamera in terza persona alle spalle: orbita libera, distanza regolabile,
 * spalla destra in mira e collisione con gli oggetti.
 */
export class CameraRig {
  yaw = 0;
  pitch: number;
  distance: number;
  private curDist: number;
  private aimBlend = 0;
  /**
   * Con il mouse si punta anche a pistola nascosta: la telecamera sta sempre sulla spalla,
   * così la propria pecora non copre il mirino ed estraendo il punto mirato non si sposta.
   */
  overShoulder = false;
  /** Porta in braccio una pecora: di lato e più in alto, o quella coprirebbe dove si lancia. */
  carrying = false;
  /** Altezza da terra di chi è in braccio a un altro o in volo (m): la telecamera sale con lui. */
  rise = 0;
  private raised = 0;
  private loaded = 0;
  /** 0 alle spalle, 1 sulla spalla destra. */
  private side = 0;
  private readonly ray = new THREE.Ray();
  private readonly hit = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly desired = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private shake = 0;
  /** Rinculo del proprio sparo: la telecamera arretra lungo la linea del mirino, che così non si sposta (m). */
  private back = 0;
  /** Quanto la telecamera si alza per guardare oltre un oggetto basso alle spalle. */
  private lift = 0;

  constructor(readonly camera: THREE.PerspectiveCamera, private readonly cfg: Config['camera']) {
    this.pitch = cfg.pitch;
    this.distance = cfg.distance;
    this.curDist = cfg.distance;
  }

  look(dx: number, dy: number): void {
    this.yaw -= dx;
    this.pitch = clamp(this.pitch + dy, this.cfg.minPitch, this.cfg.maxPitch);
  }

  zoom(delta: number): void {
    this.distance = clamp(this.distance + delta, this.cfg.minDistance, this.cfg.maxDistance);
  }

  addShake(a: number): void {
    this.shake = Math.max(this.shake, a);
  }

  recoil(a: number): void {
    this.back = a;
  }

  /** Stacco: alla prossima inquadratura si è già al proprio posto, senza movimenti. */
  cut(): void {
    this.snap = true;
  }

  private snap = false;

  /** Lo stacco è alla prossima inquadratura. */
  get cutting(): boolean {
    return this.snap;
  }

  update(px: number, pz: number, aiming: boolean, colliders: THREE.Box3[], dt: number, distance?: number): void {
    const snap = this.snap;
    this.snap = false;
    this.aimBlend = lerp(this.aimBlend, aiming ? 1 : 0, snap ? 1 : Math.min(1, dt * 10));
    // Chi guarda la partita (distanza propria) resta centrato.
    const mine = distance === undefined;
    const beside = aiming || ((this.overShoulder || this.carrying) && mine);
    this.raised = lerp(this.raised, mine ? this.rise : 0, snap ? 1 : Math.min(1, dt * 8));
    this.loaded = lerp(this.loaded, mine && this.carrying ? 1 : 0, snap ? 1 : Math.min(1, dt * 6));
    this.side = lerp(this.side, beside ? 1 : 0, snap ? 1 : Math.min(1, dt * 10));
    const dist = lerp(distance ?? this.distance, this.cfg.aimDistance, this.aimBlend) + this.loaded * 2.2;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    this.right.set(-fz, 0, fx);
    this.target.set(px, EYE_HEIGHT + this.side * 0.35 + this.raised + this.loaded, pz).addScaledVector(this.right, this.cfg.aimShoulder * this.side);
    const point = (pitch: number) => {
      const cp = Math.cos(pitch);
      this.dir.set(-fx * cp, Math.sin(pitch), -fz * cp).normalize();
      this.ray.set(this.target, this.dir);
    };
    const blockedByLow = () => colliders.some((b) => b.max.y < LOW && this.ray.intersectBox(b, this.hit) && this.hit.distanceTo(this.target) < dist);

    // Oggetto basso alle spalle (balla, catasta, trattore): si guarda da sopra invece di avvicinarsi.
    // Non con il mouse: la visuale deve andare dove la si porta, o il mirino mente.
    let lift = 0;
    point(this.pitch);
    while (!beside && this.pitch + lift < MAX_LIFTED && blockedByLow()) {
      lift += 0.06;
      point(this.pitch + lift);
    }
    this.lift = lerp(this.lift, lift, snap ? 1 : Math.min(1, dt * 8));
    point(this.pitch + this.lift);

    // Collisione: accorcia il braccio se un oggetto è in mezzo.
    let allowed = dist;
    for (const b of colliders) {
      // Mentre si alza, gli oggetti bassi si lasciano attraversare per un attimo.
      if (b.max.y < LOW && lift > this.lift + 0.02) continue;
      if (this.ray.intersectBox(b, this.hit)) {
        const d = this.hit.distanceTo(this.target);
        if (d < allowed) allowed = Math.max(0.6, d - 0.3);
      }
    }
    // Non scendere sotto il terreno.
    if (this.dir.y < 0) allowed = Math.min(allowed, (this.target.y - 0.25) / -this.dir.y);
    this.curDist = snap || allowed < this.curDist ? allowed : lerp(this.curDist, allowed, Math.min(1, dt * 3));
    this.desired.copy(this.target).addScaledVector(this.dir, this.curDist);
    this.camera.position.copy(this.desired);
    if (dt > 0 && this.back > 0.001) {
      this.camera.position.addScaledVector(this.dir, this.back);
      this.back *= Math.exp(-dt * 11);
    }
    // Con dt = 0 si prende solo la mira: niente scossone.
    if (dt > 0 && this.shake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake *= Math.exp(-dt * 8);
    }
    this.camera.lookAt(this.target.x - this.dir.x * 10, this.target.y - this.dir.y * 10, this.target.z - this.dir.z * 10);
    const fov = lerp(60, 48, this.aimBlend);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}

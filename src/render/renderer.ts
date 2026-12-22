import * as THREE from 'three';
import type { Config } from '../config';
import { yawOf } from '../sim/math';
import { traceShot } from '../sim/shot';
import type { World } from '../sim/world';
import { CameraRig } from './cameraRig';
import { buildEnvironment, type Environment } from './environment';
import { Fx } from './fx';
import { SheepRenderer, type SimView } from './sheepRenderer';

/** Cosa c'è sotto il mirino e chi verrebbe colpito sparando adesso. */
export interface AimProbe {
  x: number;
  z: number;
  /** La pecora sotto il mirino. */
  sheepId: number | null;
  /** Quella che il colpo prenderebbe davvero: può essercene un'altra in mezzo. */
  hitId: number | null;
}

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  readonly fx = new Fx();
  private readonly hemi: THREE.HemisphereLight;
  env: Environment;
  sheep: SheepRenderer;
  private pixelRatio: number;
  private readonly raycaster = new THREE.Raycaster();
  private readonly sphere = new THREE.Sphere();
  private readonly tmpV = new THREE.Vector3();
  private readonly ndc = new THREE.Vector2(0, 0);

  constructor(canvas: HTMLCanvasElement, private readonly world: World, private readonly cfg: Config, sheepCount: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: window.devicePixelRatio < 2, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, cfg.render.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const sky = 0xf6c98a;
    this.scene.background = new THREE.Color(0x9cc9e8);
    this.scene.fog = new THREE.Fog(0xcfe0e6, 70, 230);
    this.addSky(sky);

    const hemi = new THREE.HemisphereLight(0xfff1d6, 0x6b8f3a, 1.15);
    this.hemi = hemi;
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffd9a0, 1.6);
    sun.position.set(-40, 60, 30);
    this.scene.add(sun);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.15));

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 600);
    this.rig = new CameraRig(this.camera, cfg.camera);

    this.env = buildEnvironment(world);
    this.scene.add(this.env.root);
    this.sheep = new SheepRenderer(sheepCount);
    this.scene.add(this.sheep.group);
    this.scene.add(this.fx.group);
    this.resize();
  }

  /** Ricostruisce le pecore per una nuova partita (l'ambiente resta). */
  resetSheep(count: number): void {
    this.scene.remove(this.sheep.group);
    const show = this.sheep.showAgents;
    this.sheep.dispose();
    this.sheep = new SheepRenderer(count);
    this.sheep.showAgents = show;
    this.scene.add(this.sheep.group);
  }

  private addSky(horizon: number): void {
    const geo = new THREE.SphereGeometry(400, 16, 10);
    const pos = geo.getAttribute('position');
    const cols = new Float32Array(pos.count * 3);
    const top = new THREE.Color(0x6fb2e6);
    const hor = new THREE.Color(horizon);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 400;
      c.copy(hor).lerp(top, Math.min(1, Math.max(0, y * 2.2)));
      cols.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    mesh.renderOrder = -10;
    this.scene.add(mesh);
  }

  /** Lampo del tuono. */
  flash(): void {
    this.flashT = 1;
  }

  private flashT = 0;

  setLowQuality(low: boolean): void {
    this.pixelRatio = low ? this.cfg.render.lowPixelRatio : Math.min(window.devicePixelRatio || 1, this.cfg.render.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(sim: SimView, alpha: number, dt: number, playerId: number, aiming: boolean, wallTime: number): void {
    this.sheep.update(sim, alpha, dt, -1, this.camera);
    const p = this.sheep.position(playerId);
    this.rig.update(p.x, p.z, aiming, this.env.cameraColliders, dt);
    this.draw(dt, wallTime, p.x, p.z);
  }

  /** Come render, ma guarda un punto qualsiasi del pascolo invece della propria pecora. */
  renderWatch(sim: SimView, alpha: number, dt: number, wallTime: number, at: { x: number; z: number; distance: number }): void {
    this.sheep.update(sim, alpha, dt, -1, this.camera);
    // Il punto guardato può finire dentro un oggetto: quello non deve accorciare la telecamera.
    const colliders = this.env.cameraColliders.filter((b) => at.x < b.min.x || at.x > b.max.x || at.z < b.min.z || at.z > b.max.z);
    this.rig.update(at.x, at.z, false, colliders, dt, at.distance);
    this.draw(dt, wallTime, at.x, at.z);
  }

  private draw(dt: number, wallTime: number, x: number, z: number): void {
    this.env.update(wallTime, this.camera.position, x, z);
    this.fx.update(dt);
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt * 2.5);
      const k = this.flashT > 0.6 || (this.flashT > 0.25 && this.flashT < 0.4) ? this.flashT : 0;
      this.hemi.intensity = 1.15 + k * 2.5;
    } else this.hemi.intensity = 1.15;
    this.renderer.render(this.scene, this.camera);
  }

  /** Rendering con telecamera libera (sfondo del menu). */
  renderFree(sim: SimView, alpha: number, dt: number, wallTime: number, cx: number, cy: number, cz: number, tx: number, ty: number, tz: number): void {
    this.sheep.update(sim, alpha, dt, -1, this.camera);
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(tx, ty, tz);
    if (this.camera.fov !== 60) {
      this.camera.fov = 60;
      this.camera.updateProjectionMatrix();
    }
    this.env.update(wallTime, null, 0, 0);
    this.fx.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Raggio dal centro dello schermo: restituisce il punto mirato, l'eventuale
   * pecora sotto il mirino (escluso il giocatore) e quella che verrebbe colpita:
   * la telecamera guarda dall'alto, il colpo parte dalla propria pecora. Una pecora
   * coperta da un ostacolo non viene segnalata: il mirino non deve tradirla.
   */
  aimProbe(sim: SimView, selfId: number): AimProbe {
    const at = this.aimPoint(sim, selfId);
    const me = sim.sheep[selfId];
    const { hitId } = traceShot(me, yawOf(at.x - me.x, at.z - me.z), sim.sheep, this.world, sim.cfg);
    return { ...at, hitId };
  }

  private aimPoint(sim: SimView, selfId: number): Omit<AimProbe, 'hitId'> {
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const ray = this.raycaster.ray;
    let best = Infinity;
    let bestId: number | null = null;
    const { x: mx, z: mz } = this.sheep.position(selfId);
    for (const s of sim.sheep) {
      if (s.id === selfId || !s.alive) continue;
      const p = this.sheep.position(s.id);
      this.sphere.center.set(p.x, 0.8, p.z);
      this.sphere.radius = 0.62;
      if (ray.intersectSphere(this.sphere, this.tmpV)) {
        const d = this.tmpV.distanceTo(ray.origin);
        const seen = this.world.rayBlock(mx, mz, p.x, p.z) > 0.999;
        if (seen && d < best && d < sim.cfg.agent.range + 6) {
          best = d;
          bestId = s.id;
        }
      }
    }
    if (bestId !== null) {
      const p = this.sheep.position(bestId);
      return { x: p.x, z: p.z, sheepId: bestId };
    }
    // Nessuna pecora: punto a terra o lontano lungo il raggio.
    const far = ray.origin.clone().addScaledVector(ray.direction, 40);
    if (ray.direction.y < -0.01) {
      const t = (0.8 - ray.origin.y) / ray.direction.y;
      if (t > 0 && t < 40) {
        const g = ray.origin.clone().addScaledVector(ray.direction, t);
        return { x: g.x, z: g.z, sheepId: null };
      }
    }
    return { x: far.x, z: far.z, sheepId: null };
  }
}

import * as THREE from 'three';
import type { Config } from '../config';
import { clamp, lerp, yawOf } from '../sim/math';
import { traceShot } from '../sim/shot';
import type { SimEvent } from '../sim/types';
import { MUZZLE, type World } from '../sim/world';
import { CameraRig } from './cameraRig';
import { buildEnvironment, type Environment } from './environment';
import { Fx, type ShardStyle } from './fx';
import { liveryColor } from './props';
import { SheepRenderer, type SimView } from './sheepRenderer';

const WOOD: ShardStyle = { colors: [0xa8703f, 0x8b5a34, 0xe3c08d], size: [0.5, 0.06, 0.12] };
const HAY: ShardStyle = { colors: [0xe2c25a, 0xcfa944, 0xf0da8a], size: [0.4, 0.05, 0.07], gravity: 6 };
const LEAVES: ShardStyle = { colors: [0x5c9a3a, 0x37783f, 0x6aa843], size: [0.26, 0.03, 0.2], gravity: 3.5 };
const DUST = 0xdcc496;
const SMOKE = 0x5a5550;
/** Di lato una pecora è più lunga che larga: anche muso e coda contano come bersaglio (m). */
const AIM_RADIUS = 0.75;
/** Quanto lontano dal centro di una pecora può passare il colpo (m). */
const AIM_EDGE = 0.62;

/** Cosa c'è sotto il mirino e chi verrebbe colpito sparando adesso. */
export interface AimProbe {
  x: number;
  z: number;
  /** La pecora sotto il mirino. */
  sheepId: number | null;
  /** Quella che il colpo prenderebbe davvero: può essercene un'altra in mezzo. */
  hitId: number | null;
  /** Un oggetto vicino ferma il colpo prima del punto mirato. */
  blocked: boolean;
  /** Di quanto sale il colpo per ogni metro. */
  slope: number;
}

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rig: CameraRig;
  readonly fx = new Fx();
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  env: Environment;
  sheep: SheepRenderer;
  private pixelRatio: number;
  private readonly raycaster = new THREE.Raycaster();
  private readonly sphere = new THREE.Sphere();
  private readonly tmpV = new THREE.Vector3();
  /** Dove sta il mirino nell'immagine: (0, 0) è il centro. */
  private readonly ndc = new THREE.Vector2(0, 0);
  /** Il mirino disegnato sullo schermo: la mira parte da qui. */
  sight: HTMLElement | null = null;

  constructor(canvas: HTMLCanvasElement, private world: World, private readonly cfg: Config, sheepCount: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: window.devicePixelRatio < 2, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, cfg.render.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const sky = 0xf6c98a;
    this.scene.background = new THREE.Color(0x9cc9e8);
    this.scene.fog = new THREE.Fog(this.fogClear.getHex(), 70, 230);
    this.addSky(sky);

    const hemi = new THREE.HemisphereLight(0xfff1d6, 0x6b8f3a, 1.15);
    this.hemi = hemi;
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffd9a0, 1.6);
    sun.position.set(-40, 60, 30);
    this.sun = sun;
    this.scene.add(sun);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.15));

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 600);
    this.rig = new CameraRig(this.camera, cfg.camera);

    this.env = buildEnvironment(world);
    this.scene.add(this.env.root);
    this.sheep = new SheepRenderer(sheepCount);
    this.scene.add(this.sheep.group);
    this.scene.add(this.fx.group);
    this.env.breakables.onLand = (x, z, x2, z2, scale) => {
      const n = Math.round(Math.hypot(x2 - x, z2 - z) / 1.2) + 1;
      for (let i = 0; i <= n; i++) this.fx.burst(lerp(x, x2, i / n), 0.8, lerp(z, z2, i / n), 6, LEAVES, 1.1);
      this.fx.woolPuff(x2, z2, 8, 0.4, 0.9, DUST);
      this.rig.addShake(0.05 * scale);
    };
    this.resize();
  }

  /** Nuova partita: pecore nuove e pascolo com'è in `world`, danni compresi. */
  resetMatch(count: number, world: World): void {
    this.world = world;
    this.stormy = false;
    this.env.breakables.reset(world);
    this.scene.remove(this.sheep.group);
    const show = this.sheep.showAgents;
    this.sheep.dispose();
    this.sheep = new SheepRenderer(count);
    this.sheep.showAgents = show;
    this.scene.add(this.sheep.group);
  }

  /** Un colpo ha raggiunto un oggetto: `world` ne conosce già i danni. */
  damage(e: Extract<SimEvent, { type: 'damage' }>): void {
    const p = this.world.props[e.prop];
    if (!p) return;
    const { breakables } = this.env;
    breakables.hit(p, e.dx, e.dz);
    const gone = this.world.stage(p) === 2;
    // Il punto colpito, appena fuori dall'oggetto; se crolla, il suo centro.
    const cx = p.box && gone ? (p.box.minX + p.box.maxX) / 2 : e.x - e.dx * 0.1;
    const cz = p.box && gone ? (p.box.minZ + p.box.maxZ) / 2 : e.z - e.dz * 0.1;
    const n = gone ? (p.box ? 34 : 14) : 9;
    const power = gone ? 1.3 : 0.8;
    const fx = this.fx;
    switch (p.kind) {
      case 'bale':
        fx.burst(cx, 0.9, cz, n, HAY, power, e.dx, e.dz);
        fx.woolPuff(cx, cz, gone ? 14 : 4, 0.8, power * 0.8, 0xe2c86a);
        break;
      case 'trailer':
        fx.burst(cx, 1, cz, n, WOOD, power, e.dx, e.dz);
        fx.burst(cx, 1.5, cz, n, HAY, power, e.dx, e.dz);
        break;
      case 'tractor':
        fx.burst(cx, 1, cz, n, { colors: [liveryColor(breakables.nth(p)), 0x33312f, 0x8c8c8c], size: [0.35, 0.05, 0.25] }, power * 1.1, e.dx, e.dz);
        fx.woolPuff(cx, cz, gone ? 18 : 5, 1.2, power * 0.8, SMOKE);
        break;
      case 'tree':
        fx.burst(e.x - e.dx * 0.1, e.y, e.z - e.dz * 0.1, n, WOOD, power, e.dx, e.dz);
        break;
      default:
        fx.burst(cx, e.y, cz, n, WOOD, power, e.dx, e.dz);
    }
  }

  /** I trattori distrutti fumano. */
  private smoke(dt: number): void {
    this.smokeT -= dt;
    if (this.smokeT > 0) return;
    this.smokeT = 0.35;
    for (const p of this.world.props) {
      if (p.kind !== 'tractor' || this.world.stage(p) < 2) continue;
      this.fx.smoke((p.box!.minX + p.box!.maxX) / 2, (p.box!.minZ + p.box!.maxZ) / 2, SMOKE);
    }
  }

  private smokeT = 0;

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
    this.sky = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
    const mesh = new THREE.Mesh(geo, this.sky);
    mesh.renderOrder = -10;
    this.scene.add(mesh);
  }

  /** Un fulmine cade in (x, z). La luce generale la dà il tuono, una volta per ondata: lampi troppo fitti danno fastidio. */
  lightning(x: number, z: number): void {
    this.fx.lightning(x, z);
    for (let i = 0; i < 5; i++) this.fx.smoke(x, z, SMOKE);
    if (Math.hypot(x - this.camera.position.x, z - this.camera.position.z) < 18) this.rig.addShake(0.08);
  }

  /** Cielo scuro mentre cadono i fulmini. */
  stormy = false;
  private gloom = 0;
  private sky!: THREE.MeshBasicMaterial;
  private readonly fogClear = new THREE.Color(0xcfe0e6);
  private readonly fogStorm = new THREE.Color(0x56616f);

  private updateSky(dt: number): void {
    const want = this.stormy ? 1 : 0;
    if (this.gloom === want) return;
    this.gloom = want > this.gloom ? Math.min(1, this.gloom + dt / 2) : Math.max(0, this.gloom - dt / 2);
    this.sky.color.setRGB(1, 1, 1).lerp(this.fogStorm, this.gloom);
    this.scene.fog!.color.copy(this.fogClear).lerp(this.fogStorm, this.gloom);
    this.sun.intensity = 1.6 - this.gloom * 1.1;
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

  /** Disegna alla misura a cui il canvas si vede davvero: il suo centro è il mirino. */
  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    if (!w || !h) return;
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
    this.updateSky(dt);
    this.env.update(wallTime, this.camera.position, x, z);
    this.env.breakables.update(dt);
    this.smoke(dt);
    this.fx.update(dt);
    const base = 1.15 - this.gloom * 0.35;
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt * 2.5);
      const k = this.flashT > 0.6 || (this.flashT > 0.25 && this.flashT < 0.4) ? this.flashT : 0;
      this.hemi.intensity = base + k * 2.5;
    } else this.hemi.intensity = base;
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
    this.updateSky(dt);
    this.env.update(wallTime, null, 0, 0);
    this.fx.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Raggio che passa per il mirino: restituisce il punto mirato, l'eventuale
   * pecora sotto il mirino (escluso il giocatore) e quella che verrebbe colpita:
   * la telecamera guarda dall'alto, il colpo parte dalla propria pecora. Una pecora
   * coperta da un ostacolo non viene segnalata: il mirino non deve tradirla.
   */
  aimProbe(sim: SimView, selfId: number): AimProbe {
    this.locateSight();
    const at = this.aimPoint(sim, selfId);
    const me = sim.sheep[selfId];
    const far = Math.max(0.5, Math.hypot(at.x - me.x, at.z - me.z));
    const slope = (at.y - MUZZLE) / far;
    const { hitId, dist } = traceShot(me, yawOf(at.x - me.x, at.z - me.z), sim.sheep, this.world, sim.cfg, slope);
    const blocked = hitId === null && dist < Math.min(sim.cfg.agent.range, far) - 0.8;
    return { x: at.x, z: at.z, sheepId: at.sheepId, hitId, blocked, slope };
  }

  /**
   * Misura dove il mirino appare davvero sopra l'immagine. Così il colpo arriva lì con
   * qualunque schermo, barra del browser, zoom o proporzione, senza dare per scontato che
   * mirino e centro dell'immagine coincidano.
   */
  private locateSight(): void {
    const mark = this.sight?.getBoundingClientRect();
    // Nascosto quando non si mira: vale l'ultima misura.
    if (!mark?.width) return;
    const view = this.renderer.domElement.getBoundingClientRect();
    if (!view.width || !view.height) return;
    this.ndc.set(
      ((mark.left + mark.width / 2 - view.left) / view.width) * 2 - 1,
      1 - ((mark.top + mark.height / 2 - view.top) / view.height) * 2,
    );
  }

  /** La prima cosa sotto il mirino: pecora, oggetto, erba, o un punto lontano se si guarda oltre tutto. */
  private aimPoint(sim: SimView, selfId: number): { x: number; y: number; z: number; sheepId: number | null } {
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const { origin: o, direction: d } = this.raycaster.ray;
    const flat = Math.max(1e-3, Math.hypot(d.x, d.z));
    const dx = d.x / flat;
    const dz = d.z / flat;
    const slope = d.y / flat;
    // Si parte dall'altezza della propria pecora: ciò che sta tra lei e la telecamera non conta.
    const me = this.sheep.position(selfId);
    const start = Math.max(0, (me.x - o.x) * dx + (me.z - o.z) * dz);
    // Guardando oltre tutto si mira a fondo gittata: è lì che il colpo finisce.
    let reach = start + this.world.shotHit(o.x + dx * start, o.z + dz * start, dx, dz, sim.cfg.agent.range, Math.max(0.01, o.y + slope * start), slope).dist;
    let sheepId: number | null = null;
    for (const s of sim.sheep) {
      if (s.id === selfId || !s.alive) continue;
      const p = this.sheep.position(s.id);
      this.sphere.center.set(p.x, 0.8, p.z);
      this.sphere.radius = AIM_RADIUS;
      if (!this.raycaster.ray.intersectSphere(this.sphere, this.tmpV)) continue;
      const near = Math.hypot(this.tmpV.x - o.x, this.tmpV.z - o.z);
      if (near >= reach || near < start - AIM_RADIUS || near - start > sim.cfg.agent.range) continue;
      if (this.world.rayBlock(me.x, me.z, p.x, p.z) <= 0.999) continue;
      reach = near;
      sheepId = s.id;
    }
    if (sheepId !== null) {
      // Il punto del corpo sotto il mirino, non il centro: da vicino si noterebbe. Mai troppo di lato, o la mancherebbe.
      const p = this.sheep.position(sheepId);
      const at = this.raycaster.ray.closestPointToPoint(this.tmpV.set(p.x, 0.8, p.z), new THREE.Vector3());
      const off = Math.hypot(at.x - p.x, at.z - p.z);
      const k = Math.min(1, AIM_EDGE / Math.max(off, 1e-6));
      return { x: p.x + (at.x - p.x) * k, y: clamp(at.y, 0.2, 1.3), z: p.z + (at.z - p.z) * k, sheepId };
    }
    return { x: o.x + dx * reach, y: o.y + slope * reach, z: o.z + dz * reach, sheepId };
  }
}

import * as THREE from 'three';
import type { Config } from '../config';
import { lerp, yawOf } from '../sim/math';
import { traceShot } from '../sim/shot';
import type { SimEvent } from '../sim/types';
import type { World } from '../sim/world';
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
/** Cosa c'è sotto il mirino e chi verrebbe colpito sparando adesso. */
export interface AimProbe {
  x: number;
  z: number;
  /** La pecora sotto il mirino. */
  sheepId: number | null;
  /** Quella che il colpo prenderebbe davvero: può essercene un'altra in mezzo. */
  hitId: number | null;
  /** Mirando a terra il colpo finisce lì (m dalla propria pecora). */
  reach?: number;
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

  constructor(canvas: HTMLCanvasElement, private world: World, private readonly cfg: Config, sheepCount: number) {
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
        fx.burst(e.x - e.dx * 0.1, 0.9, e.z - e.dz * 0.1, n, WOOD, power, e.dx, e.dz);
        break;
      default:
        fx.burst(cx, 0.9, cz, n, WOOD, power, e.dx, e.dz);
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
    this.env.breakables.update(dt);
    this.smoke(dt);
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
    const victim = (p: { x: number; z: number; reach?: number }) => traceShot(me, yawOf(p.x - me.x, p.z - me.z), sim.sheep, this.world, sim.cfg, p.reach).hitId;
    const hitId = victim(at);
    if (at.sheepId !== null || hitId !== null) return { ...at, hitId };
    // Nessuna pecora in gioco: si mira all'oggetto inquadrato, se il colpo ci arriva.
    const thing = this.aimedObject(selfId);
    return thing && victim(thing) === null ? { ...thing, sheepId: null, hitId } : { ...at, hitId };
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
    // Nessuna pecora: il punto a terra sotto il mirino, o lontano lungo il raggio.
    // La telecamera è di lato: senza fermarsi lì, il colpo incrocerebbe il mirino e finirebbe più a destra.
    const far = ray.origin.clone().addScaledVector(ray.direction, 40);
    if (ray.direction.y < -0.01) {
      const t = -ray.origin.y / ray.direction.y;
      if (t > 0 && t < 40) {
        const g = ray.origin.clone().addScaledVector(ray.direction, t);
        return { x: g.x, z: g.z, sheepId: null, reach: Math.hypot(g.x - mx, g.z - mz) };
      }
    }
    return { x: far.x, z: far.z, sheepId: null };
  }

  /**
   * Punto del primo oggetto davanti al mirino, o dell'albero di cui si inquadra la cima.
   * La telecamera è di lato: mirando a terra più vicino, il colpo partirebbe storto e lo mancherebbe.
   */
  private aimedObject(selfId: number): { x: number; z: number } | null {
    const ray = this.raycaster.ray;
    const flat = Math.hypot(ray.direction.x, ray.direction.z);
    if (flat < 1e-3) return null;
    const dx = ray.direction.x / flat;
    const dz = ray.direction.z / flat;
    // Si parte dall'altezza della propria pecora: ciò che sta tra lei e la telecamera non conta.
    const me = this.sheep.position(selfId);
    const start = Math.max(0, (me.x - ray.origin.x) * dx + (me.z - ray.origin.z) * dz);
    const sx = ray.origin.x + dx * start;
    const sz = ray.origin.z + dz * start;
    const { range } = this.cfg.agent;
    const { dist, prop } = this.world.shotHit(sx, sz, dx, dz, range);
    const y = ray.origin.y + (ray.direction.y / flat) * (start + dist);
    const top = prop?.box?.height ?? (prop?.tree ? 2 * prop.tree.scale : 1.3);
    // Il mirino è sull'erba davanti all'oggetto.
    if (y < 0) return null;
    if (y > top) {
      // Sopra gli oggetti bassi: mirare alla cima di un albero vale come mirare al tronco.
      const tree = this.env.breakables.crownUnder(ray, range + 6)?.tree;
      if (tree) return { x: tree.x, z: tree.z };
    }
    return prop && dist > 1 ? { x: sx + dx * dist, z: sz + dz * dist } : null;
  }
}

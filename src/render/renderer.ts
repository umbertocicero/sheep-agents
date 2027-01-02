import * as THREE from 'three';
import { breathe } from './breathe';
import { noiseTexture } from './noise';
import type { Config } from '../config';
import { lerp, yawOf } from '../sim/math';
import { aloftHeight } from '../sim/carry';
import { DOG_ID, DOG_SHAPE } from '../sim/dog';
import { shotOrigin, traceShot, type ShotOrigin } from '../sim/shot';
import type { Deadline, SimEvent } from '../sim/types';
import type { World } from '../sim/world';
import { Boulders } from './boulders';
import { chip, crash, embers, eruption, explosion, groundWave, splash, tufts } from './blasts';
import { CameraRig } from './cameraRig';
import { buildEnvironment, paintMeadow, type Environment } from './environment';
import { windForce } from './breeze';
import { Cinema } from './cinema';
import { Debris } from './debris';
import { dogGeometry, dogHide } from './dogGeometry';
import { DogRenderer } from './dogRenderer';
import { Fx, type ShardStyle } from './fx';
import { liveryColor } from './props';
import { Rain } from './rain';
import { Headlights } from './headlights';
import { Sky } from './sky';
import { SkyFlash } from './skyFlash';
import { SUN, SunShadows } from './sunShadow';
import { detail } from './surface';
import { weatherAt } from './weather';
import { wolfGeometry } from './wolfGeometry';
import { Wolves } from './wolves';
import { MOUTH, Volcano } from './volcano';
import { footing } from './footing';
import { ABOVE, SheepRenderer, type SimView } from './sheepRenderer';

const WOOD: ShardStyle = { colors: [0xa8703f, 0x8b5a34, 0xe3c08d], size: [0.5, 0.06, 0.12] };
const HAY: ShardStyle = { colors: [0xe2c25a, 0xcfa944, 0xf0da8a], size: [0.4, 0.05, 0.07], gravity: 6 };
const LEAVES: ShardStyle = { colors: [0x5c9a3a, 0x37783f, 0x6aa843], size: [0.26, 0.03, 0.2], gravity: 3.5 };
const ROCK: ShardStyle = { colors: [0x3b302c, 0x57463e, 0x241c1a, 0x8a4326], size: [0.55, 0.32, 0.42], gravity: 14 };
const SOIL: ShardStyle = { colors: [0x6b4a2c, 0x7a5a36, 0x7aa549], size: [0.13, 0.08, 0.12] };
/** Forza del sole e della luce del cielo: giorno pieno, con ombre chiare e colori vivi. */
const SUNLIGHT = 3.9;
const HEMI = 1.9;
/** Per quanto si vede il riquadro con l'eruzione (s). */
const NEWS_TIME = 4.5;
/** Quanto vola chi viene colpito (m). */
const FLING = 2.6;
const DUST = 0xdcc496;
const SMOKE = 0x5a5550;
/** Per quanto fuma una pecora fulminata (s). */
const EMBER_TIME = 6;
const WOOD_DUST = 0xc9a273;
const HAY_DUST = 0xe6cd7c;
const EARTH = 0x9a7a54;
const WOOL = 0xfbf6ea;
const FUR = 0x4a4650;

/** La linea che passa per il mirino e chi verrebbe colpito sparando adesso. */
export interface AimProbe {
  /** Dove la linea passa accanto alla propria pecora: il colpo parte da qui. */
  from: ShotOrigin;
  yaw: number;
  /** Di quanto sale il colpo per ogni metro. */
  slope: number;
  /** Il punto d'arrivo. */
  x: number;
  y: number;
  z: number;
  hitId: number | null;
}

export const NO_AIM: AimProbe = { from: { x: 0, y: 1, z: 0 }, yaw: 0, slope: 0, x: 0, y: 0, z: 0, hitId: null };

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
  private readonly dog = new DogRenderer();
  readonly wolves: Wolves;
  /** Rottami con la fisica di Jolt, quando è arrivata. */
  readonly debris = new Debris();
  private readonly rain = new Rain();
  private readonly volcano = new Volcano();
  private readonly boulders = new Boulders(this.fx.particles);
  private pixelRatio: number;
  private readonly cinema: Cinema;
  /** Effetti di ripresa: spenti con la grafica leggera. */
  private filming = true;
  private readonly sky = new Sky();
  private readonly shadows: SunShadows;
  private readonly headlights: Headlights;
  /** Da questo numero dipende il meteo della partita: online è uguale per tutti. */
  weatherSeed = 1;
  /** Distanza dalla telecamera di ciò che sta sotto il mirino (m). */
  private aimed = 0;
  private readonly point = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();
  /** Dove sta il mirino nell'immagine: (0, 0) è il centro. */
  private readonly ndc = new THREE.Vector2(0, 0);
  /** Il mirino disegnato sullo schermo: la mira parte da qui. */
  sight: HTMLElement | null = null;
  /** Cornice del riquadro in cui si vede il vulcano mentre erutta. */
  window: HTMLElement | null = null;
  private readonly newsCamera = new THREE.PerspectiveCamera(44, 1.7, 1, 600);
  private news = 0;

  /** Come `new`, ma a pezzi: costruire pascolo e pecore tutto insieme terrebbe ferma la pagina per secondi. */
  static async create(canvas: HTMLCanvasElement, world: World, cfg: Config, sheepCount: number): Promise<GameRenderer> {
    await breathe();
    noiseTexture();
    await breathe();
    const meadow = paintMeadow(world);
    await breathe();
    const env = buildEnvironment(world, meadow);
    await breathe();
    const sheep = new SheepRenderer(sheepCount);
    await breathe();
    wolfGeometry();
    await breathe();
    wolfGeometry(true);
    await breathe();
    dogHide('body');
    await breathe();
    dogHide('head');
    await breathe();
    dogGeometry();
    await breathe();
    dogGeometry(true);
    await breathe();
    return new GameRenderer(canvas, world, cfg, sheepCount, { env, sheep });
  }

  /**
   * Prepara gli shader un po' alla volta, mentre la pagina resta viva. Al primo disegno sono già pronti:
   * prima l'attesa era tutta lì, e girando il telefono restava ferma la schermata di prima.
   */
  async ready(sim: SimView): Promise<void> {
    const { renderer, scene, camera } = this;
    // Lo shader dipende anche dai colori delle copie, che nascono al primo aggiornamento.
    this.sheep.update(sim, 0, 0, -1, camera);
    this.dog.update(sim.dog, sim.time, 0, 0);
    camera.layers.set(0);
    const sky = this.sky.compile(renderer);
    if (this.filming) await this.cinema.compile(renderer, scene, camera);
    else await renderer.compileAsync(scene, camera);
    await Promise.all([sky, this.shadows.compile(renderer, scene)]);
    // Il primo uso di uno shader aspetta che sia finito: uno alla volta, anche dove il browser non sa prepararli in disparte.
    let since = performance.now();
    for (const program of [...(renderer.info.programs ?? [])]) {
      program.getUniforms();
      if (performance.now() - since < 30) continue;
      await breathe();
      since = performance.now();
    }
  }

  constructor(canvas: HTMLCanvasElement, private world: World, private readonly cfg: Config, sheepCount: number, made?: { env: Environment; sheep: SheepRenderer }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, stencil: true, antialias: window.devicePixelRatio < 2, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, cfg.render.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = cfg.render.cinema.exposure;
    this.cinema = new Cinema(cfg.render, window.devicePixelRatio < 2 ? 4 : 0);

    this.scene.background = new THREE.Color(0xa9dcf7);
    this.scene.fog = new THREE.Fog(this.fogClear.getHex(), 70, 230);
    this.scene.add(this.sky.dome);
    this.shadows = new SunShadows(world.halfW, world.halfD);
    this.headlights = new Headlights(world);
    this.scene.add(this.headlights.group);
    this.haze();

    const hemi = new THREE.HemisphereLight(0xe6efff, 0xc0a878, HEMI);
    this.hemi = hemi;
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffeccb, SUNLIGHT);
    sun.position.copy(SUN).multiplyScalar(80);
    this.sun = sun;
    this.scene.add(sun);
    const ambient = new THREE.AmbientLight(0xffffff, 0.15);
    this.scene.add(ambient);
    // Le stesse luci anche per il giro delle frecce: se cambiassero, Three.js ricontrollerebbe ogni materiale.
    for (const light of [hemi, sun, ambient]) light.layers.enable(ABOVE);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 600);
    this.rig = new CameraRig(this.camera, cfg.camera);

    this.env = made?.env ?? buildEnvironment(world);
    this.scene.add(this.env.root, this.shadows.base);
    this.shadows.watch(this.env.root);
    canvas.addEventListener('webglcontextrestored', () => this.shadows.redraw());
    this.sheep = made?.sheep ?? new SheepRenderer(sheepCount);
    this.sheep.trough = world.trough;
    this.sheep.surface = footing(world);
    this.wolves = new Wolves(world);
    this.wolves.trees = this.env.outerTrees;
    this.sheep.taken = (...a) => this.wolves.taken(...a);
    this.scene.add(this.sheep.group);
    this.scene.add(this.wolves.group, this.dog.group, this.dog.cast, this.fx.group, this.debris.group, this.rain.group, this.volcano.group, this.boulders.group);
    this.env.breakables.scatter = (p, n, dx, dz) => this.filming && this.debris.burst(p, n, dx, dz);
    this.debris.onThud = (x, z) => this.thud(x, z, 0.5);
    this.debris.reset(world);
    this.env.breakables.onLand = (x, z, x2, z2, scale) => {
      const n = Math.round(Math.hypot(x2 - x, z2 - z) / 1.2) + 1;
      for (let i = 0; i <= n; i++) this.fx.burst(lerp(x, x2, i / n), 0.8, lerp(z, z2, i / n), 6, LEAVES, 1.1);
      this.fx.woolPuff(x2, z2, 8, 0.4, 0.9, DUST);
      groundWave(this.fx.particles, x2, z2, 1.4 * scale, DUST, 14);
      this.rig.addShake(0.05 * scale);
    };
    this.resize();
  }

  /** Nuova partita: pecore nuove e pascolo com'è in `world`, danni compresi. */
  resetMatch(count: number, world: World): void {
    this.world = world;
    this.deadline = null;
    this.rain.clear();
    this.volcano.reset();
    this.boulders.clear();
    this.news = 0;
    this.window?.classList.remove('on');
    this.sky.restart();
    this.gloom = this.ash = 0;
    this.embers = [];
    this.env.breakables.reset(world);
    this.debris.reset(world);
    this.scene.remove(this.sheep.group);
    const show = this.sheep.showAgents;
    this.sheep.dispose();
    this.sheep = new SheepRenderer(count);
    this.sheep.trough = world.trough;
    this.sheep.surface = footing(world);
    this.sheep.taken = (...a) => this.wolves.taken(...a);
    this.wolves.reset(world);
    this.sheep.showAgents = show;
    this.sheep.light = !this.filming;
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
    const sparks = (n: number) => fx.sparks(e.x, e.y, e.z, n, e.dx, e.dz);
    const at = { x: e.x - e.dx * 0.15, y: e.y, z: e.z - e.dz * 0.15 };
    chip(fx.particles, at, e.dx, e.dz, p.kind === 'bale' ? HAY_DUST : p.kind === 'tractor' ? SMOKE : WOOD_DUST);
    if (gone && p.box) groundWave(fx.particles, cx, cz, 1.8, p.kind === 'bale' ? HAY_DUST : DUST, 16);
    switch (p.kind) {
      case 'bale':
        fx.burst(cx, 0.9, cz, n, HAY, power, e.dx, e.dz);
        fx.woolPuff(cx, cz, gone ? 14 : 4, 0.8, power * 0.8, 0xe2c86a);
        break;
      case 'trailer':
        fx.burst(cx, 1, cz, n, WOOD, power, e.dx, e.dz);
        fx.burst(cx, 1.5, cz, n, HAY, power, e.dx, e.dz);
        sparks(12);
        break;
      case 'tractor':
        fx.burst(cx, 1, cz, n, { colors: [liveryColor(breakables.nth(p)), 0x33312f, 0x8c8c8c], size: [0.35, 0.05, 0.25] }, power * 1.1, e.dx, e.dz);
        fx.woolPuff(cx, cz, gone ? 18 : 5, 1.2, power * 0.8, SMOKE);
        sparks(gone ? 60 : 34);
        if (gone) explosion(fx.particles, cx, cz);
        break;
      case 'tree':
        fx.burst(e.x - e.dx * 0.1, e.y, e.z - e.dz * 0.1, n, WOOD, power, e.dx, e.dz);
        sparks(10);
        break;
      default:
        fx.burst(cx, e.y, cz, n, WOOD, power, e.dx, e.dz);
        sparks(12);
    }
  }

  /** Uno sparo: contraccolpo di chi spara e segno dove il colpo è arrivato. `own`: è di chi gioca. */
  shot(e: Extract<SimEvent, { type: 'shot' }>, own: boolean): void {
    this.env.flyers.startle();
    this.fx.shot(e.x, e.z, e.tx, e.ty, e.tz, own, this.sheep.muzzle(e.id));
    this.sheep.recoil(e.id);
    this.sheep.startle(e.x, e.z);
    if (own) this.rig.recoil(0.4);
    const { particles } = this.fx;
    const d = Math.hypot(e.tx - e.x, e.tz - e.z) || 1;
    const dx = (e.tx - e.x) / d;
    const dz = (e.tz - e.z) / d;
    const at = { x: e.tx - dx * 0.1, y: Math.max(0.1, e.ty), z: e.tz - dz * 0.1 };
    if (e.hitId !== null) {
      tufts(particles, at, dx, dz, e.hitId === DOG_ID ? FUR : WOOL);
      return;
    }
    const { trough } = this.world;
    const wet = e.tx > trough.minX - 0.1 && e.tx < trough.maxX + 0.1 && e.tz > trough.minZ - 0.1 && e.tz < trough.maxZ + 0.1;
    if (wet) splash(particles, { ...at, y: Math.max(at.y, trough.height) });
    if (e.ty < 0.08) {
      this.fx.burst(e.tx, 0.1, e.tz, 9, SOIL, 0.8, dx * 0.5, dz * 0.5);
      chip(particles, at, dx, dz, EARTH);
    }
    // Muro del fienile o abbeveratoio: non si rompono, ma il colpo si vede. In cielo non c'è niente da colpire.
    else if (d < this.cfg.agent.range - 3) this.fx.sparks(e.tx, e.ty, e.tz, 14, dx, dz);
  }

  /** Fine del volo: polvere e un ciuffo di lana. */
  crashLanding(x: number, z: number): void {
    this.thud(x, z, 1.1);
    this.fx.woolPuff(x, z, 9, 0.3, 0.7);
  }

  /** Tonfo di chi atterra o cade: un cerchio di polvere. */
  thud(x: number, z: number, radius: number): void {
    groundWave(this.fx.particles, x, z, radius, DUST, 10);
  }

  /** Chi è stato colpito da `by` vola nella direzione dello sparo, senza uscire dal recinto né entrare negli oggetti. */
  fling(id: number, by: number, x: number, z: number): void {
    const from = this.sheep.position(by);
    const d = Math.hypot(x - from.x, z - from.z);
    if (d < 1e-3) return;
    const dx = (x - from.x) / d;
    const dz = (z - from.z) / d;
    const { halfW, halfD } = this.world;
    const room = (at: number, dir: number, half: number) => (Math.abs(dir) < 1e-3 ? Infinity : ((dir > 0 ? half : -half) - at) / dir);
    const free = FLING * 1.5 * this.world.rayBlock(x, z, x + dx * FLING * 1.5, z + dz * FLING * 1.5);
    this.sheep.fling(id, dx, dz, Math.max(0, Math.min(FLING, free - 0.7, room(x, dx, halfW) - 0.8, room(z, dz, halfD) - 0.8)));
  }

  /** I trattori distrutti e le pecore fulminate fumano. */
  private smoke(dt: number): void {
    this.smokeT -= dt;
    if (this.smokeT > 0) return;
    this.smokeT = 0.35;
    for (const e of this.embers) {
      e.left -= 0.35;
      this.fx.smoke(e.x, e.z, SMOKE, 0.35);
      embers(this.fx.particles, e.x, 0.6, e.z, 2);
    }
    this.embers = this.embers.filter((e) => e.left > 0);
    for (const p of this.world.props) {
      if (p.kind !== 'tractor' || this.world.stage(p) < 2) continue;
      const x = (p.box!.minX + p.box!.maxX) / 2;
      const z = (p.box!.minZ + p.box!.maxZ) / 2;
      this.fx.smoke(x, z, SMOKE);
      embers(this.fx.particles, x, 0.8, z, 2, 0.8);
    }
  }

  private smokeT = 0;
  /** Pecore appena fulminate, che fumano ancora per un po'. */
  private embers: { x: number; z: number; left: number }[] = [];

  /** Un fulmine cade in (x, z). La luce generale la dà il tuono, una volta per ondata: lampi troppo fitti danno fastidio. */
  lightning(x: number, z: number): void {
    this.fx.lightning(x, z);
    this.sheep.startle(x, z);
    for (let i = 0; i < 5; i++) this.fx.smoke(x, z, SMOKE, 0.6);
    this.embers.push({ x, z, left: EMBER_TIME });
    if (Math.hypot(x - this.camera.position.x, z - this.camera.position.z) < 18) this.rig.addShake(0.08);
  }

  /** La collina si gonfia e salta in aria. */
  erupt(): void {
    eruption(this.fx.particles, MOUTH);
    this.rig.addShake(0.3);
    this.news = NEWS_TIME;
  }

  /** Un masso parte dal cratere: tra `flight` secondi arriva sulla pecora `id`. */
  rock(id: number, time: number, flight: number): void {
    this.boulders.launch(id, time, flight);
  }

  /** Un masso si schianta in (x, z). */
  impact(x: number, z: number): void {
    crash(this.fx.particles, x, z);
    this.sheep.startle(x, z);
    this.fx.burst(x, 0.6, z, 16, ROCK, 1.5);
    this.fx.burst(x, 0.2, z, 10, SOIL, 1.2);
    this.embers.push({ x, z, left: EMBER_TIME });
    const d = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
    this.rig.addShake(Math.max(0.03, 0.2 - d * 0.006));
  }

  /** Cosa sta succedendo a tempo scaduto: temporale con la pioggia, o vulcano che erutta. */
  deadline: Deadline | null = null;
  private gloom = 0;
  /** Quanto il buio è cenere e lava invece che nuvole, da 0 a 1. */
  private ash = 0;
  private readonly fogClear = new THREE.Color(0xbfe3f5);
  private readonly fogStorm = new THREE.Color(0x3f4854);
  private readonly fogAsh = new THREE.Color(0x5a3a30);
  private readonly fogNow = new THREE.Color();

  /** Senza la ripresa la foschia lontana la fanno i materiali; con lei, la fa `cinema.ts` con il colore del cielo. */
  private haze(): void {
    const fog = this.scene.fog as THREE.Fog;
    fog.near = this.filming ? 1e4 : 70;
    fog.far = this.filming ? 2e4 : 230;
  }

  /** Nuvole, vento, luce e pioggia di adesso. `t`: secondi di gioco. */
  private updateWeather(t: number, dt: number): { cover: number; mist: number; rain: number } {
    const w = weatherAt(t, this.weatherSeed);
    const erupting = this.deadline === 'volcano';
    this.ash = erupting ? Math.min(1, this.ash + dt / 4) : Math.max(0, this.ash - dt / 4);
    this.gloom = this.deadline ? Math.min(1, this.gloom + dt / 5) : Math.max(0, this.gloom - dt / 5);
    const g = this.gloom;
    const cover = THREE.MathUtils.lerp(w.cover, 1, g);
    windForce.value = THREE.MathUtils.lerp(w.wind, 1.7, g);
    this.scene.fog!.color.copy(this.fogClear).lerp(this.fogNow.copy(this.fogStorm).lerp(this.fogAsh, this.ash), g);
    // Le nuvole tolgono sole poco alla volta: il prato resta sempre leggibile.
    const shade = Math.max(0, cover - 0.4) * 0.75;
    this.sun.intensity = SUNLIGHT * (1 - shade) * (1 - g * 0.62);
    return { cover, mist: THREE.MathUtils.lerp(w.mist, 0.45, g), rain: this.deadline === 'lightning' ? 1 : w.rain * (1 - g) };
  }

  /** Quanto piove adesso, da 0 a 1: serve anche al rumore della pioggia. */
  rainAt(t: number): number {
    if (this.deadline) return this.deadline === 'lightning' ? 1 : 0;
    return weatherAt(t, this.weatherSeed).rain;
  }

  /** Il cielo si accende: due volte per il tuono, una sola per il fulmine che apre un'ondata. */
  flash(twice = true): void {
    this.skyFlash.start(twice);
  }

  private readonly skyFlash = new SkyFlash();

  setLowQuality(low: boolean): void {
    this.pixelRatio = low ? this.cfg.render.lowPixelRatio : Math.min(window.devicePixelRatio || 1, this.cfg.render.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.rain.light(low);
    this.volcano.light(low);
    this.filming = !low;
    this.shadows.light(low);
    detail.uDetail.value = low ? 0 : 1;
    this.haze();
    this.sheep.light = this.wolves.light = this.dog.light = low;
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

  render(sim: SimView, alpha: number, dt: number, playerId: number, aiming: boolean, wallTime: number, still = false): void {
    this.sheep.update(sim, alpha, dt, -1, this.camera, still);
    this.dog.update(sim.dog, sim.time, alpha, dt, still, this.camera.position);
    const p = this.sheep.position(playerId);
    this.rig.carrying = sim.sheep[playerId].carrying >= 0;
    this.rig.rise = this.sheep.height(playerId);
    this.rig.update(p.x, p.z, aiming, this.env.cameraColliders, dt);
    // A fuoco c'è la propria pecora; mirando, ciò che sta sotto il mirino.
    this.cinema.aim(aiming && this.aimed > 0 ? this.aimed : this.distanceTo(p.x, p.z), dt);
    this.aiming = aiming;
    this.draw(sim, dt, wallTime, p.x, p.z, still);
  }

  /** Ridisegna `sim` lasciando la telecamera dov'è. */
  redraw(sim: SimView, dt: number, wallTime: number): void {
    this.sheep.update(sim, 1, dt, -1, this.camera);
    this.dog.update(sim.dog, sim.time, 1, dt, false, this.camera.position);
    this.draw(sim, dt, wallTime, this.watched.x, this.watched.z);
  }

  private aiming = false;
  private readonly watched = { x: 0, z: 0 };

  /** Come render, ma guarda un punto qualsiasi del pascolo invece della propria pecora. */
  renderWatch(sim: SimView, alpha: number, dt: number, wallTime: number, at: { x: number; z: number; distance: number }, still = false): void {
    this.sheep.update(sim, alpha, dt, -1, this.camera, still);
    this.dog.update(sim.dog, sim.time, alpha, dt, still, this.camera.position);
    // Il punto guardato può finire dentro un oggetto: quello non deve accorciare la telecamera.
    const colliders = this.env.cameraColliders.filter((b) => at.x < b.min.x || at.x > b.max.x || at.z < b.min.z || at.z > b.max.z);
    const cut = this.rig.cutting;
    this.rig.update(at.x, at.z, false, colliders, dt, at.distance);
    this.cinema.aim(this.distanceTo(at.x, at.z), dt, cut);
    this.aiming = false;
    this.draw(sim, dt, wallTime, at.x, at.z, still);
  }

  private draw(sim: SimView, dt: number, wallTime: number, x: number, z: number, still = false): void {
    this.watched.x = x;
    this.watched.z = z;
    this.wolves.update(sim, dt, (id) => this.sheep.position(id), this.camera, still);
    const mood = this.updateWeather(sim.time, dt);
    this.env.update(wallTime, this.camera.position, x, z, this.sheep.sips);
    this.env.breakables.update(dt);
    if (this.filming) this.debris.warm(dt);
    this.debris.update(dt, sim.sheep.length, (id) => this.sheep.position(id), (id) => this.sheep.height(id));
    this.smoke(dt);
    this.boulders.update(sim.time, (id) => this.sheep.position(id));
    this.fx.update(dt);
    const base = HEMI - this.gloom * 0.45;
    const flash = this.skyFlash.update(dt);
    this.hemi.intensity = base + flash * 2.5;
    this.rain.update(dt, mood.rain, flash, this.camera, sim.sheep.map((s) => ({ ...this.sheep.position(s.id), alive: s.alive })));
    this.shoot(wallTime, dt, mood, flash);
    this.showNews(dt);
  }

  private distanceTo(x: number, z: number): number {
    const { position: c } = this.camera;
    return Math.hypot(x - c.x, 0.8 - c.y, z - c.z);
  }

  /** Cielo e ombre di questo momento: servono prima di disegnare la scena, anche a chi la disegna da sé. */
  prepare(wallTime: number, cover = 0.36, flash = 0): void {
    this.headlights.update(this.world, Math.max(this.gloom, cover - 0.4));
    this.sky.update(this.renderer, wallTime, cover, this.gloom, this.ash, flash, this.camera);
    this.shadows.render(this.renderer, this.scene);
  }

  /**
   * L'eruzione in un riquadro: giocando si guarda in basso, verso il gregge, e il momento più bello
   * andrebbe perso. La camera di chi gioca non si tocca.
   */
  private showNews(dt: number): void {
    const { window: frame, newsCamera: eye, renderer } = this;
    if (!frame) return;
    frame.classList.toggle('on', this.news > 0);
    if (this.news <= 0) return;
    this.news -= dt;
    const [w, h] = [frame.clientWidth, frame.clientHeight];
    // Nascosto insieme all'interfaccia: niente da disegnare.
    if (!w || !h) return;
    const box = frame.getBoundingClientRect();
    const view = renderer.domElement.getBoundingClientRect();
    const [x, y] = [box.left + frame.clientLeft - view.left, view.bottom - box.bottom + frame.clientTop];
    eye.aspect = w / h;
    eye.position.set(MOUTH.x * 0.45, 26, MOUTH.z * 0.3);
    eye.lookAt(MOUTH.x, MOUTH.y - 2, MOUTH.z);
    eye.updateProjectionMatrix();
    renderer.setScissorTest(true);
    renderer.setScissor(x, y, w, h);
    renderer.setViewport(x, y, w, h);
    renderer.render(this.scene, eye);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, view.width, view.height);
  }

  private shoot(wallTime: number, dt: number, mood: { cover: number; mist: number }, flash: number): void {
    this.volcano.update(dt, this.deadline === 'volcano', this.camera);
    this.prepare(wallTime, mood.cover, flash);
    this.camera.layers.set(0);
    if (!this.filming || !this.cinema.render(this.renderer, this.scene, this.camera, { ...mood, storm: this.gloom, ash: this.ash }, dt, this.aiming)) {
      this.camera.layers.enable(ABOVE);
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (!this.sheep.marked) return;
    // Le frecce sono segnali, non cose del pascolo: si disegnano dopo e restano nitide.
    const { background } = this.scene;
    this.scene.background = null;
    this.renderer.autoClear = false;
    this.camera.layers.set(ABOVE);
    this.renderer.render(this.scene, this.camera);
    this.camera.layers.set(0);
    this.renderer.autoClear = true;
    this.scene.background = background;
  }

  /** Rendering con telecamera libera (sfondo del menu), a fuoco a `focus` metri. */
  renderFree(sim: SimView, alpha: number, dt: number, wallTime: number, cx: number, cy: number, cz: number, tx: number, ty: number, tz: number, focus: number): void {
    this.sheep.update(sim, alpha, dt, -1, this.camera);
    this.dog.update(sim.dog, sim.time, alpha, dt, false, this.camera.position);
    // Nel menu niente lupi: sono una sorpresa della partita.
    this.wolves.group.visible = false;
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(tx, ty, tz);
    if (this.camera.fov !== 60) {
      this.camera.fov = 60;
      this.camera.updateProjectionMatrix();
    }
    const mood = this.updateWeather(0, dt);
    this.env.update(wallTime, null, 0, 0, this.sheep.sips);
    this.fx.update(dt);
    this.cinema.aim(focus, dt);
    this.aiming = false;
    this.rain.update(dt, 0, 0, this.camera, []);
    this.shoot(wallTime, dt, mood, 0);
  }

  /**
   * Il colpo segue la linea che passa per il mirino, quindi prende sempre la prima cosa
   * che si vede lì sotto. Comincia accanto alla propria pecora: ciò che sta tra lei e la
   * telecamera non conta.
   */
  aimProbe(sim: SimView, selfId: number, aiming: boolean): AimProbe {
    this.locateSight();
    const me = this.sheep.position(selfId);
    // La telecamera com'è adesso, con l'ultimo movimento del dito e senza scossoni.
    this.rig.update(me.x, me.z, aiming, this.env.cameraColliders, 0);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const { origin: o, direction: d } = this.raycaster.ray;
    const flat = Math.max(1e-3, Math.hypot(d.x, d.z));
    const dx = d.x / flat;
    const dz = d.z / flat;
    const slope = d.y / flat;
    const start = Math.max(0, (me.x - o.x) * dx + (me.z - o.z) * dz);
    const from = shotOrigin(me, { x: o.x + dx * start, y: o.y + slope * start, z: o.z + dz * start });
    const yaw = yawOf(dx, dz);
    const seen: Parameters<typeof traceShot>[3] = [
      ...sim.sheep.map((s) => ({ id: s.id, alive: s.alive, up: aloftHeight(s.toss, sim.cfg), ...this.sheep.position(s.id) })),
      ...(sim.dog ? [{ id: DOG_ID, alive: sim.dog.alive, shape: DOG_SHAPE, x: this.dog.x, z: this.dog.z }] : []),
    ];
    const { hitId, dist, y } = traceShot(selfId, from, yaw, seen, this.world, sim.cfg, slope);
    this.aimed = this.camera.position.distanceTo(this.raycaster.ray.at((start + dist) / flat, this.point));
    return { from, yaw, slope, x: from.x + dx * dist, y, z: from.z + dz * dist, hitId };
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
}

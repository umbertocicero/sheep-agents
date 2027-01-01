import * as THREE from 'three';
import type { Config } from '../config';
import type { Role } from '../sim/types';
import type { DogView } from '../sim/dog';
import { FLYING, HELD, aloftHeight, isAloft, lerpToss } from '../sim/carry';
import { SHORN, bareness } from '../sim/shear';
import { DANCE_BEATS, lerpDance } from '../sim/dance';
import { lerpPhase } from '../sim/jump';
import { clamp, lerp, wrapAngle } from '../sim/math';
import { FLOWER, SHOCK_TIME, blink, bouncy, chewPhase, earAngles, hasFlower, lively, lookOf, ruminate, shock, sideEye, squash, sway, type Bang, type Gait, type Look } from './character';
import { dancePose } from './dancePose';
import { Droppings } from './droppings';
import { Dust } from './dust';
import { SHUFFLE, SNIP, beats, cadence, effort, lift, type Footfall, type Surface } from './gait';
import { WATER_LEVEL, type Sip } from './water';
import type { Taken } from './wolves';
import { SUN, sunShadows } from './sunShadow';
import { ball, crossGeometry, flatMat, softMat, gunGeometry, shadowGeometry, shearsGeometry } from './geometry';
import {
  EYE, LENS, earpieceGeometry, bareBodyGeometry, bareCapGeometry, bareNeckGeometry, bareLegGeometry, scrapGeometry, scrapsOn, eyeballGeometry, eyelidGeometry, feltMat, flowerGeometry, glassesGeometry, grassGeometry, grinGeometry, mouthGeometry, pupilGeometry,
  sheepBodyGeometry, sheepCapGeometry, sheepHeadGeometry, sheepHeadShadowGeometry, sheepLegGeometry, sheepLegShadowGeometry, sheepNeckGeometry, smileGeometry, sootyGeometry, tongueGeometry, tuftGeometry,
} from './sheepGeometry';

/** Ciò che serve per disegnare una pecora: lo forniscono la simulazione locale e il client online. */
export interface SheepView {
  id: number;
  role: Role;
  x: number;
  z: number;
  px: number;
  pz: number;
  yaw: number;
  pyaw: number;
  vx: number;
  vz: number;
  headYaw: number;
  headPitch: number;
  grazing: boolean;
  alive: boolean;
  deathTime: number;
  /** Uccisa da un fulmine: la lana resta sporca di fumo. */
  scorched?: boolean;
  bleatUntil: number;
  /** Fase del salto a fine e a inizio tick: 0 = a terra, 0..1 = in aria, 1..2 = rotolata. */
  jump: number;
  pjump: number;
  /** Fase del balletto a fine e a inizio tick: 0 = non balla, poi fino a 1. */
  dance: number;
  pdance: number;
  /** In braccio, in volo o a terra che rotola, a fine e a inizio tick (vedi `carry.ts`). */
  toss: number;
  ptoss: number;
  /** La pecora che porta in braccio, o -1. */
  carrying: number;
  /** Lana, 0..2 (vedi `shear.ts`), e la pecora che sta tosando, o -1. */
  shear: number;
  shearing: number;
  agent: { aimT: number } | null;
}

export interface SimView {
  readonly time: number;
  readonly sheep: readonly SheepView[];
  readonly cfg: Config;
  /** Manca nelle scene in posa del tutorial. */
  readonly dog?: DogView;
  isRevealed(s: SheepView): boolean;
}

/** Dal centro della pecora alla punta del muso, a testa bassa (m). */
const NOSE = 1.2;
/** Di quanto resta più alta la testa di chi beve rispetto a chi bruca (m). */
const SIP_LIFT = WATER_LEVEL - 0.24;

/** Livello delle frecce sopra le pecore: si disegnano per ultime, fuori dalla profondità di campo. */
export const ABOVE = 1;

interface Anim {
  phase: number;
  speed: number;
  x: number;
  z: number;
  yaw: number;
  /** Bocca piena: sale brucando, cala piano dopo. */
  chew: number;
  /** Spavento sul muso, dalla velocità. */
  scare: number;
  /** Quanto si vede il balletto (sfuma se interrotto) e ultimo passo. */
  danceK: number;
  danceAt: number;
  /** Quanto è in piedi con una pecora in braccio, 0..1. */
  carryK: number;
  /** Quanto è alzata la zampa con le forbici, 0..1. */
  snipK: number;
  /** Altezza da terra mentre è in braccio o in volo (m). */
  up: number;
  /** Istante dell'ultimo sparo, per il contraccolpo. */
  shotAt: number;
  /** Salto all'ultimo fotogramma e istante in cui ha toccato terra. */
  jump: number;
  landAt: number;
  tint: THREE.Color;
  face: Face;
  look: Look;
}

/** Espressione di base. Dipende solo dall'id, mai dal ruolo. */
interface Face {
  /** Angolo delle palpebre: più alto, più assonnata. */
  lid: number;
  /** Direzione di ciascuna pupilla: [orizzontale, verticale]. */
  left: [number, number];
  right: [number, number];
}

const FACES: Face[] = [
  { lid: -0.95, left: [0.05, 0], right: [-0.05, 0] }, // attonita
  { lid: 0.02, left: [0.1, 0.12], right: [0.1, 0.12] }, // annoiata
  { lid: -0.8, left: [0.5, 0.12], right: [-0.35, -0.2] }, // stralunata
  { lid: -0.3, left: [-0.35, 0.05], right: [-0.35, 0.05] }, // sospettosa
  { lid: -0.6, left: [-0.25, 0.1], right: [0.25, 0.1] }, // strabica
];

/** Le forme si calcolano una volta sola: a ogni partita se ne riusano i dati. */
const shapes = new Map<string, THREE.BufferGeometry>();
function once(name: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = shapes.get(name);
  if (!g) shapes.set(name, (g = make()));
  return g;
}

/** Oltre questa distanza dalla telecamera bastano le forme leggere (m). */
const FAR = 7;
/** Oltre questa anche i batuffoli diventano una pelle sola (m). */
const VERY_FAR = 14;

/** Contraccolpo: quanto dura (s), di quanto si alza la zampa (rad) e indietreggia il corpo (m). */
const RECOIL = { time: 0.34, lift: 0.75, rear: 0.2, back: 0.16 };

/** Chi è colpito vola via: durata (s) e altezza (m). */
const FLIGHT = 0.62;
const FLIGHT_HEIGHT = 1.15;

export const LEGS: [number, number][] = [[0.2, 0.33], [-0.2, 0.33], [0.2, -0.36], [-0.2, -0.36]];

/** X sugli occhi dei morti: nera sull'occhio bianco, bianca sugli occhiali neri dell'agente. */
const CROSS_EYE = new THREE.Color(0x0d0b0b);
const CROSS_LENS = new THREE.Color(0xffffff);

const WHITE = new THREE.Color(0xffffff);
/** Lana e pelle di chi è stato colpito da un fulmine. */
const SOOT = new THREE.Color(0x6a6560);

/** Quanto si assottiglia la lana prima di lasciare la pelle, e il rosa che comincia a vedersi sotto. */
const BLUSH = new THREE.Color(0xf6c4ba);
const SLIM = { x: 0.7, y: 0.8, z: 0.9 };
/** Centro del corpo. */
const CORE = { y: 0.84, z: -0.04 };
/** Zampa alzata con le forbici (rad). */
const SNIP_LIFT = 1.45;

/** Anche: il perno quando si alza sulle zampe di dietro. */
const HIP_Y = 0.52;
const HIP_Z = -0.36;

/** Attacco del collo sul petto. */
const NECK_Y = 0.86;
const NECK_Z = 0.4;

/** Zampa anteriore destra: è quella che impugna la pistola. */
const GUN_LEG = 1;
/** Chi porta una pecora sta in piedi sulle zampe di dietro, con quelle davanti in alto (rad). */
const CARRY_REAR = 0.95;
const CARRY_ARMS = -1.75;

/** Angolo della zampa alzata per mirare (0 = a terra). */
const AIM_LIFT = 1.72;

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** Sparo di un altro agente visto da chi gioca: da dove viene, da quanto (s) e per quanto ancora si mostra (s). */
export interface ShotFrom {
  x: number;
  z: number;
  age: number;
  left: number;
}

const RING_OPACITY = 0.75;
/** Semilune insieme, una per chi spara. */
const MAX_SHOTS = 3;
/** Quanto ci mette la semiluna a ridiventare cerchio (s). */
const CRESCENT_FADE = 0.3;

/** Semiluna a terra con la gobba verso +z e le punte ai lati. */
function crescentGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, 1.2, 0, Math.PI, false);
  // Il bordo interno passa per le stesse punte, ma più schiacciato.
  shape.absellipse(0, 0, 1.2, 0.78, Math.PI, 0, true, 0);
  return new THREE.ShapeGeometry(shape, 24).rotateX(-Math.PI / 2).rotateY(Math.PI);
}

/** Tutte le pecore sono identiche: agenti e normali usano le stesse mesh e animazioni. */
export class SheepRenderer {
  readonly group = new THREE.Group();
  private readonly body: THREE.InstancedMesh;
  private readonly bodyMid: THREE.InstancedMesh;
  private readonly bodyFar: THREE.InstancedMesh;
  private readonly bodySooty: THREE.InstancedMesh;
  private readonly capSooty: THREE.InstancedMesh;
  private readonly cap: THREE.InstancedMesh;
  private readonly tufts: THREE.InstancedMesh;
  private readonly flowers: THREE.InstancedMesh;
  private readonly capFar: THREE.InstancedMesh;
  private readonly eyes: THREE.InstancedMesh;
  private readonly pupils: THREE.InstancedMesh;
  private readonly lids: THREE.InstancedMesh;
  private readonly crosses: THREE.InstancedMesh;
  private readonly smile: THREE.InstancedMesh;
  private readonly mouth: THREE.InstancedMesh;
  private readonly grass: THREE.InstancedMesh;
  private readonly head: THREE.InstancedMesh;
  private readonly headFar: THREE.InstancedMesh;
  private readonly neck: THREE.InstancedMesh;
  private readonly neckFar: THREE.InstancedMesh;
  /** Corpo, collo e testa di chi è senza lana. */
  private readonly bareBody: THREE.InstancedMesh;
  private readonly bareNeck: THREE.InstancedMesh;
  private readonly bareCap: THREE.InstancedMesh;
  private readonly bareLegs: THREE.InstancedMesh;
  /** Ciuffi rimasti sulla pelle, e dove: dipende solo dal numero della pecora. */
  private readonly scraps: THREE.InstancedMesh;
  private readonly scrapsAt: THREE.Matrix4[][];
  private readonly legs: THREE.InstancedMesh;
  private readonly legsFar: THREE.InstancedMesh;
  private readonly glasses: THREE.InstancedMesh;
  private readonly earpiece: THREE.InstancedMesh;
  /** Il secondo auricolare di chi è senza lana, sull'altro orecchio: da quella parte non si vedeva (Umberto). */
  private readonly earpiece2: THREE.InstancedMesh;
  private readonly grin: THREE.InstancedMesh;
  private readonly tongue: THREE.InstancedMesh;
  private readonly gun: THREE.InstancedMesh;
  private readonly shears: THREE.InstancedMesh;
  private readonly shadow: THREE.InstancedMesh;
  /** Ombre lunghe del corpo, una mesh per parte. */
  private readonly castBody: THREE.InstancedMesh;
  private readonly castHead: THREE.InstancedMesh;
  private readonly castNeck: THREE.InstancedMesh;
  private readonly castLegs: THREE.InstancedMesh;
  private readonly castGun: THREE.InstancedMesh;
  private readonly markers: THREE.InstancedMesh;
  private readonly markerEdges: THREE.InstancedMesh;
  private readonly ring: THREE.InstancedMesh;
  private readonly crescent: THREE.InstancedMesh;
  /** Sotto chi si può prendere. */
  private readonly spot: THREE.InstancedMesh;
  /** Dove cadrà chi si lancia: si vede anche attraverso le altre pecore. */
  private readonly drop: THREE.InstancedMesh;
  private readonly meshes: THREE.InstancedMesh[];
  private readonly anim: Anim[] = [];
  private readonly dust: Dust;
  private readonly droppings: Droppings;
  private readonly n: number;
  /** Pannello di debug: segna tutti gli agenti. */
  showAgents = false;
  /** Grafica leggera: tutte con le forme di quelle lontane. */
  light = false;
  /** Pecore con una freccia sopra e il suo colore. Solo per chi è stato eliminato e guarda. */
  marks: ReadonlyMap<number, string> = new Map();
  /** La pecora guidata da chi gioca su questo schermo, con un cerchio a terra. Gli altri non lo vedono. */
  self: number | null = null;
  /** Spari altrui appena sentiti: finché ce ne sono, il cerchio è una semiluna rossa con la gobba verso ognuno. */
  shots: readonly ShotFrom[] = [];
  /** La pecora che chi gioca prenderebbe adesso, segnata con un cerchio giallo. Solo sul suo schermo. */
  reach: number | null = null;
  /** La stanno tosando alle spalle e non lo sa: sul suo schermo la lana resta al suo posto. */
  unaware = false;
  /** Dove cadrebbe la pecora che porta in braccio. */
  target: { x: number; z: number; out: boolean; charge: number } | null = null;
  /** Freccetta sopra la propria pecora, 0..1: solo quando un'altra la copre. */
  private cover = 0;

  /** Dove si vede chi è stato preso dai lupi (`wolves.ts`), o null. */
  taken: (id: number, x: number, z: number, time: number) => Taken | null = () => null;

  /** Verso e distanza del volo di chi è stato colpito da uno sparo. */
  private readonly flights = new Map<number, { dx: number; dz: number; dist: number }>();
  private now = 0;
  /** Secondi passati con la partita ferma: fanno andare avanti respiro, palpebre e masticazione. */
  private idle = 0;

  /** Nel finale: pecore tra la telecamera e la scena, da non disegnare. */
  unseen: ReadonlySet<number> = new Set();

  private readonly mBody = new THREE.Matrix4();
  private readonly mTmp = new THREE.Matrix4();
  private readonly mWool = new THREE.Matrix4();
  private readonly coat = new THREE.Color();
  private readonly mHead = new THREE.Matrix4();
  private readonly mPart = new THREE.Matrix4();
  private readonly mArm = new THREE.Matrix4();
  private readonly mEye = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), 2.5);
  /** Dove cade l'ombra: può essere inquadrata anche se la pecora non lo è. */
  private readonly castSphere = new THREE.Sphere(new THREE.Vector3(), 3.5);

  constructor(count: number) {
    this.n = count;
    const skin = feltMat({ emissive: 0x353131 }, 0.9, 0.3, 0.3);
    const face = lively(feltMat({ emissive: 0x353131 }, 0.9, 0.3, 0.3));
    // Un velo di luce propria tiene bianca la lana anche dal lato in ombra.
    const fleece = () => feltMat({ emissive: 0x4a4238 }, 1, 0.45, 0.16, 0.3);
    const wool = fleece();
    const [bodyWool, capWool] = [bouncy(fleece(), 0.3, 1.35), bouncy(fleece(), 0.1, 0.5)];
    const gloss = (emissive: number, specular: number, shininess: number) => new THREE.MeshPhongMaterial({ vertexColors: true, emissive, specular, shininess });
    const dark = gloss(0, 0x555555, 80);
    this.body = new THREE.InstancedMesh(once('body', () => sheepBodyGeometry(2)), bodyWool, count);
    this.bodyFar = new THREE.InstancedMesh(once('bodyFar', () => sheepBodyGeometry(1, 9)), bodyWool, count);
    this.bodyMid = new THREE.InstancedMesh(once('bodyMid', () => sheepBodyGeometry(1)), bodyWool, count);
    this.cap = new THREE.InstancedMesh(once('cap', () => sheepCapGeometry()), capWool, count);
    this.capFar = new THREE.InstancedMesh(once('capFar', () => sheepCapGeometry(true)), capWool, count);
    // La fuliggine non deve brillare come la lana pulita, o le macchie non si vedono.
    const burnt = () => feltMat({ emissive: 0x24252a }, 1, 0.45, 0.1);
    this.bodySooty = new THREE.InstancedMesh(once('bodySooty', () => sootyGeometry(this.bodyMid.geometry)), bouncy(burnt(), 0.3, 1.35), count);
    this.bodySooty.name = 'sooty';
    this.capSooty = new THREE.InstancedMesh(once('capSooty', () => sootyGeometry(this.capFar.geometry)), bouncy(burnt(), 0.1, 0.5), count);
    this.tufts = new THREE.InstancedMesh(once('tufts', () => tuftGeometry()), wool, count * 2);
    this.tufts.name = 'tufts';
    this.flowers = new THREE.InstancedMesh(once('flowers', () => flowerGeometry()), feltMat({ emissive: 0x2c2826 }, 0.6, 0.4, 0.2), count);
    this.flowers.name = 'flowers';
    const eye = gloss(0x55565c, 0x666666, 90);
    // Brilla solo il bianco: l'orlo dell'occhio resta scuro.
    eye.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= diffuseColor.rgb;');
    };
    this.eyes = new THREE.InstancedMesh(once('eyes', () => eyeballGeometry()), eye, count * 2);
    this.pupils = new THREE.InstancedMesh(once('pupils', () => pupilGeometry()), dark, count * 2);
    this.lids = new THREE.InstancedMesh(once('lids', () => eyelidGeometry()), skin, count * 2);
    this.crosses = new THREE.InstancedMesh(once('crosses', () => crossGeometry(EYE.r, 0.08, 0.021)), new THREE.MeshBasicMaterial(), count * 2);
    this.crosses.name = 'crosses';
    this.smile = new THREE.InstancedMesh(once('smile', () => smileGeometry()), lively(gloss(0, 0x555555, 80)), count);
    this.mouth = new THREE.InstancedMesh(once('mouth', () => mouthGeometry()), lively(gloss(0x2a2222, 0x555555, 60)), count);
    this.grass = new THREE.InstancedMesh(once('grass', () => grassGeometry()), lively(softMat({ emissive: 0x101a04 })), count);
    this.head = new THREE.InstancedMesh(once('head', () => sheepHeadGeometry()), face, count);
    this.headFar = new THREE.InstancedMesh(once('headFar', () => sheepHeadGeometry(true)), face, count);
    this.neck = new THREE.InstancedMesh(once('neck', () => sheepNeckGeometry()), wool, count);
    this.neckFar = new THREE.InstancedMesh(once('neckFar', () => sheepNeckGeometry(true)), wool, count);
    const nude = feltMat({ emissive: 0x3a2a28 }, 0.5, 0.45, 0.2);
    this.bareBody = new THREE.InstancedMesh(once('bareBody', () => bareBodyGeometry()), nude, count);
    this.bareBody.name = 'bare';
    this.bareNeck = new THREE.InstancedMesh(once('bareNeck', () => bareNeckGeometry()), nude, count);
    this.bareCap = new THREE.InstancedMesh(once('bareCap', () => bareCapGeometry()), skin, count);
    this.bareLegs = new THREE.InstancedMesh(once('bareLegs', () => bareLegGeometry()), nude, count * 4);
    this.scrapsAt = scrapsOn(this.bareBody.geometry);
    this.scraps = new THREE.InstancedMesh(once('scraps', () => scrapGeometry()), wool, count * Math.max(...this.scrapsAt.map((s) => s.length)));
    this.legs = new THREE.InstancedMesh(once('legs', () => sheepLegGeometry()), skin, count * 4);
    this.legsFar = new THREE.InstancedMesh(once('legsFar', () => sheepLegGeometry(true)), skin, count * 4);
    const shiny = gloss(0, 0x5f8f78, 60);
    this.glasses = new THREE.InstancedMesh(once('glasses', () => glassesGeometry()), shiny, count);
    this.earpiece = new THREE.InstancedMesh(once('earpiece', () => earpieceGeometry()), shiny, count);
    this.earpiece.name = 'earpiece';
    this.earpiece2 = new THREE.InstancedMesh(once('earpiece2', () => earpieceGeometry(-1)), shiny, count);
    this.earpiece2.name = 'earpiece2';
    this.grin = new THREE.InstancedMesh(once('grin', () => grinGeometry()), shiny, count);
    this.grin.name = 'grin';
    this.tongue = new THREE.InstancedMesh(once('tongue', () => tongueGeometry()), gloss(0x30282a, 0x444444, 60), count);
    this.tongue.name = 'tongue';
    this.gun = new THREE.InstancedMesh(gunGeometry(), flatMat(), count);
    // Due copie per paio: le lame si aprono e si chiudono.
    this.shears = new THREE.InstancedMesh(once('shears', () => shearsGeometry()), flatMat(), count * 2);
    this.shears.name = 'shears';
    this.shadow = new THREE.InstancedMesh(
      shadowGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x2a3a10, vertexColors: true, transparent: true, opacity: 0.28, depthWrite: false }),
      count,
    );
    this.castBody = sunShadows(once('castBody', () => sheepBodyGeometry(1, 3)), count);
    this.castHead = sunShadows(once('castHead', () => sheepHeadShadowGeometry()), count);
    this.castNeck = sunShadows(ball(0, 0, 0, 0.4, 0.27, 0.27, 0.6, 1), count);
    this.castLegs = sunShadows(once('castLegs', () => sheepLegShadowGeometry()), count * 4);
    this.castGun = sunShadows(this.gun.geometry, count);
    // Le frecce si vedono anche attraverso chiome e oggetti; il bordo scuro le stacca dal prato.
    const marker = (r: number, h: number, color: number, order: number): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(
        new THREE.ConeGeometry(r, h, 12).rotateX(Math.PI),
        new THREE.MeshBasicMaterial({ color, fog: false, depthTest: false, depthWrite: false, transparent: true }),
        count,
      );
      m.renderOrder = order;
      m.layers.set(ABOVE);
      return m;
    };
    this.markerEdges = marker(0.4, 0.78, 0x3a2a1e, 10);
    this.markers = marker(0.28, 0.54, 0xffffff, 11);
    this.markers.name = 'markers';
    this.ring = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.86, 0.97, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xfff6dc, fog: false, transparent: true, opacity: RING_OPACITY, depthWrite: false }),
      1,
    );
    this.ring.name = 'self';
    this.crescent = new THREE.InstancedMesh(
      crescentGeometry(),
      new THREE.MeshBasicMaterial({ color: 0xff2a1a, fog: false, transparent: true, depthWrite: false }),
      MAX_SHOTS,
    );
    this.crescent.name = 'shots';
    this.spot = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.8, 0.97, 40, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffc72e, fog: false, transparent: true, opacity: 0.9, depthWrite: false }),
      1,
    );
    this.spot.name = 'spot';
    this.drop = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.62, 1.05, 40, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffc72e, fog: false, transparent: true, opacity: 1, toneMapped: false, depthTest: false, depthWrite: false }),
      1,
    );
    this.drop.name = 'drop';
    this.drop.layers.set(ABOVE);
    this.meshes = [
      this.body, this.bodyMid, this.bodyFar, this.bodySooty, this.capSooty, this.neck, this.neckFar, this.bareBody, this.bareNeck, this.bareCap, this.bareLegs, this.scraps, this.head, this.headFar, this.cap, this.capFar, this.tufts, this.flowers, this.eyes, this.pupils, this.lids, this.crosses, this.smile, this.mouth, this.grass, this.legs, this.legsFar, this.glasses, this.earpiece, this.earpiece2, this.grin, this.tongue, this.gun, this.shears,
      this.shadow, this.castBody, this.castHead, this.castNeck, this.castLegs, this.castGun, this.ring, this.crescent, this.spot, this.drop, this.markerEdges, this.markers,
    ];
    for (const m of [this.body, this.bodyMid, this.bodyFar, this.bodySooty, this.cap, this.capFar, this.capSooty]) this.enliven(m, 3);
    for (const m of [this.head, this.headFar, this.smile, this.mouth, this.grass]) this.enliven(m, 6);
    for (const m of this.meshes) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.shadow.renderOrder = -1;
    this.dust = new Dust(count);
    this.group.add(this.dust.mesh);
    this.droppings = new Droppings(count);
    this.group.add(this.droppings.mesh);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      // Variazione di colore legata all'id: aiuta a seguire una pecora, non rivela il ruolo.
      const h = Math.sin(i * 12.9898) * 43758.5453;
      const r = h - Math.floor(h);
      c.setRGB(1, 1, 1).lerp(new THREE.Color(0xdccfba), r * 0.6);
      this.anim.push({ phase: r * 10, speed: 0, x: 0, z: 0, yaw: 0, chew: 0, scare: 0, danceK: 0, danceAt: 0, carryK: 0, snipK: 0, up: 0, shotAt: -9, jump: 0, landAt: -9, tint: c.clone(), face: FACES[Math.floor(r * 997) % FACES.length], look: lookOf(i) });
    }
  }

  /** C'è almeno una freccia da disegnare. */
  get marked(): boolean {
    return this.markers.count > 0 || this.drop.count > 0;
  }

  /** La pecora ha appena sparato: contraccolpo. */
  recoil(id: number): void {
    this.anim[id].shotAt = this.now;
  }

  /** La punta della pistola come disegnata nell'ultimo fotogramma, o null se non si vedeva. */
  muzzle(id: number): THREE.Vector3 | null {
    return this.tips.get(id) ?? null;
  }

  private readonly tips = new Map<number, THREE.Vector3>();

  /** La pecora colpita vola di `dist` metri verso (dx,dz). Solo grafica: per la simulazione resta dov'era. */
  fling(id: number, dx: number, dz: number, dist: number): void {
    this.flights.set(id, { dx, dz, dist });
  }

  /** Dove si vede il corpo di chi è caduto in (x,z), `t` secondi dopo il colpo. */
  landing(id: number, x: number, z: number, t: number): { x: number; z: number } {
    const f = this.flights.get(id);
    if (!f || t <= 0) return { x, z };
    const k = f.dist * (1 - (1 - Math.min(1, t / FLIGHT)) ** 2);
    return { x: x + f.dx * k, z: z + f.dz * k };
  }

  /** Movimento di ogni copia per le parti elastiche (`bouncy`) e per il muso (`lively`). */
  private readonly live = new Map<THREE.InstancedMesh, THREE.InstancedInterleavedBuffer>();

  private enliven(mesh: THREE.InstancedMesh, size: number): void {
    // La forma resta quella condivisa tra le partite: di nuovo c'è solo il movimento.
    const own = new THREE.BufferGeometry();
    own.setIndex(mesh.geometry.index);
    for (const [name, a] of Object.entries(mesh.geometry.attributes)) own.setAttribute(name, a);
    own.boundingSphere = mesh.geometry.boundingSphere;
    const live = new THREE.InstancedInterleavedBuffer(new Float32Array(this.n * size), size);
    live.setUsage(THREE.DynamicDrawUsage);
    // Il muso ha due numeri in più, bocca e guance (`mood`).
    own.setAttribute('live', new THREE.InterleavedBufferAttribute(live, Math.min(4, size), 0));
    if (size > 4) own.setAttribute('mood', new THREE.InterleavedBufferAttribute(live, size - 4, 4));
    mesh.geometry = own;
    this.live.set(mesh, live);
  }

  /** Accoda una copia: si disegnano solo le parti che servono davvero. */
  private put(mesh: THREE.InstancedMesh, m: THREE.Matrix4, color?: THREE.Color, live?: Float32Array): void {
    const i = mesh.count++;
    mesh.setMatrixAt(i, m);
    if (color) mesh.setColorAt(i, color);
    if (live) this.live.get(mesh)!.set(live, i * live.length);
  }

  /** Lana (3 numeri) e muso (6) della pecora che si sta disegnando. */
  private readonly fleece = new Float32Array(3);
  private readonly mug = new Float32Array(6);
  private bangs: Bang[] = [];

  /** Un colpo forte in (x, z): a tutte si sbarrano gli occhi, agenti compresi. */
  startle(x: number, z: number): void {
    this.bangs.push({ x, z, at: this.now });
  }

  /** L'abbeveratoio: chi ci bruca davanti beve, chiunque sia. */
  trough: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
  /** Musi a mollo in questo fotogramma. */
  readonly sips: Sip[] = [];

  /** Su che cosa si cammina in un punto. */
  surface: (x: number, z: number) => Surface = () => 'grass';
  /** Zoccoli che toccano terra in questo fotogramma: li fa suonare `Sfx.steps`. */
  readonly footfalls: Footfall[] = [];

  /** Quanto il muso di chi abbassa la testa in (x,z) sta sopra l'acqua, da 0 a 1. */
  private overWater(x: number, z: number): number {
    const t = this.trough;
    if (!t) return 0;
    return clamp(Math.min(x - t.minX, t.maxX - x, z - t.minZ, t.maxZ - z) / 0.2 + 0.4, 0, 1);
  }

  /**
   * `still`: la partita è ferma (pausa o risultati). Le velocità restano quelle dell'ultimo istante, ma nessuna
   * pecora si sposta: le zampe si fermano e restano solo i piccoli movimenti di chi sta fermo.
   */
  update(sim: SimView, alpha: number, dt: number, hideId: number, camera?: THREE.Camera, still = false): void {
    for (const m of this.meshes) m.count = 0;
    this.sips.length = 0;
    this.footfalls.length = 0;
    this.tips.clear();
    if (camera) this.frustum.setFromProjectionMatrix(this.mTmp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const now = sim.time;
    this.now = now;
    if (still) this.idle += dt;
    const clock = now + this.idle;
    // Rivedendo una partita il tempo può tornare indietro.
    this.bangs = this.bangs.filter((b) => now >= b.at && now - b.at < SHOCK_TIME);
    const markerColor = new THREE.Color();
    for (let i = 0; i < this.n; i++) {
      const sh = sim.sheep[i];
      const a = this.anim[i];
      let x = lerp(sh.px, sh.x, alpha);
      let z = lerp(sh.pz, sh.z, alpha);
      const dead = sh.alive ? 0 : Math.max(0, now - sh.deathTime);
      const flight = sh.alive ? undefined : this.flights.get(i);
      if (flight) ({ x, z } = this.landing(i, x, z, dead));
      const taken = sh.alive ? null : this.taken(i, x, z, now);
      if (taken) ({ x, z } = taken);
      const simYaw = sh.pyaw + wrapAngle(sh.yaw - sh.pyaw) * alpha;
      const agent = sh.agent;
      const aimP = agent && sh.alive ? Math.min(1, agent.aimT / sim.cfg.agent.drawTime) : 0;
      // Con la pistola in pugno tutto il corpo si gira verso il bersaglio.
      const aim = THREE.MathUtils.smoothstep(aimP, 0, 1);
      const yaw = simYaw + sh.headYaw * aim;
      const headYaw = sh.headYaw * (1 - aim);
      const speed = still ? 0 : Math.hypot(sh.vx, sh.vz);
      a.speed = lerp(a.speed, speed, Math.min(1, dt * 10));
      const rate = cadence(a.speed);
      const before = a.phase;
      a.phase += dt * rate;
      a.x = x;
      a.z = z;
      a.yaw = simYaw;

      // Chi è fuori dall'inquadratura non si disegna. La telecamera è quella del fotogramma prima: il raggio è largo apposta.
      this.sphere.center.set(x, 0.8, z);
      const skip = i === hideId || this.unseen.has(i) || !!taken?.gone;
      const hidden = skip || (camera !== undefined && !this.frustum.intersectsSphere(this.sphere));
      const cast = !skip && (camera === undefined
        || this.frustum.intersectsSphere(this.castSphere.set(this.castSphere.center.set(x - SUN.x * 1.8, 0.5, z - SUN.z * 1.8), 3.5)));
      const moving = Math.min(1, a.speed / 1.2);
      const running = Math.min(1, Math.max(0, (a.speed - 2) / 2));
      let bob = lift(a.phase) * (0.04 * moving + 0.14 * running);
      let roll = 0;
      let drop = 0;
      let legSwingK = 0.55 * moving + 0.25 * running;
      let legUp = 0;
      let flip = 0;
      let tuck = 0;
      const toss = lerpToss(sh.ptoss, sh.toss, alpha);
      const up = aloftHeight(toss, sim.cfg);
      a.up = up;
      const jump = sh.alive ? lerpPhase(sh.pjump, sh.jump, alpha) : 0;
      this.dust.track(i, x, z, simYaw, a.speed, sh.alive && jump === 0 && toss === 0);
      this.droppings.track(i, x, z, simYaw, now, sh.alive && jump === 0 && toss === 0);
      if (jump > 0) legSwingK = 0;
      if (jump > 0 && jump <= 1) {
        // In aria: muso su allo stacco, giù prima di toccare terra; zampe distese.
        bob = 4 * jump * (1 - jump) * sim.cfg.jump.height;
        flip = -0.35 * Math.sin(jump * Math.PI * 2);
        tuck = -0.7 * Math.sin(jump * Math.PI);
      } else if (jump > 1) {
        // Rotolata: capriola in avanti, raccolta e vicina a terra.
        const k = jump - 1;
        flip = Math.PI * 2 * k * (1.4 - 0.4 * k);
        tuck = 1.5 * Math.min(1, Math.sin(k * Math.PI) * 2);
        bob = 0;
        drop = -0.12 * Math.sin(k * Math.PI);
      }
      // In corsa il corpo beccheggia.
      let rock = Math.sin(a.phase * 2) * 0.05 * (jump > 0 ? 0 : running);
      const dancing = sh.alive ? lerpDance(sh.pdance, sh.dance, alpha) : 0;
      if (dancing > 0) a.danceAt = dancing;
      // Il rumore nasce qui, dalle stesse zampe che si disegnano: nel fotogramma in cui lo zoccolo tocca.
      if (sh.alive && !still && speed > SHUFFLE && a.speed > SHUFFLE && jump === 0 && dancing === 0 && toss === 0) {
        for (const b of beats(before, a.phase, rate)) this.footfalls.push({ ...b, id: i, x, z, effort: effort(a.speed), surface: this.surface(x, z), own: i === this.self });
      }
      a.danceK = !sh.alive || jump > 0 ? 0 : clamp(a.danceK + (dancing > 0 ? dt : -dt) * 8, 0, 1);
      const dance = a.danceK > 0 ? dancePose(a.danceAt) : null;
      const dk = a.danceK;
      if (dance) {
        bob += dance.hop * dk;
        roll = dance.roll * dk;
        legSwingK *= 1 - dk * 0.6;
      }
      a.carryK = clamp(a.carryK + (sh.alive && sh.carrying >= 0 ? dt : -dt) * 5, 0, 1);
      const ck = sh.alive ? THREE.MathUtils.smoothstep(a.carryK, 0, 1) : 0;
      a.snipK = clamp(a.snipK + (sh.alive && sh.shearing >= 0 ? dt : -dt) * 6, 0, 1);
      const sk = sh.alive && aim === 0 ? THREE.MathUtils.smoothstep(a.snipK, 0, 1) : 0;
      const rear = (dance ? dance.rear * dk : 0) + CARRY_REAR * ck;
      let bodyYaw = yaw + (dance ? dance.yaw * dk : 0);
      // Presa: si dimena tutta, scalciando. Vale per chiunque, e dipende solo da numero e tempo.
      const aloft = isAloft(toss);
      let kick = 0;
      if (sh.alive && toss > 0) {
        legSwingK = 0;
        rock = 0;
        const t = now + i * 1.7;
        const held = toss <= HELD ? toss : 0;
        kick = aloft ? 1 : 0.4;
        roll = held * (0.26 * Math.sin(t * 9) + 0.12 * Math.sin(t * 5.3));
        flip = held * 0.2 * Math.sin(t * 7.1);
        bodyYaw += held * 0.24 * Math.sin(t * 6.2);
        // In volo gira su sé stessa, poi fa un altro giro a terra.
        if (toss > HELD) roll = Math.PI * 2 * (aloft ? toss - HELD : 1 - (1 - (toss - FLYING)) ** 2);
        bob = toss > FLYING ? 0.12 * Math.sin((toss - FLYING) * Math.PI) : 0;
      }
      if (!sh.alive) {
        const t = dead;
        const k = Math.min(1, t / (flight ? FLIGHT : 0.45));
        roll = Math.PI * k;
        bob = Math.sin(k * Math.PI) * (flight ? FLIGHT_HEIGHT : 0.7);
        if (flight) {
          // Si ribalta dalla parte in cui vola: una capriola se è spinta avanti o indietro, di fianco altrimenti.
          const ahead = flight.dx * Math.sin(yaw) + flight.dz * Math.cos(yaw);
          const aside = flight.dx * Math.cos(yaw) - flight.dz * Math.sin(yaw);
          roll *= aside > 0 ? -1 : 1;
          if (Math.abs(ahead) > 0.5) flip = Math.sign(ahead) * Math.PI * 2 * k;
        }
        drop = -0.18 * k;
        legSwingK = 0;
        rock = 0;
        legUp = Math.sin(t * 25) * Math.exp(-t * 2) * 0.5;
      }

      bob += up + (taken?.y ?? 0);

      const kicked = now - a.shotAt;
      const recoil = sh.alive && kicked >= 0 && kicked < RECOIL.time ? (1 - kicked / RECOIL.time) ** 2 : 0;
      if (recoil > 0) {
        rock -= RECOIL.rear * recoil;
        x -= Math.sin(yaw) * RECOIL.back * recoil;
        z -= Math.cos(yaw) * RECOIL.back * recoil;
      }

      // Elasticità: dal passo e dal salto, che tutti vedono. In mira no: la pistola deve restare ferma.
      if (a.jump > 0 && jump === 0) a.landAt = now;
      a.jump = jump;
      const loose = sh.alive ? 1 - aim : 0;
      const gait: Gait = {
        id: i, clock, phase: dance ? a.danceAt * DANCE_BEATS * Math.PI : a.phase, moving: Math.max(moving, dk, kick) * loose, running: Math.max(running, kick * 0.8) * loose,
        jump, landed: now >= a.landAt ? now - a.landAt : 99, graze: Math.max(0, -sh.headPitch), shock: sh.alive ? Math.max(kick, shock(i, x, z, now, this.bangs)) : 0,
      };
      const press = squash(gait) * loose;
      const { look } = a;

      // corpo
      this.q.setFromEuler(this.e.set(rock, bodyYaw, 0, 'YXZ'));
      this.mBody.compose(this.v.set(x, bob + drop, z), this.q, this.s.set(look.size * look.wide * (1 + press * 0.5), look.size * (1 - press), look.size * (1 + press * 0.5)));
      if (roll !== 0) {
        this.mTmp.makeTranslation(0, 0.75, 0);
        this.mBody.multiply(this.mTmp);
        this.mTmp.makeRotationZ(roll);
        this.mBody.multiply(this.mTmp);
        this.mTmp.makeTranslation(0, -0.75, 0);
        this.mBody.multiply(this.mTmp);
      }
      if (flip !== 0) {
        this.mTmp.makeTranslation(0, 0.72, 0);
        this.mBody.multiply(this.mTmp);
        this.mTmp.makeRotationX(flip);
        this.mBody.multiply(this.mTmp);
        this.mTmp.makeTranslation(0, -0.72, 0);
        this.mBody.multiply(this.mTmp);
      }
      if (rear !== 0) {
        // In piedi: ruota attorno alle anche.
        this.mTmp.makeTranslation(0, HIP_Y, HIP_Z);
        this.mBody.multiply(this.mTmp);
        this.mTmp.makeRotationX(-rear);
        this.mBody.multiply(this.mTmp);
        this.mTmp.makeTranslation(0, -HIP_Y, -HIP_Z);
        this.mBody.multiply(this.mTmp);
      }
      const away = camera ? Math.hypot(camera.position.x - x, camera.position.z - z) : 0;
      const far = this.light || away > FAR;
      sway(gait, this.fleece);
      if (!sh.alive) this.fleece.fill(0);
      // Lana: tosandola si assottiglia, poi resta la pelle. Vale per tutte: di diverso ci sono solo gli occhiali.
      const bare = bareness(sh.shear, sim.cfg);
      const cut = sh.shear < SHORN ? (this.unaware && i === this.self ? 0 : sh.shear) : 0;
      const nude = bare > 0.5;
      // Ricrescendo, la lana rispunta sottile e si gonfia.
      const slim = Math.max(bare, cut * 0.75);
      const coat = slim > 0 ? this.coat.copy(a.tint).lerp(BLUSH, slim) : a.tint;
      this.mWool.copy(this.mBody);
      if (slim > 0) {
        const [sx, sy, sz] = [lerp(1, SLIM.x, slim), lerp(1, SLIM.y, slim), lerp(1, SLIM.z, slim)];
        this.mTmp.makeScale(sx, sy, sz).setPosition(0, CORE.y * (1 - sy), CORE.z * (1 - sz));
        this.mWool.multiply(this.mTmp);
      }
      if (nude && !hidden) {
        this.put(this.bareBody, this.mBody, sh.scorched ? SOOT : WHITE);
        for (const at of this.scrapsAt[i % this.scrapsAt.length]) this.put(this.scraps, this.mPart.multiplyMatrices(this.mBody, at), sh.scorched ? SOOT : a.tint);
      } else if (!hidden) this.put(sh.scorched ? this.bodySooty : away > VERY_FAR || (this.light && away > FAR) ? this.bodyFar : far ? this.bodyMid : this.body, this.mWool, coat, this.fleece);
      if (cast) this.put(this.castBody, this.mWool);

      // testa
      const curl = Math.max(0, tuck) / 1.5;
      const headPitch = lerp(sh.headPitch, -1, curl);
      const graze = Math.max(0, -headPitch);
      const bleating = sh.alive && !still && now < sh.bleatUntil;
      const bleatShake = bleating ? Math.sin(now * 40) * 0.08 : 0;
      const chew = sh.grazing ? Math.sin(chewPhase(i, clock)) * 0.05 : 0;
      const breath = still && sh.alive ? Math.sin(this.idle * 1.8 + i * 1.7) * 0.025 * Math.min(1, this.idle) : 0;
      this.mHead.copy(this.mBody);
      // All'abbeveratoio la testa si ferma sull'acqua invece di scendere all'erba.
      const noseX = x + Math.sin(bodyYaw + headYaw * 0.4) * NOSE;
      const noseZ = z + Math.cos(bodyYaw + headYaw * 0.4) * NOSE;
      const sip = sh.alive && graze > 0 && tuck === 0 ? this.overWater(noseX, noseZ) * Math.min(1, graze) : 0;
      if (sip > 0.6 && sh.grazing) this.sips.push({ x: noseX, z: noseZ, k: (sip - 0.6) / 0.4 });
      const headY = 1.08 - graze * 0.5 + sip * SIP_LIFT;
      const headZ = 0.62 + graze * 0.2;
      this.mTmp.makeTranslation(0, headY, headZ);
      this.mHead.multiply(this.mTmp);
      // Il muso è già inclinato: brucando basta metà della rotazione.
      const pitch = headPitch < 0 ? headPitch * 0.5 : headPitch;
      this.q.setFromEuler(this.e.set(-(pitch + (bleating ? 0.35 : 0)) + chew + breath + rear * 0.7 + (dance ? dance.nod * dk : 0), headYaw * (1 - curl), bleatShake, 'YXZ'));
      this.mTmp.makeRotationFromQuaternion(this.q);
      this.mHead.multiply(this.mTmp);
      // occhiali, auricolare e pistola (solo agenti rivelati)
      const revealed = sim.isRevealed(sh);
      let gS = 0;
      if (revealed) gS = aimP > 0 ? easeOutBack(Math.min(1, aimP * 1.6)) : 1;
      if (!sh.alive && agent) gS = 1; // da morto si scopre l'agente
      const gunS = aimP > 0 && sh.alive ? easeOutBack(Math.min(1, aimP)) : 0;

      // orecchie e mandibola: la lana e il muso non sanno chi è un agente
      a.chew = sh.alive && sh.grazing ? Math.min(1, a.chew + dt * 2) : Math.max(0, a.chew - dt * 0.4);
      // Bruca, o rumina da ferma. Il ghigno di chi è svelato è steso sul muso: lì la mandibola sta ferma.
      const munching = sh.alive ? Math.max(a.chew, ruminate(i, clock) * (1 - moving)) * clamp(1 - gS, 0, 1) : 0;
      const bite = chewPhase(i, clock);
      const jawX = Math.sin(bite) * 0.03 * munching;
      const jawY = -Math.max(0, Math.cos(bite * 2 + 0.6)) * 0.024 * munching;
      earAngles(gait, look.ears, this.mug);
      if (!sh.alive) this.mug.set([look.ears[0] + 0.5, look.ears[1] + 0.5]);
      this.mug[2] = jawX;
      this.mug[3] = jawY;
      // Il ghigno di chi è svelato è steso sul muso chiuso: finché c'è, bocca e guance restano a riposo.
      a.scare = lerp(a.scare, sh.alive ? Math.max(running, kick) : 1, Math.min(1, dt * 6));
      const mouthFree = sh.alive ? clamp(1 - gS, 0, 1) : 1;
      const open = (bleating ? 0.75 + Math.sin(now * 40) * 0.15 : a.scare * 0.9) * mouthFree;
      const full = a.chew * (1 + Math.sin(bite) * 0.12) * (1 - open) * mouthFree;
      this.mug[4] = open;
      this.mug[5] = full;
      if (!hidden) {
        this.put(far ? this.headFar : this.head, this.mHead, undefined, this.mug);
        // Senza lana anche la testa resta nuda: via cuffia, ciuffi e fiore.
        if (nude) this.put(this.bareCap, this.mHead, sh.scorched ? SOOT : WHITE);
        else this.put(sh.scorched ? this.capSooty : far ? this.capFar : this.cap, this.mHead, coat, this.fleece);
        for (const t of nude ? [] : look.tufts) {
          this.q.setFromEuler(this.e.set(t.tilt - this.fleece[1] * 7, 0, t.lean - this.fleece[0] * 7, 'XYZ'));
          this.mPart.copy(this.mHead).multiply(this.mTmp.compose(this.v.set(t.x, t.y, t.z), this.q, this.s.setScalar(t.size)));
          this.put(this.tufts, this.mPart, sh.scorched ? SOOT : a.tint);
        }
        if (hasFlower(sh.id) && !sh.scorched && !nude) {
          this.q.setFromEuler(this.e.set(-0.5, 0.75, 0.2 + this.fleece[0] * 4, 'YXZ'));
          this.mPart.copy(this.mHead).multiply(this.mTmp.compose(this.v.set(0.225, 0.365 + this.fleece[1] * 0.7, 0.195), this.q, this.s.setScalar(1)));
          this.put(this.flowers, this.mPart, FLOWER);
        }
      }
      if (cast) this.put(this.castHead, this.mHead);

      // collo: teso dal petto alla nuca, così la testa non si stacca quando bruca
      const ny = headY - NECK_Y;
      const nz = headZ - NECK_Z;
      this.mPart.copy(this.mBody);
      this.q.setFromEuler(this.e.set(-Math.atan2(ny, nz), 0, 0, 'XYZ'));
      const thin = nude ? 1 : 1 - 0.32 * slim;
      this.mTmp.compose(this.v.set(0, NECK_Y, NECK_Z), this.q, this.s.set(thin, thin, Math.hypot(ny, nz)));
      this.mPart.multiply(this.mTmp);
      if (!hidden) this.put(nude ? this.bareNeck : far ? this.neckFar : this.neck, this.mPart, nude ? WHITE : coat);
      if (cast) this.put(this.castNeck, this.mPart);

      // zampe: da morta restano all'aria, divaricate e rigide
      const stiff = sh.alive ? 0 : Math.min(1, Math.max(0, now - sh.deathTime) / 0.45);
      for (let l = 0; l < 4; l++) {
        const [lx, lz] = LEGS[l];
        const sign = l === 0 || l === 3 ? 1 : -1;
        const swing = Math.sin(a.phase) * legSwingK * sign + legUp * sign + tuck * (lz > 0 ? 1 : -1) - 0.35 * stiff * Math.sign(lz)
          + (dance ? dance.legs[l] * dk : 0) + (lz < 0 ? rear : CARRY_ARMS * ck) + kick * 0.75 * Math.sin((now + i) * 19 + l * 2.1);
        this.mPart.copy(this.mBody);
        if (l === GUN_LEG && aim > 0) {
          // La zampa si alza in avanti, un po' in fuori per non coprire il muso.
          this.q.setFromEuler(this.e.set(lerp(swing, -AIM_LIFT - sh.headPitch * 0.6 - recoil * RECOIL.lift, aim), -0.12 * aim, 0, 'YXZ'));
          this.mTmp.compose(this.v.set(lerp(lx, -0.33, aim), lerp(0.52, 0.72, aim), lerp(lz, 0.46, aim)), this.q, this.s.set(1, 1, 1));
          this.mPart.multiply(this.mTmp);
          this.mArm.copy(this.mPart);
        } else if (l === GUN_LEG && sk > 0) {
          // Le forbici: la zampa va su e giù lungo il fianco dell'altra.
          this.q.setFromEuler(this.e.set(lerp(swing, -SNIP_LIFT + 0.16 * Math.sin(now * 5), sk), 0.22 * Math.sin(now * 2.3) * sk, 0, 'YXZ'));
          this.mTmp.compose(this.v.set(lerp(lx, -0.24, sk), lerp(0.52, 0.66, sk), lerp(lz, 0.46, sk)), this.q, this.s.set(1, 1, 1));
          this.mPart.multiply(this.mTmp);
          this.mArm.copy(this.mPart);
        } else {
          this.mTmp.makeTranslation(lx, 0.52, lz);
          this.mPart.multiply(this.mTmp);
          this.mTmp.makeRotationFromEuler(this.e.set(swing, 0, 0.38 * stiff * Math.sign(lx), 'ZXY'));
          this.mPart.multiply(this.mTmp);
        }
        // Appena la lana si assottiglia serve la zampa con la coscia: l'altra resterebbe staccata dal corpo.
        if (slim > 0.15 && !hidden) this.put(this.bareLegs, this.mPart, sh.scorched ? SOOT : WHITE);
        else if (!hidden) this.put(far ? this.legsFar : this.legs, this.mPart);
        if (cast) this.put(this.castLegs, this.mPart);
      }

      // muso: palpebre, pupille e bocca. Solo da ciò che tutti vedono, uguale per agenti e pecore vere.
      const showEyes = Math.max(0, 1 - gS);
      const wide = gait.shock;
      // Occhiata di sbieco: pupille di lato e palpebre a mezz'asta, tranne quando è spaventata.
      const sly = sh.alive ? sideEye(i, clock) * (1 - Math.max(a.scare, wide)) : 0;
      const rest = lerp(lerp(a.face.lid, Math.max(a.face.lid, -0.35), Math.abs(sly)), -1.25, Math.max(a.scare, wide));
      const lid = lerp(rest, 1.15, sh.alive ? blink(i, clock) * (1 - wide) : 0);
      const bulge = 1 + 0.17 * wide + 0.05 * a.scare;
      const dot = 1 - 0.3 * wide;
      for (let k = 0; k < 2 && !hidden && showEyes > 0.001; k++) {
        const side = k === 0 ? 1 : -1;
        const gaze = k === 0 ? a.face.left : a.face.right;
        const calm = (1 - Math.max(a.scare * 0.8, wide)) * (1 - Math.abs(sly));
        this.mEye.copy(this.mHead);
        this.mTmp.makeTranslation(side * EYE.x, EYE.y, EYE.z + (sh.alive ? 0.02 * wide : 0));
        this.mEye.multiply(this.mTmp);
        this.mTmp.makeScale(showEyes * bulge, showEyes * bulge, showEyes * bulge);
        this.mEye.multiply(this.mTmp);
        this.put(this.eyes, this.mEye);
        if (!sh.alive) continue; // al posto di pupilla e palpebra c'è la X
        this.q.setFromEuler(this.e.set(gaze[1] * calm, side * 0.22 * (1 - Math.abs(sly)) + gaze[0] * calm + sly * 0.62, 0, 'YXZ'));
        this.mPart.copy(this.mEye).multiply(this.mTmp.compose(this.v.set(0, 0, 0), this.q, this.s.set(dot, dot, 1)));
        // A palpebra calata la pupilla, che sporge, la bucherebbe.
        if (lid < 0.5) this.put(this.pupils, this.mPart);
        this.q.setFromEuler(this.e.set(lid, side * 0.22, 0, 'YXZ'));
        this.mPart.copy(this.mEye).multiply(this.mTmp.makeRotationFromQuaternion(this.q));
        this.put(this.lids, this.mPart);
      }
      if (!sh.alive && !hidden) {
        // Compare con uno scatto appena colpita. Vale per tutte, agenti compresi.
        const pop = easeOutBack(Math.min(1, Math.max(0, now - sh.deathTime) / 0.25));
        for (const side of [1, -1]) {
          this.q.setFromEuler(agent ? this.e.set(LENS.rx, side * LENS.ry, 0, 'XYZ') : this.e.set(0, side * 0.22, 0, 'YXZ'));
          const at = agent ? LENS : EYE;
          this.mTmp.compose(this.v.set(side * at.x, at.y, at.z), this.q, agent ? this.s.set(pop * 0.8, pop * 0.8, 0.6) : this.s.set(pop, pop, 1));
          this.mPart.copy(this.mHead).multiply(this.mTmp);
          this.put(this.crosses, this.mPart, agent ? CROSS_LENS : CROSS_EYE);
        }
      }
      if (!hidden) {
        // Sorriso, denti ed erba seguono la pelle del muso. Da lontano il sorriso non si vede.
        if (open > 0.05) this.put(this.mouth, this.mHead, undefined, this.mug);
        if (!far && open < 0.5 && mouthFree > 0.5) this.put(this.smile, this.mHead, undefined, this.mug);
        if (full > 0.02) this.put(this.grass, this.mHead, undefined, this.mug);
        // L'agente morto perde il ghigno: la lingua penzola da un lato.
        if (!sh.alive && agent) this.put(this.tongue, this.mHead);
      }

      if (gS > 0.001 && !hidden) {
        this.mPart.copy(this.mHead);
        this.mTmp.makeScale(gS, gS, gS);
        this.mPart.multiply(this.mTmp);
        this.put(this.glasses, this.mPart);
        this.put(this.earpiece, this.mPart);
        if (nude) this.put(this.earpiece2, this.mPart);
        if (sh.alive) this.put(this.grin, this.mPart);
      }
      if (gunS > 0.001 && (!hidden || cast)) {
        // Stretta nello zoccolo: segue la zampa e resta parallela al terreno.
        this.mPart.copy(this.mArm);
        this.q.setFromEuler(this.e.set(AIM_LIFT, 0.12, 0, 'XYZ'));
        this.mTmp.compose(this.v.set(0, -0.52, 0.01), this.q, this.s.setScalar(gunS * 1.15));
        this.mPart.multiply(this.mTmp);
        if (!hidden) {
          this.put(this.gun, this.mPart);
          this.tips.set(i, new THREE.Vector3(0, 0.105, 0.36).applyMatrix4(this.mPart));
        }
        if (cast) this.put(this.castGun, this.mPart);
      }

      if (sk > 0.01 && !hidden) {
        const open = 0.12 + 0.3 * Math.abs(Math.sin((now * Math.PI) / SNIP));
        for (const side of [1, -1]) {
          this.q.setFromEuler(this.e.set(SNIP_LIFT, side * open, 1.1, 'XZY'));
          this.mTmp.compose(this.v.set(0, -0.6, 0.03), this.q, this.s.set(side * sk * 1.6, sk * 1.6, sk * 1.6));
          this.put(this.shears, this.mPart.copy(this.mArm).multiply(this.mTmp));
        }
      }

      // ombra
      const sScale = sh.alive ? Math.max(0.55, 1 - bob * 0.6) : 1.1;
      this.q.setFromEuler(this.e.set(0, bodyYaw, 0, 'XYZ'));
      this.mPart.compose(this.v.set(x, 0.03, z), this.q, this.s.set(sScale, 1, sScale));
      if (!hidden) this.put(this.shadow, this.mPart);

      // il cerchio di chi gioca: resta a terra anche mentre salta
      if (i === this.self && sh.alive && !hidden) {
        this.putRing(x, z);
        // Se un'altra pecora la copre il cerchio non basta. In mira no: starebbe davanti al mirino.
        const want = camera && aimP === 0 && toss === 0 && sh.carrying < 0 && this.covered(sim, i, camera) ? 1 : 0;
        this.cover = clamp(this.cover + Math.sign(want - this.cover) * dt * 6, 0, 1);
        if (this.cover > 0) {
          this.mPart.compose(this.v.set(x, 1.95 + bob, z), this.q.identity(), this.s.setScalar(0.6 * this.cover));
          this.put(this.markerEdges, this.mPart);
          this.put(this.markers, this.mPart, markerColor.set(0xfff6dc));
        }
      }

      if (i === this.reach && sh.alive && toss === 0 && !hidden) this.put(this.spot, this.mPart.makeTranslation(x, 0.055, z));

      // frecce sugli agenti: per chi guarda, o dal pannello di debug
      const mark = this.marks.get(i) ?? (this.showAgents && agent ? (sh.role === 'player' ? '#3fa9ff' : '#ff3b3b') : undefined);
      if (mark && sh.alive && !hidden) {
        // Da lontano cresce, così resta leggibile sul telefono.
        const size = camera ? Math.max(1, Math.hypot(camera.position.x - x, camera.position.y, camera.position.z - z) / 11) : 1;
        const y = up + 1.75 + size * (0.45 + Math.sin(now * 4) * 0.1);
        this.mPart.compose(this.v.set(x, y, z), this.q.identity(), this.s.setScalar(size));
        this.put(this.markerEdges, this.mPart);
        this.put(this.markers, this.mPart, markerColor.set(mark));
      }
    }
    if (this.target) {
      const { x, z, out, charge } = this.target;
      // Rosso: di là ci sono i lupi. Cresce finché il lancio non può partire.
      (this.drop.material as THREE.MeshBasicMaterial).color.set(out ? 0xff3b30 : 0xffc72e);
      const beat = (1 + 0.08 * Math.sin(now * 7)) * (out ? 0.35 + 0.65 * clamp(charge, 0, 1) : 1);
      this.put(this.drop, this.mPart.compose(this.v.set(x, 0.055, z), this.q.identity(), this.s.set(beat, 1, beat)));
    }
    for (const m of this.meshes) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    for (const a of this.live.values()) a.needsUpdate = true;
    this.dust.update(dt);
    this.droppings.update(now);
  }

  /** Il cerchio sotto la propria pecora, o le semilune rosse verso chi ha appena sparato. */
  private putRing(x: number, z: number): void {
    const shots = this.shots.slice(-MAX_SHOTS);
    // Quando l'ultima semiluna svanisce, il cerchio riaffiora.
    const red = clamp(Math.max(0, ...shots.map((s) => s.left)) / CRESCENT_FADE, 0, 1);
    (this.ring.material as THREE.MeshBasicMaterial).opacity = RING_OPACITY * (1 - red);
    (this.crescent.material as THREE.MeshBasicMaterial).opacity = red;
    if (red < 1) this.put(this.ring, this.mPart.makeTranslation(x, 0.05, z));
    for (const s of shots) {
      // Arriva un po' più larga e si stringe: il movimento si nota anche senza guardare in basso.
      const size = 1 + 0.35 * (1 - clamp(s.age / 0.16, 0, 1));
      this.q.setFromEuler(this.e.set(0, Math.atan2(s.x - x, s.z - z), 0, 'XYZ'));
      this.put(this.crescent, this.mPart.compose(this.v.set(x, 0.06, z), this.q, this.s.set(size, 1, size)));
    }
  }

  /** Un'altra pecora viva sta tra la telecamera e la pecora `i`. */
  private covered(sim: SimView, i: number, camera: THREE.Camera): boolean {
    const me = this.anim[i];
    const dx = me.x - camera.position.x;
    const dz = me.z - camera.position.z;
    const len = Math.hypot(dx, dz) || 1;
    return sim.sheep.some((s) => {
      if (s.id === i || !s.alive) return false;
      const ox = s.x - camera.position.x;
      const oz = s.z - camera.position.z;
      const along = (ox * dx + oz * dz) / len;
      return along > 0.5 && along < len - 0.3 && Math.abs(ox * dz - oz * dx) / len < 0.75;
    });
  }

  /** Libera la memoria grafica: a ogni partita se ne crea uno nuovo. */
  dispose(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
    this.dust.dispose();
    this.droppings.dispose();
  }

  /** A che altezza si vede: conta per chi è in braccio o in volo (m). */
  height(i: number): number {
    return this.anim[i].up;
  }

  /** Posizione interpolata (per telecamera e mira). */
  position(i: number): { x: number; z: number; yaw: number } {
    const a = this.anim[i];
    return { x: a.x, z: a.z, yaw: a.yaw };
  }
}

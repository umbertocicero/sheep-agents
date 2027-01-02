import * as THREE from 'three';
import { BARK_BEATS, BARK_TIME, type DogView } from '../sim/dog';
import { approach, clamp, lerp, wrapAngle } from '../sim/math';
import { deadEyeGeometry, DOG, dogGeometry, dogRig, EYE, eyeGeometry, glintGeometry, LID, lidGeometry, tongueGeometry } from './dogGeometry';
import { pace, poseGait, STANDING, type Stance } from './gaitPose';
import { shadowGeometry, softMat } from './geometry';
import type { Rig } from './pelt';
import { feltMat } from './sheepGeometry';
import { bentShadow } from './sunShadow';

/** Asse attorno a cui si ribalta da morto (m). */
const ROLL_Y = 0.4;
/** Da fermo, dopo tanto si siede (s). */
const SIT_AFTER = 1.3;
/** Dopo un abbaio raduna il gregge basso sulle zampe, per tanto (s). */
const HERDING = 7;
/** Da qui in poi basta il modello semplice (m). */
const FAR = 15;

const { smoothstep } = THREE.MathUtils;

/** Quanto è spalancata la bocca `t` secondi dopo l'inizio di un abbaio: un colpo per ogni «bau». */
export function barkOpen(t: number, barks: number = BARK_BEATS.length): number {
  if (t < 0 || t > BARK_TIME) return 0;
  let k = 0;
  for (const b of BARK_BEATS.slice(0, barks)) k = Math.max(k, 1 - Math.abs(t - b - 0.1) / 0.13);
  return k;
}

/** Il cane da pastore. Forma in `dogGeometry.ts`, andatura in `gaitPose.ts`, la stessa dei lupi. */
export class DogRenderer {
  readonly group = new THREE.Group();
  /** Ombra lunga, da mettere nella scena accanto a `group`. */
  readonly cast = new THREE.Group();
  /** Dove è disegnato adesso: il mirino misura da qui. */
  x = 0;
  z = 0;
  /** Grafica leggera: sempre il modello semplice. */
  light = false;
  readonly rig: Rig;
  private readonly mesh: THREE.SkinnedMesh;
  private readonly near = dogGeometry();
  private readonly far = dogGeometry(true);
  private readonly patch: THREE.Mesh;
  private readonly tongue: THREE.Mesh;
  private readonly eyes: THREE.Mesh[] = [];
  private readonly lids: THREE.Mesh[] = [];
  private readonly alive = new THREE.Group();
  private readonly deadEyes = new THREE.Group();
  private phase = 0;
  private speed = 0;
  /** Secondi passati con la partita ferma. */
  private idle = 0;
  /** Da quanto è fermo (s), e quanto è seduto. */
  private rested = 0;
  private readonly stance: Stance = { ...STANDING };
  /** Quanto gira in fretta (rad/s), misurato da ciò che si vede: vale anche online. */
  private spin = 0;
  private yaw: number | null = null;

  constructor() {
    const felt = feltMat({ emissive: 0x1b1a20 }, 0.8, 0.4, 0.3);
    const wet = softMat({ emissive: 0x2a2829 });
    const { rig, skeleton } = dogRig();
    this.rig = rig;
    this.mesh = new THREE.SkinnedMesh(this.near, felt);
    this.mesh.bind(skeleton, new THREE.Matrix4());
    // Le ossa si muovono nel mondo e la pelle le segue: il riquadro calcolato da Three.js non varrebbe.
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.7);

    const [eye, glint, lid, dead] = [eyeGeometry(), glintGeometry(), lidGeometry(), deadEyeGeometry()];
    for (const s of [-1, 1]) {
      const socket = (to: THREE.Group): THREE.Group => {
        const g = new THREE.Group();
        g.position.set(s * EYE.x, EYE.y, EYE.z);
        g.rotation.set(-0.12, s * EYE.yaw, 0, 'YXZ');
        to.add(g);
        return g;
      };
      const open = socket(this.alive);
      const ball = new THREE.Mesh(eye, wet);
      const lidMesh = new THREE.Mesh(lid, felt);
      lidMesh.rotation.order = 'ZXY';
      lidMesh.rotation.z = s * -0.1;
      const socketLid = new THREE.Group();
      socketLid.scale.set(...LID);
      socketLid.add(lidMesh);
      open.add(ball, new THREE.Mesh(glint, wet), socketLid);
      this.eyes.push(ball);
      this.lids.push(lidMesh);
      socket(this.deadEyes).add(new THREE.Mesh(dead, wet));
    }
    this.deadEyes.name = 'deadEyes';
    rig.head.add(this.alive, this.deadEyes);
    this.tongue = new THREE.Mesh(tongueGeometry(), wet);
    rig.jaw.add(this.tongue);

    this.patch = new THREE.Mesh(
      shadowGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x2a3a10, vertexColors: true, transparent: true, opacity: 0.28, depthWrite: false }),
    );
    this.patch.scale.set(0.62, 1, 0.8);
    this.patch.renderOrder = -1;
    this.group.add(rig.root, this.mesh, this.patch);
    this.cast.add(bentShadow(this.far, skeleton));
    this.group.visible = this.cast.visible = false;
  }

  /** `still`: la partita è ferma, quindi il cane non corre né abbaia; ansima e scodinzola soltanto. `eye`: da dove lo si guarda. */
  update(dog: DogView | undefined, now: number, alpha: number, dt: number, still = false, eye?: THREE.Vector3): void {
    this.group.visible = this.cast.visible = !!dog;
    if (!dog) return;
    if (still) this.idle += dt;
    const clock = now + this.idle;
    this.x = lerp(dog.px, dog.x, alpha);
    this.z = lerp(dog.pz, dog.z, alpha);
    const yaw = dog.pyaw + wrapAngle(dog.yaw - dog.pyaw) * alpha;
    const rate = this.yaw === null || dt < 1e-4 || !dog.alive || still ? 0 : clamp(wrapAngle(yaw - this.yaw) / dt, -8, 8);
    this.yaw = yaw;
    this.spin = lerp(this.spin, rate, Math.min(1, dt * 14));
    this.speed = lerp(this.speed, dog.alive && !still ? Math.hypot(dog.vx, dog.vz) : 0, Math.min(1, dt * 10));
    this.phase += pace(this.speed, this.spin, DOG.size) * dt;

    const since = now - dog.barkAt;
    const open = dog.alive && !still ? barkOpen(since, dog.barks) : 0;
    const barking = since >= 0 && since < BARK_TIME;
    const t = dog.alive ? -1 : Math.max(0, now - dog.deathTime);
    const fall = clamp(t / 0.45, 0, 1);

    // ---------------- portamento
    const calm = this.speed < 0.25 && Math.abs(this.spin) < 0.4;
    if (!calm || barking || !dog.alive) this.rested = 0;
    else if (!still) this.rested += dt;
    const s = this.stance;
    const sitting = this.rested > SIT_AFTER || (still && s.sit > 0.5) ? 1 : 0;
    s.sit = dog.alive ? approach(s.sit, sitting, dt * (sitting ? 2.2 : 4.5)) : 0;
    // Come i veri border collie: quando raduna si abbassa e fissa il gregge.
    const herding = dog.alive && !barking && since < HERDING && this.speed > 1 ? 1 : 0;
    s.stalk = approach(s.stalk, herding * 0.45, dt * 2);
    const resting = 1 - smoothstep(this.speed, 0.3, 1.2);
    const glance = Math.sin(clock * 0.7) * Math.sin(clock * 0.31 + 1);
    s.look = dog.alive ? glance * 0.5 * resting + clamp(this.spin * 0.12, -0.3, 0.3) : 0;
    s.tilt = dog.alive ? smoothstep(Math.sin(clock * 0.43), 0.75, 0.95) * 0.3 * resting : 0;
    const pant = 0.3 + Math.sin(clock * 8.5) * 0.05;
    s.jaw = dog.alive ? Math.max(pant, open * 1.15) : 0.75;
    poseGait(this.rig, DOG, { speed: this.speed, spin: this.spin, phase: this.phase, clock, slope: 0 }, s);

    // ---------------- abbaio, coda, orecchie, occhi
    const { rig } = this;
    rig.head.rotation.x -= open * 0.28 - 0.05;
    rig.neck.rotation.x -= open * 0.16;
    rig.chest.rotation.x -= open * 0.05;
    rig.earL.rotation.x += open * 0.3 + Math.sin(this.phase * Math.PI * 4) * 0.12 * (1 - resting);
    rig.earR.rotation.x += open * 0.3 + Math.sin(this.phase * Math.PI * 4 + 0.5) * 0.12 * (1 - resting);
    // Scodinzola contento; seduto la coda spazza il prato.
    const wag = dog.alive ? Math.sin(clock * 11) * lerp(0.42, 0.16, 1 - resting) : 0;
    rig.tail1.rotation.x += 0.62 * (1 - s.sit) * (1 - s.stalk) * (1 - fall);
    rig.tail2.rotation.x += 0.3 * (1 - s.sit) * (1 - s.stalk);
    rig.tail3.rotation.x += 0.28 * (1 - s.sit);
    rig.tail1.rotation.y += wag;
    rig.tail2.rotation.y += Math.sin(clock * 11 - 0.7) * 0.25 * resting * (dog.alive ? 1 : 0);
    rig.tail3.rotation.y += Math.sin(clock * 11 - 1.4) * 0.25 * resting * (dog.alive ? 1 : 0);
    this.alive.visible = dog.alive;
    this.deadEyes.visible = !dog.alive;
    // Un battito ogni tre secondi circa; correndo e radunando stringe gli occhi, abbaiando li spalanca.
    const blink = Math.max(0, 1 - Math.abs(((clock * 0.31) % 1) * 3.2 - 0.1) / 0.1);
    const squint = clamp(0.08 + s.stalk * 0.45 - open * 0.3, 0, 1);
    for (const lid of this.lids) lid.rotation.x = lerp(-0.75, 1.15, Math.max(blink, squint));
    for (const e of this.eyes) e.rotation.set(0, clamp(s.look * 0.5, -0.3, 0.3), 0);
    // Abbaiando la lingua rientra e si stende nella bocca, o bucherebbe il mento.
    this.tongue.scale.set(1, lerp(1, 0.2, open), lerp(1, 0.78, open));
    this.tongue.position.y = open * 0.034;
    this.tongue.rotation.x = Math.sin(clock * 8.5) * 0.04;

    // ---------------- da morto si ribalta a zampe all'aria, come le pecore
    const root = rig.root;
    const roll = fall * Math.PI;
    const hop = open * 0.07 + Math.sin(fall * Math.PI) * 0.6;
    root.scale.setScalar(DOG.size);
    root.rotation.set(0, yaw, roll);
    const aside = Math.sin(roll) * ROLL_Y;
    root.position.set(this.x + Math.cos(yaw) * aside, ROLL_Y * (1 - Math.cos(roll)) + hop + 0.05 * fall, this.z - Math.sin(yaw) * aside);
    if (fall > 0) this.lieDown(t, fall);

    this.patch.position.set(this.x, 0.03, this.z);
    this.patch.rotation.y = yaw;
    this.mesh.boundingSphere!.center.set(this.x, 0.7, this.z);
    this.mesh.geometry = this.light || (eye && Math.hypot(eye.x - this.x, eye.z - this.z) > FAR) ? this.far : this.near;
  }

  /** A zampe all'aria: molli e piegate, con un ultimo calcio. */
  private lieDown(t: number, fall: number): void {
    const { rig } = this;
    const kick = Math.sin(t * 25) * Math.exp(-t * 2) * 0.4;
    for (const [side, s] of [['L', 1], ['R', -1]] as const) {
      rig[`arm${side}`].rotation.x += fall * 0.35 + kick * s;
      rig[`arm${side}`].rotation.z = s * 0.3 * fall;
      rig[`fore${side}`].rotation.x += fall * -0.5;
      rig[`paw${side}`].rotation.x += fall * 1.1;
      rig[`thigh${side}`].rotation.x += fall * 0.1 - kick * s;
      rig[`thigh${side}`].rotation.z = s * 0.36 * fall;
      rig[`toes${side}`].rotation.x += fall * 0.5;
    }
    // La nuca appoggia sul prato e il muso guarda in su, un po' di lato: le X si vedono anche dall'alto.
    rig.neck.rotation.x += fall * 0.2;
    rig.head.rotation.x += fall * 0.85;
    rig.head.rotation.z += fall * 0.3;
  }
}

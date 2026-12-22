import * as THREE from 'three';
import type { Config } from '../config';
import type { Role } from '../sim/types';
import { lerpPhase } from '../sim/jump';
import { lerp, wrapAngle } from '../sim/math';
import {
  flatMat, glassesGeometry, gunGeometry, sheepBodyGeometry, sheepHeadGeometry, sheepJawGeometry, sheepLegGeometry, sheepNeckGeometry,
  shadowGeometry, softMat,
} from './geometry';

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
  bleatUntil: number;
  /** Fase del salto a fine e a inizio tick: 0 = a terra, 0..1 = in aria, 1..2 = rotolata. */
  jump: number;
  pjump: number;
  agent: { aimT: number } | null;
}

export interface SimView {
  readonly time: number;
  readonly sheep: readonly SheepView[];
  readonly cfg: Config;
  isRevealed(s: SheepView): boolean;
}

interface Anim {
  phase: number;
  speed: number;
  x: number;
  z: number;
  yaw: number;
}

const LEGS: [number, number][] = [[0.2, 0.33], [-0.2, 0.33], [0.2, -0.36], [-0.2, -0.36]];

/** Attacco del collo sul petto. */
const NECK_Y = 0.86;
const NECK_Z = 0.4;

/** Zampa anteriore destra: è quella che impugna la pistola. */
const GUN_LEG = 1;
/** Angolo della zampa alzata per mirare (0 = a terra). */
const AIM_LIFT = 1.72;

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/** Tutte le pecore sono identiche: agenti e normali usano le stesse mesh e animazioni. */
export class SheepRenderer {
  readonly group = new THREE.Group();
  private readonly body: THREE.InstancedMesh;
  private readonly head: THREE.InstancedMesh;
  private readonly neck: THREE.InstancedMesh;
  private readonly jaw: THREE.InstancedMesh;
  private readonly legs: THREE.InstancedMesh;
  private readonly glasses: THREE.InstancedMesh;
  private readonly gun: THREE.InstancedMesh;
  private readonly shadow: THREE.InstancedMesh;
  private readonly markers: THREE.InstancedMesh;
  private readonly meshes: THREE.InstancedMesh[];
  private readonly anim: Anim[] = [];
  private readonly n: number;
  showAgents = false;

  private readonly mBody = new THREE.Matrix4();
  private readonly mTmp = new THREE.Matrix4();
  private readonly mHead = new THREE.Matrix4();
  private readonly mPart = new THREE.Matrix4();
  private readonly mArm = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(count: number) {
    this.n = count;
    // Un velo di luce propria tiene chiara la lana anche dal lato in ombra.
    const mat = softMat({ emissive: 0x24262c });
    this.body = new THREE.InstancedMesh(sheepBodyGeometry(), mat, count);
    this.head = new THREE.InstancedMesh(sheepHeadGeometry(), mat, count);
    this.neck = new THREE.InstancedMesh(sheepNeckGeometry(), mat, count);
    this.jaw = new THREE.InstancedMesh(sheepJawGeometry(), mat, count);
    this.legs = new THREE.InstancedMesh(sheepLegGeometry(), mat, count * 4);
    this.glasses = new THREE.InstancedMesh(glassesGeometry(), new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x5f8f78, shininess: 60 }), count);
    this.gun = new THREE.InstancedMesh(gunGeometry(), flatMat(), count);
    this.shadow = new THREE.InstancedMesh(
      shadowGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x2a3a10, vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false }),
      count,
    );
    this.markers = new THREE.InstancedMesh(
      new THREE.ConeGeometry(0.25, 0.5, 4).rotateX(Math.PI),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      count,
    );
    this.meshes = [this.body, this.neck, this.head, this.jaw, this.legs, this.glasses, this.gun, this.shadow, this.markers];
    for (const m of this.meshes) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.shadow.renderOrder = -1;
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      // Variazione di colore legata all'id: aiuta a seguire una pecora, non rivela il ruolo.
      const h = Math.sin(i * 12.9898) * 43758.5453;
      const r = h - Math.floor(h);
      c.setRGB(1, 1, 1).lerp(new THREE.Color(0xd8cbb5), r * 0.8);
      for (const m of [this.body, this.neck, this.head, this.jaw]) m.setColorAt(i, c);
      for (let l = 0; l < 4; l++) this.legs.setColorAt(i * 4 + l, c);
      this.anim.push({ phase: r * 10, speed: 0, x: 0, z: 0, yaw: 0 });
    }
    this.markers.visible = false;
  }

  update(sim: SimView, alpha: number, dt: number, hideId: number): void {
    const now = sim.time;
    const markerColor = new THREE.Color();
    for (let i = 0; i < this.n; i++) {
      const sh = sim.sheep[i];
      const a = this.anim[i];
      const x = lerp(sh.px, sh.x, alpha);
      const z = lerp(sh.pz, sh.z, alpha);
      const simYaw = sh.pyaw + wrapAngle(sh.yaw - sh.pyaw) * alpha;
      const agent = sh.agent;
      const aimP = agent && sh.alive ? Math.min(1, agent.aimT / sim.cfg.agent.drawTime) : 0;
      // Con la pistola in pugno tutto il corpo si gira verso il bersaglio.
      const aim = THREE.MathUtils.smoothstep(aimP, 0, 1);
      const yaw = simYaw + sh.headYaw * aim;
      const headYaw = sh.headYaw * (1 - aim);
      const speed = Math.hypot(sh.vx, sh.vz);
      a.speed = lerp(a.speed, speed, Math.min(1, dt * 10));
      a.phase += dt * (4 + a.speed * 5.5) * Math.min(1, a.speed / 0.3);
      a.x = x;
      a.z = z;
      a.yaw = simYaw;

      const hidden = i === hideId;
      const moving = Math.min(1, a.speed / 1.2);
      const running = Math.min(1, Math.max(0, (a.speed - 2) / 2));
      let bob = Math.abs(Math.sin(a.phase)) * (0.04 * moving + 0.14 * running);
      let roll = 0;
      let drop = 0;
      let legSwingK = 0.55 * moving + 0.25 * running;
      let legUp = 0;
      let flip = 0;
      let tuck = 0;
      const jump = sh.alive ? lerpPhase(sh.pjump, sh.jump, alpha) : 0;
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
      if (!sh.alive) {
        const t = Math.max(0, now - sh.deathTime);
        const k = Math.min(1, t / 0.45);
        roll = Math.PI * k;
        bob = Math.sin(k * Math.PI) * 0.7;
        drop = -0.26 * k;
        legSwingK = 0;
        rock = 0;
        legUp = Math.sin(t * 25) * Math.exp(-t * 2) * 0.5;
      }

      // corpo
      this.q.setFromEuler(this.e.set(rock, yaw, 0, 'YXZ'));
      this.mBody.compose(this.v.set(x, bob + drop, z), this.q, this.s.set(1, 1, 1));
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
      if (hidden) {
        this.body.setMatrixAt(i, this.zero);
      } else this.body.setMatrixAt(i, this.mBody);

      // testa
      const curl = Math.max(0, tuck) / 1.5;
      const headPitch = lerp(sh.headPitch, -1, curl);
      const graze = Math.max(0, -headPitch);
      const bleating = sh.alive && now < sh.bleatUntil;
      const bleatShake = bleating ? Math.sin(now * 40) * 0.08 : 0;
      const chew = sh.grazing ? Math.sin(now * 9 + i) * 0.05 : 0;
      this.mHead.copy(this.mBody);
      const headY = 1.04 - graze * 0.61;
      const headZ = 0.66 + graze * 0.12;
      this.mTmp.makeTranslation(0, headY, headZ);
      this.mHead.multiply(this.mTmp);
      this.q.setFromEuler(this.e.set(-(headPitch + (bleating ? 0.35 : 0)) + chew, headYaw * (1 - curl), bleatShake, 'YXZ'));
      this.mTmp.makeRotationFromQuaternion(this.q);
      this.mHead.multiply(this.mTmp);
      this.head.setMatrixAt(i, hidden ? this.zero : this.mHead);

      // mandibola: aperta belando, mastica brucando
      const open = bleating ? 0.42 + Math.sin(now * 40) * 0.1 : sh.alive && sh.grazing ? 0.1 + Math.sin(now * 9 + i) * 0.1 : 0;
      this.mPart.copy(this.mHead);
      this.mTmp.makeTranslation(0, -0.098, 0.2);
      this.mPart.multiply(this.mTmp);
      this.mTmp.makeRotationX(open);
      this.mPart.multiply(this.mTmp);
      this.jaw.setMatrixAt(i, hidden ? this.zero : this.mPart);

      // collo: teso dal petto alla nuca, così la testa non si stacca quando bruca
      const ny = headY - NECK_Y;
      const nz = headZ - NECK_Z;
      this.mPart.copy(this.mBody);
      this.q.setFromEuler(this.e.set(-Math.atan2(ny, nz), 0, 0, 'XYZ'));
      this.mTmp.compose(this.v.set(0, NECK_Y, NECK_Z), this.q, this.s.set(1, 1, Math.hypot(ny, nz)));
      this.mPart.multiply(this.mTmp);
      this.neck.setMatrixAt(i, hidden ? this.zero : this.mPart);

      // zampe: da morta restano all'aria, divaricate e rigide
      const stiff = sh.alive ? 0 : Math.min(1, Math.max(0, now - sh.deathTime) / 0.45);
      for (let l = 0; l < 4; l++) {
        const [lx, lz] = LEGS[l];
        const sign = l === 0 || l === 3 ? 1 : -1;
        const swing = Math.sin(a.phase) * legSwingK * sign + legUp * sign + tuck * (lz > 0 ? 1 : -1) - 0.35 * stiff * Math.sign(lz);
        this.mPart.copy(this.mBody);
        if (l === GUN_LEG && aim > 0) {
          // La zampa si alza in avanti, un po' in fuori per non coprire il muso.
          this.q.setFromEuler(this.e.set(lerp(swing, -AIM_LIFT - sh.headPitch * 0.6, aim), -0.12 * aim, 0, 'YXZ'));
          this.mTmp.compose(this.v.set(lerp(lx, -0.33, aim), lerp(0.52, 0.72, aim), lerp(lz, 0.46, aim)), this.q, this.s.set(1, 1, 1));
          this.mPart.multiply(this.mTmp);
          this.mArm.copy(this.mPart);
        } else {
          this.mTmp.makeTranslation(lx, 0.52, lz);
          this.mPart.multiply(this.mTmp);
          this.mTmp.makeRotationFromEuler(this.e.set(swing, 0, 0.38 * stiff * Math.sign(lx), 'ZXY'));
          this.mPart.multiply(this.mTmp);
        }
        this.legs.setMatrixAt(i * 4 + l, hidden ? this.zero : this.mPart);
      }

      // occhiali e pistola (solo agenti rivelati)
      const revealed = sim.isRevealed(sh);
      let gS = 0;
      if (revealed) gS = aimP > 0 ? easeOutBack(Math.min(1, aimP * 1.6)) : 1;
      if (!sh.alive && agent) gS = 1; // da morto si scopre l'agente
      const gunS = aimP > 0 && sh.alive ? easeOutBack(Math.min(1, aimP)) : 0;
      if (gS > 0.001 && !hidden) {
        this.mPart.copy(this.mHead);
        this.mTmp.makeScale(gS, gS, gS);
        this.mPart.multiply(this.mTmp);
        this.glasses.setMatrixAt(i, this.mPart);
      } else this.glasses.setMatrixAt(i, this.zero);
      if (gunS > 0.001 && !hidden) {
        // Stretta nello zoccolo: segue la zampa e resta parallela al terreno.
        this.mPart.copy(this.mArm);
        this.q.setFromEuler(this.e.set(AIM_LIFT, 0.12, 0, 'XYZ'));
        this.mTmp.compose(this.v.set(0, -0.52, 0.01), this.q, this.s.setScalar(gunS * 1.15));
        this.mPart.multiply(this.mTmp);
        this.gun.setMatrixAt(i, this.mPart);
      } else this.gun.setMatrixAt(i, this.zero);

      // ombra
      const sScale = sh.alive ? 1 - bob * 0.6 : 1.1;
      this.q.setFromEuler(this.e.set(0, yaw, 0, 'XYZ'));
      this.mPart.compose(this.v.set(x, 0.03, z), this.q, this.s.set(sScale, 1, sScale));
      this.shadow.setMatrixAt(i, hidden ? this.zero : this.mPart);

      // marcatori debug
      if (this.showAgents && agent && sh.alive) {
        this.mPart.compose(this.v.set(x, 2.1 + Math.sin(now * 4) * 0.1, z), this.q.identity(), this.s.set(1, 1, 1));
        this.markers.setMatrixAt(i, this.mPart);
        markerColor.set(sh.role === 'player' ? 0x3fa9ff : 0xff3b3b);
        this.markers.setColorAt(i, markerColor);
      } else this.markers.setMatrixAt(i, this.zero);
    }
    for (const m of this.meshes) {
      m.instanceMatrix.needsUpdate = true;
    }
    this.markers.visible = this.showAgents;
    if (this.markers.instanceColor) this.markers.instanceColor.needsUpdate = true;
  }

  /** Libera la memoria grafica: a ogni partita se ne crea uno nuovo. */
  dispose(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      m.dispose();
    }
  }

  /** Posizione interpolata (per telecamera e mira). */
  position(i: number): { x: number; z: number; yaw: number } {
    const a = this.anim[i];
    return { x: a.x, z: a.z, yaw: a.yaw };
  }
}

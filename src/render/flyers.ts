import * as THREE from 'three';
import { windForce } from './breeze';

const BUTTERFLIES = 10;
const BIRDS = 11;
const COLORS = [0xffffff, 0xffd84a, 0xff9a3c, 0x8fb8ff, 0xf5a3d0];

const GRAVITY = 9.8;
/** Passo fisso della fisica (s): lo stesso volo a 30 e a 120 fotogrammi. */
const STEP = 1 / 60;

/** Un uccello dello stormo: velocità di crociera (m/s), quanto può virare e fin dove sente i compagni (m). */
const BIRD = { cruise: 9, min: 6, max: 17, turn: 9, near: 3.2, sight: 16, height: 27, circle: 56, thrust: 7 };
const FLY = { speed: 1.5, turn: 5, reach: 4 };

/** Un paio d'ali aperte, muso verso +Z: triangoli che lo shader fa battere. */
function wings(): THREE.BufferGeometry {
  const v: number[] = [];
  for (const s of [-1, 1]) {
    v.push(0, 0, 0.3, s, 0, 0.45, s * 0.75, 0, -0.1);
    v.push(0, 0, 0.3, s * 0.75, 0, -0.1, 0, 0, -0.3);
    v.push(0, 0, 0.05, s * 0.7, 0, -0.15, s * 0.35, 0, -0.6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  return g;
}

interface Body {
  p: THREE.Vector3;
  v: THREE.Vector3;
  /** Inclinazione nelle virate. */
  bank: number;
  /** A che punto è il battito e quanto è ampio. */
  beat: number;
  effort: number;
}

/**
 * Farfalle sui fiori e uno stormo nel cielo, in un solo disegno. Volano con una fisica semplice: spinta, peso,
 * portanza e attrito; per virare si inclinano, per salire battono le ali, per scendere planano.
 * Non guardano mai le pecore e uno sparo spaventa tutto lo stormo allo stesso modo: non dicono niente a chi gioca.
 */
export class Flyers {
  readonly mesh: THREE.InstancedMesh;
  readonly birds: Body[] = [];
  readonly butterflies: (Body & { home: THREE.Vector3; goal: THREE.Vector3 })[] = [];
  private readonly flap: THREE.InstancedBufferAttribute;
  private last: number | null = null;
  private time = 0;
  private scare = 0;
  private readonly push = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly s = new THREE.Vector3();

  constructor(halfW: number, halfD: number, private readonly R: () => number) {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aFlap;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.y += abs(position.x) * sin(aFlap);
          transformed.x *= cos(aFlap);`);
    };
    const geometry = wings();
    this.flap = new THREE.InstancedBufferAttribute(new Float32Array(BUTTERFLIES + BIRDS), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aFlap', this.flap);
    this.mesh = new THREE.InstancedMesh(geometry, material, BUTTERFLIES + BIRDS);
    this.mesh.name = 'flyers';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < BUTTERFLIES; i++) {
      const home = new THREE.Vector3((R() * 2 - 1) * (halfW - 5), 0.7, (R() * 2 - 1) * (halfD - 5));
      this.butterflies.push({ home, goal: home.clone(), p: home.clone(), v: new THREE.Vector3(R() - 0.5, 0, R() - 0.5), bank: 0, beat: R() * 6, effort: 1 });
      this.mesh.setColorAt(i, new THREE.Color(COLORS[i % COLORS.length]));
    }
    for (let i = 0; i < BIRDS; i++) {
      const p = new THREE.Vector3(BIRD.circle + (R() - 0.5) * 8, BIRD.height + (R() - 0.5) * 3, (R() - 0.5) * 10);
      this.birds.push({ p, v: new THREE.Vector3(0, 0, BIRD.cruise), bank: 0, beat: R() * 6, effort: 0.5 });
      this.mesh.setColorAt(BUTTERFLIES + i, new THREE.Color(0x3d3848));
    }
    this.place();
  }

  /** Un botto: lo stormo sbanda e sale. Vale per ogni sparo, da qualunque parte arrivi. */
  startle(): void {
    this.scare = 2.2;
  }

  update(t: number): void {
    let dt = this.last === null ? 0 : Math.min(0.1, Math.max(0, t - this.last));
    this.last = t;
    if (dt === 0) return;
    for (; dt > 1e-6; dt -= STEP) this.step(Math.min(STEP, dt));
    this.place();
  }

  private step(dt: number): void {
    this.time += dt;
    this.scare = Math.max(0, this.scare - dt);
    for (const [i, b] of this.birds.entries()) this.fly(b, i, dt);
    for (const [i, b] of this.butterflies.entries()) this.flutter(b, i, dt);
  }

  private fly(b: Body, i: number, dt: number): void {
    const { push, to } = this;
    push.set(0, 0, 0);
    // Regole dello stormo: non urtarsi, andare come gli altri, restare insieme.
    for (const o of this.birds) {
      if (o === b) continue;
      to.subVectors(o.p, b.p);
      const d = to.length() || 1e-3;
      if (d > BIRD.sight) continue;
      if (d < BIRD.near) push.addScaledVector(to, (-6 * (BIRD.near - d)) / d);
      push.addScaledVector(to, 0.06).addScaledVector(o.v, 0.05).addScaledVector(b.v, -0.05);
    }
    // Un largo giro sopra la valle, che si sposta piano.
    const a = Math.atan2(b.p.z, b.p.x) + 0.32;
    const r = BIRD.circle + Math.sin(this.time * 0.11) * 14;
    to.set(Math.cos(a) * r * 1.15 - b.p.x, 0, Math.sin(a) * r - b.p.z).setLength(3.2);
    push.add(to);
    if (this.scare > 0) push.add(to.set(Math.sin(i * 2.4) * 7, 0, Math.cos(i * 2.4) * 7).multiplyScalar(this.scare / 2.2));

    const speed = Math.max(1, b.v.length());
    // Di lato conta quanto si vira, e ci si inclina quanto basta perché la portanza regga la virata.
    const fx = b.v.x / speed;
    const fz = b.v.z / speed;
    const side = THREE.MathUtils.clamp(push.x * fz - push.z * fx, -BIRD.turn, BIRD.turn);
    b.bank += (Math.atan(side / GRAVITY) - b.bank) * Math.min(1, dt * 3.5);
    const lateral = Math.tan(b.bank) * GRAVITY;
    // Quota: se è basso batte le ali, se è alto plana e ne guadagna velocità.
    const wanted = BIRD.height + Math.sin(this.time * 0.23 + i * 0.7) * 2.5 + (this.scare > 0 ? 5 : 0);
    const climb = THREE.MathUtils.clamp((wanted - b.p.y) * 0.5, -1.6, 3);
    const lift = GRAVITY + (climb - b.v.y) * 2.2;
    const work = THREE.MathUtils.clamp(0.3 + (wanted - b.p.y) * 0.18 + (BIRD.cruise - speed) * 0.16 + this.scare * 0.5, 0, 1);
    b.effort += (work - b.effort) * Math.min(1, dt * 2);
    // L'attrito cresce col quadrato della velocità; il peso tira avanti chi scende.
    const along = b.effort * BIRD.thrust - speed * speed * 0.038 - (b.v.y / speed) * GRAVITY;
    b.v.x += (fx * along + fz * lateral) * dt;
    b.v.z += (fz * along - fx * lateral) * dt;
    b.v.y += (lift - GRAVITY) * dt;
    b.v.clampLength(BIRD.min, BIRD.max);
    b.p.addScaledVector(b.v, dt);
    b.beat += dt * (9 + b.effort * 9);
  }

  private flutter(b: (typeof this.butterflies)[number], i: number, dt: number): void {
    const { R, push } = this;
    if (b.p.distanceToSquared(b.goal) < 0.35 || R() < dt * 0.25) {
      const a = R() * Math.PI * 2;
      b.goal.set(b.home.x + Math.cos(a) * R() * FLY.reach, 0.4 + R() * 0.7, b.home.z + Math.sin(a) * R() * FLY.reach);
    }
    push.subVectors(b.goal, b.p).setLength(FLY.speed).sub(b.v).multiplyScalar(2.4);
    // Ogni battito la spinge in su, tra l'uno e l'altro cade: da qui il volo a scatti.
    const down = Math.max(0, Math.cos(b.beat));
    push.y += down * 9 - 2.9 + (b.p.y < 0.3 ? 6 : 0);
    push.x += Math.sin(this.time * 5.3 + i * 2) * FLY.turn * 0.6 + (windForce.value - 0.8) * 0.5;
    push.z += Math.cos(this.time * 4.1 + i * 3) * FLY.turn * 0.6;
    b.v.addScaledVector(push, dt).multiplyScalar(1 - 0.9 * dt);
    b.p.addScaledVector(b.v, dt);
    b.p.y = THREE.MathUtils.clamp(b.p.y, 0.2, 2.2);
    b.beat += dt * 17;
  }

  private place(): void {
    this.butterflies.forEach((b, i) => this.put(i, b, 0.13, 0.35 + 0.95 * Math.sin(b.beat), Math.min(1, Math.hypot(b.v.x, b.v.z))));
    // Planando le ali restano aperte, appena alzate.
    this.birds.forEach((b, i) => this.put(BUTTERFLIES + i, b, 0.9, 0.16 + 0.75 * Math.sin(b.beat) * THREE.MathUtils.smoothstep(b.effort, 0.2, 0.6), 1));
    this.mesh.instanceMatrix.needsUpdate = true;
    this.flap.needsUpdate = true;
  }

  private put(i: number, b: Body, size: number, flap: number, tilt: number): void {
    const flat = Math.hypot(b.v.x, b.v.z) || 1e-3;
    this.q.setFromEuler(this.e.set(-Math.atan2(b.v.y, flat) * 0.6 * tilt, Math.atan2(b.v.x, b.v.z), -b.bank));
    this.mesh.setMatrixAt(i, this.m.compose(b.p, this.q, this.s.setScalar(size)));
    this.flap.setX(i, flap);
  }
}

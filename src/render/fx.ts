import * as THREE from 'three';
import { MUZZLE } from '../sim/world';
import { flatMat, paint } from './geometry';

interface Puff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  life: number;
  size: number;
  color: number;
  /** Il fumo sale, la lana ricade. */
  gravity: number;
}

/** Scheggia, asse, filo di fieno o foglia che vola via. */
interface Shard {
  p: THREE.Vector3;
  v: THREE.Vector3;
  size: THREE.Vector3;
  q: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  t: number;
  life: number;
  gravity: number;
  color: number;
}

export interface ShardStyle {
  colors: readonly number[];
  /** Lunghezza, spessore e larghezza massime (m). */
  size: readonly [number, number, number];
  /** Le foglie planano. */
  gravity?: number;
}

/** Scintilla: una scia luminosa che segue la sua velocità e rimbalza a terra. */
interface Spark {
  p: THREE.Vector3;
  v: THREE.Vector3;
  t: number;
  life: number;
}

interface Tracer {
  line: THREE.Line;
  flash: THREE.Mesh;
  /** Lampo dove il colpo è arrivato. */
  impact: THREE.Mesh;
  t: number;
}

interface Bolt {
  mesh: THREE.Mesh;
  t: number;
}

const BOLT_LIFE = 0.45;

export class Fx {
  readonly group = new THREE.Group();
  private readonly puffMesh: THREE.InstancedMesh;
  private readonly puffs: Puff[] = [];
  private readonly max = 160;
  private readonly shardMesh: THREE.InstancedMesh;
  private readonly shards: Shard[] = [];
  private readonly maxShards = 260;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparkList: Spark[] = [];
  private readonly maxSparks = 160;
  private readonly forward = new THREE.Vector3(0, 0, 1);
  private readonly c = new THREE.Color();
  private readonly turn = new THREE.Quaternion();
  private readonly tracers: Tracer[] = [];
  private readonly bolts: Bolt[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  constructor() {
    this.puffMesh = new THREE.InstancedMesh(paint(new THREE.IcosahedronGeometry(0.22, 0), 0xfbf6ea, 0.06), flatMat(), this.max);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.max; i++) this.puffMesh.setMatrixAt(i, this.zero);
    this.shardMesh = new THREE.InstancedMesh(paint(new THREE.BoxGeometry(1, 1, 1), 0xffffff), flatMat(), this.maxShards);
    this.shardMesh.frustumCulled = false;
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardMesh.count = 0;
    // I colori per istanza vanno creati prima del primo disegno.
    this.puffMesh.setColorAt(0, this.c.set(0xffffff));
    this.shardMesh.setColorAt(0, this.c);
    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }),
      this.maxSparks,
    );
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.count = 0;
    this.sparkMesh.setColorAt(0, this.c);
    this.group.add(this.puffMesh, this.shardMesh, this.sparkMesh);
  }

  /** Toglie tutto ciò che vola: si cambia scena. */
  clear(): void {
    this.puffs.length = this.shards.length = this.sparkList.length = 0;
    for (const t of this.tracers) t.t = 9;
    for (const b of this.bolts) b.t = 9;
    this.update(0);
  }

  /** Scintille da (x,y,z), all'indietro rispetto al colpo (dx,dz). */
  sparks(x: number, y: number, z: number, count: number, dx: number, dz: number): void {
    for (let i = 0; i < count; i++) {
      if (this.sparkList.length >= this.maxSparks) this.sparkList.shift();
      const a = Math.random() * Math.PI * 2;
      const sp = 1.5 + Math.random() * 5;
      const back = 1 + Math.random() * 3.5;
      this.sparkList.push({
        p: new THREE.Vector3(x - dx * 0.15, Math.max(0.1, y), z - dz * 0.15),
        v: new THREE.Vector3(Math.sin(a) * sp - dx * back, 0.5 + Math.random() * 5.5, Math.cos(a) * sp - dz * back),
        t: 0, life: 0.25 + Math.random() * 0.55,
      });
    }
  }

  private updateSparks(dt: number): void {
    for (let i = this.sparkList.length - 1; i >= 0; i--) {
      const s = this.sparkList[i];
      s.t += dt;
      if (s.t >= s.life) {
        this.sparkList.splice(i, 1);
        continue;
      }
      s.v.y -= 13 * dt;
      s.p.addScaledVector(s.v, dt);
      if (s.p.y < 0.05) {
        s.p.y = 0.05;
        s.v.set(s.v.x * 0.6, Math.abs(s.v.y) * 0.45, s.v.z * 0.6);
      }
    }
    this.sparkMesh.count = this.sparkList.length;
    this.sparkList.forEach((s, i) => {
      const k = 1 - s.t / s.life;
      const speed = s.v.length();
      this.q.setFromUnitVectors(this.forward, this.v.copy(s.v).divideScalar(speed || 1));
      this.sparkMesh.setMatrixAt(i, this.m.compose(s.p, this.q, this.s.set(0.035, 0.035, 0.08 + speed * 0.05)));
      // Dal bianco all'arancio, poi si spegne.
      this.sparkMesh.setColorAt(i, this.c.setRGB(Math.min(1, k * 2.5), k * k * 1.1, k * k * k * 0.8));
    });
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.sparkMesh.instanceColor!.needsUpdate = true;
  }

  /** Pezzi che schizzano da (x,y,z), un po' all'indietro rispetto al colpo (dx,dz). */
  burst(x: number, y: number, z: number, count: number, style: ShardStyle, power = 1, dx = 0, dz = 0): void {
    for (let i = 0; i < count; i++) {
      if (this.shards.length >= this.maxShards) this.shards.shift();
      const a = Math.random() * Math.PI * 2;
      const sp = (0.8 + Math.random() * 2.6) * power;
      const k = 0.45 + Math.random() * 0.55;
      this.shards.push({
        p: new THREE.Vector3(x + Math.sin(a) * 0.2, y + (Math.random() - 0.5) * 0.4, z + Math.cos(a) * 0.2),
        v: new THREE.Vector3(Math.sin(a) * sp - dx * power, (1.5 + Math.random() * 3) * power, Math.cos(a) * sp - dz * power),
        size: new THREE.Vector3(style.size[0] * k, style.size[1], style.size[2] * k),
        q: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, 0)),
        axis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
        spin: 4 + Math.random() * 8, t: 0, life: 1.1 + Math.random() * 0.9, gravity: style.gravity ?? 11,
        color: style.colors[i % style.colors.length],
      });
    }
  }

  private updateShards(dt: number): void {
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      s.t += dt;
      if (s.t >= s.life) {
        this.shards.splice(i, 1);
        continue;
      }
      s.v.y -= s.gravity * dt;
      s.p.addScaledVector(s.v, dt);
      if (s.p.y < 0.06) {
        s.p.y = 0.06;
        s.v.set(s.v.x * 0.4, Math.abs(s.v.y) * 0.25, s.v.z * 0.4);
        s.spin *= 0.3;
      }
      s.q.premultiply(this.turn.setFromAxisAngle(s.axis, s.spin * dt));
    }
    this.shardMesh.count = this.shards.length;
    this.shards.forEach((s, i) => {
      const k = Math.min(1, (s.life - s.t) / 0.3);
      this.shardMesh.setMatrixAt(i, this.m.compose(s.p, s.q, this.s.copy(s.size).multiplyScalar(k)));
      this.shardMesh.setColorAt(i, this.c.set(s.color));
    });
    this.shardMesh.instanceMatrix.needsUpdate = true;
    this.shardMesh.instanceColor!.needsUpdate = true;
  }

  woolPuff(x: number, z: number, count = 18, y = 0.8, power = 1, color = 0xffffff): void {
    for (let i = 0; i < count; i++) {
      if (this.puffs.length >= this.max) this.puffs.shift();
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      const sp = (1 + Math.random() * 2.5) * power;
      this.puffs.push({
        x, y, z,
        vx: Math.cos(a) * sp, vy: 1 + up * 3 * power, vz: Math.sin(a) * sp,
        t: 0, life: 0.7 + Math.random() * 0.6, size: 0.6 + Math.random() * 0.9, color, gravity: 2.5,
      });
    }
  }

  /** Uno sbuffo di fumo che sale piano. */
  smoke(x: number, z: number, color: number, scale = 1): void {
    if (this.puffs.length >= this.max) this.puffs.shift();
    const drift = () => (Math.random() - 0.5) * 0.6;
    this.puffs.push({
      x: x + drift(), y: 0.9, z: z + drift(), vx: drift(), vy: 1.1 + Math.random() * 0.4, vz: drift(),
      t: 0, life: 1.8 + Math.random() * 0.8, size: (1 + Math.random() * 0.7) * scale, color, gravity: 0,
    });
  }

  /** `smoke`: resta un po' di fumo dove è partito il colpo. Non per i propri: coprirebbe la mira. */
  shot(x: number, z: number, tx: number, ty: number, tz: number, smoke = false): void {
    const dx = tx - x;
    const dz = tz - z;
    const d = Math.hypot(dx, dz) || 1;
    // Volata: davanti alla pecora, dal lato della zampa destra.
    const ahead = Math.min(1.4, d * 0.6);
    const mx = x + (dx / d) * ahead - (dz / d) * 0.4;
    const mz = z + (dz / d) * ahead + (dx / d) * 0.4;
    const my = MUZZLE + ((ty - MUZZLE) * ahead) / d;
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(mx, my, mz), new THREE.Vector3(tx, Math.max(0.03, ty), tz)]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xfff3a0, transparent: true, opacity: 1 }));
    const flash = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.35, 0),
      new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 1 }),
    );
    flash.position.set(mx, my, mz);
    const impact = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.07 + d * 0.012, 0),
      new THREE.MeshBasicMaterial({ color: 0xfff3a0, transparent: true, opacity: 1, fog: false }),
    );
    impact.position.set(tx, Math.max(0.03, ty), tz);
    this.group.add(line, flash, impact);
    this.tracers.push({ line, flash, impact, t: 0 });
    if (!smoke) return;
    for (let i = 0; i < 6; i++) {
      if (this.puffs.length >= this.max) this.puffs.shift();
      const drift = () => (Math.random() - 0.5) * 0.7;
      this.puffs.push({
        x: mx + drift() * 0.4, y: my + drift() * 0.3, z: mz + drift() * 0.4,
        vx: (dx / d) * 0.8 + drift(), vy: 0.5 + Math.random() * 0.7, vz: (dz / d) * 0.8 + drift(),
        t: 0, life: 1.2 + Math.random() * 0.7, size: 1.5 + Math.random() * 1.1, color: 0xf3efe6, gravity: 0,
      });
    }
  }

  /** Fulmine a zigzag dal cielo a terra, con un ramo e un alone azzurro. */
  lightning(x: number, z: number): void {
    const path = [new THREE.Vector3(x, 0.1, z)];
    for (let y = 2.5; y <= 40; y += 2.5) path.push(new THREE.Vector3(x + (Math.random() - 0.5) * 2.4, y, z + (Math.random() - 0.5) * 2.4));
    const fork = path[3 + Math.floor(Math.random() * 3)];
    const side = Math.random() * Math.PI * 2;
    const branch = [0, 1, 2, 3].map((i) => new THREE.Vector3(
      fork.x + Math.sin(side) * i * 1.1 + (i ? Math.random() - 0.5 : 0), fork.y - i * 0.9, fork.z + Math.cos(side) * i * 1.1));
    const layer = (width: number, color: number, opacity: number): void => {
      const pos: number[] = [];
      ribbon(pos, path, width);
      ribbon(pos, branch, width * 0.55);
      const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity, side: THREE.DoubleSide, fog: false, depthWrite: false,
      }));
      mesh.userData.opacity = opacity;
      this.group.add(mesh);
      this.bolts.push({ mesh, t: 0 });
    };
    layer(0.6, 0x9fc4ff, 0.4);
    layer(0.2, 0xffffff, 1);
  }

  private updateBolts(dt: number): void {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      const mat = b.mesh.material as THREE.MeshBasicMaterial;
      b.t += dt;
      mat.opacity = b.mesh.userData.opacity * Math.max(0, 1 - (b.t / BOLT_LIFE) ** 2);
      if (b.t < BOLT_LIFE) continue;
      this.group.remove(b.mesh);
      b.mesh.geometry.dispose();
      mat.dispose();
      this.bolts.splice(i, 1);
    }
  }

  update(dt: number): void {
    this.updateBolts(dt);
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.puffs.splice(i, 1);
        continue;
      }
      p.vx *= 1 - dt * 3;
      p.vz *= 1 - dt * 3;
      p.vy -= dt * p.gravity;
      p.x += p.vx * dt;
      p.y = Math.max(0.1, p.y + p.vy * dt);
      p.z += p.vz * dt;
    }
    for (let i = 0; i < this.max; i++) {
      const p = this.puffs[i];
      if (!p) {
        this.puffMesh.setMatrixAt(i, this.zero);
        continue;
      }
      const k = p.t / p.life;
      const sc = p.size * (k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8);
      this.m.compose(this.v.set(p.x, p.y, p.z), this.q.identity(), this.s.set(sc, sc, sc));
      this.puffMesh.setMatrixAt(i, this.m);
      this.puffMesh.setColorAt(i, this.c.set(p.color));
    }
    this.puffMesh.instanceMatrix.needsUpdate = true;
    this.puffMesh.instanceColor!.needsUpdate = true;
    this.updateShards(dt);
    this.updateSparks(dt);

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.t += dt;
      const lm = t.line.material as THREE.LineBasicMaterial;
      const fm = t.flash.material as THREE.MeshBasicMaterial;
      lm.opacity = Math.max(0, 1 - t.t / 0.35);
      fm.opacity = Math.max(0, 1 - t.t / 0.12);
      t.flash.scale.setScalar(1 + t.t * 6);
      const im = t.impact.material as THREE.MeshBasicMaterial;
      im.opacity = lm.opacity;
      if (t.t > 0.4) {
        this.group.remove(t.line, t.flash, t.impact);
        t.impact.geometry.dispose();
        im.dispose();
        t.line.geometry.dispose();
        lm.dispose();
        t.flash.geometry.dispose();
        fm.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }
}

/** Striscia lungo un percorso, doppia e incrociata: si vede da ogni lato. */
function ribbon(out: number[], path: readonly THREE.Vector3[], width: number): void {
  const w = width / 2;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    for (const [dx, dz] of [[w, 0], [0, w]]) {
      out.push(a.x - dx, a.y, a.z - dz, a.x + dx, a.y, a.z + dz, b.x + dx, b.y, b.z + dz);
      out.push(a.x - dx, a.y, a.z - dz, b.x + dx, b.y, b.z + dz, b.x - dx, b.y, b.z - dz);
    }
  }
}

import * as THREE from 'three';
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
}

interface Tracer {
  line: THREE.Line;
  flash: THREE.Mesh;
  t: number;
}

export class Fx {
  readonly group = new THREE.Group();
  private readonly puffMesh: THREE.InstancedMesh;
  private readonly puffs: Puff[] = [];
  private readonly max = 120;
  private readonly tracers: Tracer[] = [];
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
    this.group.add(this.puffMesh);
  }

  woolPuff(x: number, z: number, count = 18, y = 0.8, power = 1): void {
    for (let i = 0; i < count; i++) {
      if (this.puffs.length >= this.max) this.puffs.shift();
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      const sp = (1 + Math.random() * 2.5) * power;
      this.puffs.push({
        x, y, z,
        vx: Math.cos(a) * sp, vy: 1 + up * 3 * power, vz: Math.sin(a) * sp,
        t: 0, life: 0.7 + Math.random() * 0.6, size: 0.6 + Math.random() * 0.9,
      });
    }
  }

  shot(x: number, z: number, tx: number, tz: number): void {
    const dx = tx - x;
    const dz = tz - z;
    const d = Math.hypot(dx, dz) || 1;
    // Volata: davanti alla pecora, dal lato della zampa destra.
    const mx = x + (dx / d) * 1.4 - (dz / d) * 0.4;
    const mz = z + (dz / d) * 1.4 + (dx / d) * 0.4;
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(mx, 0.92, mz), new THREE.Vector3(tx, 0.85, tz)]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xfff3a0, transparent: true, opacity: 1 }));
    const flash = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.35, 0),
      new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 1 }),
    );
    flash.position.set(mx, 0.92, mz);
    this.group.add(line, flash);
    this.tracers.push({ line, flash, t: 0 });
  }

  update(dt: number): void {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.puffs.splice(i, 1);
        continue;
      }
      p.vx *= 1 - dt * 3;
      p.vz *= 1 - dt * 3;
      p.vy -= dt * 2.5;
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
    }
    this.puffMesh.instanceMatrix.needsUpdate = true;

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.t += dt;
      const lm = t.line.material as THREE.LineBasicMaterial;
      const fm = t.flash.material as THREE.MeshBasicMaterial;
      lm.opacity = Math.max(0, 1 - t.t / 0.35);
      fm.opacity = Math.max(0, 1 - t.t / 0.12);
      t.flash.scale.setScalar(1 + t.t * 6);
      if (t.t > 0.4) {
        this.group.remove(t.line, t.flash);
        t.line.geometry.dispose();
        lm.dispose();
        t.flash.geometry.dispose();
        fm.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }
}

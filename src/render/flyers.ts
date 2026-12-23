import * as THREE from 'three';
import { breezeTime } from './breeze';

const BUTTERFLIES = 10;
const BIRDS = 7;
const COLORS = [0xffffff, 0xffd84a, 0xff9a3c, 0x8fb8ff, 0xf5a3d0];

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

/**
 * Farfalle sui fiori e uno stormo alto nel cielo, in un solo disegno. Seguono giri fissi nel
 * tempo e non guardano mai le pecore: non dicono niente a chi gioca.
 */
export class Flyers {
  readonly mesh: THREE.InstancedMesh;
  private readonly paths: { x: number; z: number; r: number; a: number; w: number; h: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  constructor(halfW: number, halfD: number, R: () => number) {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uBreeze = breezeTime;
      // Le farfalle sbattono in fretta, gli uccelli piano e con qualche planata.
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uBreeze;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float own = float(gl_InstanceID) * 1.7;
          float flap = gl_InstanceID < ${BUTTERFLIES}
            ? 0.35 + 0.95 * sin(uBreeze * 17.0 + own)
            : 0.15 + 0.6 * sin(uBreeze * 6.0 + own) * smoothstep(-0.3, 0.3, sin(uBreeze * 0.7 + own));
          transformed.y += abs(position.x) * sin(flap);
          transformed.x *= cos(flap);`);
    };
    this.mesh = new THREE.InstancedMesh(wings(), material, BUTTERFLIES + BIRDS);
    this.mesh.name = 'flyers';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < BUTTERFLIES + BIRDS; i++) {
      const bird = i >= BUTTERFLIES;
      const n = i - BUTTERFLIES;
      this.paths.push(bird
        // Stormo a punta di freccia: tutti sullo stesso giro, un po' sfalsati.
        ? { x: 0, z: 0, r: 62 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 2.4, a: -Math.ceil(n / 2) * 0.045, w: 0.09, h: 27 + R() * 1.5 }
        : { x: (R() * 2 - 1) * (halfW - 5), z: (R() * 2 - 1) * (halfD - 5), r: 1.5 + R() * 2.5, a: R() * 6, w: 0.35 + R() * 0.3, h: 0.55 + R() * 0.35 });
      this.mesh.setColorAt(i, new THREE.Color(bird ? 0x4a4452 : COLORS[i % COLORS.length]));
    }
    this.update(0);
  }

  private where(i: number, t: number, out: THREE.Vector3): void {
    const { x, z, r, a, w, h } = this.paths[i];
    const k = a + t * w;
    if (i >= BUTTERFLIES) out.set(Math.cos(k) * r * 1.2, h + Math.sin(t * 0.5 + i) * 0.5, Math.sin(k) * r);
    // Volo a scatti: un giro largo con dentro piccole deviazioni.
    else out.set(
      x + Math.cos(k) * r + Math.sin(k * 5.3 + i) * 0.4,
      h + Math.sin(k * 7.1) * 0.22 + Math.sin(k * 2.3 + i) * 0.25,
      z + Math.sin(k * 1.4) * r + Math.cos(k * 4.7) * 0.4,
    );
  }

  update(t: number): void {
    for (let i = 0; i < this.paths.length; i++) {
      this.where(i, t, this.p);
      this.where(i, t + 0.05, this.ahead);
      const yaw = Math.atan2(this.ahead.x - this.p.x, this.ahead.z - this.p.z);
      this.q.setFromEuler(this.e.set(0, yaw, 0));
      this.mesh.setMatrixAt(i, this.m.compose(this.p, this.q, this.s.setScalar(i < BUTTERFLIES ? 0.13 : 0.9)));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

import * as THREE from 'three';
import { at, flatMat, merge, paint } from './geometry';

/** Rimbalzi: durata (s) e altezza (m), a tempo con i colpi di `Sfx.bucket`. */
const BOUNCES: readonly (readonly [number, number])[] = [[0.32, 1.1], [0.2, 0.45], [0.14, 0.2], [0.1, 0.08]];
const SETTLE = BOUNCES.reduce((a, [d]) => a + d, 0);
/** Quanto resta a terra prima di sparire (s): più di un panico. */
const STAY = 9;
const SHRINK = 0.4;
/** Quanto rotola mentre rimbalza (m). */
const ROLL = 0.9;
/** Altezza del centro in piedi e coricato (m). */
const UP = 0.38;
const DOWN = 0.34;

function bucketGeometry(): THREE.BufferGeometry {
  const metal = 0x5fa9d6;
  const rim = 0xeaf4fa;
  return merge([
    paint(new THREE.CylinderGeometry(0.4, 0.29, 0.76, 12, 1, true), metal, 0.05, 1),
    paint(at(new THREE.CylinderGeometry(0.29, 0.29, 0.03, 12), 0, -0.36, 0), metal, 0.05, 2),
    paint(at(new THREE.TorusGeometry(0.4, 0.035, 5, 12), 0, 0.38, 0, Math.PI / 2), rim, 0, 3),
    paint(at(new THREE.TorusGeometry(0.4, 0.022, 4, 10, Math.PI), 0, 0.38, 0, -0.5), rim, 0, 4),
  ]);
}

/** Il secchio che spaventa il gregge: sbatte a terra, rimbalza, si corica e dopo un po' sparisce. Solo da vedere. */
export class Bucket {
  readonly mesh = new THREE.Mesh(bucketGeometry(), flatMat({ side: THREE.DoubleSide }));
  private t = Infinity;
  private x = 0;
  private z = 0;

  constructor() {
    this.mesh.visible = false;
  }

  drop(x: number, z: number): void {
    this.t = 0;
    this.x = x;
    this.z = z;
    this.update(0);
  }

  clear(): void {
    this.t = Infinity;
    this.mesh.visible = false;
  }

  update(dt: number): void {
    this.t += dt;
    this.mesh.visible = this.t < STAY;
    if (!this.mesh.visible) return;
    const k = Math.min(1, this.t / SETTLE);
    const ease = 1 - (1 - k) * (1 - k);
    let hop = 0;
    let from = 0;
    for (const [d, h] of BOUNCES) {
      const u = (this.t - from) / d;
      if (u >= 0 && u < 1) hop = 4 * h * u * (1 - u);
      from += d;
    }
    this.mesh.position.set(this.x + ease * ROLL, UP + (DOWN - UP) * ease + hop, this.z);
    // Un giro e un quarto: finisce coricato sul fianco, che è un po' inclinato.
    this.mesh.rotation.set(0, 0.5 * ease, -ease * (Math.PI * 2.5 - 0.14));
    this.mesh.scale.setScalar(Math.min(1, (STAY - this.t) / SHRINK));
  }
}

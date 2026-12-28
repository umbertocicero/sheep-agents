import * as THREE from 'three';
import type { Particles } from './particles';
import { after, before, patch } from './patch';
import { lump } from './soft';
import { MOUTH } from './volcano';
import { noiseTexture } from './noise';

/** Massi in volo nello stesso momento, al massimo. */
const MOST = 16;
/** Quanto sale l'arco sopra la linea retta (m). */
const ARC = 24;
/** Raggio all'arrivo e alla partenza (m): da lontano, a misura vera, non si vedrebbero. */
const NEAR = 0.95;
const FAR = 3.4;

interface Flight {
  id: number;
  start: number;
  length: number;
  /** Quanta scia è già stata lasciata (s di volo). */
  smoked: number;
}

/**
 * I massi del vulcano, dal cratere alla pecora che colpiranno. La inseguono dove si sposta, così l'arrivo
 * coincide con l'urto deciso dalla simulazione. Vanno a tempo di gioco: in pausa si fermano a mezz'aria.
 */
export class Boulders {
  readonly group = new THREE.Group();
  private readonly rocks: THREE.InstancedMesh;
  private readonly shades: THREE.InstancedMesh;
  private flights: Flight[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly e = new THREE.Euler();

  constructor(private readonly particles: Particles) {
    this.rocks = new THREE.InstancedMesh(lump(7.3, 2, 0.34), rockMaterial(), MOST);
    // L'ombra a terra cresce mentre il masso arriva.
    const disc = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
    this.shades = new THREE.InstancedMesh(disc, new THREE.MeshBasicMaterial({ color: 0x120a06, transparent: true, opacity: 0.42, depthWrite: false }), MOST);
    this.shades.renderOrder = 1;
    for (const mesh of [this.rocks, this.shades]) {
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      this.group.add(mesh);
    }
  }

  clear(): void {
    this.flights = [];
    this.rocks.count = this.shades.count = 0;
  }

  launch(id: number, time: number, length: number): void {
    if (this.flights.length === MOST) this.flights.shift();
    this.flights.push({ id, start: time, length, smoked: 0 });
  }

  /** `time`: secondi di gioco; `where`: dov'è disegnata una pecora. */
  update(time: number, where: (id: number) => { x: number; z: number }): void {
    this.flights = this.flights.filter((f) => time < f.start + f.length);
    this.rocks.count = this.shades.count = this.flights.length;
    this.flights.forEach((f, i) => {
      const k = THREE.MathUtils.clamp((time - f.start) / f.length, 0, 1);
      const to = where(f.id);
      this.place(k, to);
      const size = THREE.MathUtils.lerp(FAR, NEAR, k);
      this.q.setFromEuler(this.e.set(time * 5 + f.id, time * 3.1, f.id));
      this.rocks.setMatrixAt(i, this.m.compose(this.p, this.q, this.s.setScalar(size)));
      this.trail(f, time - f.start, size, to);
      const wide = 1.35 * THREE.MathUtils.smoothstep(k, 0.35, 1);
      this.shades.setMatrixAt(i, this.m.compose(this.p.set(to.x, 0.06, to.z), this.q.identity(), this.s.set(wide, 1, wide)));
    });
    this.rocks.instanceMatrix.needsUpdate = this.shades.instanceMatrix.needsUpdate = true;
  }

  private place(k: number, to: { x: number; z: number }): void {
    this.p.set(
      THREE.MathUtils.lerp(MOUTH.x, to.x, k),
      THREE.MathUtils.lerp(MOUTH.y, 0.5, k) + 4 * ARC * k * (1 - k),
      THREE.MathUtils.lerp(MOUTH.z, to.z, k),
    );
  }

  /** Fuoco e fumo lungo la strada: è la scia che fa vedere da dove arriva. */
  private trail(f: Flight, age: number, size: number, to: { x: number; z: number }): void {
    // Dopo un fotogramma lento non si recupera tutto in una volta.
    f.smoked = Math.max(f.smoked, age - 0.12);
    const off = () => (Math.random() - 0.5) * size * 0.8;
    // Vicino al pascolo la scia è più fitta: lì la si guarda.
    const step = THREE.MathUtils.lerp(0.04, 0.012, age / f.length);
    for (; f.smoked < age; f.smoked += step) {
      // Dov'era il masso in quell'istante, non dov'è adesso: va a 80 metri al secondo.
      this.place(f.smoked / f.length, to);
      const { x, y, z } = this.p;
      this.particles.add({ shape: 'glow', x: x + off(), y: y + off(), z: z + off(), life: 0.4, size: size * 2.4, grow: size * 0.4, color: 0xff7a1f, alpha: 0.75 });
      if (Math.random() < 0.5) this.particles.add({ shape: 'cloud', x: x + off(), y: y + off(), z: z + off(), vy: 0.6, life: 1.3, size: size * 0.6, grow: size * 1.7, color: 0x4a4038, alpha: 0.5 });
    }
  }
}

/** Roccia nera con le crepe accese. */
function rockMaterial(): THREE.Material {
  return patch(new THREE.MeshLambertMaterial({ color: 0x3b302c }), 'boulder', (shader) => {
    shader.uniforms.uNoise = { value: noiseTexture() };
    shader.vertexShader = after(after(shader.vertexShader, 'common', 'varying vec3 vRock;'), 'begin_vertex', 'vRock = position;');
    shader.fragmentShader = before(after(shader.fragmentShader, 'common', 'varying vec3 vRock;\nuniform sampler2D uNoise;'), 'opaque_fragment', `
      float seam = abs(texture2D(uNoise, vRock.xy * 0.33 + vRock.z * 0.21).r - 0.5);
      outgoingLight = mix(outgoingLight, vec3(2.0, 0.36, 0.025), smoothstep(0.09, 0.015, seam));`);
  });
}

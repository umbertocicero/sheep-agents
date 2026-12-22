import * as THREE from 'three';

interface Speck {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  life: number;
  size: number;
  /** Forma del contorno. */
  seed: number;
}

/** Sotto questa velocità niente polvere: camminata e trotto restano puliti (m/s). */
const MIN_SPEED = 3;
/** Uno sbuffo ogni tanti metri percorsi: a gioco fermo non se ne alzano. */
const STEP = 0.75;
/** Spostamento in un fotogramma oltre il quale è un riposizionamento, non una corsa (m). */
const TELEPORT = 2;
const MAX = 700;
/** Sbuffi per ogni passo. */
const PER_STEP = 3;

/** Nuvoletta morbida sempre rivolta alla telecamera, con una trasparenza per ogni sbuffo. */
function dustMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { color: { value: new THREE.Color(0xdcc496) } }]),
    vertexShader: `
      attribute float fade;
      varying vec2 vP;
      varying float vFade;
      varying float vSeed;
      #include <fog_pars_vertex>
      void main() {
        vP = position.xy;
        vFade = fade;
        // Il lato [1].x della matrice, che qui non serve, porta la forma dello sbuffo.
        vSeed = instanceMatrix[1].x;
        vec4 mvPosition = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
        mvPosition.xy += position.xy * instanceMatrix[0].x * vec2(1.0, 0.8);
        // Appena verso chi guarda: il terreno non la taglia di netto.
        mvPosition.z += instanceMatrix[0].x * 0.5;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 color;
      varying vec2 vP;
      varying float vFade;
      varying float vSeed;
      #include <fog_pars_fragment>
      void main() {
        // Contorno a batuffoli, diverso per ogni sbuffo.
        float ang = atan(vP.y, vP.x);
        float edge = 0.78 + 0.12 * sin(ang * 3.0 + vSeed) + 0.09 * sin(ang * 5.0 - vSeed * 2.3);
        float a = smoothstep(1.0, 0.1, length(vP) / edge) * vFade;
        if (a < 0.01) discard;
        gl_FragColor = vec4(color, a);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
}

/**
 * Polvere alzata da chi corre. Dipende solo da movimento e salto, che tutti vedono:
 * un agente travestito ne fa quanto una pecora vera.
 */
export class Dust {
  readonly mesh: THREE.InstancedMesh;
  private readonly fade: THREE.InstancedBufferAttribute;
  private readonly specks: Speck[] = [];
  private readonly last: { x: number; z: number; run: number }[] = [];
  private readonly m = new THREE.Matrix4();

  constructor(count: number) {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
    this.fade.setUsage(THREE.DynamicDrawUsage);
    quad.setAttribute('fade', this.fade);
    this.mesh = new THREE.InstancedMesh(quad, dustMaterial(), MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (let i = 0; i < count; i++) this.last.push({ x: NaN, z: NaN, run: 0 });
  }

  /** Sbuffi visibili adesso. */
  get count(): number {
    return this.specks.length;
  }

  /** Da chiamare a ogni fotogramma per ogni pecora. `grounded`: viva e con le zampe a terra. */
  track(id: number, x: number, z: number, yaw: number, speed: number, grounded: boolean): void {
    const l = this.last[id];
    const moved = Math.hypot(x - l.x, z - l.z);
    l.x = x;
    l.z = z;
    if (!grounded || speed < MIN_SPEED || !(moved < TELEPORT)) {
      l.run = 0;
      return;
    }
    l.run += moved;
    while (l.run >= STEP) {
      l.run -= STEP;
      for (let i = 0; i < PER_STEP; i++) this.kick(x, z, yaw, speed);
    }
  }

  private kick(x: number, z: number, yaw: number, speed: number): void {
    if (this.specks.length >= MAX) this.specks.shift();
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    // Dalle zampe posteriori, un po' a destra e un po' a sinistra.
    const side = (Math.random() - 0.5) * 0.7;
    const drift = (Math.random() - 0.5) * 0.8;
    const along = 0.3 + Math.random() * 0.6;
    const back = 0.3 + Math.random() * 0.5;
    this.specks.push({
      x: x - fx * along + fz * side, y: 0.12, z: z - fz * along - fx * side,
      vx: -fx * back + fz * drift, vy: 0.45 + Math.random() * 0.45, vz: -fz * back - fx * drift,
      t: 0, life: 0.55 + Math.random() * 0.4, size: (0.3 + Math.random() * 0.35) * Math.min(1, speed / 4.5),
      seed: Math.random() * 6.28,
    });
  }

  update(dt: number): void {
    for (let i = this.specks.length - 1; i >= 0; i--) {
      const p = this.specks[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.specks.splice(i, 1);
        continue;
      }
      const drag = Math.max(0, 1 - dt * 2.5);
      p.vx *= drag;
      p.vy *= drag;
      p.vz *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }
    this.mesh.count = this.specks.length;
    this.specks.forEach((p, i) => {
      // Si gonfia e intanto si dirada.
      const k = p.t / p.life;
      const s = p.size * (0.45 + 0.75 * Math.sqrt(k));
      this.m.makeScale(s, s, s).setPosition(p.x, p.y, p.z);
      this.m.elements[4] = p.seed;
      this.fade.setX(i, 0.55 * Math.min(1, k * 8) * (1 - k));
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.fade.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

import * as THREE from 'three';

/**
 * Forme disegnate dallo shader: alone di luce, stella della vampata, scia che segue la velocità,
 * nuvoletta, onda piatta a terra, coriandolo che si rigira.
 */
export const SHAPES = { glow: 0, star: 1, streak: 2, cloud: 3, ring: 4, confetti: 5 } as const;

export interface Particle {
  shape: keyof typeof SHAPES;
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** Durata (s). */
  life: number;
  /** Compare dopo tanti secondi. */
  delay?: number;
  /** Raggio all'inizio e alla fine (m); per le scie, metà della larghezza. */
  size: number;
  grow?: number;
  color: number;
  alpha?: number;
  /** Quanto cade (m/s²); negativa, sale. */
  gravity?: number;
  /** Quanto l'aria la frena (1/s). */
  drag?: number;
}

/** Quanto ogni forma copre lo sfondo invece di sommarsi: solo luce, sul prato l'azzurro diventerebbe verde. */
const COVER: Record<Particle['shape'], number> = { glow: 0.35, star: 0.5, streak: 0.7, cloud: 1, ring: 0.6, confetti: 1 };
const MAX = 1400;

/**
 * Particelle in un solo disegno. Partono e basta: dove sono e quanto si vedono lo calcola lo shader
 * dal tempo, così sull'iPhone costano quasi solo i pixel. Oltre `MAX` si riusano le più vecchie.
 */
export class Particles {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly origin = slot();
  private readonly speed = slot();
  private readonly tint = slot();
  private readonly shape = slot();
  private readonly extra = slot();
  private readonly time = { value: 0 };
  private readonly c = new THREE.Color();
  private next = 0;
  private busyUntil = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(2, 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setIndex(quad.getIndex());
    geo.setAttribute('aOrigin', this.origin);
    geo.setAttribute('aSpeed', this.speed);
    geo.setAttribute('aTint', this.tint);
    geo.setAttribute('aShape', this.shape);
    geo.setAttribute('aExtra', this.extra);
    geo.instanceCount = MAX;
    this.mesh = new THREE.Mesh(geo, particleMaterial(this.time));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // Sopra ombre, polvere ed erba, che non scrivono la profondità.
    this.mesh.renderOrder = 5;
  }

  /** Particelle ancora in vita o in arrivo. */
  get count(): number {
    let n = 0;
    for (let i = 0; i < MAX; i++) if (this.speed.getW(i) > 0 && this.time.value < this.origin.getW(i) + this.speed.getW(i)) n++;
    return n;
  }

  add(p: Particle): void {
    const i = this.next;
    this.next = (i + 1) % MAX;
    const birth = this.time.value + (p.delay ?? 0);
    this.origin.setXYZW(i, p.x, p.y, p.z, birth);
    this.speed.setXYZW(i, p.vx ?? 0, p.vy ?? 0, p.vz ?? 0, p.life);
    this.c.set(p.color);
    this.tint.setXYZW(i, this.c.r, this.c.g, this.c.b, p.alpha ?? 1);
    this.shape.setXYZW(i, SHAPES[p.shape], COVER[p.shape], p.size, p.grow ?? p.size);
    // Un freno nullo dividerebbe per zero nello shader.
    this.extra.setXYZW(i, p.gravity ?? 0, Math.max(0.01, p.drag ?? 0), Math.random() * Math.PI * 2, 0);
    for (const a of this.all) a.needsUpdate = true;
    this.busyUntil = Math.max(this.busyUntil, birth + p.life);
    this.mesh.visible = true;
  }

  update(dt: number): void {
    this.time.value += dt;
    if (this.time.value >= this.busyUntil) this.mesh.visible = false;
  }

  clear(): void {
    for (let i = 0; i < MAX; i++) this.speed.setW(i, 0);
    this.speed.needsUpdate = true;
    this.busyUntil = 0;
    this.mesh.visible = false;
  }

  private get all(): THREE.InstancedBufferAttribute[] {
    return [this.origin, this.speed, this.tint, this.shape, this.extra];
  }
}

function slot(): THREE.InstancedBufferAttribute {
  return new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
}

function particleMaterial(time: { value: number }): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    vertexShader: `
      attribute vec4 aOrigin;
      attribute vec4 aSpeed;
      attribute vec4 aTint;
      attribute vec4 aShape;
      attribute vec4 aExtra;
      uniform float time;
      varying vec2 vP;
      varying vec4 vTint;
      varying float vShape;
      varying float vSolid;
      varying float vSeed;
      #include <fog_pars_vertex>
      void main() {
        float t = time - aOrigin.w;
        if (t < 0.0 || t >= aSpeed.w) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float k = t / aSpeed.w;
        float slow = exp(-aExtra.y * t);
        vec3 at = aOrigin.xyz + aSpeed.xyz * (1.0 - slow) / aExtra.y;
        at.y = max(0.04, at.y - 0.5 * aExtra.x * t * t);
        vec3 v = aSpeed.xyz * slow - vec3(0.0, aExtra.x * t, 0.0);
        // Si gonfia in fretta e poi rallenta.
        float size = mix(aShape.z, aShape.w, 1.0 - (1.0 - k) * (1.0 - k));
        vP = position.xy;
        vShape = aShape.x;
        vSolid = aShape.y;
        vSeed = aExtra.z;
        vec4 mvPosition;
        if (vShape > 3.5 && vShape < 4.5) {
          mvPosition = modelViewMatrix * vec4(at + vec3(position.x, 0.0, -position.y) * size, 1.0);
        } else {
          mvPosition = modelViewMatrix * vec4(at, 1.0);
          vec2 corner = position.xy * size;
          if (vShape > 1.5 && vShape < 2.5) {
            vec2 along = (modelViewMatrix * vec4(v, 0.0)).xy;
            float l = length(along);
            along = l > 0.001 ? along / l : vec2(0.0, 1.0);
            corner = along * position.y * (size + min(1.6, l * 0.03)) + vec2(-along.y, along.x) * position.x * size;
          } else if (vShape > 4.5) {
            float a = vSeed + t * 3.0;
            corner = vec2(position.x * 0.6 * cos(vSeed * 3.0 + t * 9.0), position.y) * size;
            corner = mat2(cos(a), sin(a), -sin(a), cos(a)) * corner;
          }
          mvPosition.xy += corner;
          // Le nuvolette stanno appena verso chi guarda: il terreno non le taglia di netto.
          if (vShape > 2.5 && vShape < 3.5) mvPosition.z += size * 0.5;
        }
        float fade = vShape > 4.5 ? min(1.0, (1.0 - k) * 5.0) : vShape > 2.5 && vShape < 3.5 ? min(1.0, k * 10.0) * (1.0 - k) : 1.0 - k * k;
        // A ridosso della telecamera svanisce: non deve coprire lo schermo.
        fade *= smoothstep(0.6, 2.2, -mvPosition.z);
        vTint = vec4(aTint.rgb, aTint.a * fade);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      varying vec2 vP;
      varying vec4 vTint;
      varying float vShape;
      varying float vSolid;
      varying float vSeed;
      #include <fog_pars_fragment>
      void main() {
        float r = length(vP);
        float a;
        vec3 color = vTint.rgb;
        if (vShape < 0.5) {
          a = max(0.0, 1.0 - r);
          a *= a;
          color = mix(color, vec3(1.0), a * a);
        } else if (vShape < 1.5) {
          float ray = 0.35 + 0.65 * pow(abs(cos(atan(vP.y, vP.x) * 3.0 + vSeed)), 3.0);
          a = smoothstep(ray, ray * 0.2, r);
          color = mix(color, vec3(1.0), smoothstep(0.45, 0.05, r));
        } else if (vShape < 2.5) {
          a = (1.0 - abs(vP.x)) * (1.0 - vP.y * vP.y);
          color = mix(color, vec3(1.0), a * a * 0.7);
        } else if (vShape < 3.5) {
          float ang = atan(vP.y, vP.x);
          float edge = 0.87 + 0.06 * sin(ang * 3.0 + vSeed) + 0.06 * sin(ang * 5.0 - vSeed * 2.3);
          a = smoothstep(1.0, 0.1, r / edge);
          // Più chiara in alto, dove prende la luce.
          color *= 0.88 + 0.16 * vP.y;
        } else if (vShape < 4.5) {
          a = smoothstep(0.62, 0.92, r) * smoothstep(1.0, 0.92, r);
        } else {
          a = 1.0;
        }
        a *= vTint.a;
        if (a < 0.004) discard;
        float mist = 0.0;
        #ifdef USE_FOG
          mist = smoothstep(fogNear, fogFar, vFogDepth);
          color = mix(color, fogColor * vSolid, mist);
        #endif
        // Colore già moltiplicato: con vSolid a zero la luce si somma, a uno copre.
        gl_FragColor = vec4(linearToOutputTexel(vec4(color, 1.0)).rgb * a, a * vSolid);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  material.uniforms.time = time;
  return material;
}

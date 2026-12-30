import * as THREE from 'three';
import { Fullscreen, pass } from './fullscreen';
import { noiseTexture } from './noise';
import { SUNSET } from './sunShadow';

/** Il cielo si calcola in una striscia: larga quanto l'orizzonte, alta dall'orizzonte allo zenit. */
const WIDE = 1024;
const HIGH = 320;
/** In quanti fotogrammi si rinnova tutta: le nuvole vanno piano, e un pezzetto alla volta non pesa. */
const STRIPS = 32;
/** Strisce per fotogramma mentre il cielo si fa buio: a una alla volta si vedrebbe la giunta. */
const HURRY = 4;
/** Luce più forte che la striscia sa ricordare. */
const BRIGHT = 4;

export const skyUniforms = {
  uSky: { value: null as THREE.Texture | null },
  uSkyFlash: { value: 0 },
};

/** Legge il cielo in una direzione, in luce lineare. `lod` lo sfoca, per le superfici ruvide. */
export const SKY_AT = /* glsl */ `
uniform sampler2D uSky;
uniform float uSkyFlash;
vec4 skyRaw(vec3 ray, float lod) {
  vec4 s = textureLod(uSky, vec2(atan(ray.x, ray.z) * 0.1591549 + 0.5, sqrt(clamp(ray.y, 0.0005, 0.999))), lod);
  return vec4(s.rgb * s.rgb * ${BRIGHT.toFixed(1)}, s.a);
}
vec3 skyAt(vec3 ray, float lod) { return skyRaw(ray, lod).rgb + vec3(0.45, 0.5, 0.62) * uSkyFlash; }`;

const SUN_DIR = `vec3(${SUNSET.toArray().map((n) => n.toFixed(5)).join(', ')})`;

/**
 * Diffusione atmosferica: l'aria spezza la luce del sole, l'azzurro si perde per strada e all'orizzonte resta
 * l'arancio. Sopra passano le nuvole, attraversate a piccoli passi: ognuna si fa ombra da sola e ha l'orlo acceso
 * dalla parte del sole.
 */
const PAINT = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D uNoise;
uniform float uTime;
uniform float uCover;
uniform float uStorm;
uniform float uAsh;
const vec3 SUN = ${SUN_DIR};
const vec3 RAYLEIGH = vec3(0.046, 0.108, 0.25);
const vec3 MIE = vec3(0.085, 0.078, 0.07);
/** Quanta aria c'è lungo uno sguardo alto \`y\`. */
float air(float y) { return 1.0 / (y + 0.13 * pow(y + 0.06, 0.35) + 0.035); }

vec3 atmosphere(vec3 ray, float mu) {
  vec3 sunset = exp(-(RAYLEIGH * 1.35 + MIE * 0.55) * air(0.12));
  float rayleigh = 0.75 * (1.0 + mu * mu);
  float g = 0.76;
  float mie = 0.42 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5);
  vec3 all = RAYLEIGH + MIE;
  vec3 gone = 1.0 - exp(-all * air(ray.y) * 0.75);
  vec3 c = (RAYLEIGH * rayleigh * mix(sunset, vec3(0.72, 0.68, 0.98), smoothstep(0.02, 0.75, ray.y)) + MIE * mie * sunset * vec3(1.05, 0.8, 0.5)) / all * gone * 1.75;
  // Luce rimbalzata più volte nell'aria: il rosa dalla parte opposta al sole.
  c += vec3(0.62, 0.235, 0.12) * exp(-ray.y * 4.0) * (0.75 + 0.1 * mu);
  // Verso il sole l'orizzonte si incendia.
  c += vec3(0.85, 0.27, 0.035) * pow(max(mu, 0.0), 4.0) * exp(-ray.y * 4.5);
  c += vec3(0.05, 0.055, 0.11);
  return c;
}

float lump(vec2 p, float h) {
  float wide = texture(uNoise, p * 0.021 + uTime * vec2(0.00042, 0.00013)).r;
  float fine = texture(uNoise, p * 0.093 + h * 0.09 + uTime * vec2(0.0011, 0.0004)).r;
  // Piatte sotto, a cupola sopra.
  float dome = smoothstep(0.0, 0.16, h) * (1.0 - h * h);
  float need = mix(0.74, 0.2, uCover);
  return clamp((wide * 0.76 + fine * 0.24 + (dome - 1.0) * 0.26 - need) * 5.0, 0.0, 1.0);
}

void main() {
  float y = vUv.y * vUv.y;
  float a = (vUv.x - 0.5) * 6.2831853;
  float flat_ = sqrt(max(0.0, 1.0 - y * y));
  vec3 ray = vec3(sin(a) * flat_, y, cos(a) * flat_);
  float mu = dot(ray, SUN);
  vec3 c = atmosphere(ray, mu);
  vec3 dull = mix(vec3(0.21, 0.24, 0.28), vec3(0.06, 0.085, 0.13), smoothstep(0.0, 0.7, y));
  // Con il vulcano è cenere: bruna, e accesa di rosso all'orizzonte.
  dull = mix(dull, mix(vec3(0.42, 0.15, 0.07), vec3(0.1, 0.06, 0.06), smoothstep(0.0, 0.4, y)), uAsh);
  c = mix(c, dull, uStorm * 0.92);

  // Nuvole tra due quote: si entra dal basso e si sale.
  const int STEPS = 12;
  float curve = 1.0 / (y + 0.07);
  float through = 1.0;
  vec3 glow = vec3(0.0);
  float edge = 0.6 + 0.6 * pow(max(mu, 0.0), 6.0) + 1.6 * pow(max(mu, 0.0), 60.0);
  vec3 lit = mix(vec3(1.5, 0.66, 0.34), mix(vec3(0.4, 0.43, 0.48), vec3(0.5, 0.2, 0.11), uAsh), uStorm) * edge;
  vec3 dim = mix(vec3(0.42, 0.25, 0.32), mix(vec3(0.1, 0.12, 0.155), vec3(0.11, 0.07, 0.07), uAsh), uStorm);
  float start = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  for (int i = 0; i < STEPS; i++) {
    float h = (float(i) + start) / float(STEPS);
    vec2 p = ray.xz * curve * (5.0 + h * 1.5);
    float d = lump(p, h);
    if (d <= 0.0) continue;
    float cover = lump(p + SUN.xz * 0.45, h + 0.1) + lump(p + SUN.xz * 1.1, h + 0.22) + d * 0.5;
    float sun = exp(-cover * 1.25);
    float take = 1.0 - exp(-d * 5.5 / float(STEPS));
    glow += through * take * (dim * (0.65 + 0.5 * h) + lit * sun);
    through *= 1.0 - take;
  }
  // All'orizzonte si perdono nella foschia.
  float near = smoothstep(0.015, 0.14, y);
  through = mix(1.0, through, near);
  c = c * through + glow * near;
  c = sqrt(clamp(c / ${BRIGHT.toFixed(1)}, 0.0, 1.0));
  color = vec4(c + (start - 0.5) / 255.0, through);
}`;

/** Cielo del tramonto: colora la cupola, si specchia nelle pozze e dà il colore alla foschia lontana. */
export class Sky {
  readonly dome: THREE.Mesh;
  private readonly disc = { value: 1 };
  private readonly target: THREE.WebGLRenderTarget;
  private readonly paint: THREE.RawShaderMaterial;
  private readonly screen = new Fullscreen();
  private strip = -1;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(WIDE, HIGH, {
      depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping,
    });
    skyUniforms.uSky.value = this.target.texture;
    this.paint = pass(PAINT, { uNoise: { value: noiseTexture() }, uTime: { value: 0 }, uCover: { value: 0.4 }, uStorm: { value: 0 }, uAsh: { value: 0 } });

    this.dome = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), new THREE.ShaderMaterial({
      uniforms: { ...skyUniforms, uDisc: this.disc },
      vertexShader: `
        varying vec3 vRay;
        void main() {
          vRay = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vRay;
        uniform float uDisc;
        ${SKY_AT}
        void main() {
          vec3 ray = normalize(vRay);
          vec4 s = skyRaw(ray, 0.0);
          // Il disco si disegna qui, nitido; le nuvole gli passano davanti.
          float off = acos(clamp(dot(ray, ${SUN_DIR}), -1.0, 1.0));
          float disc = smoothstep(0.047, 0.042, off) * 5.0 + exp(-off * 14.0) * 0.6;
          vec3 c = s.rgb + vec3(1.0, 0.62, 0.28) * disc * s.a * s.a * step(0.0, ray.y) * uDisc + vec3(0.45, 0.5, 0.62) * uSkyFlash;
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide, depthWrite: false,
    }));
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
  }

  /** Fa preparare lo shader del cielo prima del primo disegno. */
  compile(renderer: THREE.WebGLRenderer): Promise<unknown> {
    return this.screen.compile(renderer, [this.paint]);
  }

  /** Da rifare tutto insieme al prossimo fotogramma: partita nuova. */
  restart(): void {
    this.strip = -1;
  }

  /** `cover`: quanto è nuvoloso; `storm`: temporale, da 0 a 1; `ash`: quanto è invece la cenere del vulcano. */
  update(renderer: THREE.WebGLRenderer, t: number, cover: number, storm: number, ash: number, flash: number, camera: THREE.Camera): void {
    const { uStorm, uAsh } = this.paint.uniforms;
    const hurry = this.strip >= 0 && Math.abs(uStorm.value - storm) + Math.abs(uAsh.value - ash) > 0.01;
    for (let i = 0; i < (hurry ? HURRY : 1); i++) this.advance(renderer, t, cover, storm, ash, flash, camera);
  }

  private advance(renderer: THREE.WebGLRenderer, t: number, cover: number, storm: number, ash: number, flash: number, camera: THREE.Camera): void {
    skyUniforms.uSkyFlash.value = flash;
    this.disc.value = 1 - storm;
    this.dome.position.copy(camera.position);
    const { uTime, uCover, uStorm, uAsh } = this.paint.uniforms;
    const { target } = this;
    if (this.strip < 0) {
      target.scissorTest = false;
      target.scissor.set(0, 0, WIDE, HIGH);
    } else {
      target.scissorTest = true;
      target.scissor.set((this.strip * WIDE) / STRIPS, 0, WIDE / STRIPS, HIGH);
    }
    // Tutte le strisce di un giro vedono lo stesso istante, o tra l'una e l'altra si vedrebbe una giunta.
    if (this.strip <= 0) {
      uTime.value = t;
      uCover.value = cover;
      uStorm.value = storm;
      uAsh.value = ash;
    }
    this.strip = (this.strip + 1) % STRIPS;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    this.screen.draw(renderer, this.paint, target);
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }
}

import * as THREE from 'three';
import { Fullscreen, pass } from './fullscreen';
import { noiseTexture } from './noise';
import { SUN } from './sunShadow';

/** Il cielo si calcola in una striscia: larga quanto l'orizzonte, alta dall'orizzonte allo zenit. */
const WIDE = 2048;
const HIGH = 320;
/** In quanti fotogrammi si rinnova tutta: le nuvole vanno piano, e un pezzetto alla volta non pesa. */
const STRIPS = 64;
/** Strisce per fotogramma mentre il cielo si fa buio: a una alla volta si vedrebbe la giunta. */
const HURRY = 8;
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

const SUN_DIR = `vec3(${SUN.toArray().map((n) => n.toFixed(5)).join(', ')})`;

/**
 * Cielo di giorno da cartone animato: azzurro pieno in alto, chiaro all'orizzonte, e cumuli bianchi e paffuti, fatti di
 * palle come la lana. Quando si annuvola arriva una coltre vera, attraversata a piccoli passi, che si fa ombra da sola:
 * è la stessa del temporale e della cenere.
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

vec3 atmosphere(vec3 ray, float mu) {
  vec3 c = mix(vec3(0.42, 0.9, 1.5), vec3(0.06, 0.34, 1.2), pow(smoothstep(0.0, 0.62, ray.y), 0.62));
  // Appena sopra le colline l'aria è quasi bianca, e attorno al sole si scalda.
  c += vec3(0.38, 0.3, 0.14) * exp(-ray.y * 11.0);
  return c + vec3(0.5, 0.42, 0.25) * pow(max(mu, 0.0), 18.0);
}

float dice(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

/**
 * Cumuli: ogni casella d'orizzonte può averne uno, una manciata di palle su una base piatta. Di ogni punto si tiene la
 * palla più vicina a chi guarda, che gli dà la luce. rgb: colore, a: quanto copre.
 */
vec4 cumulus(float around, float up, float row) {
  float cells = 7.0 + row * 4.0;
  float u = around * cells + row * 0.37 + uTime * (0.0016 + row * 0.0006);
  float here = floor(u);
  float scale = 6.2831853 / cells;
  // Il contorno non è mai un cerchio perfetto.
  float rough = texture(uNoise, vec2(around * 9.0, up * 1.9)).a - 0.5;
  vec4 best = vec4(0.0, 0.0, 0.0, -1.0);
  float cover = 0.0;
  for (int c = -1; c <= 1; c++) {
    float id = mod(here + float(c), cells) + row * 31.0;
    if (dice(vec2(id, 1.0)) > mix(0.62, 1.0, uCover)) continue;
    float size = (0.075 + 0.075 * dice(vec2(id, 2.0))) * (1.0 - row * 0.42);
    vec2 base = vec2((here + float(c) + 0.3 + 0.4 * dice(vec2(id, 3.0)) - u) * scale, mix(0.16 + 0.2 * dice(vec2(id, 4.0)), 0.05 + 0.05 * dice(vec2(id, 4.0)), row));
    for (int i = 0; i < 9; i++) {
      float k = float(i) / 8.0 * 2.0 - 1.0;
      float r = size * (0.34 + 0.5 * (1.0 - k * k)) * (0.78 + 0.44 * dice(vec2(id, 10.0 + float(i))));
      vec2 at = base + vec2(k * size * 2.1, r * 0.55 + size * 0.5 * (1.0 - abs(k)) * dice(vec2(id, 20.0 + float(i))));
      vec2 d = vec2(0.0, up) - at;
      float far = length(d) * (1.0 + rough * 0.28);
      float a = smoothstep(r, r * 0.86, far);
      if (a <= 0.0) continue;
      a *= smoothstep(-0.008, 0.02, up - base.y + rough * 0.02);
      cover = max(cover, a);
      float z = sqrt(max(0.0, r * r - far * far));
      if (z > best.w) best = vec4(d / r, (up - base.y) / (size * 1.5), z);
    }
  }
  float light = clamp(0.42 + best.y * 0.36 - best.x * 0.12 + best.z * 0.42, 0.0, 1.0);
  return vec4(mix(vec3(0.62, 0.86, 1.2), vec3(2.6, 2.5, 2.35), smoothstep(0.1, 0.85, light)), cover);
}

/** Da quando i cumuli diventano una coltre sola, da 0 a 1. */
float overcast() { return max(smoothstep(0.42, 0.9, uCover), uStorm); }

float lump(vec2 p, float h) {
  float wide = texture(uNoise, p * 0.021 + uTime * vec2(0.00042, 0.00013)).r;
  float fine = texture(uNoise, p * 0.093 + h * 0.09 + uTime * vec2(0.0011, 0.0004)).r;
  // Piatte sotto, a cupola sopra.
  float dome = smoothstep(0.0, 0.16, h) * (1.0 - h * h);
  float need = mix(0.8, 0.2, overcast());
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
  float thick = overcast();
  c = mix(c, vec3(0.62, 0.78, 0.98), thick * 0.55);
  for (int row = 1; row >= 0; row--) {
    vec4 puff = cumulus(vUv.x, asin(y), float(row));
    c = mix(c, puff.rgb, puff.a * (1.0 - thick * 0.6) * (row == 1 ? 0.85 : 1.0));
  }
  c = mix(c, dull, uStorm * 0.92);

  // Nuvole tra due quote: si entra dal basso e si sale.
  const int STEPS = 12;
  float curve = 1.0 / (y + 0.07);
  float through = 1.0;
  vec3 glow = vec3(0.0);
  float edge = 0.6 + 0.6 * pow(max(mu, 0.0), 6.0) + 1.6 * pow(max(mu, 0.0), 60.0);
  vec3 lit = mix(vec3(1.5, 1.48, 1.42), mix(vec3(0.4, 0.43, 0.48), vec3(0.5, 0.2, 0.11), uAsh), uStorm) * edge;
  vec3 dim = mix(vec3(0.5, 0.6, 0.78), mix(vec3(0.1, 0.12, 0.155), vec3(0.11, 0.07, 0.07), uAsh), uStorm);
  float start = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  for (int i = 0; i < STEPS && thick > 0.0; i++) {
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

/** Il cielo: colora la cupola, si specchia nelle pozze e dà il colore alla foschia lontana. */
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
          vec3 c = s.rgb + vec3(1.0, 0.93, 0.72) * disc * s.a * s.a * step(0.0, ray.y) * uDisc + vec3(0.45, 0.5, 0.62) * uSkyFlash;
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

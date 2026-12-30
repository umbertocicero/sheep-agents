import * as THREE from 'three';
import { breathe } from './breathe';
import type { Config } from '../config';
import { BLUR_OF, HALVE, SPREAD } from './depthOfField';
import { Fullscreen, pass } from './fullscreen';
import { noiseTexture } from './noise';
import { SKY_AT, skyUniforms } from './sky';
import { SUNLIT, SUNSET, shadeUniforms } from './sunShadow';
import { detail } from './surface';
import { wetGround } from './rain';

type Look = Config['render'];

/** Livelli del bagliore: ognuno metà del precedente, dal quarto di misura in giù. */
const GLOWS = 4;
const SUN_DIR = `vec3(${SUNSET.toArray().map((n) => n.toFixed(5)).join(', ')})`;

/** Dalla profondità al punto nel mondo. */
const PLACE = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 clip;
uniform mat4 toWorld;
uniform vec3 eye;
vec3 worldAt(vec2 uv, float depth) {
  vec4 p = toWorld * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}`;

/**
 * Aria, a metà misura. Rosso: occlusione, cioè quanto un punto è chiuso tra le cose vicine. Verde: quanta foschia c'è
 * fino a lì. Blu: quanta di quella foschia è al sole, contata a passi lungo lo sguardo: sono i raggi tra gli alberi.
 */
const AIR = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
${PLACE}
${SUNLIT}
uniform sampler2D uNoise;
uniform vec2 texel;
uniform float zoom;
uniform vec2 occlusion;
uniform vec3 mist;
uniform float time;
void main() {
  float depth = textureLod(tDepth, vUv, 0.0).r;
  vec3 p = worldAt(vUv, depth);
  vec3 way = p - eye;
  float far = length(way);
  way /= far;
  float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));

  float shut = 0.0;
  if (depth < 1.0 && far < 45.0) {
    // Il lato più vicino di ogni coppia: sui bordi l'altro appartiene a un'altra cosa.
    vec2 ex = vec2(texel.x, 0.0);
    vec2 ey = vec2(0.0, texel.y);
    vec3 r = worldAt(vUv + ex, textureLod(tDepth, vUv + ex, 0.0).r) - p;
    vec3 l = p - worldAt(vUv - ex, textureLod(tDepth, vUv - ex, 0.0).r);
    vec3 u = worldAt(vUv + ey, textureLod(tDepth, vUv + ey, 0.0).r) - p;
    vec3 d = p - worldAt(vUv - ey, textureLod(tDepth, vUv - ey, 0.0).r);
    vec3 n = normalize(cross(dot(r, r) < dot(l, l) ? r : l, dot(u, u) < dot(d, d) ? u : d));
    float reach = occlusion.y;
    vec2 size = min(reach * zoom / far, 0.12) * vec2(texel.x / texel.y, 1.0);
    for (int i = 0; i < 10; i++) {
      float a = (float(i) + dither) * 2.39996;
      vec2 uv = vUv + vec2(cos(a), sin(a)) * sqrt((float(i) + dither) / 10.0) * size;
      vec3 v = worldAt(uv, textureLod(tDepth, uv, 0.0).r) - p;
      float vv = dot(v, v);
      shut += max(0.0, dot(v, n) - 0.012 - far * 0.0015) / (vv + 0.02) * max(0.0, 1.0 - vv / (reach * reach));
    }
    shut *= occlusion.x * reach * 0.42 * (1.0 - smoothstep(28.0, 45.0, far));
  }

  // Foschia: più fitta in basso, a banchi che il vento sposta.
  float end = min(far, 60.0);
  const int STEPS = 10;
  float clear = 1.0;
  float lit = 0.0;
  float before = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + dither) / float(STEPS);
    t = t * t * end;
    float stride = ((float(i) + 1.0) * (float(i) + 1.0) - float(i) * float(i)) / float(STEPS * STEPS) * end;
    vec3 q = eye + way * t;
    float bank = textureLod(uNoise, q.xz * 0.017 + time * vec2(0.006, 0.002), 0.0).r;
    float thick = mist.x * (0.25 + smoothstep(0.35, 0.75, bank) * 1.6) * exp(-max(q.y, 0.0) / mist.y) + mist.z;
    float gone = 1.0 - exp(-thick * stride);
    lit += clear * gone * sunlitRough(q);
    clear *= 1.0 - gone;
  }
  color = vec4(1.0 - min(shut, 0.85), 1.0 - clear, lit, 1.0);
}`;

/** Toglie la grana dei campioni senza sbavare da una cosa all'altra. */
const SMOOTH = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tAir;
uniform highp sampler2D tDepth;
uniform vec2 clip;
uniform vec2 texel;
float depthAt(vec2 uv) { return clip.x * clip.y / (clip.y - textureLod(tDepth, uv, 0.0).r * (clip.y - clip.x)); }
void main() {
  float z = depthAt(vUv);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int x = -1; x <= 2; x++) {
    for (int y = -1; y <= 2; y++) {
      vec2 uv = vUv + (vec2(x, y) - 0.5) * texel;
      float w = 1.0 / (0.02 + abs(depthAt(uv) - z) / z * 6.0);
      sum += textureLod(tAir, uv, 0.0).rgb * w;
      total += w;
    }
  }
  color = vec4(sum / total, 1.0);
}`;

/** Ciò che brilla: vetri dei fanali (segnati nel quarto canale) e punti quasi bianchi. */
const BRIGHT = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tScene;
${PLACE}
uniform vec2 texel;
uniform float from;
void main() {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + (vec2(i & 1, i >> 1) * 2.0 - 1.0) * texel;
    vec4 s = texture(tScene, uv);
    float light = max(0.0, dot(s.rgb, vec3(0.35, 0.5, 0.15)) - from) / (1.0 - from);
    // Le pozze usano lo stesso canale, ma stanno a terra.
    float lamp = s.a < 0.7 && worldAt(uv, textureLod(tDepth, uv, 0.0).r).y > 0.2 ? 1.0 - s.a : 0.0;
    sum += s.rgb * (light * light + lamp * vec3(9.0, 5.6, 2.4));
  }
  color = vec4(min(sum * 0.25, vec3(1.0)), 1.0);
}`;

const SHRINK = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tFrom;
uniform vec2 texel;
void main() {
  vec3 c = texture(tFrom, vUv).rgb * 4.0;
  for (int i = 0; i < 4; i++) c += texture(tFrom, vUv + (vec2(i & 1, i >> 1) * 2.0 - 1.0) * texel).rgb;
  color = vec4(c / 8.0, 1.0);
}`;

const GROW = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tFrom;
uniform vec2 texel;
void main() {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 4; i++) c += texture(tFrom, vUv + (vec2(i & 1, i >> 1) * 2.0 - 1.0) * texel).rgb * 2.0;
  for (int i = 0; i < 4; i++) c += texture(tFrom, vUv + vec2(i == 0 ? 2 : i == 1 ? -2 : 0, i == 2 ? 2 : i == 3 ? -2 : 0) * texel).rgb;
  color = vec4(c / 12.0, 1.0);
}`;

/** Mette insieme tutto: mosso, riflessi, sfocatura, occlusione, foschia, bagliore e correzione dei colori. */
const COMPOSE = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
${BLUR_OF}
${SKY_AT}
uniform sampler2D tScene;
uniform sampler2D tBlur;
uniform sampler2D tAir;
uniform sampler2D tGlow;
uniform mat4 toWorld;
uniform mat4 toScreen;
uniform mat4 toLast;
uniform vec3 eye;
uniform float size;
/** Quanto della velocità resta impresso, e lunghezza massima. */
uniform vec2 smear;
uniform float aspect;
uniform float exposure;
uniform float bloom;
uniform float shafts;
uniform vec2 haze;
uniform vec4 grade;
uniform vec2 finish;
uniform float time;
uniform float uRain;

vec3 worldAt(vec2 uv, float depth) {
  vec4 p = toWorld * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}

/** ACES, come lo applica Three.js al resto della scena, e poi i valori dello schermo. */
vec3 film(vec3 c) {
  c *= exposure / 0.6;
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  c = clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThan(c, vec3(0.0031308))));
}

/** Segue il riflesso nell'immagine già disegnata finché non incontra qualcosa. A: quanto fidarsi. */
vec4 mirror(vec3 from, vec3 ray) {
  float stride = 0.12;
  float t = stride;
  for (int i = 0; i < 20; i++) {
    vec4 s = toScreen * vec4(from + ray * t, 1.0);
    vec2 uv = s.xy / s.w * 0.5 + 0.5;
    if (s.w <= 0.0 || min(uv.x, uv.y) < 0.0 || max(uv.x, uv.y) > 1.0) return vec4(0.0);
    float gap = s.w - depthAt(uv);
    if (gap > 0.0 && gap < stride * 1.5 + 0.25) {
      // Si torna indietro a metà passi fino al punto giusto.
      float back = stride;
      for (int k = 0; k < 4; k++) {
        back *= 0.5;
        s = toScreen * vec4(from + ray * (t - back), 1.0);
        uv = s.xy / s.w * 0.5 + 0.5;
        if (s.w - depthAt(uv) > 0.0) t -= back;
      }
      vec2 rim = smoothstep(vec2(0.0), vec2(0.08), uv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - uv);
      return vec4(textureLod(tScene, uv, 0.0).rgb, rim.x * rim.y * (1.0 - smoothstep(25.0, 40.0, t)));
    }
    stride *= 1.27;
    t += stride;
  }
  return vec4(0.0);
}

void main() {
  float depth = textureLod(tDepth, vUv, 0.0).r;
  vec3 p = worldAt(vUv, depth);
  vec3 way = p - eye;
  float far = length(way);
  way /= far;
  vec4 scene = textureLod(tScene, vUv, 0.0);
  vec3 c = scene.rgb;

  // Pozze: specchi veri, dove ciò che riflettono è inquadrato. Altrove resta il cielo calcolato nel prato.
  if (scene.a < 0.97 && p.y < 0.12) {
    vec2 tilt = vec2(sin(p.x * 5.0 + time * 2.1), sin(p.z * 6.0 - time * 1.7)) * (0.006 + uRain * 0.02);
    vec3 ray = reflect(way, normalize(vec3(tilt.x, 1.0, tilt.y)));
    vec4 seen = mirror(p + vec3(0.0, 0.03, 0.0), ray);
    c = mix(c, seen.rgb * vec3(0.86, 0.88, 0.9), seen.a * (1.0 - scene.a));
  }

  // Mosso: dov'era questo punto un attimo fa, visto dalla telecamera di allora.
  vec4 last = toLast * vec4(p, 1.0);
  vec2 trail = (vUv - (last.xy / last.w * 0.5 + 0.5)) * smear.x * vec2(aspect, 1.0);
  float len = length(trail);
  if (len > 0.0015) {
    trail *= min(1.0, smear.y / len) / vec2(aspect, 1.0);
    float start = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) - 0.5;
    vec3 sum = c;
    for (int i = 0; i < 7; i++) sum += textureLod(tScene, vUv + trail * ((float(i) + 0.5 + start) / 7.0 - 0.5), 0.0).rgb;
    c = sum / 8.0;
  }

  vec4 soft = texture(tBlur, vUv);
  c = mix(c, soft.rgb, max(smoothstep(0.3, 1.6, abs(blurOf(vUv)) * size), soft.a));

  vec3 air = texture(tAir, vUv).rgb;
  // Nelle fessure resta un po' di luce rimbalzata, calda.
  c *= mix(vec3(1.0), vec3(0.42, 0.34, 0.33), 1.0 - air.r);

  float mu = max(0.0, dot(way, ${SUN_DIR}));
  if (depth < 1.0) {
    // Prospettiva aerea: lontano le cose si perdono nel colore del cielo che hanno dietro.
    // La lava, che si segna nel quarto canale meno dei fanali, si vede anche da lontano.
    float lost = (1.0 - exp(-max(0.0, far - haze.x) * haze.y)) * (1.0 - 0.8 * smoothstep(0.98, 0.75, scene.a) * step(4.0, p.y));
    c = mix(c, film(skyRaw(vec3(way.x, 0.03 + max(way.y, 0.0) * 0.5, way.z), 4.0).rgb), lost);
  } else {
    // Sul cielo la sfocatura ha sparso il colore dei monti senza foschia: attorno alle creste resterebbe un filo chiaro.
    vec3 sky = film(skyAt(way, 0.0));
    // Fulmini, fumo e lava non hanno profondità: dove l'immagine non è il cielo nudo c'è uno di loro, e resta.
    float bare = 1.0 - smoothstep(0.03, 0.12, distance(scene.rgb, sky));
    c = mix(mix(scene.rgb, c, bare), sky, soft.a > 0.5 ? 0.0 : bare * 0.85 * (1.0 - smoothstep(0.96, 0.985, mu)));
  }
  vec3 shade = film(skyRaw(vec3(way.x, 0.2, way.z), 6.0).rgb * 0.75);
  c = mix(c, shade, air.g);
  vec3 beam = mix(vec3(1.0, 0.72, 0.46), mix(vec3(0.6, 0.66, 0.74), vec3(0.8, 0.4, 0.24), grade.w), grade.x) * air.b * shafts * (0.35 + 1.9 * mu * mu * mu);
  c = 1.0 - (1.0 - c) * (1.0 - clamp(beam, 0.0, 1.0));
  c = 1.0 - (1.0 - c) * (1.0 - clamp(texture(tGlow, vUv).rgb * bloom, 0.0, 1.0));

  // Colore: ombre fredde e luci calde; con le nuvole tutto si spegne un poco, nel temporale diventa livido, sotto la cenere del vulcano rossastro.
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 cool = mix(vec3(0.93, 1.0, 1.09), mix(vec3(0.88, 0.99, 1.12), vec3(1.02, 0.98, 1.0), grade.w), grade.x);
  vec3 warm = mix(vec3(1.045, 1.0, 0.94), mix(vec3(0.96, 1.0, 1.05), vec3(1.08, 0.98, 0.9), grade.w), grade.x);
  c *= mix(cool, warm, smoothstep(0.08, 0.72, grey));
  c = mix(vec3(grey), c, grade.y);
  c = mix(c, c * c * (3.0 - 2.0 * c), grade.z);
  vec2 off = (vUv - 0.5) * vec2(min(aspect, 1.9) / 1.9 * 1.9, 1.0);
  c *= 1.0 - finish.x * smoothstep(0.35, 1.15, length(off));
  c += (fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * finish.y;
  color = vec4(c, 1.0);
}`;

/** Che aria tira: lo decide il meteo. */
export interface Mood {
  storm: number;
  /** Quanto è cenere del vulcano invece che temporale. */
  ash: number;
  cover: number;
  mist: number;
}

/**
 * La ripresa: la scena si disegna in memoria con le sue distanze, poi passa da qui come da una cinepresa.
 * Quasi tutto si calcola a metà misura o meno, per l'iPhone. Solo grafica: niente dipende dai ruoli.
 */
export class Cinema {
  /** Distanza a fuoco (m), che insegue `aim` come un obiettivo automatico. */
  private focus = 0;
  /** Se la scheda grafica accetta il disegno in memoria: si scopre al primo fotogramma. */
  private works: boolean | undefined;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly half: THREE.WebGLRenderTarget;
  private readonly soft: THREE.WebGLRenderTarget;
  private readonly air: THREE.WebGLRenderTarget;
  private readonly smoothed: THREE.WebGLRenderTarget;
  private readonly glows: THREE.WebGLRenderTarget[];
  private readonly passes: Record<'air' | 'smooth' | 'halve' | 'spread' | 'bright' | 'shrink' | 'grow' | 'compose', THREE.RawShaderMaterial>;
  private readonly screen = new Fullscreen();
  private readonly size = new THREE.Vector2();
  private readonly clip = new THREE.Vector2();
  private readonly toWorld = new THREE.Matrix4();
  private readonly toScreen = new THREE.Matrix4();
  private readonly toLast = new THREE.Matrix4();
  private readonly last = { at: new THREE.Vector3(), look: new THREE.Vector3(), fov: 0, known: false };
  private readonly look = new THREE.Vector3();
  private time = 0;

  constructor(private readonly cfg: Look, samples: number) {
    const { lens, cinema } = cfg;
    this.target = new THREE.WebGLRenderTarget(1, 1, { stencilBuffer: true, samples });
    this.target.texture.generateMipmaps = false;
    this.target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type);
    this.target.depthTexture.format = THREE.DepthStencilFormat;
    // Colori già pronti per lo schermo, come nel canvas: in luce lineare le trasparenze (fumo, polvere) verrebbero
    // diverse. Three.js lo fa solo per i bersagli dei visori: è l'unico modo per chiederglielo, ACES compreso.
    this.target.texture.colorSpace = THREE.SRGBColorSpace;
    // Senza dirlo, texture e copia con i bordi levigati avrebbero formati diversi e su PC lo schermo resterebbe nero.
    this.target.texture.internalFormat = 'RGBA8';
    (this.target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    const plain = () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    [this.half, this.soft, this.air, this.smoothed] = [plain(), plain(), plain(), plain()];
    this.glows = Array.from({ length: GLOWS }, plain);

    const depth = { tDepth: { value: this.target.depthTexture }, clip: { value: this.clip } };
    const place = { ...depth, toWorld: { value: this.toWorld }, eye: { value: new THREE.Vector3() } };
    const blur = {
      ...depth,
      focus: { value: 1 },
      farRange: { value: new THREE.Vector2(lens.farStart, 1 - lens.farStart) },
      nearRange: { value: new THREE.Vector3(lens.nearStart, lens.nearFull - lens.nearStart, lens.near) },
    };
    const scene = { tScene: { value: this.target.texture } };
    const texel = () => ({ value: new THREE.Vector2() });
    this.passes = {
      air: pass(AIR, {
        ...place, ...shadeUniforms, uNoise: { value: noiseTexture() }, texel: texel(), zoom: { value: 1 }, time: { value: 0 },
        occlusion: { value: new THREE.Vector2(cinema.occlusion, cinema.occlusionReach) }, mist: { value: new THREE.Vector3(0, cinema.mistHeight, 0) },
      }),
      smooth: pass(SMOOTH, { ...depth, tAir: { value: this.air.texture }, texel: texel() }),
      halve: pass(HALVE, { ...blur, ...scene, texel: texel() }),
      spread: pass(SPREAD, { tHalf: { value: this.half.texture }, radius: { value: new THREE.Vector2() }, reach: { value: 1 } }),
      bright: pass(BRIGHT, { ...place, ...scene, texel: texel(), from: { value: cinema.bloomFrom } }),
      shrink: pass(SHRINK, { tFrom: { value: null }, texel: texel() }),
      // Ogni livello si aggiunge al precedente.
      grow: pass(GROW, { tFrom: { value: null }, texel: texel() }, { blending: THREE.AdditiveBlending, transparent: true }),
      compose: pass(COMPOSE, {
        ...blur, ...place, ...scene, ...skyUniforms, uRain: wetGround.uRain,
        tBlur: { value: this.soft.texture }, tAir: { value: this.smoothed.texture }, tGlow: { value: this.glows[0].texture },
        toScreen: { value: this.toScreen }, toLast: { value: this.toLast }, size: { value: 1 }, smear: { value: new THREE.Vector2() },
        aspect: { value: 1 }, exposure: { value: cinema.exposure }, bloom: { value: cinema.bloom }, shafts: { value: cinema.shafts },
        haze: { value: new THREE.Vector2(cinema.hazeFrom, cinema.haze) }, grade: { value: new THREE.Vector4() },
        finish: { value: new THREE.Vector2(cinema.vignette, cinema.grain) }, time: { value: 0 },
      }),
    };
  }

  /** Prepara gli shader della ripresa e di ciò che `scene` contiene, senza fermare la pagina. */
  async compile(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<void> {
    const waits: Promise<unknown>[] = [];
    // Gli shader della scena cambiano secondo dove si disegna: vanno chiesti per la memoria, non per lo schermo.
    for (const part of [...scene.children]) {
      renderer.setRenderTarget(this.target);
      waits.push(renderer.compileAsync(part, camera, scene));
      renderer.setRenderTarget(null);
      await breathe();
    }
    waits.push(this.screen.compile(renderer, Object.values(this.passes)));
    await Promise.all(waits);
  }

  /** Porta il fuoco a `distance` metri: con dolcezza, o subito dopo uno stacco. */
  aim(distance: number, dt: number, cut = false): void {
    if (cut || this.focus === 0) this.focus = distance;
    // Si insegue il logaritmo: da vicino a lontano ci mette quanto da lontano a vicino.
    else this.focus *= Math.pow(distance / this.focus, 1 - Math.exp(-dt * this.cfg.lens.speed));
    if (cut) this.last.known = false;
  }

  private resize(w: number, h: number): void {
    if (this.target.width === w && this.target.height === h) return;
    this.target.setSize(w, h);
    for (const t of [this.half, this.soft, this.air, this.smoothed]) t.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.glows.forEach((t, i) => t.setSize(Math.max(2, Math.ceil(w / 4 / 2 ** i)), Math.max(2, Math.ceil(h / 4 / 2 ** i))));
  }

  /** Quanto si è mossa la telecamera dal fotogramma prima. Uno stacco non lascia scie. */
  private follow(camera: THREE.PerspectiveCamera, dt: number, aiming: boolean): void {
    const { last, cfg: { cinema } } = this;
    camera.getWorldDirection(this.look);
    const jump = !last.known || last.at.distanceTo(camera.position) > 1.5 || last.look.dot(this.look) < 0.8;
    this.toLast.copy(jump ? this.toScreen.clone().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse) : this.toScreen);
    this.toScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.toWorld.copy(this.toScreen).invert();
    last.at.copy(camera.position);
    last.look.copy(this.look);
    last.known = true;
    // Con pochi fotogrammi il movimento tra l'uno e l'altro è più lungo: la scia no.
    this.passes.compose.uniforms.smear.value.set(
      dt > 0 ? Math.min(1, (cinema.shutter / 60) / dt) : 0,
      cinema.smear * (aiming ? cinema.smearAiming : 1),
    );
  }

  /** Disegna la scena sullo schermo. False se questa scheda grafica non può: allora va disegnata senza effetti. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, mood: Mood, dt: number, aiming: boolean): boolean {
    const { x: w, y: h } = renderer.getDrawingBufferSize(this.size);
    const { cinema, lens } = this.cfg;
    const { air, smooth, halve, spread, bright, shrink, grow, compose } = this.passes;
    this.resize(w, h);
    renderer.setRenderTarget(this.target);
    if (this.works === undefined) {
      const gl = renderer.getContext();
      this.works = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    }
    if (!this.works) {
      renderer.setRenderTarget(null);
      return false;
    }
    detail.uMask.value = 1;
    renderer.render(scene, camera);
    detail.uMask.value = 0;

    this.follow(camera, dt, aiming);
    this.time = (this.time + dt) % 600;
    this.clip.set(camera.near, camera.far);
    const r = lens.size * h;
    for (const m of [air, bright, compose]) m.uniforms.eye.value.copy(camera.position);
    for (const m of [air, compose]) m.uniforms.time.value = this.time;
    for (const m of [halve, compose]) m.uniforms.focus.value = this.focus;
    air.uniforms.texel.value.set(2 / w, 2 / h);
    air.uniforms.zoom.value = camera.projectionMatrix.elements[5] / 2;
    air.uniforms.mist.value.set(cinema.mist * (0.25 + mood.mist * 2.2), cinema.mistHeight * (0.8 + mood.mist * 0.7), 0.0004 + mood.mist * 0.0012 + mood.storm * 0.0012);
    smooth.uniforms.texel.value.set(2 / w, 2 / h);
    halve.uniforms.texel.value.set(1 / w, 1 / h);
    spread.uniforms.radius.value.set(r / w, r / h);
    spread.uniforms.reach.value = r / 2;
    bright.uniforms.texel.value.set(1 / w, 1 / h);
    compose.uniforms.size.value = r;
    compose.uniforms.aspect.value = w / h;
    compose.uniforms.haze.value.set(cinema.hazeFrom - mood.mist * 12, cinema.haze * (0.7 + mood.mist * 0.9 + mood.storm * 0.6));
    const dull = Math.max(0, mood.cover - 0.4);
    compose.uniforms.grade.value.set(mood.storm, 1.09 - dull * 0.16 - mood.storm * 0.2, 0.16 + mood.storm * 0.12, mood.ash);

    const draw = (m: THREE.Material, to: THREE.WebGLRenderTarget | null) => this.screen.draw(renderer, m, to);
    draw(air, this.air);
    draw(smooth, this.smoothed);
    draw(halve, this.half);
    draw(spread, this.soft);
    draw(bright, this.glows[0]);
    const step = (m: THREE.RawShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) => {
      m.uniforms.tFrom.value = from.texture;
      m.uniforms.texel.value.set(1 / from.width, 1 / from.height);
      draw(m, to);
    };
    for (let i = 1; i < GLOWS; i++) step(shrink, this.glows[i - 1], this.glows[i]);
    const { autoClear } = renderer;
    renderer.autoClear = false;
    for (let i = GLOWS - 1; i > 0; i--) step(grow, this.glows[i], this.glows[i - 1]);
    renderer.autoClear = autoClear;
    draw(compose, null);
    return true;
  }
}

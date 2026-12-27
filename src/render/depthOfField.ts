import * as THREE from 'three';
import type { Config } from '../config';

type Lens = Config['render']['lens'];

/**
 * Quanto è sfocato ciò che sta a `z` metri con il fuoco a `focus`: da -1 (vicinissimo) a 1 (lontanissimo),
 * 0 dov'è nitido. La zona nitida si allarga con la distanza del fuoco, come in una lente vera.
 * La stessa formula sta nello shader (`blurOf`).
 */
export function blurAt(z: number, focus: number, lens: Lens): number {
  const far = (1 - focus / z - lens.farStart) / (1 - lens.farStart);
  if (far > 0) return Math.min(1, far);
  const near = (focus / z - lens.nearStart) / (lens.nearFull - lens.nearStart);
  return near > 0 ? -Math.min(1, near) * lens.near : 0;
}

const VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const BLUR_OF = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 clip;
uniform float focus;
uniform vec2 farRange;
uniform vec3 nearRange;
float blurOf(vec2 uv) {
  float d = texture(tDepth, uv).r;
  float z = clip.x * clip.y / (clip.y - d * (clip.y - clip.x));
  float f = clamp((1.0 - focus / z - farRange.x) / farRange.y, 0.0, 1.0);
  float n = clamp((focus / z - nearRange.x) / nearRange.y, 0.0, 1.0) * nearRange.z;
  return f - n;
}`;

/** Dimezza l'immagine. Chi è nitido pesa poco, così il suo colore non sbava sullo sfondo sfocato. */
const HALVE = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tScene;
uniform vec2 texel;
${BLUR_OF}
void main() {
  vec3 sum = vec3(0.0);
  float blur = 0.0;
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + (vec2(i & 1, i >> 1) - 0.5) * texel;
    float b = blurOf(uv);
    float w = abs(b) + 0.002;
    sum += texture(tScene, uv).rgb * w;
    blur += b * w;
    total += w;
  }
  color = vec4(sum / total, blur / total * 0.5 + 0.5);
}`;

/** Ogni punto raccoglie i vicini abbastanza sfocati da arrivare fin lì, disposti a spirale in un cerchio. */
const SPREAD = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tHalf;
/** Raggio massimo della sfocatura, in parti dell'immagine, e la sua lunghezza in pixel dimezzati. */
uniform vec2 radius;
uniform float reach;
const int TAPS = 18;
void main() {
  vec4 mid = texture(tHalf, vUv);
  float own = mid.a * 2.0 - 1.0;
  // Si sommano i quadrati: le luci restano accese come in una foto, invece di spegnersi nella media.
  vec3 sum = mid.rgb * mid.rgb;
  float total = 1.0;
  float over = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float r = sqrt((float(i) + 0.5) / float(TAPS));
    float a = float(i) * 2.39996;
    vec4 s = texture(tHalf, vUv + vec2(cos(a), sin(a)) * r * radius);
    float b = s.a * 2.0 - 1.0;
    // Lo sfondo non copre ciò che gli sta davanti; un oggetto vicino e sfocato invece sì.
    float size = b < 0.0 ? -b : min(b, max(own, 0.0));
    float w = clamp((size - r) * reach + 1.0, 0.0, 1.0) * step(0.01, size);
    sum += s.rgb * s.rgb * w;
    total += w;
    if (b < 0.0) over += w;
  }
  color = vec4(sqrt(sum / total), clamp(over / float(TAPS) * 2.0, 0.0, 1.0));
}`;

const COMPOSE = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D tScene;
uniform sampler2D tBlur;
/** Raggio massimo in pixel veri. */
uniform float size;
${BLUR_OF}
void main() {
  vec3 sharp = texture(tScene, vUv).rgb;
  vec4 soft = texture(tBlur, vUv);
  float own = smoothstep(0.3, 1.6, abs(blurOf(vUv)) * size);
  color = vec4(mix(sharp, soft.rgb, max(own, soft.a)), 1.0);
}`;

/**
 * Profondità di campo: la scena si disegna in memoria con le sue distanze, poi si sfoca ciò che è lontano dal
 * punto a fuoco. La sfocatura si calcola a metà misura, per l'iPhone. Solo grafica: dipende dalla distanza e basta.
 */
export class DepthOfField {
  /** Distanza a fuoco (m), che insegue `aim` come un obiettivo automatico. */
  private focus = 0;
  /** Se la scheda grafica accetta il disegno in memoria: si scopre al primo fotogramma. */
  private works: boolean | undefined;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly half: THREE.WebGLRenderTarget;
  private readonly soft: THREE.WebGLRenderTarget;
  private readonly halve: THREE.RawShaderMaterial;
  private readonly spread: THREE.RawShaderMaterial;
  private readonly compose: THREE.RawShaderMaterial;
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private readonly stage = new THREE.Scene();
  private readonly eye = new THREE.Camera();
  private readonly size = new THREE.Vector2();

  constructor(private readonly lens: Lens, samples: number) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { stencilBuffer: true, samples });
    this.target.texture.generateMipmaps = false;
    this.target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedInt248Type);
    this.target.depthTexture.format = THREE.DepthStencilFormat;
    // Colori già pronti per lo schermo, come nel canvas: in luce lineare le trasparenze (ombre, fumo) verrebbero
    // diverse. Three.js lo fa solo per i bersagli dei visori: è l'unico modo per chiederglielo.
    this.target.texture.colorSpace = THREE.SRGBColorSpace;
    // Senza dirlo, texture e copia con i bordi levigati avrebbero formati diversi e su PC lo schermo resterebbe nero.
    this.target.texture.internalFormat = 'RGBA8';
    (this.target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    this.half = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.soft = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    const depth = {
      tDepth: { value: this.target.depthTexture },
      clip: { value: new THREE.Vector2() },
      focus: { value: 1 },
      farRange: { value: new THREE.Vector2(lens.farStart, 1 - lens.farStart) },
      nearRange: { value: new THREE.Vector3(lens.nearStart, lens.nearFull - lens.nearStart, lens.near) },
    };
    const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: `in vec3 position;${VERTEX}`, fragmentShader, uniforms, depthTest: false, depthWrite: false,
    });
    this.halve = pass(HALVE, { ...depth, tScene: { value: this.target.texture }, texel: { value: new THREE.Vector2() } });
    this.spread = pass(SPREAD, { tHalf: { value: this.half.texture }, radius: { value: new THREE.Vector2() }, reach: { value: 1 } });
    this.compose = pass(COMPOSE, { ...depth, tScene: { value: this.target.texture }, tBlur: { value: this.soft.texture }, size: { value: 1 } });
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(triangle, this.halve);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  /** Porta il fuoco a `distance` metri: con dolcezza, o subito dopo uno stacco. */
  aim(distance: number, dt: number, cut = false): void {
    if (cut || this.focus === 0) this.focus = distance;
    // Si insegue il logaritmo: da vicino a lontano ci mette quanto da lontano a vicino.
    else this.focus *= Math.pow(distance / this.focus, 1 - Math.exp(-dt * this.lens.speed));
  }

  /** Disegna la scena sullo schermo. False se questa scheda grafica non può: allora va disegnata senza effetto. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): boolean {
    const { x: w, y: h } = renderer.getDrawingBufferSize(this.size);
    if (this.target.width !== w || this.target.height !== h) {
      this.target.setSize(w, h);
      this.half.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
      this.soft.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    }
    const r = this.lens.size * h;
    this.halve.uniforms.texel.value.set(1 / w, 1 / h);
    this.halve.uniforms.clip.value.set(camera.near, camera.far);
    this.halve.uniforms.focus.value = this.focus;
    this.compose.uniforms.focus.value = this.focus;
    this.compose.uniforms.size.value = r;
    this.spread.uniforms.radius.value.set(r / w, r / h);
    this.spread.uniforms.reach.value = r / 2;
    renderer.setRenderTarget(this.target);
    if (this.works === undefined) {
      const gl = renderer.getContext();
      this.works = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    }
    if (!this.works) {
      renderer.setRenderTarget(null);
      return false;
    }
    renderer.render(scene, camera);
    this.pass(renderer, this.halve, this.half);
    this.pass(renderer, this.spread, this.soft);
    this.pass(renderer, this.compose, null);
    return true;
  }

  private pass(renderer: THREE.WebGLRenderer, material: THREE.Material, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.stage, this.eye);
  }
}

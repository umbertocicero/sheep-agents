import * as THREE from 'three';

/** Gocce in volo e schizzi a terra: tutti in un solo disegno ciascuno, mossi dallo shader. */
const DROPS = 800;
const SPLASHES = 200;
/** Volume di pioggia che accompagna la telecamera (m): largo, alto, profondo. */
const BOX = new THREE.Vector3(26, 12, 26);
/** Dove cade: dritta e in fretta, appena spinta dal vento (m/s). */
const FALL = new THREE.Vector3(1.9, -15, 0.7);
/** In quanto tempo la pioggia arriva, smette, e il prato si bagna (s). */
const START = 4;
const STOP = 1.5;
const SOAK = 14;
const DRY = 75;
/** Un giro dell'orologio (s): numeri piccoli, così lo shader resta preciso anche in una partita lunga. */
const LAP = 600;

/** Quante pecore si specchiano nelle pozze: le più vicine a chi guarda. */
export const MIRRORED = 10;

/** Ciò che il prato bagnato deve sapere (`meadow.ts`). Solo grafica, mai nel protocollo. */
export const wetGround = {
  uRainTime: { value: 0 },
  /** Quanto piove e quanto è bagnato il prato, da 0 a 1. */
  uRain: { value: 0 },
  uWet: { value: 0 },
  /** Lampo in corso, da 0 a 1. */
  uFlash: { value: 0 },
  /** Pecore specchiate: centro del corpo e quanto si vedono. */
  uMirrored: { value: Array.from({ length: MIRRORED }, () => new THREE.Vector4()) },
};

interface Woolly {
  x: number;
  z: number;
  alive: boolean;
}

/** Pioggia: comincia a poco a poco, forte con i fulmini e leggera negli scrosci. È uguale per tutti e non dipende da nessuna pecora. */
export class Rain {
  readonly group = new THREE.Group();
  private readonly center = { value: new THREE.Vector3() };
  private readonly look = new THREE.Vector3();
  private readonly drops: THREE.InstancedBufferGeometry;
  private readonly splashes: THREE.InstancedBufferGeometry;

  constructor() {
    this.drops = quads(DROPS);
    this.splashes = quads(SPLASHES);
    for (const [geo, material] of [[this.drops, dropMaterial(this.center)], [this.splashes, splashMaterial(this.center)]] as const) {
      const mesh = new THREE.Mesh(geo, material);
      mesh.frustumCulled = false;
      // Sopra ombre, polvere ed erba, come le particelle.
      mesh.renderOrder = 4;
      this.group.add(mesh);
    }
    this.clear();
  }

  /** Partita nuova: cielo e prato asciutti. */
  clear(): void {
    wetGround.uRain.value = wetGround.uWet.value = wetGround.uFlash.value = 0;
    this.group.visible = false;
  }

  /** Meno gocce per i telefoni lenti. */
  light(low: boolean): void {
    this.drops.instanceCount = low ? DROPS / 2 : DROPS;
    this.splashes.instanceCount = low ? SPLASHES / 2 : SPLASHES;
  }

  /** `falling`: quanto deve piovere, da 0 a 1. */
  update(dt: number, falling: number, flash: number, camera: THREE.Camera, sheep: readonly Woolly[]): void {
    const { uRain, uWet, uRainTime, uFlash } = wetGround;
    const move = (from: number, to: number, up: number, down: number) => (from < to ? Math.min(to, from + up) : Math.max(to, from - down));
    uRain.value = move(uRain.value, falling, dt / START, dt / STOP);
    // Il prato si asciuga molto più piano di quanto si bagna: dopo uno scroscio le pozze restano.
    uWet.value = move(uWet.value, falling > 0 ? Math.min(1, falling * 1.4) : 0, dt / SOAK, dt / DRY);
    this.group.visible = uRain.value > 0;
    uRainTime.value = (uRainTime.value + dt) % LAP;
    uFlash.value = flash;
    // Le gocce servono davanti a chi guarda, non alle spalle.
    camera.getWorldDirection(this.look);
    this.center.value.copy(camera.position).addScaledVector(this.look, BOX.z * 0.36);
    this.center.value.y = Math.max(BOX.y / 2 - 1, camera.position.y);
    this.mirror(camera.position, sheep);
  }

  private mirror(eye: THREE.Vector3, sheep: readonly Woolly[]): void {
    const far = (s: Woolly) => Math.hypot(s.x - eye.x, s.z - eye.z);
    const near = sheep.map((s) => ({ s, d: far(s) })).filter(({ s, d }) => d < 30 && (s.x - eye.x) * this.look.x + (s.z - eye.z) * this.look.z > 0)
      .sort((a, b) => a.d - b.d);
    // Il riflesso dell'ultima sfuma, così il cambio non si nota.
    const edge = near[MIRRORED]?.d ?? 30;
    wetGround.uMirrored.value.forEach((v, i) => {
      const n = near[i];
      if (n) v.set(n.s.x, n.s.alive ? 0.85 : 0.4, n.s.z, THREE.MathUtils.clamp((edge - n.d) / 2, 0, 1));
      else v.set(0, 0, 0, 0);
    });
  }
}

function quads(count: number): THREE.InstancedBufferGeometry {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setIndex(quad.getIndex());
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = count;
  return geo;
}

const vec3 = (v: THREE.Vector3) => `vec3(${v.toArray().map((n) => n.toFixed(2)).join(', ')})`;

function material(center: { value: THREE.Vector3 }, vertexShader: string, fragmentShader: string): THREE.ShaderMaterial {
  const { uRainTime, uRain, uFlash } = wetGround;
  return new THREE.ShaderMaterial({
    uniforms: { uRainTime, uRain, uFlash, uCenter: center },
    vertexShader: `
      attribute vec4 aSeed;
      uniform float uRainTime;
      uniform float uRain;
      uniform vec3 uCenter;
      varying vec2 vP;
      varying float vA;
      ${vertexShader}`,
    fragmentShader: `
      uniform float uFlash;
      varying vec2 vP;
      varying float vA;
      ${fragmentShader}`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/** Righe sottili orientate come la caduta. Il volume si ripete attorno alla telecamera: girandosi piove ovunque. */
function dropMaterial(center: { value: THREE.Vector3 }): THREE.ShaderMaterial {
  return material(center, `
      const vec3 BOX = ${vec3(BOX)};
      const vec3 FALL = ${vec3(FALL)};
      void main() {
        // Ogni goccia ha la sua velocità.
        vec3 at = aSeed.xyz * BOX + FALL * (0.85 + 0.3 * aSeed.w) * uRainTime;
        at = mod(at - uCenter + BOX * 0.5, BOX) - BOX * 0.5 + uCenter;
        vec3 toEye = cameraPosition - at;
        float d = length(toEye);
        vec3 along = normalize(FALL);
        vec3 side = normalize(cross(along, toEye));
        // Mai più sottile di un punto dello schermo, o da lontano sfarfalla.
        float w = max(0.007, d * 0.0013);
        at += along * position.y * (0.2 + 0.14 * aSeed.w) + side * position.x * w;
        vP = position.xy;
        // Arriva una goccia alla volta. Addosso alla telecamera e ai bordi del volume svanisce.
        vA = step(aSeed.w, uRain) * smoothstep(1.2, 3.5, d) * (1.0 - smoothstep(16.0, 22.0, d));
        gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
      }`, `
      void main() {
        float a = (1.0 - abs(vP.x)) * (1.0 - vP.y * vP.y) * vA * (0.46 + 0.3 * uFlash);
        gl_FragColor = linearToOutputTexel(vec4(0.62, 0.74, 0.86, a));
      }`);
}

/** Goccioline che rimbalzano da terra, ogni volta in un punto diverso. */
function splashMaterial(center: { value: THREE.Vector3 }): THREE.ShaderMaterial {
  return material(center, `
      varying float vK;
      void main() {
        float beat = uRainTime * (2.2 + aSeed.w) + aSeed.z * 7.0;
        float n = floor(beat);
        vK = fract(beat);
        vec2 spot = fract(aSeed.xy + n * vec2(0.6180, 0.7549)) * 22.0;
        spot = mod(spot - uCenter.xz + 11.0, 22.0) - 11.0 + uCenter.xz;
        vP = position.xy;
        vA = step(aSeed.w, uRain) * (1.0 - smoothstep(9.0, 11.0, length(spot - uCenter.xz)));
        vec4 mv = viewMatrix * vec4(spot.x, 0.14, spot.y, 1.0);
        mv.xy += position.xy * vec2(0.17, 0.14);
        gl_Position = projectionMatrix * mv;
      }`, `
      varying float vK;
      void main() {
        // Tre goccioline ad arco e la coroncina alla base.
        float a = 0.0;
        for (int i = -1; i <= 1; i++) {
          float s = float(i);
          vec2 at = vec2(s * vK * 0.75, -0.85 + (3.4 - abs(s)) * vK * (1.0 - vK) * 1.7);
          a = max(a, smoothstep(0.2, 0.06, length((vP - at) * vec2(1.0, 0.8))));
        }
        float r = length((vP - vec2(0.0, -0.85)) * vec2(1.0, 3.4));
        a = max(a, 0.6 * smoothstep(0.22, 0.05, abs(r - vK * 0.9)));
        a *= (1.0 - vK) * vA * 0.6;
        if (a < 0.01) discard;
        gl_FragColor = linearToOutputTexel(vec4(0.66, 0.78, 0.88, a));
      }`);
}

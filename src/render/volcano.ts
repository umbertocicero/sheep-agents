import * as THREE from 'three';
import { fbm, noiseTexture, ridges } from './noise';
import { after, before, patch } from './patch';
import { dye } from './soft';
import { SKIN, skin, surfaceMat } from './surface';
import { merge } from './geometry';

/** Dove sta la montagna, ben oltre il recinto: si vede anche dal menu. */
export const VOLCANO = { x: -46, z: -200 };
/** Raggio e altezza (m), e quanto resta in piedi quando la cima salta. */
const FOOT = 114;
const HIGH = 98;
const RIM = 73;
const CRATER = 15;
/** La bocca da cui escono massi, lava e fumo. */
export const MOUTH = new THREE.Vector3(VOLCANO.x, RIM - 6, VOLCANO.z);

/** In quanto salta la cima, e in quanto la lava arriva a valle (s). */
const BLOW = 0.35;
const POUR = 26;
const PUFFS = 46;
const LAPILLI = 80;
const FLAKES = 260;

/** Quanto le altre montagne si abbassano in (x, z) per farle posto, da 0 a 1. */
export const clearing = (x: number, z: number): number => 1 - THREE.MathUtils.smoothstep(Math.hypot(x - VOLCANO.x, z - VOLCANO.z), FOOT * 0.55, FOOT * 1.25);

const uniforms = {
  /** 0 montagna intera, 1 cima saltata. */
  uBlown: { value: 0 },
  /** Fin dove è arrivata la lava, da 0 a 1. */
  uFlow: { value: 0 },
  /** Secondi dall'eruzione. */
  uAge: { value: 0 },
  uCenter: { value: new THREE.Vector3() },
  uNoise: { value: null as THREE.Texture | null },
};

/**
 * La montagna all'orizzonte. C'è in ogni partita, uguale per tutti; se a tempo scaduto tocca al vulcano
 * la cima salta, si apre il cratere, scende la lava e si alza la colonna di fumo. Solo grafica.
 */
export class Volcano {
  readonly group = new THREE.Group();
  private readonly fire = new THREE.Group();
  private readonly ash: THREE.Mesh;
  private readonly look = new THREE.Vector3();
  private readonly counts: [THREE.InstancedBufferGeometry, number][] = [];

  constructor() {
    uniforms.uNoise.value = noiseTexture();
    const mountain = new THREE.Mesh(mountainGeometry(), mountainMaterial());
    mountain.position.set(VOLCANO.x, 0, VOLCANO.z);
    const add = (count: number, material: THREE.ShaderMaterial, order: number) => {
      const geo = quads(count);
      this.counts.push([geo, count]);
      const mesh = new THREE.Mesh(geo, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      return mesh;
    };
    this.ash = add(FLAKES, ashMaterial(), 4);
    this.fire.add(add(PUFFS, smokeMaterial(), 1), add(LAPILLI, lapilliMaterial(), 2));
    this.group.add(mountain, this.fire, this.ash);
    this.reset();
  }

  /** Partita nuova: di nuovo una montagna. */
  reset(): void {
    uniforms.uBlown.value = uniforms.uFlow.value = uniforms.uAge.value = 0;
    this.fire.visible = this.ash.visible = false;
  }

  /** Meno fumo e cenere per i telefoni lenti. */
  light(low: boolean): void {
    for (const [geo, count] of this.counts) geo.instanceCount = low ? Math.ceil(count / 2) : count;
  }

  update(dt: number, erupting: boolean, camera: THREE.Camera): void {
    this.fire.visible = this.ash.visible = erupting;
    if (!erupting) return;
    uniforms.uAge.value += dt;
    uniforms.uBlown.value = Math.min(1, uniforms.uBlown.value + dt / BLOW);
    uniforms.uFlow.value = Math.min(1, uniforms.uFlow.value + dt / POUR);
    camera.getWorldDirection(this.look);
    uniforms.uCenter.value.copy(camera.position).addScaledVector(this.look, 9);
  }
}

function mountainGeometry(): THREE.BufferGeometry {
  const AROUND = 112;
  const ROWS = 40;
  const pos: number[] = [0, 0, 0];
  const low: number[] = [0];
  const index: number[] = [];
  const shape = (x: number, z: number) => {
    const k = Math.min(1, Math.hypot(x, z) / FOOT);
    // Fianchi che si impennano verso la cima, segnati da canaloni.
    const cone = (1 - k) ** 1.45;
    const gully = (ridges(x * 0.026 + 3, z * 0.026 + 8, 4, 130) - 0.5) * 26 * Math.min(1, k * 3.2) * (1 - k);
    return HIGH * cone + gully - 5;
  };
  for (let row = 0; row <= ROWS; row++) {
    // Più fitta vicino alla cima, dove si apre il cratere.
    const r = FOOT * (row / ROWS) ** 1.5;
    for (let i = 0; i < (row ? AROUND : 1); i++) {
      const a = (i / AROUND) * Math.PI * 2;
      const [x, z] = [Math.sin(a) * r, Math.cos(a) * r];
      const y = shape(x, z);
      const edge = RIM + (fbm(Math.sin(a) * 2 + 5, Math.cos(a) * 2 + 5, 3, 17) - 0.5) * 12;
      const bowl = edge - 16 * (1 - Math.min(1, r / CRATER) ** 2);
      const at = row ? pos.length / 3 : 0;
      pos.splice(at * 3, row ? 0 : 3, x, y, z);
      low[at] = Math.min(y, bowl);
      if (!row) continue;
      const j = (i + 1) % AROUND;
      const start = 1 + (row - 1) * AROUND;
      if (row === 1) index.push(0, start + i, start + j);
      else index.push(start - AROUND + i, start + i, start - AROUND + j, start - AROUND + j, start + i, start + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const up = g.getAttribute('normal');
  const [foot, stone, dark, snow] = [0x7f9a62, 0x9a94a4, 0x6c6880, 0xfdf8f4].map((c) => new THREE.Color(c));
  let i = 0;
  dye(g, (x, y, z, c) => {
    const steep = 1 - up.getY(i++);
    const wild = fbm(x * 0.06, z * 0.06, 3, 80);
    c.copy(foot).lerp(stone, THREE.MathUtils.smoothstep(y + wild * 22, 16, 42)).lerp(dark, THREE.MathUtils.smoothstep(steep, 0.4, 0.75) * 0.5);
    c.lerp(snow, THREE.MathUtils.smoothstep(y + (wild - 0.5) * 36, 50, 62));
  });
  g.setAttribute('aLow', new THREE.Float32BufferAttribute(low, 1));
  return merge([skin(SKIN.plain, g)]);
}

/** Da dove scendono le colate (angolo attorno alla cima, 0 è verso il pascolo) e fin dove arrivano. */
const RIVERS = [[0.12, 0.95], [-0.55, 0.62], [0.85, 0.74], [-1.35, 0.8], [2.4, 0.6]];

function mountainMaterial(): THREE.Material {
  return patch(surfaceMat(), 'volcano', (shader) => {
    const { uBlown, uFlow, uAge } = uniforms;
    Object.assign(shader.uniforms, { uBlown, uFlow, uAge });
    shader.vertexShader = after(after(shader.vertexShader, 'common', `
      attribute float aLow;
      uniform float uBlown;`), 'begin_vertex', 'transformed.y = mix(position.y, aLow, uBlown);');
    const f = after(shader.fragmentShader, 'common', `
      uniform float uBlown;
      uniform float uFlow;
      uniform float uAge;
      const vec2 RIVERS[${RIVERS.length}] = vec2[${RIVERS.length}](${RIVERS.map((r) => `vec2(${r.map((v) => v.toFixed(2)).join(', ')})`).join(', ')});`);
    const g = after(f, 'color_fragment', `
      float fromTop = length(vSpot.xz);
      // La cenere copre la neve e poi i fianchi.
      float sooty = uBlown * smoothstep(${(FOOT * 0.95).toFixed(1)}, ${(FOOT * 0.3).toFixed(1)}, fromTop) * (0.55 + 0.45 * smoothstep(0.0, 0.25, uFlow));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.075, 0.055, 0.06) * (0.6 + texture2D(uNoise, vSpot.xz * 0.03).r), sooty);`);
    // Il quarto canale dice alla ripresa che lì c'è luce: brilla, e la foschia non la spegne.
    // Con la grafica leggera la foschia sta nel materiale: la lava le si ridisegna sopra.
    const lit = after(after(g, 'opaque_fragment', 'gl_FragColor.a = 1.0 - uMask * 0.28 * ember;'), 'fog_fragment', 'gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.42, 0.1), ember * 0.75 * (1.0 - uMask));');
    shader.fragmentShader = before(lit, 'opaque_fragment', `
      float ember = 0.0;
      if (uBlown > 0.0) {
        float down = (fromTop - ${CRATER.toFixed(1)}) / ${(FOOT - CRATER).toFixed(1)};
        float bend = (texture2D(uNoise, vSpot.xz * 0.011).r - 0.5) * 1.1 * smoothstep(0.0, 0.35, down);
        float turn = atan(vSpot.x, vSpot.z) + bend;
        float lava = smoothstep(0.02, -0.12, down);
        for (int i = 0; i < ${RIVERS.length}; i++) {
          float off = abs(mod(turn - RIVERS[i].x + 3.14159, 6.28318) - 3.14159) * fromTop;
          float wide = 1.7 + 2.6 * smoothstep(0.0, 0.5, down);
          float reach = uFlow * RIVERS[i].y;
          lava = max(lava, smoothstep(wide, wide * 0.25, off) * smoothstep(reach, reach - 0.06, down) * step(-0.05, down));
        }
        // La crosta scura galleggia sulla lava e scende con lei.
        float crust = texture2D(uNoise, vec2(turn * 1.6, fromTop * 0.035 - uAge * 0.045)).a;
        vec3 hot = mix(vec3(1.9, 0.14, 0.01), vec3(4.6, 1.15, 0.08), smoothstep(0.35, 0.75, crust) * lava);
        outgoingLight = mix(outgoingLight, hot * (0.85 + 0.15 * sin(uAge * 2.3)), ember = smoothstep(0.05, 0.6, lava) * uBlown);
        // Il cratere arrossa la roccia attorno.
        outgoingLight += vec3(1.6, 0.24, 0.03) * uBlown * exp(-max(down, 0.0) * 11.0);
      }`);
  });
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

/** Il moto lo calcola lo shader dal tempo passato dall'eruzione, come per la pioggia. */
function material(vertexShader: string, fragmentShader: string, glow = false): THREE.ShaderMaterial {
  const { uAge, uCenter, uNoise } = uniforms;
  return new THREE.ShaderMaterial({
    uniforms: { uAge, uCenter, uNoise },
    vertexShader: `
      attribute vec4 aSeed;
      uniform float uAge;
      uniform vec3 uCenter;
      varying vec2 vP;
      varying vec4 vC;
      const vec3 MOUTH = vec3(${MOUTH.toArray().map((v) => v.toFixed(1)).join(', ')});
      ${vertexShader}`,
    fragmentShader: `
      uniform sampler2D uNoise;
      uniform float uAge;
      varying vec2 vP;
      varying vec4 vC;
      ${fragmentShader}`,
    transparent: true, depthWrite: false, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

const facing = (at: string, size: string) => `
  vec4 mv = viewMatrix * vec4(${at}, 1.0);
  mv.xy += position.xy * ${size};
  gl_Position = projectionMatrix * mv;`;

/** Colonna di fumo: sbuffi che salgono dal cratere, si gonfiano e il vento li piega. */
const smokeMaterial = () => material(`
  varying float vTurn;
  void main() {
    float life = 11.0 + aSeed.w * 4.0;
    float beat = uAge / life + aSeed.x;
    float k = fract(beat);
    float born = uAge - k * life;
    float up = 1.0 - pow(1.0 - k, 1.7);
    vec3 at = MOUTH + vec3(0.0, up * 74.0, 0.0);
    at.xz += (aSeed.yz - 0.5) * (8.0 + 46.0 * k) + vec2(82.0, 14.0) * k * k;
    float size = 7.0 + 21.0 * sqrt(k);
    vP = position.xy;
    vTurn = aSeed.y * 6.283 + k * (aSeed.z - 0.5) * 3.0;
    // Sotto lo accende la lava, in alto è cenere.
    float lit = exp(-k * 8.0);
    vC = vec4(mix(vec3(0.05, 0.042, 0.046) * (0.75 + aSeed.w * 0.7), vec3(1.7, 0.3, 0.03), lit), smoothstep(0.0, 0.04, k) * smoothstep(1.0, 0.55, k) * 0.85 * step(0.0, born));
    ${facing('at', 'size')}
  }`, `
  varying float vTurn;
  void main() {
    float r = length(vP);
    if (r > 1.0) discard;
    vec2 q = mat2(cos(vTurn), sin(vTurn), -sin(vTurn), cos(vTurn)) * vP;
    float puffy = texture2D(uNoise, q * 0.16 + vTurn).r;
    float a = smoothstep(1.0, 0.45, r + (0.5 - puffy) * 0.9) * vC.a;
    // Il sole basso ne schiarisce il fianco.
    float side = smoothstep(-0.7, 0.8, vP.y * 0.7 - vP.x * 0.5 + (puffy - 0.5));
    gl_FragColor = vec4(vC.rgb * (0.65 + side * 0.9), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`);

/** Fontana di lapilli accesi sopra il cratere. */
const lapilliMaterial = () => material(`
  void main() {
    float life = 2.6 + aSeed.w * 1.8;
    float k = fract(uAge / life + aSeed.x) * life;
    float a = aSeed.y * 6.283;
    // A scoppi: ora più alta, ora più bassa.
    float push = 0.75 + 0.4 * sin(uAge * 1.7) * sin(uAge * 0.63);
    vec3 v = vec3(sin(a) * aSeed.z * 13.0, (24.0 + 16.0 * aSeed.w) * push, cos(a) * aSeed.z * 13.0);
    vec3 at = MOUTH + v * k + vec3(0.0, -9.0 * k * k, 0.0);
    float cool = k / life;
    vP = position.xy;
    vC = vec4(mix(vec3(2.6, 0.75, 0.06), vec3(1.3, 0.12, 0.01), cool), 1.0 - cool * cool);
    ${facing('at', '(0.7 + aSeed.z * 0.9)')}
  }`, `
  void main() {
    float a = smoothstep(1.0, 0.1, length(vP)) * vC.a;
    gl_FragColor = vec4(vC.rgb * a, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`, true);

/** Cenere e qualche favilla che scendono piano attorno a chi guarda. */
const ashMaterial = () => material(`
  void main() {
    const vec3 BOX = vec3(24.0, 11.0, 24.0);
    vec3 at = aSeed.xyz * BOX + vec3(0.9, -0.75 - aSeed.w * 0.6, 0.35) * uAge;
    at.xz += sin(uAge * (0.7 + aSeed.w) + aSeed.zx * 6.283) * 0.5;
    at = mod(at - uCenter + BOX * 0.5, BOX) - BOX * 0.5 + uCenter;
    float d = distance(at, cameraPosition);
    bool ember = aSeed.w > 0.86;
    vP = position.xy;
    // Arriva dopo qualche secondo, un fiocco alla volta.
    float come = step(aSeed.x, (uAge - 3.0) / 8.0);
    vC = vec4(ember ? vec3(3.2, 0.9, 0.12) : vec3(0.16, 0.15, 0.155), come * smoothstep(1.0, 3.0, d) * (1.0 - smoothstep(9.0, 12.0, length(at.xz - uCenter.xz))) * (ember ? 0.5 + 0.5 * sin(uAge * 5.0 + aSeed.y * 40.0) : 0.7));
    ${facing('at', '(0.022 + 0.022 * aSeed.y)')}
  }`, `
  void main() {
    gl_FragColor = vec4(vC.rgb, smoothstep(1.0, 0.4, length(vP)) * vC.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`);

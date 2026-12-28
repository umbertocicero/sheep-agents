import * as THREE from 'three';
import { noiseTexture } from './noise';
import { after, before, patch } from './patch';
import { SKY_AT, skyUniforms } from './sky';
import { inSun } from './sunShadow';
import { wetGround } from './rain';

/** Di che cosa è fatto un pezzo dello scenario. Il numero viaggia nei vertici (`skin`), così resta tutto in un disegno solo. */
export const SKIN = {
  plain: 0,
  /** Vernice dei trattori: opaca, ammaccata, con la ruggine che affiora. */
  paint: 1,
  /** Ferro scuro di telai e marmitte. */
  iron: 2,
  rubber: 3,
  /** Legno con le venature in verticale o in orizzontale. */
  woodUp: 4,
  woodFlat: 5,
  straw: 6,
  /** Foglie e telo: la luce li attraversa. */
  leaf: 7,
  cloth: 8,
  stone: 9,
  /** Vetro dei fanali, acceso. */
  lamp: 10,
} as const;

type Skin = (typeof SKIN)[keyof typeof SKIN];

/** Dice di che cosa è fatto un pezzo: lo legge `merge`. */
export function skin(kind: Skin, geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.userData.skin = kind;
  return geo;
}

export const detail = {
  /** 1 con i rilievi, 0 con la grafica leggera. */
  uDetail: { value: 1 },
  /**
   * 1 quando la scena passa dalla ripresa (`cinema.ts`), che legge nel quarto canale chi brilla e chi riflette.
   * Disegnando dritto sullo schermo deve restare 0, o si vedrebbe la pagina attraverso.
   */
  uMask: { value: 0 },
};

/** Triangoli per materiale: allungamento della trama, forza del rilievo, ruvidezza, metallo e trasparenza alla luce. */
const TABLE: Record<Skin, { stretch: [number, number, number]; bump: number; rough: number; metal: number; through: number }> = {
  0: { stretch: [0.5, 0.5, 0.5], bump: 0.12, rough: 0.95, metal: 0, through: 0 },
  1: { stretch: [0.3, 0.3, 0.3], bump: 0.16, rough: 0.42, metal: 0.15, through: 0 },
  2: { stretch: [0.7, 0.7, 0.7], bump: 0.25, rough: 0.5, metal: 0.7, through: 0 },
  3: { stretch: [1.1, 1.1, 1.1], bump: 0.2, rough: 0.72, metal: 0, through: 0 },
  4: { stretch: [1.5, 0.12, 1.5], bump: 0.5, rough: 0.82, metal: 0, through: 0 },
  5: { stretch: [0.14, 1.5, 0.14], bump: 0.5, rough: 0.82, metal: 0, through: 0 },
  6: { stretch: [1.4, 0.45, 1.4], bump: 0.7, rough: 0.9, metal: 0, through: 0.12 },
  7: { stretch: [0.8, 0.8, 0.8], bump: 0.55, rough: 0.95, metal: 0, through: 0.5 },
  8: { stretch: [0.35, 0.22, 0.35], bump: 0.35, rough: 0.88, metal: 0, through: 1.1 },
  9: { stretch: [0.5, 0.5, 0.5], bump: 0.6, rough: 0.85, metal: 0, through: 0 },
  10: { stretch: [1, 1, 1], bump: 0, rough: 0.2, metal: 0, through: 0 },
};
const ROWS = Object.values(TABLE);
const list = (type: string, name: string, row: (r: (typeof ROWS)[number]) => string) => `const ${type} ${name}[${ROWS.length}] = ${type}[${ROWS.length}](${ROWS.map(row).join(', ')});`;
const n = (v: number) => v.toFixed(3);

/** Riflesso del sole (GGX) e del cielo su una superficie ruvida: la parte lucida di un materiale PBR. */
export const GLOSS = /* glsl */ `
vec3 gloss(vec3 normalW, vec3 viewW, vec3 sunW, vec3 sunColor, vec3 f0, float rough) {
  vec3 h = normalize(sunW + viewW);
  float nl = saturate(dot(normalW, sunW));
  float nv = saturate(dot(normalW, viewW)) + 0.02;
  float nh = saturate(dot(normalW, h));
  float a = rough * rough;
  float d = nh * nh * (a * a - 1.0) + 1.0;
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  float spread = a * a / (3.14159 * d * d) * 0.25 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - saturate(dot(viewW, h)), 5.0);
  vec3 ray = reflect(-viewW, normalW);
  vec3 edge = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - min(nv, 1.0), 5.0);
  // Ciò che guarda in basso riflette il prato, non il cielo.
  vec3 around = mix(vec3(0.07, 0.09, 0.03), skyAt(vec3(ray.x, max(ray.y, 0.02), ray.z), 1.0 + rough * 5.0), smoothstep(-0.25, 0.2, ray.y));
  return min(fresnel * spread * nl * sunColor, vec3(4.0)) + around * edge * (1.0 - rough * 0.6);
}`;

/** Materiale dello scenario: trame procedurali, rilievi, ruvidezza e luce che attraversa, tutto nello shader. */
export function surfaceMat(opts: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const material = inSun(new THREE.MeshLambertMaterial({ vertexColors: true, ...opts }));
  return patch(material, 'surface', (shader) => {
    Object.assign(shader.uniforms, detail, skyUniforms, { uNoise: { value: noiseTexture() }, uWet: wetGround.uWet });
    shader.vertexShader = after(after(shader.vertexShader, 'common', `
      attribute float skin;
      varying float vSkin;
      varying vec3 vSpot;
      varying vec3 vFace;`), 'begin_vertex', 'vSkin = skin;\nvSpot = position;\nvFace = normal;');
    let f = after(shader.fragmentShader, 'common', `
      varying float vSkin;
      varying vec3 vSpot;
      varying vec3 vFace;
      uniform sampler2D uNoise;
      uniform float uDetail;
      uniform float uMask;
      uniform float uWet;
      ${SKY_AT}
      ${GLOSS}
      ${list('vec3', 'STRETCH', (r) => `vec3(${r.stretch.map(n).join(', ')})`)}
      ${list('vec4', 'FEEL', (r) => `vec4(${[r.bump, r.rough, r.metal, r.through].map(n).join(', ')})`)}
      vec3 relief = vec3(0.0);
      float roughness = 0.9;
      float metal = 0.0;
      float through = 0.0;`);
    f = after(f, 'color_fragment', `
      int kind = int(vSkin + 0.5);
      if (uDetail > 0.0) {
        vec4 feel = FEEL[kind];
        vec3 side = abs(vFace);
        side = max(side - 0.25, 0.001);
        side /= side.x + side.y + side.z;
        vec3 p = vSpot * STRETCH[kind];
        vec4 tx = texture2D(uNoise, p.zy);
        vec4 ty = texture2D(uNoise, p.xz);
        vec4 tz = texture2D(uNoise, p.xy);
        float grain = tx.a * side.x + ty.a * side.y + tz.a * side.z - 0.5;
        relief = (vec3(0.0, tx.b, tx.g) - vec3(0.0, 0.5, 0.5)) * side.x + (vec3(ty.g, 0.0, ty.b) - vec3(0.5, 0.0, 0.5)) * side.y + (vec3(tz.g, tz.b, 0.0) - vec3(0.5, 0.5, 0.0)) * side.z;
        relief *= feel.x * 2.0;
        // Macchie larghe, sempre alla stessa scala: ruggine, sporco, legno scolorito.
        float stain = texture2D(uNoise, vSpot.xz * 0.21 + vSpot.y * vec2(0.17, 0.12)).r;
        roughness = clamp(feel.y + grain * 0.35, 0.2, 1.0);
        metal = feel.z;
        through = feel.w;
        if (kind == ${SKIN.paint}) {
          // Ammaccature larghe e ruggine, più fitta in basso dove arriva l'acqua.
          float low = 1.0 - smoothstep(0.3, 1.9, vSpot.y);
          float rust = smoothstep(0.64, 0.74, stain + grain * 0.3 + low * 0.08);
          diffuseColor.rgb = mix(diffuseColor.rgb * (0.94 + grain * 0.12), mix(vec3(0.2, 0.062, 0.022), vec3(0.42, 0.15, 0.045), saturate(grain + 0.5)), rust * 0.9);
          roughness = mix(roughness, 0.92, rust);
          metal *= 1.0 - rust;
          relief *= 1.0 + rust * 3.0;
        } else if (kind == ${SKIN.iron}) {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.06, 0.03), smoothstep(0.5, 0.75, stain + grain * 0.2) * 0.6);
        } else if (kind == ${SKIN.woodUp} || kind == ${SKIN.woodFlat}) {
          diffuseColor.rgb *= 1.0 + grain * 0.55 + (stain - 0.5) * 0.3;
        } else if (kind == ${SKIN.cloth}) {
          diffuseColor.rgb *= 1.0 + grain * 0.14 + (stain - 0.5) * 0.22;
        } else {
          diffuseColor.rgb *= 1.0 + grain * 0.32;
        }
        // Bagnato: più scuro e più lucido, tranne il telo e le foglie.
        diffuseColor.rgb *= 1.0 - 0.22 * uWet;
        roughness = mix(roughness, roughness * 0.6, uWet);
      }`);
    f = after(f, 'normal_fragment_maps', 'normal = normalize(normal - (viewMatrix * vec4(relief, 0.0)).xyz);');
    f = before(f, 'opaque_fragment', `
      if (uDetail > 0.0 && kind != ${SKIN.plain}) {
        vec3 viewW = normalize(cameraPosition - vWorld);
        vec3 normalW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        vec3 sunW = normalize((vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz);
        vec3 sunColor = directionalLights[0].color;
        vec3 f0 = mix(vec3(0.04), diffuseColor.rgb, metal);
        outgoingLight *= 1.0 - metal * 0.6;
        // Il molto ruvido non ha riflessi che si vedano: si risparmia il conto.
        if (roughness < 0.8) outgoingLight += gloss(normalW, viewW, sunW, sunColor * sunShare, f0, roughness);
        // Controluce la luce entra da dietro, si colora e ne esce sfumata.
        if (through > 0.0) {
          float back = saturate(-dot(normalW, sunW) * 0.65 + 0.35);
          float toward = pow(saturate(dot(-viewW, normalize(sunW + normalW * 0.25))), 3.0);
          outgoingLight += diffuseColor.rgb * sunColor * through * back * (0.09 + 0.5 * toward) * (kind == ${SKIN.leaf} ? 0.8 : 1.0);
        }
      }
      if (kind == ${SKIN.lamp}) outgoingLight = vec3(6.0, 3.6, 1.3);`);
    f = after(f, 'opaque_fragment', `if (kind == ${SKIN.lamp}) gl_FragColor.a = 1.0 - uMask;`);
    shader.fragmentShader = f;
  });
}

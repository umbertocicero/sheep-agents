import * as THREE from 'three';
import { after, patch } from './patch';

/** Verso il sole, basso a ovest: le ombre si allungano sul prato lungo il lato maggiore. */
export const SUN = new THREE.Vector3(-0.86, 0.37, 0.42).normalize();

/** Dove si vede il sole: più basso di dove manda la luce, così entra nell'inquadratura mentre si gioca. */
export const SUNSET = new THREE.Vector3(SUN.x, 0.17, SUN.z).normalize();

/** Altezza a cui si posa un'ombra: appena sopra il prato (m). */
const FLOOR = 0.03;

/** Porta un punto dove cade la sua ombra: schiacciato a terra, nel verso opposto al sole. */
export const FLATTEN = new THREE.Matrix4().set(
  1, -SUN.x / SUN.y, 0, (FLOOR * SUN.x) / SUN.y,
  0, 0, 0, FLOOR,
  0, -SUN.z / SUN.y, 1, (FLOOR * SUN.z) / SUN.y,
  0, 0, 0, 1,
);

/** Solo le sagome che gettano ombra: la telecamera del gioco non le vede. */
export const SHADE = 2;
/** L'ombra più alta che la mappa sa ricordare (m), quanto prato copre oltre il recinto e la sua larghezza in punti. */
const TALL = 14;
const AROUND = 16;
const WIDE = 1536;
const LIGHT_WIDE = 768;

const uniforms = {
  uShade: { value: null as THREE.Texture | null },
  uShadeSize: { value: new THREE.Vector2(1, 1) },
  /** Lato di un punto della mappa (m). */
  uShadeTexel: { value: 0.05 },
};

const drift = `vec2(${(SUN.x / SUN.y).toFixed(5)}, ${(SUN.z / SUN.y).toFixed(5)})`;

/**
 * Quanto sole arriva in un punto, da 0 a 1. La mappa ricorda, per ogni raggio di sole, quant'è alto ciò che lo ferma:
 * più è lontano dal punto, più il bordo dell'ombra è largo e sfumato, come al vero.
 */
export const SUNLIT = /* glsl */ `
uniform highp sampler2D uShade;
uniform vec2 uShadeSize;
uniform float uShadeTexel;
vec2 shadeAt(vec3 p) { return (p.xz - ${drift} * p.y) / uShadeSize * 0.5 + 0.5; }
float blocked(vec2 at, float lod, float y, float bias) {
  vec2 s = textureLod(uShade, at, lod).rg;
  // R è l'altezza già pesata per quanto è coperto il punto (G): sfocandole insieme i bordi restano giusti.
  return s.g * smoothstep(bias, bias + 0.2, s.r / max(s.g, 0.004) * ${TALL.toFixed(1)} - y);
}
/** Un solo assaggio: per l'aria e per l'erba. */
float sunlitRough(vec3 p) {
  vec2 at = shadeAt(p);
  if (min(at.x, at.y) < 0.0 || max(at.x, at.y) > 1.0) return 1.0;
  return 1.0 - blocked(at, 1.0, p.y, 0.15);
}
float sunlit(vec3 p, float bias) {
  vec2 at = shadeAt(p);
  if (min(at.x, at.y) < 0.0 || max(at.x, at.y) > 1.0) return 1.0;
  // Grafica leggera: mappa piccola e un assaggio solo.
  if (uShadeTexel > 0.08) return 1.0 - blocked(at, 0.0, p.y, bias);
  vec2 around = textureLod(uShade, at, 4.0).rg;
  // In pieno sole, lontano da ogni ombra: non serve cercare oltre.
  if (around.g < 0.004) return 1.0;
  float gap = max(0.0, around.r / max(around.g, 0.004) * ${TALL.toFixed(1)} - p.y);
  float r = clamp(gap * 0.07, 0.05, 0.5);
  float lod = clamp(floor(log2(r / uShadeTexel) - 0.5), 0.0, 2.0);
  vec2 k = r / uShadeSize * 0.5;
  float shade = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 2.39996;
    shade += blocked(at + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 6.0) * k, lod, p.y, bias);
  }
  return 1.0 - shade / 6.0;
}`;

export const shadeUniforms = uniforms;

/** Posizione nel mondo per lo shader del disegno (`vWorld`). */
export const WORLD_VERTEX = `
  vec4 shadeSpot = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    shadeSpot = instanceMatrix * shadeSpot;
  #endif
  vWorld = (modelMatrix * shadeSpot).xyz;`;

/** Quanto più in alto dev'essere chi fa ombra (m): di taglio rispetto al sole una forma si farebbe ombra da sola. */
const SHARE = {
  plain: 'sunlit(vWorld, 0.06 + 0.4 * (1.0 - saturate(dot(geometryNormal, directLight.direction))) * (1.0 - abs(dot(normal, viewMatrix[1].xyz))))',
  /** Un solo assaggio, per l'erba. */
  grass: 'sunlitRough(vWorld)',
  /** La luce gira attorno alla lana: la pecora non deve farsi ombra addosso, riceve quella degli alberi e delle altre, ma resta chiara. */
  wool: '(0.3 + 0.7 * sunlit(vWorld, 0.7))',
};

/** Un materiale illuminato dal sole che riceve anche le ombre. */
export function inSun<T extends THREE.Material>(material: T, kind: keyof typeof SHARE = 'plain'): T {
  return patch(material, `sun-${kind}`, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = after(after(shader.vertexShader, 'common', 'varying vec3 vWorld;'), 'project_vertex', WORLD_VERTEX);
    shader.fragmentShader = after(shader.fragmentShader, 'common', `varying vec3 vWorld;\nfloat sunShare = 1.0;\n${SUNLIT}`)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        `getDirectionalLightInfo( directionalLight, directLight );
        // Chi dà le spalle al sole è già in ombra.
        if (dot(geometryNormal, directLight.direction) > ${kind === 'wool' ? '-0.5' : '0.0'}) sunShare = ${SHARE[kind]};
        directLight.color *= sunShare;`));
  });
}

/** Disegna quant'è alta ogni sagoma. */
const material = new THREE.ShaderMaterial({
  vertexShader: `
    varying float vTall;
    void main() {
      vec4 p = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
      #endif
      p = modelMatrix * p;
      vTall = p.y;
      gl_Position = projectionMatrix * p;
    }`,
  fragmentShader: `
    varying float vTall;
    void main() { gl_FragColor = vec4(clamp(vTall / ${TALL.toFixed(1)}, 0.0, 1.0), 1.0, 0.0, 1.0); }`,
  side: THREE.DoubleSide,
});

function prepare<T extends THREE.Mesh>(mesh: T): T {
  mesh.matrixAutoUpdate = false;
  mesh.frustumCulled = false;
  mesh.layers.set(SHADE);
  return mesh;
}

/** Ombra di una forma ferma o di una geometria che cambia da sola. */
export function sunShadow(geometry: THREE.BufferGeometry): THREE.Mesh {
  return prepare(new THREE.Mesh(geometry, material));
}

export function sunShadows(geometry: THREE.BufferGeometry, count: number): THREE.InstancedMesh {
  const mesh = prepare(new THREE.InstancedMesh(geometry, material, count));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

/** Porta l'ombra sotto `source`, che si muove per conto suo. */
export function followShadow(shadow: THREE.Mesh, source: THREE.Object3D): void {
  shadow.matrix.copy(source.matrixWorld);
  shadow.matrixWorldNeedsUpdate = true;
}

/**
 * Mappa delle ombre del pascolo: le sagome viste dal sole e stese sul prato, una volta a fotogramma.
 * La leggono prato, oggetti, pecore e nebbia.
 */
export class SunShadows {
  private readonly target: THREE.WebGLRenderTarget;
  private readonly eye = new THREE.Camera();
  private readonly black = new THREE.Color(0);
  private readonly kept = new THREE.Color();

  constructor(private readonly halfW: number, private readonly halfD: number) {
    this.target = new THREE.WebGLRenderTarget(1, 1, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    uniforms.uShade.value = this.target.texture;
    const [w, d] = [halfW + AROUND, halfD + AROUND];
    uniforms.uShadeSize.value.set(w, d);
    // Come guardare lungo i raggi del sole: chi è più alto copre chi sta sotto.
    this.eye.projectionMatrix.set(
      1 / w, -SUN.x / SUN.y / w, 0, 0,
      0, -SUN.z / SUN.y / d, 1 / d, 0,
      0, -2 / TALL, 0, 1,
      0, 0, 0, 1,
    );
    this.eye.projectionMatrixInverse.copy(this.eye.projectionMatrix).invert();
    this.eye.layers.set(SHADE);
    this.light(false);
  }

  /** Mappa più piccola per i telefoni lenti. */
  light(low: boolean): void {
    const wide = low ? LIGHT_WIDE : WIDE;
    const w = this.halfW + AROUND;
    this.target.setSize(wide, Math.round((wide * (this.halfD + AROUND)) / w));
    uniforms.uShadeTexel.value = (w * 2) / wide;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    const { background } = scene;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.kept);
    scene.background = null;
    renderer.setClearColor(this.black, 0);
    renderer.setRenderTarget(this.target);
    renderer.render(scene, this.eye);
    renderer.setRenderTarget(null);
    renderer.setClearColor(this.kept, alpha);
    scene.background = background;
  }
}

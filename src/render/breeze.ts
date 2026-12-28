import type * as THREE from 'three';
import { patch } from './patch';

/** Orologio di tutto ciò che si muove da solo nel pascolo: vento, acqua, farfalle. Solo grafica, mai nel protocollo. */
export const breezeTime = { value: 0 };

/** Quanto tira il vento, secondo il meteo: 1 è una brezza. */
export const windForce = { value: 1 };

/** Il vento soffia da ovest, a folate che attraversano il prato. */
const WIND = /* glsl */ `
uniform float uBreeze;
uniform float uWind;
/** Quanto soffia in un punto: da 0 circa a 1. */
float gust(vec2 p) {
  float along = p.x * 0.94 + p.y * 0.34;
  return 0.5 + (0.34 * sin(along * 0.22 - uBreeze * 1.3) + 0.16 * sin(along * 0.61 + p.y * 0.4 - uBreeze * 2.3)) * uWind + (uWind - 1.0) * 0.3;
}`;

/** Quanto si piega un vertice, secondo la sua altezza da terra. */
const BEND = {
  /** Fili d'erba (copie di un ciuffo) alti meno di un metro. */
  grass: `
    vec3 root = instanceMatrix[3].xyz;
    float flutter = sin(uBreeze * 5.0 + root.x * 3.7 + root.z * 2.9) * 0.03;
    float bend = max(position.y, 0.0) * (gust(root.xz) * 0.42 - 0.06 + flutter);
    transformed += transpose(mat3(instanceMatrix)) * vec3(0.94, 0.0, 0.34) * bend;`,
  /** Fiori e ciuffi bassi, già in coordinate del mondo. */
  flowers: `
    float bend = max(position.y, 0.0) * (gust(position.xz) * 0.5 - 0.1 + sin(uBreeze * 4.0 + position.x * 5.0) * 0.06);
    transformed.xz += vec2(0.94, 0.34) * bend;`,
  /** Chiome: solo sopra trattori e rimorchi, che stanno nella stessa mesh. */
  crowns: `
    float lift = max(position.y - 2.8, 0.0);
    transformed.xz += vec2(0.94, 0.34) * lift * (gust(position.xz) - 0.5) * 0.045;
    transformed.y += lift * sin(uBreeze * 1.9 + position.x * 1.3 + position.z) * 0.006;`,
};

/** Fa muovere al vento ciò che usa `material`. Lavora la scheda grafica: al processore non costa niente. */
export function inBreeze<T extends THREE.Material>(material: T, kind: keyof typeof BEND): T {
  return patch(material, `breeze-${kind}`, (shader) => {
    shader.uniforms.uBreeze = breezeTime;
    shader.uniforms.uWind = windForce;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WIND}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${BEND[kind]}`);
  });
}

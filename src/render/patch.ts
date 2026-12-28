import type * as THREE from 'three';

type Shader = THREE.WebGLProgramParametersWithUniforms;

/**
 * Aggiunge un pezzo allo shader di un materiale senza perdere quelli già aggiunti. `key` distingue le varianti:
 * senza, Three.js riuserebbe lo stesso programma per materiali diversi.
 */
export function patch<T extends THREE.Material>(material: T, key: string, edit: (shader: Shader) => void): T {
  const before = material.onBeforeCompile;
  const keys = `${(material.userData.patches as string | undefined) ?? ''}/${key}`;
  material.userData.patches = keys;
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    edit(shader);
  };
  material.customProgramCacheKey = () => keys;
  return material;
}

/** Inserisce `code` subito dopo un pezzo dello shader di Three.js. */
export const after = (source: string, chunk: string, code: string): string => source.replace(`#include <${chunk}>`, `#include <${chunk}>\n${code}`);
/** Inserisce `code` subito prima. */
export const before = (source: string, chunk: string, code: string): string => source.replace(`#include <${chunk}>`, `${code}\n#include <${chunk}>`);

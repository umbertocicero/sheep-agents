import * as THREE from 'three';
import type { Box } from '../sim/world';
import { at } from './geometry';
import { box, ground, tint } from './soft';
import { SKIN, skin } from './surface';
import { breezeTime } from './breeze';

/** Superficie dell'acqua e bordo della vasca (m). */
export const WATER_LEVEL = 0.6;
const WALL = 0.12;
/** Quante pecore al massimo increspano l'acqua insieme. */
const SIPS = 4;

/** Dove un muso tocca l'acqua, e quanto (0..1). */
export interface Sip {
  x: number;
  z: number;
  k: number;
}

/** Vasca di legno vuota, con l'acqua un po' sotto il bordo. */
export function troughGeometries(b: Box): THREE.BufferGeometry[] {
  const w = b.maxX - b.minX;
  const d = b.maxZ - b.minZ;
  const x = (b.minX + b.maxX) / 2;
  const z = (b.minZ + b.maxZ) / 2;
  const wood = 0x7a5a3a;
  const out = [tint(at(box(w, 0.4, d), x, 0.28, z), wood, 0.05, 40)];
  const h = b.height - 0.48;
  for (const s of [-1, 1]) {
    out.push(tint(at(box(w, h, WALL), x, 0.48 + h / 2, z + (s * (d - WALL)) / 2), 0x86643f, 0.05, 42));
    out.push(tint(at(box(WALL, h, d - WALL * 2), x + (s * (w - WALL)) / 2, 0.48 + h / 2, z), 0x86643f, 0.05, 43));
    out.push(tint(at(box(0.15, 0.3, d + 0.1), x + s * (w / 2 - 0.2), 0.12, z), 0x5c4128, 0, 41));
  }
  return ground(out, 0.5).map((g) => skin(SKIN.woodFlat, g));
}

/** Acqua dell'abbeveratoio: ondine continue e cerchi attorno al muso di chi beve. */
export class Water {
  readonly mesh: THREE.Mesh;
  private readonly sips = { value: Array.from({ length: SIPS }, () => new THREE.Vector3()) };

  constructor(b: Box) {
    const w = b.maxX - b.minX - WALL * 2;
    const d = b.maxZ - b.minZ - WALL * 2;
    // Già in coordinate del mondo: le onde si calcolano da lì.
    const geo = new THREE.PlaneGeometry(w, d, 44, 8).rotateX(-Math.PI / 2).translate((b.minX + b.maxX) / 2, WATER_LEVEL, (b.minZ + b.maxZ) / 2);
    const material = new THREE.MeshPhongMaterial({ color: 0x4f9fd6, emissive: 0x16384d, specular: 0xffd9a0, shininess: 45, flatShading: true });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uBreeze = breezeTime;
      shader.uniforms.uSips = this.sips;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uBreeze;
          uniform vec3 uSips[${SIPS}];
          varying float vCrest;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float wave = sin(position.x * 4.1 - uBreeze * 1.9) * 0.5 + sin(position.x * 2.3 + position.z * 7.0 - uBreeze * 2.6) * 0.3 + sin(position.z * 11.0 - position.x * 6.0 + uBreeze * 3.3) * 0.2;
          for (int i = 0; i < ${SIPS}; i++) {
            float r = distance(position.xz, uSips[i].xy);
            wave += uSips[i].z * 1.7 * sin(r * 17.0 - uBreeze * 8.0) * exp(-r * 2.6);
          }
          transformed.y += wave * 0.014;
          vCrest = wave;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vCrest;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.93, 1.0), smoothstep(0.35, 1.5, vCrest) * 0.6);');
    };
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.name = 'water';
  }

  ripple(sips: readonly Sip[]): void {
    this.sips.value.forEach((v, i) => v.set(sips[i]?.x ?? 0, sips[i]?.z ?? 0, sips[i]?.k ?? 0));
  }
}

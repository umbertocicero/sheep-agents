import * as THREE from 'three';
import type { World } from '../sim/world';

const LENGTH = 6.5;
/** I due fanali nel modello del trattore (muso verso +X): `props.ts`. */
const LAMPS = [{ x: 2.03, y: 1.4, z: -0.28 }, { x: 2.03, y: 1.4, z: 0.28 }];

/** Fasci di luce dei trattori: coni di foschia accesa e una chiazza calda sull'erba. Il bagliore del vetro lo fa la ripresa. */
export class Headlights {
  readonly group = new THREE.Group();
  private readonly beams: { prop: number; left: boolean; parts: THREE.Object3D[] }[] = [];
  private readonly strength = { value: 1 };

  constructor(world: World) {
    const cone = new THREE.CylinderGeometry(0.09, 1.5, LENGTH, 20, 1, true).translate(0, -LENGTH / 2, 0).rotateZ(Math.PI / 2 - 0.13);
    const pool = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const material = (fragment: string) => new THREE.ShaderMaterial({
      uniforms: { uStrength: this.strength },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        void main() {
          vUv = uv;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          vN = normalMatrix * normal;
          vView = -p.xyz;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        uniform float uStrength;
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        void main() { float a; ${fragment} gl_FragColor = vec4(vec3(1.0, 0.76, 0.42) * a * uStrength, 0.0); }`,
      // Alfa zero: aggiunge luce senza toccare il canale che la ripresa usa per pozze e fanali.
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    // Sfuma verso i bordi del cono e con la distanza.
    const beam = material('float rim = abs(dot(normalize(vN), normalize(vView))); a = pow(rim, 1.8) * pow(vUv.y, 2.2) * 0.5;');
    const glow = material('vec2 q = (vUv - 0.5) * 2.0; float d = length(vec2(q.x * (q.x > 0.0 ? 1.0 : 1.5), q.y)); a = pow(max(0.0, 1.0 - d), 1.7) * 0.32;');
    for (const p of world.props) {
      if (p.kind !== 'tractor' || !p.box) continue;
      const { minX, maxX, minZ, maxZ } = p.box;
      const spot = new THREE.Group();
      spot.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
      // Come `coverGeometries`: se è più lungo in z si gira.
      if (maxZ - minZ > maxX - minX) spot.rotation.y = -Math.PI / 2;
      this.group.add(spot);
      LAMPS.forEach((l, i) => {
        const light = new THREE.Mesh(cone, beam);
        light.position.set(l.x, l.y, l.z);
        const floor = new THREE.Mesh(pool, glow);
        floor.position.set(l.x + 3.6, 0.05, l.z * 1.8);
        floor.scale.set(6.4, 1, 3);
        for (const m of [light, floor]) m.renderOrder = 3;
        spot.add(light, floor);
        this.beams.push({ prop: p.id, left: i === 0, parts: [light, floor] });
      });
    }
  }

  /** Rovinato resta acceso un fanale solo, distrutto nessuno. `dusk`: più è buio, più i fasci si vedono. */
  update(world: World, dusk: number): void {
    this.strength.value = 0.55 + dusk * 0.9;
    for (const b of this.beams) {
      const stage = world.stage(world.props[b.prop]);
      const on = stage === 0 || (stage === 1 && !b.left);
      for (const m of b.parts) m.visible = on;
    }
  }
}

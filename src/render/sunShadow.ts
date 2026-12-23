import * as THREE from 'three';

/** Verso il sole, basso a ovest: le ombre si allungano sul prato lungo il lato maggiore. */
export const SUN = new THREE.Vector3(-0.86, 0.4, 0.42).normalize();

/** Dove si vede il sole: più basso di dove manda la luce, così entra nell'inquadratura mentre si gioca. */
export const SUNSET = new THREE.Vector3(SUN.x, 0.17, SUN.z).normalize();

/** Altezza delle ombre: appena sopra il prato (m). */
const FLOOR = 0.03;

/** Schiaccia a terra ciò che trasforma, nel verso opposto al sole. */
export const FLATTEN = new THREE.Matrix4().set(
  1, -SUN.x / SUN.y, 0, (FLOOR * SUN.x) / SUN.y,
  0, 0, 0, FLOOR,
  0, -SUN.z / SUN.y, 1, (FLOOR * SUN.z) / SUN.y,
  0, 0, 0, 1,
);

const STRENGTH = 0.4;

/**
 * Ombre lunghe senza mappe d'ombra, troppo pesanti per un telefono: le stesse forme si ridisegnano
 * schiacciate sul prato. Lo stencil scurisce ogni punto una volta sola, anche dove più ombre si incrociano.
 */
const material = new THREE.MeshBasicMaterial({
  color: 0x23264a, transparent: true, opacity: STRENGTH, depthWrite: false, side: THREE.DoubleSide,
  stencilWrite: true, stencilRef: 0, stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.IncrementStencilOp,
});

function prepare<T extends THREE.Mesh>(mesh: T): T {
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(FLATTEN);
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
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
  shadow.matrix.multiplyMatrices(FLATTEN, source.matrixWorld);
}

/** Con il cielo coperto le ombre svaniscono: `sunlight` va da 0 a 1. */
export function setSunlight(sunlight: number): void {
  material.opacity = STRENGTH * sunlight;
}

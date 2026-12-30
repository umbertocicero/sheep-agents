import * as THREE from 'three';

/** Un triangolo che copre tutta l'immagine: ogni passaggio degli effetti ridisegna solo quello. */
export class Fullscreen {
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private readonly stage = new THREE.Scene();
  private readonly eye = new THREE.Camera();

  constructor() {
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(triangle);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  /** Fa preparare gli shader senza disegnare. */
  compile(renderer: THREE.WebGLRenderer, materials: THREE.Material[]): Promise<unknown> {
    return Promise.all(materials.map((m) => {
      this.quad.material = m;
      return renderer.compileAsync(this.stage, this.eye);
    }));
  }

  draw(renderer: THREE.WebGLRenderer, material: THREE.Material, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.stage, this.eye);
  }
}

export const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, opts: THREE.ShaderMaterialParameters = {}): THREE.RawShaderMaterial =>
  new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: 'in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader, uniforms, depthTest: false, depthWrite: false, ...opts,
  });

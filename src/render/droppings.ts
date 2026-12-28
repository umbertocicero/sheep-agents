import * as THREE from 'three';
import { softMat } from './geometry';
import { patch } from './patch';

interface Pellet {
  /** Da dove cade e dove si ferma. */
  x: number;
  z: number;
  tx: number;
  tz: number;
  born: number;
  size: number;
  color: number;
}

/** Ogni pecora la fa una volta per periodo, in un momento tutto suo (s). */
export const PERIOD = 120;
/** Quanto resta a terra prima di cominciare a svanire, e quanto ci mette (s). */
const STAY = 22;
const FADE = 5;
/** Vita di un pallino: più corta del periodo, così a terra ce n'è sempre un numero limitato. */
export const LIFE = STAY + FADE;
export const PELLETS = 7;
/** Tra un pallino e l'altro: chi cammina ne lascia una piccola scia (s). */
const GAP = 0.09;
/** Oltre questo ritardo (scheda in pausa, ingresso a partita iniziata) si salta il turno (s). */
const LATE = 3;
/** Altezza e durata della caduta (m, s). */
const DROP_Y = 0.6;
const FALL = 0.35;
/** Distanza della coda dal centro della pecora (m). */
const TAIL = 0.68;

const COLORS = [0xff3f6e, 0xff9a1f, 0xffe02e, 0x2fd3ff, 0x3f6bff, 0xb04dff, 0xff6fd8].map((c) => new THREE.Color(c));

/** Numero da 0 a 1 che dipende solo dagli argomenti: online tutti vedono la stessa cosa. */
function hash(a: number, b: number): number {
  const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return h - Math.floor(h);
}

/**
 * Istante in cui la pecora `id` la fa nel periodo `cycle`. I passi in sezione aurea spargono le
 * pecore lungo tutto il periodo: a caso, invece, capitano a grappoli.
 */
export function dropTime(id: number, cycle: number): number {
  const k = id * 0.618034 + (cycle + 1) * 0.377;
  return (cycle + k - Math.floor(k)) * PERIOD;
}

function pelletMaterial(): THREE.Material {
  return patch(softMat({ emissive: 0x2a2a2a, vertexColors: false, transparent: true }), 'pellets', (s) => {
    s.vertexShader = `attribute float fade;\nvarying float vFade;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = fade;');
    s.fragmentShader = `varying float vFade;\n${s.fragmentShader}`.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vFade;');
  });
}

/**
 * Cacca a pallini colorati. Dipende solo da numero della pecora e tempo di gioco, mai dal
 * ruolo: un agente travestito la fa quanto una pecora vera. È solo grafica: non ferma i colpi.
 */
export class Droppings {
  readonly mesh: THREE.InstancedMesh;
  private readonly fade: THREE.InstancedBufferAttribute;
  private readonly max: number;
  private pellets: Pellet[] = [];
  /** Per ogni pecora: ultimo periodo cominciato, pallini ancora da fare e quando esce il prossimo. */
  private readonly state: { cycle: number; left: number; next: number }[] = [];
  private readonly m = new THREE.Matrix4();

  constructor(count: number) {
    this.max = count * PELLETS * 2;
    const geo = new THREE.IcosahedronGeometry(1, 1);
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(this.max), 1);
    this.fade.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('fade', this.fade);
    this.mesh = new THREE.InstancedMesh(geo, pelletMaterial(), this.max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (let i = 0; i < count; i++) this.state.push({ cycle: -Infinity, left: 0, next: 0 });
  }

  /** Pallini a terra o in caduta. */
  get count(): number {
    return this.pellets.length;
  }

  /** Da chiamare a ogni fotogramma per ogni pecora. `grounded`: viva e con le zampe a terra. */
  track(id: number, x: number, z: number, yaw: number, time: number, grounded: boolean): void {
    const s = this.state[id];
    if (!grounded) return;
    const cycle = Math.floor(time / PERIOD);
    const at = dropTime(id, cycle);
    if (cycle > s.cycle && time >= at) {
      s.cycle = cycle;
      s.left = time - at < LATE ? PELLETS : 0;
      s.next = time;
    }
    if (s.left === 0 || time < s.next) return;
    s.left--;
    s.next = time + GAP;
    const r = (k: number): number => hash(id * 7 + s.left + 1, cycle * 5 + k);
    const bx = x - Math.sin(yaw) * TAIL;
    const bz = z - Math.cos(yaw) * TAIL;
    const ang = r(1) * Math.PI * 2;
    const far = 0.05 + r(2) * 0.2;
    if (this.pellets.length >= this.max) this.pellets.shift();
    this.pellets.push({
      x: bx, z: bz, tx: bx + Math.sin(ang) * far, tz: bz + Math.cos(ang) * far,
      born: time, size: 0.07 + r(3) * 0.035, color: Math.floor(r(4) * COLORS.length),
    });
  }

  update(time: number): void {
    this.pellets = this.pellets.filter((p) => time - p.born < LIFE);
    this.mesh.count = this.pellets.length;
    this.pellets.forEach((p, i) => {
      const t = time - p.born;
      const k = Math.min(1, Math.max(0, t / FALL));
      // Un rimbalzino dopo la caduta.
      const b = Math.min(1, Math.max(0, (t - FALL) / 0.22));
      const y = p.size * 0.85 + (DROP_Y - p.size) * (1 - k * k) + 0.32 * b * (1 - b);
      const gone = Math.max(0, (t - STAY) / FADE);
      const size = p.size * (1 - gone * 0.4);
      this.m.makeScale(size, size, size).setPosition(p.x + (p.tx - p.x) * k, y - p.size * gone * 0.4, p.z + (p.tz - p.z) * k);
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, COLORS[p.color]);
      this.fade.setX(i, 1 - gone);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.fade.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

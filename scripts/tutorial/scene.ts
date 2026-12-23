/** Mette in posa le pecore del gioco per le figure del tutorial. Si usa con `node scripts/tutorial/crea.mjs`. */
import * as THREE from 'three';
import { cloneConfig } from '../../src/config';
import { at, flatMat, glassesGeometry, merge, paint } from '../../src/render/geometry';
import { GameRenderer } from '../../src/render/renderer';
import type { SheepView, SimView } from '../../src/render/sheepRenderer';
import { World } from '../../src/sim/world';

const W = 1280;
const H = 720;
const NOW = 101;
/** Un punto del pascolo senza tronchi davanti. */
const SPOT: [number, number] = [-4, -8];
const WOOD = '#3a2a1e';
const ORANGE = '#f08a2c';
const RED = '#e0452b';

type Pose = Partial<SheepView> & { x: number; z: number; spy?: boolean; reveal?: boolean };
type Ctx = CanvasRenderingContext2D;

interface Shot {
  sheep: Pose[];
  /** Telecamera e punto guardato, dal centro della scena. */
  cam: [number, number, number];
  look: [number, number, number];
  fov?: number;
  extra?: THREE.Object3D[];
  /** Spostamento del pascolo sullo sfondo. */
  at?: [number, number];
  /** Larghezza e altezza della figura, se non è una figura del tutorial. */
  size?: [number, number];
}

const cfg = cloneConfig();
const world = new World(cfg);
const canvas = document.getElementById('gl') as HTMLCanvasElement;
const game = new GameRenderer(canvas, world, cfg, 1);
game.renderer.setPixelRatio(1);

function render(shot: Shot): HTMLCanvasElement {
  const [ox, oz] = shot.at ?? SPOT;
  const [w, h] = shot.size ?? [W, H];
  game.renderer.setSize(w, h, false);
  const sheep = shot.sheep.map((p, id): SheepView => {
    const yaw = p.yaw ?? 0;
    const x = p.x + ox;
    const z = p.z + oz;
    const jump = p.jump ?? 0;
    const dance = p.dance ?? 0;
    return {
      id, role: 'normal', vx: 0, vz: 0, headYaw: 0, headPitch: 0, grazing: false, alive: true, deathTime: NOW - 5, bleatUntil: 0,
      ...p, x, z, px: x, pz: z, yaw, pyaw: yaw, jump, pjump: jump, dance, pdance: dance,
      agent: p.agent ?? (p.spy ? { aimT: 0 } : null),
    };
  });
  const view: SimView = { time: NOW, sheep, cfg, isRevealed: (s) => shot.sheep[s.id].reveal ?? !!shot.sheep[s.id].spy };
  game.resetMatch(sheep.length, world);
  const cam = game.camera;
  cam.fov = shot.fov ?? 35;
  cam.aspect = w / h;
  cam.updateProjectionMatrix();
  cam.position.set(shot.cam[0] + ox, shot.cam[1], shot.cam[2] + oz);
  cam.lookAt(shot.look[0] + ox, shot.look[1], shot.look[2] + oz);
  cam.updateMatrixWorld();
  // Qualche passo a vuoto: bocche piene, spavento e balletto si assestano gradualmente.
  for (let i = 0; i < 40; i++) game.sheep.update(view, 1, 0.03, -1, cam);
  const group = new THREE.Group();
  group.position.set(ox, 0, oz);
  // Più luce che in partita: la figura si guarda in piccolo.
  group.add(new THREE.AmbientLight(0xffffff, 0.9), ...(shot.extra ?? []));
  game.scene.add(group);
  game.env.update(3, null, 0, 0);
  game.renderer.render(game.scene, cam);
  game.scene.remove(group);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const c = out.getContext('2d')!;
  c.filter = 'saturate(1.12)';
  c.drawImage(canvas, 0, 0, w, h);
  c.filter = 'none';
  return out;
}

/** Tratto spesso con bordo scuro, come i pulsanti del gioco. */
function ink(c: Ctx, color: string, width: number, path: () => void, fill = false): void {
  c.lineJoin = c.lineCap = 'round';
  c.beginPath();
  path();
  c.strokeStyle = WOOD;
  c.lineWidth = fill ? width : width + 10;
  c.stroke();
  if (fill) {
    c.fillStyle = color;
    c.fill();
  } else {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
}

function star(c: Ctx, x: number, y: number, r: number, turn = 0): void {
  ink(c, '#ffd23f', 6, () => {
    for (let i = 0; i < 10; i++) {
      const a = turn - Math.PI / 2 + (i * Math.PI) / 5;
      const k = i % 2 ? r * 0.45 : r;
      c.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
    }
    c.closePath();
  }, true);
}

function note(c: Ctx, x: number, y: number, s: number, color: string): void {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  ink(c, color, 7, () => {
    c.moveTo(-8, 40);
    c.lineTo(-8, -30);
    c.lineTo(38, -42);
    c.lineTo(38, 28);
  });
  for (const [nx, ny] of [[-20, 40], [26, 28]]) ink(c, color, 5, () => c.ellipse(nx, ny, 15, 11, -0.4, 0, 7), true);
  c.restore();
}

function word(c: Ctx, text: string, x: number, y: number, size: number, color: string, turn = 0): void {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  c.font = `900 ${size}px 'Arial Black', 'DejaVu Sans', sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.strokeStyle = WOOD;
  c.lineWidth = size * 0.22;
  c.strokeText(text, 0, 0);
  c.fillStyle = color;
  c.fillText(text, 0, 0);
  c.restore();
}

function bolt(c: Ctx, x: number, y: number, s: number): void {
  ink(c, '#ffd23f', 8, () => {
    for (const [px, py] of [[10, -90], [-45, 10], [-8, 10], [-25, 90], [48, -20], [8, -20], [35, -90]]) c.lineTo(x + px * s, y + py * s);
    c.closePath();
  }, true);
}

function arrow(c: Ctx, x: number, y: number, turn: number, len: number, color: string, width = 20): void {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  ink(c, color, width, () => {
    c.moveTo(0, 0);
    c.lineTo(len, 0);
    c.moveTo(len - width * 1.3, -width * 1.3);
    c.lineTo(len, 0);
    c.lineTo(len - width * 1.3, width * 1.3);
  });
  c.restore();
}

/** Zampa che entra dal basso e tocca lo schermo in (x,y). */
function hoof(c: Ctx, x: number, y: number, fromX: number, fromY: number): void {
  const a = Math.atan2(fromY - y, fromX - x) - Math.PI / 2;
  const len = Math.hypot(fromX - x, fromY - y);
  c.save();
  c.translate(x, y);
  c.rotate(a);
  ink(c, '#5b4d47', 8, () => c.roundRect(-34, 40, 68, len, 30), true);
  ink(c, '#2f2623', 8, () => {
    c.moveTo(-46, 78);
    c.quadraticCurveTo(-50, -4, -8, 0);
    c.lineTo(0, 26);
    c.lineTo(8, 0);
    c.quadraticCurveTo(50, -4, 46, 78);
    c.closePath();
  }, true);
  c.restore();
}

function crosshair(c: Ctx, x: number, y: number, r: number): void {
  ink(c, RED, 13, () => {
    c.arc(x, y, r, 0, 7);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      c.moveTo(x + Math.cos(a) * r * 0.65, y + Math.sin(a) * r * 0.65);
      c.lineTo(x + Math.cos(a) * r * 1.35, y + Math.sin(a) * r * 1.35);
    }
  });
}

function mesh(...parts: THREE.BufferGeometry[]): THREE.Mesh {
  return new THREE.Mesh(merge(parts), flatMat());
}

const cup = (x: number, y: number, z: number): THREE.Mesh => {
  const gold = 0xffc62e;
  return mesh(
    paint(at(new THREE.CylinderGeometry(0.3, 0.13, 0.4, 18), x, y + 0.42, z), gold),
    paint(at(new THREE.CylinderGeometry(0.33, 0.33, 0.06, 18), x, y + 0.62, z), 0xffdf70),
    paint(at(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 10), x, y + 0.14, z), gold),
    paint(at(new THREE.CylinderGeometry(0.17, 0.2, 0.1, 14), x, y + 0.02, z), 0x8b5a34),
    paint(at(new THREE.TorusGeometry(0.13, 0.035, 8, 16), x - 0.31, y + 0.45, z), gold),
    paint(at(new THREE.TorusGeometry(0.13, 0.035, 8, 16), x + 0.31, y + 0.45, z), gold),
  );
};

/** In piedi sulle zampe di dietro, con le anteriori in alto. */
const UP = 3.13 / 8;

const SCENES: Record<string, () => HTMLCanvasElement> = {
  '3-comandi': () => {
    const back = render({
      sheep: [{ x: 0, z: 0, spy: true }, { x: -2.6, z: -2.4, yaw: 0.7 }, { x: 2.7, z: -2.2, yaw: -0.7 }],
      cam: [0, 1.0, 4.1], look: [0, 0.42, 0], fov: 35,
    });
    const inside = render({
      sheep: [
        { x: 0, z: 0, yaw: Math.PI, vx: 0, vz: -1.2 }, { x: -3.6, z: -4, yaw: 1.2, grazing: true, headPitch: -1 },
        { x: 3.4, z: -5, yaw: -0.6 }, { x: 1.2, z: -8, yaw: 0.4 }, { x: -1.6, z: -9, yaw: 2 },
      ],
      cam: [0, 2.7, 5], look: [0, 0.8, -1.5], fov: 45,
    });
    const c = back.getContext('2d')!;
    const [x, y, w, h] = [215, 218, 850, 372];
    ink(c, '#23201f', 8, () => c.roundRect(x - 26, y - 20, w + 52, h + 40, 52), true);
    c.save();
    c.beginPath();
    c.roundRect(x, y, w, h, 30);
    c.clip();
    c.drawImage(inside, 0, 100, W, (W * h) / w, x, y, w, h);
    c.restore();
    // Levetta e quattro direzioni.
    const [jx, jy] = [x + 165, y + 190];
    ink(c, 'rgba(255,246,228,.6)', 7, () => c.arc(jx, jy, 92, 0, 7), true);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      arrow(c, jx + Math.cos(a) * 60, jy + Math.sin(a) * 60, a, 62, ORANGE, 15);
    }
    ink(c, '#fff6e4', 7, () => c.arc(jx, jy, 42, 0, 7), true);
    // Dito che scorre: l'occhio dice che si guarda intorno.
    const [ex, ey] = [x + w - 170, y + 190];
    arrow(c, ex - 20, ey + 20, Math.PI, 105, ORANGE);
    arrow(c, ex + 20, ey + 20, 0, 105, ORANGE);
    ink(c, '#fff', 7, () => c.ellipse(ex, ey - 95, 62, 40, 0, 0, 7), true);
    c.fillStyle = WOOD;
    c.beginPath();
    c.arc(ex, ey - 95, 23, 0, 7);
    c.fill();
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(ex + 8, ey - 103, 8, 0, 7);
    c.fill();
    hoof(c, jx, jy - 4, 150, 760);
    hoof(c, ex, ey + 12, 1130, 760);
    return back;
  },
  '3-comandi-pc': () => {
    const out = render({
      sheep: [
        { x: 0, z: 0, yaw: Math.PI, vx: 0, vz: -1.2 }, { x: -3.6, z: -4, yaw: 1.2, grazing: true, headPitch: -1 },
        { x: 3.4, z: -5, yaw: -0.6 }, { x: 1.2, z: -8, yaw: 0.4 }, { x: -1.6, z: -9, yaw: 2 },
      ],
      cam: [0, 2.7, 5], look: [0, 0.5, -1.5], fov: 45,
    });
    const c = out.getContext('2d')!;
    const key = (label: string, x: number, y: number): void => {
      ink(c, '#cbb99a', 8, () => c.roundRect(x - 50, y - 40, 100, 100, 20), true);
      ink(c, '#fff6e4', 8, () => c.roundRect(x - 50, y - 50, 100, 94, 20), true);
      c.font = "900 50px 'Arial Black', 'DejaVu Sans', sans-serif";
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = WOOD;
      c.fillText(label, x, y);
    };
    const [kx, ky] = [270, 270];
    key('W', kx, ky);
    key('A', kx - 116, ky + 120);
    key('S', kx, ky + 120);
    key('D', kx + 116, ky + 120);
    arrow(c, kx, ky - 80, -Math.PI / 2, 62, ORANGE, 15);
    arrow(c, kx, ky + 200, Math.PI / 2, 50, ORANGE, 15);
    arrow(c, kx - 186, ky + 120, Math.PI, 55, ORANGE, 15);
    arrow(c, kx + 186, ky + 120, 0, 55, ORANGE, 15);
    // Mouse con la rotella, e l'occhio che dice che ci si guarda intorno.
    const [mx, my] = [1000, 350];
    arrow(c, mx - 115, my, Math.PI, 85, ORANGE);
    arrow(c, mx + 115, my, 0, 85, ORANGE);
    ink(c, '#fff6e4', 9, () => c.roundRect(mx - 82, my - 125, 164, 250, 82), true);
    ink(c, WOOD, 1, () => {
      c.moveTo(mx - 78, my - 25);
      c.lineTo(mx + 78, my - 25);
      c.moveTo(mx, my - 120);
      c.lineTo(mx, my - 25);
    });
    ink(c, ORANGE, 7, () => c.roundRect(mx - 15, my - 96, 30, 54, 15), true);
    ink(c, '#fff', 7, () => c.ellipse(mx, my - 200, 62, 40, 0, 0, 7), true);
    c.fillStyle = WOOD;
    c.beginPath();
    c.arc(mx, my - 200, 23, 0, 7);
    c.fill();
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(mx + 8, my - 208, 8, 0, 7);
    c.fill();
    return out;
  },
  '4-panico': () => {
    const run = (x: number, z: number, jump = 0, more: Partial<Pose> = {}): Pose =>
      ({ x, z, yaw: 1.05, vx: 4.5, vz: 0.4, jump, bleatUntil: NOW + 1, ...more });
    const out = render({
      sheep: [
        run(-0.3, 0.7, 0, { headYaw: -0.5 }), run(-2.6, -0.5), run(2.3, -0.1), run(1.0, -2), run(-1.4, -2.2), run(3.6, -2.4), run(-4, -2.6),
      ],
      cam: [0, 1.4, 7], look: [0, 0.95, 0], fov: 31,
    });
    const c = out.getContext('2d')!;
    bolt(c, 150, 130, 1.25);
    word(c, 'BUUM!', 330, 105, 76, '#ffd23f', -0.08);
    word(c, 'BEEE!', 860, 130, 58, '#fff', 0.1);
    return out;
  },
  '5-balla': () => {
    const stare = (x: number, z: number): Pose => ({ x, z, yaw: Math.atan2(-x, 3.4 - z) * 0.35, headYaw: Math.atan2(-x, 0.9 - z) * 0.45 });
    const out = render({
      sheep: [
        { x: 0, z: 0.7, spy: true, yaw: 0.15, dance: 3.2 / 8 },
        stare(-2.1, -0.5), stare(2.1, -0.5), stare(-3.3, -1.8), stare(3.4, -1.7), stare(-1.4, -2.3), stare(1.5, -2.4),
      ],
      cam: [0, 1.5, 7], look: [0, 0.8, 0], fov: 29,
    });
    const c = out.getContext('2d')!;
    note(c, 470, 130, 1.1, ORANGE);
    note(c, 800, 105, 1.35, '#c86ad6');
    note(c, 850, 250, 0.8, ORANGE);
    for (const [x, y, s] of [[300, 170, 88], [985, 170, 88], [130, 215, 60], [1145, 215, 60]]) word(c, '?', x, y, s, '#fff', x < 640 ? -0.15 : 0.15);
    return out;
  },
  '6-spara': () => {
    // Smascherata: le saltano via gli occhiali.
    const flying = new THREE.Mesh(glassesGeometry(), flatMat());
    flying.position.set(1.72, 2.12, 0.7);
    flying.scale.setScalar(1.25);
    flying.rotation.set(0.2, -0.3, -0.45);
    const out = render({
      sheep: [
        { x: -1.75, z: 0.8, yaw: 0.95, spy: true, agent: { aimT: 1 } },
        { x: 1.7, z: 0.3, yaw: -0.5, spy: true, reveal: false, dance: UP, bleatUntil: NOW + 1 },
        { x: 3.7, z: -3, yaw: -0.5, grazing: true, headPitch: -1 }, { x: -3.9, z: -2.6, yaw: 0.6 },
      ],
      cam: [0, 1.4, 7], look: [0, 0.8, 0], fov: 29,
      extra: [flying],
    });
    const c = out.getContext('2d')!;
    c.setLineDash([26, 26]);
    ink(c, ORANGE, 11, () => {
      c.moveTo(560, 330);
      c.lineTo(850, 330);
    });
    c.setLineDash([]);
    crosshair(c, 1012, 318, 112);
    return out;
  },
  '7-vinci': () => {
    const out = render({
      sheep: [
        { x: 0, z: 0, spy: true, dance: UP },
        { x: -2, z: 0.9, yaw: 0.9, spy: true, alive: false }, { x: 2, z: 0.9, yaw: -0.9, spy: true, alive: false },
        { x: -2.9, z: -1.8, yaw: 0.6, grazing: true }, { x: 2.9, z: -1.8, yaw: -0.6, grazing: true },
      ],
      cam: [0, 1.5, 7], look: [0, 0.78, 0], fov: 35,
      extra: [cup(0, 1.95, 0.3)],
    });
    const c = out.getContext('2d')!;
    for (const side of [-1, 1]) for (const k of [0, 1, 2]) star(c, 640 + side * (165 + k * 34), 500 - k * 62, 25, k * 0.3);
    const colors = [ORANGE, '#ffd23f', RED, '#6fa83c', '#3fa9ff', '#c86ad6'];
    for (let i = 0; i < 46; i++) {
      c.save();
      c.translate((i * 397) % W, (i * 151) % 290);
      c.rotate(i);
      c.fillStyle = colors[i % colors.length];
      c.fillRect(-9, -5, 18, 10);
      c.restore();
    }
    return out;
  },
  // Sfondo della schermata «Ruota il telefono», in verticale: in alto resta il cielo per la scritta e il telefono.
  ruota: () => render({
    sheep: [
      { x: 0, z: 1.1, spy: true, headPitch: 0.2 },
      { x: -1.25, z: -0.6, yaw: 0.35, headPitch: 0.4, headYaw: -0.2 }, { x: 1.3, z: -0.7, yaw: -0.4, headPitch: 0.4, bleatUntil: NOW + 1 },
      { x: -0.2, z: -2.8, yaw: 0.2, headPitch: 0.4 }, { x: 2.3, z: -3.6, yaw: -0.9, grazing: true, headPitch: -1 },
      { x: -2.4, z: -3.8, yaw: 0.8, headPitch: 0.3 }, { x: 0.9, z: -6.5, yaw: 1.3 }, { x: -1.5, z: -7.5, yaw: -1, grazing: true, headPitch: -1 },
    ],
    cam: [0, 1.7, 8], look: [0, 2.6, 0], fov: 50, size: [900, 1800],
  }),
};

(window as unknown as { figure: unknown }).figure = (name: string) => SCENES[name]().toDataURL('image/webp', 0.82);
(window as unknown as { names: unknown }).names = Object.keys(SCENES);

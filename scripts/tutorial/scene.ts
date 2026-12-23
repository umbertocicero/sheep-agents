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
const SPOT: [number, number] = [-4, -12];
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

/** La fuga, con i versi nella lingua di chi gioca. */
function panic(boom: string, baa: string): HTMLCanvasElement {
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
  word(c, boom, 330, 105, 76, '#ffd23f', -0.08);
  word(c, baa, 860, 130, 58, '#fff', 0.1);
  return out;
}

/** La propria pecora di spalle, in mezzo al pascolo. */
const walking = (): HTMLCanvasElement => render({
  sheep: [
    { x: 1.1, z: 0, yaw: Math.PI, vx: 0, vz: -1.2 }, { x: -3.6, z: -5, yaw: 1.2, grazing: true, headPitch: -1 },
    { x: 3.9, z: -4, yaw: -0.6 }, { x: 1.4, z: -8, yaw: 0.4 }, { x: -1.6, z: -9, yaw: 2 },
  ],
  cam: [0, 2.5, 5.2], look: [0, 0.35, -1.5], fov: 42,
});

/** Il gregge visto da sopra la spalla: il mirino sta al centro. */
const aiming = (): HTMLCanvasElement => render({
  sheep: [
    { x: -1.3, z: 1.2, yaw: Math.PI }, { x: 0, z: -4, yaw: 0.5 }, { x: 2.6, z: -5, yaw: -0.8, grazing: true, headPitch: -1 },
    { x: -3.2, z: -5.5, yaw: 1.1 }, { x: 1.4, z: -9, yaw: 2 },
  ],
  cam: [0, 1.9, 5.2], look: [0, 0.45, -3], fov: 40,
});

/** Una spia ne colpisce un'altra: le saltano via gli occhiali. */
function shooting(): HTMLCanvasElement {
  const flying = new THREE.Mesh(glassesGeometry(), flatMat());
  flying.position.set(0.72, 2.12, 0.7);
  flying.scale.setScalar(1.25);
  flying.rotation.set(0.2, -0.3, -0.45);
  const out = render({
    sheep: [
      { x: -2.3, z: 0.8, yaw: 0.95, spy: true, agent: { aimT: 1 } },
      { x: 0.7, z: 0.3, yaw: -0.5, spy: true, reveal: false, dance: UP, bleatUntil: NOW + 1 },
      { x: 3.7, z: -3, yaw: -0.5, grazing: true, headPitch: -1 }, { x: -3.9, z: -2.6, yaw: 0.6 },
    ],
    cam: [0, 1.4, 7], look: [0, 0.8, 0], fov: 29,
    extra: [flying],
  });
  const c = out.getContext('2d')!;
  c.setLineDash([26, 26]);
  ink(c, ORANGE, 11, () => {
    c.moveTo(460, 330);
    c.lineTo(640, 330);
  });
  c.setLineDash([]);
  crosshair(c, 790, 318, 105);
  return out;
}

/** Frecce ai lati del mirino: si sposta con lo sguardo. */
function sweep(c: Ctx, x: number, y: number): void {
  arrow(c, x - 125, y, Math.PI, 70, RED, 16);
  arrow(c, x + 125, y, 0, 70, RED, 16);
}

/** Mouse con la rotella; `click` accende il tasto sinistro. */
function mouse(c: Ctx, x: number, y: number, click: boolean): void {
  const [w, h] = [84, 128];
  ink(c, '#fff6e4', 9, () => c.roundRect(x - w, y - h, w * 2, h * 2, w), true);
  if (click) {
    ink(c, RED, 9, () => {
      c.moveTo(x, y - h);
      c.arcTo(x - w, y - h, x - w, y - h + w, w);
      c.lineTo(x - w, y - 22);
      c.lineTo(x, y - 22);
      c.closePath();
    }, true);
    for (const [a, r] of [[-2.7, 120], [-2.25, 150], [-1.8, 160]]) {
      ink(c, '#ffd23f', 14, () => {
        c.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        c.lineTo(x + Math.cos(a) * (r + 46), y + Math.sin(a) * (r + 46));
      });
    }
  }
  ink(c, WOOD, 1, () => {
    c.moveTo(x - w + 4, y - 22);
    c.lineTo(x + w - 4, y - 22);
    c.moveTo(x, y - h + 4);
    c.lineTo(x, y - 22);
  });
  ink(c, '#cbb99a', 7, () => c.roundRect(x - 15, y - 96, 30, 54, 15), true);
}

/** Vince chi resta in piedi, anche se chi è a terra aveva più punti. */
function win(points: string): HTMLCanvasElement {
  const out = render({
    sheep: [
      { x: -1.3, z: 0, yaw: 0.15, spy: true, dance: UP },
      { x: 1.75, z: 0.6, yaw: -0.7, spy: true, alive: false },
      { x: -3.6, z: -2.4, yaw: 0.6, grazing: true }, { x: 3.4, z: -2.6, yaw: -0.6 },
    ],
    cam: [0, 1.5, 7], look: [0, 0.72, 0], fov: 33,
    extra: [cup(-1.3, 1.92, 0.3)],
  });
  const c = out.getContext('2d')!;
  const colors = [ORANGE, '#ffd23f', RED, '#6fa83c', '#3fa9ff', '#c86ad6'];
  for (let i = 0; i < 26; i++) {
    c.save();
    c.translate((i * 397) % 700, (i * 151) % 290);
    c.rotate(i);
    c.fillStyle = colors[i % colors.length];
    c.fillRect(-9, -5, 18, 10);
    c.restore();
  }
  word(c, `4 ${points}`, 590, 90, 62, '#ffd23f', -0.05);
  word(c, `6 ${points}`, 990, 235, 62, '#fff', 0.05);
  return out;
}

const SCENES: Record<string, () => HTMLCanvasElement> = {
  '2-cammina': () => {
    const out = walking();
    const c = out.getContext('2d')!;
    // Metà sinistra dello schermo: è lì che nasce la levetta.
    c.fillStyle = 'rgba(240,138,44,.25)';
    c.fillRect(0, 0, W / 2, H);
    const [x, y] = [320, 280];
    ink(c, 'rgba(255,246,228,.7)', 8, () => c.arc(x, y, 150, 0, 7), true);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      arrow(c, x + Math.cos(a) * 88, y + Math.sin(a) * 88, a, 100, ORANGE, 20);
    }
    ink(c, '#fff6e4', 8, () => c.arc(x, y, 62, 0, 7), true);
    hoof(c, x, y - 6, 210, 800);
    return out;
  },
  '2-cammina-pc': () => {
    const out = walking();
    const c = out.getContext('2d')!;
    const key = (label: string, x: number, y: number): void => {
      ink(c, '#cbb99a', 9, () => c.roundRect(x - 62, y - 48, 124, 122, 24), true);
      ink(c, '#fff6e4', 9, () => c.roundRect(x - 62, y - 62, 124, 116, 24), true);
      c.font = "900 62px 'Arial Black', 'DejaVu Sans', sans-serif";
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = WOOD;
      c.fillText(label, x, y);
    };
    const [x, y] = [320, 205];
    key('W', x, y);
    key('A', x - 142, y + 146);
    key('S', x, y + 146);
    key('D', x + 142, y + 146);
    arrow(c, x, y - 90, -Math.PI / 2, 68, ORANGE, 18);
    arrow(c, x, y + 246, Math.PI / 2, 40, ORANGE, 18);
    arrow(c, x - 226, y + 146, Math.PI, 58, ORANGE, 18);
    arrow(c, x + 226, y + 146, 0, 58, ORANGE, 18);
    return out;
  },
  '3-mira': () => {
    const out = aiming();
    const c = out.getContext('2d')!;
    c.fillStyle = 'rgba(240,138,44,.25)';
    c.fillRect(W / 2, 0, W / 2, H);
    crosshair(c, 640, 250, 74);
    sweep(c, 640, 250);
    const [x, y] = [1000, 330];
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      arrow(c, x + Math.cos(a) * 62, y + Math.sin(a) * 62, a, 72, ORANGE, 18);
    }
    hoof(c, x, y, 1120, 800);
    return out;
  },
  '3-mira-pc': () => {
    const out = aiming();
    const c = out.getContext('2d')!;
    crosshair(c, 640, 250, 74);
    sweep(c, 640, 250);
    mouse(c, 1040, 300, false);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      arrow(c, 1040 + Math.cos(a) * (i % 2 ? 138 : 98), 300 + Math.sin(a) * 138, a, 62, ORANGE, 18);
    }
    return out;
  },
  '4-spara': () => {
    const out = shooting();
    const c = out.getContext('2d')!;
    // Il pulsante si trascina per mirare; lasciandolo parte il colpo.
    const [x, y] = [1090, 330];
    ink(c, RED, 10, () => c.arc(x, y, 92, 0, 7), true);
    ink(c, '#fff', 9, () => {
      c.arc(x, y, 38, 0, 7);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        c.moveTo(x + Math.cos(a) * 24, y + Math.sin(a) * 24);
        c.lineTo(x + Math.cos(a) * 58, y + Math.sin(a) * 58);
      }
    });
    arrow(c, x - 105, y, Math.PI, 72, ORANGE, 20);
    arrow(c, x, y - 105, -Math.PI / 2, 72, ORANGE, 20);
    hoof(c, x + 14, y + 30, 1190, 820);
    return out;
  },
  '4-spara-pc': () => {
    const out = shooting();
    mouse(out.getContext('2d')!, 1090, 290, true);
    return out;
  },
  '6-panico': () => panic('BUUM!', 'BEEE!'),
  '6-panico-en': () => panic('BOOM!', 'BAAA!'),
  '7-vinci': () => win('PUNTI'),
  '7-vinci-en': () => win('POINTS'),
  '8-punti': () => {
    const out = render({
      sheep: [
        { x: -1.6, z: 0, yaw: 1.05, spy: true, headYaw: -0.5 }, { x: 1.6, z: 0, yaw: 1.05, headYaw: -0.5, bleatUntil: NOW + 1 },
        { x: 0.1, z: -4, yaw: 0.3, grazing: true, headPitch: -1 }, { x: -4.4, z: -4, yaw: 0.8 }, { x: 4.4, z: -4, yaw: -0.7 },
      ],
      cam: [0, 1.5, 7], look: [0, 0.82, 0], fov: 31,
    });
    const c = out.getContext('2d')!;
    for (const x of [265, 895]) crosshair(c, x, 385, 78);
    word(c, '+3', 325, 120, 150, '#8fe04a', -0.06);
    word(c, '−1', 955, 120, 150, '#ff6a4d', 0.06);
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

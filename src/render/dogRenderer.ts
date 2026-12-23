import * as THREE from 'three';
import { BARK_BEATS, BARK_TIME, type DogView } from '../sim/dog';
import { clamp, lerp, wrapAngle } from '../sim/math';
import { followShadow, sunShadow } from './sunShadow';
import { at, ball, crossGeometry, loft, merge, paint, shadowGeometry, share, softMat } from './geometry';

const COAT = 0x2f2c35;
const WHITE = 0xf8f5ef;
const TAN = 0xb9763f;
const NOSE = 0x141215;
const TONGUE = 0xe0777c;
const COLLAR = 0xd8402f;

/** Attacco di testa, coda e zampe nello spazio del corpo. */
const HEAD: [number, number, number] = [0, 0.84, 0.42];
const TAIL: [number, number, number] = [0, 0.72, -0.46];
const HIP_Y = 0.46;
const LEGS: [number, number][] = [[0.13, 0.27], [-0.13, 0.27], [0.13, -0.32], [-0.13, -0.32]];
/** Asse attorno a cui si ribalta da morto. */
const ROLL_Y = 0.45;

const { smoothstep } = THREE.MathUtils;

/** Mantello da pastore: nero, con petto e pancia bianchi. */
function bodyGeometry(): THREE.BufferGeometry {
  const coat = new THREE.Color(COAT);
  const white = new THREE.Color(WHITE);
  const c = new THREE.Color();
  const trunk = loft([
    [-0.52, 0.66, 0.06, 0.07], [-0.46, 0.64, 0.17, 0.18], [-0.3, 0.62, 0.225, 0.225], [-0.08, 0.61, 0.215, 0.215],
    [0.14, 0.6, 0.24, 0.25], [0.3, 0.62, 0.235, 0.26], [0.42, 0.67, 0.17, 0.2], [0.49, 0.7, 0.07, 0.08],
  ], 16, (_x, y, z) => c.copy(coat).lerp(white, Math.max(smoothstep(z - y * 0.5, -0.02, 0.06), 1 - smoothstep(y, 0.42, 0.5))));
  const neck = loft([[-0.02, 0, 0.17, 0.17], [0.12, 0, 0.165, 0.165], [0.26, 0, 0.14, 0.14]], 14, () => white);
  at(neck, 0, 0.7, 0.3, -0.85);
  const collar = paint(at(new THREE.TorusGeometry(0.152, 0.03, 8, 20), 0, 0.82, 0.395, -0.85), COLLAR);
  const tag = ball(0xf2c230, 0, 0.71, 0.545, 0.034, 0.04, 0.016);
  return share(merge([trunk, neck, collar, tag]));
}

/** Testa col perno alla nuca; la mandibola è a parte. */
function headGeometry(): THREE.BufferGeometry {
  const coat = new THREE.Color(COAT);
  const white = new THREE.Color(WHITE);
  const c = new THREE.Color();
  const parts = [
    loft([
      [-0.1, 0.05, 0.08, 0.08], [-0.04, 0.07, 0.16, 0.155], [0.06, 0.08, 0.195, 0.18], [0.16, 0.07, 0.175, 0.155],
      [0.23, 0.04, 0.115, 0.1], [0.32, 0.025, 0.092, 0.072], [0.41, 0.02, 0.08, 0.06], [0.455, 0.02, 0.045, 0.035],
    ], 16, (x, _y, z) => {
      // Muso bianco, con la riga che sale tra gli occhi.
      const blaze = 1 - smoothstep(Math.abs(x), 0.02, 0.05);
      return c.copy(coat).lerp(white, Math.max(smoothstep(z, 0.19, 0.25), blaze));
    }),
    ball(NOSE, 0, 0.062, 0.445, 0.042, 0.034, 0.032, 2),
  ];
  for (const sx of [-1, 1]) {
    parts.push(
      ball(0xffffff, sx * 0.088, 0.135, 0.165, 0.062, 0.068, 0.05, 2),
      ball(TAN, sx * 0.083, 0.218, 0.13, 0.036, 0.02, 0.026, 1),
    );
    // Orecchie: dritte alla base, con la punta che ricade in avanti.
    const ear = loft([[0, 0, 0.066, 0.03], [0.08, 0, 0.072, 0.028], [0.14, 0.012, 0.05, 0.022]], 10, () => coat).rotateX(-Math.PI / 2);
    const tip = loft([[0, 0, 0.052, 0.022], [0.07, 0, 0.04, 0.018], [0.13, 0, 0.01, 0.008]], 10, () => coat);
    at(tip, 0, 0.14, -0.005, 0.75);
    for (const g of [ear, tip]) parts.push(at(g, sx * 0.125, 0.19, 0.02, 0, sx * 0.25, sx * -0.35));
  }
  return share(merge(parts));
}

/** Pupille: a parte, perché da morto lasciano il posto alle X. */
function pupilsGeometry(): THREE.BufferGeometry {
  return share(merge([-1, 1].flatMap((sx) => [
    ball(0x1a1210, sx * 0.082, 0.137, 0.207, 0.03, 0.036, 0.016, 2),
    ball(0xffffff, sx * 0.074, 0.152, 0.221, 0.01, 0.01, 0.005, 1),
  ])));
}

/** Occhi da morto: X da fumetto su un occhio un po' più grande, perché si legga da lontano. */
function deadEyesGeometry(): THREE.BufferGeometry {
  return share(merge([-1, 1].flatMap((sx) => [
    ball(0xffffff, sx * 0.095, 0.14, 0.165, 0.085, 0.09, 0.06, 2),
    at(crossGeometry(0.066, 0.056, 0.016, 0x0d0b0b).toNonIndexed(), sx * 0.095, 0.14, 0.165, 0, sx * 0.2),
  ])));
}

/** Mandibola con la lingua: ruota aprendosi. */
function jawGeometry(): THREE.BufferGeometry {
  return share(merge([
    loft([[-0.02, 0, 0.07, 0.02], [0.08, -0.004, 0.066, 0.024], [0.17, -0.002, 0.052, 0.02], [0.2, 0, 0.02, 0.01]], 12, () => new THREE.Color(WHITE)),
    ball(0x5a2328, 0, 0.014, 0.07, 0.05, 0.012, 0.09),
    ball(TONGUE, 0, 0.026, 0.115, 0.036, 0.012, 0.09),
  ]));
}

function legGeometry(): THREE.BufferGeometry {
  const coat = new THREE.Color(COAT);
  const white = new THREE.Color(WHITE);
  const c = new THREE.Color();
  // Il perno è in alto: lungo Z prima della rotazione, poi verso il basso.
  const leg = loft([[-0.06, 0, 0.085, 0.1], [0.1, 0, 0.075, 0.085], [0.24, 0, 0.052, 0.056], [0.4, 0, 0.05, 0.054], [0.44, 0, 0.04, 0.045]], 10,
    (_x, _y, z) => c.copy(coat).lerp(white, smoothstep(z, 0.17, 0.22))).rotateX(Math.PI / 2);
  return share(merge([leg, ball(WHITE, 0, -0.42, 0.03, 0.06, 0.042, 0.082, 2)]));
}

function tailGeometry(): THREE.BufferGeometry {
  const coat = new THREE.Color(COAT);
  const white = new THREE.Color(WHITE);
  const c = new THREE.Color();
  return share(loft([[-0.04, 0, 0.045, 0.045], [0.1, 0.01, 0.07, 0.075], [0.26, 0.04, 0.085, 0.09], [0.38, 0.09, 0.06, 0.065], [0.47, 0.14, 0.012, 0.015]], 12,
    (_x, _y, z) => c.copy(coat).lerp(white, smoothstep(z, 0.28, 0.33))).rotateY(Math.PI));
}

/** Quanto è spalancata la bocca `t` secondi dopo l'inizio di un abbaio: un colpo per ogni «bau». */
export function barkOpen(t: number, barks: number = BARK_BEATS.length): number {
  if (t < 0 || t > BARK_TIME) return 0;
  let k = 0;
  for (const b of BARK_BEATS.slice(0, barks)) k = Math.max(k, 1 - Math.abs(t - b - 0.1) / 0.13);
  return k;
}

/** Il cane da pastore: uno solo, quindi pezzi normali e non istanze. */
export class DogRenderer {
  readonly group = new THREE.Group();
  /** Ombra lunga, da mettere nella scena accanto a `group`. */
  readonly cast = new THREE.Group();
  /** Dove è disegnato adesso: il mirino misura da qui. */
  x = 0;
  z = 0;
  private readonly model = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly pupils: THREE.Mesh;
  private readonly deadEyes: THREE.Mesh;
  private readonly jaw: THREE.Mesh;
  private readonly tail: THREE.Mesh;
  private readonly legs: THREE.Mesh[];
  private readonly casters: [THREE.Mesh, THREE.Mesh][] = [];
  private phase = 0;
  private speed = 0;
  private wag = 0;
  /** Secondi passati con la partita ferma. */
  private idle = 0;
  /** Quanto gira in fretta (rad/s), misurato da ciò che si vede: vale anche online. */
  private spin = 0;
  private yaw: number | null = null;

  constructor() {
    const mat = softMat({ emissive: 0x1d1d22 });
    const add = (g: THREE.BufferGeometry, to: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh => {
      const m = new THREE.Mesh(g, mat);
      m.position.set(x, y, z);
      to.add(m);
      return m;
    };
    add(bodyGeometry(), this.model);
    this.head.position.set(...HEAD);
    this.head.rotation.order = 'YXZ';
    this.model.add(this.head);
    add(headGeometry(), this.head);
    this.pupils = add(pupilsGeometry(), this.head);
    this.deadEyes = add(deadEyesGeometry(), this.head);
    this.deadEyes.name = 'deadEyes';
    this.jaw = add(jawGeometry(), this.head, 0, -0.035, 0.22);
    this.tail = add(tailGeometry(), this.model, ...TAIL);
    this.tail.rotation.order = 'YXZ';
    const leg = legGeometry();
    this.legs = LEGS.map(([x, z]) => add(leg, this.model, x, HIP_Y, z));
    const shadow = new THREE.Mesh(
      shadowGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x2a3a10, vertexColors: true, transparent: true, opacity: 0.28, depthWrite: false }),
    );
    shadow.position.y = 0.03;
    shadow.scale.set(0.62, 1, 0.75);
    shadow.renderOrder = -1;
    this.group.add(this.model, shadow);
    this.group.visible = false;
    this.model.traverse((part) => {
      if (!(part instanceof THREE.Mesh) || part === this.pupils || part === this.deadEyes) return;
      const twin = sunShadow(part.geometry);
      this.cast.add(twin);
      this.casters.push([twin, part]);
    });
  }

  /** `still`: la partita è ferma, quindi il cane non corre né abbaia; ansima e scodinzola soltanto. */
  update(dog: DogView | undefined, now: number, alpha: number, dt: number, still = false): void {
    this.group.visible = this.cast.visible = !!dog;
    if (!dog) return;
    if (still) this.idle += dt;
    const clock = now + this.idle;
    this.x = lerp(dog.px, dog.x, alpha);
    this.z = lerp(dog.pz, dog.z, alpha);
    this.group.position.set(this.x, 0, this.z);
    const yaw = dog.pyaw + wrapAngle(dog.yaw - dog.pyaw) * alpha;
    const rate = this.yaw === null || dt < 1e-4 || !dog.alive || still ? 0 : clamp(wrapAngle(yaw - this.yaw) / dt, -8, 8);
    this.yaw = yaw;
    this.group.rotation.y = yaw;
    this.spin = lerp(this.spin, rate, Math.min(1, dt * 14));

    this.speed = lerp(this.speed, dog.alive && !still ? Math.hypot(dog.vx, dog.vz) : 0, Math.min(1, dt * 10));
    const move = clamp(this.speed / 2.5, 0, 1);
    // Girando su sé stesso fa passetti di lato, tanto più svelti quanto più gira: i piedi non slittano.
    const pivot = clamp(Math.abs(this.spin) / 1.2, 0, 1) * (1 - move);
    this.phase += dt * (this.speed * 4.6 + Math.abs(this.spin) * 3.7 * (1 - move));
    this.wag += dt * (dog.alive ? 11 : 0);
    const t = dog.alive ? -1 : Math.max(0, now - dog.deathTime);
    const fall = clamp(t / 0.45, 0, 1);
    const open = dog.alive && !still ? barkOpen(now - dog.barkAt, dog.barks) : 0;

    // Da morto si ribalta a zampe all'aria, come le pecore.
    const hop = Math.abs(Math.sin(this.phase)) * 0.05 * move + open * 0.06 + Math.sin(fall * Math.PI) * 0.6 + Math.abs(Math.sin(this.phase)) * 0.018 * pivot;
    const roll = fall * Math.PI;
    this.model.rotation.set(-open * 0.1, 0, roll, 'YXZ');
    this.model.position.set(Math.sin(roll) * ROLL_Y, ROLL_Y * (1 - Math.cos(roll)) + hop - 0.05 * fall, 0);

    this.pupils.visible = dog.alive;
    this.deadEyes.visible = !dog.alive;

    // A terra la testa resta appoggiata, non sotto il prato.
    this.head.position.y = HEAD[1] - 0.2 * fall;
    this.head.rotation.set(-0.42 * open + Math.sin(this.phase * 2) * 0.05 * move + 0.6 * fall, clamp(this.spin * 0.2, -0.55, 0.55) * (1 - fall), Math.sin(clock * 0.9) * 0.1 * (1 - move) * (1 - fall));
    // Fermo ansima appena, da morto resta con la lingua fuori.
    const pant = 0.16 + Math.sin(clock * 9) * 0.05;
    this.jaw.rotation.x = Math.max(open * 0.75, dog.alive ? pant : 0.45);
    this.tail.rotation.set(0.35 + 0.35 * open - 0.5 * fall, Math.sin(this.wag) * 0.5 * (1 - fall), 0);
    const kick = t >= 0 ? Math.sin(t * 25) * Math.exp(-t * 2) * 0.5 : 0;
    this.legs.forEach((leg, i) => {
      const sign = i === 0 || i === 3 ? 1 : -1;
      // Le zampe davanti vanno verso il giro, quelle dietro dall'altra parte; in aria chi avanza, a terra chi spinge.
      const side = Math.sign(this.spin) * Math.sign(LEGS[i][1]);
      const step = Math.sin(this.phase) * sign * 0.3 * pivot;
      const lift = Math.max(0, Math.cos(this.phase) * sign) * pivot;
      leg.position.y = HIP_Y + lift * 0.07;
      leg.rotation.set(-lift * 0.3 + Math.sin(this.phase) * 0.65 * move * sign + kick * sign - 0.3 * fall * Math.sign(LEGS[i][1]), 0, step * side + 0.3 * fall * Math.sign(LEGS[i][0]));
    });
    this.group.updateMatrixWorld();
    for (const [twin, part] of this.casters) followShadow(twin, part);
  }
}

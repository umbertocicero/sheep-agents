import { clamp, wrapAngle } from '../src/sim/math';
import type { ShotOrigin } from '../src/sim/shot';

/**
 * La linea del mirino passa sopra la spalla, a un metro di lato e 1,6 m da terra (`camera` in `config.ts`).
 * Il margine copre il ritardo della rete e gli schermi con il mirino fuori centro.
 */
const ASIDE = 1.8;
const AHEAD = 0.6;
const LOW = 0.6;
const HIGH = 2.6;
/** Mirando si guarda il punto sotto il mirino: anche a un passo resta davanti, quasi mai oltre 90 gradi. */
const TURN = 2;

/**
 * Da dove parte davvero il colpo chiesto da un telefono. Chi dichiara un punto più avanti lo vede riportato
 * indietro lungo la stessa linea, così non spara da oltre una balla o un muro; di lato e in alto c'è un limite.
 * Un colpo onesto resta identico.
 */
export function checkOrigin(s: { x: number; z: number }, from: ShotOrigin | null, yaw: number, slope: number): ShotOrigin | null {
  if (!from) return null;
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  const ox = from.x - s.x;
  const oz = from.z - s.z;
  const along = ox * dx + oz * dz;
  const aside = ox * dz - oz * dx;
  const a = clamp(along, -AHEAD, AHEAD);
  const b = clamp(aside, -ASIDE, ASIDE);
  const y = clamp(from.y + (a - along) * slope, LOW, HIGH);
  if (a === along && b === aside && y === from.y) return from;
  return { x: s.x + dx * a + dz * b, y, z: s.z + dz * a - dx * b };
}

/** Non si spara alle proprie spalle mentre la testa guarda avanti: il colpo va dove si sta guardando. */
export function checkYaw(aim: number, look: number): number {
  return Math.abs(wrapAngle(aim - look)) > TURN ? look : aim;
}

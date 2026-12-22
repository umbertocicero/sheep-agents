import { MathUtils } from 'three';
import { DANCE_BEATS } from '../sim/dance';

const { smoothstep } = MathUtils;

export interface DancePose {
  yaw: number;
  roll: number;
  hop: number;
  /** Quanto si alza sulle zampe di dietro (rad). */
  rear: number;
  /** Cenno della testa (rad, positivo = giù). */
  nod: number;
  /** Oscillazione delle zampe, nell'ordine del renderer: anteriori e poi posteriori. */
  legs: [number, number, number, number];
}

/** Dondola, si alza in piedi, fa una piroetta agitando le zampe e chiude dondolando a tempo doppio. */
export function dancePose(phase: number): DancePose {
  const b = phase * DANCE_BEATS;
  const up = smoothstep(b, 1.7, 2.3) * (1 - smoothstep(b, 5.8, 6.4));
  const low = 1 - up;
  const ends = smoothstep(b, 0, 0.3) * (1 - smoothstep(b, 7.6, 8));
  const s = Math.sin(Math.PI * b * (b > 6 ? 2 : 1)) * ends;
  const wave = Math.sin(Math.PI * 2 * b);
  const spin = b < 6 ? smoothstep(b, 4, 5.8) * Math.PI * 2 : 0;
  return {
    yaw: 0.3 * s * low + spin,
    roll: s * (0.24 * low + 0.1 * up),
    hop: Math.abs(s) * (0.16 * low + 0.1 * up),
    rear: 1.05 * up,
    nod: 0.18 * wave * ends,
    legs: [
      Math.min(0, s) * low + (-0.55 + 0.6 * wave) * up,
      -Math.max(0, s) * low + (-0.55 - 0.6 * wave) * up,
      Math.max(0, s) * 0.4 * low,
      -Math.min(0, s) * 0.4 * low,
    ],
  };
}

import { hash01 } from './hash';

/** Che tempo fa: tutto da 0 a 1, tranne il vento (1 è una brezza). Solo grafica e suono, mai regole di gioco. */
export interface Sky {
  /** Nuvole. */
  cover: number;
  rain: number;
  mist: number;
  wind: number;
}

export type Front = 'clear' | 'cloudy' | 'shower' | 'mist' | 'windy';

const FRONTS: Record<Front, Sky> = {
  clear: { cover: 0.36, rain: 0, mist: 0.3, wind: 1 },
  cloudy: { cover: 0.74, rain: 0, mist: 0.35, wind: 1.25 },
  // Più leggera del temporale: quello deve restare riconoscibile.
  shower: { cover: 0.88, rain: 0.4, mist: 0.5, wind: 1.35 },
  mist: { cover: 0.5, rain: 0, mist: 1, wind: 0.5 },
  windy: { cover: 0.56, rain: 0, mist: 0.12, wind: 1.9 },
};
const KINDS = Object.keys(FRONTS) as Front[];

/** Quanto dura un fronte e quanto ci mette ad arrivare (s). */
const SPELL = 42;
const TURN = 14;

/** Il fronte numero `n` della partita. Si comincia sempre col sereno e lo stesso tempo non torna due volte di fila. */
export function frontAt(n: number, seed: number): Front {
  if (n <= 0) return 'clear';
  const last = frontAt(n - 1, seed);
  const rest = KINDS.filter((k) => k !== last);
  return rest[Math.floor(hash01(seed, n) * rest.length)];
}

/** Il tempo a `t` secondi dall'inizio. Dipende solo da `t` e `seed`: online lo vedono tutti uguale. */
export function weatherAt(t: number, seed: number): Sky {
  const n = Math.max(0, Math.floor(t / SPELL));
  const a = FRONTS[frontAt(n - 1, seed)];
  const b = FRONTS[frontAt(n, seed)];
  const x = Math.min(1, Math.max(0, (t - n * SPELL) / TURN));
  const k = x * x * (3 - 2 * x);
  const mix = (key: keyof Sky) => a[key] + (b[key] - a[key]) * k;
  return { cover: mix('cover'), rain: mix('rain'), mist: mix('mist'), wind: mix('wind') };
}

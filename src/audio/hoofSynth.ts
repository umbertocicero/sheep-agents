import type { Beat, Surface } from '../render/gait';

/**
 * Rumore di uno zoccolo, calcolato campione per campione: niente file da scaricare. Ogni superficie ha la sua
 * ricetta, fatta di cose diverse e non dello stesso suono più forte o più piano. Un telefono non riproduce
 * quasi nulla sotto i 300 Hz: ogni voce deve riconoscersi anche senza bassi.
 */

type Random = () => number;
/** Un campione al tempo `t` (s) dall'appoggio. */
type Voice = (t: number) => number;

/** Durata (s) e volume di ogni suono: il tallone è leggero, il peso è pieno. */
const SHAPE: Record<Surface, Record<Beat, { seconds: number; level: number }>> = {
  grass: { touch: { seconds: 0.08, level: 0.45 }, load: { seconds: 0.19, level: 1 } },
  mud: { touch: { seconds: 0.06, level: 0.42 }, load: { seconds: 0.2, level: 1 } },
  stone: { touch: { seconds: 0.05, level: 0.5 }, load: { seconds: 0.14, level: 0.95 } },
  wood: { touch: { seconds: 0.08, level: 0.45 }, load: { seconds: 0.3, level: 1 } },
};
/** Volume a cui si porta ogni suono, misurato sui 10 ms più forti. */
const LOUD = 0.25;

/** Attacco in `rise` secondi, poi si spegne con costante `fall`. */
const hit = (t: number, rise: number, fall: number): number => (t < 0 ? 0 : Math.min(1, t / rise) * Math.exp(-t / fall));

/** Rumore tra due frequenze: la seconda taglia gli acuti, la prima i bassi. */
function band(rate: number, R: Random, low: number, high: number): Voice {
  const [a, b] = [low, high].map((f) => 1 - Math.exp((-2 * Math.PI * f) / rate));
  let [y1, y2, l1, l2] = [0, 0, 0, 0];
  return () => {
    y1 += b * (R() * 2 - 1 - y1);
    y2 += b * (y1 - y2);
    l1 += a * (y2 - l1);
    l2 += a * (l1 - l2);
    return y2 - l2;
  };
}

/** Un corpo che risuona: frequenza, forza e durata di ogni modo, tutti un po' diversi ogni volta. */
function body(R: Random, modes: readonly (readonly [freq: number, gain: number, fall: number])[]): Voice {
  const size = 0.94 + R() * 0.12;
  const set = modes.map(([f, g, d]) => [2 * Math.PI * f * size * (0.985 + R() * 0.03), g * (0.7 + R() * 0.6), d * (0.8 + R() * 0.4)]);
  return (t) => (t < 0 ? 0 : set.reduce((s, [w, g, d]) => s + g * Math.sin(w * t) * Math.exp(-t / d), 0));
}

/** Fili che si piegano: scatti fitti e irregolari, dal primo contatto fino a `until`. */
function rustle(R: Random, count: number, until: number): Voice {
  const ticks = Array.from({ length: count }, () => [R() ** 1.4 * until, 0.4 + R() * 0.6, 0.002 + R() * 0.006]);
  return (t) => ticks.reduce((s, [at, g, d]) => s + (t < at ? 0 : g * Math.exp((at - t) / d)), 0);
}

const VOICES: Record<Surface, Record<Beat, (rate: number, R: Random) => Voice>> = {
  grass: {
    // Le punte dei fili: solo fruscio, senza colpo.
    touch: (rate, R) => {
      const [leaf, blades] = [band(rate, R, 2200, 7000), rustle(R, 7, 0.045)];
      return (t) => leaf(t) * (hit(t, 0.004, 0.018) * 0.5 + blades(t) * 0.5);
    },
    // Il ciuffo si schiaccia sotto il peso: cuscino morbido e fruscio che continua.
    load: (rate, R) => {
      const [leaf, blades, cushion, press] = [band(rate, R, 1500, 5200), rustle(R, 16, 0.12), band(rate, R, 160, 480), band(rate, R, 600, 1500)];
      return (t) => leaf(t) * (hit(t, 0.018, 0.04) * 0.45 + blades(t) * 0.4) + cushion(t) * hit(t, 0.007, 0.026) * 4.5 + press(t) * hit(t, 0.016, 0.034) * 1.1;
    },
  },
  mud: {
    touch: (rate, R) => {
      const [dull, slap] = [band(rate, R, 220, 750), band(rate, R, 900, 2200)];
      return (t) => dull(t) * hit(t, 0.003, 0.012) * 3 + slap(t) * hit(t, 0.001, 0.005) * 0.6;
    },
    // Tonfo sordo, poi la terra bagnata che risucchia lo zoccolo: un tono che sale, con qualche bollicina.
    load: (rate, R) => {
      const [dull, wet] = [band(rate, R, 140, 520), band(rate, R, 500, 1500)];
      const [f0, lag] = [115 + R() * 25, 0.045 + R() * 0.02];
      const suck = 420 + R() * 120;
      const drops = Array.from({ length: 2 + Math.floor(R() * 2) }, () => [lag + R() * 0.075, 650 + R() * 650]);
      return (t) => {
        const u = t - lag;
        const pull = u < 0 ? 0 : Math.sin(2 * Math.PI * (suck * u + 2600 * u * u)) * hit(u, 0.012, 0.022) * 0.2;
        const pops = drops.reduce((s, [at, f]) => s + (t < at ? 0 : Math.sin(2 * Math.PI * (f * (t - at) + 9000 * (t - at) ** 2)) * hit(t - at, 0.001, 0.006) * 0.16), 0);
        return dull(t) * hit(t, 0.004, 0.026) * 4 + Math.sin(2 * Math.PI * (f0 * t + 1.6 * (1 - Math.exp(-t / 0.02)))) * hit(t, 0.003, 0.035) * 0.55
          + wet(t) * hit(u, 0.014, 0.028) * 0.9 + pull + pops;
      };
    },
  },
  stone: {
    // Punta dell'unghia: uno scatto secco e subito basta.
    touch: (rate, R) => {
      const [click, ring] = [band(rate, R, 2500, 9000), body(R, [[2650, 0.5, 0.004], [4300, 0.3, 0.003]])];
      return (t) => click(t) * hit(t, 0.0003, 0.0018) * 1.6 + ring(t);
    },
    load: (rate, R) => {
      const [click, knock, ring] = [band(rate, R, 1800, 8000), band(rate, R, 300, 900), body(R, [[1180, 0.55, 0.012], [1930, 0.5, 0.02], [3120, 0.3, 0.016], [4700, 0.14, 0.009]])];
      return (t) => click(t) * hit(t, 0.0003, 0.002) * 1.8 + knock(t) * hit(t, 0.001, 0.008) * 1.6 + ring(t);
    },
  },
  wood: {
    touch: (rate, R) => {
      const [tap, plank] = [band(rate, R, 700, 2400), body(R, [[540, 0.6, 0.014], [890, 0.35, 0.009], [1420, 0.15, 0.005]])];
      return (t) => tap(t) * hit(t, 0.0008, 0.003) * 0.9 + plank(t);
    },
    // L'asse e il vuoto che c'è sotto: toni bassi e pochi, con una coda.
    load: (rate, R) => {
      const [tap, plank, hollow] = [
        band(rate, R, 400, 1600), body(R, [[330, 0.8, 0.034], [505, 0.6, 0.026], [810, 0.28, 0.014]]), body(R, [[176, 0.6, 0.07], [262, 0.35, 0.085], [418, 0.16, 0.075]]),
      ];
      return (t) => tap(t) * hit(t, 0.001, 0.005) * 1.3 + plank(t) + hollow(t);
    },
  },
};

/** Un appoggio su `surface`, diverso a ogni chiamata per tono e durata. */
export function hoof(surface: Surface, beat: Beat, rate: number, R: Random = Math.random): Float32Array<ArrayBuffer> {
  const { seconds, level } = SHAPE[surface][beat];
  const stretch = 0.88 + R() * 0.24;
  const d = new Float32Array(Math.floor(rate * seconds * stretch));
  const voice = VOICES[surface][beat](rate, R);
  for (let i = 0; i < d.length; i++) {
    const end = Math.min(1, ((d.length - i) / d.length) * 4);
    d[i] = voice(i / rate / stretch) * end;
  }
  const gain = (LOUD * level) / loudness(d, rate);
  // Le punte si arrotondano invece di gracchiare.
  for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * gain);
  return d;
}

/** Forza dei 10 ms più intensi, senza i bassi che un telefono non fa sentire. */
export function loudness(d: Float32Array, rate: number): number {
  const a = 1 - Math.exp((-2 * Math.PI * 250) / rate);
  const w = Math.floor(rate * 0.01);
  let [low, sum, most] = [0, 0, 0];
  const e = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) {
    low += a * (d[i] - low);
    e[i] = (d[i] - low) ** 2;
    sum += e[i] - (i >= w ? e[i - w] : 0);
    most = Math.max(most, sum);
  }
  return Math.sqrt(most / w) || 1;
}

/**
 * Matematica identica su ogni telefono, PC e server. Seno, coseno, arcotangente, logaritmo e ipotenusa di `Math`
 * possono differire nell'ultima cifra da un browser all'altro, e in una partita quella cifra basta a cambiare tutto:
 * una registrazione fatta sull'iPhone non si rigiocherebbe altrove. Qui si usano solo somme, prodotti, divisioni e
 * radici, che lo standard vuole uguali ovunque. In `src/sim/` e `src/bots/` si importa al posto di `Math`:
 * `import * as Math from './exactMath'`. C'è un test.
 */
const M = globalThis.Math;

export const PI = M.PI;
export const SQRT1_2 = M.SQRT1_2;
export const { abs, ceil, floor, round, max, min, sign, sqrt, imul } = M;

// Pi/2 in due pezzi: il primo ha pochi bit, così i multipli restano esatti.
const HALF_PI_HIGH = 1.57079632673412561417;
const HALF_PI_LOW = 6.07710050650619224932e-11;

/** Seno per angoli fino a un ottavo di giro (coefficienti di fdlibm). */
function smallSin(x: number): number {
  const z = x * x;
  return x + x * z * (-1.66666666666666324348e-1 + z * (8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4
    + z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)))));
}

function smallCos(x: number): number {
  const z = x * x;
  return 1 - z / 2 + z * z * (4.16666666666666019037e-2 + z * (-1.38888888888741095749e-3 + z * (2.48015872894767294178e-5
    + z * (-2.75573143513906633035e-7 + z * (2.08757232129817482790e-9 + z * -1.13596475577881948265e-11)))));
}

/** Seno di `x` più `turn` quarti di giro. */
function wave(x: number, turn: number): number {
  const n = floor(x / HALF_PI_HIGH + 0.5);
  const r = x - n * HALF_PI_HIGH - n * HALF_PI_LOW;
  const q = (((n + turn) % 4) + 4) % 4;
  const v = q % 2 ? smallCos(r) : smallSin(r);
  return q < 2 ? v : -v;
}

export function sin(x: number): number {
  return wave(x, 0);
}

export function cos(x: number): number {
  return wave(x, 1);
}

export function hypot(x: number, y: number, z = 0): number {
  return sqrt(x * x + y * y + z * z);
}

/** Arcotangente tra 0 e 1. */
function smallAtan(t: number): number {
  // Oltre tan(22,5 gradi) si ruota di 45: la serie resta corta e precisa.
  const turned = t > 0.41421356237309503;
  const x = turned ? (t - 1) / (t + 1) : t;
  const z = x * x;
  const a = x - x * z * (3.33333333333329318027e-1 + z * (-1.99999999998764832476e-1 + z * (1.42857142725034663711e-1
    + z * (-1.11111104054623557880e-1 + z * (9.09088713343650656196e-2 + z * (-7.69187620504482999495e-2
    + z * (6.66107313738753120669e-2 + z * (-5.83357013379057348645e-2 + z * (4.97687799461593236017e-2
    + z * (-3.65315727442169155270e-2 + z * 1.62858201153657823623e-2))))))))));
  return turned ? PI / 4 + a : a;
}

export function atan2(y: number, x: number): number {
  const ax = abs(x);
  const ay = abs(y);
  if (ax === 0 && ay === 0) return 0;
  let a = ay <= ax ? smallAtan(ay / ax) : PI / 2 - smallAtan(ax / ay);
  if (x < 0) a = PI - a;
  return y < 0 ? -a : a;
}

/** Logaritmo naturale di un numero positivo. */
export function log(x: number): number {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  let k = 0;
  let m = x;
  while (m < SQRT1_2) {
    m *= 2;
    k--;
  }
  while (m >= 2 * SQRT1_2) {
    m /= 2;
    k++;
  }
  const s = (m - 1) / (m + 1);
  const z = s * s;
  let sum = 0;
  for (let i = 23; i >= 1; i -= 2) sum = sum * z + 1 / i;
  return k * M.LN2 + 2 * s * sum;
}

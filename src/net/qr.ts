/**
 * Generatore di codici QR essenziale: testo in byte, correzione M, versioni 1-6
 * (fino a 106 caratteri), più che sufficiente per il link di una stanza.
 */

interface Version {
  /** Codeword di dati e di correzione per blocco, numero di blocchi (tutti uguali). */
  data: number;
  ec: number;
  blocks: number;
}

const VERSIONS: Version[] = [
  { data: 16, ec: 10, blocks: 1 },
  { data: 28, ec: 16, blocks: 1 },
  { data: 44, ec: 26, blocks: 1 },
  { data: 32, ec: 18, blocks: 2 },
  { data: 43, ec: 24, blocks: 2 },
  { data: 27, ec: 16, blocks: 4 },
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}
const mul = (a: number, b: number): number => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function reedSolomon(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((g, j) => {
      next[j] ^= g;
      next[j + 1] ^= mul(g, EXP[i]);
    });
    gen = next;
  }
  const rem = [...data, ...new Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const k = rem[i];
    if (k) gen.forEach((g, j) => (rem[i + j] ^= mul(g, k)));
  }
  return rem.slice(data.length);
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Matrice del codice: true = modulo scuro. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const vi = VERSIONS.findIndex((v) => bytes.length + 2 <= v.data * v.blocks);
  if (vi < 0) throw new Error('Testo troppo lungo per il QR');
  const v = VERSIONS[vi];
  const total = v.data * v.blocks;
  const size = 21 + vi * 4;

  // Dati: modo byte (0100), lunghezza, contenuto, riempimento.
  const bits: number[] = [];
  const put = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  put(4, 4);
  put(bytes.length, 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const words: number[] = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; words.length < total; pad ^= 0xec ^ 0x11) words.push(pad);

  const blocks = Array.from({ length: v.blocks }, (_, i) => words.slice(i * v.data, (i + 1) * v.data));
  const ecs = blocks.map((b) => reedSolomon(b, v.ec));
  const stream: number[] = [];
  for (let i = 0; i < v.data; i++) for (const b of blocks) stream.push(b[i]);
  for (let i = 0; i < v.ec; i++) for (const e of ecs) stream.push(e[i]);

  // Parti fisse.
  const m = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (r: number, c: number, on: boolean): void => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    m[r][c] = on;
    fixed[r][c] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [r0, c0] of [[3, 3], [3, size - 4], [size - 4, 3]]) {
    for (let r = -4; r <= 4; r++) {
      for (let c = -4; c <= 4; c++) {
        const d = Math.max(Math.abs(r), Math.abs(c));
        set(r0 + r, c0 + c, d !== 2 && d !== 4);
      }
    }
  }
  if (vi > 0) {
    const p = size - 7;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(p + r, p + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  const format = (mask: number): void => {
    // Livello M = 00.
    let rem = mask;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412;
    const bit = (i: number): boolean => ((f >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(i));
    set(7, 8, bit(6));
    set(8, 8, bit(7));
    set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, size - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(size - 15 + i, 8, bit(i));
    set(size - 8, 8, true);
  };
  format(0);

  // Dati a zig-zag dal basso a destra.
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const up = ((right + 1) & 2) === 0;
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) {
        if (fixed[r][c]) continue;
        m[r][c] = k < stream.length * 8 && ((stream[k >> 3] >> (7 - (k & 7))) & 1) === 1;
        k++;
      }
    }
  }

  // Sceglie la maschera con meno zone uniformi.
  let best = m;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    format(mask);
    const t = m.map((row, r) => row.map((on, c) => (fixed[r][c] ? on : on !== MASKS[mask](r, c))));
    const score = penalty(t);
    if (score < bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

function penalty(t: boolean[][]): number {
  const n = t.length;
  let score = 0;
  for (let a = 0; a < n; a++) {
    for (const at of [(b: number) => t[a][b], (b: number) => t[b][a]]) {
      let run = 1;
      for (let b = 1; b <= n; b++) {
        if (b < n && at(b) === at(b - 1)) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
    }
  }
  for (let r = 1; r < n; r++) {
    for (let c = 1; c < n; c++) {
      if (t[r][c] === t[r - 1][c] && t[r][c] === t[r][c - 1] && t[r][c] === t[r - 1][c - 1]) score += 3;
    }
  }
  return score;
}

/** Disegna il QR su un canvas, con il margine richiesto. */
export function drawQr(canvas: HTMLCanvasElement, text: string): void {
  const m = qrMatrix(text);
  const px = 6;
  const quiet = 4;
  canvas.width = canvas.height = (m.length + quiet * 2) * px;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  m.forEach((row, r) => row.forEach((on, c) => {
    if (on) g.fillRect((c + quiet) * px, (r + quiet) * px, px, px);
  }));
}

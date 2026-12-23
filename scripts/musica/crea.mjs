// Compone e suona la colonna sonora: `node scripts/musica/crea.mjs` (richiede ffmpeg).
// Scrive src/assets/musica/calma.mp3 e tesa.mp3. Stile: spia comica in fattoria.
// I due temi hanno lo stesso tempo e tonalità (La minore), e uno dura il doppio dell'altro:
// nel gioco girano insieme e si danno il cambio (src/audio/music.ts).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SR = 44100;
const BEAT = 60 / 96;
const BAR = 4 * BEAT;
/** Come LOOP_PAD in src/audio/music.ts: brano in più ai due capi del file. */
const PAD = 0.5;

let seed = 7;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 31 - 1;
};
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** Corda pizzicata (Karplus-Strong). `bright` e `ring` da 0 a 1. */
function pluck(midi, dur, bright, ring) {
  const f = hz(midi);
  const out = new Float32Array(Math.floor(dur * SR));
  const period = SR / f - 0.5;
  const n = Math.floor(period);
  const frac = period - n;
  const line = new Float32Array(n + 2);
  let lp = 0;
  for (let i = 0; i < line.length; i++) {
    lp += (rnd() - lp) * bright;
    line[i] = lp;
  }
  // Punto in cui si pizzica: toglie qualche armonico.
  const pick = Math.max(1, Math.floor(n * 0.18));
  const src = line.map((v, i) => v - line[(i + pick) % line.length] * 0.7);
  line.set(src);
  const keep = 0.001 ** (1 / (f * ring));
  let p = 0;
  let prev = 0;
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const len = line.length;
    const a = line[(p - n + len * 2) % len];
    const b = line[(p - n - 1 + len * 2) % len];
    const d = a + (b - a) * frac;
    const v = (d + prev) * 0.5 * keep;
    prev = d;
    line[p] = v;
    p = (p + 1) % len;
    out[i] = v * Math.min(1, (out.length - i) / (0.02 * SR));
    peak = Math.max(peak, Math.abs(v));
  }
  return out.map((v) => v / (peak || 1));
}

/** Contrabbasso: corda scura più il corpo dello strumento. */
function bass(midi, dur) {
  const s = pluck(midi, dur, 0.22, 1.6);
  const f = hz(midi);
  return s.map((v, i) => {
    const t = i / SR;
    return v * 0.75 + Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 5) * 0.5 * Math.min(1, t / 0.006);
  });
}

/** Banjo smorzato: brillante e corto, con la pelle che risuona. */
function banjo(midi, dur) {
  const s = pluck(midi, dur, 0.75, 0.55);
  return s.map((v, i) => {
    const t = i / SR;
    return v * Math.exp(-t * 4) + Math.sin(2 * Math.PI * 520 * t) * Math.exp(-t * 60) * 0.25;
  });
}

const pizz = (midi, dur) => pluck(midi, dur, 0.4, 0.7).map((v, i) => v * Math.exp((-i / SR) * 5));

/** Clarinetto: soprattutto armonici dispari, un filo di fiato e di vibrato. */
function clarinet(midi, dur) {
  const f = hz(midi);
  const out = new Float32Array(Math.floor((dur + 0.08) * SR));
  const parts = [[1, 1], [2, 0.05], [3, 0.42], [4, 0.04], [5, 0.2], [7, 0.1], [9, 0.05]];
  let phase = 0;
  let breath = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, t / 0.3) - 0.02 * Math.exp(-t * 45);
    phase += (2 * Math.PI * f * vib) / SR;
    const env = Math.min(1, t / 0.03) * Math.min(1, Math.max(0, (dur + 0.08 - t) / 0.08)) * (0.75 + 0.25 * Math.exp(-t * 4));
    let v = 0;
    for (const [k, a] of parts) v += Math.sin(phase * k) * a * (k > 2 ? env : 1);
    breath += (rnd() - breath) * 0.3;
    out[i] = (v * 0.6 + breath * 0.04) * env;
  }
  return out;
}

/** Rumore filtrato con un passa-banda a due poli. */
function hiss(freq, q, dur, env) {
  const out = new Float32Array(Math.floor(dur * SR));
  let low = 0;
  let band = 0;
  const f = 2 * Math.sin((Math.PI * freq) / SR);
  for (let i = 0; i < out.length; i++) {
    low += f * band;
    band += f * (rnd() - low - band / q);
    out[i] = band * env(i / SR);
  }
  return out;
}
/** Schiocco di dita: due contatti vicinissimi e una coda secca. */
const snap = () => hiss(2300, 4, 0.12, (t) => Math.exp(-t * 60) + (t > 0.012 ? 0.8 * Math.exp(-(t - 0.012) * 75) : 0));
/** Spazzola sul rullante. */
const brush = () => hiss(5200, 0.8, 0.16, (t) => Math.min(1, t / 0.012) * Math.exp(-t * 26));
function bongo(freq) {
  const out = new Float32Array(Math.floor(0.25 * SR));
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * freq * (1 + 0.35 * Math.exp(-t * 50))) / SR;
    out[i] = Math.sin(ph) * Math.exp(-t * 18) + rnd() * 0.3 * Math.exp(-t * 200);
  }
  return out;
}

/** Nastro ad anello: ciò che esce dalla fine rientra dall'inizio, così il giro è senza giunture. */
class Tape {
  constructor(bars, swing) {
    this.swing = swing;
    this.dry = new Float32Array(Math.round(bars * BAR * SR));
    this.room = new Float32Array(this.dry.length);
  }
  /** `beat` conta dall'inizio del brano; gli ottavi in levare si spostano con lo swing. */
  add(beat, sound, gain, wet = 0.15) {
    const whole = Math.floor(beat);
    const part = beat - whole;
    const late = part === 0.5 ? this.swing : part;
    const human = this.swing > 0.5 ? rnd() * 0.004 : 0;
    const len = this.dry.length;
    const at = Math.round(((whole + late) * BEAT + human) * SR) + len;
    const g = gain * (1 + rnd() * 0.08);
    for (let i = 0; i < sound.length; i++) {
      const k = (at + i) % len;
      this.dry[k] += sound[i] * g;
      this.room[k] += sound[i] * g * wet;
    }
  }
  /** Aggiunge una piccola stanza; due giri, perché la coda della fine arrivi all'inizio. */
  mix() {
    const n = this.dry.length;
    const out = Float32Array.from(this.dry);
    for (const [ms, fb] of [[29.7, 0.72], [37.1, 0.7], [41.1, 0.68], [43.7, 0.66]]) {
      const d = Math.round((ms / 1000) * SR);
      const line = new Float32Array(d);
      let lp = 0;
      for (let i = 0; i < n * 2; i++) {
        const v = line[i % d];
        lp += (v - lp) * 0.45;
        line[i % d] = this.room[i % n] + lp * fb;
        if (i >= n) out[i - n] += v * 0.5;
      }
    }
    return out;
  }
}

// Accordi: fondamentale del basso e note del banjo.
const CHORDS = {
  Am: [33, [57, 60, 64, 69]],
  Dm: [38, [57, 62, 65, 69]],
  F: [29, [57, 60, 65, 69]],
  E7: [28, [56, 62, 64, 68]],
  B0: [35, [57, 59, 62, 65]],
  Bb: [34, [58, 62, 65, 70]],
};

/** Melodia: [quarto, nota, durata in quarti] a partire da una battuta. */
const sing = (tape, voice, bar, notes, gain, wet) => {
  for (const [b, m, d] of notes) tape.add(bar * 4 + b, voice(m, d * BEAT), gain, wet);
};

function calm() {
  const t = new Tape(24, 0.64);
  const song = 'Am Am Dm Am F E7 Am E7 Dm Dm Am Am B0 E7 Am E7 Am Am Dm Am F E7 Am E7'.split(' ');
  song.forEach((name, bar) => {
    const b = bar * 4;
    const [root, tones] = CHORDS[name];
    const next = CHORDS[song[(bar + 1) % song.length]][0];
    // Basso in punta di piedi: due passi, una pausa, e un semitono sotto l'accordo che arriva.
    t.add(b, bass(root + 12, 0.75), 0.62);
    if (bar % 2 === 0) t.add(b + 1.5, bass(root + 19 - (name === 'B0' ? 1 : 0), 0.4), 0.42);
    else t.add(b + 1, bass(root + 12, 0.3), 0.36);
    t.add(b + 2, bass(root + 19 - (name === 'B0' ? 1 : 0), 0.6), 0.52);
    if (bar % 2 === 1) t.add(b + 3, bass(root + 15 + (name === 'E7' ? 1 : 0), 0.4), 0.42);
    t.add(b + 3.5, bass(next + 11, 0.3), 0.4);
    t.add(b + 1, snap(), 0.55, 0.3);
    t.add(b + 3, snap(), 0.6, 0.3);
    for (const [k, g] of [[0, 0.05], [1, 0.09], [1.5, 0.05], [2, 0.05], [3, 0.09], [3.5, 0.06]]) t.add(b + k, brush(), g);
    // Banjo rado, in levare.
    const roll = bar % 4 === 3 ? [[0.5, 0], [1.5, 2], [2, 1], [2.5, 2], [3, 3]] : [[0.5, 1], [2.5, 2]];
    for (const [k, i] of roll) t.add(b + k, banjo(tones[i], 0.5), 0.2, 0.2);
  });
  const ask = [[1.5, 69, 0.35], [2, 72, 0.4], [2.5, 71, 0.3], [3, 72, 0.4], [3.5, 76, 1.1], [5, 75, 0.4], [5.5, 76, 0.35], [6, 72, 0.5], [7, 69, 0.6]];
  const answer = [[0.5, 76, 0.3], [1, 74, 0.4], [1.5, 72, 0.3], [2, 71, 0.4], [2.5, 69, 0.3], [3, 68, 0.8], [4.5, 71, 0.3], [5, 74, 0.5], [6, 72, 0.3], [6.5, 71, 0.8]];
  sing(t, clarinet, 2, ask, 0.17, 0.3);
  sing(t, clarinet, 6, answer, 0.16, 0.3);
  // Parte centrale: note lunghe, e il pizzicato che risponde.
  sing(t, clarinet, 8, [[0, 69, 1.4], [2, 74, 0.4], [2.5, 72, 0.3], [3, 69, 0.8], [8, 64, 1.4], [10, 69, 0.4], [10.5, 68, 0.3], [11, 64, 0.8]], 0.15, 0.3);
  sing(t, pizz, 9, [[0.5, 77, 0.5], [1.5, 74, 0.5], [2, 69, 0.5], [8.5, 76, 0.5], [9.5, 72, 0.5], [10, 69, 0.5]], 0.26, 0.3);
  sing(t, clarinet, 12, [[0.5, 71, 0.3], [1, 74, 0.4], [1.5, 77, 1.2], [4, 76, 0.4], [5, 74, 0.4], [6, 71, 0.9], [8, 69, 0.6]], 0.16, 0.3);
  // Ripresa: la domanda passa al pizzicato, il clarinetto risponde più in basso.
  sing(t, pizz, 18, ask.map(([b, m, d]) => [b, m + 12, d]), 0.24, 0.3);
  sing(t, clarinet, 21, [[0.5, 64, 0.3], [1, 68, 0.4], [1.5, 71, 0.3], [2, 74, 0.9], [4, 72, 0.4], [5, 71, 0.4], [6, 69, 0.8]], 0.16, 0.3);
  return t.mix();
}

function tense() {
  const t = new Tape(12, 0.5);
  const song = 'Am Am F E7 Am Am Dm E7 Bb Am F E7'.split(' ');
  song.forEach((name, bar) => {
    const b = bar * 4;
    const [root, tones] = CHORDS[name];
    // Basso di corsa, con la quarta aumentata che morde.
    [0, 0, 7, 0, 6, 7, 0, bar % 2 ? 11 : 10].forEach((s, i) => t.add(b + i / 2, bass(root + 12 + s, 0.28), i % 2 ? 0.42 : 0.56));
    // Rullata di banjo a gruppi di 3-3-2.
    for (let i = 0; i < 16; i++) {
      const hit = i % 8 === 0 || i % 8 === 3 || i % 8 === 6;
      t.add(b + i / 4, banjo(tones[hit ? 3 : i % 3], 0.22), hit ? 0.22 : 0.11, 0.12);
      t.add(b + i / 4, brush(), i % 4 === 2 ? 0.2 : 0.07);
    }
    for (const [k, f, g] of [[0, 210, 0.2], [0.75, 300, 0.14], [1.5, 210, 0.16], [2.5, 300, 0.14], [3, 210, 0.18], [3.5, 300, 0.16], [3.75, 300, 0.1]]) t.add(b + k, bongo(f), g);
    t.add(b + 1, snap(), 0.4, 0.3);
    t.add(b + 3, snap(), 0.45, 0.3);
    // Strappi di pizzicato in levare.
    if (bar % 2 === 0) for (const k of [1.5, 3.25]) for (const n of tones.slice(1)) t.add(b + k, pizz(n + 12, 0.3), 0.13, 0.35);
  });
  sing(t, clarinet, 1, [[0, 76, 0.2], [0.5, 75, 0.2], [1, 76, 0.2], [1.5, 72, 0.5], [2.5, 69, 0.3]], 0.17, 0.3);
  sing(t, clarinet, 3, [[0, 68, 0.2], [0.5, 71, 0.2], [1, 74, 0.2], [1.5, 77, 0.3], [2, 76, 1.2]], 0.17, 0.3);
  sing(t, clarinet, 5, [[0, 81, 0.2], [0.5, 80, 0.2], [1, 81, 0.2], [1.5, 76, 0.5], [2.5, 72, 0.3], [4, 74, 0.3], [5, 77, 0.3], [6, 76, 0.2], [6.5, 74, 0.6]], 0.16, 0.3);
  sing(t, clarinet, 8, [[0, 70, 0.4], [1, 74, 0.4], [2, 77, 1], [4, 76, 0.4], [5, 72, 0.4], [6, 69, 1], [8, 72, 0.4], [9, 69, 0.4], [10, 77, 1], [12, 76, 0.3], [12.5, 74, 0.3], [13, 71, 0.3], [13.5, 68, 0.3], [14, 64, 0.8]], 0.16, 0.3);
  return t.mix();
}

const dir = mkdtempSync(join(tmpdir(), 'musica-'));
function save(name, loop) {
  const pad = Math.round(PAD * SR);
  const n = loop.length;
  const raw = Float32Array.from({ length: n + pad * 2 }, (_, i) => Math.tanh(loop[(i - pad + n) % n] * 0.9));
  const pcm = join(dir, `${name}.f32`);
  writeFileSync(pcm, Buffer.from(raw.buffer));
  const input = ['-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', pcm];
  // Volume uguale per i due temi, con un solo guadagno per tutto il brano: la giuntura resta perfetta.
  const log = execFileSync('sh', ['-c', 'ffmpeg -hide_banner "$@" -af ebur128 -f null - 2>&1', 'sh', ...input]).toString();
  const lufs = Number(log.match(/I:\s+(-?[\d.]+) LUFS/g).pop().match(/-?[\d.]+/)[0]);
  const out = new URL(`../../src/assets/musica/${name}.mp3`, import.meta.url).pathname;
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...input, '-af', `volume=${-20 - lufs}dB`, '-c:a', 'libmp3lame', '-b:a', '80k', out]);
  console.log(`${name}: ${(n / SR).toFixed(1)} s, da ${lufs} a -20 LUFS`);
}
save('calma', calm());
save('tesa', tense());
rmSync(dir, { recursive: true });

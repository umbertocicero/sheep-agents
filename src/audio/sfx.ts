import { DANCE_BEATS } from '../sim/dance';
import type { PropKind } from '../sim/world';
import { BARK_BEATS } from '../sim/dog';
import { BARK_URLS } from './barks';
import { BLEAT_URLS } from './bleats';

/** Melodia del balletto: due note per battuta (semitoni dal La3), e il basso. */
const DANCE_TUNE = [0, 7, 3, 7, 5, 8, 12, 8, 10, 7, 12, 15, 14, 10, 12, 12];
const DANCE_BASS = [0, 0, 5, 5, 3, 3, -2, 0];

/** Porta le registrazioni al volume del vecchio belato procedurale. */
const BLEAT_GAIN = 0.35;
/** L'abbaio si deve sentire da tutto il pascolo. */
const BARK_GAIN = 0.75;

/**
 * Suoni procedurali (Web Audio API), tranne belati e abbaio che sono registrazioni vere.
 * Ogni suono è spazializzato in modo semplice rispetto al giocatore.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;
  private ambient: AudioBufferSourceNode | null = null;
  private volume = 0.8;
  private listener = { x: 0, z: 0, yaw: 0 };
  private nextBird = 0;
  /** Ultima battuta suonata per ogni pecora che balla. */
  private readonly beats = new Map<number, number>();
  /** Belati registrati; null finché non sono pronti o se non si caricano. */
  private readonly bleats: (AudioBuffer | null)[] = BLEAT_URLS.map(() => null);
  private readonly barks: (AudioBuffer | null)[] = BARK_URLS.map(() => null);
  /** «Bau» in corso o in arrivo: si zittiscono se il cane muore. */
  private barking: AudioScheduledSourceNode[] = [];

  /** Da chiamare in un gestore di tocco/click (sblocco audio su iOS). */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      this.noise = this.makeNoise(2, false);
      this.brown = this.makeNoise(4, true);
      const b = this.ctx.createBuffer(1, 1, 22050);
      const s = this.ctx.createBufferSource();
      s.buffer = b;
      s.connect(this.ctx.destination);
      s.start(0);
      this.load(this.ctx, BLEAT_URLS, this.bleats);
      this.load(this.ctx, BARK_URLS, this.barks);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private load(ctx: AudioContext, urls: readonly string[], into: (AudioBuffer | null)[]): void {
    urls.forEach(async (url, i) => {
      try {
        const res = await fetch(url);
        if (res.ok) into[i] = await ctx.decodeAudioData(await res.arrayBuffer());
      } catch {
        // Resta il verso procedurale.
      }
    });
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setListener(x: number, z: number, yaw: number): void {
    this.listener.x = x;
    this.listener.z = z;
    this.listener.yaw = yaw;
  }

  private makeNoise(seconds: number, brown: boolean): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    return buf;
  }

  /** Nodo d'uscita spazializzato: volume per distanza e panning stereo. */
  private out(x: number | null, z: number | null, gain: number, ref = 8): GainNode | null {
    if (!this.ctx || !this.master) return null;
    const g = this.ctx.createGain();
    let vol = gain;
    let pan = 0;
    if (x !== null && z !== null) {
      const dx = x - this.listener.x;
      const dz = z - this.listener.z;
      const d = Math.hypot(dx, dz);
      vol *= ref / Math.max(ref, d);
      if (d > 0.5) {
        // destra = (-cos yaw, sin yaw)
        const rx = -Math.cos(this.listener.yaw);
        const rz = Math.sin(this.listener.yaw);
        pan = Math.max(-1, Math.min(1, ((dx * rx + dz * rz) / d) * 0.8));
      }
    }
    g.gain.value = vol;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p).connect(this.master);
    } else g.connect(this.master);
    return g;
  }

  private noiseSrc(buf: AudioBuffer | null = this.noise): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    return s;
  }

  /** `voice`: quale belato registrato usa questa pecora (vedi `bleatVoices`). */
  bleat(x: number, z: number, id: number, voice: number): void {
    const buf = this.bleats[voice];
    if (!buf) {
      this.synthBleat(x, z, id * 7 + 3);
      return;
    }
    const out = this.out(x, z, BLEAT_GAIN, 6);
    if (!out) return;
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    src.connect(out);
    src.start();
  }

  /** Riserva se la registrazione non è disponibile. */
  private synthBleat(x: number, z: number, voice: number): void {
    const out = this.out(x, z, 0.35, 6);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const dur = 0.55 + (voice % 7) * 0.04;
    const f0 = 330 + (voice % 11) * 22 + Math.random() * 30;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(f0 * 1.08, t);
    osc.frequency.linearRampToValueAtTime(f0, t + 0.08);
    osc.frequency.linearRampToValueAtTime(f0 * 0.92, t + dur);
    // "Beeee-eh-eh": tremolo
    const trem = ctx.createOscillator();
    trem.frequency.value = 9 + (voice % 5);
    const tremG = ctx.createGain();
    tremG.gain.value = 0.45;
    const amp = ctx.createGain();
    amp.gain.value = 0.55;
    trem.connect(tremG).connect(amp.gain);
    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.value = 900 + (voice % 4) * 80;
    f1.Q.value = 2.5;
    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.value = 2300;
    f2.Q.value = 3;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + 0.05);
    env.gain.setValueAtTime(1, t + dur * 0.7);
    env.gain.linearRampToValueAtTime(0, t + dur);
    osc.connect(amp);
    amp.connect(f1).connect(env);
    amp.connect(f2).connect(env);
    env.connect(out);
    osc.start(t);
    trem.start(t);
    osc.stop(t + dur + 0.05);
    trem.stop(t + dur + 0.05);
  }

  /** Tre «bau», mai due uguali di fila. */
  bark(x: number, z: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.hush();
    const ready = this.barks.filter((b) => b !== null);
    if (!ready.length) {
      this.synthBark(ctx, x, z);
      return;
    }
    const first = Math.floor(Math.random() * ready.length);
    BARK_BEATS.forEach((at, i) => {
      const out = this.out(x, z, BARK_GAIN, 14);
      if (!out) return;
      const src = ctx.createBufferSource();
      src.buffer = ready[(first + i) % ready.length];
      src.playbackRate.value = 0.97 + Math.random() * 0.06;
      src.connect(out);
      src.start(ctx.currentTime + at);
      this.barking.push(src);
    });
  }

  /** Il cane tace di colpo, anche a metà abbaio. */
  hush(): void {
    for (const s of this.barking) s.stop();
    this.barking = [];
  }

  /** Riserva se le registrazioni non sono disponibili. */
  private synthBark(ctx: AudioContext, x: number, z: number): void {
    for (const at of BARK_BEATS) {
      const out = this.out(x, z, 1.2, 30);
      if (!out) return;
      const t = ctx.currentTime + at;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(520, t);
      osc.frequency.exponentialRampToValueAtTime(180, t + 0.14);
      const n = this.noiseSrc();
      const nf = ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.frequency.value = 900;
      const ng = ctx.createGain();
      ng.gain.value = 0.4;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1400;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.5, t + 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(lp);
      n.connect(nf).connect(ng).connect(lp);
      lp.connect(env).connect(out);
      osc.start(t);
      n.start(t);
      osc.stop(t + 0.2);
      n.stop(t + 0.2);
      this.barking.push(osc, n);
    }
  }

  thunder(): void {
    const out = this.out(null, null, 1.3);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const crack = this.noiseSrc();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1500;
    const ce = ctx.createGain();
    ce.gain.setValueAtTime(0.5, t);
    ce.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    crack.connect(hp).connect(ce).connect(out);
    crack.start(t);
    crack.stop(t + 0.4);
    const rumble = this.noiseSrc(this.brown);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + 3.5);
    const re = ctx.createGain();
    re.gain.setValueAtTime(0, t);
    re.gain.linearRampToValueAtTime(1.6, t + 0.15);
    for (let k = 1; k < 8; k++) re.gain.linearRampToValueAtTime(0.6 + Math.random() * 1.0, t + k * 0.35);
    re.gain.exponentialRampToValueAtTime(0.001, t + 4);
    rumble.connect(lp).connect(re).connect(out);
    rumble.start(t);
    rumble.stop(t + 4.1);
  }

  /** Schianto secco di un fulmine vicino; il brontolio lo fa `thunder`. */
  lightning(x: number, z: number): void {
    const out = this.out(x, z, 0.9, 10);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const crack = this.noiseSrc();
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(7000, t);
    bp.frequency.exponentialRampToValueAtTime(250, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.15, t + 0.09);
    g.gain.linearRampToValueAtTime(0.5, t + 0.13);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    crack.connect(bp).connect(g).connect(out);
    crack.start(t);
    crack.stop(t + 0.75);
  }

  bucket(x: number, z: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const hits = [0, 0.32, 0.52, 0.66, 0.76];
    hits.forEach((h, i) => {
      const out = this.out(x, z, 0.9 * Math.pow(0.65, i), 20);
      if (!out) return;
      const t = ctx.currentTime + h;
      for (const f of [523, 1130, 1786, 2471, 3100]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * (1 + Math.random() * 0.01);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.18, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.9 - i * 0.12);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + 1);
      }
      const n = this.noiseSrc();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 3000;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.4, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      n.connect(bp).connect(ng).connect(out);
      n.start(t);
      n.stop(t + 0.08);
    });
  }

  gateSlam(x: number, z: number): void {
    const out = this.out(x, z, 1.4, 30);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.45);
    for (let i = 0; i < 4; i++) {
      const tt = t + i * 0.07 + (i ? 0.05 : 0);
      const n = this.noiseSrc();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = i === 0 ? 1200 : 2600;
      bp.Q.value = 2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(i === 0 ? 1 : 0.3 / i, tt);
      ng.gain.exponentialRampToValueAtTime(0.001, tt + 0.09);
      n.connect(bp).connect(ng).connect(out);
      n.start(tt);
      n.stop(tt + 0.1);
    }
  }

  shot(x: number, z: number): void {
    const out = this.out(x, z, 1.6, 25);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const n = this.noiseSrc();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(6000, t);
    lp.frequency.exponentialRampToValueAtTime(300, t + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(1.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    n.connect(lp).connect(g).connect(out);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    const og = ctx.createGain();
    og.gain.setValueAtTime(1, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(og).connect(out);
    // eco tra le montagne
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.45;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    g.connect(delay).connect(fb).connect(out);
    n.start(t);
    n.stop(t + 0.6);
    o.start(t);
    o.stop(t + 0.3);
  }

  /** Stacco: soffio breve e leggero. */
  jump(x: number, z: number): void {
    this.whoosh(x, z, 0.16, 500, 1600, 0.16);
  }

  /** Atterraggio: tonfo sordo, più lungo e frusciante se la pecora rotola. */
  land(x: number, z: number, roll: boolean): void {
    const out = this.out(x, z, 0.4, 5);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.16);
    if (roll) this.whoosh(x, z, 0.2, 900, 250, 0.45);
  }

  /** Musica di chi balla: a ogni battuta nuova suona la sua, così se il balletto si interrompe tace anche lei. */
  dances(sheep: readonly { id: number; x: number; z: number; dance: number; alive: boolean }[]): void {
    for (const s of sheep) {
      if (!s.alive || s.dance <= 0) {
        this.beats.delete(s.id);
        continue;
      }
      const beat = Math.min(DANCE_BEATS - 1, Math.floor(s.dance * DANCE_BEATS));
      if (this.beats.get(s.id) === beat) continue;
      this.beats.set(s.id, beat);
      this.danceBeat(s.x, s.z, beat);
    }
  }

  private danceBeat(x: number, z: number, beat: number): void {
    const out = this.out(x, z, 0.5, 8);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const note = (type: OscillatorType, freq: number, at: number, gain: number, dur: number, to = freq): void => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq, at);
      o.frequency.exponentialRampToValueAtTime(to, at + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + dur);
      o.connect(g).connect(out);
      o.start(at);
      o.stop(at + dur + 0.02);
    };
    const pitch = (semi: number): number => 220 * Math.pow(2, semi / 12);
    note('sine', 140, t, 0.9, 0.16, 45);
    note('triangle', pitch(DANCE_BASS[beat] - 12), t, 0.5, 0.3);
    for (let i = 0; i < 2; i++) note('square', pitch(DANCE_TUNE[beat * 2 + i] + 12), t + i * 0.2, 0.14, 0.18);
    this.knock(out, t + 0.2, 6000, 0.35, 0.05);
  }

  /** Schianto di un oggetto colpito; più lungo e pesante se va distrutto. */
  smash(x: number, z: number, kind: PropKind, gone: boolean): void {
    const out = this.out(x, z, gone ? 1 : 0.6, 18);
    if (!out) return;
    const t = this.ctx!.currentTime + 0.03;
    if (kind === 'tractor') {
      for (const f of [310, 740, 1290, 2110]) this.ring(out, t, f * (0.95 + Math.random() * 0.1), 0.2, gone ? 0.7 : 0.3);
      if (gone) for (let i = 1; i < 5; i++) this.ring(out, t + i * 0.13 + Math.random() * 0.05, 400 + Math.random() * 1500, 0.12, 0.35);
      this.knock(out, t, 900, 0.8, gone ? 0.5 : 0.15);
    } else if (kind === 'bale') {
      this.knock(out, t, 420, 1.1, gone ? 0.5 : 0.22, 0.6);
    } else {
      // Legno: una serie di schiocchi secchi.
      const n = gone ? 6 : 2;
      for (let i = 0; i < n; i++) this.knock(out, t + i * 0.045 + Math.random() * 0.03, 700 + Math.random() * 1500, 1 / (1 + i * 0.4), 0.07, 3);
      if (kind === 'trailer') this.knock(out, t, 420, 0.8, 0.4, 0.6);
    }
    if (kind === 'tree') {
      // Scricchiola mentre cade, poi il tonfo.
      for (let i = 0; i < (gone ? 7 : 3); i++) this.knock(out, t + 0.2 + i * 0.11 + Math.random() * 0.05, 300 + Math.random() * 500, 0.35, 0.06, 5);
    }
    if (gone && kind !== 'fence' && kind !== 'gate') this.knock(out, t + (kind === 'tree' ? 1.3 : 0.08), 110, 2.2, 0.45, 0.7);
  }

  /** Colpo di rumore filtrato attorno a `freq`. */
  private knock(out: AudioNode, t: number, freq: number, gain: number, dur: number, q = 1): void {
    const ctx = this.ctx!;
    const n = this.noiseSrc();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(bp).connect(g).connect(out);
    n.start(t, Math.random() * 1.5);
    n.stop(t + dur + 0.02);
  }

  /** Lamiera che risuona. */
  private ring(out: AudioNode, t: number, freq: number, gain: number, dur: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private whoosh(x: number, z: number, gain: number, from: number, to: number, dur: number): void {
    const out = this.out(x, z, gain, 5);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const n = this.noiseSrc();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(from, t);
    bp.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.7, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(bp).connect(g).connect(out);
    n.start(t);
    n.stop(t + dur + 0.02);
  }

  draw(x: number, z: number): void {
    const out = this.out(x, z, 0.5, 6);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const n = this.noiseSrc();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 4;
    bp.frequency.setValueAtTime(800, t);
    bp.frequency.exponentialRampToValueAtTime(5000, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    n.connect(bp).connect(g).connect(out);
    n.start(t);
    n.stop(t + 0.32);
    this.click(t + 0.45, out);
  }

  private click(t: number, out: AudioNode): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = 2400;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.04);
  }

  /** Eliminazione comica: "puff" di lana + "boing". */
  poof(x: number, z: number): void {
    const out = this.out(x, z, 1.0, 12);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime + 0.05;
    const n = this.noiseSrc();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2500, t);
    lp.frequency.exponentialRampToValueAtTime(200, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.8, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    n.connect(lp).connect(g).connect(out);
    n.start(t);
    n.stop(t + 0.6);
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(220, t + 0.1);
    o.frequency.exponentialRampToValueAtTime(660, t + 0.35);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 18;
    const lg = ctx.createGain();
    lg.gain.value = 40;
    lfo.connect(lg).connect(o.frequency);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(0.35, t + 0.12);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(og).connect(out);
    o.start(t);
    lfo.start(t);
    o.stop(t + 0.65);
    lfo.stop(t + 0.65);
  }

  ui(): void {
    const out = this.out(null, null, 0.25);
    if (!out) return;
    this.click(this.ctx!.currentTime, out);
  }

  /** Conto alla rovescia: un rintocco a numero, più acuto e lungo al via. */
  count(go: boolean): void {
    const out = this.out(null, null, 0.5);
    if (!out) return;
    const t = this.ctx!.currentTime;
    if (go) for (const f of [784, 988, 1175]) this.ring(out, t, f, 0.3, 0.8);
    else this.ring(out, t, 523, 0.6, 0.3);
  }

  /** Sottofondo: vento leggero + qualche uccellino. */
  startAmbient(): void {
    if (!this.ctx || this.ambient) return;
    const ctx = this.ctx;
    const src = this.noiseSrc(this.brown);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const g = ctx.createGain();
    g.gain.value = 0.06;
    src.connect(lp).connect(g).connect(this.master!);
    src.start();
    this.ambient = src;
  }

  stopAmbient(): void {
    if (this.ambient) {
      this.ambient.stop();
      this.ambient = null;
    }
  }

  tick(now: number): void {
    if (!this.ctx || !this.ambient) return;
    if (now < this.nextBird) return;
    this.nextBird = now + 4 + Math.random() * 9;
    const out = this.out(null, null, 0.05);
    if (!out) return;
    const t = this.ctx.currentTime;
    const base = 2500 + Math.random() * 1500;
    for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) {
      const o = this.ctx.createOscillator();
      const tt = t + i * 0.13;
      o.frequency.setValueAtTime(base, tt);
      o.frequency.exponentialRampToValueAtTime(base * 1.4, tt + 0.07);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, tt);
      g.gain.exponentialRampToValueAtTime(0.5, tt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, tt + 0.1);
      o.connect(g).connect(out);
      o.start(tt);
      o.stop(tt + 0.12);
    }
  }
}

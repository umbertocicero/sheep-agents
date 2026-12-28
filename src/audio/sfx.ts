import { DANCE_BEATS } from '../sim/dance';
import type { PropKind } from '../sim/world';
import { BARK_BEATS } from '../sim/dog';
import { BARK_URLS } from './barks';
import { BLEAT_URLS } from './bleats';
import { Music } from './music';
import { Spatial } from './spatial';
import { Footsteps, type Walker } from './steps';

/** Melodia del balletto: due note per battuta (semitoni dal La3), e il basso. */
const DANCE_TUNE = [0, 7, 3, 7, 5, 8, 12, 8, 10, 7, 12, 15, 14, 10, 12, 12];
const DANCE_BASS = [0, 0, 5, 5, 3, 3, -2, 0];

/** Porta le registrazioni al volume del vecchio belato procedurale. */
const BLEAT_GAIN = 0.35;
/** L'abbaio si deve sentire da tutto il pascolo. */
const BARK_GAIN = 0.75;
/** Passi sull'erba: sotto belati e spari. I propri sono appena accennati, o coprirebbero quelli altrui. */
const STEP_WALK = 0.14;
const STEP_RUN = 0.16;
const STEP_OWN = 0.5;
const STEP_SECONDS = 0.13;
const RAIN_GAIN = 0.022;
/** Brontolio del vulcano: sotto passi e belati, che servono per giocare. */
const RUMBLE_GAIN = 0.16;
/** Posti in 3D per i passi: gli altri restano a spari, belati e abbai. */
const STEP_ROOM = 8;
/** Entro questa distanza la musica si fa da parte per quella di chi balla. */
const DANCE_DUCK = 20;

/**
 * Suoni procedurali (Web Audio API), tranne belati e abbaio che sono registrazioni vere e la colonna sonora (`music`).
 * Ogni suono che nasce in un punto arriva da lì (`spatial.ts`); musica, vento e pulsanti stanno al centro.
 */
export class Sfx {
  readonly music = new Music();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;
  private ambient: AudioBufferSourceNode | null = null;
  private shower: { src: AudioBufferSourceNode; gain: GainNode; level: number } | null = null;
  private lava: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private volume = 0.8;
  private readonly listener = { x: 0, z: 0 };
  private spatial: Spatial | null = null;
  private nextBird = 0;
  private readonly footsteps = new Footsteps();
  private hooves: AudioBuffer[] = [];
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
      this.spatial = new Spatial(this.ctx, this.master);
      this.hooves = Array.from({ length: 5 }, () => this.makeStep());
      this.noise = this.makeNoise(2, false);
      this.brown = this.makeNoise(4, true);
      const b = this.ctx.createBuffer(1, 1, 22050);
      const s = this.ctx.createBufferSource();
      s.buffer = b;
      s.connect(this.ctx.destination);
      s.start(0);
      this.load(this.ctx, BLEAT_URLS, this.bleats);
      this.load(this.ctx, BARK_URLS, this.barks);
      this.music.attach(this.ctx, this.master);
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
    this.spatial?.listen(x, z, yaw);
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

  /** Una zampata sull'erba: tonfo morbido e un fruscio. Preparata prima, perché ne servono tante. */
  private makeStep(): AudioBuffer {
    const ctx = this.ctx!;
    const rate = ctx.sampleRate;
    const buf = ctx.createBuffer(1, Math.floor(rate * STEP_SECONDS), rate);
    const d = buf.getChannelData(0);
    // Il tonfo sta sui 400-700 Hz: più in basso l'altoparlante di un telefono non lo farebbe sentire.
    const cut = 1 - Math.exp((-2 * Math.PI * (450 + Math.random() * 250)) / rate);
    const low = 1 - Math.exp((-2 * Math.PI * 250) / rate);
    const grass = 1 - Math.exp((-2 * Math.PI * 3500) / rate);
    let thud = 0;
    let soft = 0;
    let deep = 0;
    let rustle = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / rate;
      const w = Math.random() * 2 - 1;
      thud += cut * (w - thud);
      soft += cut * (thud - soft);
      deep += low * (soft - deep);
      rustle += grass * (w - rustle);
      const end = 1 - i / d.length;
      d[i] = ((soft - deep) * 9 * Math.min(1, t / 0.004) * Math.exp(-t / 0.022) + (rustle - thud) * 0.35 * Math.min(1, t / 0.02) * Math.exp(-t / 0.035)) * end;
    }
    return buf;
  }

  /** Passi delle pecore vicine. Da chiamare a ogni fotogramma dopo `setListener`; `dt` 0 a partita ferma. */
  steps(sheep: readonly Walker[], dt: number): void {
    if (!this.ctx || dt <= 0) return;
    for (const s of this.footsteps.tick(sheep, this.listener, dt)) {
      const level = (s.run ? STEP_RUN : STEP_WALK) * (0.8 + Math.random() * 0.4);
      const out = s.own ? this.out(null, null, level * STEP_OWN) : this.out(s.x, s.z, level, 2.5, STEP_SECONDS + 0.1, STEP_ROOM);
      if (!out) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.hooves[Math.floor(Math.random() * this.hooves.length)];
      src.playbackRate.value = 0.9 + Math.random() * 0.25;
      src.connect(out);
      src.start();
    }
  }

  /** Nodo d'uscita: nello spazio se il suono nasce in un punto (vedi `Spatial`), altrimenti al centro. `life`: entro quanto si spegne (s). */
  private out(x: number | null, z: number | null, gain: number, ref = 8, life = 3, room?: number): AudioNode | null {
    if (!this.ctx || !this.master || !this.spatial) return null;
    if (x !== null && z !== null) return this.spatial.open(x, z, gain, ref, life, room);
    const g = this.ctx.createGain();
    g.gain.value = gain * Math.SQRT1_2;
    g.connect(this.master);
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

  /** Tre «bau», mai due uguali di fila; uno solo per un falso allarme. */
  bark(x: number, z: number, barks: number = BARK_BEATS.length): void {
    const beats = BARK_BEATS.slice(0, barks);
    const ctx = this.ctx;
    if (!ctx) return;
    this.hush();
    const ready = this.barks.filter((b) => b !== null);
    if (!ready.length) {
      this.synthBark(ctx, x, z, beats);
      return;
    }
    const first = Math.floor(Math.random() * ready.length);
    beats.forEach((at, i) => {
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
  private synthBark(ctx: AudioContext, x: number, z: number, beats: readonly number[]): void {
    for (const at of beats) {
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

  /**
   * Brontolio lungo, che si sente ovunque. `at`: il punto del fulmine da cui arriva; senza, viene da tutto il cielo.
   * `far`: solo un brontolio lontano, senza lo schianto.
   */
  thunder(at: { x: number; z: number } | null, far = false): void {
    const out = this.out(at?.x ?? null, at?.z ?? null, far ? 0.5 : 1.3, 60, 4.5);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const crack = this.noiseSrc();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1500;
    const ce = ctx.createGain();
    ce.gain.setValueAtTime(far ? 0.001 : 0.5, t);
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
    this.music.alarm();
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

  /** La cima salta: botto profondo da là in fondo e brontolio lungo. */
  eruption(x: number, z: number): void {
    this.music.alarm();
    const out = this.out(x, z, 1.5, 80, 7);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const boom = ctx.createOscillator();
    boom.frequency.setValueAtTime(95, t);
    boom.frequency.exponentialRampToValueAtTime(28, t + 1.4);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.001, t);
    bg.gain.exponentialRampToValueAtTime(1.3, t + 0.04);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
    boom.connect(bg).connect(out);
    boom.start(t);
    boom.stop(t + 1.9);
    const roar = this.noiseSrc(this.brown);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, t);
    lp.frequency.exponentialRampToValueAtTime(140, t + 5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(2.4, t + 0.06);
    for (let k = 1; k < 9; k++) g.gain.linearRampToValueAtTime(0.7 + Math.random() * 1.1, t + k * 0.5);
    g.gain.exponentialRampToValueAtTime(0.001, t + 6.2);
    roar.connect(lp).connect(g).connect(out);
    roar.start(t);
    roar.stop(t + 6.3);
  }

  /** Il vulcano sputa un masso: tonfo lontano. */
  launch(x: number, z: number): void {
    const out = this.out(x, z, 0.5, 80);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const f = 80 + Math.random() * 25;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(32, t + 0.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.55);
  }

  /** Un masso si schianta nel pascolo: colpo sordo e pietre che rotolano. */
  impact(x: number, z: number): void {
    this.music.alarm();
    const out = this.out(x, z, 1.1, 12);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(34, t + 0.35);
    const og = ctx.createGain();
    og.gain.setValueAtTime(1.2, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.55);
    const n = this.noiseSrc();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    n.connect(lp).connect(g).connect(out);
    n.start(t);
    n.stop(t + 0.75);
    for (let k = 0; k < 4; k++) this.knock(out, t + 0.18 + k * 0.11 + Math.random() * 0.06, 700 + Math.random() * 900, 0.35 - k * 0.06, 0.07);
  }

  /** `far`: un colpo sordo in lontananza (falso allarme). La musica non si fa tesa. */
  shot(x: number, z: number, far = false): void {
    if (!far) this.music.alarm();
    const out = this.out(x, z, far ? 0.9 : 1.6, 25);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const n = this.noiseSrc();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(far ? 900 : 6000, t);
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

  /** Il tempo rallenta: un soffio che scende di tono, come un disco frenato. */
  slowdown(): void {
    const out = this.out(null, null, 0.5);
    if (!out) return;
    this.music.duck(0.12, 3);
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 1.1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.3);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 1.35);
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
    if (Math.hypot(x - this.listener.x, z - this.listener.z) < DANCE_DUCK) this.music.duck(0.15, 0.6);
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
    if (gone && kind !== 'fence') this.knock(out, t + (kind === 'tree' ? 1.3 : 0.08), 110, 2.2, 0.45, 0.7);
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
    this.music.calm();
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

  /** Brontolio continuo del vulcano: si può chiamare a ogni fotogramma. */
  rumble(on: boolean): void {
    if (!this.ctx || on === (this.lava !== null)) return;
    const { ctx } = this;
    const t = ctx.currentTime;
    if (this.lava) {
      const { src, gain } = this.lava;
      gain.gain.setTargetAtTime(0, t, 0.4);
      src.stop(t + 2);
      this.lava = null;
      return;
    }
    const src = this.noiseSrc(this.brown);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 130;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.setTargetAtTime(RUMBLE_GAIN, t, 2);
    src.connect(lp).connect(gain).connect(this.master!);
    src.start();
    this.lava = { src, gain };
  }

  /** Scroscio della pioggia, sotto passi e belati che servono a giocare. `level`: quanto piove, da 0 a 1. */
  rain(level: number): void {
    const on = level > 0.02;
    if (this.ctx && on && this.shower && Math.abs(level - this.shower.level) > 0.04) {
      this.shower.level = level;
      this.shower.gain.gain.setTargetAtTime(RAIN_GAIN * level, this.ctx.currentTime, 1.5);
    }
    if (!this.ctx || on === (this.shower !== null)) return;
    const { ctx } = this;
    const t = ctx.currentTime;
    if (this.shower) {
      const { src, gain } = this.shower;
      gain.gain.setTargetAtTime(0, t, 0.3);
      src.stop(t + 1.5);
      this.shower = null;
      return;
    }
    const src = this.noiseSrc();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 900;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5200;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.setTargetAtTime(RAIN_GAIN * level, t, 1.5);
    src.connect(hp).connect(lp).connect(gain).connect(this.master!);
    src.start();
    this.shower = { src, gain, level };
  }

  stopAmbient(): void {
    this.music.calm();
    this.rain(0);
    this.rumble(false);
    if (this.ambient) {
      this.ambient.stop();
      this.ambient = null;
    }
  }

  tick(now: number): void {
    this.music.tick();
    if (!this.ctx || !this.ambient) return;
    // Con la pioggia o il vulcano gli uccellini tacciono.
    if (now < this.nextBird || this.shower || this.lava) return;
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

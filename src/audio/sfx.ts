import { DANCE_BEATS } from '../sim/dance';
import type { PropKind } from '../sim/world';
import { BARK_BEATS } from '../sim/dog';
import { BARK_URLS } from './barks';
import { BLEAT_URLS } from './bleats';
import { Music } from './music';
import { SNIP, type Beat, type Footfall, type Surface } from '../render/gait';
import { hoof } from './hoofSynth';
import { Spatial, type Follower } from './spatial';
import { BEATS, Footsteps, STEPS_RUSH, SURFACES, TAKES } from './steps';

/** Melodia del balletto: due note per battuta (semitoni dal La3), e il basso. */
const DANCE_TUNE = [0, 7, 3, 7, 5, 8, 12, 8, 10, 7, 12, 15, 14, 10, 12, 12];
const DANCE_BASS = [0, 0, 5, 5, 3, 3, -2, 0];

/** Porta le registrazioni al volume del vecchio belato procedurale. */
const BLEAT_GAIN = 0.35;
/** Un belato entro questa distanza abbassa un po' i passi delle altre (m). */
const BLEAT_NEAR = 12;
/** L'abbaio si deve sentire da tutto il pascolo. */
const BARK_GAIN = 0.75;
/** Da questa distanza in poi i passi si affievoliscono (m). */
const STEP_REF = 2.5;
/** Posti dei passi in 3D completo: agli altri basta il calcolo leggero, e il 3D resta a spari, belati e abbai. */
const STEP_HRTF = 4;
const RAIN_GAIN = 0.022;
/** Brontolio del vulcano: sotto passi e belati, che servono per giocare. */
const RUMBLE_GAIN = 0.16;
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
  /** Suoni degli zoccoli, calcolati allo sblocco. */
  private hooves = new Map<Surface, Record<Beat, AudioBuffer[]>>();
  /** Posti delle pecore che si sentono camminare, e i volumi comuni: dei passi altrui e dei propri. */
  private seats: Follower[] = [];
  private herd: GainNode | null = null;
  private mine: GainNode | null = null;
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
      this.shoe(this.ctx, this.master, this.spatial);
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

  /** Prepara i passi: suoni di ogni superficie e posti nello spazio. */
  private shoe(ctx: AudioContext, master: AudioNode, spatial: Spatial): void {
    const take = (surface: Surface, beat: Beat): AudioBuffer => {
      const d = hoof(surface, beat, ctx.sampleRate);
      const buf = ctx.createBuffer(1, d.length, ctx.sampleRate);
      buf.copyToChannel(d, 0);
      return buf;
    };
    // L'erba subito, le altre poco dopo e una per volta: tutte insieme bloccherebbero il telefono al primo tocco.
    SURFACES.forEach((surface, i) => {
      const make = (): void => {
        const [touch, load] = BEATS.map((beat) => Array.from({ length: TAKES }, () => take(surface, beat)));
        this.hooves.set(surface, { touch, load });
      };
      if (i === 0) make();
      else setTimeout(make, i * 150);
    });
    const herd = ctx.createGain();
    const mine = ctx.createGain();
    herd.connect(master);
    mine.connect(master);
    this.seats = Array.from({ length: STEPS_RUSH }, (_, i) => spatial.follow(STEP_REF, i < STEP_HRTF, herd));
    [this.herd, this.mine] = [herd, mine];
  }

  /** Passi: ogni zoccolo suona nel fotogramma in cui tocca terra. Dopo `setListener`; `dt` 0 a partita ferma. */
  steps(falls: readonly Footfall[], dt: number): void {
    const { ctx, mine } = this;
    // Con l'audio sospeso l'orologio è fermo: i suoni si accumulerebbero e partirebbero tutti insieme.
    if (!ctx || !mine || ctx.state !== 'running') return;
    for (const s of this.footsteps.tick(falls, this.listener, dt)) {
      const seat = s.seat < 0 ? null : this.seats[s.seat];
      seat?.move(s.x, s.z, s.fresh);
      const src = ctx.createBufferSource();
      src.buffer = (this.hooves.get(s.surface) ?? this.hooves.get('grass')!)[s.beat][s.take];
      src.playbackRate.value = s.pitch;
      const g = ctx.createGain();
      g.gain.value = s.level;
      src.connect(g).connect(seat ? seat.input : mine);
      src.start(ctx.currentTime + s.wait);
      // Finito, si stacca: altrimenti i nodi si accumulerebbero sui posti, che restano sempre aperti.
      src.onended = () => g.disconnect();
    }
  }

  /** I passi si fanno da parte per ciò che conta: spari, tuoni e abbai (`danger`) su tutti, un belato solo su quelli altrui. */
  private hushSteps(danger: boolean, seconds: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const t = ctx.currentTime;
    const dip = (g: GainNode | null, to: number): void => {
      if (!g) return;
      g.gain.cancelScheduledValues(t);
      g.gain.setTargetAtTime(to, t, 0.015);
      g.gain.setTargetAtTime(1, t + seconds, 0.2);
    };
    dip(this.herd, danger ? 0.35 : 0.7);
    if (danger) dip(this.mine, 0.6);
  }

  /** Nodo d'uscita: nello spazio se il suono nasce in un punto (vedi `Spatial`), altrimenti al centro. `life`: entro quanto si spegne (s). */
  private out(x: number | null, z: number | null, gain: number, ref = 8, life = 3): AudioNode | null {
    if (!this.ctx || !this.master || !this.spatial) return null;
    if (x !== null && z !== null) return this.spatial.open(x, z, gain, ref, life);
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
    // Solo se è vicino: uno lontano non va protetto, e i belati sono tanti.
    if (Math.hypot(x - this.listener.x, z - this.listener.z) < BLEAT_NEAR) this.hushSteps(false, 0.5);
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
    this.hushSteps(true, barks > 1 ? 1.4 : 0.5);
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
    this.hushSteps(true, far ? 0.5 : 1.2);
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
    this.hushSteps(true, 0.7);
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
    this.hushSteps(true, 0.7);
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
    this.hushSteps(true, 0.6);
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

  /** Oplà: chi prende in braccio una pecora sbuffa per lo sforzo. */
  heave(x: number, z: number): void {
    this.whoosh(x, z, 0.28, 260, 700, 0.4);
  }

  /** Il lancio: un fischio che cala finché dura il volo. */
  toss(x: number, z: number): void {
    this.whoosh(x, z, 0.32, 500, 1900, 0.14);
    const out = this.out(x, z, 0.22, 10);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(700, t + 0.05);
    o.frequency.linearRampToValueAtTime(1150, t + 0.25);
    o.frequency.exponentialRampToValueAtTime(330, t + 0.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.82);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.85);
  }

  /** Due lupi ululano, uno dopo l'altro. */
  howl(x: number, z: number): void {
    this.hushSteps(false, 1.2);
    const out = this.out(x, z, 0.5, 22);
    if (!out) return;
    const ctx = this.ctx!;
    [[0, 1], [0.38, 1.26]].forEach(([wait, pitch]) => {
      const t = ctx.currentTime + wait;
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.Q.value = 1.1;
      lp.frequency.setValueAtTime(520, t);
      lp.frequency.linearRampToValueAtTime(1000, t + 0.45);
      lp.frequency.linearRampToValueAtTime(600, t + 1.8);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.75, t + 0.3);
      g.gain.setValueAtTime(0.75, t + 1.05);
      g.gain.exponentialRampToValueAtTime(0.001, t + 1.95);
      for (const [type, detune, vol] of [['sine', 0, 1], ['sawtooth', 6, 0.35]] as const) {
        const o = ctx.createOscillator();
        o.type = type;
        o.detune.value = detune;
        // Sale di slancio, tiene la nota tremando appena e ricade.
        o.frequency.setValueAtTime(250 * pitch, t);
        o.frequency.exponentialRampToValueAtTime(560 * pitch, t + 0.4);
        o.frequency.linearRampToValueAtTime(530 * pitch, t + 1.1);
        o.frequency.exponentialRampToValueAtTime(300 * pitch, t + 1.95);
        const v = ctx.createGain();
        v.gain.value = vol;
        const wobble = ctx.createOscillator();
        wobble.frequency.value = 5.5;
        const depth = ctx.createGain();
        depth.gain.value = 7;
        wobble.connect(depth).connect(o.frequency);
        o.connect(v).connect(lp);
        for (const s of [o, wobble]) {
          s.start(t);
          s.stop(t + 2);
        }
      }
      lp.connect(g).connect(out);
    });
  }

  /** Il morso: un ringhio che raschia e le mascelle che si chiudono. */
  snarl(x: number, z: number): void {
    this.hushSteps(false, 0.8);
    this.poof(x, z);
    const out = this.out(x, z, 0.7, 14);
    if (!out) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(95, t);
    o.frequency.linearRampToValueAtTime(130, t + 0.2);
    o.frequency.linearRampToValueAtTime(70, t + 0.9);
    const rasp = ctx.createOscillator();
    rasp.type = 'square';
    rasp.frequency.value = 27;
    const depth = ctx.createGain();
    depth.gain.value = 0.35;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.6, t + 0.06);
    g.gain.setValueAtTime(0.6, t + 0.55);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
    const am = ctx.createGain();
    am.gain.value = 0.6;
    rasp.connect(depth).connect(am.gain);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1100;
    o.connect(am).connect(lp).connect(g).connect(out);
    for (const s of [o, rasp]) {
      s.start(t);
      s.stop(t + 1);
    }
    for (const at of [0, 0.16]) this.knock(out, t + at, 1500, 0.5, 0.05);
  }

  /** Chi sta tosando: quando ha dato l'ultimo colpo di forbici. */
  private readonly snipAt = new Map<number, number>();

  /** Le forbici della pecora `id`, a ritmo di gioco. Vero quando danno un colpo. */
  snips(id: number, x: number, z: number, time: number): boolean {
    const beat = Math.floor(time / SNIP);
    if (this.snipAt.get(id) === beat) return false;
    this.snipAt.set(id, beat);
    this.hushSteps(false, 0.3);
    const out = this.out(x, z, 0.75, 14);
    if (!out) return true;
    const t = this.ctx!.currentTime;
    // Due lame che scorrono, la chiusura metallica e un «crac» di lana. Mai due colpi identici.
    const pitch = 1 + ((beat * 7 + id * 3) % 5) * 0.035;
    this.whoosh(x, z, 0.09, 3200 * pitch, 6400 * pitch, 0.32);
    this.knock(out, t + 0.08, 2900 * pitch, 0.6, 0.045);
    this.knock(out, t + 0.1, 4700 * pitch, 0.42, 0.07);
    this.knock(out, t + 0.105, 1300 * pitch, 0.35, 0.03);
    return true;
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

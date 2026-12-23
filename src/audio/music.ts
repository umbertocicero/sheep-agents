import calmUrl from '../assets/musica/calma.mp3';
import tenseUrl from '../assets/musica/tesa.mp3';

/** Quanto dura la tensione dopo l'ultimo sparo, in secondi. */
export const TENSE_SECONDS = 14;
/** Il file ha un po' di brano in più ai due capi: i decodificatori MP3 aggiungono silenzio, e così il giro non ha buchi. */
export const LOOP_PAD = 0.5;
/** Volume con il cursore al massimo. */
const MUSIC_GAIN = 0.6;
const FADE_IN = 2.5;
const TO_TENSE = 0.35;
const TO_CALM = 2.5;

/** Guadagno per la posizione del cursore: quadratico, così la parte bassa si regola con finezza. */
export const musicGain = (v: number): number => v * v * MUSIC_GAIN;

/** Dove gira il brano dentro il file. */
export const loopRange = (duration: number): { start: number; end: number } => ({ start: LOOP_PAD, end: duration - LOOP_PAD });

/**
 * Colonna sonora: un tema calmo e uno teso, che suonano insieme a tempo e si danno il cambio.
 * La tensione segue solo ciò che tutti sentono (spari e fulmini), mai i ruoli né chi sta mirando.
 */
export class Music {
  private volume = 0;
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private calmGain: GainNode | null = null;
  private tenseGain: GainNode | null = null;
  private loading = false;
  private tenseUntil = 0;
  private tense = false;

  attach(ctx: AudioContext, out: AudioNode): void {
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = musicGain(this.volume);
    this.duckGain = ctx.createGain();
    this.duckGain.connect(this.bus).connect(out);
    void this.load();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx && this.bus) this.bus.gain.setTargetAtTime(musicGain(v), this.ctx.currentTime, 0.05);
    void this.load();
  }

  /** Scarica i brani solo se la musica è accesa. Se non si caricano, il gioco resta senza musica. */
  private async load(): Promise<void> {
    const { ctx, duckGain } = this;
    if (!ctx || !duckGain || this.loading || this.volume === 0) return;
    this.loading = true;
    try {
      const [calm, tense] = await Promise.all([calmUrl, tenseUrl].map(async (url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(url);
        return ctx.decodeAudioData(await res.arrayBuffer());
      }));
      const at = ctx.currentTime + 0.05;
      this.calmGain = this.play(ctx, duckGain, calm, at);
      this.tenseGain = this.play(ctx, duckGain, tense, at);
      this.tense = ctx.currentTime < this.tenseUntil;
      (this.tense ? this.tenseGain : this.calmGain).gain.linearRampToValueAtTime(1, at + FADE_IN);
    } catch {
      // Si riprova al prossimo cambio di volume.
      this.loading = false;
    }
  }

  private play(ctx: AudioContext, out: AudioNode, buffer: AudioBuffer, at: number): GainNode {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const { start, end } = loopRange(buffer.duration);
    src.loopStart = start;
    src.loopEnd = end;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    src.connect(g).connect(out);
    src.start(at, start);
    return g;
  }

  /** Qualcuno ha sparato: la musica si fa tesa per un po'. */
  alarm(): void {
    if (!this.ctx) return;
    this.tenseUntil = this.ctx.currentTime + TENSE_SECONDS;
    this.duck(0.2, 0.5);
    this.mix(true, TO_TENSE);
  }

  /** Torna subito al tema calmo (partita nuova o finita). */
  calm(): void {
    this.tenseUntil = 0;
    this.mix(false, TO_CALM);
  }

  /** Abbassa la musica per lasciare spazio a un suono, poi la rialza. */
  duck(level: number, seconds: number): void {
    if (!this.ctx || !this.duckGain) return;
    const t = this.ctx.currentTime;
    const g = this.duckGain.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(level, t, 0.03);
    g.setTargetAtTime(1, t + seconds, 0.35);
  }

  /** Da chiamare di continuo durante la partita. */
  tick(): void {
    if (this.tense && this.ctx && this.ctx.currentTime >= this.tenseUntil) this.mix(false, TO_CALM);
  }

  private mix(tense: boolean, seconds: number): void {
    if (!this.ctx || !this.calmGain || !this.tenseGain || this.tense === tense) return;
    this.tense = tense;
    const t = this.ctx.currentTime;
    for (const [g, to] of [[this.calmGain.gain, tense ? 0 : 1], [this.tenseGain.gain, tense ? 1 : 0]] as const) {
      g.cancelScheduledValues(t);
      g.setTargetAtTime(to, t, seconds / 3);
    }
  }
}

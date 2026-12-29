/** Dove si trova chi ascolta: la propria pecora, girata come la telecamera. */
export interface Listener { x: number; z: number; yaw: number }

/** Come si sente un suono da un certo punto. */
export interface Placement {
  /** Direzione: destra (+) o sinistra (−), davanti (+) o dietro (−); da vicino entrambe tendono a 0. */
  side: number;
  front: number;
  /** Volume per la distanza, da 0 a 1. */
  gain: number;
  /** Taglio degli acuti (Hz): più basso da lontano e alle spalle. */
  cutoff: number;
}

/** Entro questa distanza il suono è «addosso»: niente direzione, o girerebbe di scatto attorno alla testa (m). */
const TOUCHING = 0.5;
/** Da qui in poi la direzione è piena (m). */
const CLEAR = 3;
const OPEN = 20000;
/** A questa distanza l'aria ha tolto metà degli acuti (m). */
const AIR = 20;
/** Quanto si smorza ciò che arriva da dietro: a orecchio, davanti e dietro si confondono facilmente. */
const BEHIND = 0.75;
/** Suoni in 3D completo insieme; oltre, si passa al calcolo leggero, per i telefoni. */
const MAX_HRTF = 14;
/** Rinforza la differenza tra i lati, che dagli altoparlanti del telefono si sentirebbe poco. */
const WIDEN = 0.45;
/** Riporta il 3D al volume del vecchio effetto stereo. */
const HRTF_GAIN = 1.3;
/** Il 3D attutisce ciò che sta sopra la testa: i suoni propri, che passano di lì, vanno rialzati. */
const OVERHEAD = 0.5;
const SMOOTH = 0.025;

export function placement(ear: Listener, x: number, z: number, ref: number): Placement {
  const dx = x - ear.x;
  const dz = z - ear.z;
  const d = Math.hypot(dx, dz);
  const near = Math.min(1, Math.max(0, (d - TOUCHING) / (CLEAR - TOUCHING)));
  const k = d > 0 ? near / d : 0;
  const sin = Math.sin(ear.yaw);
  const cos = Math.cos(ear.yaw);
  // avanti = (sin yaw, cos yaw), destra = (-cos yaw, sin yaw)
  const side = (dz * sin - dx * cos) * k;
  const front = (dx * sin + dz * cos) * k;
  const air = 1 / (1 + (d / AIR) ** 2);
  return { side, front, gain: ref / Math.max(ref, d), cutoff: OPEN * air * (1 - BEHIND * Math.max(0, -front)) };
}

/** Un posto nello spazio che si sposta. `jump`: di colpo, perché ora è di un altro. */
export interface Follower {
  input: AudioNode;
  move(x: number, z: number, jump: boolean): void;
}

interface Voice {
  x: number;
  z: number;
  ref: number;
  level: number;
  until: number;
  gain: GainNode;
  filter: BiquadFilterNode;
  panner: PannerNode;
  widen: StereoPannerNode | null;
  hrtf: boolean;
}

/**
 * Suoni nello spazio: ognuno resta fermo nel punto in cui è nato, anche se intanto ci si gira o ci si sposta.
 * Con le cuffie si distinguono anche davanti e dietro; dagli altoparlanti restano destra, sinistra e distanza.
 */
export class Spatial {
  private readonly ear: Listener = { x: 0, z: 0, yaw: 0 };
  private voices: Voice[] = [];

  constructor(private readonly ctx: AudioContext, private readonly dest: AudioNode) {
    // Safari carica i dati del 3D al primo uso e intanto tace: meglio farglielo fare subito.
    this.panner(true);
  }

  private panner(hrtf: boolean): PannerNode {
    const p = this.ctx.createPanner();
    p.panningModel = hrtf ? 'HRTF' : 'equalpower';
    // Alla distanza pensa `placement`.
    p.rolloffFactor = 0;
    return p;
  }

  /**
   * Ingresso per un suono nato in (x, z), che si spegne entro `life` secondi.
   */
  open(x: number, z: number, level: number, ref: number, life: number): AudioNode {
    this.sweep();
    return this.voice(x, z, level, ref, this.ctx.currentTime + life, this.voices.filter((v) => v.hrtf).length < MAX_HRTF, this.dest).gain;
  }

  /**
   * Un posto che resta aperto e segue chi si muove, per i suoni fitti come i passi: aprirne uno nuovo a ogni
   * zoccolo peserebbe troppo su un telefono. Tutti i posti fissi passano da `dest`.
   */
  follow(ref: number, hrtf: boolean, dest: AudioNode): Follower {
    const v = this.voice(0, 0, 1, ref, Infinity, hrtf, dest);
    return {
      input: v.gain,
      move: (x, z, jump) => {
        v.x = x;
        v.z = z;
        this.place(v, jump);
      },
    };
  }

  private voice(x: number, z: number, level: number, ref: number, until: number, hrtf: boolean, dest: AudioNode): Voice {
    const { ctx } = this;
    const v: Voice = {
      x, z, ref, hrtf, level: hrtf ? level * HRTF_GAIN : level, until,
      gain: ctx.createGain(), filter: ctx.createBiquadFilter(), panner: this.panner(hrtf),
      widen: hrtf && ctx.createStereoPanner ? ctx.createStereoPanner() : null,
    };
    v.filter.type = 'lowpass';
    v.filter.Q.value = 0;
    v.gain.connect(v.filter).connect(v.panner);
    if (v.widen) v.panner.connect(v.widen).connect(dest);
    else v.panner.connect(dest);
    this.place(v, true);
    this.voices.push(v);
    return v;
  }

  /** Chi ascolta si è mosso o girato: i suoni in corso restano dove sono. */
  listen(x: number, z: number, yaw: number): void {
    this.ear.x = x;
    this.ear.z = z;
    this.ear.yaw = yaw;
    this.sweep();
    for (const v of this.voices) this.place(v, false);
  }

  private place(v: Voice, now: boolean): void {
    const p = placement(this.ear, v.x, v.z, v.ref);
    const t = this.ctx.currentTime;
    const set = (param: AudioParam, value: number): void => {
      if (now) {
        // Un avvicinamento ancora in corso riporterebbe il valore dov'era.
        param.cancelScheduledValues?.(t);
        param.value = value;
      }
      else param.setTargetAtTime(value, t, SMOOTH);
    };
    const up = 1 - Math.hypot(p.side, p.front);
    set(v.gain.gain, v.level * p.gain * (v.hrtf ? 1 + OVERHEAD * up : 1));
    set(v.filter.frequency, Math.min(p.cutoff, this.ctx.sampleRate / 2));
    if (v.widen) set(v.widen.pan, p.side * WIDEN);
    // Chi ascolta sta nell'origine e guarda verso -z. Da vicino il suono passa sopra la testa, cioè al centro.
    v.panner.positionX.value = p.side;
    v.panner.positionY.value = up;
    v.panner.positionZ.value = -p.front;
  }

  /** Stacca i suoni finiti, così non pesano più. */
  private sweep(): void {
    const t = this.ctx.currentTime;
    this.voices = this.voices.filter((v) => {
      if (v.until > t) return true;
      (v.widen ?? v.panner).disconnect();
      v.gain.disconnect();
      return false;
    });
  }
}

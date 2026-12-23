import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loopRange, Music, musicGain, TENSE_SECONDS } from '../src/audio/music';

/** Parametro audio finto: ricorda solo l'ultimo valore richiesto. */
class Param {
  value = 1;
  setValueAtTime(v: number) { this.value = v; }
  linearRampToValueAtTime(v: number) { this.value = v; }
  setTargetAtTime(v: number) { this.value = v; }
  cancelScheduledValues() {}
}
const node = () => ({ gain: new Param(), connect: (to: unknown) => to, start() {} });

function setup() {
  const gains: ReturnType<typeof node>[] = [];
  const ctx = {
    currentTime: 0,
    createGain: () => {
      const g = node();
      gains.push(g);
      return g;
    },
    createBufferSource: node,
    decodeAudioData: async () => ({ duration: 41 }),
  };
  const music = new Music();
  const start = async (volume: number) => {
    music.setVolume(volume);
    music.attach(ctx as unknown as AudioContext, node() as unknown as AudioNode);
    await new Promise((r) => setTimeout(r));
  };
  // Ordine di creazione: volume, abbassamento, tema calmo, tema teso.
  return { ctx, music, start, gains, themes: () => gains.slice(2).map((g) => g.gain.value) };
}

describe('colonna sonora', () => {
  const fetched = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  beforeEach(() => {
    fetched.mockClear();
    vi.stubGlobal('fetch', fetched);
  });

  it('diventa tesa a uno sparo e poi si calma', async () => {
    const { ctx, music, start, themes } = setup();
    await start(0.3);
    expect(themes()).toEqual([1, 0]);
    music.alarm();
    expect(themes()).toEqual([0, 1]);
    ctx.currentTime = TENSE_SECONDS - 1;
    music.tick();
    expect(themes()).toEqual([0, 1]);
    ctx.currentTime = TENSE_SECONDS;
    music.tick();
    expect(themes()).toEqual([1, 0]);
  });

  it('a volume zero non scarica nulla finché non si alza', async () => {
    const { music, start, gains } = setup();
    await start(0);
    expect(fetched).not.toHaveBeenCalled();
    music.setVolume(0.5);
    await new Promise((r) => setTimeout(r));
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(gains[0].gain.value).toBeCloseTo(musicGain(0.5));
  });

  it('gira dentro il file, lontano dai capi', () => {
    expect(loopRange(41)).toEqual({ start: 0.5, end: 40.5 });
  });
});

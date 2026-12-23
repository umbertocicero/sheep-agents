import { afterEach, describe, expect, it, vi } from 'vitest';
import { Input } from '../src/input/input';

// `device.ts` guarda che schermo c'è appena viene caricato.
vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));

afterEach(() => vi.unstubAllGlobals());

function newInput(): Input {
  const el = { addEventListener: () => undefined, style: {} } as unknown as HTMLCanvasElement;
  vi.stubGlobal('window', el);
  vi.stubGlobal('document', { ...el, documentElement: el });
  return new Input(el, el, el, el);
}

describe('CORRI e MIRA', () => {
  it('CORRI esce dalla mira e parte di corsa, anche se era già acceso', () => {
    for (const running of [false, true]) {
      const input = newInput();
      if (running) input.press('run');
      input.press('aim');
      expect(input.aiming).toBe(true);
      input.press('run');
      expect(input.aiming).toBe(false);
      expect(input.runToggle).toBe(true);
    }
  });

  it('senza mira CORRI si accende e si spegne', () => {
    const input = newInput();
    input.press('run');
    expect(input.runToggle).toBe(true);
    input.press('run');
    expect(input.runToggle).toBe(false);
  });
});

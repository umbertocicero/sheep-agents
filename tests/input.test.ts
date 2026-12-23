import { afterEach, describe, expect, it, vi } from 'vitest';
import { device } from '../src/input/device';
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

describe('mouse da eliminati', () => {
  function pcInput() {
    const on: Record<string, ((e: unknown) => void)[]> = {};
    const target = () => ({
      addEventListener: (t: string, f: (e: unknown) => void) => (on[t] ??= []).push(f), style: {},
    });
    const canvas = { ...target(), requestPointerLock: vi.fn(() => lock(canvas)) };
    const doc = {
      ...target(), documentElement: target(), body: { classList: { toggle: vi.fn() } },
      pointerLockElement: null as unknown, exitPointerLock: vi.fn(() => lock(null)),
      elementFromPoint: () => null,
    };
    const fire = (t: string, e: unknown = {}) => on[t]?.forEach((f) => f(e));
    function lock(el: unknown): void {
      doc.pointerLockElement = el;
      fire('pointerlockchange');
    }
    vi.stubGlobal('window', { ...target(), innerWidth: 1000 });
    vi.stubGlobal('document', doc);
    const layer = target() as unknown as HTMLElement;
    const input = new Input(layer, layer, layer, canvas as unknown as HTMLCanvasElement);
    input.enabled = true;
    return { input, doc, canvas, layer, fire };
  }

  it('lascia il mouse senza sembrare un Esc, e un clic non lo riprende', () => {
    device.pc = true;
    const { input, doc, canvas, layer, fire } = pcInput();
    input.capture();
    expect(doc.pointerLockElement).toBe(canvas);
    input.watch(true);
    expect(doc.pointerLockElement).toBe(null);
    expect(input.lockEndedByPlayer()).toBe(false);
    fire('pointerdown', { pointerType: 'mouse', target: layer });
    expect(doc.pointerLockElement).toBe(null);
    // Alla partita dopo si aggancia di nuovo.
    input.watch(false);
    input.capture();
    expect(doc.pointerLockElement).toBe(canvas);
  });

  it('andare verso un pulsante non gira la visuale, trascinare sì', () => {
    device.pc = true;
    const { input, layer, fire } = pcInput();
    input.watch(true);
    fire('mousemove', { clientX: 100, clientY: 100, buttons: 0 });
    fire('mousemove', { clientX: 300, clientY: 200, buttons: 0 });
    expect(input.consumeLook().dx).toBe(0);
    fire('mousedown', { button: 0, target: layer, clientX: 300, clientY: 200 });
    fire('mousemove', { clientX: 340, clientY: 200, buttons: 1 });
    expect(input.consumeLook().dx).toBeGreaterThan(0);
    expect(input.consumeEdges().fire).toBe(false);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { padLayout, type PadState } from '../src/game/touchPad';
import { device } from '../src/input/device';
import { Input, type ButtonAction } from '../src/input/input';

vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type Handler = (e: unknown) => void;

/** Una pagina finta con i suoi eventi: un dito premuto su un pulsante non arriva alla zona sotto, come nel browser. */
function phone() {
  device.pc = false;
  const element = () => {
    const on: Record<string, Handler[]> = {};
    const classes = new Set<string>();
    return {
      on, classes, style: {} as Record<string, string>,
      addEventListener: (t: string, f: Handler) => void (on[t] ??= []).push(f),
      setPointerCapture: () => undefined,
      classList: {
        add: (c: string) => void classes.add(c), contains: (c: string) => classes.has(c),
        remove: (...cs: string[]) => cs.forEach((c) => classes.delete(c)),
        toggle: (c: string, yes: boolean) => void (yes ? classes.add(c) : classes.delete(c)),
      },
    };
  };
  const win = { ...element(), innerWidth: 844 };
  const doc = { ...element(), documentElement: element(), body: element() };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  const [layer, joy, knob, canvas] = [element(), element(), element(), element()];
  const input = new Input(layer as never, joy as never, knob as never, canvas as never);
  input.enabled = true;
  const send = (t: string, target: ReturnType<typeof element>, id: number, x: number, y: number): void => {
    const e = { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, target, preventDefault: () => undefined, stopPropagation: () => undefined };
    target.on[t]?.forEach((f) => f(e));
    win.on[t]?.forEach((f) => f(e));
  };
  const button = (action: ButtonAction) => {
    const el = element();
    input.bindButton(el as never, action);
    return el;
  };
  return { input, win, doc, layer, joy, button, send };
}

describe('dita insieme', () => {
  it('si cammina, si gira la visuale e si spara senza che un dito disturbi l’altro', () => {
    const { input, layer, button, send } = phone();
    const fire = button('fire');
    input.press('aim');
    send('pointerdown', layer, 1, 150, 300);
    send('pointermove', layer, 1, 150, 250);
    send('pointerdown', layer, 2, 600, 150);
    send('pointermove', layer, 2, 640, 150);
    expect(input.getMove().y).toBeCloseTo(50 / 60);
    expect(input.consumeLook().dx).toBeGreaterThan(0);
    send('pointerdown', fire, 3, 790, 330);
    expect(input.consumeEdges().fire).toBe(false);
    send('pointermove', fire, 3, 770, 330);
    send('pointermove', fire, 3, 740, 330);
    expect(input.consumeLook().dx).toBeLessThan(0);
    send('pointerup', fire, 3, 740, 330);
    expect(input.consumeEdges().fire).toBe(true);
    expect(input.getMove().y).toBeCloseTo(50 / 60);
    send('pointerup', layer, 1, 150, 250);
    expect(input.getMove()).toEqual({ x: 0, y: 0, run: false });
  });

  it('un pulsante premuto gira la visuale se lo si trascina, non se lo si tocca', () => {
    const { input, button, send } = phone();
    const aim = button('aim');
    send('pointerdown', aim, 1, 700, 200);
    send('pointermove', aim, 1, 703, 200);
    expect(input.aiming).toBe(true);
    expect(input.consumeLook().dx).toBe(0);
    send('pointermove', aim, 1, 715, 200);
    send('pointermove', aim, 1, 735, 200);
    expect(input.consumeLook().dx).toBeGreaterThan(0);
  });

  it('un tocco interrotto dal sistema non spara', () => {
    const { input, button, send } = phone();
    const fire = button('fire');
    send('pointerdown', fire, 1, 790, 330);
    send('pointercancel', fire, 1, 790, 330);
    expect(input.consumeEdges().fire).toBe(false);
    expect(fire.classes.has('pressed')).toBe(false);
  });

  it('perso il fuoco o il rilascio, niente resta premuto', () => {
    vi.useFakeTimers();
    for (const lose of ['blur', 'orientationchange', 'visibilitychange', 'touchend']) {
      const { input, win, doc, layer, joy, button, send } = phone();
      const fire = button('fire');
      send('pointerdown', layer, 1, 150, 300);
      send('pointermove', layer, 1, 150, 200);
      send('pointerdown', fire, 2, 790, 330);
      expect(input.getMove().run).toBe(true);
      (lose === 'visibilitychange' ? doc : win).on[lose].forEach((f) => f({ touches: [] }));
      vi.advanceTimersByTime(100);
      expect(input.getMove()).toEqual({ x: 0, y: 0, run: false });
      expect(joy.classes.has('live')).toBe(false);
      expect(fire.classes.has('pressed')).toBe(false);
      expect(input.consumeEdges().fire).toBe(false);
    }
  });
});

describe('corsa con il joystick', () => {
  it('parte spingendo oltre l’anello, non prima, e finisce tornando dentro', () => {
    const { input, layer, send } = phone();
    send('pointerdown', layer, 1, 150, 300);
    send('pointermove', layer, 1, 150, 220);
    expect(input.getMove()).toEqual({ x: 0, y: 1, run: false });
    send('pointermove', layer, 1, 150, 200);
    expect(input.getMove().run).toBe(true);
    send('pointermove', layer, 1, 150, 240);
    expect(input.getMove().run).toBe(false);
  });

  it('in mira e con una pecora in braccio non parte, e riposta la pistola non riparte da sola', () => {
    const { input, layer, send } = phone();
    send('pointerdown', layer, 1, 150, 300);
    send('pointermove', layer, 1, 150, 200);
    input.press('aim');
    expect(input.running).toBe(false);
    send('pointermove', layer, 1, 150, 150);
    input.press('aim');
    send('pointermove', layer, 1, 150, 148);
    expect(input.running).toBe(false);
    input.carrying = true;
    send('pointermove', layer, 1, 150, 300);
    send('pointermove', layer, 1, 150, 100);
    expect(input.running).toBe(false);
  });

  it('CORRI la spegne anche se il joystick è ancora in fuori', () => {
    const { input, layer, send } = phone();
    send('pointerdown', layer, 1, 150, 300);
    send('pointermove', layer, 1, 150, 200);
    input.press('run');
    send('pointermove', layer, 1, 150, 195);
    expect(input.running).toBe(false);
  });
});

describe('BRUCA e LANCIA', () => {
  it('BRUCA ferma chi cammina finché il joystick non torna al centro', () => {
    const { input, layer, send } = phone();
    send('pointerdown', layer, 1, 150, 300);
    send('pointermove', layer, 1, 150, 250);
    input.press('graze');
    expect(input.getMove()).toEqual({ x: 0, y: 0, run: false });
    send('pointermove', layer, 1, 150, 245);
    input.getMove();
    expect(input.grazeToggle).toBe(true);
    send('pointermove', layer, 1, 150, 300);
    send('pointermove', layer, 1, 150, 250);
    expect(input.getMove().y).toBeGreaterThan(0.5);
    expect(input.grazeToggle).toBe(false);
  });

  it('PRENDI agisce subito, LANCIA al rilascio e mai se la pecora si è liberata', () => {
    const { input, button, send } = phone();
    const grab = button('grab');
    send('pointerdown', grab, 1, 650, 280);
    expect(input.consumeEdges().grab).toBe(true);
    input.carrying = true;
    send('pointerup', grab, 1, 650, 280);
    expect(input.consumeEdges().grab).toBe(false);
    send('pointerdown', grab, 2, 650, 280);
    expect(input.consumeEdges().grab).toBe(false);
    send('pointerup', grab, 2, 650, 280);
    expect(input.consumeEdges().grab).toBe(true);
    send('pointerdown', grab, 3, 650, 280);
    input.carrying = false;
    send('pointerup', grab, 3, 650, 280);
    expect(input.consumeEdges().grab).toBe(false);
  });
});

describe('pulsanti secondo la situazione', () => {
  const calm: PadState = { grab: null, shear: null, caught: false, freed: null, aiming: false, running: false, open: false };
  const pads = (s: Partial<PadState>) => {
    const { main, shown } = padLayout({ ...calm, ...s });
    return [main, [...shown].filter((p) => p !== main).sort().join(' ')];
  };

  it('mostra solo ciò che serve', () => {
    expect(pads({})).toEqual(['aim', 'graze more run']);
    expect(pads({ running: true })).toEqual(['aim', 'graze jump more run']);
    expect(pads({ grab: 'near', shear: 'near' })).toEqual(['aim', 'grab graze more run shear']);
    expect(pads({ grab: 'near', shear: 'near', running: true })).toEqual(['aim', 'grab graze jump more run']);
    expect(pads({ grab: 'near', shear: 0.4 })).toEqual(['aim', 'more run shear']);
    expect(pads({ aiming: true })).toEqual(['fire', 'aim more run']);
    expect(pads({ grab: 'held' })).toEqual(['grab', 'more']);
    expect(pads({ caught: true, freed: 0.2 })).toEqual(['free', '']);
    expect(pads({ caught: true })).toEqual([null, '']);
    expect(pads({ open: true })).toEqual(['aim', 'bleat dance jump more run']);
  });

  it('ogni azione resta raggiungibile', () => {
    const seen = new Set([{}, { open: true }, { aiming: true }, { grab: 'near', shear: 'near' } as const, { caught: true, freed: 0 }]
      .flatMap((s) => [...padLayout({ ...calm, ...s }).shown]));
    expect([...seen].sort()).toEqual(['aim', 'bleat', 'dance', 'fire', 'free', 'grab', 'graze', 'jump', 'more', 'run', 'shear']);
  });
});

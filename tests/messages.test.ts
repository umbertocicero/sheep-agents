import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('matchMedia', () => ({ matches: false }));
const { clearMessages } = await import('../src/game/hud');

const box = (...on: string[]) => {
  const set = new Set(on);
  return { set, el: { classList: { remove: (c: string) => set.delete(c) } } as unknown as HTMLElement };
};

describe('avvisi in partita', () => {
  it("una partita nuova non eredita l'ultimo avviso di quella prima", () => {
    const toast = box('on');
    const tell = box('on');
    clearMessages({ toast: toast.el, tell: tell.el });
    expect([...toast.set, ...tell.set]).toEqual([]);
  });
});

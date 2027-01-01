/** Dopo la scelta il menu resta un attimo (ms): si deve vedere quale pulsante si è premuto. */
const LINGER = 140;

/**
 * «Altro»: le azioni che non servono in fretta. Si apre con un tocco e poi si sceglie, oppure si tiene premuto,
 * si scivola sull'azione e si lascia. Un tocco altrove lo chiude. Aperto o chiuso lo dice la classe `open`.
 */
export class ActionMenu {
  constructor(private readonly buttons: HTMLElement, more: HTMLElement, pick: (el: HTMLElement) => void, usable: () => boolean) {
    window.addEventListener('pointerdown', (e) => {
      if (!this.open || more.contains(e.target as Node)) return;
      // L'azione scelta la esegue il pulsante stesso.
      if (this.item(e.target as Element)) setTimeout(() => this.close(), LINGER);
      else this.close();
    }, true);
    let held: { id: number; wasOpen: boolean } | null = null;
    more.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!usable() || held) return;
      try {
        more.setPointerCapture(e.pointerId);
      } catch {
        /* il dito si è già staccato */
      }
      held = { id: e.pointerId, wasOpen: this.open };
      buttons.classList.add('open');
      more.classList.add('pressed');
    });
    const end = (e: PointerEvent, chosen: boolean): void => {
      if (held?.id !== e.pointerId) return;
      const { wasOpen } = held;
      held = null;
      more.classList.remove('pressed');
      const under = chosen ? document.elementFromPoint(e.clientX, e.clientY) : null;
      const item = under && this.item(under);
      if (item && usable()) pick(item);
      if (item || wasOpen || !under || !more.contains(under)) this.close();
    };
    more.addEventListener('pointerup', (e) => end(e, true));
    more.addEventListener('pointercancel', (e) => end(e, false));
    more.addEventListener('lostpointercapture', (e) => end(e, false));
  }

  private get open(): boolean {
    return this.buttons.classList.contains('open');
  }

  private item(el: Element): HTMLElement | null {
    return el.closest<HTMLElement>('.extra');
  }

  private close(): void {
    this.buttons.classList.remove('open');
  }
}

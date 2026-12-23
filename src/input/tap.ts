/** Quanto, in pixel, il dito può uscire da un pulsante senza perdere il tocco. */
const SLACK = 24;

/** Il punto è sul pulsante, o appena fuori? */
export function nearButton(x: number, y: number, r: { left: number; right: number; top: number; bottom: number }): boolean {
  return x > r.left - SLACK && x < r.right + SLACK && y > r.top - SLACK && y < r.bottom + SLACK;
}

/**
 * Nelle schermate un pulsante risponde anche se il dito si sposta un po' mentre tocca: da solo il browser
 * lo prende per un trascinamento e il `click` non arriva. Vale per tutti, anche quelli aggiunti dopo.
 */
export function forgiveTaps(root: Document): void {
  root.addEventListener('touchend', (e) => {
    // Già gestito da chi lo ha ricevuto, o è finito uno scorrimento.
    if (e.defaultPrevented || !e.cancelable || e.touches.length > 0) return;
    const el = (e.target as Element).closest<HTMLButtonElement>('.screen button');
    if (!el) return;
    const list = el.closest('.scroll');
    // Dove si può scorrere, un dito che si muove sta scorrendo.
    if (list && list.scrollHeight > list.clientHeight) return;
    // Senza il `click` che seguirebbe, il tocco non conta due volte e non passa a ciò che compare sotto.
    e.preventDefault();
    const t = e.changedTouches[0];
    if (nearButton(t.clientX, t.clientY, el.getBoundingClientRect())) el.click();
  }, { passive: false });
}

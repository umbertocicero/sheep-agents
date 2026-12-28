/**
 * PC o telefono? Decide quali comandi si mostrano. Si parte dal puntatore principale
 * e poi vale ciò che si usa davvero: sui portatili con lo schermo tattile si può cambiare.
 */
export const device = { pc: matchMedia('(hover: hover) and (pointer: fine)').matches };

/** `onChange` arriva subito e a ogni cambio. */
export function watchDevice(onChange: (pc: boolean) => void): void {
  const set = (pc: boolean): void => {
    if (pc === device.pc) return;
    device.pc = pc;
    onChange(pc);
  };
  const seen = (e: PointerEvent): void => set(e.pointerType === 'mouse');
  window.addEventListener('pointerdown', seen, true);
  window.addEventListener('pointermove', seen, true);
  onChange(device.pc);
}

/** Telefono in verticale: si vede «Ruota il telefono». La stessa condizione sta in `style.css` e in `index.html`. */
export const UPRIGHT = matchMedia('(orientation: portrait) and (pointer: coarse)');

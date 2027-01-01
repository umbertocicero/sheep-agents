import type { Hud, HudState } from './hud';

/** I pulsanti del telefono. `more` apre le azioni secondarie, `free` si vede solo in braccio a un altro. */
export const PADS = ['fire', 'aim', 'run', 'graze', 'jump', 'dance', 'bleat', 'grab', 'shear', 'more', 'free'] as const;
export type Pad = (typeof PADS)[number];

export interface PadState extends Pick<HudState, 'grab' | 'shear' | 'caught' | 'freed'> {
  /** Ha chiesto la pistola: la sta estraendo o l'ha in pugno. */
  aiming: boolean;
  running: boolean;
  /** «Altro» è aperto. */
  open: boolean;
}

/**
 * Quali pulsanti hanno senso adesso, e quale sta nel posto principale sotto il pollice. Ognuno ha un posto fisso:
 * appaiono e spariscono, ma nessuno si sposta mentre lo si cerca. L'unico posto condiviso è quello principale.
 */
export function padLayout(s: PadState): { main: Pad | null; shown: ReadonlySet<Pad> } {
  const show = (main: Pad | null, ...rest: (Pad | false)[]) => ({ main, shown: new Set([main, ...rest].filter((p): p is Pad => !!p)) });
  // In braccio si può solo liberarsi; in volo e per terra non si comanda niente.
  if (s.caught) return show(s.freed === null ? null : 'free');
  if (s.grab === 'held') return show('grab', 'more', s.open && 'bleat');
  if (s.aiming) return show('fire', 'run', 'more', s.open ? 'bleat' : 'aim');
  if (s.open) return show('aim', 'run', 'more', 'bleat', 'dance', 'jump');
  // Muoversi interrompe la tosatura: resta solo quella, con il suo avanzamento.
  if (typeof s.shear === 'number') return show('aim', 'run', 'more', 'shear');
  // Di corsa si salta; per tosare bisogna fermarsi.
  return show('aim', 'run', 'more', 'graze', s.running && 'jump', s.grab === 'near' && 'grab', s.shear === 'near' && !s.running && 'shear');
}

/** Mostra e nasconde i pulsanti. Su PC queste classi non hanno effetto: lì c'è la fila dei tasti. */
export function paintPads(hud: Pick<Hud, Pad | 'buttons'>, s: PadState): void {
  const { main, shown } = padLayout(s);
  const taught = (p: Pad): boolean => hud[p].classList.contains('teach');
  for (const p of PADS) {
    // Quello che il tutorial sta insegnando si vede comunque, se ha un posto suo.
    const own = p !== 'fire' && p !== 'aim' && p !== 'dance' && p !== 'bleat';
    hud[p].classList.toggle('away', !shown.has(p) && !(own && taught(p)));
    hud[p].classList.toggle('main', p === main);
  }
  // Se sta dietro un altro pulsante, si indica quello che porta lì.
  hud.aim.classList.toggle('lead', main === 'aim' && taught('fire'));
  hud.more.classList.toggle('lead', !s.open && (taught('dance') || taught('bleat')));
}

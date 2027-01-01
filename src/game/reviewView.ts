import { tr } from '../i18n';
import { fmtTime } from './hud';
import type { ReviewLine, ReviewSummary } from './review';

function el(tag: string, className: string, text: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

function section(className: string, title: string, lines: readonly ReviewLine[], none: string): HTMLElement {
  const box = document.createElement('section');
  box.className = className;
  box.append(el('h3', '', title));
  if (!lines.length) {
    box.append(el('p', 'none', none));
    return box;
  }
  const list = document.createElement('ul');
  for (const l of lines) {
    const li = document.createElement('li');
    const what = document.createElement('div');
    if (l.mark) what.append(el('em', '', l.mark));
    what.append(el('b', '', l.text));
    if (l.tip) what.append(el('span', '', l.tip));
    li.append(el('i', '', l.times > 1 ? `${l.times}×` : fmtTime(l.at)), what);
    list.append(li);
  }
  box.append(list);
  return box;
}

/** Azioni migliori ed errori, chiusi sotto un pulsante nei risultati. Senza riepilogo (chi ha solo guardato) il pulsante non c'è. */
export function paintReview(box: HTMLDetailsElement, r: ReviewSummary | null): void {
  box.open = false;
  box.classList.toggle('hidden', !r);
  box.querySelector('.review')!.replaceChildren(...(r ? [
    section('best', tr('Best moves', 'Azioni migliori'), r.best, tr('None this time.', 'Questa volta nessuna.')),
    section('bad', tr('Mistakes', 'Errori'), r.mistakes, r.complete ? tr('No obvious mistakes: perfect disguise!', 'Nessun errore evidente: mimetizzazione perfetta!') : tr('None seen.', 'Nessuno visto.')),
  ] : []));
}

/** Aperto, il dettaglio va portato in vista: su un telefono sta sotto il bordo. Si sposta solo l'elenco: `scrollIntoView` muoverebbe anche la pagina. */
export function revealOnOpen(box: HTMLDetailsElement): void {
  box.addEventListener('toggle', () => {
    if (!box.open) return;
    const list = box.closest('.scroll')!;
    list.scrollTo({ top: list.scrollTop + box.getBoundingClientRect().top - list.getBoundingClientRect().top, behavior: 'smooth' });
  });
}

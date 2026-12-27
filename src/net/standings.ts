import { tr } from '../i18n';
import type { EndReason } from '../sim/types';
import { lootLabel, lootRow, sheepHead } from './playerHeads';

export interface Standing {
  name: string;
  color: number;
  you: boolean;
  alive: boolean;
  /** Ha lasciato la partita prima della fine, da vivo. */
  left: boolean;
  /** Colori degli agenti che ha eliminato, in ordine. */
  loot: readonly number[];
  winner: boolean;
}

const inPlay = (a: Standing): boolean => a.alive && !a.left;

/** Chi ha vinto per primo, poi gli altri ancora vivi, poi gli eliminati: tra i vivi e tra gli eliminati conta quanti agenti hanno eliminato. */
export function sortStandings<T extends Standing>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => Number(b.winner) - Number(a.winner) || Number(inPlay(b)) - Number(inPlay(a)) || b.loot.length - a.loot.length);
}

/** Perché ha vinto chi ha vinto. */
export function winReason(reason: EndReason, agents: readonly Standing[]): string {
  const w = agents.find((a) => a.winner);
  if (reason === 'all-dead' || !w) return tr('No agents left alive: nobody wins.', 'Nessun agente è rimasto vivo: non vince nessuno.');
  return w.you
    ? tr('You are the last agent alive: you win!', 'Sei l’ultimo agente vivo: vinci tu!')
    : tr(`${w.name} is the last agent alive, so they win.`, `${w.name} è l’ultimo agente vivo e vince.`);
}

const CUP = `
<g stroke="#221d29" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
  <path d="M9 7H4c0 6 2 9 7 10M23 7h5c0 6-2 9-7 10" fill="none"/>
  <path d="M8 4h16v7c0 6-3 10-8 10s-8-4-8-10z" fill="#ffc928"/>
  <path d="M14 21h4v4h-4zM9 25h14v4H9z" fill="#f09a1a"/>
</g>
<path d="M12 8v4c0 2 .600 3.500 1.500 4.500" fill="none" stroke="#fff3b8" stroke-width="2.200" stroke-linecap="round"/>`;

function cup(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('class', 'cup');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', tr('Winner', 'Vincitore'));
  svg.innerHTML = CUP;
  return svg;
}

function span(className: string, text = ''): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

/** Classifica di fine partita, la stessa da soli e online, con la coppa a chi ha vinto e gli occhiali presi da ciascuno. */
export function paintStandings(list: HTMLElement, agents: readonly Standing[]): void {
  list.replaceChildren(...sortStandings(agents).map((a) => {
    const li = document.createElement('li');
    const who = span('who');
    who.append(sheepHead(a.color, !a.alive), span('name', a.name));
    if (a.winner) who.append(cup());
    li.append(who);
    if (a.left) li.append(span('did', tr('left', 'uscito')));
    li.append(lootRow(a.loot));
    const state = a.left ? tr('left', 'uscito') : a.alive ? tr('alive', 'vivo') : tr('eliminated', 'eliminato');
    li.setAttribute('aria-label', [a.name, ...(a.winner ? [tr('winner', 'vincitore')] : []), state, lootLabel(a.loot.length)].join(', '));
    li.classList.toggle('me', a.you);
    li.classList.toggle('winner', a.winner);
    li.classList.toggle('gone', !inPlay(a));
    return li;
  }));
}

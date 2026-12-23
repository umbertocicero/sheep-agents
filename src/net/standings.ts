import { pointsLabel } from '../game/texts';
import { tr } from '../i18n';
import { compareTally, points } from '../sim/score';
import type { EndReason } from '../sim/types';
import { sheepHead } from './playerHeads';

export interface Standing {
  name: string;
  color: number;
  you: boolean;
  alive: boolean;
  /** Ha lasciato la partita prima della fine, da vivo. */
  left: boolean;
  kills: number;
  innocent: number;
  winner: boolean;
}

const inPlay = (a: Standing): boolean => a.alive && !a.left;

/** Chi ha vinto per primo, poi gli altri ancora vivi, poi gli eliminati: tra i vivi e tra gli eliminati contano i punti. */
export function sortStandings<T extends Standing>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => Number(b.winner) - Number(a.winner) || Number(inPlay(b)) - Number(inPlay(a)) || compareTally(a, b));
}

/** Perché ha vinto chi ha vinto: chi ha più punti può perdere, e va detto. */
export function winReason(reason: EndReason, agents: readonly Standing[]): string {
  const w = agents.find((a) => a.winner);
  if (reason === 'all-dead') return tr('No agents left alive: nobody wins.', 'Nessun agente è rimasto vivo: non vince nessuno.');
  if (reason === 'timeout-draw' || !w) return tr('Time is up: the agents still alive are tied.', 'Tempo scaduto: gli agenti ancora vivi sono in parità.');
  const beaten = agents.some((a) => points(a) > points(w));
  if (reason === 'last-standing') {
    const even = beaten ? tr(', even with fewer points', ', anche con meno punti') : '';
    return w.you
      ? tr(`You are the last agent alive, so you win${even}.`, `Sei l’ultimo agente vivo: vinci tu${even}.`)
      : tr(`${w.name} is the last agent alive, so they win${even}.`, `${w.name} è l’ultimo agente vivo: vince${even}.`);
  }
  const tied = agents.some((a) => a !== w && inPlay(a) && points(a) === points(w));
  const most = tied ? tr('most agents eliminated', 'più agenti eliminati, a pari punti') : tr('the most points', 'più punti');
  return w.you
    ? tr(`Time is up: among the agents still alive, you have ${most}.`, `Tempo scaduto: tra gli agenti ancora vivi, tu hai ${most}.`)
    : tr(`Time is up: among the agents still alive, ${w.name} has ${most}.`, `Tempo scaduto: tra gli agenti ancora vivi, ${w.name} ha ${most}.`);
}

const CUP = `
<g stroke="#3a2a1e" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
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

/** Classifica di fine partita, la stessa da soli e online, con la coppa a chi ha vinto. */
export function paintStandings(list: HTMLElement, agents: readonly Standing[]): void {
  list.replaceChildren(...sortStandings(agents).map((a) => {
    const li = document.createElement('li');
    const who = span('who');
    who.append(sheepHead(a.color, !a.alive), span('name', a.name));
    if (a.winner) who.append(cup());
    const parts: string[] = [];
    if (a.kills) parts.push(a.kills === 1 ? tr('1 agent', '1 agente') : tr(`${a.kills} agents`, `${a.kills} agenti`));
    if (a.innocent) parts.push(tr(`${a.innocent} real sheep`, a.innocent === 1 ? '1 pecora vera' : `${a.innocent} pecore vere`));
    parts.push(a.left ? tr('left', 'uscito') : a.alive ? tr('alive', 'vivo') : tr('eliminated', 'eliminato'));
    li.append(who, span('did', parts.join(' · ')), span('pts', pointsLabel(points(a))));
    li.classList.toggle('me', a.you);
    li.classList.toggle('winner', a.winner);
    li.classList.toggle('gone', !inPlay(a));
    return li;
  }));
}

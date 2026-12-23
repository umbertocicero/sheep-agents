import { pointsLabel } from '../game/texts';
import { tr } from '../i18n';
import { leadPoints, pointsNumber } from '../sim/score';

/** Un colore per giocatore, tutti abbastanza chiari per il testo scuro. */
export const PLAYER_COLORS = ['#ff7f6e', '#5fb4ff', '#ffdf4a', '#74d656', '#c99cff', '#ffa733', '#3fd3c6', '#ff9fd8'];

// Testina originale: muso scuro, ciuffo di lana e occhiali da agente. Da eliminata perde gli occhiali e viene sbarrata.
const HEAD = `
<circle class="disc" cx="32" cy="32" r="30" stroke="#3a2a1e" stroke-width="3"/>
<g stroke="#3a2a1e" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">
  <path d="M18 29C9 25 4 29 4 34c5 5 11 4 16 0z" fill="#5b4f52"/>
  <path d="M46 29c9-4 14 0 14 5-5 5-11 4-16 0z" fill="#5b4f52"/>
  <path d="M32 19c10 0 15 6 14.500 15-.4 12-6 22-14.500 22S17.900 46 17.500 34C17 25 22 19 32 19z" fill="#5b4f52"/>
</g>
<path d="M8 32c3-2 6-2 9 0-3 2-6 2-9 0zM56 32c-3-2-6-2-9 0 3 2 6 2 9 0z" fill="#c98088"/>
<ellipse cx="32" cy="46" rx="9.500" ry="7.500" fill="#75676a"/>
<path d="M29 42.500h6L32 46z" fill="#e79aa0" stroke="#e79aa0" stroke-width="1.500" stroke-linejoin="round"/>
<g class="shades">
  <path d="M27 50c4 2.500 8 1.500 10.500-1.500" fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round"/>
  <path d="M16 29.500h32v3c0 5-3 7.500-7 7.500s-7-2.500-7.500-6h-3c-.5 3.500-3.500 6-7.500 6s-7-2.500-7-7.500z" fill="#17131a" stroke="#17131a" stroke-width="1.500" stroke-linejoin="round"/>
  <path d="M20 32l4 5M24.500 32l2.500 3M37 32l4 5M41.500 32l2.500 3" stroke="#8fa6c4" stroke-width="1.700" stroke-linecap="round"/>
</g>
<g class="ko" fill="none" stroke-linecap="round">
  <path d="M21.500 31l6 6m0-6l-6 6M36.500 31l6 6m0-6l-6 6" stroke="#fff" stroke-width="2.800"/>
  <path d="M28 52c2.500-2 5.500-2 8 0" stroke="#fff" stroke-width="2.200"/>
</g>
<path d="M17 28c-5 0-7-5-4-8-2-5 3-9 7-7 1-5 8-7 12-3 4-4 11-2 12 3 4-2 9 2 7 7 3 3 1 8-4 8-2 3-7 3-9 0-3 3-9 3-12 0-2 3-7 3-9 0z" fill="#fffaf0" stroke="#3a2a1e" stroke-width="2.400" stroke-linejoin="round"/>
<path d="M20 20c1-3 5-3 6 0M30 16c1-3 5-3 6 0M37 22c1-3 5-3 6 0" fill="none" stroke="#d9ccb8" stroke-width="2" stroke-linecap="round"/>
<g class="slash" stroke-linecap="round">
  <path d="M11 53L53 11" stroke="#fff" stroke-width="10"/>
  <path d="M11 53L53 11" stroke="#e0452b" stroke-width="6"/>
</g>`;

/** Testina di pecora del colore di un giocatore. */
export function sheepHead(color: number, out = false): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('class', out ? 'head out' : 'head');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = HEAD;
  svg.querySelector('.disc')!.setAttribute('fill', PLAYER_COLORS[color % PLAYER_COLORS.length]);
  return svg;
}

/** Una riga dell'elenco. */
export interface StripRow {
  id: number;
  name: string;
  color: number;
  me: boolean;
  out: boolean;
  /** Scollegato: lampeggia. */
  away: boolean;
  points: number;
}

/**
 * Elenco degli agenti in partita con i loro punti, da soli e online: chi viene eliminato o esce resta, sbarrato;
 * chi è scollegato lampeggia; chi è in testa ha i punti dorati.
 */
export class PlayerStrip {
  private readonly rows = new Map<number, HTMLElement>();

  constructor(private readonly list: HTMLElement) {}

  sync(players: readonly StripRow[]): void {
    for (const [id, row] of this.rows) {
      if (players.some((p) => p.id === id) || row.classList.contains('out')) continue;
      row.classList.remove('away', 'lead');
      row.classList.add('out');
      row.setAttribute('aria-label', `${row.querySelector('span')!.textContent}, ${tr('left', 'uscito')}`);
    }
    const lead = leadPoints(players);
    for (const p of players) {
      let row = this.rows.get(p.id);
      if (!row) {
        row = document.createElement('li');
        row.style.setProperty('--c', PLAYER_COLORS[p.color % PLAYER_COLORS.length]);
        const name = document.createElement('span');
        name.textContent = p.name;
        row.append(sheepHead(p.color), name, document.createElement('b'));
        row.classList.toggle('me', p.me);
        this.rows.set(p.id, row);
        this.list.append(row);
      }
      row.querySelector('b')!.textContent = pointsNumber(p.points);
      row.classList.toggle('out', p.out);
      row.classList.toggle('away', p.away);
      row.classList.toggle('lead', !p.out && p.points === lead);
      const state = p.out ? `, ${tr('eliminated', 'eliminato')}` : p.away ? `, ${tr('offline', 'scollegato')}` : '';
      row.setAttribute('aria-label', `${p.name}, ${pointsLabel(p.points)}${state}`);
    }
    this.list.style.setProperty('--n', String(this.rows.size));
  }

  /** Vuota l'elenco, anche dalle righe della partita precedente. */
  clear(): void {
    this.rows.clear();
    this.list.replaceChildren();
  }
}

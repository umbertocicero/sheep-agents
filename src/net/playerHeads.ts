import { tr } from '../i18n';

/** Un colore per giocatore, tutti abbastanza chiari per il testo scuro. */
export const PLAYER_COLORS = ['#ff7f6e', '#5fb4ff', '#ffdf4a', '#74d656', '#c99cff', '#ffa733', '#3fd3c6', '#ff9fd8'];

// Testina originale: muso pesca come quello delle pecore, ciuffo di lana e occhiali da agente. Da eliminata perde gli occhiali e viene sbarrata.
const HEAD = `
<circle class="disc" cx="32" cy="32" r="30" stroke="#221d29" stroke-width="3"/>
<g stroke="#221d29" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">
  <path d="M18 29C9 25 4 29 4 34c5 5 11 4 16 0z" fill="#d9a083"/>
  <path d="M46 29c9-4 14 0 14 5-5 5-11 4-16 0z" fill="#d9a083"/>
  <path d="M32 19c10 0 15 6 14.500 15-.4 12-6 22-14.500 22S17.900 46 17.500 34C17 25 22 19 32 19z" fill="#d9a083"/>
</g>
<path d="M8 32c3-2 6-2 9 0-3 2-6 2-9 0zM56 32c-3-2-6-2-9 0 3 2 6 2 9 0z" fill="#c9776c"/>
<ellipse cx="32" cy="46" rx="9.500" ry="7.500" fill="#e8b99e"/>
<path d="M29 42.500h6L32 46z" fill="#b9645c" stroke="#b9645c" stroke-width="1.500" stroke-linejoin="round"/>
<g class="shades">
  <path d="M27 50c4 2.500 8 1.500 10.500-1.500" fill="none" stroke="#221d29" stroke-width="2.200" stroke-linecap="round"/>
  <path d="M16 29.500h32v3c0 5-3 7.500-7 7.500s-7-2.500-7.500-6h-3c-.5 3.500-3.500 6-7.500 6s-7-2.500-7-7.500z" fill="#17131a" stroke="#17131a" stroke-width="1.500" stroke-linejoin="round"/>
  <path d="M20 32l4 5M24.500 32l2.500 3M37 32l4 5M41.500 32l2.500 3" stroke="#8fa6c4" stroke-width="1.700" stroke-linecap="round"/>
</g>
<g class="ko" fill="none" stroke-linecap="round">
  <path d="M21.500 31l6 6m0-6l-6 6M36.500 31l6 6m0-6l-6 6" stroke="#221d29" stroke-width="2.800"/>
  <path d="M28 52c2.500-2 5.500-2 8 0" stroke="#221d29" stroke-width="2.200"/>
</g>
<path d="M17 28c-5 0-7-5-4-8-2-5 3-9 7-7 1-5 8-7 12-3 4-4 11-2 12 3 4-2 9 2 7 7 3 3 1 8-4 8-2 3-7 3-9 0-3 3-9 3-12 0-2 3-7 3-9 0z" fill="#fffaf0" stroke="#221d29" stroke-width="2.400" stroke-linejoin="round"/>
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

// Occhiali da agente con le lenti del colore di chi li portava, bordati di bianco come un adesivo: si leggono su ogni sfondo.
const SHADES = `
<g stroke-linejoin="round" stroke-linecap="round">
  <path class="edge" d="M4 5h36v4c0 7-4 10-9 10s-7-4-7.500-8h-3C20 15 18 19 13 19S4 16 4 9z" fill="#fff" stroke="#fff" stroke-width="7"/>
  <path d="M4 5h36v4c0 7-4 10-9 10s-7-4-7.500-8h-3C20 15 18 19 13 19S4 16 4 9z" fill="#221d29" stroke="#221d29" stroke-width="3"/>
  <path class="lens" d="M6.500 7.500h12c0 6-2 9-5.500 9s-6.500-3-6.500-9zM25.500 7.500h12c0 6-3 9-6.500 9s-5.500-3-5.500-9z"/>
  <path d="M10 9.500l2.500 4M29 9.500l2.500 4" stroke="#fff" stroke-width="2"/>
</g>`;

/** Gli occhiali presi a un agente eliminato, del suo colore. */
export function shades(color: number): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 44 24');
  svg.setAttribute('class', 'shades-won');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = SHADES;
  svg.querySelector('.lens')!.setAttribute('fill', PLAYER_COLORS[color % PLAYER_COLORS.length]);
  return svg;
}

/** Le uccisioni di un agente: un paio di occhiali per ognuna. */
export function lootRow(loot: readonly number[]): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = 'loot';
  el.append(...loot.map(shades));
  return el;
}

/** Le uccisioni a parole, per chi usa un lettore di schermo. */
export function lootLabel(n: number): string {
  return n === 1 ? tr('1 agent eliminated', '1 agente eliminato') : tr(`${n} agents eliminated`, `${n} agenti eliminati`);
}

/** Gli occhiali appena presi da chi gioca partono grandi da sopra il mirino e volano nell'elenco. */
function fly(el: SVGSVGElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  const big = 130 / r.width;
  const from = `translate(${innerWidth / 2 - r.left - r.width / 2}px, ${innerHeight * 0.36 - r.top - r.height / 2}px)`;
  el.animate([
    { transform: `${from} scale(0)`, easing: 'cubic-bezier(0.2, 1.6, 0.4, 1)' },
    { transform: `${from} scale(${big})`, offset: 0.25 },
    { transform: `${from} scale(${big})`, offset: 0.55, easing: 'cubic-bezier(0.5, 0, 0.3, 1)' },
    { transform: 'none' },
  ], { duration: 1300 });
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
  /** Colori degli agenti che ha eliminato, in ordine. */
  loot: readonly number[];
}

/** Per quanto i nomi restano in vista (ms): a inizio partita, quando succede qualcosa, toccando l'elenco. */
const HELLO = 6000;
const NEWS = 3500;
const PEEK = 4000;
/** Un tocco, non un pollice che cammina: breve (ms) e fermo (px). */
const TAP_MS = 250;
const TAP_PX = 12;

/**
 * Un tocco sull'elenco mostra tutti i nomi. Si ascolta dalla finestra: l'elenco non deve fermare il dito,
 * perché lì sopra si può appoggiare il joystick.
 */
export function peekNames(list: HTMLElement): void {
  let down: PointerEvent | null = null;
  let timer = 0;
  window.addEventListener('pointerdown', (e) => {
    const r = list.getBoundingClientRect();
    const on = e.clientX < r.right + TAP_PX && e.clientY > r.top && e.clientY < r.bottom;
    down = on ? e : null;
  }, true);
  window.addEventListener('pointerup', (e) => {
    const d = down;
    if (!d || d.pointerId !== e.pointerId) return;
    down = null;
    if (e.timeStamp - d.timeStamp > TAP_MS || Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) > TAP_PX) return;
    clearTimeout(timer);
    list.classList.add('wide');
    timer = window.setTimeout(() => list.classList.remove('wide'), PEEK);
  }, true);
}

/**
 * Elenco degli agenti in partita, da soli e online, con gli occhiali presi a chi hanno eliminato: chi viene eliminato
 * o esce resta, sbarrato; chi è scollegato lampeggia. Sul telefono restano le testine, e un nome esce quando serve (`tell`).
 */
export class PlayerStrip {
  private readonly rows = new Map<number, HTMLElement>();
  private readonly told = new Map<HTMLElement, number>();

  constructor(private readonly list: HTMLElement) {}

  sync(players: readonly StripRow[]): void {
    for (const [id, row] of this.rows) {
      if (players.some((p) => p.id === id) || row.classList.contains('out')) continue;
      row.classList.remove('away');
      row.classList.add('out');
      this.tell(row, NEWS);
      row.setAttribute('aria-label', `${row.querySelector('span')!.textContent}, ${tr('left', 'uscito')}`);
    }
    for (const p of players) {
      let row = this.rows.get(p.id);
      const known = !!row;
      if (!row) {
        row = document.createElement('li');
        row.style.setProperty('--c', PLAYER_COLORS[p.color % PLAYER_COLORS.length]);
        const name = document.createElement('span');
        name.textContent = p.name;
        row.append(sheepHead(p.color), name, lootRow([]));
        row.classList.toggle('me', p.me);
        this.rows.set(p.id, row);
        this.list.append(row);
        this.tell(row, HELLO);
      }
      const won = row.querySelector('.loot')!;
      for (const color of p.loot.slice(won.childElementCount)) {
        const el = shades(color);
        won.append(el);
        if (known) this.tell(row, NEWS);
        // Chi entra a partita iniziata li trova già al loro posto.
        if (!known) continue;
        if (p.me) fly(el);
        else el.classList.add('new');
      }
      if (known && p.out && !row.classList.contains('out')) this.tell(row, NEWS);
      row.classList.toggle('out', p.out);
      row.classList.toggle('away', p.away);
      const state = p.out ? `, ${tr('eliminated', 'eliminato')}` : p.away ? `, ${tr('offline', 'scollegato')}` : '';
      row.setAttribute('aria-label', `${p.name}, ${lootLabel(p.loot.length)}${state}`);
    }
    this.list.style.setProperty('--n', String(this.rows.size));
  }

  /** Fa uscire il nome accanto alla testina, per un po'. */
  private tell(row: HTMLElement, ms: number): void {
    clearTimeout(this.told.get(row));
    row.classList.add('show');
    this.told.set(row, window.setTimeout(() => row.classList.remove('show'), ms));
  }

  /** Vuota l'elenco, anche dalle righe della partita precedente. */
  clear(): void {
    for (const t of this.told.values()) clearTimeout(t);
    this.told.clear();
    this.rows.clear();
    this.list.replaceChildren();
  }
}

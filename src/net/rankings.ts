import { tr } from '../i18n';
import { lootLabel, shades } from './playerHeads';
import { RANK, RANK_KEY_RE, type RankMeasure, type RankRow, type Rankings } from './protocol';
import { cup } from './standings';
import { randomId } from './telemetry';

const KEY = 'sheep-agents-rank';
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Il segreto di questo telefono, oppure null se non partecipa: senza, i risultati non entrano nelle classifiche. */
export function rankKey(): string | null {
  try {
    const k = localStorage.getItem(KEY);
    return k && RANK_KEY_RE.test(k) ? k : null;
  } catch {
    return null;
  }
}

export function joinRanks(): void {
  try {
    if (!rankKey()) localStorage.setItem(KEY, randomId());
  } catch {
    /* navigazione privata: si gioca senza classifiche */
  }
}

async function post(path: string, key: string | null): Promise<Response> {
  const r = await fetch(`/api/ranks${path}`, { method: 'POST', body: key ?? '' });
  if (!r.ok) throw new Error(`Il server ha risposto ${r.status}`);
  return r;
}

function part(className: string, ...content: (string | Node)[]): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.append(...content);
  return el;
}

const percent = (r: RankRow): string => `${Math.round((r.wins / r.played) * 100)}%`;
const matches = (n: number): string => (n === 1 ? tr('1 match', '1 partita') : tr(`${n} matches`, `${n} partite`));
const wins = (n: number): string => (n === 1 ? tr('1 win', '1 vittoria') : tr(`${n} wins`, `${n} vittorie`));

function paintRow(r: RankRow, m: RankMeasure): HTMLLIElement {
  const li = document.createElement('li');
  li.classList.toggle('me', r.you);
  li.classList.toggle('first', r.place === 1);
  const trophy = cup();
  trophy.removeAttribute('aria-label');
  const name = r.you ? `${r.name} (${tr('you', 'tu')})` : r.name;
  li.append(
    part('place', String(r.place)), part('name', name), part('played', matches(r.played)),
    part(m === 'wins' ? 'on' : '', trophy, String(r.wins)), part(m === 'kills' ? 'on' : '', shades(0), String(r.kills)),
    part(m === 'rate' ? 'on rate' : 'rate', percent(r)),
  );
  li.setAttribute('aria-label', [r.place, name, wins(r.wins), lootLabel(r.kills), percent(r), matches(r.played)].join(', '));
  return li;
}

/** Classifiche dei giocatori online, su più partite: la fine di ogni partita sta in `standings.ts`. */
export class RankScreen {
  private period: keyof Rankings = 'week';
  private measure: RankMeasure = 'wins';
  private data: Rankings | null = null;
  private failed = false;
  /** Uscire cancella tutto: si chiede di toccare due volte. */
  private sure = false;
  /** Chi è in una stanza lo dice al server: vale dalla partita in corso. */
  onChange: (key: string | null) => void = () => undefined;
  /** Vale solo l'ultima richiesta. */
  private turn = 0;

  constructor(private readonly show: (id: string, on: boolean) => void, private readonly click: () => void) {
    this.choices('ranks-period', (v) => (this.period = v as keyof Rankings));
    this.choices('ranks-measure', (v) => (this.measure = v as RankMeasure));
    $('ranks-close').addEventListener('click', () => {
      click();
      this.close();
    });
    $('ranks-join').addEventListener('click', () => {
      click();
      void this.join();
    });
  }

  private choices(id: string, pick: (v: string) => void): void {
    for (const b of Array.from($(id).querySelectorAll('button'))) {
      b.addEventListener('click', () => {
        this.click();
        pick(b.dataset.v!);
        this.sure = false;
        this.paint();
        $('ranks-list').parentElement!.scrollTop = 0;
      });
    }
  }

  async open(): Promise<void> {
    this.click();
    this.sure = false;
    // Chi ha appena giocato si cerca qui: la percentuale di vittorie vuole più partite.
    this.period = 'week';
    this.measure = 'wins';
    this.show('ranks', true);
    $('ranks-list').parentElement!.scrollTop = 0;
    await this.load();
  }

  close(): void {
    this.turn++;
    this.show('ranks', false);
  }

  private async load(): Promise<void> {
    const mine = ++this.turn;
    this.failed = false;
    this.paint();
    let data: Rankings | null = null;
    try {
      data = (await (await post('', rankKey())).json()) as Rankings;
    } catch {
      /* lo dice `failed` */
    }
    if (mine !== this.turn) return;
    this.failed = !data;
    this.data = data;
    this.paint();
  }

  private async join(): Promise<void> {
    const key = rankKey();
    if (!key) {
      joinRanks();
      this.onChange(rankKey());
      this.paint();
      return;
    }
    if (!this.sure) {
      this.sure = true;
      this.paint();
      return;
    }
    this.sure = false;
    try {
      await post('/leave', key);
      // Solo se il server ha cancellato: la chiave è l'unico modo di chiederglielo.
      localStorage.removeItem(KEY);
      this.onChange(null);
      this.data = null;
      await this.load();
    } catch {
      this.paint();
      $('ranks-note').textContent = tr("Couldn't remove you. Try again shortly.", 'Non riesco a toglierti. Riprova tra poco.');
    }
  }

  private paint(): void {
    for (const [id, v] of [['ranks-period', this.period], ['ranks-measure', this.measure]]) {
      for (const b of Array.from($(id).querySelectorAll('button'))) {
        b.classList.toggle('sel', b.dataset.v === v);
        b.setAttribute('aria-pressed', String(b.dataset.v === v));
      }
    }
    const board = this.data?.[this.period][this.measure];
    const rows = board?.top.map((r) => paintRow(r, this.measure)) ?? [];
    // La propria riga resta sempre in vista (`position: sticky`), anche quando è più in basso delle altre.
    if (board?.me && !board.top.some((r) => r.you)) rows.push(paintRow(board.me, this.measure));
    $('ranks-list').replaceChildren(...rows);
    $('ranks-note').textContent = this.note(rows.length);
    const join = $('ranks-join');
    const inside = rankKey() !== null;
    join.textContent = !inside ? tr('Join the rankings', 'Entra in classifica')
      : this.sure ? tr('Sure? This deletes your results', 'Sicuro? Cancelli i tuoi risultati') : tr('Leave the rankings', 'Esci dalla classifica');
    join.classList.toggle('primary', !inside);
    this.show('ranks-join', !!this.data);
  }

  private note(rows: number): string {
    if (this.failed) return tr('Rankings are not available right now.', 'Le classifiche ora non sono disponibili.');
    if (!this.data) return tr('Loading…', 'Carico…');
    const rule = this.measure === 'rate'
      ? tr(`From ${RANK.minPlayed} online matches up, with at least ${RANK.minPeople} people.`, `Da ${RANK.minPlayed} partite online in su, con almeno ${RANK.minPeople} persone.`)
      : tr(`Online matches with at least ${RANK.minPeople} people count.`, `Contano le partite online con almeno ${RANK.minPeople} persone.`);
    const who = rankKey() ? '' : ` ${tr('If you join, everyone can see your name and results.', 'Se entri, tutti vedono il tuo nome e i tuoi risultati.')}`;
    return `${rows ? '' : `${tr('Nobody here yet: the first place is free!', 'Ancora nessuno: il primo posto è libero!')} `}${rule}${who}`;
  }
}

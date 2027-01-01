import './panel.css';
import type { RankedPlayer } from '../../server/ranks';
import type { LiveNow, PanelData, StoredMatch } from '../../server/stats';
import { parseMatchStats } from '../sim/matchStats';
import { bars, card, columns, el, empty, table } from './charts';
import { bots, durations, happenings, moves, overview, pick, seeds, timeline, type Filter, type Share } from './summary';

/** Pannello di controllo, solo per chi ha la chiave. È in italiano: non fa parte del gioco. */

const ONLINE_SITE = 'https://sheep-agents.ucicero.workers.dev';
const KEY = 'sheep-agents-panel-key';
/** Ogni quanto si aggiorna chi è collegato (ms). */
const LIVE_EVERY = 20_000;
/** Sotto questo numero di casi una percentuale inganna. */
const FEW = 10;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

let key = '';
let data: PanelData | null = null;
let simulated: StoredMatch[] | null = null;
let simulatedName = '';

// ------------------------------------------------------------ numeri

const n1 = (v: number | null): string => (v === null ? '—' : v.toLocaleString('it', { maximumFractionDigits: 1 }));
const pct = (s: Share): string => (s.of ? `${Math.round((s.yes / s.of) * 100)}%` : '—');
/** Con pochi casi si dice quanti sono. */
const pctOf = (s: Share): string => (s.of && s.of < FEW ? `${pct(s)} (${s.yes} su ${s.of})` : pct(s));
const clock = (s: number | null): string => (s === null ? '—' : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`);

const PROFILES: Record<string, string> = {
  cautious: 'Prudente', aggressive: 'Aggressivo', paranoid: 'Paranoico', investigator: 'Investigatore', mimic: 'Mimetico',
};
const LEVELS: Record<string, string> = { easy: 'Facile', medium: 'Normale', hard: 'Difficile' };
const SOURCES = { solo: 'Da soli', online: 'Online', sim: 'Simulata' };
const OUTCOMES = { 'last-standing': 'Finita', 'all-dead': 'Nessun vivo', quit: 'Interrotta' };

// ------------------------------------------------------------ disegno

function paintLive(l: LiveNow): void {
  const hero = el('div', 'hero');
  const total = l.menu + l.solo + l.lobby + l.playing;
  hero.append(el('b', '', String(total)), el('span', '', total === 1 ? 'persona collegata adesso' : 'persone collegate adesso'));
  const where = el('dl', 'where');
  const rows: [string, number][] = [
    ['nel menu', l.menu], ['in partita da soli', l.solo], ['in attesa in una stanza', l.lobby], ['in partita online', l.playing], [l.rooms === 1 ? 'stanza aperta' : 'stanze aperte', l.rooms],
  ];
  for (const [name, n] of rows) {
    const d = el('div');
    d.append(el('dt', '', name), el('dd', '', String(n)));
    where.append(d);
  }
  $('live').replaceChildren(hero, where);
}

function tile(value: string, name: string): HTMLElement {
  const t = el('div', 'card tile');
  t.append(el('b', '', value), el('span', '', name));
  return t;
}

/** I nomi in classifica li scrive chi gioca e li vedono tutti: da qui si possono nascondere. */
function rankedCard(list: readonly RankedPlayer[]): HTMLElement {
  const c = card('Nomi in classifica', 'Chi ha scelto di comparire, dal più recente. Un nome nascosto non lo vede più nessuno, neanche se gioca ancora.', true);
  const box = table(['Nome', 'Partite', 'Vittorie', 'Agenti presi', ''], list.map((p) => [p.name, String(p.played), String(p.wins), String(p.kills), '']));
  Array.from(box.querySelectorAll('tbody tr')).forEach((row, i) => {
    const p = list[i];
    const b = el('button', '', p.hidden ? 'Mostra' : 'Nascondi');
    b.type = 'button';
    b.addEventListener('click', () => {
      b.disabled = true;
      ask('hide', { n: p.n, hidden: !p.hidden }).then(load, failed);
    });
    row.lastElementChild!.append(b);
  });
  c.append(box);
  return c;
}

function paint(): void {
  const days = Number($<HTMLSelectElement>('f-days').value);
  const source = $<HTMLSelectElement>('f-source');
  const filter: Filter = { source: simulated ? 'all' : (source.value as Filter['source']), difficulty: $<HTMLSelectElement>('f-difficulty').value as Filter['difficulty'] };
  source.disabled = $<HTMLSelectElement>('f-days').disabled = !!simulated;
  $('notice').hidden = !simulated;
  if (simulated) $('notice').querySelector('span')!.textContent = `Stai guardando ${simulated.length} partite simulate da ${simulatedName}: non sono persone vere.`;

  const stored = pick(simulated ?? data?.matches ?? [], filter);
  const list = stored.map((m) => m.stats);
  const o = overview(list);
  const out: HTMLElement[] = [];

  const tiles = el('div', 'tiles');
  tiles.append(
    tile(o.matches.toLocaleString('it'), 'partite'),
    tile(clock(o.duration), 'durata tipica di una partita finita'),
    tile(pctOf(o.abandoned), 'interrotte da vivi'),
    tile(pctOf(o.wins), simulated ? 'vittorie del giocatore finto' : 'vittorie di chi gioca'),
    tile(n1(o.innocent), 'pecore vere colpite a partita'),
    tile(n1(o.innocentByBots), 'di queste, colpite dai bot'),
  );
  if (!simulated) tiles.append(tile(n1(o.fps), 'fotogrammi al secondo'));
  out.push(tiles);

  if (!simulated && data) {
    const slots = timeline(stored, data.peaks, days, data.now);
    const name = (t: number): string => new Date(t).toLocaleString('it', days === 1 ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: 'numeric', month: 'short' });
    const short = (t: number): string => new Date(t).toLocaleString('it', days === 1 ? { hour: '2-digit' } : { day: 'numeric', month: 'numeric' });
    const every = Math.ceil(slots.length / 7);
    const labels = slots.map((s) => name(s.start));
    const ticks = slots.map((s, i) => ((slots.length - 1 - i) % every === 0 ? short(s.start) : ''));
    const when = days === 1 ? 'ora' : 'giorno';
    const people = card('Persone insieme', `Il massimo raggiunto ogni ${when}, da soli e online. Non segue i filtri sulle partite.`);
    people.append(...columns(labels, ticks, [{ name: 'Persone', color: '--solo', values: slots.map((s) => s.peak) }]));
    const games = card('Partite', `Per ${when}. Il conto parte dal 23 dicembre 2026.`);
    games.append(...columns(labels, ticks, [
      { name: 'Da soli', color: '--solo', values: slots.map((s) => s.solo) },
      { name: 'Online', color: '--online', values: slots.map((s) => s.online) },
    ]));
    out.push(people, games);
  }

  if (!list.length) {
    const c = card(simulated || data?.matches.length ? 'Nessuna partita con questi filtri' : 'Ancora nessuna partita', '', true);
    c.append(empty(simulated || data?.matches.length ? 'Prova ad allargare i filtri.' : 'Le partite compaiono qui appena qualcuno ne gioca una, da solo o online.'));
    $('charts').replaceChildren(...out, c);
    return;
  }

  const mv = moves(list);
  const used = card('Mosse usate', `In quante partite ogni giocatore le usa almeno una volta. Giocatori contati: ${o.people.toLocaleString('it')}.`);
  used.append(bars(mv.map((m) => ({ name: m.name, part: m.used.of ? m.used.yes / m.used.of : 0, detail: `${m.used.yes} giocatori su ${m.used.of}` }))));
  const hap = happenings(list);
  const seen = card('Cosa succede in partita', 'Quante partite arrivano a vedere ogni cosa.');
  seen.append(bars(hap.map((h) => ({ name: h.name, part: h.seen.of ? h.seen.yes / h.seen.of : 0, detail: `${h.seen.yes} partite su ${h.seen.of}` }))));
  out.push(used, seen);

  const work = card('Le mosse aiutano a vincere?', 'È un indizio, non una prova: chi resta vivo più a lungo ha anche più tempo per usarle.', true);
  work.append(table(['Mossa', 'Al minuto', 'Vince chi la usa', 'Vince chi non la usa'], mv.map((m) => [
    m.name, m.perMinute === null ? '—' : `${n1(m.perMinute)} ${m.unit}`, pctOf(m.winsWith), pctOf(m.winsWithout),
  ])));
  out.push(work);

  const dur = durations(list);
  const len = card('Quanto durano', 'Minuti di gioco. Interrotte: chi giocava era ancora vivo.');
  const range = dur.map((b) => (b.to === Infinity ? `${b.from} minuti o più` : `da ${b.from} a ${b.to} minuti`));
  len.append(...columns(range, dur.map((b) => (b.to === Infinity ? `${b.from}+` : `${b.from}–${b.to}`)), [
    { name: 'Finite', color: '--solo', values: dur.map((b) => b.finished) },
    { name: 'Interrotte', color: '--online', values: dur.map((b) => b.quit) },
  ]));
  out.push(len);

  const bt = bots(list);
  const b = card('Bot per carattere', 'Solo partite finite. Le pecore vere colpite sono i loro errori.');
  b.append(bt.length ? table(['Carattere', 'Vittorie', 'Vivo per', 'Agenti presi', 'Pecore vere', 'Colpi a segno'], bt.map((r) => [
    PROFILES[r.profile] ?? r.profile, pctOf(r.wins), clock(r.lived), n1(r.kills), n1(r.innocent), pctOf(r.accuracy),
  ])) : empty('Nessun bot in queste partite.'));
  out.push(b);

  const sd = seeds(list).slice(0, 15);
  if (sd.length) {
    const c = card('Seed più sbilanciati', 'Seed giocati almeno 3 volte: in cima quelli in cui si vince molto più o molto meno del solito.', true);
    c.append(table(['Seed', 'Partite', 'Vittorie', 'Pecore vere colpite', 'Durata'], sd.map((s) => [String(s.seed), String(s.matches), pctOf(s.wins), n1(s.innocent), clock(s.duration)])));
    out.push(c);
  }

  if (!simulated && data?.ranked?.length) out.push(rankedCard(data.ranked));

  const last = card('Ultime partite', 'Il seed si può scrivere nelle impostazioni del gioco per ritrovare lo stesso gregge.', true);
  last.append(table([simulated ? 'N.' : 'Quando', 'Tipo', 'Bot', 'Esito', 'Durata', 'Giocatori', 'Pecore vere', 'Seed', 'Versione'], stored.slice(0, 25).map(({ at, stats: s }, i) => [
    simulated ? String(i + 1) : new Date(at).toLocaleString('it', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    s.player ?? SOURCES[s.source], s.difficulty ? (LEVELS[s.difficulty] ?? s.difficulty) : '—', OUTCOMES[s.outcome], clock(s.duration),
    String(s.agents.filter((a) => a.kind === 'human').length), String(s.agents.reduce((n, a) => n + a.innocent, 0)), String(s.seed), s.version?.slice(0, 5) ?? '—',
  ])));
  out.push(last);
  $('charts').replaceChildren(...out);
}

// ------------------------------------------------------------ dati

class Refused extends Error {}

async function ask<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(`/api/stats/${path}`, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers: { authorization: `Bearer ${key}` }, cache: 'no-store' });
  if (r.status === 401) throw new Refused('Chiave sbagliata.');
  if (r.status === 503) throw new Refused('Il pannello è spento: su questo sito manca la chiave.');
  if (!r.ok) throw new Error(`Il server ha risposto ${r.status}.`);
  return (await r.json()) as T;
}

function failed(e: unknown): void {
  const text = e instanceof Error ? e.message : String(e);
  if (e instanceof Refused) {
    forget();
    $('login-error').textContent = text;
  } else $('status').textContent = `Non aggiornato: ${text}`;
}

const updated = (): void => {
  $('status').textContent = `Aggiornato alle ${new Date().toLocaleTimeString('it', { hour: '2-digit', minute: '2-digit' })}${data?.more ? ` · solo le ultime ${data.matches.length} partite` : ''}`;
};

/** Se si cambia periodo in fretta vale solo l'ultima richiesta. */
let turn = 0;
async function load(): Promise<void> {
  const mine = ++turn;
  $('charts').classList.add('stale');
  try {
    const d = await ask<PanelData>(`panel?days=${$<HTMLSelectElement>('f-days').value}`);
    if (mine !== turn) return;
    data = d;
    try {
      localStorage.setItem(KEY, key);
    } catch {
      /* navigazione privata: la chiave si chiede ogni volta */
    }
    show(true);
    paintLive(d.live);
    paint();
    updated();
  } catch (e) {
    if (mine === turn) failed(e);
  } finally {
    if (mine === turn) $('charts').classList.remove('stale');
  }
}

async function tick(): Promise<void> {
  if (!key || !data || document.hidden) return;
  const mine = turn;
  try {
    const l = await ask<LiveNow>('now');
    if (mine === turn) paintLive(l);
  } catch (e) {
    if (mine === turn) failed(e);
  }
}

function show(on: boolean): void {
  $('board').hidden = $('refresh').hidden = $('logout').hidden = !on;
  $('login').hidden = on;
}

function forget(): void {
  turn++;
  key = '';
  data = null;
  simulated = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* non era conservata */
  }
  $('status').textContent = '';
  $('charts').replaceChildren();
  show(false);
}

/** Un file di partite simulate: un elenco di `MatchStats`. */
async function open(file: File): Promise<void> {
  try {
    const raw: unknown = JSON.parse(await file.text());
    if (!Array.isArray(raw)) throw new Error('non è un elenco di partite');
    const good = raw.map(parseMatchStats).filter((s) => s !== null);
    if (!good.length) throw new Error('nessuna partita leggibile');
    simulated = good.map((stats) => ({ at: 0, stats }));
    simulatedName = file.name;
    paint();
    $('status').textContent = good.length < raw.length ? `${raw.length - good.length} partite illeggibili, saltate` : '';
  } catch (e) {
    $('status').textContent = `File non aperto: ${e instanceof SyntaxError ? 'non è un JSON valido' : (e as Error).message}`;
  }
}

// ------------------------------------------------------------ comandi

$('login').addEventListener('submit', (e) => {
  e.preventDefault();
  key = $<HTMLInputElement>('key').value.trim();
  $('login-error').textContent = '';
  $<HTMLInputElement>('key').value = '';
  void load();
});
$('refresh').addEventListener('click', () => void load());
$('logout').addEventListener('click', forget);
$('f-days').addEventListener('change', () => void load());
$('f-source').addEventListener('change', paint);
$('f-difficulty').addEventListener('change', paint);
$('file').addEventListener('change', () => {
  const input = $<HTMLInputElement>('file');
  if (input.files?.[0]) void open(input.files[0]);
  // Così si può riaprire lo stesso file aggiornato.
  input.value = '';
});
$('close-file').addEventListener('click', () => {
  simulated = null;
  paint();
  updated();
});
setInterval(() => void tick(), LIVE_EVERY);
document.addEventListener('visibilitychange', () => void tick());

if (location.hostname.endsWith('.github.io')) {
  // Le statistiche stanno solo sul sito con il server.
  location.replace(`${ONLINE_SITE}/panel${location.hash}`);
} else {
  // Primo accesso con un link: la parte dopo # non arriva mai al server, e si toglie subito dall'indirizzo.
  const given = new URLSearchParams(location.hash.slice(1)).get('key');
  if (given) history.replaceState(null, '', location.pathname);
  try {
    key = given ?? localStorage.getItem(KEY) ?? '';
  } catch {
    key = given ?? '';
  }
  show(false);
  if (key) void load();
}

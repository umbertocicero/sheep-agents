import type { StoredMatch } from '../../server/stats';
import type { AgentStats, MatchStats } from '../sim/matchStats';

/** Conti del pannello: gli stessi per partite vere e simulate. Niente DOM. */

export interface Filter {
  source: 'all' | 'solo' | 'online';
  difficulty: 'all' | 'easy' | 'medium' | 'hard';
}

export function pick(list: readonly StoredMatch[], f: Filter): StoredMatch[] {
  return list.filter(({ stats: s }) => (f.source === 'all' || s.source === f.source) && (f.difficulty === 'all' || s.difficulty === f.difficulty));
}

export const mean = (v: readonly number[]): number | null => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export function median(v: readonly number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Quota da 0 a 1; null senza casi. */
export interface Share {
  yes: number;
  of: number;
}
export const share = <T>(list: readonly T[], test: (x: T) => boolean): Share => ({ yes: list.filter(test).length, of: list.length });

const humans = (s: MatchStats): AgentStats[] => s.agents.filter((a) => a.kind === 'human');
const finished = (s: MatchStats): boolean => s.outcome !== 'quit';
/** Interrotta mentre chi giocava era ancora vivo. Uscire dopo essere stati eliminati è normale. */
const abandoned = (s: MatchStats): boolean => !finished(s) && humans(s).some((a) => a.diedAt === null);

/** Una persona di cui si sa com'è finita: ha vinto, o è stata eliminata. */
const decided = (s: MatchStats, a: AgentStats): boolean => !a.left && (finished(s) || a.diedAt !== null);
const lived = (s: MatchStats, a: AgentStats): number => a.diedAt ?? s.duration;

export interface Overview {
  matches: number;
  people: number;
  /** Mediana e media delle partite finite (s). */
  duration: number | null;
  average: number | null;
  abandoned: Share;
  wins: Share;
  /** Pecore vere colpite in una partita finita: da tutti, e dai soli bot. */
  innocent: number | null;
  innocentByBots: number | null;
  fps: number | null;
}

export function overview(list: readonly MatchStats[]): Overview {
  const done = list.filter(finished);
  const people = list.flatMap((s) => humans(s).map((a) => ({ s, a })));
  const hit = (s: MatchStats, who: (a: AgentStats) => boolean): number => s.agents.filter(who).reduce((n, a) => n + a.innocent, 0);
  return {
    matches: list.length,
    people: people.length,
    duration: median(done.map((s) => s.duration)),
    average: mean(done.map((s) => s.duration)),
    abandoned: share(list, abandoned),
    wins: share(people.filter(({ s, a }) => decided(s, a)), ({ a }) => a.won),
    innocent: mean(done.map((s) => hit(s, () => true))),
    innocentByBots: mean(done.filter((s) => s.agents.some((a) => a.kind === 'bot')).map((s) => hit(s, (a) => a.kind === 'bot'))),
    fps: median(list.flatMap((s) => (s.fps ? [s.fps] : []))),
  };
}

export interface Move {
  name: string;
  used: Share;
  /** Volte al minuto da vivi (o secondi al minuto, per corsa e pascolo). */
  perMinute: number | null;
  unit: 'volte' | 's';
  winsWith: Share;
  winsWithout: Share;
}

const MOVES: { name: string; unit: Move['unit']; of(a: AgentStats): number }[] = [
  { name: 'Brucare', unit: 's', of: (a) => a.grazeTime },
  { name: 'Correre', unit: 's', of: (a) => a.runTime },
  { name: 'Belare', unit: 'volte', of: (a) => a.bleats },
  { name: 'Estrarre la pistola', unit: 'volte', of: (a) => a.draws },
  { name: 'Sparare', unit: 'volte', of: (a) => a.shots },
  { name: 'Saltare', unit: 'volte', of: (a) => a.jumps },
  { name: 'Ballare', unit: 'volte', of: (a) => a.dances },
  { name: 'Lanciare pecore', unit: 'volte', of: (a) => a.throws ?? 0 },
  { name: 'Tosare pecore', unit: 'volte', of: (a) => a.shears ?? 0 },
  { name: 'Dare pecore vere ai lupi', unit: 'volte', of: (a) => a.fed ?? 0 },
];

/** Quanto le persone usano ogni mossa, e quanto vince chi la usa. */
export function moves(list: readonly MatchStats[]): Move[] {
  const people = list.flatMap((s) => humans(s).map((a) => ({ s, a })));
  const known = people.filter(({ s, a }) => decided(s, a));
  const minutes = people.reduce((n, { s, a }) => n + lived(s, a), 0) / 60;
  return MOVES.map(({ name, unit, of }) => ({
    name, unit,
    used: share(people, ({ a }) => of(a) > 0),
    perMinute: minutes > 0 ? people.reduce((n, { a }) => n + of(a), 0) / minutes : null,
    winsWith: share(known.filter(({ a }) => of(a) > 0), ({ a }) => a.won),
    winsWithout: share(known.filter(({ a }) => of(a) === 0), ({ a }) => a.won),
  }));
}

/** Per ogni cosa che può succedere: in quante partite capita e, se si conta, quante volte a partita. */
export function happenings(list: readonly MatchStats[]): { name: string; seen: Share; each: number | null }[] {
  const row = (name: string, test: (s: MatchStats) => boolean, times?: (s: MatchStats) => number) =>
    ({ name, seen: share(list, test), each: times ? mean(list.map(times)) : null });
  const panic = (name: string, kind: keyof MatchStats['panics']) => row(name, (s) => s.panics[kind] > 0, (s) => s.panics[kind]);
  return [
    row('Almeno uno sparo', (s) => s.firstShotAt !== null, (s) => s.agents.reduce((n, a) => n + a.shots, 0)),
    panic('Abbaio del cane', 'bark'),
    panic('Tuono', 'thunder'),
    panic('Gregge spaventato da uno sparo', 'shot'),
    panic('Gregge spaventato da un fulmine', 'bolt'),
    panic('Gregge spaventato da un masso', 'rock'),
    row('Almeno un agente eliminato', (s) => s.firstKillAt !== null, (s) => s.agents.filter((a) => a.diedAt !== null).length),
    row('Oggetti colpiti', (s) => s.propHits > 0, (s) => s.propHits),
    row('Cane abbattuto', (s) => s.dogDownAt !== null),
    row('Fulmini a tempo scaduto', (s) => s.stormAt !== null && !s.volcano),
    row('Vulcano a tempo scaduto', (s) => s.stormAt !== null && s.volcano),
    row('Finale tra soli agenti', (s) => s.finalAt !== null),
  ];
}

const LEVEL_ORDER = ['easy', 'medium', 'hard'] as const;

/** Vittorie di chi gioca e durate, un livello dei bot alla volta. Le partite online senza bot non ne hanno. */
export function levels(list: readonly MatchStats[]): { level: string | null; matches: number; wins: Share; mean: number | null; median: number | null }[] {
  return [...LEVEL_ORDER, null].flatMap((level) => {
    const rows = list.filter((s) => s.difficulty === level);
    if (!rows.length) return [];
    const done = rows.filter(finished).map((s) => s.duration);
    return [{ level, matches: rows.length, wins: overview(rows).wins, mean: mean(done), median: median(done) }];
  });
}

export interface Death {
  x: number;
  z: number;
  at: number;
  /** `other`: fulmini, massi, lupi senza un colpevole. */
  by: 'human' | 'bot' | 'other';
}

/** Dove e quando vengono eliminate le persone. */
export function deaths(list: readonly MatchStats[]): Death[] {
  return list.flatMap((s) => humans(s).flatMap((a) => (a.diedAt === null || !a.died ? [] : [{
    x: a.died.x, z: a.died.z, at: a.diedAt, by: a.killedBy === null ? 'other' as const : (s.agents[a.killedBy]?.kind ?? 'other'),
  }])));
}

/** Casi per fascia di `size` secondi; l'ultima raccoglie il resto. */
export function bins(values: readonly number[], size: number, count: number): number[] {
  const out: number[] = Array.from({ length: count }, () => 0);
  for (const v of values) out[Math.min(count - 1, Math.floor(v / size))]++;
  return out;
}

/** Quante eliminazioni in ogni riquadro del pascolo (`cols` per `rows`, riga per riga dall'alto). */
export function grid(spots: readonly { x: number; z: number }[], halfW: number, halfD: number, cols: number, rows: number): number[] {
  const out: number[] = Array.from({ length: cols * rows }, () => 0);
  const at = (v: number, half: number, n: number): number => Math.max(0, Math.min(n - 1, Math.floor(((v + half) / (2 * half)) * n)));
  for (const { x, z } of spots) out[at(z, halfD, rows) * cols + at(x, halfW, cols)]++;
  return out;
}

/** Segni di noia: le pause senza spari né spaventi, e chi chiude il gioco a metà. */
export function boredom(list: readonly MatchStats[]) {
  const quits = list.filter((s) => s.outcome === 'quit');
  const alive = quits.filter(abandoned);
  return {
    quiet: median(list.flatMap((s) => (s.quiet === undefined ? [] : [s.quiet]))),
    firstShot: median(list.flatMap((s) => (s.firstShotAt === null ? [] : [s.firstShotAt]))),
    /** Quando se ne vanno, da vivi e dopo essere stati eliminati. */
    alive: alive.map((s) => s.duration),
    dead: quits.filter((s) => !abandoned(s)).map((s) => s.duration),
  };
}

export interface BotRow {
  profile: string;
  seen: number;
  wins: Share;
  /** Secondi vissuti, in mediana. */
  lived: number | null;
  kills: number | null;
  innocent: number | null;
  /** Colpi sparati che hanno preso un agente. */
  accuracy: Share;
}

/** Solo partite finite: da una interrotta non si sa come sarebbe andata. */
export function bots(list: readonly MatchStats[]): BotRow[] {
  const by = new Map<string, { s: MatchStats; a: AgentStats }[]>();
  for (const s of list) {
    if (!finished(s)) continue;
    for (const a of s.agents) {
      if (a.kind !== 'bot') continue;
      const k = a.profile ?? '—';
      const rows = by.get(k);
      if (rows) rows.push({ s, a });
      else by.set(k, [{ s, a }]);
    }
  }
  return [...by].map(([profile, rows]) => ({
    profile, seen: rows.length,
    wins: share(rows, ({ a }) => a.won),
    lived: median(rows.map(({ s, a }) => lived(s, a))),
    kills: mean(rows.map(({ a }) => a.kills)),
    innocent: mean(rows.map(({ a }) => a.innocent)),
    accuracy: { yes: rows.reduce((n, { a }) => n + a.kills, 0), of: rows.reduce((n, { a }) => n + a.shots, 0) },
  })).sort((a, b) => a.profile.localeCompare(b.profile));
}

export interface SeedRow {
  seed: number;
  matches: number;
  wins: Share;
  innocent: number | null;
  duration: number | null;
}

/** Seed giocati più volte, dal più sbilanciato: quello in cui chi gioca vince molto più o molto meno del solito. */
export function seeds(list: readonly MatchStats[], least = 3): SeedRow[] {
  const by = new Map<number, MatchStats[]>();
  for (const s of list) {
    const rows = by.get(s.seed);
    if (rows) rows.push(s);
    else by.set(s.seed, [s]);
  }
  const usual = overview(list).wins;
  const base = usual.of ? usual.yes / usual.of : 0;
  const off = (r: SeedRow): number => (r.wins.of ? Math.abs(r.wins.yes / r.wins.of - base) : -1);
  return [...by].filter(([, rows]) => rows.length >= least).map(([seed, rows]) => {
    const o = overview(rows);
    return { seed, matches: rows.length, wins: o.wins, innocent: o.innocent, duration: o.duration };
  }).sort((a, b) => off(b) - off(a));
}

export interface Bin {
  from: number;
  to: number;
  finished: number;
  quit: number;
}

/** Durate a fasce di un minuto; l'ultima raccoglie il resto. */
export function durations(list: readonly MatchStats[], minutes = 8): Bin[] {
  const bins: Bin[] = Array.from({ length: minutes }, (_, i) => ({ from: i, to: i + 1, finished: 0, quit: 0 }));
  for (const s of list) {
    const b = bins[Math.min(minutes - 1, Math.floor(s.duration / 60))];
    if (abandoned(s)) b.quit++;
    else b.finished++;
  }
  bins[minutes - 1].to = Infinity;
  return bins;
}

export interface Slot {
  start: number;
  solo: number;
  online: number;
  peak: number;
}

/** Partite e massimo di persone insieme, per ora (un giorno) o per giorno, con l'ora di chi guarda. */
export function timeline(list: readonly StoredMatch[], peaks: readonly (readonly [number, number])[], days: number, now: number): Slot[] {
  const hourly = days === 1;
  const floor = (t: number): number => {
    const d = new Date(t);
    if (hourly) d.setMinutes(0, 0, 0);
    else d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const slots = new Map<number, Slot>();
  const steps = hourly ? 24 : days;
  for (let i = steps - 1; i >= 0; i--) {
    const d = new Date(now);
    if (hourly) d.setTime(now - i * 3_600_000);
    // Un giorno di calendario: con l'ora legale non dura sempre 24 ore.
    else d.setDate(d.getDate() - i);
    const start = floor(d.getTime());
    slots.set(start, { start, solo: 0, online: 0, peak: 0 });
  }
  for (const { at, stats } of list) {
    const s = slots.get(floor(at));
    if (s && stats.source === 'online') s.online++;
    else if (s) s.solo++;
  }
  for (const [hour, people] of peaks) {
    const s = slots.get(floor(hour));
    if (s) s.peak = Math.max(s.peak, people);
  }
  return [...slots.values()];
}

import type { AgentStats, MatchStats } from '../sim/matchStats';

/** Una percentuale misurata, con l'intervallo in cui sta il valore vero 95 volte su 100. */
export interface Share {
  value: number;
  low: number;
  high: number;
}

/** Intervallo di Wilson: regge anche con poche prove o percentuali vicine a zero. */
export function share(hits: number, total: number): Share {
  if (total === 0) return { value: 0, low: 0, high: 1 };
  const z = 1.96;
  const p = hits / total;
  const k = 1 + (z * z) / total;
  const mid = (p + (z * z) / (2 * total)) / k;
  const half = (z / k) * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return { value: p, low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

export function mean(list: readonly number[]): number {
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0;
}

export function median(list: readonly number[]): number {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Come se la cava un gruppo di agenti (tutti i bot, un carattere, il giocatore finto). */
export interface AgentSummary {
  /** Quante volte è sceso in campo. */
  played: number;
  wins: Share;
  /** Ancora vivo quando scade il tempo e cominciano i fulmini. */
  untilStorm: Share;
  /** Secondi di vita: fino all'eliminazione o alla fine (mediana). */
  life: number;
  /** Medie per partita e per agente. */
  shots: number;
  kills: number;
  innocent: number;
  /** Pecore vere e agenti contro cui ha estratto la pistola. */
  suspectedReal: number;
  suspectedAgents: number;
  /** Quante volte, puntando qualcuno, era una pecora vera. */
  falseAlarms: Share;
}

export interface BatchSummary {
  matches: number;
  duration: number;
  /** Interrotte perché non finivano mai. */
  endless: number;
  draws: number;
  /** Arrivate ai fulmini. */
  storm: Share;
  firstShot: number;
  firstKill: number;
  /** Pecore vere uccise dagli agenti in una partita. */
  innocent: number;
  bots: AgentSummary;
  /** Il giocatore finto; null se lo guida un bot come gli altri. */
  player: AgentSummary | null;
  profiles: Record<string, AgentSummary>;
}

type Played = { a: AgentStats; m: MatchStats };

function agentSummary(list: readonly Played[], stormAt: number): AgentSummary {
  const avg = (f: (a: AgentStats) => number): number => mean(list.map(({ a }) => f(a)));
  const real = list.reduce((n, { a }) => n + (a.suspectedReal ?? 0), 0);
  const agents = list.reduce((n, { a }) => n + (a.suspectedAgents ?? 0), 0);
  return {
    played: list.length,
    wins: share(list.filter(({ a }) => a.won).length, list.length),
    // Chi vince prima dello scadere è arrivato in fondo.
    untilStorm: share(list.filter(({ a }) => a.diedAt === null || a.diedAt >= stormAt).length, list.length),
    life: median(list.map(({ a, m }) => a.diedAt ?? m.duration)),
    shots: avg((a) => a.shots), kills: avg((a) => a.kills), innocent: avg((a) => a.innocent),
    suspectedReal: avg((a) => a.suspectedReal ?? 0), suspectedAgents: avg((a) => a.suspectedAgents ?? 0),
    falseAlarms: share(real, real + agents),
  };
}

/** Riassume partite dello stesso tipo. `stormAt`: quando scade il tempo (s). */
export function summarize(matches: readonly MatchStats[], stormAt: number): BatchSummary {
  const all = matches.flatMap((m) => m.agents.map((a) => ({ a, m })));
  const bots = all.filter(({ a }) => a.kind === 'bot');
  const people = all.filter(({ a }) => a.kind === 'human');
  const known = (list: (number | null)[]): number[] => list.filter((x) => x !== null);
  const names = [...new Set(bots.map(({ a }) => a.profile).filter((p) => p !== null))].sort();
  return {
    matches: matches.length,
    duration: mean(matches.map((m) => m.duration)),
    endless: matches.filter((m) => m.outcome === 'quit').length,
    draws: matches.filter((m) => m.outcome === 'all-dead').length,
    storm: share(matches.filter((m) => m.stormAt !== null).length, matches.length),
    firstShot: median(known(matches.map((m) => m.firstShotAt))),
    firstKill: median(known(matches.map((m) => m.firstKillAt))),
    innocent: mean(matches.map((m) => m.agents.reduce((n, a) => n + a.innocent, 0))),
    bots: agentSummary(bots, stormAt),
    player: people.length ? agentSummary(people, stormAt) : null,
    profiles: Object.fromEntries(names.map((p) => [p, agentSummary(bots.filter(({ a }) => a.profile === p), stormAt)])),
  };
}

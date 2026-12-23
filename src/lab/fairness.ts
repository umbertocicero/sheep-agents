import type { MatchStats } from '../sim/matchStats';
import { Rng } from '../sim/rng';
import { mean, share, type Share } from './summary';

/** Una situazione di partenza (stesso seed) giocata tante volte con bot diversi. */
export interface SeedReport {
  seed: number;
  played: number;
  /** Vittorie di ogni agente, nell'ordine di `MatchStats.agents`. */
  wins: number[];
  /** Chi vince più spesso: posizione in `wins`. */
  best: number;
  bestShare: Share;
  /** Quanto spesso il caso da solo darebbe uno squilibrio così o peggiore. */
  chance: number;
  duration: number;
  /** Pecore vere uccise dagli agenti, in media. */
  innocent: number;
}

const CHANCE_ROUNDS = 4000;

/** Scarto dalle vittorie attese se tutti partissero alla pari. */
function imbalance(wins: readonly number[]): number {
  const expected = wins.reduce((a, b) => a + b, 0) / wins.length;
  return expected ? wins.reduce((n, w) => n + (w - expected) ** 2, 0) / expected : 0;
}

/** Quanto spesso `total` vittorie date a caso tra `sides` agenti si sbilanciano almeno di `seen`. */
export function chanceOf(seen: number, total: number, sides: number, rng: Rng): number {
  let hits = 0;
  for (let i = 0; i < CHANCE_ROUNDS; i++) {
    const wins = new Array<number>(sides).fill(0);
    for (let k = 0; k < total; k++) wins[rng.int(sides)]++;
    if (imbalance(wins) >= seen - 1e-9) hits++;
  }
  return (hits + 1) / (CHANCE_ROUNDS + 1);
}

/** Dal seed più sbilanciato al più equo. Le partite devono avere tutte lo stesso numero di agenti, alla pari tra loro. */
export function seedReports(matches: readonly MatchStats[]): SeedReport[] {
  const bySeed = new Map<number, MatchStats[]>();
  for (const m of matches) bySeed.set(m.seed, [...(bySeed.get(m.seed) ?? []), m]);
  const rng = new Rng(1);
  // A parità di partite e vittorie il conto è lo stesso: si fa una volta sola.
  const known = new Map<string, number>();
  return [...bySeed].map(([seed, list]): SeedReport => {
    const wins = list[0].agents.map((_, i) => list.filter((m) => m.agents[i].won).length);
    const total = wins.reduce((a, b) => a + b, 0);
    const seen = imbalance(wins);
    const key = [...wins].sort((a, b) => a - b).join();
    if (!known.has(key)) known.set(key, chanceOf(seen, total, wins.length, rng));
    const best = wins.indexOf(Math.max(...wins));
    return {
      seed, played: list.length, wins, best, bestShare: share(wins[best], list.length), chance: known.get(key)!,
      duration: mean(list.map((m) => m.duration)), innocent: mean(list.map((m) => m.agents.reduce((n, a) => n + a.innocent, 0))),
    };
  }).sort((a, b) => a.chance - b.chance || b.bestShare.value - a.bestShare.value);
}

/** Quanto conta il punto di partenza in generale: 1 = niente, tutto caso; di più = alcune partenze sono favorite. */
export function spread(reports: readonly SeedReport[]): number {
  const free = reports.reduce((n, r) => n + r.wins.length - 1, 0);
  return free ? reports.reduce((n, r) => n + imbalance(r.wins), 0) / free : 1;
}

export interface Situation {
  name: string;
  /** Estremi della misura (m). */
  from: number;
  to: number;
  played: number;
  wins: Share;
  /** Eliminati prima dello scadere del tempo. */
  early: Share;
}

/** Divide gli agenti in tre gruppi uguali secondo la misura e confronta come se la cavano. */
function thirds(names: readonly [string, string, string], list: { value: number; won: boolean; early: boolean }[]): Situation[] {
  const sorted = [...list].sort((a, b) => a.value - b.value);
  return names.map((name, i) => {
    const part = sorted.slice(Math.floor((i * sorted.length) / 3), Math.floor(((i + 1) * sorted.length) / 3));
    return {
      name, from: part[0]?.value ?? 0, to: part[part.length - 1]?.value ?? 0, played: part.length,
      wins: share(part.filter((x) => x.won).length, part.length), early: share(part.filter((x) => x.early).length, part.length),
    };
  });
}

/** Conviene partire in mezzo al gregge o al bordo? Vicino a un altro agente o lontano? */
export function situations(matches: readonly MatchStats[], flock: { x: number; z: number }, stormAt: number): Situation[] {
  const rows = matches.flatMap((m) => m.agents.map((a) => ({
    won: a.won,
    early: a.diedAt !== null && a.diedAt < stormAt,
    center: Math.hypot(a.start.x - flock.x, a.start.z - flock.z),
    rival: Math.min(...m.agents.filter((b) => b !== a).map((b) => Math.hypot(b.start.x - a.start.x, b.start.z - a.start.z))),
  })));
  return [
    ...thirds(['parte in mezzo al gregge', 'parte a metà', 'parte al bordo'], rows.map((r) => ({ ...r, value: r.center }))),
    ...thirds(['altro agente vicino', 'a media distanza', 'lontano da tutti'], rows.map((r) => ({ ...r, value: r.rival }))),
  ];
}

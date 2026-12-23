import { LINK_NAMES, type LinkName, type NetStats } from './netMatch';
import { mean, share, type Share } from './summary';

export interface LinkSummary {
  link: LinkName;
  played: number;
  wins: Share;
  /** Colpi arrivati alla pecora che era nel mirino, tra quelli partiti in tempo: misura se la mira è giusta. */
  onTarget: Share;
  /** Colpi partiti quando un altro aveva già abbattuto il bersaglio: misura quanto costa il ritardo. */
  tooLate: Share;
  /** Quanto è vecchio ciò che si vede (s). */
  lag: number;
  /** Correzioni della propria posizione al minuto che si notano (oltre `VISIBLE`), e la più grande (m). */
  jumps: number;
  worst: number;
  drops: number;
  /** Rimasti senza pecora perché via troppo a lungo. */
  lost: number;
}

/** Uno spostamento più piccolo si riassorbe senza che si veda (m). */
export const VISIBLE = 0.5;

export function summarizeNet(matches: readonly NetStats[]): LinkSummary[] {
  return LINK_NAMES.map((link) => {
    const list = matches.flatMap((m) => m.phones.filter((p) => p.link === link).map((p) => ({ p, m })));
    const shots = list.reduce((n, { p }) => n + p.shots, 0);
    const late = list.reduce((n, { p }) => n + p.tooLate, 0);
    const minutes = list.reduce((n, { m }) => n + m.duration, 0) / 60;
    const fixes = list.flatMap(({ p }) => p.fixes);
    return {
      link, played: list.length,
      wins: share(list.filter(({ p }) => p.won).length, list.length),
      onTarget: share(list.reduce((n, { p }) => n + p.onTarget, 0), shots - late),
      tooLate: share(late, shots),
      lag: mean(list.map(({ p }) => p.lag)),
      jumps: minutes ? fixes.filter((f) => f > VISIBLE).length / minutes : 0,
      worst: fixes.reduce((a, b) => Math.max(a, b), 0),
      drops: list.reduce((n, { p }) => n + p.drops, 0),
      lost: list.filter(({ p }) => p.lost).length,
    };
  }).filter((x) => x.played > 0);
}

/** Ogni problema con i seed in cui è capitato. */
export function netProblems(matches: readonly NetStats[]): { text: string; seeds: number[] }[] {
  const found = new Map<string, number[]>();
  for (const m of matches) for (const p of m.problems) found.set(p, [...(found.get(p) ?? []), m.seed]);
  return [...found].map(([text, seeds]) => ({ text, seeds })).sort((a, b) => b.seeds.length - a.seeds.length);
}

import type { Film, FilmAgent } from './film';

/** Colpi presi da ogni oggetto fino a un certo istante. */
export function damageAt(film: Film, time: number): number[] {
  const out: number[] = [];
  for (const { time: t, e } of film.events) if (e.type === 'damage' && t <= time) out[e.prop] = e.hits;
  return out;
}

/** L'elenco degli agenti com'era in quell'istante. */
export function rowsAt(film: Film, time: number): { agent: FilmAgent; out: boolean; loot: number[] }[] {
  const color = new Map(film.agents.map((a) => [a.sheep, a.color]));
  const downs = film.events.flatMap(({ time: t, e }) => (e.type === 'eliminated' && e.wasAgent && t <= time ? [e] : []));
  return film.agents.map((agent) => ({
    agent, out: downs.some((e) => e.id === agent.sheep),
    loot: downs.flatMap((e) => (e.by === agent.sheep && color.has(e.id) ? [color.get(e.id)!] : [])),
  }));
}

/** Chi seguire in quell'istante: l'agente che farà la prossima eliminazione, poi chi vince. */
export function starAt(film: Film, time: number): number {
  const next = film.events.find(({ time: t, e }) => t > time && e.type === 'eliminated' && e.wasAgent && e.by >= 0)?.e;
  if (next?.type === 'eliminated') return next.by;
  return (film.agents.find((a) => a.winner) ?? film.agents[0]).sheep;
}

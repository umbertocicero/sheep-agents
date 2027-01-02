// I pezzi del gioco che servono alle prove di carico, letti dai sorgenti TypeScript.
import { runnerImport } from 'vite';

const load = async (file) => (await runnerImport(`./${file}`, { configFile: false, logLevel: 'error' })).module;

export const { NET, RANK } = await load('src/net/protocol.ts');
export const { LIMITS } = await load('server/guard.ts');
export const { FILM_HOURLY } = await load('server/films.ts');

/** Il film di una partita da soli lunga `seconds`, già compresso: pesa quanto quelli veri. */
export async function makeFilm(seconds) {
  const { LabMatch } = await load('src/lab/labMatch.ts');
  const { FilmRecorder, packFilm } = await load('src/film/film.ts');
  const m = new LabMatch({ seed: 5, difficulty: 'medium', player: 'bot' });
  const r = new FilmRecorder(m.sim);
  while (m.sim.time < seconds && !m.done) r.tick(m.step());
  const agents = m.sim.agentIds.map((sheep, i) => ({ sheep, name: '', ...(i && { bot: i }), color: i, left: false, alive: m.sim.sheep[sheep].alive, winner: i === 0, loot: [] }));
  return { packed: await packFilm(r.finish({ source: 'solo', voices: 7, weather: 8, agents })), seconds: Math.round(m.sim.time) };
}

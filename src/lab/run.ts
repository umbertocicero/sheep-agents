import { MatchRecorder, type MatchStats } from '../sim/matchStats';
import type { IdentityTally } from './identityProbe';
import { LabMatch, type LabSetup } from './labMatch';

/** Il formato comune, più ciò che serve per rigiocare la partita: chi lo legge può ignorarlo. */
export interface LabStats extends MatchStats {
  player: string;
  botSeed: number;
  /** Per ogni bot: il carattere, e se ritrova i sospettati persi di vista. */
  identity: { profile: string; tally: IdentityTally }[];
}

/** Gioca una partita intera e ne restituisce le statistiche. */
export function runMatch(setup: LabSetup, version: string | null = null): LabStats {
  const match = new LabMatch(setup);
  const { sim, profiles, suspects } = match;
  // Copia: chi è agente all'inizio, nell'ordine delle statistiche.
  const ids = [...sim.agentIds];
  const rec = new MatchRecorder(sim, (id) => profiles.get(id) ?? null);
  while (!match.done) rec.tick(match.step());
  const stats = rec.finish({ source: 'sim', difficulty: setup.difficulty, version, player: setup.player });
  stats.agents.forEach((a, i) => {
    const s = suspects.get(ids[i]);
    if (!s) return;
    a.kind = 'bot';
    a.suspectedReal = s.real.size;
    a.suspectedAgents = s.agents.size;
  });
  return {
    ...stats, player: setup.player, botSeed: setup.botSeed ?? setup.seed,
    identity: [...match.probes].map(([id, p]) => ({ profile: profiles.get(id)!, tally: p.tally })),
  };
}

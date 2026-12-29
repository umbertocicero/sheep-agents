import { createBots, dealProfiles } from '../bots/botBrain';
import { cloneConfig, type Difficulty } from '../config';
import { ClassicMode } from '../sim/modes/classic';
import { Simulation } from '../sim/simulation';
import { TapePlayer, TapeRecorder, type Tape } from '../sim/tape';
import type { PanicKind, SimEvent } from '../sim/types';
import { LabMatch, type LabSetup } from './labMatch';

/** Gioca una partita simulata e la registra: si può aprire nel gioco e guardarla. */
export function recordMatch(setup: LabSetup, version: string | null): Tape {
  const m = new LabMatch(setup);
  const { seed, botSeed = seed, difficulty } = setup;
  const rec = new TapeRecorder(m.sim, { version, seed, botSeed, difficulty });
  while (!m.done) {
    m.step((cmds) => {
      const mine = cmds.find((c) => c.id === m.sim.playerId);
      if (mine) rec.command(mine);
    });
    rec.tick();
  }
  return rec.tape;
}

export interface Story {
  lines: string[];
  /** Secondo in cui la partita ha preso un'altra strada rispetto alla registrazione. */
  divergedAt: number | null;
  /** La registrazione è finita prima della partita: chi giocava ha smesso, o la strada è un'altra. */
  finished: boolean;
}

const PANIC: Record<PanicKind, string> = { bark: 'il cane abbaia', thunder: 'tuono', shot: 'sparo lontano', bolt: 'ondata di fulmini', rock: 'pioggia di massi' };

/** Rigioca una registrazione, da soli come nel gioco, e racconta cosa succede. */
export function tellTape(tape: Tape): Story {
  const cfg = cloneConfig();
  const sim = new Simulation({ seed: tape.seed, config: cfg, mode: new ClassicMode(cfg.sim.matchDuration, cfg.flock.botAgents) });
  const ids = sim.agentIds.filter((id) => id !== sim.playerId);
  const bots = createBots(ids, cfg.bots.difficulty[tape.difficulty as Difficulty], tape.botSeed, cfg, sim.world);
  const deal = dealProfiles(tape.botSeed, cfg);
  const names = new Map(ids.map((id, i) => [id, `bot ${deal[i % deal.length]} (${id})`]));
  names.set(sim.playerId, `GIOCATORE (${sim.playerId})`);
  const name = (id: number): string => names.get(id) ?? `pecora vera (${id})`;
  const player = new TapePlayer(tape);
  const lines: string[] = [];
  const say = (text: string): void => {
    lines.push(`${sim.time.toFixed(1).padStart(6)} s  ${text}`);
  };
  const tell = (e: SimEvent): void => {
    if (e.type === 'panic' && e.fromAgent === null) say(PANIC[e.kind] + (e.faint ? ' (falso allarme)' : ''));
    else if (e.type === 'draw') say(`${name(e.id)} estrae la pistola`);
    else if (e.type === 'shot') say(`${name(e.id)} spara${e.hitId === null ? ' a vuoto' : ''}`);
    else if (e.type === 'eliminated' && e.wolves) say(`i lupi prendono ${name(e.id)}, lanciata da ${name(e.by)}`);
    else if (e.type === 'eliminated' && e.by >= 0) say(`${name(e.by)} colpisce ${name(e.id)}`);
    else if (e.type === 'grab') say(`${name(e.by)} prende in braccio ${name(e.id)}`);
    else if (e.type === 'shear') say(`${name(e.by)} comincia a tosare ${name(e.id)}`);
    else if (e.type === 'alarm') say(`${name(e.id)} se ne accorge`);
    else if (e.type === 'shorn') say(`${name(e.by)} ha tosato ${name(e.id)}${e.agent ? ': ha gli occhiali' : ''}`);
    else if (e.type === 'throw') say(`${name(e.by)} ${e.escaped ? 'si lascia sfuggire' : e.dropped ? 'lascia cadere' : 'lancia'} ${name(e.id)}`);
    else if (e.type === 'dogDown') say(`${name(e.by)} uccide il cane`);
    else if (e.type === 'storm') say(e.kind === 'volcano' ? 'tempo scaduto, il vulcano erutta' : 'tempo scaduto, comincia il temporale');
    else if (e.type === 'final') say('restano solo agenti');
  };
  // Ogni impronta copre 5 secondi: oltre l'ultima la registrazione non dice più niente.
  const limit = (tape.checks.length + 1) * 5;
  while (!sim.result && sim.time < limit) {
    const cmds = bots.filter((b) => sim.sheep[b.id].alive).map((b) => b.think(sim.botView(b.id), sim.dt));
    if (sim.player!.alive) cmds.push(player.command(sim.playerId));
    const events = sim.step(cmds);
    player.tick(sim);
    events.forEach(tell);
  }
  if (sim.result) say(sim.result.winnerId === null ? 'nessun superstite' : `vince ${name(sim.result.winnerId)}`);
  return { lines, divergedAt: player.divergedAt, finished: sim.result !== null };
}

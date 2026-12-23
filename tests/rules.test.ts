import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, rollReaction } from '../src/sim/simulation';
import { emptyCommand, type Command } from '../src/sim/types';

function makeSim(seed = 1234) {
  const cfg = cloneConfig();
  return new Simulation({ seed, config: cfg, mode: new ClassicMode(cfg.sim.matchDuration, cfg.flock.botAgents), scheduledEvents: false });
}

/** Mette lo sparatore e il bersaglio in un punto libero, uno davanti all'altro. */
function lineUp(sim: Simulation, shooterId: number, targetId: number) {
  for (const s of sim.sheep) {
    if (s.id === shooterId || s.id === targetId) continue;
    s.x = -30 + (s.id % 10) * 1.3;
    s.z = 18 + Math.floor(s.id / 10) * 1.3;
  }
  const a = sim.sheep[shooterId];
  const b = sim.sheep[targetId];
  a.x = -20; a.z = -5; a.px = a.x; a.pz = a.z;
  b.x = -20; b.z = 2; b.px = b.x; b.pz = b.z;
}

function aimAndFire(sim: Simulation, id: number, yaw: number): void {
  const aim: Command = { ...emptyCommand(id, yaw), aim: true, aimYaw: yaw };
  const ticks = Math.ceil(sim.cfg.agent.drawTime / sim.dt) + 1;
  for (let i = 0; i < ticks; i++) sim.step([aim]);
  sim.step([{ ...aim, fire: true }]);
}

describe('ritardi di reazione al panico', () => {
  it('le pecore normali reagiscono tra 0,2 e 0,9 s', () => {
    const cfg = cloneConfig();
    const rng = new Rng(7);
    for (let i = 0; i < 5000; i++) {
      const r = rollReaction(rng, false, cfg);
      expect(r.ignore).toBe(false);
      expect(r.delay).toBeGreaterThanOrEqual(0.2);
      expect(r.delay).toBeLessThanOrEqual(0.9);
    }
  });

  it('le pecore tonte reagiscono molto tardi o per niente', () => {
    const cfg = cloneConfig();
    const rng = new Rng(9);
    let ignored = 0;
    for (let i = 0; i < 2000; i++) {
      const r = rollReaction(rng, true, cfg);
      if (r.ignore) ignored++;
      else expect(r.delay).toBeGreaterThanOrEqual(cfg.panic.dumbDelayMin);
    }
    expect(ignored).toBeGreaterThan(600);
    expect(ignored).toBeLessThan(1400);
  });

  it('in partita circa il 5% delle normali è tonta e il giocatore non viene mosso', () => {
    let dumb = 0;
    let normals = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const sim = makeSim(seed);
      for (const s of sim.sheep) if (s.role === 'normal') { normals++; if (s.dumb) dumb++; }
    }
    const frac = dumb / normals;
    expect(frac).toBeGreaterThan(0.03);
    expect(frac).toBeLessThan(0.1);

    const sim = makeSim(3);
    const p = sim.player!;
    const start = { x: p.x, z: p.z };
    sim.triggerPanic('thunder');
    const ev = sim.panic!;
    for (const s of sim.sheep) {
      if (s.role !== 'normal') continue;
      if (s.dumb) {
        if (!s.panicIgnore) expect(s.panicReactAt! - ev.start).toBeGreaterThanOrEqual(1.8);
      } else {
        expect(s.panicReactAt! - ev.start).toBeGreaterThanOrEqual(0.2 - 1e-9);
        expect(s.panicReactAt! - ev.start).toBeLessThanOrEqual(0.9 + 1e-9);
      }
    }
    expect(ev.end - ev.start).toBeGreaterThanOrEqual(4);
    expect(ev.end - ev.start).toBeLessThanOrEqual(7);
    // Il giocatore resta (quasi) fermo: si sposta solo se spinto.
    for (let i = 0; i < 10; i++) sim.step([emptyCommand(p.id)]);
    expect(Math.hypot(p.x - start.x, p.z - start.z)).toBeLessThan(1.5);
  });
});

describe('colpi e penalità', () => {
  it('un colpo su un agente lo elimina e rivela per 3 s', () => {
    const sim = makeSim(11);
    const shooter = sim.playerId;
    const target = sim.agentIds.find((id) => id !== shooter)!;
    lineUp(sim, shooter, target);
    aimAndFire(sim, shooter, 0);
    const a = sim.sheep[shooter].agent!;
    expect(sim.sheep[target].alive).toBe(false);
    expect(a.kills).toBe(1);
    const firedAt = a.lastFireAt;
    expect(a.revealedUntil - firedAt).toBeCloseTo(3, 5);
    // Dopo aver riposto la pistola resta rivelato fino a 3 s, poi torna mimetizzato.
    const idle = emptyCommand(shooter);
    while (sim.time < firedAt + 2.5) sim.step([idle]);
    expect(sim.isRevealed(sim.sheep[shooter])).toBe(true);
    while (sim.time < firedAt + 3.1) sim.step([idle]);
    expect(sim.isRevealed(sim.sheep[shooter])).toBe(false);
  });

  it('colpire una pecora normale costa altri 5 s di rivelazione', () => {
    const sim = makeSim(12);
    const shooter = sim.playerId;
    const target = sim.sheep.find((s) => s.role === 'normal')!.id;
    lineUp(sim, shooter, target);
    aimAndFire(sim, shooter, 0);
    const a = sim.sheep[shooter].agent!;
    expect(sim.sheep[target].alive).toBe(false);
    expect(a.innocentHits).toBe(1);
    expect(a.revealedUntil - a.lastFireAt).toBeCloseTo(8, 5);
  });

  it('i colpi sono infiniti: dopo molti spari si può ancora mirare e sparare', () => {
    const sim = makeSim(13);
    const shooter = sim.playerId;
    const target = sim.agentIds.find((id) => id !== shooter)!;
    lineUp(sim, shooter, target);
    for (let i = 0; i < 10; i++) {
      aimAndFire(sim, shooter, Math.PI); // spara nella direzione opposta
      for (let k = 0; k < 15; k++) sim.step([emptyCommand(shooter)]);
    }
    const a = sim.sheep[shooter].agent!;
    expect(a.shotsFired).toBe(10);
    sim.step([{ ...emptyCommand(shooter), aim: true }]);
    expect(a.aiming).toBe(true);
  });

  it('non si può sparare prima che la pistola sia estratta (0,6 s)', () => {
    const sim = makeSim(14);
    const id = sim.playerId;
    sim.step([{ ...emptyCommand(id), aim: true }]);
    sim.step([{ ...emptyCommand(id), aim: true, fire: true }]);
    expect(sim.sheep[id].agent!.shotsFired).toBe(0);
    expect(sim.isRevealed(sim.sheep[id])).toBe(true);
  });

  it('lo sparo scatena il panico dal punto dello sparo', () => {
    const sim = makeSim(15);
    const shooter = sim.playerId;
    const target = sim.agentIds.find((id) => id !== shooter)!;
    lineUp(sim, shooter, target);
    aimAndFire(sim, shooter, 0);
    expect(sim.panic?.kind).toBe('shot');
    expect(sim.panic?.fromAgent).toBe(shooter);
  });
});

describe('condizioni di vittoria', () => {
  function killAgent(sim: Simulation, id: number, by: number) {
    const s = sim.sheep[id];
    s.alive = false;
    s.deathTime = sim.time;
    s.killedBy = by;
    sim.sheep[by].agent!.kills++;
  }

  /** Salta allo scadere e fa durare poco fulmini e scontro finale. */
  function runOut(sim: Simulation) {
    sim.cfg.storm = { warning: 0, perWave: 60, waveEvery: 60, boltEvery: 0, finalTime: 0.5 };
    sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
    for (let i = 0; i < 150 && !sim.result; i++) sim.step([]);
  }

  it("vince l'ultimo agente vivo", () => {
    const sim = makeSim(21);
    for (const id of sim.agentIds) if (id !== sim.playerId) killAgent(sim, id, sim.playerId);
    sim.step([]);
    expect(sim.result?.winnerId).toBe(sim.playerId);
    expect(sim.result?.reason).toBe('last-standing');
  });

  it("se il giocatore viene eliminato i bot continuano fino all'ultimo", () => {
    const sim = makeSim(22);
    const bots = sim.agentIds.filter((id) => id !== sim.playerId);
    killAgent(sim, sim.playerId, bots[0]);
    for (let i = 0; i < 90; i++) sim.step([]);
    expect(sim.result).toBeNull();
    const body = sim.player!;
    expect([body.x, body.z]).toEqual([body.px, body.pz]);
    for (const id of bots.slice(1)) killAgent(sim, id, bots[0]);
    sim.step([]);
    expect(sim.result?.reason).toBe('last-standing');
    expect(sim.result?.winnerId).toBe(bots[0]);
  });

  it('a tempo scaduto vince chi ha più punti', () => {
    const sim = makeSim(23);
    const bots = sim.agentIds.filter((id) => id !== sim.playerId);
    killAgent(sim, bots[0], sim.playerId);
    runOut(sim);
    expect(sim.result?.reason).toBe('timeout-points');
    expect(sim.result?.winnerId).toBe(sim.playerId);
  });

  it('a tempo scaduto con eliminazioni pari è pareggio', () => {
    const sim = makeSim(24);
    const bots = sim.agentIds.filter((id) => id !== sim.playerId);
    killAgent(sim, bots[0], sim.playerId);
    killAgent(sim, bots[1], bots[2]);
    runOut(sim);
    expect(sim.result?.draw).toBe(true);
    expect(sim.result?.reason).toBe('timeout-draw');
  });

  /** Porta la partita a tempo scaduto con due soli vivi e questi conteggi [agenti, pecore vere]. */
  function twoLeft(first: [number, number], second: [number, number]) {
    const sim = makeSim(27);
    const [a, b, ...rest] = sim.agentIds;
    for (const id of rest) sim.sheep[id].alive = false;
    for (const [id, [kills, innocentHits]] of [[a, first], [b, second]] as const) Object.assign(sim.sheep[id].agent!, { kills, innocentHits });
    runOut(sim);
    return { result: sim.result!, a, b };
  }

  it('in due, le pecore vere colpite tolgono punti e decidono chi vince', () => {
    const clean = twoLeft([0, 1], [0, 0]);
    expect(clean.result.winnerId).toBe(clean.b);
    const fewer = twoLeft([1, 1], [1, 2]);
    expect(fewer.result.winnerId).toBe(fewer.a);
    const spoiled = twoLeft([1, 4], [0, 0]);
    expect(spoiled.result.winnerId).toBe(spoiled.b);
  });

  it('a pari punti vince chi ha eliminato più agenti; se è pari anche quello è pareggio', () => {
    const more = twoLeft([1, 0], [2, 3]);
    expect(more.result.winnerId).toBe(more.b);
    expect(twoLeft([1, 2], [1, 2]).result.draw).toBe(true);
  });

  it('a tempo scaduto senza eliminazioni è pareggio', () => {
    const sim = makeSim(25);
    runOut(sim);
    expect(sim.result?.draw).toBe(true);
  });

  it('allo scadere anche contro i bot i fulmini abbattono a ondate le sole pecore vere, anche se chi gioca è già eliminato', () => {
    const sim = makeSim(28);
    killAgent(sim, sim.playerId, sim.agentIds.find((id) => id !== sim.playerId)!);
    const { warning, waveEvery, perWave } = sim.cfg.storm;
    const real = () => sim.sheep.filter((s) => s.alive && !s.agent).length;
    const agents = sim.aliveAgents().length;
    const before = real();
    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds / sim.dt); i++) sim.step([]);
    };
    sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
    run(warning + waveEvery - 0.5);
    expect(real()).toBe(before - perWave);
    run(waveEvery);
    expect(real()).toBe(before - 2 * perWave);
    expect(sim.aliveAgents().length).toBe(agents);
    expect(sim.result).toBeNull();
  });

  it('finite le pecore vere i bot sanno che restano solo agenti e si sparano', () => {
    const sim = makeSim(29);
    const agents = sim.agentIds;
    const [a, b] = agents.filter((id) => id !== sim.playerId);
    for (const s of sim.sheep) s.alive = s.id === a || s.id === b;
    lineUp(sim, a, b);
    expect(sim.botView(a).onlyAgents).toBe(true);
    const bots = [a, b].map((id) => new BotBrain(id, sim.cfg.bots.difficulty.medium, new Rng(id), sim.cfg, sim.world));
    sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
    while (!sim.result) sim.step(bots.filter((x) => sim.sheep[x.id].alive).map((x) => x.think(sim.botView(x.id), sim.dt)));
    expect(sim.result.reason).toBe('last-standing');
  });

  it('la partita non finisce prima del tempo se restano più agenti', () => {
    const sim = makeSim(26);
    for (let i = 0; i < 30; i++) sim.step([]);
    expect(sim.result).toBeNull();
  });
});

describe('determinismo', () => {
  it('stesso seed e stessi comandi producono lo stesso stato', () => {
    const run = () => {
      const cfg = cloneConfig();
      const sim = new Simulation({ seed: 99, config: cfg, mode: new ClassicMode(240, 5) });
      for (let i = 0; i < 900; i++) {
        sim.step([{ ...emptyCommand(sim.playerId, i * 0.01), moveX: Math.sin(i * 0.05), moveZ: 1, run: i % 200 < 50 }]);
      }
      return sim.sheep.map((s) => [s.x.toFixed(6), s.z.toFixed(6), s.alive]).join('|');
    };
    expect(run()).toBe(run());
  });
});

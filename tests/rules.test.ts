import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/bots/botBrain';
import { cloneConfig } from '../src/config';
import { ClassicMode } from '../src/sim/modes/classic';
import { Rng } from '../src/sim/rng';
import { Simulation, rollDumb } from '../src/sim/simulation';
import { emptyCommand, type Command, type SimEvent } from '../src/sim/types';

function makeSim(seed = 1234, volcano = false) {
  const cfg = cloneConfig();
  // Fulmini, se la prova non chiede altro.
  cfg.storm.volcanoChance = volcano ? 1 : 0;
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
  it('le pecore tonte reagiscono molto tardi o per niente', () => {
    const cfg = cloneConfig();
    const rng = new Rng(9);
    let ignored = 0;
    for (let i = 0; i < 2000; i++) {
      const r = rollDumb(rng, cfg);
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
    expect(a.victims).toEqual([target]);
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

  it('il fulmine disperde il gregge a cerchio e chi ne muore resta sporco di fumo', () => {
    const sim = makeSim(30);
    const from = (s: { x: number; z: number }, c: { x: number; z: number }) => Math.hypot(s.x - c.x, s.z - c.z);
    sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
    const events: SimEvent[] = [];
    for (let i = 0; i < Math.round(3.1 / sim.dt); i++) events.push(...sim.step([]));
    const bolt = events.find((e) => e.type === 'panic') as Extract<SimEvent, { type: 'panic' }>;
    const first = events.find((e) => e.type === 'lightning') as Extract<SimEvent, { type: 'lightning' }>;
    expect(bolt.kind).toBe('bolt');
    expect(from(first, bolt)).toBeLessThan(0.01);
    const near = sim.sheep.filter((s) => s.alive && !s.agent && !s.dumb && from(s, bolt) < 8);
    expect(near.length).toBeGreaterThan(5);
    for (let i = 0; i < Math.round(5 / sim.dt); i++) sim.step([]);
    const left = near.filter((s) => s.alive);
    expect(left.filter((s) => from(s, bolt) > 9).length / left.length).toBeGreaterThan(0.8);
    expect(sim.sheep.filter((s) => s.scorched).map((s) => s.id)).toEqual(sim.sheep.filter((s) => !s.alive).map((s) => s.id));
  });

  it('il vulcano lancia massi che dopo il volo abbattono le sole pecore vere, dove si trovano in quel momento', () => {
    const sim = makeSim(30, true);
    const { warning, waveEvery, perWave, flight, boltEvery } = sim.cfg.storm;
    const agents = sim.aliveAgents().length;
    sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
    const log: { at: number; e: SimEvent }[] = [];
    const start = sim.mode.duration;
    const run = (seconds: number) => {
      for (let i = 0; i < Math.round(seconds / sim.dt); i++) for (const e of sim.step([])) log.push({ at: sim.time - start, e });
    };
    const of = <T extends SimEvent['type']>(type: T) => log.filter((l) => l.e.type === type) as { at: number; e: Extract<SimEvent, { type: T }> }[];
    run(warning + flight - 0.2);
    expect(of('storm')[0].e.kind).toBe('volcano');
    expect(of('rock').length).toBeGreaterThan(0);
    expect(of('eliminated')).toHaveLength(0);
    // Finché non arriva il primo masso il gregge non scappa.
    expect(of('panic')).toHaveLength(0);
    run(perWave * boltEvery + 0.3);
    expect(of('rock')).toHaveLength(perWave);
    expect(new Set(of('rock').map((r) => r.e.id)).size).toBe(perWave);
    expect(of('eliminated').map((d) => d.e.id)).toEqual(of('rock').map((r) => r.e.id));
    of('impact').forEach((hit, i) => {
      expect(hit.at - of('rock')[i].at).toBeCloseTo(flight, 1);
      const s = sim.sheep[hit.e.id];
      expect(Math.hypot(s.x - hit.e.x, s.z - hit.e.z)).toBeLessThan(0.01);
      expect([s.agent, s.scorched, s.killedBy]).toEqual([null, true, -1]);
    });
    const [panic] = of('panic');
    expect([panic.e.kind, panic.e.x, panic.e.z]).toEqual(['rock', of('impact')[0].e.x, of('impact')[0].e.z]);
    expect(of('lightning')).toHaveLength(0);
    // Fino in fondo: cadono tutte le pecore vere e nessun agente.
    run((Math.ceil(sim.sheep.length / perWave) + 1) * waveEvery);
    expect(sim.sheep.filter((s) => s.alive && !s.agent)).toHaveLength(0);
    expect(sim.aliveAgents()).toHaveLength(agents);
    expect(of('final')).toHaveLength(1);
  });

  it('un masso su una pecora già abbattuta cade lo stesso, senza ucciderla due volte', () => {
    const sim = makeSim(30, true);
    sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
    let id = -1;
    while (id < 0) for (const e of sim.step([])) if (e.type === 'rock') id = e.id;
    sim.sheep[id].alive = false;
    const events: SimEvent[] = [];
    for (let i = 0; i < Math.round((sim.cfg.storm.flight + 0.1) / sim.dt); i++) events.push(...sim.step([]));
    expect(events.some((e) => e.type === 'impact' && e.id === id)).toBe(true);
    expect(events.some((e) => e.type === 'eliminated' && e.id === id)).toBe(false);
  });

  it('fulmini o vulcano: lo decide il seed, circa metà delle partite ciascuno', () => {
    const kinds = Array.from({ length: 200 }, (_, seed) => {
      const make = () => new Simulation({ seed, config: cloneConfig(), mode: new ClassicMode(240, 1) }).deadline;
      const kind = make();
      if (seed < 5) expect(make()).toBe(kind);
      return kind;
    });
    const share = kinds.filter((k) => k === 'volcano').length / kinds.length;
    expect(share).toBeGreaterThan(0.38);
    expect(share).toBeLessThan(0.62);
  });

  it('finite le pecore vere non c’è limite di tempo: i bot si cercano, e trovano anche chi resta nascosto', () => {
    for (const seed of [31, 32, 33, 34]) {
      const sim = makeSim(seed);
      for (const s of sim.sheep) if (!s.agent) s.alive = false;
      const bots = sim.agentIds.filter((id) => id !== sim.playerId)
        .map((id) => new BotBrain(id, sim.cfg.bots.difficulty.easy, new Rng(seed * 100 + id), sim.cfg, sim.world));
      Object.assign(sim.player!, { x: 26, z: 18 });
      sim.tick = Math.round(sim.mode.duration * sim.cfg.sim.tickRate) - 1;
      expect(sim.botView(bots[0].id).onlyAgents).toBe(true);
      while (!sim.result && sim.time < 600) sim.step(bots.filter((b) => sim.sheep[b.id].alive).map((b) => b.think(sim.botView(b.id), sim.dt)));
      expect(sim.result?.reason).toBe('last-standing');
      expect(sim.player!.alive).toBe(false);
    }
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

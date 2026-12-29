import * as Math from './exactMath';
import type { Sheep, Simulation } from './simulation';

/** Un masso in volo: tra poco cade su `target`, ovunque sia. */
interface Rock {
  target: Sheep;
  landsAt: number;
  /** Il primo dell'ondata: quando arriva, da lì il gregge scappa a cerchio. */
  first: boolean;
}

/**
 * Tempo scaduto, da soli e online: a ondate i fulmini, o i massi del vulcano (`sim.deadline`), abbattono
 * le pecore vere, mai gli agenti, che restano sempre più scoperti. Finite le pecore vere non c'è più limite
 * di tempo: si va avanti finché resta un solo agente.
 */
export class Storm {
  private started = false;
  private nextWaveAt = 0;
  private nextStrikeAt = 0;
  /** Fulmini o massi ancora da scaricare nell'ondata in corso. */
  private pending = 0;
  /** Dove cade il primo colpo dell'ondata: gli altri attorno a lì. */
  private center = { x: 0, z: 0 };
  private rocks: Rock[] = [];
  /** Le pecore vere sono finite: restano solo agenti. */
  private showdown = false;

  /** Da chiamare a ogni tick, da quando il tempo è scaduto. */
  update(sim: Simulation): void {
    const cfg = sim.cfg.storm;
    const now = sim.time + 1e-9;
    if (!this.started) {
      this.started = true;
      this.nextWaveAt = sim.time + cfg.warning;
      // Da qui in poi comandano temporale o vulcano: niente altri spaventi casuali.
      sim.scheduledEvents = false;
      sim.emit({ type: 'storm', kind: sim.deadline });
    }
    if (now >= this.nextWaveAt && realSheep(sim).length > 0) {
      this.nextWaveAt = sim.time + cfg.waveEvery;
      this.pending = cfg.perWave;
      this.nextStrikeAt = sim.time;
      const { x, z } = sim.rng.pick(realSheep(sim));
      this.center = { x, z };
      if (sim.deadline === 'lightning') sim.triggerPanic('bolt', x, z);
    }
    if (this.pending > 0 && now >= this.nextStrikeAt) {
      const first = this.pending === cfg.perWave;
      const target = this.pick(sim, first);
      this.pending--;
      this.nextStrikeAt += cfg.boltEvery;
      if (target && sim.deadline === 'lightning') {
        sim.emit({ type: 'lightning', x: target.x, z: target.z });
        sim.strike(target);
      } else if (target) {
        this.rocks.push({ target, landsAt: sim.time + cfg.flight, first });
        sim.emit({ type: 'rock', id: target.id, flight: cfg.flight });
      }
    }
    this.land(sim, now);
    if (!this.showdown && realSheep(sim).length === 0) {
      this.showdown = true;
      sim.emit({ type: 'final' });
    }
  }

  /** Il primo colpisce il centro; gli altri a caso lì attorno, o chi resta in piedi in mezzo sarebbe di certo un agente. */
  private pick(sim: Simulation, first: boolean): Sheep | null {
    const { x, z } = this.center;
    const far = (s: Sheep) => Math.hypot(s.x - x, s.z - z);
    const doomed = new Set(this.rocks.map((r) => r.target));
    const near = realSheep(sim).filter((s) => !doomed.has(s) && !s.prey).sort((a, b) => far(a) - far(b));
    const pool = near.slice(0, first ? 1 : sim.cfg.storm.pool);
    return pool.length ? sim.rng.pick(pool) : null;
  }

  private land(sim: Simulation, now: number): void {
    for (const { target: s, first } of this.rocks.filter((r) => now >= r.landsAt)) {
      sim.emit({ type: 'impact', id: s.id, x: s.x, z: s.z });
      if (first) sim.triggerPanic('rock', s.x, s.z);
      // Intanto può averla abbattuta uno sparo, o può essere tornato chi la guidava online.
      if (s.alive && !s.agent && !s.prey) sim.strike(s);
    }
    this.rocks = this.rocks.filter((r) => now < r.landsAt);
  }
}

function realSheep(sim: Simulation): Sheep[] {
  return sim.sheep.filter((s) => s.alive && !s.agent);
}

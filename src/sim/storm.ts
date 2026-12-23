import type { Sheep, Simulation } from './simulation';

/**
 * Temporale a tempo scaduto, da soli e online: a ondate i fulmini abbattono le pecore vere,
 * mai gli agenti, che restano sempre più scoperti. Finite le pecore vere c'è un ultimo
 * scontro a tempo: così la partita finisce sempre.
 */
export class Storm {
  private started = false;
  private nextWaveAt = 0;
  private nextBoltAt = 0;
  /** Fulmini ancora da scaricare nell'ondata in corso. */
  private pending = 0;
  /** Fine dello scontro finale; null finché restano pecore vere. */
  finalEnd: number | null = null;

  /** Da chiamare a ogni tick, da quando il tempo è scaduto. */
  update(sim: Simulation): void {
    const cfg = sim.cfg.storm;
    const now = sim.time + 1e-9;
    if (!this.started) {
      this.started = true;
      this.nextWaveAt = sim.time + cfg.warning;
      // Da qui in poi comanda il temporale: niente altri spaventi casuali.
      sim.scheduledEvents = false;
      sim.emit({ type: 'storm' });
    }
    if (now >= this.nextWaveAt && realSheep(sim).length > 0) {
      this.nextWaveAt = sim.time + cfg.waveEvery;
      this.pending = cfg.perWave;
      this.nextBoltAt = sim.time;
      sim.triggerPanic('thunder');
    }
    if (this.pending > 0 && now >= this.nextBoltAt) {
      this.pending--;
      this.nextBoltAt += cfg.boltEvery;
      const targets = realSheep(sim);
      if (targets.length) sim.strike(sim.rng.pick(targets));
    }
    if (this.finalEnd === null && realSheep(sim).length === 0) {
      this.finalEnd = sim.time + cfg.finalTime;
      sim.emit({ type: 'final', end: this.finalEnd });
    }
  }

  over(sim: Simulation): boolean {
    return this.finalEnd !== null && sim.time >= this.finalEnd - 1e-9;
  }
}

function realSheep(sim: Simulation): Sheep[] {
  return sim.sheep.filter((s) => s.alive && !s.agent);
}

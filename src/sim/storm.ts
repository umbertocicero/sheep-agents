import * as Math from './exactMath';
import type { Sheep, Simulation } from './simulation';

/**
 * Temporale a tempo scaduto, da soli e online: a ondate i fulmini abbattono le pecore vere,
 * mai gli agenti, che restano sempre più scoperti. Finite le pecore vere non c'è più limite di tempo:
 * si va avanti finché resta un solo agente.
 */
export class Storm {
  private started = false;
  private nextWaveAt = 0;
  private nextBoltAt = 0;
  /** Fulmini ancora da scaricare nell'ondata in corso. */
  private pending = 0;
  /** Dove è caduto il primo fulmine dell'ondata: da lì il gregge scappa a cerchio. */
  private center = { x: 0, z: 0 };
  /** Le pecore vere sono finite: restano solo agenti. */
  private showdown = false;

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
      const { x, z } = sim.rng.pick(realSheep(sim));
      this.center = { x, z };
      sim.triggerPanic('bolt', x, z);
    }
    if (this.pending > 0 && now >= this.nextBoltAt) {
      const { x, z } = this.center;
      const far = (s: Sheep) => Math.hypot(s.x - x, s.z - z);
      const near = realSheep(sim).sort((a, b) => far(a) - far(b));
      // Il primo colpisce il centro; gli altri a caso lì attorno, o chi resta in piedi in mezzo sarebbe di certo un agente.
      const pool = near.slice(0, this.pending === cfg.perWave ? 1 : cfg.pool);
      this.pending--;
      this.nextBoltAt += cfg.boltEvery;
      if (pool.length) sim.strike(sim.rng.pick(pool));
    }
    if (!this.showdown && realSheep(sim).length === 0) {
      this.showdown = true;
      sim.emit({ type: 'final' });
    }
  }
}

function realSheep(sim: Simulation): Sheep[] {
  return sim.sheep.filter((s) => s.alive && !s.agent);
}

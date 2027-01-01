import type { Config } from '../config';
import { NetWorld } from '../net/netWorld';
import type { Snapshot } from '../net/protocol';
import { frameAt, type Film } from './film';

/** Da quanto sono a terra le pecore già cadute quando si comincia a guardare (s): abbastanza da non vederle cadere adesso. */
const LONG_AGO = 60;

/** Il pascolo di un film, a partire da un istante qualsiasi: il tempo lo fa scorrere chi guarda. */
export class FilmWorld extends NetWorld {
  private i = 0;
  private a: Snapshot;
  private b: Snapshot;

  constructor(cfg: Config, private readonly film: Film, from: number) {
    super(cfg, film.count);
    this.time = Math.min(Math.max(from, film.times[0]), film.times[film.times.length - 1]);
    this.a = frameAt(film, 0);
    this.b = frameAt(film, 1);
    this.update(0);
    for (const s of this.sheep) if (!s.alive) s.deathTime = this.time - LONG_AGO;
    if (!this.dog.alive) this.dog.deathTime = this.time - LONG_AGO;
  }

  override update(dt: number): void {
    const { times } = this.film;
    const last = times.length - 1;
    this.time = Math.min(this.time + dt, times[last]);
    let { i } = this;
    while (i < last - 1 && times[i + 1] <= this.time) i++;
    if (i !== this.i) {
      this.a = i === this.i + 1 ? this.b : frameAt(this.film, i);
      this.b = frameAt(this.film, i + 1);
      this.i = i;
    }
    this.latest = this.b;
    this.show(this.a, this.b, this.time < times[last]);
  }
}

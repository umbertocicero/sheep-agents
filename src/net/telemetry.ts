import type { MatchStats } from '../sim/matchStats';

/** Dove si trova chi ha la pagina aperta. Chi è in una stanza lo conta il server. */
export type Place = 'menu' | 'solo';

export const ONLINE_SITE = 'https://sheep-agents.ucicero.workers.dev';
/** Ogni quanto si conferma di esserci (ms). Il server dimentica chi tace per `LIVE.silent`. */
const EVERY = 60_000;
/** Sotto questa durata una partita è solo un'apertura per sbaglio (s). */
const TOO_SHORT = 5;

/** Numero a caso, nuovo a ogni apertura e mai conservato: non permette di riconoscere una persona. */
export const randomId = (): string => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Statistiche anonime per il pannello di controllo: quante persone ci sono e com'è andata ogni partita da soli.
 * Se il server non risponde il gioco non se ne accorge.
 */
export class Telemetry {
  private readonly me = randomId();
  private place: Place | null = 'menu';
  private readonly on: boolean;

  constructor() {
    const local = location.hostname === 'localhost';
    this.on = !import.meta.env.DEV && (local || !navigator.webdriver);
    this.here();
    setInterval(() => this.here(), EVERY);
    document.addEventListener('visibilitychange', () => (document.hidden ? this.post('live', { id: this.me, place: null }) : this.here()));
    window.addEventListener('pagehide', () => this.post('live', { id: this.me, place: null }));
  }

  /** null = in una stanza online. */
  moved(place: Place | null): void {
    if (place === this.place) return;
    this.place = place;
    this.post('live', { id: this.me, place });
  }

  /** La stessa partita si può mandare più volte: vale l'ultima. */
  match(id: string, stats: MatchStats): void {
    if (stats.duration >= TOO_SHORT) this.post('match', { id, stats });
  }

  private here(): void {
    if (this.place && !document.hidden) this.post('live', { id: this.me, place: this.place });
  }

  private post(what: 'live' | 'match', body: object): void {
    if (!this.on) return;
    // Il gioco su GitHub Pages non ha un server suo.
    const base = location.hostname.endsWith('.github.io') ? ONLINE_SITE : '';
    try {
      // Arriva anche mentre la pagina si chiude.
      navigator.sendBeacon(`${base}/api/stats/${what}`, JSON.stringify(body));
    } catch {
      /* senza statistiche si gioca lo stesso */
    }
  }
}

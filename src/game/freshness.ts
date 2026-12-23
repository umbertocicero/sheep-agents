/** Ogni quanto controllare, con il menu aperto (ms). */
const EVERY = 60_000;
const TRIED = 'sheep-agents-reload';

/** Il nome del file principale cambia a ogni versione pubblicata. */
export function versionIn(html: string): string | null {
  return /assets\/index-([\w-]+)\.js/.exec(html)?.[1] ?? null;
}

/**
 * Safari tiene aperta una scheda per giorni, con il gioco di quando è stata caricata.
 * Qui si controlla se online c'è una versione nuova e, appena `idle` dice che non si
 * sta facendo niente, si ricarica la pagina.
 */
export class Freshness {
  /** Versione di questa pagina; null in sviluppo. */
  readonly version = versionIn(document.querySelector<HTMLScriptElement>('script[type=module][src]')?.src ?? '');
  private newer: string | null = null;
  private checking = false;

  constructor(private readonly idle: () => boolean) {
    if (!this.version) return;
    setInterval(() => void this.check(), EVERY);
    document.addEventListener('visibilitychange', () => void this.check());
    window.addEventListener('pageshow', () => void this.check());
  }

  /** Da chiamare anche quando si torna al menu. */
  async check(): Promise<void> {
    if (!this.version || this.checking || document.hidden) return;
    this.checking = true;
    try {
      if (!this.newer) {
        const res = await fetch(location.pathname, { cache: 'no-store' });
        const found = res.ok ? versionIn(await res.text()) : null;
        if (found && found !== this.version) this.newer = found;
      }
      // Una volta sola per versione: durante la pubblicazione il sito può servire ancora la vecchia.
      if (!this.newer || !this.idle()) return;
      if (sessionStorage.getItem(TRIED) === this.newer) {
        this.newer = null;
        return;
      }
      sessionStorage.setItem(TRIED, this.newer);
      location.reload();
    } catch {
      /* senza rete o senza memoria di sessione si gioca con questa versione */
    } finally {
      this.checking = false;
    }
  }
}

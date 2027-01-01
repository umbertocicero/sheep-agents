import { tr } from '../i18n';
import { ONLINE_SITE } from '../net/telemetry';
import { packFilm, unpackFilm, type Film } from './film';

/** La copia su GitHub Pages non ha un server suo: film e link stanno sul sito online. */
const site = (): string => (location.hostname.endsWith('.github.io') ? ONLINE_SITE : location.origin);

export const filmLink = (id: string): string => `${site()}/v/${id}`;

async function post(url: string, body?: Uint8Array): Promise<string> {
  const r = await fetch(url, { method: 'POST', body: body && new Blob([body as Uint8Array<ArrayBuffer>]) });
  if (!r.ok) throw new Error(`film: ${r.status}`);
  return ((await r.json()) as { id: string }).id;
}

/** Conserva sul sito una partita giocata da soli. Restituisce il codice. */
export async function uploadFilm(film: Film): Promise<string> {
  const packed = await packFilm(film);
  if (!packed) throw new Error('film: troppo lungo');
  return post(`${site()}/api/films`, packed);
}

/** Chiede alla stanza di conservare l'ultima partita. Restituisce il codice. */
export const keepRoomFilm = (room: string): Promise<string> => post(`/api/rooms/${room}/film`);

/** `null`: il film non c'è più, o questa versione non sa leggerlo. Se la rete non risponde, un errore. */
export async function loadFilm(id: string): Promise<Film | null> {
  const r = await fetch(`${site()}/api/films/${id}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`film: ${r.status}`);
  return unpackFilm(new Uint8Array(await r.arrayBuffer()));
}

/**
 * Pulsante che condivide una partita. Il link si prepara al primo tocco; se intanto il telefono ha «dimenticato» il tocco
 * e non lascia aprire la condivisione (Safari), il pulsante resta pronto e basta toccarlo di nuovo.
 */
export class ShareButton {
  private getId: (() => Promise<string>) | null = null;
  private id: string | null = null;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly el: HTMLButtonElement) {
    el.addEventListener('click', () => void this.press());
  }

  /** La partita da condividere da adesso in poi. `null`: nessuna, il pulsante sparisce. */
  offer(getId: (() => Promise<string>) | null): void {
    clearTimeout(this.timer);
    this.getId = getId;
    this.id = null;
    this.busy = false;
    this.el.classList.toggle('hidden', !getId);
    this.label(tr('Share', 'Condividi'));
  }

  private label(text: string, forSecs = 0): void {
    clearTimeout(this.timer);
    this.el.textContent = text;
    if (forSecs) this.timer = setTimeout(() => this.label(tr('Share', 'Condividi')), forSecs * 1000);
  }

  private async press(): Promise<void> {
    const { getId } = this;
    if (!getId || this.busy) return;
    if (!this.id) {
      this.busy = true;
      this.label(tr('One moment…', 'Un attimo…'));
      const id = await getId().catch(() => null);
      // Nel frattempo può essere finita un'altra partita.
      if (this.getId !== getId) return;
      this.busy = false;
      if (!id) {
        this.label(tr('Try again', 'Riprova'));
        return;
      }
      this.id = id;
    }
    const url = filmLink(this.id);
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Sheep Agents', text: tr('Watch this match in the flock:', 'Guarda questa partita nel gregge:'), url });
        this.label(tr('Share', 'Condividi'));
      } else {
        await navigator.clipboard.writeText(url);
        this.label(tr('Link copied', 'Link copiato'), 2.5);
      }
    } catch (e) {
      this.label((e as Error).name === 'AbortError' ? tr('Share', 'Condividi') : tr('Send the link', 'Invia il link'));
    }
  }
}

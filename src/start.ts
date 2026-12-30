// Prima cosa che gira: mostra la pagina, e solo dopo prepara il gioco.
// Il gioco tiene occupato il telefono per un po': senza questo ordine «Ruota il telefono» resterebbe invisibile fino alla fine.
import { markInstalled } from './game/fullscreen';
import { tr, translatePage } from './i18n';
import { UPRIGHT } from './input/device';

/** Con una rete lenta, o in una scheda nascosta, si va avanti lo stesso (ms). */
const PATIENCE = 1500;

markInstalled();
translatePage();

const frame = () => new Promise((done) => requestAnimationFrame(done));

async function painted(): Promise<void> {
  if (UPRIGHT.matches) {
    const flock = document.getElementById('rot-flock') as HTMLImageElement;
    await Promise.all([flock.decode(), document.fonts.ready]).catch(() => undefined);
  }
  // Il secondo fotogramma arriva quando il primo è sullo schermo.
  await frame();
  await frame();
}

/** Quante volte la pagina si è già ricaricata da sola perché il gioco non partiva. */
const RETRIED = 'sheep-agents-retry';
/** Un file che manca di solito arriva entro mezzo minuto (sta uscendo una versione nuova): si riprova più volte, a distanza di `PAUSE` ms. Un errore vero no. */
const TRIES = 8;
const PAUSE = 3000;
const missing = (e: unknown): boolean => /import|module|fetch|load/i.test(String((e as Error | null)?.message)) && e instanceof TypeError;
/** Se il primo disegno non arriva entro questo tempo (ms) lo si dice, invece di lasciare i puntini per sempre. */
const TOO_LONG = 25_000;

const boot = document.getElementById('boot')!;
const started = () => boot.classList.contains('done');
let problem = '';
const note = (e: unknown) => { problem ||= String((e as Error | null)?.message ?? e); };
window.addEventListener('error', (e) => note(e.message || e.error));

/** Riscarica i file del gioco saltando la memoria del telefono, che può aver conservato una risposta sbagliata, e ricarica la pagina. */
async function reload(): Promise<void> {
  const files = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload], link[rel=stylesheet]'), (l) => l.href);
  await Promise.race([
    Promise.allSettled(files.map((f) => fetch(f, { cache: 'reload' }))),
    new Promise((done) => setTimeout(done, 10_000)),
  ]);
  location.reload();
}

function sayStuck(): void {
  if (started() || boot.classList.contains('stuck')) return;
  boot.classList.add('stuck');
  const again = document.createElement('button');
  again.className = 'primary';
  again.textContent = tr('Try again', 'Riprova');
  again.addEventListener('click', () => {
    again.disabled = true;
    void reload();
  });
  const why = document.createElement('small');
  why.textContent = problem || tr('The game is taking too long to load.', 'Il gioco ci mette troppo a caricarsi.');
  boot.append(again, why);
}

function failed(e: unknown): void {
  note(e);
  try {
    const done = Number(sessionStorage.getItem(RETRIED)) || 0;
    if (done < (missing(e) ? TRIES : 1)) {
      sessionStorage.setItem(RETRIED, String(done + 1));
      setTimeout(() => void reload(), done ? PAUSE : 0);
      return;
    }
  } catch {
    /* senza memoria di sessione non si sa se si è già riprovato: decide chi gioca */
  }
  sayStuck();
}

new MutationObserver((_, me) => {
  if (!started()) return;
  me.disconnect();
  try {
    sessionStorage.removeItem(RETRIED);
  } catch { /* come sopra */ }
}).observe(boot, { attributeFilter: ['class'] });
setTimeout(sayStuck, TOO_LONG);

void Promise.race([painted(), new Promise((done) => setTimeout(done, PATIENCE))]).then(() => import('./main')).catch(failed);

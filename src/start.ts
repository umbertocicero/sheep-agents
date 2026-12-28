// Prima cosa che gira: mostra la pagina, e solo dopo prepara il gioco.
// Il gioco tiene occupato il telefono per un po': senza questo ordine «Ruota il telefono» resterebbe invisibile fino alla fine.
import { markInstalled } from './game/fullscreen';
import { translatePage } from './i18n';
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

void Promise.race([painted(), new Promise((done) => setTimeout(done, PATIENCE))]).then(() => import('./main'));

// Pulsanti "schermo intero". Dove il browser non lo permette (iPhone) il
// pulsante del menu spiega come aggiungere il gioco alla schermata Home.

import { tr } from '../i18n';

// Safari su iPad meno recenti conosce solo i nomi con prefisso.
type FsDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
};
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => void };

const ICON = {
  enter: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  exit: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
};

/** Aperto dall'icona sulla schermata Home: le barre del browser non ci sono già più. */
export function markInstalled(): boolean {
  const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  document.documentElement.classList.toggle('installed', installed);
  return installed;
}

export function setupFullscreen(buttons: HTMLElement[], showHelp: () => void): void {
  const doc = document as FsDocument;
  const root = document.documentElement as FsElement;
  const supported = Boolean(doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled);
  if (markInstalled()) return;

  const isOn = () => Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);

  const refresh = () => {
    const on = isOn();
    for (const b of buttons) {
      const label = on ? tr('Exit full screen', 'Esci da schermo intero') : tr('Full screen', 'Schermo intero');
      b.setAttribute('aria-label', label);
      b.title = label;
      b.querySelector('path')?.setAttribute('d', on ? ICON.exit : ICON.enter);
    }
  };

  const toggle = async () => {
    if (!supported) {
      showHelp();
      return;
    }
    try {
      if (isOn()) await (doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.());
      else await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen?.());
    } catch {
      /* il browser ha rifiutato: si resta come prima */
    }
  };

  for (const b of buttons) {
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path /></svg>';
    b.addEventListener('click', () => {
      // Senza fuoco, altrimenti Invio (spara) e Spazio lo premerebbero di nuovo.
      b.blur();
      void toggle();
    });
    // Senza supporto resta solo quello del menu, che apre la spiegazione.
    b.classList.toggle('hidden', !supported && !b.closest('#menu'));
  }
  document.body.classList.toggle('can-fullscreen', supported);
  // Copre anche l'uscita con Esc o con un gesto del sistema.
  document.addEventListener('fullscreenchange', refresh);
  document.addEventListener('webkitfullscreenchange', refresh);
  refresh();
}

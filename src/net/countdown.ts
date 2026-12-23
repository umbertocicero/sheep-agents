import type { Sfx } from '../audio/sfx';
import { tr } from '../i18n';
import { NET } from './protocol';

const $ = (id: string): HTMLElement => document.getElementById(id)!;

/**
 * Conto alla rovescia a tutto schermo, leggibile anche da chi non sa ancora leggere:
 * un numero enorme, i colori del semaforo (verde solo al via) e un pallino che si spegne ogni secondo.
 */
export class Countdown {
  private readonly root = $('countdown');
  private left = 0;

  constructor(private readonly sfx: Sfx) {
    // La durata di «VIA!» sta nel CSS: così si vede anche se il primo fotogramma della partita è lento.
    this.root.addEventListener('animationend', () => {
      if (this.root.className === 'go') this.hide();
    });
  }

  /** `canCancel`: solo l'host può fermare la partenza. */
  show(left: number, canCancel: boolean): void {
    $('countdown-cancel').classList.toggle('hidden', !canCancel);
    if (left === this.left) return;
    this.left = left;
    this.root.className = left >= 3 ? 'red' : 'yellow';
    $('countdown-title').textContent = tr('Wait!', 'Aspetta!');
    this.number(String(left));
    $('countdown-dots').replaceChildren(...Array.from({ length: NET.countdown }, (_, i) => {
      const dot = document.createElement('i');
      dot.classList.toggle('on', i < left);
      return dot;
    }));
    this.sfx.count(false);
  }

  /** La partita è iniziata: «VIA!» se si stava contando, senza bloccare i comandi. */
  go(): void {
    if (!this.left) return;
    this.left = 0;
    this.root.className = 'go';
    this.number(tr('GO!', 'VIA!'));
    this.sfx.count(true);
  }

  hide(): void {
    this.left = 0;
    this.root.className = 'hidden';
  }

  /** Un elemento nuovo ogni volta fa ripartire l'animazione. */
  private number(text: string): void {
    const b = document.createElement('b');
    b.textContent = text;
    $('countdown-number').replaceChildren(b);
  }
}

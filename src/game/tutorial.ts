import spie from '../assets/tutorial/1-spie.webp';
import bruca from '../assets/tutorial/2-bruca.webp';
import comandi from '../assets/tutorial/3-comandi.webp';
import comandiPc from '../assets/tutorial/3-comandi-pc.webp';
import panico from '../assets/tutorial/4-panico.webp';
import panicoEn from '../assets/tutorial/4-panico-en.webp';
import spara from '../assets/tutorial/5-spara.webp';
import vinci from '../assets/tutorial/6-vinci.webp';
import { tr } from '../i18n';
import { device } from '../input/device';

/** Una figura, un'idea, poche parole. `keys` sono i pulsanti di gioco da mostrare accanto, `pc` ciò che cambia con tastiera e mouse. */
interface Slide { img: string; text: string; keys?: string[]; pc?: { img?: string; text: string } }
const SLIDES: Slide[] = [
  { img: spie, text: tr("You're a spy among sheep!", 'Sei una spia tra le pecore!') },
  { img: bruca, text: tr('Act natural', 'Fai finta di niente'), keys: ['graze', 'bleat'] },
  { img: comandi, text: tr('Left to walk, right to look', 'Sinistra cammini, destra guardi'), pc: { img: comandiPc, text: tr('WASD to walk, mouse to look', 'WASD cammini, il mouse guarda') } },
  { img: tr(panicoEn, panico), text: tr('They run? You run too!', 'Scappano? Scappa anche tu!'), keys: ['run'] },
  { img: spara, text: tr('Drag, then let go', 'Trascina, poi lascia'), keys: ['aim', 'fire'], pc: { text: tr('Point the mouse and click', 'Punta col mouse e clicca') } },
  { img: vinci, text: tr('Last spy standing wins!', "Vince l'ultima spia in piedi!") },
];

/** Secondi per figura quando scorre da solo. */
const STEP = 5;
/** Trascinamento minimo, in pixel, per cambiare figura col dito. */
const SWIPE = 40;

const $ = (id: string) => document.getElementById(id)!;

/** Tutorial a figure: scorre da solo in tondo, si sfoglia con frecce, dito o tastiera. */
export class Tutorial {
  private index = 0;
  private elapsed = 0;
  private open = false;
  /** Per quale dispositivo sono state preparate le figure. */
  private built: boolean | null = null;
  private lastLabel = '';
  private swipe: { id: number; x: number } | null = null;

  constructor(private onClose: () => void, private onTurn: () => void) {
    $('tut-prev').addEventListener('click', () => this.turn(-1));
    $('tut-next').addEventListener('click', () => this.turn(1));
    $('tut-close').addEventListener('click', () => this.close());
    $('tut-skip').addEventListener('click', () => this.close());

    const stage = $('tut-stage');
    stage.addEventListener('pointerdown', (e) => {
      if (!(e.target as HTMLElement).closest('button')) this.swipe = { id: e.pointerId, x: e.clientX };
    });
    window.addEventListener('pointerup', (e) => {
      if (this.swipe?.id !== e.pointerId) return;
      const dx = e.clientX - this.swipe.x;
      this.swipe = null;
      if (Math.abs(dx) >= SWIPE) this.turn(dx < 0 ? 1 : -1);
    });
    window.addEventListener('pointercancel', () => (this.swipe = null));
    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.code === 'ArrowLeft') this.turn(-1);
      else if (e.code === 'ArrowRight') this.turn(1);
      else if (e.code === 'Escape') this.close();
    });
  }

  /** `lastLabel`: scritta del pulsante sull'ultima figura. */
  start(lastLabel: string): void {
    this.build();
    this.lastLabel = lastLabel;
    this.open = true;
    this.go(0);
  }

  update(dt: number): void {
    if (!this.open || this.swipe) return;
    this.elapsed += dt;
    if (this.elapsed >= STEP) this.go(this.index + 1);
  }

  private turn(by: number): void {
    if (!this.open) return;
    this.onTurn();
    this.go(this.index + by);
  }

  private close(): void {
    if (!this.open) return;
    this.open = false;
    this.swipe = null;
    this.onClose();
  }

  /** Le figure si scaricano solo quando il tutorial si apre davvero. */
  private build(): void {
    if (this.built === device.pc) return;
    this.built = device.pc;
    $('tut-track').replaceChildren();
    $('tut-dots').replaceChildren();
    for (const s of SLIDES) {
      const slide = document.createElement('figure');
      const img = document.createElement('img');
      const pc = device.pc ? s.pc : undefined;
      img.src = pc?.img ?? s.img;
      img.alt = '';
      img.draggable = false;
      const caption = document.createElement('figcaption');
      for (const key of s.keys ?? []) {
        // Copia il pulsante vero: se cambia nel gioco, cambia anche qui.
        const chip = document.createElement('span');
        chip.className = `tut-key ${key}`;
        chip.append(...Array.from($(`b-${key}`).childNodes, (n) => n.cloneNode(true)));
        caption.append(chip);
      }
      const text = document.createElement('b');
      text.textContent = pc?.text ?? s.text;
      caption.append(text);
      slide.append(img, caption);
      $('tut-track').append(slide);
      $('tut-dots').append(document.createElement('i'));
    }
  }

  private go(to: number): void {
    this.index = (to + SLIDES.length) % SLIDES.length;
    this.elapsed = 0;
    const track = $('tut-track');
    track.style.transform = `translateX(${-100 * this.index}%)`;
    Array.from(track.children).forEach((el, i) => el.setAttribute('aria-hidden', String(i !== this.index)));
    Array.from($('tut-dots').children).forEach((el, i) => el.classList.toggle('on', i === this.index));
    $('tut-skip').textContent = this.index === SLIDES.length - 1 ? this.lastLabel : tr('Skip', 'Salta');
  }
}

import spie from '../assets/tutorial/1-spie.webp';
import cammina from '../assets/tutorial/2-cammina.webp';
import camminaPc from '../assets/tutorial/2-cammina-pc.webp';
import mira from '../assets/tutorial/3-mira.webp';
import miraPc from '../assets/tutorial/3-mira-pc.webp';
import spara from '../assets/tutorial/4-spara.webp';
import sparaPc from '../assets/tutorial/4-spara-pc.webp';
import bruca from '../assets/tutorial/5-bruca.webp';
import panico from '../assets/tutorial/6-panico.webp';
import panicoEn from '../assets/tutorial/6-panico-en.webp';
import vinci from '../assets/tutorial/7-vinci.webp';
import bersaglio from '../assets/tutorial/8-bersaglio.webp';
import { tr } from '../i18n';
import { device } from '../input/device';

/** Una figura, un'idea, poche parole. `keys` sono i pulsanti di gioco da mostrare accanto, `pc` ciò che cambia con tastiera e mouse. */
interface Slide { img: string; text: string; keys?: string[]; pc?: { img?: string; text: string; keys?: string[] } }
const SLIDES: Slide[] = [
  { img: spie, text: tr("You're a spy among sheep!", 'Sei una spia tra le pecore!') },
  { img: cammina, text: tr('Drag: walk. Further: run!', 'Trascina: cammini. Di più: corri!'), pc: { img: camminaPc, text: tr('WASD keys: walk', 'Tasti WASD: cammini') } },
  { img: mira, text: tr('Drag on the right: aim', 'Trascina a destra: miri'), pc: { img: miraPc, text: tr('Move the mouse: aim', 'Muovi il mouse: miri') } },
  { img: spara, text: tr('Drag, aim, let go!', 'Trascina, mira e lascia!'), keys: ['aim', 'fire'], pc: { img: sparaPc, text: tr('Aim and click!', 'Mira e clicca!'), keys: ['fire'] } },
  { img: bruca, text: tr('Act natural', 'Fai finta di niente'), keys: ['graze', 'more', 'bleat'], pc: { text: tr('Act natural', 'Fai finta di niente'), keys: ['graze', 'bleat'] } },
  { img: tr(panicoEn, panico), text: tr('They run? You run too!', 'Scappano? Scappa anche tu!'), keys: ['run'] },
  { img: vinci, text: tr('Last spy alive wins!', "Vince l'ultima spia viva!") },
  { img: bersaglio, text: tr('Shoot spies, not sheep!', 'Colpisci le spie, non le pecore!') },
];

/** Secondi per figura quando scorre da solo. */
const STEP = 6;
/** Dopo uno scorrimento automatico, per questi secondi un clic non conta: era per la figura di prima e ne salterebbe una. */
const SETTLE = 0.6;
/** Trascinamento minimo, in pixel, per cambiare figura col dito. */
const SWIPE = 40;

/** Quanto, in pixel, il dito può uscire da un pulsante senza perdere il tocco. */
const SLACK = 24;

const $ = (id: string) => document.getElementById(id)!;

/**
 * Pulsante che risponde anche se il dito si sposta un po' mentre tocca: con il solo `click`
 * il browser lo prende per un trascinamento e non succede niente.
 */
function onTap(el: HTMLElement, act: () => void): void {
  el.addEventListener('click', act);
  el.addEventListener('touchend', (e) => {
    // Senza il `click` che seguirebbe, il tocco non passa a ciò che compare sotto.
    e.preventDefault();
    const t = e.changedTouches[0];
    const r = el.getBoundingClientRect();
    if (t.clientX > r.left - SLACK && t.clientX < r.right + SLACK && t.clientY > r.top - SLACK && t.clientY < r.bottom + SLACK) act();
  });
}

/** Tutorial a figure: scorre da solo fino all'ultima e lì si ferma, si sfoglia con frecce, dito o tastiera. */
export class Tutorial {
  private index = 0;
  private elapsed = 0;
  private open = false;
  /** Da quando qualcuno sfoglia, le figure non scorrono più da sole. */
  private auto = true;
  /** Per quale dispositivo sono state preparate le figure. */
  private built: boolean | null = null;
  private lastLabel = '';
  private swipe: { id: number; x: number } | null = null;

  /** `onClose` riceve true se si è chiuso con la X: chi la tocca vuole uscire, non giocare. */
  constructor(private onClose: (exit: boolean) => void, private onTurn: () => void) {
    onTap($('tut-prev'), () => this.turn(-1));
    onTap($('tut-next'), () => this.turn(1));
    onTap($('tut-close'), () => this.close(true));
    onTap($('tut-skip'), () => this.close(false));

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
      if (!this.open || e.repeat) return;
      if (e.code === 'ArrowLeft') this.turn(-1);
      else if (e.code === 'ArrowRight') this.turn(1);
      else if (e.code === 'Escape') this.close(true);
    });
  }

  /** `lastLabel`: scritta del pulsante sull'ultima figura. */
  start(lastLabel: string): void {
    this.build();
    this.lastLabel = lastLabel;
    this.open = true;
    this.auto = true;
    this.go(0);
  }

  update(dt: number): void {
    if (!this.open || this.swipe) return;
    if (this.built !== device.pc) {
      // Mouse o dito cambiati a tutorial aperto: figure giuste, stesso punto.
      this.build();
      this.go(this.index);
    }
    this.elapsed += dt;
    if (this.auto && this.elapsed >= STEP) this.go(this.index + 1);
  }

  private turn(by: number): void {
    if (!this.open || (this.auto && this.index > 0 && this.elapsed < SETTLE)) return;
    this.auto = false;
    const to = this.index + by;
    if (to < 0 || to >= SLIDES.length) return;
    this.onTurn();
    this.go(to);
  }

  private close(exit: boolean): void {
    if (!this.open) return;
    this.open = false;
    this.swipe = null;
    this.onClose(exit);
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
      for (const key of pc?.keys ?? s.keys ?? []) {
        // Copia il pulsante vero: se cambia nel gioco, cambia anche qui.
        const chip = document.createElement('span');
        chip.className = `tut-key ${key}`;
        chip.append(...Array.from($(`b-${key}`).childNodes, (n) => n.cloneNode(true)));
        // Con la pistola fuori il pulsante vero dice RIPONI.
        if (key === 'aim') chip.querySelector('span')!.textContent = tr('AIM', 'MIRA');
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
    this.index = Math.max(0, Math.min(SLIDES.length - 1, to));
    this.elapsed = 0;
    const track = $('tut-track');
    track.style.transform = `translateX(${-100 * this.index}%)`;
    Array.from(track.children).forEach((el, i) => el.setAttribute('aria-hidden', String(i !== this.index)));
    Array.from($('tut-dots').children).forEach((el, i) => el.classList.toggle('on', i === this.index));
    $('tut-prev').classList.toggle('off', this.index === 0);
    $('tut-next').classList.toggle('off', this.index === SLIDES.length - 1);
    $('tut-skip').classList.toggle('last', this.index === SLIDES.length - 1);
    $('tut-skip').textContent = this.index === SLIDES.length - 1 ? this.lastLabel : tr('Skip', 'Salta');
  }
}

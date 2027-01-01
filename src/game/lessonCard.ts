import type { Hud } from './hud';
import { SKILLS, type LessonView, type Skill } from './lesson';

const $ = (id: string) => document.getElementById(id)!;

/** La prova pratica a schermo: obiettivo in alto, solo i pulsanti già insegnati, e una freccia verso ciò che si cerca. */
export class LessonCard {
  private step = -1;

  constructor(private readonly hud: Hud) {}

  /** I pulsanti di ogni abilità. Gli altri (salto, balletto, belato) nella prova non ci sono. */
  private buttons(skill: Skill): HTMLElement[] {
    return skill === 'aim' ? [this.hud.aim, this.hud.fire] : [this.hud[skill]];
  }

  open(): void {
    this.step = -1;
    document.body.classList.add('practice');
  }

  close(): void {
    document.body.classList.remove('practice');
    $('joy').classList.remove('teach');
    for (const el of Array.from(this.hud.buttons.children)) el.classList.remove('locked', 'teach');
  }

  /** `bearing`: da che parte sta ciò che si cerca rispetto a dove si guarda, in senso orario (rad), o null se non c'è. */
  paint(v: LessonView, bearing: number | null): void {
    const text = $('lesson-text');
    if (text.textContent !== v.text) text.textContent = v.text;
    $('lesson').classList.toggle('ok', v.ok);
    if (this.step !== v.step || $('lesson-dots').childElementCount !== v.total) {
      this.step = v.step;
      $('lesson-dots').replaceChildren(...Array.from({ length: v.total }, (_, i) => {
        const dot = document.createElement('i');
        dot.className = i < v.step ? 'done' : i === v.step ? 'on' : '';
        return dot;
      }));
    }
    const way = $('lesson-way');
    way.classList.toggle('hidden', bearing === null);
    if (bearing !== null) way.style.transform = `rotate(${bearing.toFixed(2)}rad)`;
    for (const el of [this.hud.jump, this.hud.dance, this.hud.bleat]) el.classList.add('locked');
    for (const s of SKILLS) for (const el of this.buttons(s)) el.classList.toggle('locked', !v.allow.includes(s));
    $('joy').classList.toggle('teach', v.teach === 'walk');
    const teach = v.teach === 'walk' ? null : v.teach && this.hud[v.teach];
    for (const el of Array.from(this.hud.buttons.children)) el.classList.toggle('teach', el === teach);
  }
}

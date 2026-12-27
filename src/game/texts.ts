import { tr } from '../i18n';

/** Un agente è stato eliminato, da chi gioca (`mine`) o da altri. */
export function agentDownText(mine: boolean): string {
  return mine
    ? tr('Agent eliminated! Their shades are yours', 'Agente eliminato! I suoi occhiali sono tuoi')
    : tr('An agent is down!', 'Un agente è caduto!');
}

/** Chi gioca ha colpito una pecora vera. */
export function innocentText(): string {
  return tr('That was a real sheep!', 'Era una pecora vera!');
}

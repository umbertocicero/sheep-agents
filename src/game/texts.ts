import { CONFIG } from '../config';
import { tr } from '../i18n';
import { pointsNumber } from '../sim/score';

/** Un agente è stato eliminato, da chi gioca (`mine`) o da altri. */
export function agentDownText(mine: boolean): string {
  return mine
    ? `${tr('Agent eliminated!', 'Agente eliminato!')} +${pointsLabel(CONFIG.score.agent)}`
    : tr('An agent is down!', 'Un agente è caduto!');
}

/** Chi gioca ha colpito una pecora vera. */
export function innocentText(): string {
  return `${tr('That was a real sheep!', 'Era una pecora vera!')} ${pointsLabel(-CONFIG.score.innocent)}`;
}

export function pointsLabel(n: number): string {
  return `${pointsNumber(n)} ${Math.abs(n) === 1 ? tr('point', 'punto') : tr('points', 'punti')}`;
}

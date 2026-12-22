import { Rng } from '../sim/rng';
import b1 from '../assets/belati/belato-1.mp3';
import b2 from '../assets/belati/belato-2.mp3';
import b3 from '../assets/belati/belato-3.mp3';
import b4 from '../assets/belati/belato-4.mp3';
import b5 from '../assets/belati/belato-5.mp3';

/** Belati di pecore vere (CC0): autori e fonti nella tabella "Licenze" di README.md. */
export const BLEAT_URLS: readonly string[] = [b1, b2, b3, b4, b5];

/**
 * Belato di ogni pecora per tutta la partita: sorteggiato, con le voci divise in parti uguali nel gregge.
 * Dipende solo da `salt`, mai dai ruoli, così la voce non tradisce gli agenti.
 */
export function bleatVoices(count: number, salt: number): number[] {
  return new Rng(salt).shuffle(Array.from({ length: count }, (_, i) => i % BLEAT_URLS.length));
}

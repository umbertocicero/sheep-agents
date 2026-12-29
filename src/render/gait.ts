/**
 * Il passo di una pecora: da qui prendono il ritmo sia le zampe disegnate sia il loro rumore, che così non
 * possono andare fuori tempo. Una fase di π è un passo: due zampe in diagonale vanno a terra insieme,
 * prima con il tallone (`touch`), a zampa ancora inclinata, poi con tutto il peso (`load`), a zampa dritta.
 */

/** Di quanta fase il tallone precede il peso: circa 60 ms camminando, 20 correndo. */
export const HEEL = 0.6;

/** Velocità (m/s) e fase al secondo di chi cammina e di chi corre. */
const WALK = { from: 0.5, to: 1.5, rate: 10 };
const RUN = { from: 4.2, rate: 30 };

/** Sotto questa velocità la pecora si sta solo assestando: le zampe non fanno rumore (m/s). */
export const SHUFFLE = 0.3;

/**
 * Fase al secondo. Chi cammina ha un ritmo solo, e così chi corre: un agente va appena più svelto
 * di una pecora vera, e con il ritmo esatto si riconoscerebbe a orecchio.
 */
export function cadence(speed: number): number {
  if (speed < WALK.from) return WALK.rate * (speed / WALK.from);
  if (speed < WALK.to) return WALK.rate;
  return WALK.rate + (RUN.rate - WALK.rate) * effort(speed);
}

/** Quanto è una corsa: 0 al passo, 1 in fuga. Come il ritmo, non distingue chi va appena più svelto. */
export function effort(speed: number): number {
  return Math.min(1, Math.max(0, (speed - WALK.to) / (RUN.from - WALK.to)));
}

const LOW = Math.sin(HEEL);

/** Quanto è alto il corpo nel passo, da 0 a 1: resta a terra finché gli zoccoli passano dal tallone alla punta. */
export function lift(phase: number): number {
  return Math.max(0, Math.abs(Math.sin(phase)) - LOW) / (1 - LOW);
}

export type Beat = 'touch' | 'load';

/**
 * Appoggi caduti fra due fotogrammi, nell'ordine. `wait`: quanto dopo il primo arriva il secondo (s), quando un
 * telefono lento li mette nello stesso fotogramma. Mai più di un passo per volta.
 */
export function beats(before: number, after: number, rate: number): { beat: Beat; wait: number }[] {
  const touch = Math.floor((after + HEEL) / Math.PI);
  const load = Math.floor(after / Math.PI);
  const touched = touch > Math.floor((before + HEEL) / Math.PI);
  const loaded = load > Math.floor(before / Math.PI);
  if (!touched) return loaded ? [{ beat: 'load', wait: 0 }] : [];
  if (!loaded) return [{ beat: 'touch', wait: 0 }];
  // Il peso del passo prima e il tallone di quello dopo, oppure tallone e peso dello stesso passo.
  return load < touch ? [{ beat: 'load', wait: 0 }, { beat: 'touch', wait: 0 }] : [{ beat: 'touch', wait: 0 }, { beat: 'load', wait: HEEL / rate }];
}

export type Surface = 'grass' | 'mud' | 'stone' | 'wood';

/** Uno zoccolo che tocca terra in questo fotogramma. Solo ciò che si vede, mai il ruolo. */
export interface Footfall {
  id: number;
  x: number;
  z: number;
  beat: Beat;
  wait: number;
  effort: number;
  surface: Surface;
  /** La pecora di chi gioca su questo schermo. */
  own: boolean;
}

/** Forbici: ogni quanto si chiudono (s). Disegno e rumore vanno insieme. */
export const SNIP = 0.3;

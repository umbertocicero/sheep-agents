/** Ciò che serve di una pecora per i suoi passi: solo quello che si vede, mai il ruolo. */
export interface Walker { id: number; x: number; z: number; vx: number; vz: number; alive: boolean; jump: number }

export interface Step { x: number; z: number; run: boolean; own: boolean }

/** Oltre questa distanza i passi non si sentono (m). */
export const STEPS_RANGE = 13;
/** Si sentono solo le più vicine: il gregge in fuga non deve diventare un frastuono. */
export const STEPS_NEAREST = 5;
/** Sotto questa velocità la pecora si sta solo assestando, sopra l'altra corre (m/s). */
const MOVING = 0.3;
const RUNNING = 2;
/** Zampate al secondo: due ritmi soli, così l'andatura di un agente non si riconosce a orecchio. */
const WALK_RATE = 3;
const RUN_RATE = 6.5;
/** Entro questa distanza sono i propri passi (m). */
const OWN = 0.05;

/** Decide quando e dove cade una zampa, da soli e online, dalle sole posizioni e velocità. */
export class Footsteps {
  private readonly phase = new Map<number, number>();

  /** I passi di questo fotogramma. `ear`: chi ascolta; `dt` in secondi di gioco, 0 se la partita è ferma. */
  tick(sheep: readonly Walker[], ear: { x: number; z: number }, dt: number): Step[] {
    const near: { d: number; s: Walker; run: boolean }[] = [];
    for (const s of sheep) {
      const speed = Math.hypot(s.vx, s.vz);
      const airborne = s.jump > 0 && s.jump < 2;
      if (!s.alive || airborne || speed < MOVING) continue;
      const d = Math.hypot(s.x - ear.x, s.z - ear.z);
      if (d < STEPS_RANGE) near.push({ d, s, run: speed > RUNNING });
    }
    near.sort((a, b) => a.d - b.d);
    const steps: Step[] = [];
    let others = 0;
    for (const { d, s, run } of near) {
      const own = d < OWN;
      if (!own && ++others > STEPS_NEAREST) break;
      // Ogni pecora parte da un punto diverso del passo, o marcerebbero insieme.
      const before = this.phase.get(s.id) ?? (s.id * 0.37) % 1;
      const after = before + dt * (run ? RUN_RATE : WALK_RATE);
      this.phase.set(s.id, after % 1);
      if (after >= 1) steps.push({ x: s.x, z: s.z, run, own });
    }
    return steps;
  }
}

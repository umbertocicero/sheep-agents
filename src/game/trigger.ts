/**
 * Il grilletto: un tocco su SPARA arrivato mentre si estrae la pistola resta in
 * memoria e il colpo parte appena è pronta. Abbassare la mira lo annulla.
 */
export class Trigger {
  queued = false;

  /** Da chiamare a ogni tick: dice se sparare adesso. */
  tick(pressed: boolean, aiming: boolean, ready: boolean): boolean {
    if (!aiming) {
      this.queued = false;
      return false;
    }
    if (pressed) this.queued = true;
    if (!this.queued || !ready) return false;
    this.queued = false;
    return true;
  }
}

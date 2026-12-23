/**
 * Il grilletto: un tocco su SPARA arrivato mentre si estrae la pistola resta in
 * memoria e il colpo parte appena è pronta. Lo stesso per chi preme di nuovo prima
 * che si possa risparare: nessun comando va perso. Abbassare la mira lo annulla.
 */
export class Trigger {
  queued = false;
  private wait = 0;

  /** `cooldown`: secondi tra un colpo e l'altro, `dt`: durata di un tick. */
  constructor(private readonly cooldown = 0, private readonly dt = 1 / 30) {}

  /** Da chiamare a ogni tick: dice se sparare adesso. */
  tick(pressed: boolean, aiming: boolean, ready: boolean): boolean {
    if (this.wait > 0) this.wait--;
    if (!aiming) {
      this.queued = false;
      return false;
    }
    if (pressed) this.queued = true;
    if (!this.queued || !ready || this.wait > 0) return false;
    this.queued = false;
    // Un tick in più: la simulazione confronta tempi con la virgola.
    this.wait = Math.ceil(this.cooldown / this.dt) + 1;
    return true;
  }
}

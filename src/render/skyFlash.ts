/** Quanto si spegne in un secondo il lampo che rischiara tutto il cielo. */
const FADE = 2.5;

/**
 * Il lampo in cielo, da 1 a 0. Il tuono lampeggia due volte. Il fulmine che apre un'ondata una sola:
 * gli altri lo seguono ogni `CONFIG.storm.boltEvery`, e con un lampo in più si passerebbero i 3 al
 * secondo, il limite consigliato per chi è fotosensibile.
 */
export class SkyFlash {
  private left = 0;
  private twice = false;

  start(twice: boolean): void {
    this.left = 1;
    this.twice = twice;
  }

  /** Fa passare `dt` secondi e dice quanta luce c'è adesso. */
  update(dt: number): number {
    if (this.left <= 0) return 0;
    this.left = Math.max(0, this.left - dt * FADE);
    const again = this.twice && this.left > 0.25 && this.left < 0.4;
    return this.left > 0.6 || again ? this.left : 0;
  }
}
